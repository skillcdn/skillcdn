import {
  type Embedder,
  type FindItem,
  HEAD_SECTION,
  type IndexEntry,
  type IndexLimits,
  NO_LICENSE,
  parseAddress,
  type SnapshotIndex,
  searchFieldsOf,
  searchVectorOf,
  serializeSearchVector,
} from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { createMemoryIndex, type MemorySectionVector } from "./memory-index.js";
import type { MountContext } from "./mount.js";
import { Reader } from "./reader.js";

// A query in another language than the pack's finds a skill by its translations (ADR-0146): the
// words of the index are the pack's language, so such a query finds by them what happens to
// hold a fragment of it. The skills whose translation holds more than a quarter of the query
// are a list of their own in the order of the results.

interface Fixture {
  readonly path: string;
  readonly kind: "skill" | "markdown";
  readonly name?: string;
  readonly title?: string;
  readonly description?: string;
  readonly translations?: Readonly<Record<string, { title?: string; description?: string }>>;
  readonly body: string;
  /** The vector of its one section, for the search by meaning. */
  readonly vector?: readonly [number, number];
}

const FIXTURES: readonly Fixture[] = [
  {
    // Says the query in its Korean translation, and nowhere in what is indexed.
    path: "skills/zeta-stocktake/SKILL.md",
    kind: "skill",
    name: "zeta-stocktake",
    description: "Writes up the count of a warehouse.",
    translations: {
      ko: { title: "재고 실사 보고서 만들기", description: "창고의 재고 실사 보고서를 만든다." },
      // A language the query is not written in: never read for it.
      de: { title: "Inventur", description: "Schreibt den Bericht einer Inventur." },
    },
    body: "# Count\n\nList every shelf and what stood on it.",
    vector: [1, 0],
  },
  {
    // Holds a fragment of the query in its body, as a sentence a user says.
    path: "skills/alpha-studio/SKILL.md",
    kind: "skill",
    name: "alpha-studio",
    description: "Sets up a studio repository.",
    body: "# Studio\n\nA user says: 스튜디오 만들기.",
    vector: [0.8, 0.6],
  },
  {
    // Its translation names a service in Latin letters, which its original does not, and
    // holds one pair of characters of the query the tests ask.
    path: "skills/carousel-post/SKILL.md",
    kind: "skill",
    name: "carousel-post",
    description: "Makes a carousel post from a brief.",
    translations: {
      ko: { title: "캐러셀 게시물 제작", description: "Postlane에 올릴 게시물을 보고 고른다." },
    },
    body: "# Carousel\n\nRender each slide.",
    vector: [0, 1],
  },
  {
    // Outside the folder a scoped search reads.
    path: "archive/skills/old-stocktake/SKILL.md",
    kind: "skill",
    name: "old-stocktake",
    description: "The count as it was written up before.",
    translations: {
      ko: { title: "재고 실사 보고서", description: "예전 재고 실사 보고서." },
    },
    body: "# Before\n\nKept for reference.",
  },
  {
    path: "docs/guide.md",
    kind: "markdown",
    title: "Guide",
    body: "# Guide\n\nHow the pack is used.",
    vector: [0.6, 0.8],
  },
];

const entryOf = (fixture: Fixture): IndexEntry => ({
  path: fixture.path,
  kind: fixture.kind,
  size: fixture.body.length,
  blobSha: fixture.path,
  skillDir: fixture.kind === "skill" ? fixture.path.slice(0, -"/SKILL.md".length) : undefined,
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
  // In byte order of path, as an index keeps its entries.
  entries: FIXTURES.map(entryOf).sort((a, b) => (a.path < b.path ? -1 : 1)),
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

/** Every query is embedded as the same vector: nearest the first skill, then the second. */
const embedder: Pick<Embedder, "embed"> = {
  embed: async (texts) => ({ vectors: texts.map(() => Float32Array.from([1, 0])), tokens: 0 }),
};

/**
 * One reader for the words alone and one for words and meaning, each over one index: what a
 * reader read of the translations is kept between the searches.
 */
const readerOf = (meaning: boolean): Reader<MountContext> => {
  const memory = createMemoryIndex({ index, blobs, ...(meaning ? { vectors } : {}) });
  return new Reader<MountContext>({
    limits: LIMITS,
    index: async () => ({ status: "ready", index: memory }),
    ...(meaning ? { meaning: { embedder } } : {}),
  });
};
const READERS = { words: readerOf(false), meaning: readerOf(true) };

/** The names of the skills and the paths of the documents a search answers, in its order. */
async function search(
  query: string,
  options: { readonly meaning?: boolean; readonly path?: string } = {},
): Promise<string[]> {
  const reader = options.meaning === true ? READERS.meaning : READERS.words;
  const found = await reader.find(mountOf(), { query, path: options.path }, 0);
  if (found.status !== "ready") throw new Error("not ready");
  return found.result.items.map((item: FindItem) =>
    item.kind === "skill" ? item.name : item.path,
  );
}

describe("a query in another language than the pack's, searched by words alone", () => {
  it("finds the skill whose translation holds it, which no word of the index does", async () => {
    const found = await search("재고 실사 보고서 만들기");
    // The body that holds a fragment was all the words found.
    expect(found).toContain("alpha-studio");
    expect(found).toContain("zeta-stocktake");
    expect(found).toContain("old-stocktake");
    // Most of the query first: the title that says all of it, then the one that says most.
    expect(found.indexOf("zeta-stocktake")).toBeLessThan(found.indexOf("old-stocktake"));
  });

  it("finds nothing by a translation that holds a quarter of the query or less", async () => {
    // One pair of characters of the six, in the translation of the carousel skill.
    expect(await search("재고 실사 보고서 만들기")).not.toContain("carousel-post");
    // And nothing at all where no translation says anything of the query.
    expect(await search("급여 정산")).toEqual([]);
  });

  it("keeps to the folder that is searched", async () => {
    const found = await search("재고 실사 보고서", { path: "skills" });
    expect(found).toContain("zeta-stocktake");
    expect(found).not.toContain("old-stocktake");
    // And the same query of the whole pack, by the same reader, finds both again.
    expect(await search("재고 실사 보고서")).toEqual(["old-stocktake", "zeta-stocktake"]);
  });

  it("leaves a query in the pack's language to the words of the index", async () => {
    // The service is named in Latin letters in a translation alone: that finds nothing.
    expect(await search("postlane")).toEqual([]);
    expect(await search("carousel post")).toEqual(["carousel-post"]);
  });
});

describe("a query in another language than the pack's, searched by words and meaning", () => {
  it("puts the skill its translation and the meaning find before the one that holds a fragment", async () => {
    const found = await search("재고 실사 보고서 만들기", { meaning: true });
    // The fragment is first among the words and second by meaning; the skill that answers is
    // nearest by meaning and first by its translation.
    expect(found.slice(0, 2)).toEqual(["zeta-stocktake", "alpha-studio"]);
  });

  it("orders a query in the pack's language as the words and the meaning do", async () => {
    // Nothing of the query is in the index: the meaning alone orders the results, a skill a
    // little before the document that is as near (ADR-0095).
    expect(await search("quarterly forecast", { meaning: true })).toEqual([
      "zeta-stocktake",
      "alpha-studio",
      "carousel-post",
      "docs/guide.md",
    ]);
  });
});
