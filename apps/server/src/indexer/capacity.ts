import { type Clock, DomainError } from "@skillcdn/core";
import {
  type Database,
  findRoom,
  makeRoom,
  measureIndexes,
  type RoomFound,
  type RoomOptions,
  sizeOfIndexes,
} from "@skillcdn/db";
import type { Logger } from "../logger.js";
import type { OperatorLists } from "../operator/lists.js";

// How much index an installation holds (ADR-0199). Every commit asked for leaves an index, and
// what bounds how fast a client asks does not bound how much is left: so the installation holds
// only so much, counted as the indexes count themselves. Past it, room is made for a commit that
// has no index by removing the indexes nobody read for the longest, those read within the hour
// last, and only where what may go leaves no room is that commit given none, while every index
// there is goes on being served and rebuilt. The count is read from the rows of the snapshots,
// one for each index, and believed for a while by the process that read it: a figure of the
// whole installation and no person's, so each process may keep its own, and one that is a minute
// old only lets the last indexes in a little late or early. What is removed goes behind the
// request that found the installation full, one process at a time, so that no request waits for
// it.

/** The `errorCode` of a commit that is given no index while the installation holds as much as it may. */
export const INDEX_FULL = "index.full";

/** The installation holds as much index as it may, so the commit asked for is given none. */
export class IndexStoreFullError extends DomainError {
  constructor() {
    super(INDEX_FULL, "the installation holds as much index as it may");
  }
}

/** How long a process believes its reading of what the installation holds. */
export const CAPACITY_READING_MS = 60_000;

/**
 * How often a read notes on the index it read that it was read (ADR-0086). How long an index
 * counts as read lately is counted from the note, so this is added to it for what the note is
 * late by.
 */
export const READ_NOTE_MS = 10 * 60_000;

/**
 * What part of what the installation may hold is free once room was made: enough for a number of
 * the largest indexes, so that not every commit finds it full again. And how far past the bound
 * it goes while room is being made, before a commit has to wait for it.
 */
export const ROOM_SHARE = 1 / 20;

/** How many indexes are removed at a time: past it, the next commit that finds no room goes on. */
export const ROOM_PASS_LIMIT = 500;

export interface IndexCapacityOptions {
  readonly database: Database;
  readonly clock: Clock;
  readonly logger: Logger;
  /** The operator's lists: the indexes of the refs they name are never removed to make room. */
  readonly lists: Pick<OperatorLists, "listedRefs">;
  /**
   * How much index the installation holds, in bytes as `sizeOfIndexes` counts them
   * (`INDEX_CAPACITY_BYTES`); 0 is no bound.
   */
  readonly maxBytes: number;
}

export class IndexCapacity {
  readonly #options: IndexCapacityOptions;
  /** What the installation held when this process last read it, with what it wrote since. */
  #reading: { readonly at: number; size: number } | undefined;
  /** The reading under way, shared by everyone who asks meanwhile. */
  #measuring: Promise<number> | undefined;
  /** The look for room under way, shared the same way: whether there is any. */
  #looking: Promise<boolean> | undefined;
  /** The removal under way in this process, which ends by itself. */
  #making: Promise<void> | undefined;
  /** When this process last found that nothing makes room; `undefined` once there is some. */
  #fullAt: number | undefined;
  /**
   * What the installation may come to while room is being made: a share past the bound, or past
   * what it held when it was found over it, as where the bound was set lower. No end while there
   * is room.
   */
  #ceiling = Number.POSITIVE_INFINITY;
  /** When this process last said that it came to that. */
  #overtakenAt: number | undefined;
  #closing = false;

  constructor(options: IndexCapacityOptions) {
    this.#options = options;
  }

  /**
   * Asked before the index of a commit that has none is started. Where the installation holds as
   * much as it may, the indexes nobody read for the longest begin to be removed, and the commit
   * is let in without waiting for it, as far as {@link ROOM_SHARE} past the bound. Rejects with an
   * {@link IndexStoreFullError} past that, until enough was removed, and where what may be
   * removed leaves no room, which is believed for as long as a reading is.
   */
  async admit(): Promise<void> {
    const { maxBytes, clock, logger } = this.#options;
    // A process that stops indexes nothing more, whatever it lets in.
    if (maxBytes <= 0 || this.#closing) {
      return;
    }
    if (this.#making === undefined && (await this.#size()) >= maxBytes) {
      // Asked again: another who waited for the same reading may have begun it.
      if (this.#making === undefined) {
        this.#looking ??= this.#look().finally(() => {
          this.#looking = undefined;
        });
        if (!(await this.#looking)) {
          throw new IndexStoreFullError();
        }
      }
    }
    if (this.#making !== undefined) {
      const size = this.#reading?.size ?? 0;
      if (size < this.#ceiling) {
        return;
      }
      const now = clock.now().getTime();
      if (this.#overtakenAt === undefined || !isRecent(this.#overtakenAt, now)) {
        this.#overtakenAt = now;
        logger.warn(
          { size, capacity: maxBytes },
          "new indexes came faster than room was made for them, so a commit that has no index is given none for now",
        );
      }
      throw new IndexStoreFullError();
    }
    this.#ceiling = Number.POSITIVE_INFINITY;
    if (this.#fullAt !== undefined) {
      this.#fullAt = undefined;
      logger.info(
        { size: this.#reading?.size, capacity: maxBytes },
        "the installation has room for new indexes again",
      );
    }
  }

