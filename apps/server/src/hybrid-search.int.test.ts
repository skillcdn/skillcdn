import { createHash } from "node:crypto";
import type { Client } from "@modelcontextprotocol/client";
import {
  allowEverything,
  discardUsage,
  type Embedder,
  type MatchScales,
  type Reranker,
  restFileSchema,
  restFindSchema,
  restMountSchema,
  restSearchSchema,
} from "@skillcdn/core";
import {
  createBlobStore,
  ensureSnapshot,
  findRepoByAlias,
  type JobQueue,
  type SnapshotScope,
} from "@skillcdn/db";
import {
  createTestDatabase,
  DEV_DATABASE_URL,
  holdIndexEntries,
  type TestDatabase,
} from "@skillcdn/db/testing";
import { INDEX_VERSION } from "@skillcdn/indexer";
import { InferenceError } from "@skillcdn/inference";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { vectorKeyOf } from "./adapters/meaning.js";
import { HUB_DEFAULTS } from "./config/config.js";
import { embedSnapshotSlice } from "./jobs/embed-snapshot.js";
import type { EmbedJob } from "./jobs/queues.js";
import { RATE_LIMIT_DEFAULTS } from "./limits/limits.js";
import { createFixtureHost, type FixtureHost, fixtureCommits } from "./testing/fixture-host.js";
import { createHarness, type Harness } from "./testing/harness.js";
import { textOf } from "./testing/tool-text.js";

// The search by words and by meaning (ADR-0063 point 5, ADR-0064, ADR-0065) over the document
// pack, with an embedder and a reranker that answer in the process: a question in other words
// than the handbook's finds its section by meaning, the two lists are fused, the first results
// are reranked, and whichever layer does not answer leaves the words to answer alone, which the
// result says in one line and in one field.

const DIMENSIONS = 64;
/** What the embedder knows that the words do not: a few words that mean another. */
const SYNONYMS: Readonly<Record<string, string>> = {
  pardon: "waive",
  pardons: "waive",
  waived: "waive",
  tardy: "late",
  penalties: "fee",
  penalty: "fee",
  fees: "fee",
  // The words of a question about the changelog of the last tests, none of which the pack holds.
  gizmo: "widget",
  annals: "changelog",
  itinerary: "roadmap",
};

const tokensOf = (text: string): string[] =>
  (text.toLowerCase().match(/[a-z]+/g) ?? []).map((token) => SYNONYMS[token] ?? token);

const dimensionOf = (token: string): number =>
  (createHash("sha1").update(token).digest()[0] ?? 0) % DIMENSIONS;

/** A bag of words as a unit vector: texts that share words point the same way. */
function vectorOf(text: string): Float32Array {
  const vector = new Float32Array(DIMENSIONS);
  for (const token of tokensOf(text)) {
    const at = dimensionOf(token);
    vector[at] = (vector[at] ?? 0) + 1;
  }
  const length = Math.hypot(...vector);
  return length === 0 ? vector : vector.map((value) => value / length);
}

function fakeEmbedder() {
  const calls: { readonly texts: readonly string[]; readonly as: string }[] = [];
  let failNext: Error | undefined;
  const embedder: Embedder = {
    model: "bag-of-words",
    dimensions: DIMENSIONS,
    maxTexts: 16,
    maxTextChars: 8000,
    maxBatchChars: 32_000,
    async embed(texts, as) {
      if (failNext !== undefined) {
        const error = failNext;
        failNext = undefined;
        throw error;
      }
      calls.push({ texts: [...texts], as });
      return { vectors: texts.map(vectorOf), tokens: 0 };
    },
  };
  return {
    embedder,
    calls,
    fail(error: Error) {
      failNext = error;
    },
  };
}

/** A reranker that scores a candidate 1 when it holds the marker it was told to prefer, else 0. */
function fakeReranker() {
  const calls: string[][] = [];
  let marker: string | undefined;
  let failNext: Error | undefined;
  const reranker: Reranker = {
    model: "marker",
    maxCandidates: 32,
    async rerank(_query, candidates) {
      if (failNext !== undefined) {
        const error = failNext;
        failNext = undefined;
        throw error;
      }
      calls.push([...candidates]);
      return candidates.map((candidate) =>
        marker !== undefined && candidate.includes(marker) ? 1 : 0,
      );
    },
  };
  return {
    reranker,
    calls,
    prefer(wanted: string | undefined) {
      marker = wanted;
    },
    fail(error: Error) {
      failNext = error;
    },
  };
}

