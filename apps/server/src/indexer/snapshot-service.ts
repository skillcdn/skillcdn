import {
  type BlobStore,
  type Clock,
  DomainError,
  type GitHost,
  GitHostError,
  type IndexLimits,
  type IndexSubstitute,
  type NewestCommit,
  RequestLimitedError,
  type UsageSink,
} from "@skillcdn/core";
import {
  BODY_GONE,
  claimSnapshot,
  type Database,
  ensureSnapshot,
  evictSnapshots,
  failSnapshot,
  findSnapshotOfCommit,
  getSnapshot,
  type KeepBounds,
  releaseSnapshot,
  renewSnapshotLease,
  type SnapshotRecord,
  type SnapshotScope,
  touchSnapshot,
  writeSnapshotIndex,
} from "@skillcdn/db";
import { buildSnapshotIndex, INDEX_VERSION, MIN_SERVABLE_INDEX_VERSION } from "@skillcdn/indexer";
import { INDEX_TIMEOUT_MS } from "../config/config.js";
import type { Limits } from "../limits/limits.js";
import type { Logger } from "../logger.js";
import type { Mount } from "../mounts/mount-service.js";
import { type IndexCapacity, IndexStoreFullError, READ_NOTE_MS } from "./capacity.js";

export type SnapshotOutcome =
  | { readonly status: "ready"; readonly snapshot: SnapshotRecord }
  | { readonly status: "indexing" }
  | { readonly status: "failed"; readonly errorCode: string };

/**
 * What a mount is served from (ADR-0068): the index of its commit, or, while that is not ready,
 * another served in its place, `substitute` saying which and why; or why there is nothing.
 */
export type ServingOutcome =
  | {
      readonly status: "ready";
      readonly snapshot: SnapshotRecord;
      readonly substitute?: IndexSubstitute | undefined;
    }
  | { readonly status: "indexing" }
  | { readonly status: "failed"; readonly errorCode: string };

export interface SnapshotServiceOptions {
  readonly database: Database;
  readonly gitHost: GitHost;
  readonly blobStore: BlobStore;
  readonly clock: Clock;
  readonly usage: UsageSink;
  readonly logger: Logger;
  readonly limits: IndexLimits;
  /** Indexing runs at once in this process. More than that stays pending for someone else. */
  readonly concurrency: number;
  readonly leaseMs: number;
  /**
   * How long one indexing may take, from its claim until its index is written, whatever it waits
   * for: past that it fails as `indexer.timeout`, its slot is given back, and it is tried again
   * after a backoff (ADR-0159). {@link INDEX_TIMEOUT_MS} when left out.
   */
  readonly timeoutMs?: number | undefined;
  /** A token for each claim, which nothing else must be able to guess or repeat. */
  readonly newLeaseOwner: () => string;
  /** How often a waiting request looks at the database. */
  readonly pollMs?: number;
  /**
   * The lowest version of the reading rules whose index is served while a commit's index is
   * rebuilt under newer ones (ADR-0068): the indexer's floor, unless a test says otherwise.
   */
  readonly minServableIndexVersion?: number | undefined;
  /**
   * Whether the deployment searches across its packs (`HUB_SEARCH`): an index written of a
   * snapshot that search covers is copied for its words then (ADR-0104). True unless said.
   */
  readonly hub?: boolean | undefined;
  /**
   * What follows an index this process wrote: the embedding of its sections, queued for the
   * worker (ADR-0064). A failure here is logged and the index stands; the worker's sweep finds
   * what was not queued.
   */
  readonly onIndexed?: OnIndexed | undefined;
  /**
   * What counts the indexing a request starts for its client (ADR-0165): asked before the row
   * of a commit is made, or sent back to be rebuilt, and nowhere else. Left out, and for work
   * that is no request's, nothing is counted.
   */
  readonly rateLimits?: Pick<Limits, "admit"> | undefined;
  /**
   * How much index the installation holds (ADR-0199): asked before the row of a commit that has
   * none is made, whoever asks for it, a request or the worker. Left out, there is no bound. It
   * is this service's to end: what it removes to make room is waited for as an indexing is.
   */
  readonly capacity?: Pick<IndexCapacity, "admit" | "wrote" | "idle" | "close"> | undefined;
  /**
   * How many indexes no ref holds a repository and an account keep (ADR-0199): what is over is
   * removed after each index this process writes. Left out, every one is kept.
   */
  readonly keep?: KeepBounds | undefined;
}

