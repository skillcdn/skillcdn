import {
  createJobQueue,
  getSnapshotEmbedding,
  type JobQueue,
  type SnapshotScope,
} from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  EMBED_QUEUE,
  type EmbedJob,
  embedJobKey,
  ensureJobQueues,
  HUB_QUEUE,
  INDEX_QUEUE,
  SWEEP_QUEUE,
  sendEmbedJob,
} from "./jobs/queues.js";
import { sweepEmbeddings } from "./jobs/sweep.js";
import { createWorker, type Worker } from "./jobs/worker.js";
import { OperatorLists } from "./operator/lists.js";
import { HASH_KEY, hashEmbedder } from "./testing/embedders.js";
import { createFixtureHost } from "./testing/fixture-host.js";
import { jobOf, QUICK_QUEUES, workerConfig } from "./testing/jobs.js";
import { recordingLogger } from "./testing/logs.js";
import {
  MANIFEST_FILE,
  type MadeSnapshot,
  type MadeSnapshotOptions,
  makeSnapshot,
  SKILL_FILE,
} from "./testing/made-snapshot.js";

// A worker that starts while one of the build before still runs, as the rollout contract lets
// the two overlap (ADR-0073): what an older build queued, and what waits since its repository's
// rank changed, is given the priority of its rank before a slice is taken; nothing is queued
// beside a job that waits; and the sweep of the worker that starts runs in its own process, where
// no other worker can take it from the queue and fill the queue in the order of its own build.

const KEY = HASH_KEY;
/** The priorities of the build before the ranks: the reason alone, and no rank. */
const OLDER_PRIORITY = { designated: 3, indexed: 2, backfill: 1 } as const;
let testDatabase: TestDatabase;
let jobs: JobQueue;
let worker: Worker | undefined;
const { logger, lines: logs } = recordingLogger();
const clock = { now: () => new Date() };
const queueErrors: Error[] = [];

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  jobs = await createJobQueue(testDatabase.database, {
    role: "worker",
    onError: (error) => queueErrors.push(error),
  });
  // The queues as a process of the build before made sure of them.
  await ensureJobQueues(jobs, QUICK_QUEUES);
});

afterAll(async () => {
  if (worker === undefined) {
    await jobs?.stop({ timeoutMs: 2000 });
  } else {
    await worker.close(5000);
  }
  await testDatabase?.drop();
});

/** A public repository whose default branch points at a snapshot of these files. */
const served = (...files: MadeSnapshotOptions["files"]) =>
  makeSnapshot(testDatabase.database, { visibility: "public", served: true, files });
const documentOf = (name: string) => ({ path: `docs/${name}.md`, text: `# ${name}\n\nText.\n` });

/** Queues a first slice as the build before the ranks did: no rank, and a priority by reason. */
async function queuedByOlderBuild(
  made: MadeSnapshot,
  reason: "indexed" | "backfill",
): Promise<void> {
  const job = jobOf(made, reason);
  const id = await jobs.send(EMBED_QUEUE, job, {
    priority: OLDER_PRIORITY[reason],
    singletonKey: embedJobKey(job),
  });
  expect(id).toBeDefined();
}

/** The operator vouches for the repository, as the admin API writes it. */
const vouchFor = (made: MadeSnapshot) =>
  new OperatorLists({ database: testDatabase.database, clock }).add(
    "verified",
    `/gh/${made.repository.owner.login}/${made.repository.name}`,
  );

const completed = async (scope: SnapshotScope) =>
  vi.waitFor(
    async () => {
      const record = await getSnapshotEmbedding(testDatabase.database, scope, KEY);
      expect(record?.completedAt).toBeInstanceOf(Date);
    },
    { timeout: 25_000, interval: 250 },
  );