let testDatabase: TestDatabase;
let host: FixtureHost;
let h: Harness;
let client: Client;
const embed = fakeEmbedder();
const rerank = fakeReranker();
const KEY = vectorKeyOf(embed.embedder);
const ADDRESS = "/gh/acme/document-pack";

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  host = createFixtureHost();
  h = createHarness(testDatabase, {
    host,
    meaning: {
      embedder: embed.embedder,
      reranker: rerank.reranker,
      rerankCandidates: 10,
      key: KEY,
    },
  });
  client = await h.connect(ADDRESS);
  // Indexed through the api, embedded as the worker embeds a commit it is handed.
  await client.callTool({ name: "browse_repo", arguments: {} });
  await h.snapshots.idle();
  const known = await findRepoByAlias(testDatabase.database, {
    host: "gh",
    owner: "acme",
    repo: "document-pack",
  });
  if (known === undefined) throw new Error("the pack was not resolved");
  const snapshot = await ensureSnapshot(
    testDatabase.database,
    { accountId: known.accountId, repoId: known.id },
    fixtureCommits().main,
    INDEX_VERSION,
    new Date(),
  );
  const scope: SnapshotScope = { accountId: known.accountId, snapshotId: snapshot.id };
  const embedded = await embedSnapshotSlice(
    {
      database: testDatabase.database,
      blobs: createBlobStore(testDatabase.database),
      embedder: embed.embedder,
      policy: { scope: "all", entitlements: allowEverything },
      lists: h.lists,
      usage: discardUsage,
      clock: { now: () => new Date() },
      logger: pino({ level: "silent" }),
    },
    { ...scope, repoId: known.id, commitSha: fixtureCommits().main, key: KEY, reason: "indexed" },
  );
  expect(embedded).toMatchObject({ status: "embedded", next: undefined });
});

afterAll(async () => {
  await client?.close();
  await testDatabase?.drop();
});

const search = async (query: string): Promise<string> =>
  textOf(await client.callTool({ name: "search_repo", arguments: { query } }));

const find = async (query: string, through: Harness = h) => {
  const response = await through.request(
    `/api/v1/find${ADDRESS}?query=${encodeURIComponent(query)}`,
  );
  const body = restFindSchema.parse(await response.json());
  if (body.status !== "ready") throw new Error(`not ready: ${body.status}`);
  return body;
};