/** The outcome of a mount's own commit, with the last state seen of its snapshot. */
interface Held {
  readonly outcome: SnapshotOutcome;
  readonly snapshot: SnapshotRecord | undefined;
}

/** A snapshot this process just indexed, as what follows it needs it named. */
export interface IndexedSnapshot extends SnapshotScope {
  readonly repoId: string;
  readonly commitSha: string;
}

/** What follows an index, run by the indexing that wrote it. */
export type OnIndexed = (mount: Mount, snapshot: IndexedSnapshot) => Promise<void>;

const FIRST_RETRY_MS = 30_000;
const MAX_RETRY_MS = 3_600_000;
/**
 * How many indexes over what is kept one indexing removes after it wrote its own (ADR-0199):
 * each index written adds one at most, so more than one is a backlog, drained a few at a time.
 */
export const KEEP_PASS_LIMIT = 10;

/**
 * The failures of an indexing that no retry mends (ADR-0158): the same commit, read under the
 * same reading rules, fails the same way however often it is tried. Such a commit is tried again
 * only under newer rules, and a new commit is a snapshot of its own. Every other failure, a host
 * that could not be reached or ran out of time among them, is tried again after a backoff.
 */
export const PERMANENT_INDEX_FAILURES: ReadonlySet<string> = new Set([
  // The listing of the tree is incomplete, or holds more manifests than the tree limit admits.
  "indexer.tree_truncated",
]);

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * Builds indexes lazily, inside the api process. The snapshot row is the source of truth: a claim
 * on it decides who indexes, across every replica, and a request only ever waits on the row. When
 * the worker role arrives it takes over the claiming; nothing else has to change.
 */
export class SnapshotService {
  readonly #options: SnapshotServiceOptions;
  /** What holds a slot, by snapshot: from before its claim until its indexing has ended. */
  readonly #running = new Map<string, { done: Promise<void>; abort: AbortController }>();
  /** The starts in flight: a snapshot row being made or claimed, before anything runs for it. */
  readonly #starting = new Set<Promise<SnapshotRecord>>();
  /** The notes of a read being written, by snapshot: whether the index is there still. */
  readonly #noting = new Map<string, Promise<boolean>>();
  #closing = false;

  constructor(options: SnapshotServiceOptions) {
    this.#options = options;
  }

  /**
   * Makes sure indexing of the mount's commit has started, without waiting for it. Nothing is
   * started while the installation holds as much index as it may (ADR-0199): the read that
   * follows says so.
   */
  async warm(mount: Mount): Promise<void> {
    try {
      await this.#ensureStarted(mount);
    } catch (error) {
      if (!(error instanceof IndexStoreFullError)) {
        throw error;
      }
    }
  }

