import {
  type Embedder,
  type FindItem,
  HEAD_SECTION,
  type IndexEntry,
  type IndexLimits,
  type MatchScales,
  NO_LICENSE,
  parseAddress,
  type Reranker,
  type SnapshotIndex,
  searchFieldsOf,
  searchVectorOf,
  serializeSearchVector,
} from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { createMemoryIndex, type MemorySectionVector } from "./memory-index.js";
import type { MountContext } from "./mount.js";
import { Reader } from "./reader.js";

// How a result of a search matches its query (ADR-0138), as the reader says it of what it
// finds: a skill by what it is called and described as, in the original and in a translation; a
// document by the section that holds the most of the query; both by the nearest section and by
// the reranker's score, where the search has them and somebody said what the numbers mean.

interface Fixture {
  readonly path: string;
  readonly kind: "skill" | "markdown";
  readonly name?: string;
  readonly title?: string;
  readonly description?: string;
  readonly translations?: Readonly<Record<string, { title?: string; description?: string }>>;
  readonly body: string;
  /** The directory of the skill a file belongs to. */
  readonly skillDir?: string;
  /** The vector of its one section, for the search by meaning. */
  readonly vector?: readonly [number, number];
}

const FIXTURES: readonly Fixture[] = [
  {
    path: "skills/meeting-minutes/SKILL.md",
    kind: "skill",
    name: "meeting-minutes",
    description: "Writes the minutes of a meeting from notes.",
    translations: {
      ko: { title: "회의록 작성", description: "메모로 회의록을 작성합니다." },
    },
    body: "# Minutes\n\nWrite what was decided.",
    vector: [1, 0],
  },
  {
    path: "skills/payroll-run/SKILL.md",
    kind: "skill",
    name: "payroll-run",
    description: "Runs the monthly payroll.",
    body: "# Payroll\n\nA meeting is held before the minutes of the payroll are filed.",
    vector: [0, 1],
  },
  {
    path: "skills/payroll-run/references/calendar.md",
    kind: "markdown",
    title: "Calendar",
    skillDir: "skills/payroll-run",
    body: "# Calendar\n\n## Cut-off dates\n\nThe cut-off dates of every quarter.",
  },
  {
    path: "docs/leave.md",
    kind: "markdown",
    title: "Leave",
    body: "# Leave\n\n## Annual leave\n\nAnnual leave is requested two weeks ahead.\n\n## Minutes\n\nThe meeting keeps no minutes of leave.",
    vector: [0.6, 0.8],
  },
];

const entryOf = (fixture: Fixture): IndexEntry => ({
  path: fixture.path,
  kind: fixture.kind,
  size: fixture.body.length,
  blobSha: fixture.path,
  skillDir:
    fixture.kind === "skill" ? fixture.path.slice(0, -"/SKILL.md".length) : fixture.skillDir,
  name: fixture.name,
  title: fixture.title,
  description: fixture.description,
  frontMatter:
    fixture.kind === "skill"
      ? { metadata: {}, warnings: [], translations: fixture.translations }
      : undefined,
  searchable: true,
  visible: true,
  search: serializeSearchVector(searchVectorOf(searchFieldsOf(fixture, fixture.body))),
});

const index: SnapshotIndex = {
  entries: FIXTURES.map(entryOf),
  truncated: false,
  indexedBytes: 0,
  diagnostics: [],
  license: NO_LICENSE,
  version: 1,
};

const blobs = {
  read: async (hash: string) => FIXTURES.find((fixture) => fixture.path === hash)?.body,
  readBytes: async (hash: string) => {
    const body = FIXTURES.find((fixture) => fixture.path === hash)?.body;
    return body === undefined ? undefined : new TextEncoder().encode(body);
  },
};

/** The one vector of each body: a skill's head, a document's first section. */
const vectors = {
  sectionsOf: (blobSha: string): readonly MemorySectionVector[] | undefined => {
    const fixture = FIXTURES.find((item) => item.path === blobSha);
    return fixture?.vector === undefined
      ? undefined
      : [
          {
            heading: [],
            offset: 0,
            length: fixture.body.length,
            section: fixture.kind === "skill" ? HEAD_SECTION : 0,
            vector: Float32Array.from(fixture.vector),
          },
        ];
  },
};

const LIMITS: IndexLimits = {
  maxTreeEntries: 1000,
  maxIndexedFiles: 1000,
  maxIndexedFileBytes: 1_000_000,
  maxIndexedTotalBytes: 10_000_000,
  maxReadableFileBytes: 1_000_000,
  maxArchiveBytes: 100_000_000,
};