describe("a search by words and by meaning", () => {
  it("finds by meaning what the words do not, names the section, and says so", async () => {
    // None of these words is in the handbook; the embedder knows what they mean.
    const text = await search("pardon tardy penalties");
    expect(text).toContain("document: docs/invoicing.md");
    expect(text).toMatch(
      / {3}- Invoicing > Late fees \(offset \d+, limit \d+\): A late fee is a fixed amount/,
    );
    expect(text).toContain("Ranked by words and meaning, the first results reranked.");

    const body = await find("pardon tardy penalties");
    expect(body.ranking).toEqual({ meaning: true, reranked: true });
    expect(body.items[0]).toMatchObject({ kind: "document", path: "docs/invoicing.md" });
    expect(embed.calls.filter((call) => call.as === "query").length).toBeGreaterThan(0);
  });

  it("answers a request that names itself a crawler by the words alone, asking no model (ADR-0144)", async () => {
    // The same question as above, which only the meaning finds.
    const asked = embed.calls.length;
    const scored = rerank.calls.length;
    const response = await h.request(
      `/api/v1/find${ADDRESS}?query=${encodeURIComponent("pardon tardy penalties")}`,
      { headers: { "user-agent": "Mozilla/5.0 (compatible; AhrefsBot/7.0)" } },
    );
    const body = restFindSchema.parse(await response.json());
    if (body.status !== "ready") throw new Error(`not ready: ${body.status}`);
    expect(body.items.map((item) => item.path)).not.toContain("docs/invoicing.md");
    expect(body.ranking).toBeUndefined();
    expect(embed.calls.length).toBe(asked);
    expect(rerank.calls.length).toBe(scored);
  });

  it("fuses the words' results with the meaning's, a document's sections among them", async () => {
    const body = await find("waive a late fee");
    expect(body.ranking).toEqual({ meaning: true, reranked: true });
    const first = body.items[0];
    expect(first).toMatchObject({ kind: "document", path: "docs/invoicing.md" });
    if (first?.kind !== "document") throw new Error("a document");
    expect(first.sections?.[0]).toMatchObject({ heading: ["Invoicing", "Late fees"] });
    // A section the words matched keeps the excerpt of the words that matched: the window of the
    // line that holds the most of them, the earliest among equals.
    expect(first.sections?.[0]?.excerpt).toMatch(/^A late fee is a fixed amount/);
  });

  it("answers by the words alone when the embedder does not answer, and says so", async () => {
    embed.fail(new InferenceError("inference_busy", "the inference server is busy"));
    const text = await search("waive a late fee");
    expect(text).toContain("document: docs/invoicing.md");
    expect(text).toContain(
      "Ranked by words alone this time: the search by meaning did not answer.",
    );
    embed.fail(new InferenceError("inference_unreachable", "the inference server is away"));
    const body = await find("waive a late fee");
    expect(body.ranking).toEqual({ meaning: false, reranked: true });
    expect(body.items[0]).toMatchObject({ path: "docs/invoicing.md" });
  });

  it("asks the models so many times for one client, and answers it by the words alone past that", async () => {
    const limited = createHarness(testDatabase, {
      host,
      meaning: {
        embedder: embed.embedder,
        reranker: rerank.reranker,
        rerankCandidates: 10,
        key: KEY,
      },
      rateLimits: { ...RATE_LIMIT_DEFAULTS, search: { count: 1, seconds: 60 } },
    });
    const ask = async (peer: string) => {
      const response = await limited.request(
        `/api/v1/find${ADDRESS}?query=${encodeURIComponent("waive a late fee")}`,
        undefined,
        { peer },
      );
      const body = restFindSchema.parse(await response.json());
      if (body.status !== "ready") throw new Error(`not ready: ${body.status}`);
      return body;
    };
    // One search asks the embedder and the reranker, and is one search to the count.
    expect((await ask("203.0.113.7")).ranking).toEqual({ meaning: true, reranked: true });
    const asked = embed.calls.length + rerank.calls.length;
    const past = await ask("203.0.113.7");
    expect(past.ranking).toEqual({ meaning: false, reranked: false });
    expect(past.items[0]).toMatchObject({ path: "docs/invoicing.md" });
    expect(embed.calls.length + rerank.calls.length).toBe(asked);
    expect((await ask("203.0.113.8")).ranking).toEqual({ meaning: true, reranked: true });
  });

  it("lets a cache keep the answer of a pinned address only where the meaning answered", async () => {
    // A pinned public address may be kept a day: the commit never changes. An answer the
    // embedder did not reach this time is not the commit's, and is for no cache (ADR-0096).
    const pinned = `/api/v1/find${ADDRESS}@${fixtureCommits().main}?query=${encodeURIComponent("waive a late fee")}`;
    const whole = await h.request(pinned);
    expect(restFindSchema.parse(await whole.json())).toMatchObject({
      status: "ready",
      ranking: { meaning: true },
    });
    expect(whole.headers.get("cache-control")).toBe("public, max-age=86400");
    embed.fail(new InferenceError("inference_unreachable", "the inference server is away"));
    const alone = await h.request(pinned);
    expect(restFindSchema.parse(await alone.json())).toMatchObject({
      status: "ready",
      ranking: { meaning: false },
    });
    expect(alone.headers.get("cache-control")).toBe("no-store");
  });

  it("ranks a query of identifiers alone by its words, asking neither model, and says so (ADR-0079)", async () => {
    const asked = embed.calls.filter((call) => call.as === "query").length;
    const reranked = rerank.calls.length;
    const text = await search("JOB-4090");
    expect(text).toMatch(/^1\. document: docs\/api\/jobs\.md/m);
    expect(text).toContain(
      "Ranked by words alone: a query of numbers and names is matched as written.",
    );
    const body = await find("JOB-4090");
    expect(body.ranking).toEqual({ meaning: false, reranked: false, identifiers: true });
    expect(body.items[0]).toMatchObject({ kind: "document", path: "docs/api/jobs.md" });
    expect(embed.calls.filter((call) => call.as === "query").length).toBe(asked);
    expect(rerank.calls.length).toBe(reranked);

    // A question that begins with the identifier is answered by words and meaning, and the
    // document one of whose headings names the identifier stands first, whatever the reranker
    // makes of the rest.
    rerank.prefer("Release notes");
    const led = await find("JOB-4090 when two visits overlap");
    rerank.prefer(undefined);
    expect(led.ranking).toEqual({ meaning: true, reranked: true });
    expect(led.items[0]).toMatchObject({ kind: "document", path: "docs/api/jobs.md" });
    expect(led.items.map((item) => item.path)).toContain("docs/release-notes.md");
  });

  it("reranks the first results by the reranker's scores, and keeps the fused order when it does not answer", async () => {
    const fused = await find("reminder");
    const paths = fused.items.map((item) => item.path);
    expect(paths).toContain("docs/troubleshooting.md");
    expect(paths[0]).not.toBe("docs/troubleshooting.md");
    expect(rerank.calls.at(-1)?.length).toBeLessThanOrEqual(10);
    // A candidate is the document's title, the heading path and the start of its best section.
    expect(
      rerank.calls.at(-1)?.some((candidate) => candidate.startsWith("Troubleshooting > ")),
    ).toBe(true);

    rerank.prefer("Troubleshooting > ");
    const preferred = await find("reminder");
    expect(preferred.ranking).toEqual({ meaning: true, reranked: true });
    expect(preferred.items[0]).toMatchObject({ path: "docs/troubleshooting.md" });

    rerank.prefer(undefined);
    rerank.fail(new InferenceError("inference_unreachable", "the reranker is away"));
    const unranked = await find("reminder");
    expect(unranked.ranking).toEqual({ meaning: true, reranked: false });
    expect(unranked.items.map((item) => item.path)).toEqual(paths);
  });

  it("says how the pack is searched, on the mount and on connect", async () => {
    // The whole pack is embedded: the search uses the vectors, and the instructions say so.
    const response = await h.request(`/api/v1/mounts${ADDRESS}`);
    const mount = restMountSchema.parse(await response.json());
    expect(mount.index.status === "ready" ? mount.index.search : undefined).toEqual({
      meaning: true,
      embedding: { status: "complete" },
    });
    // The connection of the setup predates the embedding: a client connecting now is told.
    const fresh = await h.connect(ADDRESS);
    expect(fresh.getInstructions()).toContain(
      "search_repo matches words and meaning, so ask in your own words",
    );
    await fresh.close();
  });

  it("says nothing of meaning where a deployment has none", async () => {
    const plain = createHarness(testDatabase, { host });
    const other = await plain.connect(ADDRESS);
    const text = textOf(
      await other.callTool({ name: "search_repo", arguments: { query: "waive a late fee" } }),
    );
    expect(text).toContain("document: docs/invoicing.md");
    expect(text).not.toContain("Ranked by");
    const body = await find("waive a late fee", plain);
    expect(body.ranking).toBeUndefined();
    // The words answer alone, and the mount and the instructions say so.
    const response = await plain.request(`/api/v1/mounts${ADDRESS}`);
    const mount = restMountSchema.parse(await response.json());
    expect(mount.index.status === "ready" ? mount.index.search : undefined).toEqual({
      meaning: false,
      embedding: null,
    });
    expect(other.getInstructions()).toContain("search_repo matches original words");
    await other.close();
  });
});