  /**
   * The index for a mount, waiting up to `budgetMs` for it to be built. Past the budget the
   * answer is `indexing`, and indexing continues.
   *
   * `indexed` is what follows the index where this call is the one that starts it, in place of
   * the service's own: the indexing runs it once the index is written, so a caller whose budget
   * ran out still has it done, and done once. A call that finds the commit indexed, or being
   * indexed, leaves what follows to whoever started it.
   */
  async ready(mount: Mount, budgetMs: number, indexed?: OnIndexed): Promise<SnapshotOutcome> {
    return (await this.#await(mount, budgetMs, indexed)).outcome;
  }

  /**
   * What the mount is served from (ADR-0068): the index of its commit when that is ready within
   * the budget; else, for a moving ref, the commit's own index under the previous reading rules
   * while it is rebuilt, or the index of the ref's previous commit, each with the newest commit's
   * state beside it; else why there is nothing to serve. A pinned address is its commit alone.
   * A mount that may not start indexing (ADR-0074) is served what is there, without waiting.
   * So is a request whose client has started as many indexings as it may for now (ADR-0165);
   * where nothing is there to serve it, the call rejects with the `RequestLimitedError`.
   */
  async serving(mount: Mount, budgetMs: number): Promise<ServingOutcome> {
    const served = await this.#serving(mount, budgetMs);
    // A look that starts nothing keeps nothing either (ADR-0074).
    if (served.status !== "ready" || mount.startsIndexing === false) {
      return served;
    }
    // An index that went since it was looked up answers nothing: what is there now does.
    return (await this.#noteRead(served.snapshot)) ? served : this.#serving(mount, budgetMs);
  }

  /**
   * Notes on an index that it was read, at most once in {@link READ_NOTE_MS}: what keeps the
   * index of a commit no ref points at (ADR-0086), and what puts any index among the last to be
   * removed to make room (ADR-0199). The read waits for the note where one is due, so that an
   * index found to be removed before is there for as long as the request takes; requests for one
   * index wait for one note. False where the index went meanwhile.
   */
  #noteRead(snapshot: SnapshotRecord): Promise<boolean> {
    const { database, clock, logger } = this.#options;
    const now = clock.now();
    if (now.getTime() - snapshot.readAt.getTime() < READ_NOTE_MS) {
      return Promise.resolve(true);
    }
    const under = this.#noting.get(snapshot.id);
    if (under !== undefined) {
      return under;
    }
    const scope = { accountId: snapshot.accountId, snapshotId: snapshot.id };
    const noted = touchSnapshot(database, scope, now, READ_NOTE_MS)
      // Nothing written: another process noted a read, or the index is no more.
      .then(async (written) => written || (await getSnapshot(database, scope)) !== undefined)
      .catch((error: unknown) => {
        logger.warn({ err: error, snapshot: snapshot.id }, "a read could not be noted");
        return true;
      })
      .finally(() => {
        this.#noting.delete(snapshot.id);
      });
    this.#noting.set(snapshot.id, noted);
    return noted;
  }

  async #serving(mount: Mount, budgetMs: number): Promise<ServingOutcome> {
    let refused: RequestLimitedError | undefined;
    let awaited: Held;
    try {
      awaited =
        mount.startsIndexing === false
          ? await this.#held(mount)
          : await this.#await(mount, budgetMs);
    } catch (error) {
      if (!(error instanceof RequestLimitedError)) {
        throw error;
      }
      // Nothing was started for this request: what is held of the commit answers it, as it
      // answers a look that starts nothing, and where nothing is held the refusal does.
      refused = error;
      awaited = await this.#held(mount);
    }
    const served = await this.#substituted(mount, awaited);
    if (refused !== undefined && served.status !== "ready") {
      throw refused;
    }
    return served;
  }

  /** The outcome of a mount's own commit, or the index that is served in its place (ADR-0068). */
  async #substituted(mount: Mount, { outcome, snapshot }: Held): Promise<ServingOutcome> {
    if (outcome.status === "ready" || mount.address.ref?.kind === "commit") {
      return outcome;
    }
    const newest: NewestCommit =
      outcome.status === "indexing"
        ? { commit: mount.commit, status: "indexing" }
        : { commit: mount.commit, status: "failed", errorCode: outcome.errorCode };
    const floor = Math.max(1, this.#options.minServableIndexVersion ?? MIN_SERVABLE_INDEX_VERSION);
    // The commit's own index under the rules before: a rebuild replaces its entries in one
    // transaction, so until then they are the index that was served a moment ago.
    if (snapshot !== undefined && snapshot.indexVersion >= floor) {
      return { status: "ready", snapshot, substitute: { commit: snapshot.commitSha, newest } };
    }
    const previous = mount.previousCommit;
    if (previous === undefined || previous === mount.commit) {
      return outcome;
    }
    const last = await findSnapshotOfCommit(
      this.#options.database,
      { accountId: mount.repo.accountId, repoId: mount.repo.id },
      previous,
    );
    if (last === undefined || last.indexVersion < floor) {
      return outcome;
    }
    return { status: "ready", snapshot: last, substitute: { commit: last.commitSha, newest } };
  }

