import { findSnapshotOfCommit, measureIndexes, type RepoScope } from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { expect } from "vitest";
import { INDEX_FULL } from "../indexer/capacity.js";
import { createIndexAhead } from "../jobs/index-ahead.js";
import type { IndexJob } from "../jobs/queues.js";
import { createWorker } from "../jobs/worker.js";
import { movableClock, standingClock } from "./clock.js";
import { createFixtureHost, fixtureCommits } from "./fixture-host.js";
import { createHarness, type Harness, type HarnessOptions } from "./harness.js";
import { noLists, recordingQueue, workerConfig } from "./jobs.js";
import { recordingLogger } from "./logs.js";
import { addressOf, repoOf, servedFrom } from "./mounts.js";

// What the tests of how much index a deployment keeps set up (ADR-0199). Every fixture
// repository is of one account, and the bounds count by the account and by the installation: each
// deployment has a database of its own.

export const SINGLE = "/gh/acme/single-skill";
export const MULTI = "/gh/acme/multi-skill";
export const MANIFEST = "/gh/acme/with-manifest";

/** What the log says while the installation is full and nothing makes room. */
export const FULL_WARNING =
  "the installation holds as much index as it may, so a commit that has no index is given none";
/** What it says where indexes went for others. */
export const ROOM_MADE = "the indexes read longest ago were removed to make room for new ones";
/** What a commit is answered with that is given no index. */
export const REFUSED = { status: "failed", errorCode: INDEX_FULL };

export const messagesOf = (h: Pick<Harness, "logs">, message: string) =>
  h.logs.filter((line) => line.msg === message);

/**
 * The deployments of a test file, on the server of `databaseUrl`; `end` is run after each test
 * and ends what it set up.
 */
export function boundedDeployments(databaseUrl: string = DEV_DATABASE_URL) {
  const ending: (() => Promise<void>)[] = [];

  async function ownDatabase(): Promise<TestDatabase> {
    const made = await createTestDatabase(databaseUrl);
    ending.push(() => made.drop());
    return made;
  }

  /** A deployment over a database and a fixture host of its own, on a clock the test moves. */
  async function deployment(variant: string, options: HarnessOptions) {
    const made = await ownDatabase();
    const host = createFixtureHost(variant);
    const clock = movableClock();
    // Refs are resolved on every request, so that a push is seen at once.
    const h = createHarness(made, { host, clock, ttlMs: 0, ...options });
    /** Reads a commit an address is pinned to until it is served, a moment after the read before. */
    const readPinned = async (address: string, commit: string) => {
      clock.advance(1000);
      await servedFrom(h, `${address}@${commit}`, commit);
      // What is over what is kept goes once the index is written, which no request waits for.
      await h.snapshots.idle();
    };
    /** The state of the index of a commit of a repository of `acme`; `undefined` where there is none. */
    const stateOf = async (repo: string, commit: string) => {
      const known = await repoOf(made.database, repo);
      const scope = { accountId: known.accountId, repoId: known.id };
      return (await findSnapshotOfCommit(made.database, scope, commit))?.status;
    };
    return {
      testDatabase: made,
      database: made.database,
      host,
      clock,
      h,
      commits: fixtureCommits(variant),
      readPinned,
      stateOf,
      /** What the installation holds of indexes in all. */
      held: () => measureIndexes(made.database),
    };
  }

  /** A worker that indexes every pack ahead of requests, with room for nothing beside an index. */
  async function aheadOf(variant: string) {
    const made = await ownDatabase();
    const clock = standingClock("2026-05-01T00:00:00Z");
    const host = createFixtureHost(variant);
    const { jobs, sent } = recordingQueue<IndexJob>();
    const { logger, lines } = recordingLogger();
    const config = { scope: "packs" as const, intervalMs: 60_000, limit: 50 };
    const worker = createWorker(workerConfig({ indexing: { ahead: config, capacityBytes: 1 } }), {
      database: made.database,
      jobs,
      gitHost: host,
      embedder: undefined,
      clock,
      logger,
    });
    ending.push(() => worker.close(1000));
    const ahead = createIndexAhead({
      database: made.database,
      jobs,
      mounts: worker.mounts,
      snapshots: worker.snapshots,
      lists: noLists,
      config,
      clock,
      logger,
    });
    /** Asks for an address as a request does, and answers what the database keeps it under. */
    const read = async (address: string): Promise<RepoScope> => {
      const mount = await worker.mounts.resolve(addressOf(address));
      expect((await worker.snapshots.ready(mount, 10_000)).status).toBe("ready");
      await worker.snapshots.idle();
      return { accountId: mount.repo.accountId, repoId: mount.repo.id };
    };
    /** The addresses a pass queues a look at. */
    const looked = async (): Promise<string[]> => {
      sent.length = 0;
      await ahead.look();
      return sent.map(({ job }) => job.address);
    };
    return { made, clock, host, sent, lines, worker, ahead, read, looked };
  }

  /** Ends what was set up since it last did, the last first: a worker before its database. */
  async function end(): Promise<void> {
    for (const one of ending.splice(0).reverse()) {
      await one();
    }
  }

  return { deployment, aheadOf, end };
}