function mountOf(): MountContext {
  const parsed = parseAddress("/gh/acme/pack");
  if (!parsed.ok) throw new Error("bad address");
  return {
    address: parsed.value,
    commit: "0".repeat(40),
    verified: true,
    visibility: "public",
    limits: {},
    repository: "acme/pack",
    description: undefined,
    sourceUrl: () => "https://example.test/source",
    rawUrl: () => "https://example.test/raw",
  };
}

/** Every query is embedded as the same vector: the one the first skill's head has. */
const embedder: Pick<Embedder, "embed"> = {
  embed: async (texts) => ({ vectors: texts.map(() => Float32Array.from([1, 0])), tokens: 0 }),
};

/** Scores a candidate by whether it names the minutes of a meeting. */
const reranker: Reranker = {
  model: "marker",
  maxCandidates: 32,
  rerank: async (_, candidates) =>
    candidates.map((candidate) => (candidate.startsWith("meeting-minutes") ? 0.98 : 0.002)),
};

async function search(
  query: string | undefined,
  meaning?: { readonly scales?: MatchScales; readonly reranker?: Reranker },
): Promise<Map<string, FindItem>> {
  const reader = new Reader<MountContext>({
    limits: LIMITS,
    index: async () => ({
      status: "ready",
      index: createMemoryIndex({ index, blobs, ...(meaning === undefined ? {} : { vectors }) }),
    }),
    ...(meaning === undefined ? {} : { meaning: { embedder, ...meaning } }),
  });
  const found = await reader.find(mountOf(), { query }, 0);
  if (found.status !== "ready") throw new Error("not ready");
  return new Map(
    found.result.items.map((item) => [item.kind === "skill" ? item.name : item.path, item]),
  );
}

describe("how a result matches a query that only the words search", () => {
  it("is close for the skill whose name and description hold the query", async () => {
    const items = await search("meeting minutes");
    expect(items.get("meeting-minutes")?.match).toEqual({
      strength: "close",
      by: ["words"],
      words: 1,
    });
  });

  it("judges a skill found through a passage by the passage: its own instructions, or a file of it the words found", async () => {
    // The description says neither word; a section of the instructions holds both.
    const body = await search("meeting minutes");
    expect(body.get("payroll-run")?.match).toEqual({ strength: "close", by: ["words"], words: 1 });
    // And here a file of the skill does, which the result lists under it.
    const file = await search("cut-off dates");
    const found = file.get("payroll-run");
    expect(found?.kind === "skill" ? found.files.map((listed) => listed.path) : []).toEqual([
      "skills/payroll-run/references/calendar.md",
    ]);
    expect(found?.match).toEqual({ strength: "close", by: ["words"], words: 1 });
  });

  it("is loose for a skill that holds next to nothing of the query anywhere", async () => {
    // One word of four, in the description; no passage of the skill or of its file holds more.
    const items = await search("runs kubernetes cluster manifests");
    const match = items.get("payroll-run")?.match;
    expect(match).toMatchObject({ strength: "loose", by: ["words"] });
    expect(match?.words).toBeLessThanOrEqual(0.25);
    // A passage that holds one word of five does not speak for a description that holds none:
    // some section of every long skill holds a word of any query.
    const passage = await search("minutes kubernetes cluster manifests deployment");
    expect(passage.get("payroll-run")?.match).toEqual({
      strength: "loose",
      by: ["words"],
      words: 0,
    });
  });

  it("judges a document by the section that holds the most of the query, and never against it", async () => {
    const minutes = await search("meeting minutes");
    expect(minutes.get("docs/leave.md")?.match).toEqual({
      strength: "close",
      by: ["words"],
      words: 1,
    });
    // One word of three in any one section: the search does not know, and says only that.
    const asked = await search("annual payroll meeting");
    const leave = asked.get("docs/leave.md")?.match;
    expect(leave?.strength).toBeUndefined();
    expect(leave?.words).toBeGreaterThan(0);
    expect(leave?.words).toBeLessThan(2 / 3);
  });

  it("vouches for a skill whose translation holds the query, and holds a query in another language than the folder's against nothing", async () => {
    const translated = await search("회의록 작성 meeting");
    expect(translated.get("meeting-minutes")?.match).toMatchObject({
      strength: "close",
      by: ["words"],
    });
    // The words find what holds a fragment of such a query, and what fits it may not be among
    // that: the search does not know, and says so of the skill translated into Korean too.
    const items = await search("급여 정산 meeting");
    expect(items.get("meeting-minutes")?.match?.strength).toBeUndefined();
    expect(items.get("payroll-run")?.match?.strength).toBeUndefined();
  });

  it("does not hold a query of identifiers against a description: a code stands in a body", async () => {
    const items = await search("RFC-2026");
    expect([...items.values()].every((item) => item.match?.strength !== "loose")).toBe(true);
    const named = await search("payroll-run");
    expect(named.get("payroll-run")?.match?.strength).toBe("close");
  });

  it("says nothing of a match in a listing", async () => {
    const items = await search(undefined);
    expect(items.size).toBe(3);
    expect([...items.values()].every((item) => item.match === undefined)).toBe(true);
  });
});