describe("a search across the packs by words and by meaning", () => {
  const TIMED_OUT = "a statement of the search across packs ran out of its time";
  const SLOW = "a search across packs answered slowly";
  const asked = (): number => embed.calls.filter((call) => call.as === "query").length;
  const meaning = () => ({
    embedder: embed.embedder,
    reranker: rerank.reranker,
    rerankCandidates: 10,
    key: KEY,
  });
  const searchOf = (harness: Harness) => (query: string) =>
    harness.request(`/api/v1/search?query=${encodeURIComponent(query)}`);
  const timedOutOf = (harness: Harness) => (): unknown[] =>
    harness.logs.filter((line) => line.msg === TIMED_OUT).map((line) => line.statement);

  it("compares by meaning once the words have answered, and rests a comparison that ran out of its time", async () => {
    // No answer is kept, and a statement has a short time, so that the test waits for little.
    // The harness has a clock the test moves, for the rest of the comparison to end.
    let ahead = 0;
    const across = createHarness(testDatabase, {
      host,
      clock: { now: () => new Date(Date.now() + ahead) },
      hub: { ...HUB_DEFAULTS, cacheMs: 0, timeoutMs: 400 },
      meaning: meaning(),
    });
    const search = searchOf(across);
    const timedOut = timedOutOf(across);

    // A question in other words than the handbook's: found by meaning, across the packs.
    const before = asked();
    const found = await search("pardon tardy penalties");
    expect(found.status).toBe(200);
    const body = restSearchSchema.parse(await found.json());
    expect(body.ranking).toMatchObject({ meaning: true });
    expect(body.ranking?.words).toBeUndefined();
    expect(body.items[0]).toMatchObject({
      address: ADDRESS,
      item: { kind: "document", path: "docs/invoicing.md" },
    });
    expect(asked()).toBe(before + 1);

    // Identifiers alone are ranked by the words that found them, and the model is not asked.
    const coded = restSearchSchema.parse(await (await search("JOB-4090")).json());
    expect(coded.ranking).toEqual({ meaning: false, reranked: false, identifiers: true });
    expect(coded.items[0]).toMatchObject({ item: { kind: "document", path: "docs/api/jobs.md" } });
    expect(asked()).toBe(before + 1);

    // While nothing can read the entries, the count runs out of its time, and the comparison,
    // asked after it, runs out of its own: nothing answered, and the search says so. The log
    // names the two in the order they were asked.
    const release = await holdIndexEntries(testDatabase.database);
    try {
      const held = await search("waive a late fee");
      expect(held.status).toBe(503);
      expect(await held.json()).toMatchObject({ error: { code: "search.timeout" } });
      expect(asked()).toBe(before + 2);
      expect(timedOut()).toEqual(["count", "meaning"]);
    } finally {
      await release();
    }
    expect(across.logs.find((line) => line.msg === TIMED_OUT)).toMatchObject({
      level: 40,
      timeoutMs: 400,
      lexemes: 3,
    });

    // The comparison rests: the words answer alone, at once, and the model is not asked.
    const resting = await search("waive a late fee");
    expect(resting.status).toBe(200);
    expect(restSearchSchema.parse(await resting.json()).ranking).toMatchObject({ meaning: false });
    // An answer its meaning did not reach is for whoever asked, and for no cache (ADR-0096).
    expect(resting.headers.get("cache-control")).toBe("no-store");
    expect(asked()).toBe(before + 2);
    expect(timedOut()).toEqual(["count", "meaning"]);

    // Its rest over, it is asked again, and answers.
    ahead = 61_000;
    const rested = restSearchSchema.parse(await (await search("pardon tardy penalties")).json());
    expect(rested.ranking).toMatchObject({ meaning: true });
    expect(asked()).toBe(before + 3);
  });

  it("judges how each result matches by the bounds the deployment gives its models (ADR-0141)", async () => {
    const judged = (scales: MatchScales) =>
      searchOf(
        createHarness(testDatabase, {
          host,
          hub: { ...HUB_DEFAULTS, cacheMs: 0 },
          meaning: { ...meaning(), scales },
        }),
      );
    // Bounds every section is near and every score relevant from: what the meaning and the
    // reranker found, they vouch for.
    const near = restSearchSchema.parse(
      await (
        await judged({ near: -1, far: -1, relevant: -1000, irrelevant: -1000 })(
          "pardon tardy penalties",
        )
      ).json(),
    );
    const first = near.items[0]?.item;
    expect(first?.match?.strength).toBe("close");
    expect(first?.match?.by).toEqual(expect.arrayContaining(["meaning", "reranker"]));
    expect(first?.match?.similarity).toBeTypeOf("number");
    expect(first?.match?.relevance).toBeTypeOf("number");
    // Bounds nothing reaches: the words of a question in other words than the handbook's do not
    // vouch, and the meaning and the reranker hold against the document.
    const far = restSearchSchema.parse(
      await (
        await judged({ near: 1, far: 1, relevant: 1000, irrelevant: 1000 })(
          "pardon tardy penalties",
        )
      ).json(),
    );
    const invoicing = far.items.find(
      (found) => found.item.kind === "document" && found.item.path === "docs/invoicing.md",
    );
    expect(invoicing?.item.match).toMatchObject({ strength: "loose" });
    expect(invoicing?.item.match?.by).toEqual(expect.arrayContaining(["meaning", "reranker"]));
  });

  it("lets no cache keep an answer its meaning did not reach", async () => {
    const across = createHarness(testDatabase, {
      host,
      hub: { ...HUB_DEFAULTS, cacheMs: 300_000 },
      meaning: meaning(),
    });
    const search = searchOf(across);
    // The embedder does not answer this once: the words answer alone, and say so.
    embed.fail(new Error("the embedder is away"));
    const alone = await search("waive the late fees");
    expect(alone.status).toBe(200);
    expect(alone.headers.get("cache-control")).toBe("no-store");
    expect(restSearchSchema.parse(await alone.json()).ranking).toMatchObject({ meaning: false });
    // The search kept nothing of it: the same question is asked again, answered by both, and
    // that answer is one to keep (ADR-0096).
    const before = asked();
    const whole = await search("waive the late fees");
    expect(whole.headers.get("cache-control")).toContain("s-maxage=300");
    expect(restSearchSchema.parse(await whole.json()).ranking).toMatchObject({ meaning: true });
    expect(asked()).toBe(before + 1);
    await search("waive the late fees");
    expect(asked()).toBe(before + 1);
    // A query of identifiers is ranked by its words on purpose, and kept.
    const coded = await search("JOB-4090");
    expect(coded.headers.get("cache-control")).toContain("s-maxage=300");
  });

  it("answers by meaning alone when the words run out of their time, and lets no cache keep that", async () => {
    // An embedder that answers when the test lets it: the words run out of their time while
    // nothing can read the entries, and the comparison is asked once they can be read again.
    let hold: Promise<void> | undefined;
    const across = createHarness(testDatabase, {
      host,
      hub: { ...HUB_DEFAULTS, cacheMs: 300_000, timeoutMs: 400 },
      meaning: {
        ...meaning(),
        embedder: {
          ...embed.embedder,
          async embed(texts, as) {
            await hold;
            return embed.embedder.embed(texts, as);
          },
        },
      },
    });
    const timedOut = timedOutOf(across);
    const search = searchOf(across);
    /** Runs `ask` while the entries cannot be read, and lets them be read once the count ran out. */
    const withWordsOutOfTime = async <T>(counts: number, ask: () => Promise<T>): Promise<T> => {
      // The packs are listed before the entries are held: the list reads them as well.
      await search(`JOB-409${counts}`);
      let letGo: () => void = () => {};
      hold = new Promise((resolve) => {
        letGo = resolve;
      });
      const release = await holdIndexEntries(testDatabase.database);
      let released = false;
      try {
        const asking = ask();
        await expect.poll(timedOut).toEqual(new Array(counts).fill("count"));
        await release();
        released = true;
        letGo();
        return await asking;
      } finally {
        // Whatever failed above, the entries are let go, and the embedder answers again.
        if (!released) {
          await release();
        }
        letGo();
        hold = undefined;
      }
    };

    const answer = await withWordsOutOfTime(1, () => search("pardon tardy penalties"));
    // What the meaning found is the answer, said to be the meaning's alone, and for no cache.
    expect(answer.status).toBe(200);
    expect(answer.headers.get("cache-control")).toBe("no-store");
    const partial = restSearchSchema.parse(await answer.json());
    expect(partial.ranking).toMatchObject({ meaning: true, words: false });
    expect(partial.items[0]).toMatchObject({
      address: ADDRESS,
      item: { kind: "document", path: "docs/invoicing.md" },
    });
    // The log says where the time of an answer that took longer than a statement may went.
    expect(across.logs.find((line) => line.msg === SLOW)).toMatchObject({
      level: 30,
      meaning: true,
      took: { count: expect.any(Number), meaning: expect.any(Number) },
    });

    // The search itself kept nothing of it either: the next who asks is answered by both, and
    // that answer is one to keep.
    const whole = await search("pardon tardy penalties");
    expect(whole.status).toBe(200);
    expect(whole.headers.get("cache-control")).toContain("s-maxage=300");
    const full = restSearchSchema.parse(await whole.json());
    expect(full.ranking).toMatchObject({ meaning: true });
    expect(full.ranking?.words).toBeUndefined();

    // The tool of the root says the same in its one line.
    const root = await across.connect("/");
    try {
      const told = await withWordsOutOfTime(2, () =>
        root.callTool({ name: "search_packs", arguments: { query: "pardon the tardy penalties" } }),
      );
      expect(textOf(told)).toContain("Ranked by meaning alone this time");
    } finally {
      await root.close();
    }
  });
});

