import {
  type Embedder,
  type FindItem,
  type FindMatch,
  HEAD_SECTION,
  type IndexEntry,
  type IndexLimits,
  type MatchScales,
  NO_LICENSE,
  parseAddress,
  type ReadableIndex,
  type SnapshotIndex,
  searchFieldsOf,
  searchVectorOf,
  serializeSearchVector,
} from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { createMemoryIndex, type MemorySectionVector } from "./memory-index.js";
import type { MountContext } from "./mount.js";
import { Reader } from "./reader.js";

// A skill of a page that is not among the sections the index answered is asked for under its
// own folder (ADR-0147). The index answers the sections of the whole mount nearest the query,
// and a skill the words or a translation found beside them stood on the page with nothing said
// of how near it is: neither a match nor not one, which kept the page from saying that no
// skill matches.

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
    // The one section the index answers: nearest every query.
    path: "skills/zeta-stocktake/SKILL.md",
    kind: "skill",
    name: "zeta-stocktake",
    description: "Writes up the count of a warehouse.",
    translations: {
      ko: { title: "재고 실사 보고서 만들기", description: "창고의 재고 실사 보고서를 만든다." },
    },
    body: "# Count\n\nList every shelf and what stood on it.",
    vector: [1, 0],
  },
  {
    // Its translation holds three fifths of the Korean query the tests ask, and it is far from
    // every query: nearest in a file of it, which counts for the skill.
    path: "skills/carousel-post/SKILL.md",
    kind: "skill",
    name: "carousel-post",
    description: "Makes a carousel post from a brief.",
    translations: {
      ko: { title: "캐러셀 게시물 제작", description: "게시물을 보고 고른다." },
    },
    body: "# Carousel\n\nRender each slide.",
    vector: [0, 1],
  },
  {
    path: "skills/carousel-post/references/sizes.md",
    kind: "markdown",
    title: "Sizes",
    skillDir: "skills/carousel-post",
    body: "# Sizes\n\nThe width and height of a slide.",
    vector: [0.3, 0.954],
  },
  {
    // Its translation holds two fifths of the query, and it is neither near nor far.
    path: "skills/border-notes/SKILL.md",
    kind: "skill",
    name: "border-notes",
    description: "Keeps the notes of a border crossing.",
    translations: {
      ko: { title: "안내문 정리", description: "국경을 넘은 기록을 정리한다." },
    },
    body: "# Notes\n\nWrite down each crossing.",
    vector: [0.5, 0.866],
  },
];

/** A document the embedding has not reached: with it, the index is still being embedded. */
const UNEMBEDDED: Fixture = {
  path: "docs/guide.md",
  kind: "markdown",
  title: "Guide",
  body: "# Guide\n\nHow the pack is used.",
};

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

const SCALES: MatchScales = { near: 0.6, far: 0.45 };
/** A query in Korean, of a pack written in English: no word of the index is its own. */
const KOREAN = "게시물 제작 안내문";

interface Asked {
  /** How each result matches, by the name of a skill or the path of a document. */
  readonly matches: ReadonlyMap<string, FindMatch | undefined>;
  /** The paths the index was asked the nearest sections under, in the order it was asked. */
  readonly under: readonly string[];
}

/**
 * A search of the fixtures whose index answers one section for the mount, the nearest, so that
 * every other skill of a page stands beside what the index answered.
 */
