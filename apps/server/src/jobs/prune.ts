import type { Clock } from "@skillcdn/core";
import { type Database, type PruneResult, pruneSnapshots } from "@skillcdn/db";
import type { Logger } from "../logger.js";
import type { OperatorLists } from "../operator/lists.js";

// Which indexes go (ADR-0086, ADR-0145): the index of a commit that no ref of a pack points at
// or pointed at last, once nobody has read it for the configured time. A ref somebody asked for
// keeps its commit and the one before it for as long as it is remembered, where the repository
// is a pack; a pinned commit, a commit a ref moved on from, and every commit of a repository
// that is no pack, live by being read. Run hourly by the worker, each index in a
// transaction of its own, for a bounded time and number at a time (ADR-0139), so that a backlog
// drains over the hours after it is turned on, however large the indexes in it are.

/** How many indexes one pass removes at most, the longest unread first. */
export const PRUNE_LIMIT = 500;

/**
 * How long a pass goes on taking the next index: well inside the time the queue gives a job
 * (`expireInSeconds` of the queue), the index it is at when the time is up finished first.
 */
export const PRUNE_PASS_MS = 5 * 60_000;

export interface PruneDependencies {
  readonly database: Database;
  readonly clock: Clock;
  /** How long an index nothing points at is kept after it was last read. */
  readonly retentionMs: number;
  /** The operator's lists: a repository listed is a pack whatever it holds (ADR-0072). */
  readonly lists: Pick<OperatorLists, "listedKeys">;
  readonly logger: Logger;
  readonly limit?: number | undefined;
  /** Aborted when the worker stops: the pass ends after the index it is at. */
  readonly signal?: AbortSignal | undefined;
}

export async function pruneIndexes(deps: PruneDependencies): Promise<PruneResult> {
  const now = deps.clock.now();
  const started = now.getTime();
  const removed = await pruneSnapshots(deps.database, {
    now,
    before: new Date(started - deps.retentionMs),
    limit: deps.limit ?? PRUNE_LIMIT,
    listed: await deps.lists.listedKeys(),
    stop: () =>
      deps.signal?.aborted === true || deps.clock.now().getTime() - started >= PRUNE_PASS_MS,
  });
  for (const failure of removed.failures) {
    deps.logger.warn(
      {
        err: failure.error,
        snapshot: failure.snapshotId,
        repo: failure.repoId,
        commit: failure.commitSha,
      },
      "an index nothing keeps could not be removed, and is kept as if it was read now",
    );
  }
  if (removed.snapshots > 0) {
    deps.logger.info(
      { snapshots: removed.snapshots, entries: removed.entries, blobs: removed.blobs },
      "indexes nothing points at and nobody read were removed",
    );
  }
  return removed;
}