describe("a search while a commit just pushed waits to be embedded (ADR-0126)", () => {
  const PACK = "/gh/acme/multi-skill";
  const DEEP_DIVE = "skills/item-deep-dive/SKILL.md";
  const VENTURE = "skills/venture-deep-dive/SKILL.md";
  const skillOf = (name: string, description: string, title: string, lines: readonly string[]) =>
    new TextEncoder().encode(
      [`---\nname: ${name}\ndescription: ${description}\n---\n# ${title}`, ...lines, ""].join(
        "\n\n",
      ),
    );

  it("finds a skill given a new name by its words, first for its name", async () => {
    // A host of its own, whose pushes nobody else sees, with one skill more than the fixture.
    const pushing = createFixtureHost("while-embedding");
    pushing.addFile(
      DEEP_DIVE,
      skillOf(
        "item-deep-dive",
        "Looks into one item of a shortlist and says whether to waive its late fee.",
        "Item deep dive",
        [
          "Read the item and the shortlist it came from.",
          "## Verdict",
          "Say whether to waive the late fee, and why.",
        ],
      ),
    );
    // The jobs the api queues are kept, and run here as the worker runs them, when the test says.
    const sent: EmbedJob[] = [];
    const recording: JobQueue = {
      ensureQueue: async () => {},
      send: async (_name, data) => {
        sent.push(data as EmbedJob);
        return "sent";
      },
      work: async () => {},
      schedule: async () => {},
      unschedule: async () => {},
      waiting: async () => [],
      reorder: async () => false,
      counts: async () => [],
      failures: async () => [],
      stop: async () => {},
    };
    // A clock the test moves, for the packs a search across them covers to be read again.
    let ahead = 0;
    const clock = { now: () => new Date(Date.now() + ahead) };
    const during = createHarness(testDatabase, {
      host: pushing,
      ttlMs: 0,
      clock,
      hub: { ...HUB_DEFAULTS, cacheMs: 0 },
      embedding: { jobs: recording, key: KEY, scope: "all", vectors: true },
      meaning: {
        embedder: embed.embedder,
        reranker: undefined,
        rerankCandidates: undefined,
        key: KEY,
      },
    });
    const mount = async () =>
      restMountSchema.parse(await (await during.request(`/api/v1/mounts${PACK}`)).json());
    const servedFrom = (commit: string) =>
      expect
        .poll(
          async () => {
            const body = await mount();
            return body.index.status === "ready" && body.newest === null ? body.commit : undefined;
          },
          { timeout: 15_000, interval: 50 },
        )
        .toBe(commit);
    const worker = (job: EmbedJob | undefined) => {
      if (job === undefined) throw new Error("no job was queued");
      return embedSnapshotSlice(
        {
          database: testDatabase.database,
          blobs: createBlobStore(testDatabase.database),
          embedder: embed.embedder,
          policy: { scope: "all", entitlements: allowEverything },
          lists: during.lists,
          usage: discardUsage,
          clock,
          logger: pino({ level: "silent" }),
        },
        job,
      );
    };
    const inPack = async (query: string) => {
      const response = await during.request(
        `/api/v1/find${PACK}?query=${encodeURIComponent(query)}`,
      );
      const body = restFindSchema.parse(await response.json());
      if (body.status !== "ready") throw new Error(`not ready: ${body.status}`);
      return body;
    };
    const across = async (query: string) =>
      restSearchSchema.parse(
        await (await during.request(`/api/v1/search?query=${encodeURIComponent(query)}`)).json(),
      );

    // The first commit, indexed by the api and embedded whole.
    await servedFrom(fixtureCommits("while-embedding").main);
    await during.snapshots.idle();
    expect(sent).toHaveLength(1);
    expect(await worker(sent[0])).toMatchObject({ status: "embedded", next: undefined });

    // A push adds a skill under a name nothing had: no text of it has a vector.
    pushing.addFile(
      VENTURE,
      skillOf(
        "venture-deep-dive",
        "Looks into one venture and says what it would cost to start.",
        "Venture deep dive",
        ["Read the venture and what it would cost."],
      ),
    );
    const pushed = pushing.push();
    ahead += 20_000;
    await servedFrom(pushed);
    await during.snapshots.idle();
    // Queued for the worker, which has not run: the embedding is under way from the moment the
    // commit is served, and the body it has not reached counts as not embedded.
    expect(sent).toHaveLength(2);
    const search = (await mount()).index;
    const embedding = search.status === "ready" ? search.search?.embedding : undefined;
    if (embedding?.status !== "in_progress") throw new Error("the embedding is under way");
    expect(embedding.total - embedding.embedded).toBe(1);

    // The skill under the new name is asked for by its name. The meaning cannot have found it,
    // and finds the other deep dive: the new one keeps the first place the words gave it.
    const named = await inPack("venture-deep-dive");
    expect(named.ranking).toEqual({
      meaning: true,
      reranked: false,
      embedding: { embedded: embedding.embedded, total: embedding.total },
    });
    expect(named.items.map((item) => item.path).slice(0, 2)).toEqual([VENTURE, DEEP_DIVE]);
    // Across the packs too, under the address of its pack.
    const everywhere = await across("venture-deep-dive");
    expect(everywhere.ranking).toMatchObject({ meaning: true });
    expect(everywhere.items[0]).toMatchObject({
      address: PACK,
      item: { kind: "skill", path: VENTURE },
    });

    // The worker embeds the commit: nothing waits, and the skill is found by what it says.
    expect(await worker(sent[1])).toMatchObject({ status: "embedded", next: undefined, bodies: 1 });
    const after = await inPack("venture-deep-dive");
    expect(after.ranking).toEqual({ meaning: true, reranked: false });
    expect(after.items[0]).toMatchObject({ path: VENTURE });
  });
});