async function search(
  query: string,
  options: {
    readonly scales?: MatchScales | undefined;
    readonly fixtures?: readonly Fixture[];
    readonly limit?: number;
    /** A store that answers the mount and fails under any folder of it. */
    readonly failing?: boolean;
  } = {},
): Promise<Asked> {
  const fixtures = options.fixtures ?? FIXTURES;
  const index: SnapshotIndex = {
    // In byte order of path, as an index keeps its entries.
    entries: fixtures.map(entryOf).sort((a, b) => (a.path < b.path ? -1 : 1)),
    truncated: false,
    indexedBytes: 0,
    diagnostics: [],
    license: NO_LICENSE,
    version: 1,
  };
  const memory = createMemoryIndex({
    index,
    blobs: {
      read: async (hash: string) => fixtures.find((fixture) => fixture.path === hash)?.body,
      readBytes: async (hash: string) => {
        const body = fixtures.find((fixture) => fixture.path === hash)?.body;
        return body === undefined ? undefined : new TextEncoder().encode(body);
      },
    },
    vectors: {
      // The one vector of each body: a skill's head, a document's first section.
      sectionsOf: (blobSha: string): readonly MemorySectionVector[] | undefined => {
        const fixture = fixtures.find((item) => item.path === blobSha);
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
    },
  });
  const under: string[] = [];
  const byMeaning = memory.store.searchByMeaning;
  const recording: ReadableIndex = {
    ...memory,
    store: {
      ...memory.store,
      searchByMeaning: async (mountPath, vector, limit) => {
        under.push(mountPath);
        if (options.failing === true && mountPath.length > 0) {
          throw new Error("the store did not answer");
        }
        return (await byMeaning?.call(memory.store, mountPath, vector, limit)) ?? [];
      },
    },
  };
  const reader = new Reader<MountContext>({
    limits: LIMITS,
    index: async () => ({ status: "ready", index: recording }),
    meaning: { embedder, sectionCandidates: 1, scales: options.scales },
  });
  const found = await reader.find(mountOf(), { query, limit: options.limit }, 0);
  if (found.status !== "ready") throw new Error("not ready");
  return {
    matches: new Map(
      found.result.items.map((item: FindItem) => [
        item.kind === "skill" ? item.name : item.path,
        item.match,
      ]),
    ),
    under,
  };
}

describe("a skill of a page that is not among the sections the index answered", () => {
  it("is judged by the nearest section under its own folder, a file of it counting for it", async () => {
    const { matches } = await search(KOREAN, { scales: SCALES });
    // Found by its translation alone, which holds neither most of the query nor next to
    // nothing of it: the words say nothing, and the meaning that it is far.
    expect(matches.get("carousel-post")).toEqual({
      strength: "loose",
      by: ["meaning"],
      words: 0.6,
      similarity: 0.3,
    });
    // Between the two bounds the search does not know, and says the similarity alone.
    expect(matches.get("border-notes")).toEqual({ words: 0.4, similarity: 0.5 });
    // The one the index answered is judged as it was.
    expect(matches.get("zeta-stocktake")).toEqual({
      strength: "close",
      by: ["meaning"],
      words: 0,
      similarity: 1,
    });
  });

  it("is asked for in the pack's own language as well, and stays close where its words vouch", async () => {
    const { matches, under } = await search("carousel brief", { scales: SCALES });
    expect(matches.get("carousel-post")).toEqual({
      strength: "close",
      by: ["words"],
      words: 1,
      similarity: 0.3,
    });
    expect(under).toEqual(["", "skills/carousel-post"]);
  });

  it("is asked for once, and only where it stands on the page that is answered", async () => {
    const page = await search(KOREAN, { scales: SCALES });
    expect([...page.matches.keys()]).toEqual(["carousel-post", "zeta-stocktake", "border-notes"]);
    // The mount, then the two skills its one section says nothing of.
    expect(page.under[0]).toBe("");
    expect([...page.under.slice(1)].sort()).toEqual([
      "skills/border-notes",
      "skills/carousel-post",
    ]);
    // A page of one result asks for that one alone.
    const first = await search(KOREAN, { scales: SCALES, limit: 1 });
    expect([...first.matches.keys()]).toEqual(["carousel-post"]);
    expect(first.under).toEqual(["", "skills/carousel-post"]);
  });

  it("is not asked for where nobody said the model's scale: the meaning judges nothing", async () => {
    const { matches, under } = await search(KOREAN);
    expect(matches.get("carousel-post")).toEqual({ words: 0.6 });
    expect(under).toEqual([""]);
    // One bound is enough to ask.
    const far = await search(KOREAN, { scales: { far: 0.45 } });
    expect(far.matches.get("carousel-post")).toEqual({
      strength: "loose",
      by: ["meaning"],
      words: 0.6,
      similarity: 0.3,
    });
  });

  it("is not asked for while the index is still being embedded", async () => {
    const { matches, under } = await search(KOREAN, {
      scales: SCALES,
      fixtures: [...FIXTURES, UNEMBEDDED],
    });
    // A skill may have only some of its vectors then, and what is far by those may not be.
    expect(matches.get("carousel-post")).toEqual({ words: 0.6 });
    expect(under).toEqual([""]);
  });

  it("is judged without the meaning where the store does not answer for its folder", async () => {
    const { matches } = await search(KOREAN, { scales: SCALES, failing: true });
    expect(matches.get("carousel-post")).toEqual({ words: 0.6 });
    expect(matches.get("zeta-stocktake")).toMatchObject({ strength: "close", by: ["meaning"] });
  });
});
