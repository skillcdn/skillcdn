import { createHash } from "node:crypto";
import {
  allowEverything,
  type Embedder,
  type EmbedLimits,
  type Entitlements,
  embeddable,
  embeddedTextsOf,
  estimatedTokens,
  HEAD_SECTION,
  headTextOf,
  meaningSearchOf,
  sectionsOf,
  type UsageEvent,
} from "@skillcdn/core";
import {
  blobsWithoutVectors,
  createBlobStore,
  createJobQueue,
  embeddedBytesOfRepository,
  ensureSnapshot,
  findRepoByAlias,
  getEmbeddingUsage,
  getSnapshot,
  getSnapshotEmbedding,
  type JobQueue,
  type QueuedJob,
  recordSnapshotEmbedding,
  type SectionVector,
  type SnapshotScope,
  searchSectionVectors,
  servedEntries,
  usageDayOf,
  type VectorKey,
  writeSectionVectors,
} from "@skillcdn/db";
import {
  createTestDatabase,
  DEV_DATABASE_URL,
  dropHeadVectors,
  dropPartVectors,
  type TestDatabase,
} from "@skillcdn/db/testing";
import { INDEX_VERSION } from "@skillcdn/indexer";
import { InferenceError } from "@skillcdn/inference";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { EmbeddingScope } from "./config/config.js";
import {
  type EmbedSliceDependencies,
  embedSnapshotSlice,
  type ReuseOptions,
  reuseKnownVectors,
} from "./jobs/embed-snapshot.js";
import {
  EMBED_QUEUE,
  type EmbedJob,
  ensureJobQueues,
  HUB_QUEUE,
  INDEX_QUEUE,
  SWEEP_QUEUE,
  sendEmbedJob,
  sendIndexJob,
} from "./jobs/queues.js";
import { type SweepDependencies, sweepEmbeddings } from "./jobs/sweep.js";
import { createEmbedTriggers, type EmbedTriggerDependencies } from "./jobs/triggers.js";
import { createWorker, type Worker } from "./jobs/worker.js";
import { OperatorLists } from "./operator/lists.js";
import { standingClock } from "./testing/clock.js";
import { HASH_KEY, hashEmbedder, hashVectorOf } from "./testing/embedders.js";
import { createFixtureHost, type FixtureHost, fixtureCommits } from "./testing/fixture-host.js";
import { createHarness } from "./testing/harness.js";
import {
  indexedOf,
  jobOf,
  mountOfMade,
  noLists,
  QUICK_QUEUES,
  recordingQueue,
  sliceDeps,
  workerConfig,
} from "./testing/jobs.js";
import { recordingLogger } from "./testing/logs.js";
import {
  MANIFEST_FILE,
  type MadeSnapshot,
  type MadeSnapshotOptions,
  makeSnapshot,
  SKILL_FILE,
} from "./testing/made-snapshot.js";
import { addressOf, findIn, mountOf, servedFrom } from "./testing/mounts.js";

// The worker role (ADR-0064, point 3) against the fixture git host and an embedder that answers
// in the process: a repository indexed on request and then embedded ahead of the rest, the
// sections of a snapshot embedded body by body in slices that take turns on the queue, a slice
// tried again after the embedder failed without embedding a body twice, the sweep that queues
// what is served and not yet embedded by the repository's rank (ADR-0072) and drops a replaced
// model's vectors once it is, and the api queueing the embedding of the commits it indexes.

const KEY = HASH_KEY;
const OLD_KEY: VectorKey = { ...KEY, model: "older-embedding" };

let testDatabase: TestDatabase;
let jobs: JobQueue;
let host: FixtureHost;
let worker: Worker;
const fake = hashEmbedder();
const { logger, lines: logs } = recordingLogger();
const clock = { now: () => new Date() };
const queueErrors: Error[] = [];
const usageEvents: UsageEvent[] = [];
/** Whether each of two requests for one address was queued, before the worker started. */
let queuedTwice: readonly boolean[] = [];

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  host = createFixtureHost();
  jobs = await createJobQueue(testDatabase.database, {
    role: "worker",
    onError: (error) => queueErrors.push(error),
  });
  worker = createWorker(
    // Nothing is looked at ahead of requests here: the tests of that have a file of their own.
    workerConfig({ scope: "all" }),
    {
      database: testDatabase.database,
      jobs,
      gitHost: host,
      embedder: fake.embedder,
      usage: { record: (event) => usageEvents.push(event) },
      clock,
      logger,
      pollSeconds: 0.5,
      sliceSections: 40,
    },
  );
  // The first test's request, made twice while nothing takes a job: a request that waits keeps
  // the next one for its address out, and a worker that had taken the first lets the second in.
  await ensureJobQueues(jobs, QUICK_QUEUES);
  queuedTwice = [
    await sendIndexJob(jobs, { address: "/gh/acme/document-pack" }),
    await sendIndexJob(jobs, { address: "/gh/acme/document-pack" }),
  ];
  const started = await worker.start();
  expect(started.queues).toEqual([INDEX_QUEUE, HUB_QUEUE, EMBED_QUEUE, SWEEP_QUEUE]);
  await ensureJobQueues(jobs, QUICK_QUEUES);
});

afterAll(async () => {
  await worker?.close(5000);
  await testDatabase?.drop();
});

/** The snapshot of the default branch of a fixture repository, once the worker has indexed it. */
async function snapshotOf(repo: string): Promise<SnapshotScope & { readonly repoId: string }> {
  const known = await findRepoByAlias(testDatabase.database, { host: "gh", owner: "acme", repo });
  if (known === undefined) throw new Error(`${repo} was not resolved`);
  const snapshot = await ensureSnapshot(
    testDatabase.database,
    { accountId: known.accountId, repoId: known.id },
    fixtureCommits().main,
    INDEX_VERSION,
    new Date(),
  );
  return { accountId: known.accountId, snapshotId: snapshot.id, repoId: known.id };
}

/**
 * What the worker is expected to embed of a snapshot: its searchable Markdown bodies, each once,
 * as their sections and, for a skill, its head (ADR-0094).
 */
async function expectedOf(scope: SnapshotScope) {
  const entries = (await servedEntries(testDatabase.database, scope)).filter(
    (entry) => entry.searchable && (entry.kind === "markdown" || entry.kind === "skill"),
  );
  const blobs = createBlobStore(testDatabase.database);
  const bodies = new Map<string, number>();
  for (const entry of entries) {
    if (!bodies.has(entry.blobSha)) {
      const text = await blobs.read(entry.blobSha);
      bodies.set(entry.blobSha, text === undefined ? 0 : embeddedTextsOf(entry, text).length);
    }
  }
  return {
    blobs: [...bodies.keys()],
    bodies: [...bodies.values()].filter((count) => count > 0).length,
    sections: [...bodies.values()].reduce((sum, count) => sum + count, 0),
  };
}

const completed = async (scope: SnapshotScope, key: VectorKey = KEY) =>
  vi.waitFor(
    async () => {
      const record = await getSnapshotEmbedding(testDatabase.database, scope, key);
      expect(record?.completedAt).toBeInstanceOf(Date);
      return record;
    },
    { timeout: 25_000, interval: 250 },
  );

/** A mount of a fixture address, resolved as the worker resolves one. */
const resolved = (address: string) => worker.mounts.resolve(addressOf(address));

/** A ready snapshot of a repository of its own, from these files, outside every fixture. */
const madeSnapshot = (options: MadeSnapshotOptions) => makeSnapshot(testDatabase.database, options);
/** One of a public repository, which holds these files and no more. */
const publicSnapshot = (...files: MadeSnapshotOptions["files"]) =>
  madeSnapshot({ visibility: "public", files });