describe("how a result matches where the meaning is searched", () => {
  const SCALES: MatchScales = { near: 0.6, far: 0.45, relevant: 0.5, irrelevant: 0.01 };

  it("passes the similarity on and judges nothing by it until somebody says the model's scale", async () => {
    const items = await search("status report", {});
    expect(items.get("meeting-minutes")?.match).toEqual({ words: 0, similarity: 1 });
    expect(items.get("docs/leave.md")?.match).toEqual({ words: 0, similarity: 0.6 });
  });

  it("is close for what is near the query, and loose for what is far from it", async () => {
    const items = await search("status report", { scales: SCALES });
    // No word of the query is anywhere: the meaning alone finds them.
    expect(items.get("meeting-minutes")?.match).toEqual({
      strength: "close",
      by: ["meaning"],
      words: 0,
      similarity: 1,
    });
    expect(items.get("docs/leave.md")?.match).toEqual({
      strength: "close",
      by: ["meaning"],
      words: 0,
      similarity: 0.6,
    });
    expect(items.get("payroll-run")?.match).toEqual({
      strength: "loose",
      by: ["words", "meaning"],
      words: 0,
      similarity: 0,
    });
  });

  it("holds a query against a skill only where it could have been written in a language the skill is described in", async () => {
    // A model nothing is near or far for: the meaning finds every result and judges none.
    const unjudging: MatchScales = { near: 2, far: -2 };
    // Korean, against a skill translated into Korean that does not say it, and one in English alone.
    const items = await search("급여 정산", { scales: unjudging });
    expect(items.get("meeting-minutes")?.match).toMatchObject({ strength: "loose", by: ["words"] });
    expect(items.get("payroll-run")?.match?.strength).toBeUndefined();
    // English, against both: each is described in it.
    const english = await search("status report", { scales: unjudging });
    expect(english.get("meeting-minutes")?.match?.strength).toBe("loose");
    expect(english.get("payroll-run")?.match?.strength).toBe("loose");
  });

  it("keeps a result close that one layer vouches for while another holds against it", async () => {
    const items = await search("monthly payroll", { scales: SCALES });
    expect(items.get("payroll-run")?.match).toMatchObject({
      strength: "close",
      by: ["words"],
      similarity: 0,
    });
  });

  it("judges by the reranker's score where it scored a result and its scale is said", async () => {
    const scored = await search("status report", { scales: SCALES, reranker });
    expect(scored.get("meeting-minutes")?.match).toEqual({
      strength: "close",
      by: ["meaning", "reranker"],
      words: 0,
      similarity: 1,
      relevance: 0.98,
    });
    expect(scored.get("payroll-run")?.match).toEqual({
      strength: "loose",
      by: ["words", "meaning", "reranker"],
      words: 0,
      similarity: 0,
      relevance: 0.002,
    });
    // The meaning vouches for the document, so the reranker's no does not make it loose.
    expect(scored.get("docs/leave.md")?.match).toMatchObject({
      strength: "close",
      by: ["meaning"],
    });
    // Without the scales the numbers are evidence alone, and the words are not held against a
    // result the meaning found, since nothing says whether it is near.
    const unsaid = await search("status report", { reranker });
    expect(unsaid.get("payroll-run")?.match).toEqual({
      words: 0,
      similarity: 0,
      relevance: 0.002,
    });
  });

  it("keeps the order the search put the results in", async () => {
    const plain = await search("meeting minutes", {});
    const judged = await search("meeting minutes", { scales: SCALES });
    expect([...judged.keys()]).toEqual([...plain.keys()]);
  });
});