  /**
   * The outcome for a mount as the database holds its commit, starting and claiming nothing: a
   * commit never started, or being built, is `indexing` to whoever reads it this way, and what
   * its row holds may still be served in its place.
   */
  async #held(
    mount: Mount,
  ): Promise<{ readonly outcome: SnapshotOutcome; readonly snapshot: SnapshotRecord | undefined }> {
    const snapshot = await findSnapshotOfCommit(
      this.#options.database,
      { accountId: mount.repo.accountId, repoId: mount.repo.id },
      mount.commit,
    );
    if (snapshot?.status === "ready" && snapshot.indexVersion >= INDEX_VERSION) {
      return { outcome: { status: "ready", snapshot }, snapshot };
    }
    if (snapshot?.status === "failed") {
      return {
        outcome: { status: "failed", errorCode: snapshot.errorCode ?? "unknown" },
        snapshot,
      };
    }
    return { outcome: { status: "indexing" }, snapshot };
  }

  /**
   * The outcome for a mount within the budget, with the last state seen of its own snapshot. A
   * commit that has no index while the installation holds as much as it may (ADR-0199) is one
   * that could not be indexed: nothing is written of it, so the next request asks again, and
   * what is served in its place is as for any commit that failed.
   */
  async #await(mount: Mount, budgetMs: number, indexed?: OnIndexed): Promise<Held> {
    try {
      return await this.#awaited(mount, budgetMs, indexed);
    } catch (error) {
      if (!(error instanceof IndexStoreFullError)) {
        throw error;
      }
      return { outcome: { status: "failed", errorCode: error.code }, snapshot: undefined };
    }
  }

  async #awaited(mount: Mount, budgetMs: number, indexed?: OnIndexed): Promise<Held> {
    const { database, clock } = this.#options;
    let snapshot = await this.#ensureStarted(mount, indexed);
    const scope = { accountId: snapshot.accountId, snapshotId: snapshot.id };
    const deadline = clock.now().getTime() + budgetMs;

    while (true) {
      if (snapshot.status === "ready") {
        return { outcome: { status: "ready", snapshot }, snapshot };
      }
      // A failure that is due for a retry was just claimed again by #ensureStarted; one that is
      // not due, or that no retry mends, is reported, so that a broken repository does not make
      // every call wait.
      if (snapshot.status === "failed") {
        return {
          outcome: { status: "failed", errorCode: snapshot.errorCode ?? "unknown" },
          snapshot,
        };
      }
      const remaining = deadline - clock.now().getTime();
      if (remaining <= 0) {
        return { outcome: { status: "indexing" }, snapshot };
      }
      const local = this.#running.get(snapshot.id)?.done;
      const pause = sleep(Math.min(remaining, this.#options.pollMs ?? 300));
      await (local === undefined ? pause : Promise.race([local, pause]));
      const latest = await getSnapshot(database, scope);
      if (latest === undefined) {
        return {
          outcome: { status: "failed", errorCode: "snapshot.missing" },
          snapshot: undefined,
        };
      }
      snapshot = latest;
      if (snapshot.status === "pending") {
        // Released by a process that shut down, or never claimed: try to pick it up.
        snapshot = await this.#ensureStarted(mount, indexed);
      }
    }
  }

  /**
   * Resolves when the indexing that is running right now has finished, however it ends, and
   * when nothing is about to start: a request starts indexing without waiting for it, so a start
   * may still be claiming its row when the response is out, and what it starts counts as running.
   * So does the removal of indexes that makes room for one.
   */
  async idle(): Promise<void> {
    while (this.#starting.size > 0 || this.#running.size > 0) {
      await Promise.allSettled([
        ...this.#starting,
        ...[...this.#running.values()].map(({ done }) => done),
      ]);
    }
    await this.#options.capacity?.idle();
  }

  /**
   * Stops claiming, aborts what is running and hands the rows back for another process. Resolves
   * when nothing is on its way any more, so that the database may be closed.
   */
  async close(): Promise<void> {
    this.#closing = true;
    for (const { abort } of this.#running.values()) {
      abort.abort(new DOMException("shutting down", "AbortError"));
    }
    const removed = this.#options.capacity?.close();
    await this.idle();
    await removed;
  }

  async #ensureStarted(mount: Mount, indexed?: OnIndexed): Promise<SnapshotRecord> {
    const pending = this.#start(mount, indexed);
    this.#starting.add(pending);
    try {
      return await pending;
    } finally {
      this.#starting.delete(pending);
    }
  }

  async #start(mount: Mount, indexed?: OnIndexed): Promise<SnapshotRecord> {
    const { database, clock, concurrency, leaseMs } = this.#options;
    const { rateLimits, capacity } = this.#options;
    const snapshot = await ensureSnapshot(
      database,
      { accountId: mount.repo.accountId, repoId: mount.repo.id },
      mount.commit,
      INDEX_VERSION,
      clock.now(),
      async (what) => {
        // The index of a commit that has none adds to what the installation holds, which is
        // asked first: a request that starts nothing is not counted (ADR-0199). One read again
        // under newer rules takes the place of what is there.
        if (what === "new") {
          await capacity?.admit();
        }
        // A commit nobody asked for before, or one to be read again under newer rules, is an
        // indexing this call starts: counted for the request's client, which may be refused it.
        await rateLimits?.admit("index");
      },
    );
    if (
      snapshot.status === "ready" ||
      this.#closing ||
      this.#running.has(snapshot.id) ||
      this.#running.size >= concurrency
    ) {
      return snapshot;
    }
    const scope = { accountId: snapshot.accountId, snapshotId: snapshot.id };
    const owner = this.#options.newLeaseOwner();
    const claim = claimSnapshot(database, scope, owner, clock.now(), leaseMs);
    const abort = new AbortController();
    // An index written of a commit that had none is one more of the installation's; one written
    // again takes the place of what was there.
    const first = snapshot.indexVersion === 0;
    const done = claim
      .then(
        (claimed) =>
          claimed === undefined
            ? undefined
            : this.#index(mount, scope, owner, abort.signal, first, indexed),
        // A claim that failed is told to whoever asked for it, below.
        () => undefined,
      )
      .catch((error: unknown) => {
        // Indexing records its own failures. Whatever still escapes, such as the database going
        // away while a failure is recorded, must not become an unhandled rejection.
        this.#options.logger.error(
          { err: error, snapshot: snapshot.id },
          "indexing failed outside its own handling",
        );
      })
      .finally(() => {
        this.#running.delete(snapshot.id);
      });
    // Before the claim is through, and with nothing awaited since the look at the slots: the slot
    // is taken for whoever starts next, and a process that stops meanwhile aborts this as well.
    this.#running.set(snapshot.id, { done, abort });
    return (await claim) ?? snapshot;
  }

  /**
   * Removes what the account of an index just written keeps over its bounds of indexes no ref
   * holds (ADR-0199), the longest unread first and a few at a time. A failure is logged and the
   * index stands: the next index written of the account finds what is left.
   */
  async #keepWithin(mount: Mount, signal: AbortSignal, log: Logger): Promise<void> {
    const { database, clock, keep } = this.#options;
    if (keep === undefined || (keep.perRepository <= 0 && keep.perAccount <= 0)) {
      return;
    }
    try {
      const removed = await evictSnapshots(database, mount.repo.accountId, {
        now: clock.now(),
        keep,
        limit: KEEP_PASS_LIMIT,
        stop: () => signal.aborted,
      });
      for (const failure of removed.failures) {
        log.warn(
          { err: failure.error, snapshot: failure.snapshotId, removing: failure.commitSha },
          "an index over what is kept could not be removed, and is kept as if it was read now",
        );
      }
      if (removed.snapshots > 0) {
        log.info(
          { snapshots: removed.snapshots, entries: removed.entries, blobs: removed.blobs },
          "indexes no ref points at were removed, over what a repository and an account keep",
        );
      }
    } catch (error) {
      log.warn({ err: error }, "the indexes over what is kept could not be removed");
    }
  }

  async #index(
    mount: Mount,
    scope: SnapshotScope,
    owner: string,
    signal: AbortSignal,
    first: boolean,
    indexed?: OnIndexed,
  ): Promise<void> {
    const { database, gitHost, blobStore, clock, usage, logger, leaseMs } = this.#options;
    const log = logger.child({
      repo: `${mount.coordinates.owner}/${mount.coordinates.repo}`,
      commit: mount.commit,
      account: mount.repo.accountId,
    });
    const started = clock.now().getTime();
    const renewal = setInterval(() => {
      renewSnapshotLease(database, scope, owner, clock.now(), leaseMs).catch((error: unknown) => {
        log.warn({ err: error }, "could not renew the indexing lease");
      });
    }, leaseMs / 3);
    // The time the indexing may take: past it the work is abandoned where it stands, which the
    // signal tells the indexer, and the failure is recorded here without waiting for it to stop,
    // so that a host that never answers keeps no slot (ADR-0159).
    const timeoutMs = this.#options.timeoutMs ?? INDEX_TIMEOUT_MS;
    const overtime = new AbortController();
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<never>((_, reject) => {
      deadline = setTimeout(() => {
        const error = new DomainError(
          "indexer.timeout",
          `indexing took longer than ${Math.round(timeoutMs / 1000)} seconds`,
        );
        overtime.abort(error);
        reject(error);
      }, timeoutMs);
    });
    const bounded = AbortSignal.any([signal, overtime.signal]);

    try {
      const build = async () => {
        // The process may have been told to stop while the claim was on its way.
        bounded.throwIfAborted();
        const index = await buildSnapshotIndex({
          gitHost,
          blobStore,
          coordinates: mount.coordinates,
          repository: {
            host: mount.coordinates.host,
            owner: mount.repo.repository.owner.login,
            name: mount.repo.repository.name,
          },
          commit: mount.commit,
          limits: { ...this.#options.limits, ...mount.limits },
          signal: bounded,
        });
        bounded.throwIfAborted();
        const written = await writeSnapshotIndex(database, scope, owner, index, clock.now(), {
          hub: this.#options.hub ?? true,
        });
        return { index, written };
      };
      const work = build().catch((error: unknown) => {
        // A file it read from the store went with another index before this one was written, as
        // the index of the commit before does: what is gone is fetched now, and the rest is there.
        if (error instanceof DomainError && error.code === BODY_GONE) {
          log.info("a stored file went while the commit was indexed; it is indexed again");
          return build();
        }
        throw error;
      });
      // Work abandoned at the deadline ends on its own; its failure is the deadline's.
      work.catch(() => {});
      const { index, written } = await Promise.race([work, timedOut]);
      clearTimeout(deadline);
      if (!written) {
        log.warn("lost the indexing lease before the index was written");
        return;
      }
      if (first) {
        this.#options.capacity?.wrote({
          entries: index.entries.length,
          bytes: index.indexedBytes,
        });
      }
      const searchable = index.entries.filter((entry) => entry.searchable).length;
      log.info(
        {
          files: index.entries.length,
          searchable,
          truncated: index.truncated,
          skipped: index.diagnostics.length,
          ms: clock.now().getTime() - started,
        },
        "indexed",
      );
      usage.record({
        type: "index_completed",
        at: clock.now(),
        hostAccountId: mount.repo.repository.owner.hostAccountId,
        hostRepoId: mount.repo.repository.hostRepoId,
        subject: "index",
        quantity: searchable,
        unit: "file",
      });
      // Whoever started this indexing said what follows it, or the service's own does: run here,
      // where the index is written, and never by a caller that may have stopped waiting.
      const follows = indexed ?? this.#options.onIndexed;
      if (follows !== undefined) {
        try {
          await follows(mount, {
            ...scope,
            repoId: mount.repo.id,
            commitSha: mount.commit,
          });
        } catch (error) {
          log.warn({ err: error }, "what follows the index could not be queued");
        }
      }
      await this.#keepWithin(mount, signal, log);
    } catch (error) {
      if (signal.aborted) {
        await releaseSnapshot(database, scope, owner, clock.now()).catch(() => {});
        log.info("indexing interrupted; the snapshot was handed back");
        return;
      }
      const errorCode = error instanceof DomainError ? error.code : "indexer.failed";
      if (PERMANENT_INDEX_FAILURES.has(errorCode)) {
        await failSnapshot(database, scope, owner, {
          errorCode,
          permanentUnder: INDEX_VERSION,
          now: clock.now(),
        }).catch(() => {});
        log.error({ err: error, errorCode, permanent: true }, "indexing failed");
        return;
      }
      const attempts = await getSnapshot(database, scope).then(
        (row) => row?.attempts ?? 1,
        () => 1,
      );
      const hinted = error instanceof GitHostError ? error.retryAfterSeconds : undefined;
      const backoff = Math.min(FIRST_RETRY_MS * 2 ** (attempts - 1), MAX_RETRY_MS);
      const retryInMs = Math.max(backoff, (hinted ?? 0) * 1000);
      await failSnapshot(database, scope, owner, {
        errorCode,
        retryAt: new Date(clock.now().getTime() + retryInMs),
        now: clock.now(),
      }).catch(() => {});
      log.error({ err: error, errorCode, retryInMs }, "indexing failed");
    } finally {
      clearInterval(renewal);
      clearTimeout(deadline);
    }
  }
}