/** Runs one slice as the worker does: everything is embedded here, unless `options` say otherwise. */
const slice = (
  job: EmbedJob,
  options: Partial<EmbedSliceDependencies> = {},
  signal?: AbortSignal,
) =>
  embedSnapshotSlice(
    sliceDeps(testDatabase.database, fake.embedder, { clock, logger, ...options }),
    job,
    signal,
  );

const embeddingOf = (scope: SnapshotScope, key: VectorKey = KEY) =>
  getSnapshotEmbedding(testDatabase.database, scope, key);
const withoutVectors = (blobs: readonly string[], key: VectorKey = KEY) =>
  blobsWithoutVectors(testDatabase.database, key, [...blobs]);

const sweep = (options: Partial<SweepDependencies> = {}) =>
  sweepEmbeddings({
    database: testDatabase.database,
    jobs,
    key: KEY,
    scope: "all",
    lists: new OperatorLists({ database: testDatabase.database, clock }),
    logger,
    ...options,
  });

describe("the worker", () => {
  it("indexes a repository on request, then embeds every section of its documents, a body once, in slices", async () => {
    // Asked for twice before the worker started: the same request is not queued twice.
    expect(queuedTwice).toEqual([true, false]);

    await vi.waitFor(
      async () =>
        expect(
          await findRepoByAlias(testDatabase.database, {
            host: "gh",
            owner: "acme",
            repo: "document-pack",
          }),
        ).toBeDefined(),
      { timeout: 20_000 },
    );
    const scope = await snapshotOf("document-pack");
    const record = await completed(scope);
    const expected = await expectedOf(scope);
    expect(expected.sections).toBeGreaterThan(40);
    expect(record).toMatchObject({ bodies: expected.bodies, sections: expected.sections });
    expect(record?.tokens).toBeGreaterThan(0);
    expect(record?.bytes).toBeGreaterThan(0);
    expect(await withoutVectors(expected.blobs)).toEqual(new Set());
    // Whoever meters the deployment is told what the model read, per slice.
    const embedding = usageEvents.filter((event) => event.type === "embedding");
    expect(embedding.length).toBeGreaterThan(1);
    expect(embedding[0]).toMatchObject({ unit: "token", subject: KEY.model });
    expect(embedding.reduce((sum, event) => sum + event.quantity, 0)).toBe(record?.tokens);

    // More than one slice ran, each a job of its own, and every call stayed within the embedder's take.
    const slices = logs.filter(
      (line) => line.msg === "embedding slice done" && line.snapshot === scope.snapshotId,
    );
    expect(slices.length).toBeGreaterThan(1);
    expect(slices.filter((line) => line.next !== undefined)).toHaveLength(slices.length - 1);
    expect(fake.calls.every((call) => call.length <= 4)).toBe(true);
    // A section is embedded as its title, its heading path and its body.
    const texts = fake.calls.flat();
    expect(texts.some((text) => text.startsWith("Invoicing > Late fees: "))).toBe(true);
    // Every body once: no text was embedded twice.
    expect(new Set(texts).size).toBe(texts.length);
  });

  it("tries a slice again after the embedder failed, and embeds no body twice", async () => {
    fake.fail(new InferenceError("inference_unreachable", "the server is away"));
    const before = fake.calls.length;
    await worker.snapshots.ready(await resolved("/gh/acme/single-skill"), 20_000);
    const scope = await snapshotOf("single-skill");
    expect(
      await sendEmbedJob(jobs, {
        ...scope,
        commitSha: fixtureCommits().main,
        key: KEY,
        reason: "indexed",
      }),
    ).toBe(true);
    const record = await completed(scope);
    const expected = await expectedOf(scope);
    expect(record).toMatchObject({ bodies: expected.bodies, sections: expected.sections });
    const texts = fake.calls.slice(before).flat();
    expect(new Set(texts).size).toBe(texts.length);
    expect(logs.some((line) => line.msg === "a job failed" && line.attempt === 0)).toBe(true);
    // A skill is embedded as its sections and as its head, its name and description (ADR-0094).
    const heads = (await servedEntries(testDatabase.database, scope)).flatMap((entry) => {
      const head = headTextOf(entry);
      return head === undefined ? [] : [head];
    });
    expect(heads).toHaveLength(1);
    expect(heads[0]).toMatch(/^[a-z0-9-]+: \S/);
    expect(texts).toContain(heads[0]);
  });

  it("skips a job for another model, and one whose snapshot is not ready", async () => {
    const scope = await snapshotOf("single-skill");
    const job: EmbedJob = {
      ...scope,
      commitSha: fixtureCommits().main,
      key: KEY,
      reason: "backfill",
    };
    for (const [changed, reason] of [
      [{ key: OLD_KEY }, "other_key"],
      [{ commitSha: "f".repeat(40) }, "another_commit"],
      [{ snapshotId: "00000000-0000-7000-8000-000000000000" }, "not_ready"],
    ] as const) {
      expect(await slice({ ...job, ...changed })).toEqual({ status: "skipped", reason });
    }
    // Nothing more was embedded for any of them.
    expect(await slice(job)).toMatchObject({
      status: "embedded",
      bodies: 0,
      sections: 0,
      next: undefined,
    });
  });

  it("sweeps what is served and not yet embedded under the key, and drops another model's vectors once nothing is left", async () => {
    // A snapshot the api indexed without queueing anything: the sweep finds it.
    await worker.snapshots.ready(await resolved("/gh/acme/multi-skill"), 20_000);
    const scope = await snapshotOf("multi-skill");
    // And what an earlier model left behind.
    const old: SectionVector = {
      blobSha: "blob-of-an-older-model",
      section: 0,
      heading: [],
      offset: 0,
      length: 1,
      vector: hashVectorOf("old"),
    };
    await writeSectionVectors(testDatabase.database, OLD_KEY, [old]);
    await recordSnapshotEmbedding(
      testDatabase.database,
      scope,
      OLD_KEY,
      { bodies: 1, sections: 1, tokens: 1, bytes: 1, completed: true },
      new Date(),
    );

    expect(await sweep()).toMatchObject({
      pending: 1,
      queued: 1,
      tiers: { listed: 0, declared: 0, skills: 1 },
      dropped: undefined,
    });
    await completed(scope);
    const expected = await expectedOf(scope);
    expect(await withoutVectors(expected.blobs)).toEqual(new Set());

    expect(await sweep()).toEqual({
      pending: 0,
      queued: 0,
      reordered: 0,
      held: 0,
      tiers: { listed: 0, declared: 0, skills: 0 },
      dropped: { vectors: 1, snapshots: 1 },
      // Every body was written with the vectors of its parts: none is left to make.
      parts: 0,
      // And every skill with its head.
      heads: 0,
      headsLeft: 0,
    });
    expect(await withoutVectors([old.blobSha], OLD_KEY)).toEqual(new Set([old.blobSha]));
    expect(await embeddingOf(scope, OLD_KEY)).toBeUndefined();

    // Sections embedded before there were part vectors: the sweep makes those of every such
    // body from what is stored, calling no model, and where nothing is embedded any more too.
    expect(await dropPartVectors(testDatabase.database)).toBeGreaterThan(0);
    const calls = fake.calls.length;
    const filling = await sweep({ scope: "none" });
    expect(filling.parts).toBeGreaterThanOrEqual(expected.blobs.length);
    expect(filling).toMatchObject({ pending: 0, queued: 0, dropped: undefined });
    expect(fake.calls.length).toBe(calls);
    expect((await sweep()).parts).toBe(0);
  });

  it("gives the skills embedded before a skill had a head theirs, where the sweep has an embedder (ADR-0094)", async () => {
    const sweepWith = (embedder: Embedder, signal?: AbortSignal) =>
      sweep({ heads: { embedder, clock, signal } });
    // As a deployment's vectors are on the day a skill is given a head: sections, no heads.
    const dropped = await dropHeadVectors(testDatabase.database);
    expect(dropped).toBeGreaterThan(1);
    const before = fake.calls.length;
    // The sweep a worker runs while it starts has no embedder, and embeds nothing: it says
    // how many skills are left without a head.
    expect(await sweep()).toMatchObject({ pending: 0, heads: 0, headsLeft: dropped });
    expect(fake.calls.length).toBe(before);
    // A signal that stopped the job stops the fill before its first call.
    const stopped = new AbortController();
    stopped.abort();
    expect(await sweepWith(fake.embedder, stopped.signal)).toMatchObject({
      heads: 0,
      headsLeft: dropped,
    });
    expect(fake.calls.length).toBe(before);
    // An embedder that fails ends the fill, and never the sweep, which gave none and says that
    // as many are left: what tells it from a sweep that had none to give.
    fake.fail(new InferenceError("inference_unreachable", "the server is away"));
    expect(await sweepWith(fake.embedder)).toMatchObject({
      pending: 0,
      heads: 0,
      headsLeft: dropped,
    });
    expect(logs.some((line) => line.msg === "the heads of skills were not all embedded")).toBe(
      true,
    );
    // A head is written as its call answers: a job stopped after the first call keeps that
    // head, where the fill used to write a batch of bodies at its end and lose them all.
    expect(dropped).toBeGreaterThan(2);
    const single = hashEmbedder(1);
    const stopping = new AbortController();
    const stopsAfterOne: Embedder = {
      ...single.embedder,
      embed: async (texts, as) => {
        const embedded = await single.embedder.embed(texts, as);
        stopping.abort();
        return embedded;
      },
    };
    expect(await sweepWith(stopsAfterOne, stopping.signal)).toMatchObject({
      heads: 1,
      headsLeft: dropped - 1,
    });
    // A call the embedder refuses says so of its texts: they are passed over for this sweep and
    // the fill goes on with the rest, where it used to end at the same call every sweep.
    single.fail(new InferenceError("inference_refused", "the server refused the request (400)"));
    expect(await sweepWith(single.embedder)).toMatchObject({
      heads: dropped - 2,
      headsLeft: 1,
    });
    expect(
      logs.some(
        (line) =>
          line.msg === "the heads of some skills were refused, and are left for the next sweep",
      ),
    ).toBe(true);
    // The sweep the queue runs gives every such skill its head: one short text each, and
    // nothing of the sections, which have their vectors.
    const filled = await sweepWith(fake.embedder);
    expect(filled).toMatchObject({ pending: 0, queued: 0, heads: 1, headsLeft: 0 });
    const texts = [...single.calls.flat(), ...fake.calls.slice(before).flat()];
    expect(texts).toHaveLength(dropped);
    const scope = await snapshotOf("multi-skill");
    const heads = (await servedEntries(testDatabase.database, scope)).flatMap((entry) => {
      const head = headTextOf(entry);
      return head === undefined || !entry.searchable ? [] : [head];
    });
    expect(heads.length).toBeGreaterThan(1);
    for (const head of heads) {
      expect(texts).toContain(head);
    }
    // Each is found by meaning again, and the next sweep has none left to give.
    const [first] = heads;
    const nearest = await searchSectionVectors(
      testDatabase.database,
      scope,
      "",
      KEY,
      hashVectorOf(first ?? ""),
      1,
    );
    expect(nearest[0]).toMatchObject({ section: HEAD_SECTION, heading: [], length: 0 });
    expect(nearest[0]?.similarity).toBeCloseTo(1, 5);
    const calls = fake.calls.length;
    expect(await sweepWith(fake.embedder)).toMatchObject({
      heads: 0,
      headsLeft: 0,
    });
    expect(fake.calls.length).toBe(calls);
  });

  it("gives a section the vector its text has already, and embeds only what an edit says anew (ADR-0093)", async () => {
    const written = [
      "# Handbook",
      "How the office runs, for whoever starts on a Monday.",
      "## Hours",
      "Nine to five on weekdays, and nobody is expected on a holiday.",
      "## Leave",
      "Ask a week ahead.",
      "",
    ].join("\n\n");
    // The same file after an edit of one section: another body, whose other sections say what
    // they said.
    const edited = written.replace("Ask a week ahead.", "Ask two weeks ahead, in writing.");
    const sections = sectionsOf(written).length;
    expect(sections).toBeGreaterThan(1);
    expect(sectionsOf(edited)).toHaveLength(sections);
    const embed = async (text: string) =>
      slice(jobOf(await publicSnapshot({ path: "docs/handbook.md", text }), "designated"));
    const calls = fake.calls.length;
    expect(await embed(written)).toMatchObject({
      status: "embedded",
      bodies: 1,
      sections,
      reused: 0,
    });
    expect(await embed(edited)).toMatchObject({
      status: "embedded",
      bodies: 1,
      sections,
      reused: sections - 1,
    });
    // The model was given every section of the first body, and of the second the one that changed.
    const texts = fake.calls.slice(calls).flat();
    expect(texts).toHaveLength(sections + 1);
    expect(texts.at(-1)).toContain("Ask two weeks ahead, in writing.");
    // A body all of whose sections were read before costs no call at all.
    expect(await embed(`${edited}\n`)).toMatchObject({ sections, reused: sections, tokens: 0 });
    expect(fake.calls.slice(calls).flat()).toHaveLength(sections + 1);

    // What is found again is the text the model was given: a section longer than the embedder
    // embeds is its beginning, and a deployment that comes to embed more of it embeds it anew.
    const long = `# Appendix\n\n${"A clause of the long appendix. ".repeat(40)}\n`;
    const brief: Embedder = { ...fake.embedder, maxTextChars: 200 };
    const embedLong = async (embedder: Embedder, trailing: string) => {
      const file = { path: "docs/appendix.md", text: `${long}${trailing}` };
      return slice(jobOf(await publicSnapshot(file), "designated"), { embedder });
    };
    expect(await embedLong(brief, "")).toMatchObject({ sections: 1, reused: 0 });
    // The same cut: the same text, found again.
    expect(await embedLong(brief, "\n")).toMatchObject({ sections: 1, reused: 1 });
    // More of it embedded: another text.
    expect(await embedLong(fake.embedder, "\n\n")).toMatchObject({ sections: 1, reused: 0 });
    expect(await embedLong(fake.embedder, "\n\n\n")).toMatchObject({ sections: 1, reused: 1 });
  });

  it("gives a commit just indexed the vectors its texts had, and leaves the rest to the worker (ADR-0107)", async () => {
    const written = [
      "# Onboarding",
      "What a new hire does in the first week, day by day.",
      "## Accounts",
      "Ask the office for a laptop and the accounts it needs.",
      "## Mentors",
      "Each new hire is given a mentor from another team.",
      "",
    ].join("\n\n");
    const edited = written.replace("from another team.", "from another team, for a month.");
    const sections = sectionsOf(written).length;
    const committed = (text: string) => publicSnapshot({ path: "docs/onboarding.md", text });
    const reuse = (made: MadeSnapshot, options?: ReuseOptions) =>
      reuseKnownVectors(sliceDeps(testDatabase.database, fake.embedder), made.scope, KEY, options);
    expect(await slice(jobOf(await committed(written), "designated"))).toMatchObject({ sections });

    // The commit of the edit, just indexed: every section but the one edited is found by its text.
    const after = await committed(edited);
    const [served] = await servedEntries(testDatabase.database, after.scope);
    if (served === undefined) throw new Error("the snapshot serves its document");
    const body = served.blobSha;
    const calls = fake.calls.length;
    expect(await reuse(after)).toEqual({
      whole: 0,
      unfinished: 1,
      sections: sections - 1,
      left: 1,
    });
    expect(fake.calls.length).toBe(calls);
    // Searched by meaning at once, by what it still says.
    const accounts = embeddedTextsOf(served, edited).find((item) => item.text.includes("laptop"));
    const found = await searchSectionVectors(
      testDatabase.database,
      after.scope,
      "",
      KEY,
      hashVectorOf(accounts?.text ?? ""),
      1,
    );
    expect(found[0]).toMatchObject({
      path: "docs/onboarding.md",
      heading: ["Onboarding", "Accounts"],
    });
    expect(found[0]?.similarity).toBeCloseTo(1, 5);
    // Still the worker's: it embeds the section edited, and nothing else, and the body is done.
    expect(await withoutVectors([body])).toEqual(new Set([body]));
    expect(await slice(jobOf(after, "designated"))).toMatchObject({
      status: "embedded",
      bodies: 1,
      sections,
      reused: sections - 1,
    });
    expect(fake.calls.slice(calls).flat()).toHaveLength(1);
    expect(fake.calls.at(-1)?.[0]).toContain("for a month.");
    expect(await withoutVectors([body])).toEqual(new Set());
    // A commit with nothing left to embed, or more than a change, is given nothing here.
    expect(await reuse(after)).toEqual({
      whole: 0,
      unfinished: 0,
      sections: 0,
      left: 0,
    });
    const another = await committed(`${edited}\nOne more line.\n`);
    expect(await reuse(another, { limit: 0 })).toEqual({
      whole: 0,
      unfinished: 0,
      sections: 0,
      left: 1,
    });
  });

  it("gives a commit the vectors of the bodies it changed while the embedding of its pack is behind (ADR-0132)", async () => {
    const written = [
      "# Expenses",
      "How a claim for travel is filed, and who signs it.",
      "## Receipts",
      "Keep the paper receipt of every taxi and every meal.",
      "## Deadlines",
      "A claim is filed before the tenth of the next month.",
      "",
    ].join("\n\n");
    const edited = written.replace("the tenth", "the fifteenth");
    const sections = sectionsOf(written).length;
    const read: string[] = [];
    const store = createBlobStore(testDatabase.database);
    // What gives a commit its vectors, with the bodies it reads written down.
    const deps = {
      database: testDatabase.database,
      blobs: {
        read: async (sha: string) => {
          read.push(sha);
          return store.read(sha);
        },
      },
      embedder: fake.embedder,
    };
    const waiting = [
      {
        path: "docs/payroll.md",
        text: "# Payroll\n\nSalaries are paid on the last working day.\n",
      },
      { path: "docs/pensions.md", text: "# Pensions\n\nThe scheme is joined after a quarter.\n" },
    ];
    // The pack as the worker left it: one body embedded, two still waiting for their turn. The
    // embedded one is embedded as a snapshot of its own, which the pack then shares the blob of.
    const alone = await publicSnapshot({ path: "docs/expenses.md", text: written });
    const expenses = alone.entries[0]?.blobSha;
    await slice(jobOf(alone, "designated"));
    const before = await publicSnapshot(
      MANIFEST_FILE,
      { path: "docs/expenses.md", text: written, blobSha: expenses },
      ...waiting,
    );
    const blobOf = (path: string) => before.entries.find((entry) => entry.path === path)?.blobSha;
    /** A commit after it, which changes that one body and leaves the two others alone. */
    const changedTo = (text: string) =>
      madeSnapshot({
        visibility: "public",
        of: before,
        files: [
          MANIFEST_FILE,
          { path: "docs/expenses.md", text },
          ...waiting.map((file) => ({ ...file, blobSha: blobOf(file.path) })),
        ],
      });
    const after = await changedTo(edited);
    const body = after.entries.find((entry) => entry.path === "docs/expenses.md")?.blobSha;
    if (body === undefined) throw new Error("the snapshot holds the edited document");

    // More bodies are left than are given at once, and nothing says which the commit changed:
    // none is read, as before.
    expect(await reuseKnownVectors(deps, after.scope, KEY, { limit: 2 })).toEqual({
      whole: 0,
      unfinished: 0,
      sections: 0,
      left: 3,
    });
    expect(read).toEqual([]);
    // Told by the commit before: the one body it changed is given the vectors its texts had,
    // and the two that waited already are left to the worker unread.
    expect(
      await reuseKnownVectors(deps, after.scope, KEY, {
        limit: 2,
        before: async () => before.scope,
      }),
    ).toEqual({ whole: 0, unfinished: 1, sections: sections - 1, left: 3 });
    expect(read).toEqual([body]);

    // What onIndexed does with the commit the ref was at before.
    const { jobs: recording, sent } = recordingQueue();
    const logged = logs.length;
    const again = await changedTo(`${edited}\n`);
    await createEmbedTriggers({
      database: testDatabase.database,
      jobs: recording,
      key: KEY,
      policy: { scope: "public", entitlements: allowEverything },
      lists: noLists,
      clock,
      logger,
      reuse: { blobs: store, embedder: fake.embedder, limit: 2 },
    }).onIndexed(mountOfMade(again, { previousCommit: before.commit }), indexedOf(again));
    expect(logs.slice(logged)).toContainEqual(
      expect.objectContaining({
        whole: 0,
        unfinished: 1,
        sections: sections - 1,
        left: 3,
        msg: "a commit was given the vectors its texts had already",
      }),
    );
    expect(sent).toHaveLength(1);
    // Under way, as any commit with a body left (ADR-0126).
    expect(await embeddingOf(again.scope)).toMatchObject({ completedAt: null });
  });

  it("embeds the beginnings of texts a call could not embed in its time, once (ADR-0105)", async () => {
    // A server that runs out of time on any call holding a text of more than 300 estimated
    // tokens: a section of hashes, dense in tokens, is one, and the call it is in times out.
    const sent: string[][] = [];
    const slow: Embedder = {
      ...fake.embedder,
      maxTextTokens: 1000,
      async embed(texts, as) {
        sent.push([...texts]);
        if (texts.some((text) => estimatedTokens(text) > 300)) {
          throw new InferenceError(
            "inference_unreachable",
            "the inference server did not answer within 60000 ms",
            { timedOut: true },
          );
        }
        return fake.embedder.embed(texts, as);
      },
    };
    const hashes = Array.from({ length: 30 }, (_, at) =>
      createHash("sha256").update(`line ${at}`).digest("hex"),
    ).join("\n");
    const text = `# Checksums\n\n${hashes}\n\n## Notes\n\nKept for the release.\n`;
    const embed = async (trailing: string) => {
      const file = { path: "docs/checksums.md", text: `${text}${trailing}` };
      return slice(jobOf(await publicSnapshot(file), "designated"), { embedder: slow });
    };
    const logged = logs.length;
    expect(await embed("")).toMatchObject({ status: "embedded", bodies: 1, sections: 2 });
    // One call of both sections ran out of time; then each was sent alone, the hashes cut to a
    // quarter of the tokens a text may have, the notes whole.
    expect(sent).toHaveLength(3);
    expect(sent[0]).toHaveLength(2);
    const [shortened] = sent[1] ?? [];
    expect(estimatedTokens(shortened ?? "")).toBeLessThanOrEqual(250);
    expect(shortened?.length).toBeGreaterThan(0);
    expect(
      sent[0]?.some(
        (whole) => whole.length > (shortened?.length ?? 0) && whole.startsWith(shortened ?? ""),
      ),
    ).toBe(true);
    expect(sent[2]?.[0]).toContain("Kept for the release.");
    expect(logs.slice(logged)).toContainEqual(
      expect.objectContaining({
        path: "docs/checksums.md",
        sections: 1,
        tokens: 250,
        msg: "a call of the embedder ran out of time, so its sections were embedded from their beginnings",
      }),
    );
    // The same texts in another body are found by what they would have been embedded as, and the
    // server is not asked again.
    expect(await embed("\n")).toMatchObject({ status: "embedded", sections: 2, reused: 2 });
    expect(sent).toHaveLength(3);
  });

  it("makes the part vectors at start where nothing is embedded any more (ADR-0092)", async () => {
    expect(await dropPartVectors(testDatabase.database)).toBeGreaterThan(0);
    // A worker of a deployment whose scope embeds nothing: what was embedded before is searched.
    // Its queue takes no job and stops nothing here, so that the worker of this file is alone.
    const idle: JobQueue = {
      ...jobs,
      work: async () => undefined,
      schedule: async () => undefined,
      unschedule: async () => undefined,
      stop: async () => undefined,
    };
    const resting = createWorker(workerConfig(), {
      database: testDatabase.database,
      jobs: idle,
      gitHost: host,
      embedder: fake.embedder,
      clock,
      logger,
      pollSeconds: 0.5,
    });
    const calls = fake.calls.length;
    expect((await resting.start()).queues).toEqual([INDEX_QUEUE, HUB_QUEUE]);
    await resting.close(0);
    expect(fake.calls.length).toBe(calls);
    // They are there again; and are put back for the tests after this one.
    expect(await dropPartVectors(testDatabase.database)).toBeGreaterThan(0);
    expect((await sweep({ scope: "none" })).parts).toBeGreaterThan(0);
  });

  it("is sent the embedding of every commit the api indexes", async () => {
    const h = createHarness(testDatabase, {
      host,
      embedding: { jobs, key: KEY, scope: "all", vectors: true },
    });
    const client = await h.connect("/gh/acme/with-manifest");
    await client.callTool({ name: "browse_repo", arguments: {} });
    await h.snapshots.idle();
    const scope = await snapshotOf("with-manifest");
    const record = await completed(scope);
    const expected = await expectedOf(scope);
    expect(record).toMatchObject({ bodies: expected.bodies, sections: expected.sections });
    await client.close();
  });

  it("embeds nothing out of scope, nothing the entitlements refuse, and nothing a manifest keeps to the words", async () => {
    const events: UsageEvent[] = [];
    const under = (scope: EmbeddingScope, entitlements: Entitlements = allowEverything) =>
      slice(job, {
        policy: { scope, entitlements },
        usage: { record: (event) => events.push(event) },
      });
    const made = await madeSnapshot({
      visibility: "private",
      files: [
        MANIFEST_FILE,
        { path: "docs/open.md", text: "# Open\n\nEmbedded like any other.\n" },
        {
          path: "docs/private/SKILLCDN.md",
          kind: "manifest",
          text: "---\ndescription: Kept.\nsearch:\n  meaning: false\n---\n",
          frontMatter: { metadata: {}, warnings: [], documents: [""], search: { meaning: false } },
        },
        { path: "docs/private/kept.md", text: "# Kept\n\nTo the words alone.\n" },
      ],
    });
    const job = jobOf(made, "indexed");
    // A private repository under the public scope: nothing.
    expect(await under("public")).toEqual({
      status: "skipped",
      reason: "out_of_scope",
    });
    const refusing: Entitlements = {
      check: async (query) =>
        query.action === "embed" ? { allowed: false, reason: "Not here." } : { allowed: true },
    };
    expect(await under("all", refusing)).toEqual({
      status: "skipped",
      reason: "refused",
    });
    expect(events).toEqual([]);

    expect(await under("all")).toMatchObject({ status: "embedded", bodies: 1, next: undefined });
    const open = made.entries[1];
    const kept = made.entries[3];
    if (open === undefined || kept === undefined) throw new Error("four entries");
    expect(await withoutVectors([open.blobSha, kept.blobSha])).toEqual(new Set([kept.blobSha]));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "embedding",
      unit: "token",
      subject: KEY.model,
      hostRepoId: made.repository.hostRepoId,
      hostAccountId: made.repository.owner.hostAccountId,
    });
  });

  it("stops at the bounds the entitlements name, for the repository and for the account's day", async () => {
    /** A slice for whom the entitlements name these bounds. */
    const bounded = (job: EmbedJob, embed: Partial<EmbedLimits>) =>
      slice(job, {
        policy: {
          scope: "public",
          entitlements: { check: async () => ({ allowed: true, embed }) },
        },
      });
    // Neither repository is a pack: a search's job embeds them, the backfill's would not (ADR-0072).
    const first = await madeSnapshot({
      visibility: "public",
      owner: "bounded",
      files: [
        { path: "docs/a.md", text: `# A\n\n${"a ".repeat(50)}\n` },
        { path: "docs/b.md", text: `# B\n\n${"b ".repeat(50)}\n` },
      ],
    });
    const [a, b] = first.entries;
    if (a === undefined || b === undefined) throw new Error("two entries");
    // One body fits under the repository's bound; the second does not, and the slice stops.
    const repository = { maxBytesPerRepository: a.size + b.size - 1 };
    expect(await bounded(jobOf(first, "searched"), repository)).toMatchObject({
      status: "limited",
      bound: "repository",
      bodies: 1,
      bytes: a.size,
    });
    expect((await embeddingOf(first.scope))?.completedAt).toBeNull();
    // Again: what was embedded is counted, nothing more fits, and no body is embedded twice.
    expect(await bounded(jobOf(first, "searched"), repository)).toMatchObject({
      status: "limited",
      bound: "repository",
      bodies: 0,
      bytes: 0,
    });
    const today = usageDayOf(clock.now());
    expect(
      await getEmbeddingUsage(testDatabase.database, first.repo.accountId, today),
    ).toMatchObject({ bytes: a.size });

    // The account's day counts what every repository of the account embedded.
    const second = await madeSnapshot({
      visibility: "public",
      owner: "bounded",
      files: [{ path: "docs/c.md", text: "# C\n\nShort.\n" }],
    });
    expect(second.repo.accountId).toBe(first.repo.accountId);
    expect(
      await bounded(jobOf(second, "searched"), { maxBytesPerAccountPerDay: a.size }),
    ).toMatchObject({ status: "limited", bound: "account", bodies: 0 });
    expect(
      await bounded(jobOf(second, "searched"), { maxBytesPerAccountPerDay: 100_000 }),
    ).toMatchObject({ status: "embedded", bodies: 1, next: undefined });
  });

  /** A slice of a deployment that configured these bounds (ADR-0203), under a port that names its own where said. */
  const configured = (
    job: EmbedJob,
    bounds: Partial<EmbedLimits>,
    options: Partial<EmbedSliceDependencies> = {},
    named?: Partial<EmbedLimits>,
  ) =>
    slice(job, {
      policy: {
        scope: "public",
        entitlements:
          named === undefined
            ? allowEverything
            : { check: async () => ({ allowed: true, embed: named }) },
        bounds,
      },
      ...options,
    });
  /** A document in words of its own, so that none of its text has a vector already. */
  const documentOf = (name: string) => ({
    path: `docs/${name}.md`,
    text: `# ${name}\n\n${`A sentence about the ${name}. `.repeat(8)}\n`,
  });
  /** The operator's lists, with the repository of a snapshot on them. */
  const listing = (made: MadeSnapshot) => ({
    listedKeys: async () => [
      `/gh/${made.repository.owner.login}/${made.repository.name}`.toLowerCase(),
    ],
  });
  const two = (made: MadeSnapshot) => {
    const [first, second] = made.entries;
    if (first === undefined || second === undefined) throw new Error("two entries");
    return [first, second] as const;
  };

  it("holds a repository nobody listed to the bounds the deployment configured, and one the operator lists to none of them (ADR-0203)", async () => {
    // A repository of an account nobody listed, which is no pack: a search had it queued.
    const unlisted = await publicSnapshot(documentOf("anvil"), documentOf("bellows"));
    const [a, b] = two(unlisted);
    const bounds = { maxBytesPerRepository: a.size + b.size - 1 };
    const logged = logs.length;
    expect(await configured(jobOf(unlisted, "searched"), bounds)).toMatchObject({
      status: "limited",
      bound: "repository",
      bodies: 1,
      bytes: a.size,
    });
    // Whoever runs the deployment is told which repository stopped, and at which bound.
    expect(logs.slice(logged)).toContainEqual(
      expect.objectContaining({
        msg: "the embedding stopped at a bound",
        address: `/gh/${unlisted.repository.owner.login}/${unlisted.repository.name}`,
        bound: "repository",
        limit: bounds.maxBytesPerRepository,
      }),
    );
    // What fitted is embedded, and the rest stays under way, found by its words (ADR-0126).
    expect(await withoutVectors([a.blobSha, b.blobSha])).toEqual(new Set([b.blobSha]));
    expect((await embeddingOf(unlisted.scope))?.completedAt).toBeNull();
    // Asking for it by hand puts it first in the queue, and past no bound: whoever administers
    // a repository may ask, and only what the operator lists is the operator's.
    expect(await configured(jobOf(unlisted, "designated"), bounds)).toMatchObject({
      status: "limited",
      bound: "repository",
      bodies: 0,
    });

    // As much in a repository the operator lists: the deployment's bounds are not for it.
    const listed = await publicSnapshot(documentOf("chisel"), documentOf("dowel"));
    expect(
      await configured(jobOf(listed, "indexed"), bounds, { lists: listing(listed) }),
    ).toMatchObject({ status: "embedded", bodies: 2, next: undefined });
    // What the port names for a listed repository holds all the same.
    const vouched = await publicSnapshot(documentOf("easel"), documentOf("ferrule"));
    const [e, f] = two(vouched);
    expect(
      await configured(
        jobOf(vouched, "indexed"),
        bounds,
        { lists: listing(vouched) },
        { maxBytesPerRepository: e.size + f.size - 1 },
      ),
    ).toMatchObject({ status: "limited", bound: "repository", bodies: 1 });
    // And for a repository nobody listed, the smaller of the port's and the deployment's.
    const both = await publicSnapshot(documentOf("gimlet"), documentOf("hasp"));
    const [g, h] = two(both);
    expect(
      await configured(
        jobOf(both, "searched"),
        { maxBytesPerRepository: g.size + h.size },
        {},
        { maxBytesPerRepository: g.size + h.size - 1 },
      ),
    ).toMatchObject({ status: "limited", bound: "repository", bodies: 1 });
    expect(
      await configured(
        jobOf(both, "searched"),
        { maxBytesPerRepository: g.size + h.size },
        {},
        { maxBytesPerRepository: 1_000_000 },
      ),
    ).toMatchObject({ status: "embedded", bodies: 1, next: undefined });
  });

  it("counts an account's day by the time it is told, so that a bound reached on one day holds no longer on the next", async () => {
    // Ten minutes before the day (UTC) is over.
    const late = standingClock("2026-03-04T23:50:00.000Z");
    const first = await madeSnapshot({
      visibility: "public",
      owner: "by-the-day",
      files: [documentOf("inkwell")],
    });
    const second = await madeSnapshot({
      visibility: "public",
      owner: "by-the-day",
      files: [documentOf("jig")],
    });
    const [i] = first.entries;
    const [j] = second.entries;
    if (i === undefined || j === undefined) throw new Error("an entry each");
    const bounds = { maxBytesPerAccountPerDay: i.size + j.size - 1 };
    const told = (made: MadeSnapshot) =>
      configured(jobOf(made, "searched"), bounds, { clock: late });
    expect(await told(first)).toMatchObject({ status: "embedded", bodies: 1, next: undefined });
    // The account's other repository on the same day: over, with what the first took.
    expect(await told(second)).toMatchObject({ status: "limited", bound: "account", bodies: 0 });
    // Past midnight the day is another, and none of it is spent.
    late.advance(20 * 60_000);
    expect(await told(second)).toMatchObject({ status: "embedded", bodies: 1, next: undefined });
    const spentOn = (day: string) =>
      getEmbeddingUsage(testDatabase.database, first.repo.accountId, day);
    expect(await spentOn("2026-03-04")).toMatchObject({ bytes: i.size });
    expect(await spentOn("2026-03-05")).toMatchObject({ bytes: j.size });
  });

  it("holds a repository to its own bound and to the day of its account at once", async () => {
    // On a day of its own, so that a run around midnight counts as any other.
    const noon = standingClock("2026-03-06T12:00:00.000Z");
    const first = await madeSnapshot({
      visibility: "public",
      owner: "bounded-twice",
      files: [documentOf("kiln"), documentOf("lathe")],
    });
    const second = await madeSnapshot({
      visibility: "public",
      owner: "bounded-twice",
      files: [documentOf("mallet")],
    });
    const [k, l] = two(first);
    const [m] = second.entries;
    if (m === undefined) throw new Error("an entry");
    const bounds = {
      maxBytesPerRepository: k.size + l.size - 1,
      maxBytesPerAccountPerDay: k.size + m.size - 1,
    };
    const under = (made: MadeSnapshot, held: Partial<EmbedLimits> = bounds) =>
      configured(jobOf(made, "searched"), held, { clock: noon });
    // The first repository stops at its own bound, while the day of its account has room.
    expect(await under(first)).toMatchObject({
      status: "limited",
      bound: "repository",
      bodies: 1,
      bytes: k.size,
    });
    // The second has room under its own, and the day has none, with what the first took.
    expect(await under(second)).toMatchObject({ status: "limited", bound: "account", bodies: 0 });
    // A body that both keep out is said to be kept out by the repository's.
    expect(await under(first, { ...bounds, maxBytesPerAccountPerDay: k.size })).toMatchObject({
      status: "limited",
      bound: "repository",
      bodies: 0,
    });
    // Without a bound on the day, the second is embedded under its repository's.
    expect(
      await under(second, { maxBytesPerRepository: bounds.maxBytesPerRepository }),
    ).toMatchObject({ status: "embedded", bodies: 1, next: undefined });
  });

  it("embeds what a request from nobody in particular had queued up to the bound, and goes on answering by the words", async () => {
    // A host of its own, whose commit nobody else indexed, with documents no test embedded.
    const VARIANT = "bounded-embedding";
    const pushing = createFixtureHost(VARIANT);
    pushing.addFile("docs/quern.md", "# Quern\n\nThe quern is dressed before the harvest.\n");
    pushing.addFile("docs/treadle.md", "# Treadle\n\nThe treadle is waxed after every bolt.\n");
    const commit = fixtureCommits(VARIANT).main;
    const PACK = `/gh/acme/document-pack@${commit}`;
    const { jobs: recording, sent } = recordingQueue();
    const h = createHarness(testDatabase, {
      host: pushing,
      embedding: { jobs: recording, key: KEY, scope: "public", vectors: true },
      meaning: {
        embedder: fake.embedder,
        reranker: undefined,
        rerankCandidates: undefined,
        key: KEY,
      },
    });
    // Nobody is signed in, and nobody listed the repository or its account: the request has the
    // commit indexed, and its embedding queued.
    await servedFrom(h, PACK, commit);
    await h.snapshots.idle();
    await vi.waitFor(() => expect(sent.length).toBeGreaterThanOrEqual(1));
    const job = sent[0]?.job;
    if (job === undefined) throw new Error("no job was queued");
    expect(job).toMatchObject({ commitSha: commit, key: KEY });

    // What the worker has to embed of it, in the order it embeds: the first body fits the bound
    // the deployment configured, and the second does not, nor any after it. The bound counts
    // what the other commits of the repository had embedded, which another test may have done.
    const before = await embeddedBytesOfRepository(
      testDatabase.database,
      { accountId: job.accountId, repoId: job.repoId },
      job.key,
    );
    const scope = { accountId: job.accountId, snapshotId: job.snapshotId };
    const served = await servedEntries(testDatabase.database, scope);
    const allowed = meaningSearchOf(served);
    const entries = served.filter((entry) => embeddable(entry) && allowed(entry.path));
    const without = await withoutVectors(entries.map((entry) => entry.blobSha));
    const left = entries.filter((entry) => without.has(entry.blobSha));
    const [first, second] = left;
    if (first === undefined || second === undefined) throw new Error("two bodies to embed");
    expect(left.findIndex((entry) => entry.path === "docs/treadle.md")).toBeGreaterThan(0);
    expect(
      await configured(job, { maxBytesPerRepository: before + first.size + second.size - 1 }),
    ).toMatchObject({ status: "limited", bound: "repository", bodies: 1, bytes: first.size });

    // The pack is served as before. A document the bound kept from the model is found by its
    // words, and the answer says how far the embedding came.
    const found = await findIn(h, PACK, { query: "treadle waxed bolt" });
    expect(found.items.map((item) => item.path)).toContain("docs/treadle.md");
    const progress = found.ranking?.embedding;
    if (progress === undefined) throw new Error("the embedding is under way");
    expect(progress.embedded).toBeLessThan(progress.total);
    // So does what the page of the pack is made from.
    expect((await mountOf(h, PACK)).index).toMatchObject({
      status: "ready",
      search: { embedding: { status: "in_progress", embedded: progress.embedded } },
    });
  });

  it("runs its slices under the bounds it was configured with (ADR-0203)", async () => {
    const made = await publicSnapshot(documentOf("nib"), documentOf("oilstone"));
    const [n, o] = two(made);
    // A worker of a deployment that configured a bound, over a queue that hands the test what
    // the worker would do with a job, and takes none itself.
    const handlers = new Map<string, (job: QueuedJob) => Promise<void>>();
    const bounded = createWorker(
      workerConfig({
        scope: "public",
        embedBounds: { maxBytesPerRepository: n.size + o.size - 1 },
      }),
      {
        database: testDatabase.database,
        jobs: {
          ...recordingQueue().jobs,
          work: async (name, _options, handler) => {
            handlers.set(name, handler);
          },
        },
        gitHost: host,
        embedder: fake.embedder,
        clock,
        logger,
      },
    );
    await bounded.start();
    const run = handlers.get(EMBED_QUEUE);
    if (run === undefined) throw new Error("the worker takes the slices of embedding");
    const logged = logs.length;
    await run({
      id: "a-slice",
      data: jobOf(made, "searched"),
      attempt: 0,
      signal: new AbortController().signal,
    });
    expect(logs.slice(logged)).toContainEqual(
      expect.objectContaining({
        msg: "embedding slice done",
        snapshot: made.scope.snapshotId,
        status: "limited",
        bound: "repository",
        bodies: 1,
        bytes: n.size,
      }),
    );
    await bounded.close(0);
  });

  /** What queues the embedding of what is searched and indexed, over a queue that only records. */
  function triggersOver(reuse?: EmbedTriggerDependencies["reuse"]) {
    const { jobs: recording, sent } = recordingQueue();
    const triggers = createEmbedTriggers({
      database: testDatabase.database,
      jobs: recording,
      key: KEY,
      policy: { scope: "public", entitlements: allowEverything },
      lists: noLists,
      clock,
      logger,
      reuse,
    });
    return { triggers, sent };
  }
  const snapshotRow = async (made: MadeSnapshot) => {
    const snapshot = await getSnapshot(testDatabase.database, made.scope);
    if (snapshot === undefined) throw new Error("the snapshot");
    return snapshot;
  };

  it("queues a snapshot a search asks for once, within the scope, until it is embedded", async () => {
    const made = await publicSnapshot(MANIFEST_FILE, { path: "docs/a.md", text: "# A\n\nText.\n" });
    const snapshot = await snapshotRow(made);
    const settle = () => new Promise((resolve) => setTimeout(resolve, 100));
    const { triggers, sent } = triggersOver();

    triggers.onSearched(mountOfMade(made), snapshot);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.job).toEqual({ ...jobOf(made, "searched"), tier: "declared" });
    // The embedding is under way from the moment the job is queued, and not from the worker's
    // first slice (ADR-0126): a search meanwhile says how far it is.
    await vi.waitFor(async () =>
      expect(await embeddingOf(made.scope)).toMatchObject({ bodies: 0, completedAt: null }),
    );
    // Asked again at once: remembered, and not looked at.
    triggers.onSearched(mountOfMade(made), snapshot);
    // A private repository under the public scope: nothing.
    triggers.onSearched(mountOfMade(made, { visibility: "private" }), snapshot);
    await settle();
    expect(sent).toHaveLength(1);
    // Embedded since: a process that has not looked yet looks, and queues nothing.
    await recordSnapshotEmbedding(
      testDatabase.database,
      made.scope,
      KEY,
      { bodies: 1, sections: 1, tokens: 1, bytes: 1, completed: true },
      clock.now(),
    );
    const elsewhere = triggersOver();
    elsewhere.triggers.onSearched(mountOfMade(made), snapshot);
    await settle();
    expect(elsewhere.sent).toEqual([]);
  });

  it("queues every commit of a pack the api indexes, and what is no pack only for a search (ADR-0072)", async () => {
    const { triggers, sent } = triggersOver();
    const pack = await publicSnapshot(MANIFEST_FILE, { path: "docs/a.md", text: "# A\n\nText.\n" });
    await triggers.onIndexed(mountOfMade(pack), indexedOf(pack));
    expect(sent.map(({ job }) => job)).toEqual([{ ...jobOf(pack, "indexed"), tier: "declared" }]);
    // A private repository under the public scope: nothing.
    await triggers.onIndexed(mountOfMade(pack, { visibility: "private" }), indexedOf(pack));
    expect(sent).toHaveLength(1);

    // A repository that is no pack: its index queues nothing, and a search queues it with the
    // rest, behind every pack.
    const plain = await publicSnapshot({ path: "docs/b.md", text: "# B\n\nText.\n" });
    await triggers.onIndexed(mountOfMade(plain), indexedOf(plain));
    expect(sent).toHaveLength(1);
    triggers.onSearched(mountOfMade(plain), await snapshotRow(plain));
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]?.job).toEqual({ ...jobOf(plain, "searched"), tier: "other" });
  });

  it("gives a commit the vectors its texts had before it is queued, under way or complete from there (ADR-0107, ADR-0126)", async () => {
    const committed = (text: string) => publicSnapshot(MANIFEST_FILE, { path: "docs/a.md", text });
    const blobs = createBlobStore(testDatabase.database);
    // What a search would be told while the vectors are being given: read as each body is.
    let during: SnapshotScope | undefined;
    const told: unknown[] = [];
    const { triggers, sent } = triggersOver({
      blobs: {
        read: async (sha) => {
          if (during !== undefined) told.push(await embeddingOf(during));
          return blobs.read(sha);
        },
      },
      embedder: fake.embedder,
    });
    const index = async (made: MadeSnapshot) => {
      const logged = logs.length;
      await triggers.onIndexed(mountOfMade(made), indexedOf(made));
      expect(sent.at(-1)?.job).toMatchObject(jobOf(made, "indexed"));
      return logs.slice(logged).filter((line) => line.msg === GIVEN);
    };
    const GIVEN = "a commit was given the vectors its texts had already";

    // The pack embedded, then a commit that adds a section.
    await slice(jobOf(await committed("# A\n\nText.\n"), "designated"));
    const longer = "# A\n\nText.\n\n## Later\n\nA section added.\n";
    const grown = await committed(longer);
    during = grown.scope;
    expect(await index(grown)).toMatchObject([{ whole: 0, unfinished: 1, sections: 1, left: 1 }]);
    // The commit is served before its vectors are given: the embedding is under way from before
    // the first body is read, so that no search in between ranks a waiting entry last.
    expect(told[0]).toMatchObject({ bodies: 0, sections: 0, completedAt: null });
    // A body is left for the worker, so the embedding of the commit is under way from here, and
    // a search says so while the job waits its turn.
    expect(await embeddingOf(grown.scope)).toMatchObject({
      bodies: 0,
      sections: 0,
      completedAt: null,
    });
    // The worker embeds the commit.
    await slice(jobOf(grown, "designated"));

    // A commit with nothing left to embed is queued as before, and its embedding is complete at
    // once: the pack is said to be searched by meaning without waiting for the worker's turn.
    const same = await committed(longer);
    await index(same);
    expect(await embeddingOf(same.scope)).toMatchObject({
      bodies: 0,
      sections: 0,
      completedAt: expect.any(Date),
    });

    // A body in other bytes that says what an embedded one says: every vector is given, nothing
    // is left for the worker, and the embedding that began under way ends complete here.
    const spaced = await committed(`${longer}\n\n`);
    expect(await index(spaced)).toMatchObject([{ whole: 1, unfinished: 0, left: 0 }]);
    expect((await embeddingOf(spaced.scope))?.completedAt).toBeInstanceOf(Date);
  });

  it("ranks the backfill, the operator's lists first, and leaves what is no pack to a search", async () => {
    const { jobs: recording, sent } = recordingQueue();
    const document = { path: "docs/a.md", text: "# A\n\nText.\n" };
    const served = (...files: MadeSnapshotOptions["files"]) =>
      madeSnapshot({ visibility: "public", served: true, files });
    const other = await served(document);
    const skills = await served(SKILL_FILE, document);
    const declared = await served(MANIFEST_FILE, document);
    const listed = await served(document);
    // The operator wrote the address as the host spells it; the rank ignores case.
    const lists = {
      listedKeys: async () => [
        `/gh/${listed.repository.owner.login}/${listed.repository.name}`.toUpperCase(),
      ],
    };
    const outcome = await sweep({ jobs: recording, scope: "public", lists });
    const mine = sent.filter(({ job }) =>
      [other, skills, declared, listed].some((made) => made.scope.snapshotId === job.snapshotId),
    );
    expect(
      mine.map(({ job, options }) => [job.snapshotId, job.reason, job.tier, options?.priority]),
    ).toEqual([
      [listed.scope.snapshotId, "backfill", "listed", 31],
      [declared.scope.snapshotId, "backfill", "declared", 21],
      [skills.scope.snapshotId, "backfill", "skills", 11],
    ]);
    expect(outcome).toMatchObject({ pending: sent.length, queued: sent.length });
    expect(outcome.tiers.listed).toBeGreaterThanOrEqual(1);
    expect(outcome.tiers.declared).toBeGreaterThanOrEqual(1);
    expect(outcome.tiers.skills).toBeGreaterThanOrEqual(1);

    // The slice asks the rank again: the backfill and an index of what is no pack are skipped; a
    // search's job embeds it, behind everything else.
    const ranked = (made: MadeSnapshot, reason: EmbedJob["reason"]) =>
      slice(jobOf(made, reason), {
        policy: { scope: "public", entitlements: allowEverything },
        lists,
      });
    for (const reason of ["backfill", "indexed"] as const) {
      expect(await ranked(other, reason)).toEqual({ status: "skipped", reason: "unasked" });
    }
    expect(await ranked(other, "searched")).toMatchObject({
      status: "embedded",
      bodies: 1,
      next: undefined,
    });
    // What the operator lists is embedded for the backfill, whatever its index holds.
    expect(await ranked(listed, "backfill")).toMatchObject({ status: "embedded", bodies: 1 });
  });

  it("swept when it started, in its own process, before it took a slice", () => {
    const swept = logs.findIndex((line) => line.msg === "embeddings swept");
    const sliced = logs.findIndex((line) => line.msg === "embedding slice done");
    expect(swept).toBeGreaterThanOrEqual(0);
    expect(sliced).toBeGreaterThan(swept);
  });

  it("says the snapshot is being embedded before its first slice has written a body", async () => {
    // Under a key of its own, on a snapshot the tests above indexed: the worker's own embedding of
    // it, under its key, is not in the way, and nothing new joins what the sweep counts.
    const key: VectorKey = { ...KEY, model: "first-slice-embedding" };
    const failing = hashEmbedder();
    failing.fail(new InferenceError("inference_unreachable", "the server is away"));
    const scope = await snapshotOf("single-skill");
    const job: EmbedJob = { ...scope, commitSha: fixtureCommits().main, key, reason: "backfill" };
    expect(await embeddingOf(scope, key)).toBeUndefined();
    await expect(
      slice(job, { embedder: { ...failing.embedder, model: key.model } }),
    ).rejects.toThrow("the server is away");
    // The slice wrote nothing, and the snapshot already says it is being embedded.
    expect(await embeddingOf(scope, key)).toMatchObject({
      bodies: 0,
      sections: 0,
      completedAt: null,
    });
  });

  it("hands the rest back once a slice has run its time, whatever its sections", async () => {
    // A server that takes three minutes a call, on a clock of its own.
    const slowly = standingClock("2026-10-26T00:00:00.000Z");
    const slow: Embedder = {
      ...fake.embedder,
      async embed(texts, kind) {
        slowly.advance(3 * 60_000);
        return fake.embedder.embed(texts, kind);
      },
    };
    const made = await publicSnapshot(
      { path: "docs/a.md", text: "# A\n\nFirst.\n" },
      { path: "docs/b.md", text: "# B\n\nSecond.\n" },
      { path: "docs/c.md", text: "# C\n\nThird.\n" },
    );
    const job = jobOf(made, "searched");
    // Three minutes, then six: past the five of a slice, which ends after the second body.
    expect(await slice(job, { embedder: slow, clock: slowly })).toMatchObject({
      status: "embedded",
      bodies: 2,
      next: "docs/b.md",
    });
    expect(
      await slice({ ...job, after: "docs/b.md" }, { embedder: slow, clock: slowly }),
    ).toMatchObject({ status: "embedded", bodies: 1, next: undefined });
  });

  it("stops before its next call when the queue stops it, and leaves the body it was at to the next attempt", async () => {
    const stopping = new AbortController();
    let calls = 0;
    const stopped: Embedder = {
      ...fake.embedder,
      async embed(texts, kind) {
        calls += 1;
        if (calls === 2) {
          stopping.abort();
        }
        return fake.embedder.embed(texts, kind);
      },
    };
    // The second body takes two calls of four sections at most; the queue stops the slice during
    // its first. The texts are this test's own: one that was embedded before costs no call
    // (ADR-0093), and a slice without a call is not stopped at one.
    const parts = Array.from(
      { length: 6 },
      (_, at) => `## Stopped part ${at}\n\nText ${at} of a slice the queue stops.\n`,
    );
    const made = await publicSnapshot(
      { path: "docs/a.md", text: "# Stopped A\n\nFirst of a slice the queue stops.\n" },
      { path: "docs/b.md", text: parts.join("\n") },
      { path: "docs/c.md", text: "# Stopped C\n\nThird of a slice the queue stops.\n" },
    );
    const job = jobOf(made, "searched");
    const [a, b, c] = made.entries;
    if (a === undefined || b === undefined || c === undefined) throw new Error("three entries");
    const before = fake.calls.length;
    const outcome = await slice(job, { embedder: stopped }, stopping.signal);
    // What was answered of the second body counts, since the next attempt sends it again.
    const answered = Buffer.byteLength((fake.calls[before + 1] ?? []).join(""));
    expect(answered).toBeGreaterThan(0);
    expect(outcome).toMatchObject({
      status: "interrupted",
      bodies: 1,
      sections: 1,
      bytes: a.size + Math.min(b.size, answered),
    });
    expect(await withoutVectors([a.blobSha, b.blobSha, c.blobSha])).toEqual(
      new Set([b.blobSha, c.blobSha]),
    );
    expect((await embeddingOf(made.scope))?.completedAt).toBeNull();
    // The next attempt goes on from the body the slice was at.
    expect(await slice(job)).toMatchObject({
      status: "embedded",
      bodies: 2,
      sections: 7,
      next: undefined,
    });
  });

  it("reported nothing wrong from the queue", () => {
    expect(queueErrors).toEqual([]);
  });
});
