import {
  type DocumentSection,
  type FindItem,
  type Reranker,
  searchFieldsOf,
  searchVectorOf,
  sectionsOf,
  serializeSearchVector,
} from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { createMemoryIndex, type MemorySectionVector } from "./memory-index.js";
import {
  blobsOf,
  embedder,
  entryOf,
  findIn,
  indexOf,
  mountOf,
  readerOver,
} from "./testing/pack.js";

// A search result never names a section that holds nothing but its heading (ADR-0194): reading
// it as the result says returns the heading alone. The words find the sections under it by its
// heading, which is in their path, and where the meaning found it, the first section under it
// that holds text is named in its place. The index is the one the command keeps of a directory.

const PATH = "docs/changelog.md";
// A changelog as a release tool writes one, a version whose first heading holds nothing either,
// and a heading at the end with nothing under it.
const CHANGELOG = [
  "# Widget changelog",
  "",
  "## 1.2.0",
  "",
  "### Minor Changes",
  "",
  "- The gauge reads in bar as well as in psi.",
  "",
  "### Patch Changes",
  "",
  "- The dial no longer sticks at zero.",
  "",
  "## 1.1.0",
  "",
  "### Patch Changes",
  "",
  "#### Housing",
  "",
  "- The casing is sealed against dust.",
  "",
  "## Roadmap",
  "",
].join("\n");

const SECTIONS = sectionsOf(CHANGELOG);

/** The section under a heading path, with its place among the sections. */
function sectionAt(...heading: string[]): DocumentSection & { readonly section: number } {
  const at = SECTIONS.findIndex(
    (candidate) =>
      candidate.heading.length === heading.length &&
      candidate.heading.every((part, index) => part === heading[index]),
  );
  const section = SECTIONS[at];
  if (section === undefined) throw new Error(`no section ${heading.join(" > ")}`);
  return { ...section, section: at };
}

const TITLE = "Widget changelog";
const MINOR = sectionAt(TITLE, "1.2.0", "Minor Changes");
const PATCH = sectionAt(TITLE, "1.2.0", "Patch Changes");
const HOUSING = sectionAt(TITLE, "1.1.0", "Patch Changes", "Housing");

const entry = entryOf({
  path: PATH,
  blobSha: "changelog",
  size: CHANGELOG.length,
  title: TITLE,
  search: serializeSearchVector(
    searchVectorOf(searchFieldsOf({ path: PATH, title: TITLE }, CHANGELOG)),
  ),
});
const index = indexOf([entry]);
const blobs = blobsOf({ [entry.blobSha]: CHANGELOG });
const mount = mountOf("/gh/acme/widget");

/**
 * The vectors of the body: the sections `nearest` names are as near the query as can be, in the
 * order given, and the others, where `others` says so, are far from it.
 */
function vectorsOf(
  nearest: readonly (DocumentSection & { readonly section: number })[],
  others = true,
): { sectionsOf(blobSha: string): readonly MemorySectionVector[] | undefined } {
  const made: MemorySectionVector[] = SECTIONS.flatMap((section, at): MemorySectionVector[] => {
    const place = nearest.findIndex((wanted) => wanted.section === at);
    if (place < 0 && !others) {
      return [];
    }
    return [
      {
        ...section,
        section: at,
        vector: Float32Array.from(place < 0 ? [0, 1] : [1, place * 0.01]),
      },
    ];
  });
  return { sectionsOf: (blobSha) => (blobSha === entry.blobSha ? made : undefined) };
}

async function find(
  query: string,
  vectors?: ReturnType<typeof vectorsOf>,
): Promise<Extract<FindItem, { kind: "document" }>> {
  const reader = readerOver(
    createMemoryIndex({ index, blobs, vectors }),
    vectors === undefined ? undefined : { embedder },
  );
  const item = (await findIn(reader, mount, { query })).items[0];
  if (item?.kind !== "document") throw new Error(`no document for ${query}`);
  return item;
}

const headingsOf = (item: Extract<FindItem, { kind: "document" }>): (readonly string[])[] =>
  (item.sections ?? []).map((section) => section.heading);

