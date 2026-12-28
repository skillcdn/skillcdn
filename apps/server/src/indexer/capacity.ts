import { type Clock, DomainError } from "@skillcdn/core";
import { type Database, measureIndexes, sizeOfIndexes } from "@skillcdn/db";
import type { Logger } from "../logger.js";

// How much index an installation holds (ADR-0199). Every commit asked for leaves an index, and
// what bounds how fast a client asks does not bound how much is left: so the installation holds
// only so much, counted as the indexes count themselves, and past it a commit that has no index
// is given none, while every index there is goes on being served and rebuilt. The count is read
// from the rows of the snapshots, one for each index, and believed for a while by the process
// that read it: a figure of the whole installation and no person's, so each process may keep
// its own, and one that is a minute old only lets the last indexes in a little late or early.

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

export interface IndexCapacityOptions {
  readonly database: Database;
  readonly clock: Clock;
  readonly logger: Logger;
  /**
   * How much index the installation holds before a commit that has none is given none, in bytes
   * as `sizeOfIndexes` counts them (`INDEX_CAPACITY_BYTES`); 0 is no bound.
   */
  readonly maxBytes: number;
}

export class IndexCapacity {
  readonly #options: IndexCapacityOptions;
  /** What the installation held when this process last read it, with what it wrote since. */
  #reading: { readonly at: number; size: number } | undefined;
  /** The reading under way, shared by everyone who asks meanwhile. */
  #measuring: Promise<number> | undefined;
  /** When this process last said that the installation is full; `undefined` while it is not. */
  #saidAt: number | undefined;

  constructor(options: IndexCapacityOptions) {
    this.#options = options;
  }

  /**
   * Asked before the index of a commit that has none is started: rejects with an
   * {@link IndexStoreFullError} while the installation holds as much as it may, and says so in
   * the log, once in the time a reading is believed and once more when there is room again.
   */
  async admit(): Promise<void> {
    const { maxBytes, clock, logger } = this.#options;
    if (maxBytes <= 0) {
      return;
    }
    const size = await this.#size();
    if (size < maxBytes) {
      if (this.#saidAt !== undefined) {
        this.#saidAt = undefined;
        logger.info(
          { size, capacity: maxBytes },
          "the installation has room for new indexes again",
        );
      }
      return;
    }
    const now = clock.now().getTime();
    const since = this.#saidAt === undefined ? undefined : now - this.#saidAt;
    if (since === undefined || since < 0 || since >= CAPACITY_READING_MS) {
      this.#saidAt = now;
      logger.warn(
        { size, capacity: maxBytes },
        "the installation holds as much index as it may, so a commit that has no index is given none",
      );
    }
    throw new IndexStoreFullError();
  }

  /** Counts an index this process wrote in what it believes the installation holds. */
  wrote(index: { readonly entries: number; readonly bytes: number }): void {
    if (this.#reading !== undefined) {
      this.#reading.size += sizeOfIndexes(index);
    }
  }

  /** What the installation holds: the reading of this process while it is believed, or a new one. */
  #size(): Promise<number> {
    const { database, clock } = this.#options;
    const now = clock.now().getTime();
    const reading = this.#reading;
    // A reading a clock that ran ahead took is no newer than one whose time is up.
    const age = reading === undefined ? undefined : now - reading.at;
    if (reading !== undefined && age !== undefined && age >= 0 && age < CAPACITY_READING_MS) {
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
}