  /** Counts an index this process wrote in what it believes the installation holds. */
  wrote(index: { readonly entries: number; readonly bytes: number }): void {
    if (this.#reading !== undefined) {
      this.#reading.size += sizeOfIndexes(index);
    }
  }

  /** Resolves once this process removes nothing any more. */
  async idle(): Promise<void> {
    while (this.#making !== undefined) {
      await this.#making;
    }
  }

  /** Ends a removal under way after the index it is at, and begins no other. */
  async close(): Promise<void> {
    this.#closing = true;
    await this.idle();
  }

  /** What the installation holds: the reading of this process while it is believed, or a new one. */
  #size(): Promise<number> {
    const { database, clock } = this.#options;
    const now = clock.now().getTime();
    const reading = this.#reading;
    if (reading !== undefined && isRecent(reading.at, now)) {
      return Promise.resolve(reading.size);
    }
    this.#measuring ??= measureIndexes(database)
      .then(({ size }) => {
        this.#reading = { at: now, size };
        return size;
      })
      .finally(() => {
        this.#measuring = undefined;
      });
    return this.#measuring;
  }

  /**
   * Whether there is room where this process takes the installation for full: because another
   * process made some since, or because this one begins to.
   */
  async #look(): Promise<boolean> {
    const { database, clock, logger, lists, maxBytes } = this.#options;
    const now = clock.now();
    if (this.#fullAt !== undefined && isRecent(this.#fullAt, now.getTime())) {
      return false;
    }
    const options: RoomOptions = { now, listed: await lists.listedRefs() };
    const found = await findRoom(database, {
      ...options,
      noteMs: READ_NOTE_MS,
      target: Math.floor(maxBytes * (1 - ROOM_SHARE)),
      limit: ROOM_PASS_LIMIT,
    });
    const { held, removable } = found;
    this.#reading = { at: now.getTime(), size: held };
    if (held < maxBytes) {
      return true;
    }
    // Where even all of what may go leaves none, nothing goes.
    if (held - removable >= maxBytes) {
      this.#fullAt = now.getTime();
      logger.warn(
        { size: held, capacity: maxBytes, removable },
        "the installation holds as much index as it may, so a commit that has no index is given none",
      );
      return false;
    }
    this.#fullAt = undefined;
    this.#ceiling = Math.min(this.#ceiling, held + maxBytes * ROOM_SHARE);
    this.#making = this.#make(found, options).finally(() => {
      this.#making = undefined;
    });
    return true;
  }

  /** Removes what was found, and says how much that was. */
  async #make(found: RoomFound, options: RoomOptions): Promise<void> {
    const { database, clock, logger, maxBytes } = this.#options;
    try {
      const made = await makeRoom(database, found.going, {
        ...options,
        stop: () => this.#closing,
      });
      for (const failure of made.failures) {
        logger.warn(
          { err: failure.error, snapshot: failure.snapshotId, commit: failure.commitSha },
          "an index could not be removed to make room, and is kept as if it was read now",
        );
      }
      if (made.snapshots > 0) {
        logger.info(
          {
            snapshots: made.snapshots,
            entries: made.entries,
            blobs: made.blobs,
            removed: made.size,
            size: found.held,
            capacity: maxBytes,
          },
          "the indexes read longest ago were removed to make room for new ones",
        );
      }
    } catch (error) {
      // Not to be tried again by every commit that asks.
      this.#fullAt = clock.now().getTime();
      logger.warn({ err: error }, "no room could be made for new indexes");
    } finally {
      // Whatever went, went from what the installation holds: read again by the next to ask.
      this.#reading = undefined;
    }
  }
}

/** Whether what was seen `at` is believed still. A clock that ran ahead saw nothing newer. */
function isRecent(at: number, now: number): boolean {
  return now - at >= 0 && now - at < CAPACITY_READING_MS;
}