describe("a section that holds nothing but its heading, in a deployment's search (ADR-0194)", () => {
  const PACK = "/gh/acme/document-pack";
  const PATH = "docs/widget-changelog.md";
  const TITLE = "Widget changelog";
  // A changelog as a release tool writes one, a version whose first heading holds nothing
  // either, and a heading at the end with nothing under it.
  const CHANGELOG = [
    "# Widget changelog",
    "## 1.2.0",
    "### Minor Changes",
    "- The gauge reads in bar as well as in psi.",
    "### Patch Changes",
    "- The dial no longer sticks at zero.",
    "## 1.1.0",
    "### Patch Changes",
    "#### Housing",
    "- The casing is sealed against dust.",
    "## Roadmap",
    "",
  ].join("\n\n");
  const MINOR = [TITLE, "1.2.0", "Minor Changes"];
  const PATCH = [TITLE, "1.2.0", "Patch Changes"];
  const HOUSING = [TITLE, "1.1.0", "Patch Changes", "Housing"];

  let served: Harness;
  beforeAll(async () => {
    // A host of its own, whose commit nobody else has indexed, with the changelog in its packs.
    const changed = createFixtureHost("heading-only");
    changed.addFile(PATH, new TextEncoder().encode(CHANGELOG));
    served = createHarness(testDatabase, {
      host: changed,
      ttlMs: 0,
      hub: { ...HUB_DEFAULTS, cacheMs: 0 },
      meaning: {
        embedder: embed.embedder,
        reranker: rerank.reranker,
        rerankCandidates: 10,
        key: KEY,
      },
    });
    // The api indexes the commit as its address is first asked for.
    const deadline = Date.now() + 15_000;
    for (;;) {
      const response = await served.request(`/api/v1/mounts${PACK}`);
      const body = restMountSchema.parse(await response.json());
      if (
        body.index.status === "ready" &&
        body.newest === null &&
        body.commit === fixtureCommits("heading-only").main
      ) {
        break;
      }
      if (Date.now() > deadline) throw new Error("the commit with the changelog was not served");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await served.snapshots.idle();
    const known = await findRepoByAlias(testDatabase.database, {
      host: "gh",
      owner: "acme",
      repo: "document-pack",
    });
    if (known === undefined) throw new Error("the pack was not resolved");
    const snapshot = await ensureSnapshot(
      testDatabase.database,
      { accountId: known.accountId, repoId: known.id },
      fixtureCommits("heading-only").main,
      INDEX_VERSION,
      new Date(),
    );
    const embedded = await embedSnapshotSlice(
      {
        database: testDatabase.database,
        blobs: createBlobStore(testDatabase.database),
        embedder: embed.embedder,
        policy: { scope: "all", entitlements: allowEverything },
        lists: served.lists,
        usage: discardUsage,
        clock: { now: () => new Date() },
        logger: pino({ level: "silent" }),
      },
      {
        accountId: known.accountId,
        snapshotId: snapshot.id,
        repoId: known.id,
        commitSha: fixtureCommits("heading-only").main,
        key: KEY,
        reason: "indexed",
      },
    );
    expect(embedded).toMatchObject({ status: "embedded", next: undefined });
  });

  /** The sections a search inside the pack names of the changelog. */
  const inPack = async (query: string) => {
    const body = await find(query, served);
    const item = body.items.find((found) => found.path === PATH);
    if (item?.kind !== "document") throw new Error(`the changelog was not found for ${query}`);
    return { ranking: body.ranking, sections: item.sections ?? [] };
  };
  /** The sections a search across the packs names of it. */
  const across = async (query: string) => {
    const response = await served.request(
      `/api/v1/search?query=${encodeURIComponent(query)}&limit=20`,
    );
    const body = restSearchSchema.parse(await response.json());
    const found = body.items.find((item) => item.address === PACK && item.item.path === PATH);
    if (found?.item.kind !== "document")
      throw new Error(`the changelog was not found for ${query}`);
    return { ranking: body.ranking, sections: found.item.sections ?? [] };
  };
  /** What reading a section as a result names it returns. */
  const read = async (section: { readonly offset: number; readonly length: number }) => {
    const response = await served.request(
      `/api/v1/files${PACK}?path=${encodeURIComponent(PATH)}&offset=${section.offset}&limit=${section.length}`,
    );
    const body = restFileSchema.parse(await response.json());
    if (body.kind !== "file") throw new Error(`not a file: ${body.kind}`);
    return body.content;
  };
  const headingsOf = (sections: readonly { readonly heading: readonly string[] }[]) =>
    sections.map((section) => section.heading);

  it.each([
    ["inside the pack", inPack],
    ["across the packs", across],
  ])("names the sections under it for the words of its heading, %s", async (_, search) => {
    const version = await search("1.2.0");
    // A number alone is ranked by its words, and the version heading matches it as written.
    expect(version.ranking).toEqual({ meaning: false, reranked: false, identifiers: true });
    expect(headingsOf(version.sections).sort()).toEqual([MINOR, PATCH]);
    for (const section of version.sections) {
      expect(await read(section)).toMatch(/^### (Minor|Patch) Changes\n\n- The /);
    }
    // Through a first heading that holds nothing either.
    expect(headingsOf((await search("1.1.0")).sections)).toEqual([HOUSING]);
    // What the sections say is found as before.
    expect(headingsOf((await search("dial sticks zero")).sections)[0]).toEqual(PATCH);
  });

  it.each([
    ["inside the pack", inPack],
    ["across the packs", across],
  ])(
    "names the first section under it that holds text where the meaning found it, %s",
    async (_, search) => {
      // None of these words is in the pack, and the embedder holds them to mean the title's: the
      // title and the versions, headings alone, are the nearest sections of all.
      const found = await search("gizmo annals");
      expect(found.ranking).toMatchObject({ meaning: true });
      expect(headingsOf(found.sections)[0]).toEqual(MINOR);
      expect(found.sections[0]?.excerpt).toBe("- The gauge reads in bar as well as in psi.");
      for (const section of found.sections) {
        expect((await read(section)).trim().split("\n").length).toBeGreaterThan(1);
      }
      // The nearest of all is the heading at the end of the file, with nothing under it to
      // stand in: it is left out, and the next nearest are named.
      const last = await search("gizmo annals itinerary");
      expect(last.ranking).toMatchObject({ meaning: true });
      expect(headingsOf(last.sections)).not.toContainEqual([TITLE, "Roadmap"]);
      expect(headingsOf(last.sections)[0]).toEqual(MINOR);
    },
  );

  it("tells a model the same over MCP, and still outlines every heading", async () => {
    const client = await served.connect(PACK);
    try {
      const text = textOf(
        await client.callTool({ name: "search_repo", arguments: { query: "1.2.0" } }),
      );
      expect(text).toMatch(
        / {3}- Widget changelog > 1\.2\.0 > Minor Changes \(offset 30, limit \d+\)/,
      );
      expect(text).not.toMatch(/ {3}- Widget changelog > 1\.2\.0 \(offset/);
      // The outline states the section as it is: the definition of a section stays.
      const outline = textOf(
        await client.callTool({ name: "browse_repo", arguments: { path: PATH } }),
      );
      expect(outline).toMatch(/## 1\.2\.0 \(offset 20, limit 10\)/);
    } finally {
      await client.close();
    }
  });
});