describe("a worker beside one of the build before", () => {
  it("gives what an older build queued, and what waits since its rank changed, the priority of its rank, and queues nothing beside a job that waits", async () => {
    const other = await served(documentOf("other"));
    const skills = await served(SKILL_FILE, documentOf("skills"));
    const declared = await served(MANIFEST_FILE, documentOf("declared"));
    const listed = await served(documentOf("listed"));
    const promoted = await served(SKILL_FILE, documentOf("promoted"));
    await queuedByOlderBuild(other, "backfill");
    await queuedByOlderBuild(skills, "indexed");
    await queuedByOlderBuild(declared, "backfill");
    await queuedByOlderBuild(listed, "backfill");
    // Queued by this build while the repository held skills and nothing more; listed since.
    expect(await sendEmbedJob(jobs, { ...jobOf(promoted, "backfill"), tier: "skills" })).toBe(true);
    await vouchFor(listed);
    await vouchFor(promoted);

    const outcome = await sweepEmbeddings({
      database: testDatabase.database,
      jobs,
      key: KEY,
      scope: "public",
      lists: new OperatorLists({ database: testDatabase.database, clock }),
      logger,
    });
    expect(outcome).toMatchObject({
      pending: 4,
      queued: 0,
      reordered: 4,
      tiers: { listed: 2, declared: 1, skills: 1 },
    });
    // In place, oldest first as they were queued, one job a snapshot; what is no pack is left as
    // it was, for the worker to skip.
    const waiting = await jobs.waiting(EMBED_QUEUE, 100);
    expect(
      waiting.map(({ data, priority }) => {
        const job = data as EmbedJob;
        return [job.snapshotId, job.reason, job.tier, priority];
      }),
    ).toEqual([
      [other.scope.snapshotId, "backfill", undefined, 1],
      [skills.scope.snapshotId, "indexed", "skills", 13],
      [declared.scope.snapshotId, "backfill", "declared", 21],
      [listed.scope.snapshotId, "backfill", "listed", 31],
      [promoted.scope.snapshotId, "backfill", "listed", 31],
    ]);
  });

  it("sweeps in its own process when it starts, before it takes a slice, and embeds the listed pack first", async () => {
    // The build before queued these as it found them, what is no pack first.
    const other = await served(documentOf("other-again"));
    const skills = await served(SKILL_FILE, documentOf("skills-again"));
    const listed = await served(documentOf("listed-again"));
    await queuedByOlderBuild(other, "backfill");
    await queuedByOlderBuild(skills, "backfill");
    await queuedByOlderBuild(listed, "backfill");
    await vouchFor(listed);

    // Everything the worker sends goes through here: a worker of the build before, still taking
    // the queues while this one starts, would take any sweep sent to the queue.
    const sent: string[] = [];
    const watched: JobQueue = {
      ...jobs,
      send: (name, data, options) => {
        sent.push(name);
        return jobs.send(name, data, options);
      },
    };
    worker = createWorker(
      // Nothing is looked at ahead of requests here: the tests of that have a file of their own.
      workerConfig({ scope: "public" }),
      {
        database: testDatabase.database,
        jobs: watched,
        gitHost: createFixtureHost(),
        embedder: hashEmbedder().embedder,
        clock,
        logger,
        pollSeconds: 0.5,
      },
    );
    const started = await worker.start();
    expect(started.queues).toEqual([INDEX_QUEUE, HUB_QUEUE, EMBED_QUEUE, SWEEP_QUEUE]);
    expect(sent).not.toContain(SWEEP_QUEUE);
    expect(logs.filter((line) => line.msg === "embeddings swept").at(-1)).toMatchObject({
      queued: 0,
      reordered: 2,
    });

    await completed(listed.scope);
    await completed(skills.scope);
    // A slice records its snapshot complete before the worker logs it: wait for the log too.
    const embedded = () =>
      logs
        .filter((line) => line.msg === "embedding slice done" && line.status === "embedded")
        .map((line) => line.snapshot);
    await vi.waitFor(
      () =>
        expect(embedded()).toEqual(
          expect.arrayContaining([listed.scope.snapshotId, skills.scope.snapshotId]),
        ),
      { timeout: 25_000, interval: 250 },
    );
    expect(embedded().indexOf(listed.scope.snapshotId)).toBeLessThan(
      embedded().indexOf(skills.scope.snapshotId),
    );
    // What is no pack waits for a search: its job from the build before is skipped.
    await vi.waitFor(
      () =>
        expect(
          logs.some(
            (line) =>
              line.msg === "embedding slice done" &&
              line.snapshot === other.scope.snapshotId &&
              line.reason === "unasked",
          ),
        ).toBe(true),
      { timeout: 25_000, interval: 250 },
    );
  });

  it("reported nothing wrong from the queue", () => {
    expect(queueErrors).toEqual([]);
  });
});