describe("a section that holds nothing but its heading, in a search of a directory (ADR-0194)", () => {
  it("is not named for the words of its heading: the sections under it are", async () => {
    const item = await find("1.2.0");
    expect(item.path).toBe(PATH);
    expect(headingsOf(item).sort()).toEqual([MINOR.heading, PATCH.heading]);
    // Each is read to more than a heading.
    for (const section of item.sections ?? []) {
      expect(section.length).toBeGreaterThan(40);
      expect(section.excerpt).toMatch(/^- The (gauge|dial) /);
    }
    // A version whose first heading holds nothing either is found through both.
    expect((await find("1.1.0")).sections).toEqual([
      {
        heading: HOUSING.heading,
        offset: HOUSING.offset,
        length: HOUSING.length,
        excerpt: "- The casing is sealed against dust.",
      },
    ]);
  });

  it("is stood in for by the first section under it that holds text, where the meaning found it", async () => {
    // No word of the query is in the document: the meaning alone names its sections.
    const version = await find("zeppelin moorings", vectorsOf([sectionAt(TITLE, "1.2.0")]));
    expect(version.sections?.[0]).toEqual({
      heading: MINOR.heading,
      offset: MINOR.offset,
      length: MINOR.length,
      excerpt: "- The gauge reads in bar as well as in psi.",
    });
    // The title and the version stand in by the same section, which is named once.
    expect(headingsOf(version)).toEqual([MINOR.heading, PATCH.heading]);
    // Through a first heading that holds nothing either.
    const nested = await find("zeppelin moorings", vectorsOf([sectionAt(TITLE, "1.1.0")]));
    expect(headingsOf(nested)[0]).toEqual(HOUSING.heading);
    const deeper = await find(
      "zeppelin moorings",
      vectorsOf([sectionAt(TITLE, "1.1.0", "Patch Changes"), PATCH]),
    );
    expect(headingsOf(deeper)).toEqual([HOUSING.heading, PATCH.heading]);
  });

  it("is left out where nothing stands under it", async () => {
    // The heading at the end of the file is all the meaning found of the document.
    const alone = await find("zeppelin moorings", vectorsOf([sectionAt(TITLE, "Roadmap")], false));
    expect(alone.path).toBe(PATH);
    expect(alone.sections).toEqual([]);
    // Beside others, the next nearest are named.
    const beside = await find("zeppelin moorings", vectorsOf([sectionAt(TITLE, "Roadmap"), PATCH]));
    expect(headingsOf(beside)).toEqual([PATCH.heading, MINOR.heading]);
    // And the words of its heading name nothing of the document.
    expect((await find("roadmap")).sections).toEqual([]);
  });

  it("gives the reranker the section that is named, not the heading alone", async () => {
    const scored: string[][] = [];
    const reranker: Reranker = {
      model: "listening",
      maxCandidates: 8,
      rerank: async (_, candidates) => {
        scored.push([...candidates]);
        return candidates.map(() => 1);
      },
    };
    // One document is not reranked, so the candidate is read from a second beside it.
    const reader = readerOver(
      createMemoryIndex({
        index: indexOf([entry, { ...entry, path: "docs/copy.md" }]),
        blobs,
        vectors: vectorsOf([sectionAt(TITLE, "1.2.0")]),
      }),
      { embedder, reranker },
    );
    await findIn(reader, mount, { query: "zeppelin moorings" });
    expect(scored).toHaveLength(1);
    for (const candidate of scored[0] ?? []) {
      expect(candidate).toBe(
        "Widget changelog > 1.2.0 > Minor Changes: - The gauge reads in bar as well as in psi.",
      );
    }
  });

  it("leaves a query that matches what the sections say as it was", async () => {
    expect((await find("dial sticks")).sections).toEqual([
      {
        heading: PATCH.heading,
        offset: PATCH.offset,
        length: PATCH.length,
        excerpt: "- The dial no longer sticks at zero.",
      },
    ]);
    // A section that holds text is named as the index keeps it, the nearest first.
    const near = await find("zeppelin moorings", vectorsOf([PATCH, MINOR]));
    expect(headingsOf(near)).toEqual([PATCH.heading, MINOR.heading]);
  });
});
