import {
  type IndexEntry,
  parseRepoPath,
  queryLexemes,
  queryWeights,
  ROOT_PATH,
  searchVectorOf,
  serializeSearchVector,
} from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { createMemoryIndex } from "./memory-index.js";
import type { ReaderMeaning } from "./reader.js";
import {
  blobsOf,
  embedder,
  entryOf,
  findIn,
  indexOf,
  mountOf,
  readerOver,
} from "./testing/pack.js";

// Each word of a query weighs by its rarity among the entries searched (ADR-0069): the memory
// index counts how many of its entries hold each word, and ranks with the weights the reader
// makes of the counts, so that a code one document holds outranks a word every document repeats.

// The common word in two short documents, the rare one in a longer document.
const BODIES: Readonly<Record<string, string>> = {
  a: "VDS",
  b: "4205 standard list",
  c: "VDS other",
};

/** A document whose body is all that is searched of it. */
const entry = (path: string, blobSha: string): IndexEntry =>
  entryOf({
    path,
    blobSha,
    search: serializeSearchVector(searchVectorOf([{ weight: "D", text: BODIES[blobSha] ?? "" }])),
  });

const ENTRIES = [entry("docs/a.md", "a"), entry("docs/b.md", "b"), entry("other/c.md", "c")];
const index = indexOf(ENTRIES);
const blobs = blobsOf(BODIES);
const mount = mountOf("/gh/acme/docs");

/** The paths a search answers, in its order. */
const pathsIn = async (reader: ReturnType<typeof readerOver>, query: string) =>
  (await findIn(reader, mount, { query })).items.map((item) => item.path);

describe("the words of a query weighed by their rarity", () => {
  const memory = createMemoryIndex({ index, blobs });
  const lexemes = queryLexemes("VDS 4205");

  it("counts the entries under the path, and how many hold each word", async () => {
    expect(await memory.store.frequencies?.(ROOT_PATH, lexemes)).toEqual({
      total: 3,
      counts: [2, 1],
    });
    const docs = parseRepoPath("docs");
    if (!docs.ok) throw new Error("no path");
    expect(await memory.store.frequencies?.(docs.value, lexemes)).toEqual({
      total: 2,
      counts: [1, 1],
    });
    expect(await memory.store.frequencies?.(ROOT_PATH, [])).toEqual({ total: 3, counts: [] });
  });

  it("ranks the document that holds the rare word above the one that holds the common word, with weights", async () => {
    // Every word the same: the shorter document wins.
    const plain = await memory.store.search(ROOT_PATH, lexemes);
    expect(plain.map((item) => item.path)).toEqual(["docs/a.md", "other/c.md", "docs/b.md"]);
    const counted = await memory.store.frequencies?.(ROOT_PATH, lexemes);
    if (counted === undefined) throw new Error("the memory index counts");
    const weighed = await memory.store.search(
      ROOT_PATH,
      lexemes,
      queryWeights(counted.total, counted.counts),
    );
    expect(weighed.map((item) => item.path)).toEqual(["docs/b.md", "docs/a.md", "other/c.md"]);
  });

  it("is what the reader searches by", async () => {
    expect(await pathsIn(readerOver(memory), "VDS 4205")).toEqual([
      "docs/b.md",
      "docs/a.md",
      "other/c.md",
    ]);
  });
});

describe("a skill among the documents the words find", () => {
  // One word each, in a field that weighs less from one document to the next, and the skill
  // last: it holds both words in a longer body.
  const fields: readonly (readonly ["A" | "B" | "C" | "D", string])[] = [
    ["A", "tariff"],
    ["B", "tariff levy"],
    ["C", "tariff levy"],
    ["D", "tariff levy"],
  ];
  const documents = fields.map(
    ([weight, text], at): IndexEntry => ({
      ...entry(`docs/${at + 1}.md`, `doc-${at + 1}`),
      search: serializeSearchVector(searchVectorOf([{ weight, text }])),
    }),
  );
  const skill: IndexEntry = {
    ...entry("skills/duties/SKILL.md", "skill"),
    kind: "skill",
    skillDir: "skills/duties",
    name: "duties",
    description: "Works out what is owed.",
    search: serializeSearchVector(
      searchVectorOf([{ weight: "D", text: "tariff levy and six more words of a body" }]),
    ),
  };
  const memory = createMemoryIndex({ index: indexOf([...documents, skill]), blobs });
  const reader = readerOver(memory);

  it("is ranked by the words as a document is", async () => {
    const byWords = await memory.store.search(ROOT_PATH, queryLexemes("tariff"));
    expect(byWords.map((item) => item.path)).toEqual([
      "docs/1.md",
      "docs/2.md",
      "docs/3.md",
      "docs/4.md",
      "skills/duties/SKILL.md",
    ]);
  });

  it("passes the documents up to three places ahead of it where the results are put in order, and no more", async () => {
    // Three documents ahead by the words: the skill stands first.
    expect(await pathsIn(reader, "levy")).toEqual([
      "skills/duties/SKILL.md",
      "docs/2.md",
      "docs/3.md",
      "docs/4.md",
    ]);
    // Four ahead: it passes three of them.
    expect(await pathsIn(reader, "tariff")).toEqual([
      "docs/1.md",
      "skills/duties/SKILL.md",
      "docs/2.md",
      "docs/3.md",
      "docs/4.md",
    ]);
  });
});

/** The one section of a body, with its vector. */
const sectionOf = (vector: readonly number[]) => ({
  heading: [],
  offset: 0,
  length: 3,
  section: 0,
  vector: Float32Array.from(vector),
});

describe("a search while the embedding of the index goes on", () => {
  /** A reader over the entries, each body with the vector the test gives it, or none yet. */
  const embeddedSoFar = (
    vectors: Readonly<Record<string, readonly number[]>>,
    entries: readonly IndexEntry[] = ENTRIES,
  ) =>
    readerOver(
      createMemoryIndex({
        index: indexOf(entries),
        blobs,
        vectors: {
          sectionsOf: (blobSha) => {
            const vector = vectors[blobSha];
            return vector === undefined ? undefined : [sectionOf(vector)];
          },
        },
      }),
      { embedder },
    );

  it("says how many of the documents have their vectors so far, and nothing once all have", async () => {
    const partly = embeddedSoFar({ a: [1, 0] });
    expect((await findIn(partly, mount, { query: "standard list" })).ranking).toEqual({
      meaning: true,
      reranked: false,
      embedding: { embedded: 1, total: 3 },
    });
    const whole = embeddedSoFar({ a: [1, 0], b: [1, 0], c: [1, 0] });
    expect((await findIn(whole, mount, { query: "standard list" })).ranking).toEqual({
      meaning: true,
      reranked: false,
    });
  });

  it("keeps an entry it has not reached at the place the words gave it (ADR-0126)", async () => {
    // The words put the document that holds the rare word first, and it has no vector yet: left
    // out of the meaning's list, it would stand behind the two documents both lists hold.
    const words = await createMemoryIndex({ index, blobs }).store.search(
      ROOT_PATH,
      queryLexemes("VDS list"),
      queryWeights(3, [2, 1]),
    );
    expect(words.map((item) => item.path)).toEqual(["docs/b.md", "docs/a.md", "other/c.md"]);
    expect(await pathsIn(embeddedSoFar({ a: [1, 0], c: [1, 0] }), "VDS list")).toEqual([
      "docs/b.md",
      "docs/a.md",
      "other/c.md",
    ]);
    // A document only the meaning found does not pass it either.
    expect(await pathsIn(embeddedSoFar({ a: [1, 0] }), "standard list")).toEqual([
      "docs/b.md",
      "docs/a.md",
    ]);
    // Embedded, it is where the two lists put it: the meaning has it far from the query.
    expect(await pathsIn(embeddedSoFar({ a: [1, 0], b: [0, 1], c: [1, 0] }), "VDS list")).toEqual([
      "docs/a.md",
      "docs/b.md",
      "other/c.md",
    ]);
  });

  it("leaves an entry the embedding does not cover where one list alone puts it (ADR-0126)", async () => {
    // The document under a manifest that keeps it to the words is never embedded: it is not
    // waiting for a vector, and stands behind what both lists hold, as it does once the
    // embedding is done.
    const kept: readonly IndexEntry[] = [
      entry("docs/a.md", "a"),
      entry("other/c.md", "c"),
      {
        ...entry("kept/SKILLCDN.md", "m"),
        kind: "manifest",
        searchable: false,
        search: undefined,
        frontMatter: { metadata: {}, warnings: [], search: { meaning: false } },
      },
      entry("kept/b.md", "b"),
      // One more document to embed, so that the embedding is still going on.
      entry("docs/d.md", "d"),
    ];
    const reader = embeddedSoFar({ a: [1, 0], c: [1, 0] }, kept);
    const found = await findIn(reader, mount, { query: "VDS list" });
    expect(found.ranking).toEqual({
      meaning: true,
      reranked: false,
      embedding: { embedded: 2, total: 3 },
    });
    expect(found.items.map((item) => item.path)).toEqual(["docs/a.md", "other/c.md", "kept/b.md"]);
  });

  it("ranks a query of identifiers alone by its words, with no word of the embedding (ADR-0079)", async () => {
    const found = await findIn(embeddedSoFar({ a: [1, 0] }), mount, { query: "4205" });
    expect(found.ranking).toEqual({ meaning: false, reranked: false, identifiers: true });
    expect(found.items.map((item) => item.path)).toEqual(["docs/b.md"]);
  });
});

describe("a search of an index that keeps no vectors", () => {
  it("is ranked by its words and asks no model, though the reader has them at hand (ADR-0144)", async () => {
    let embedded = 0;
    let reranked = 0;
    const meaning: ReaderMeaning = {
      embedder: {
        embed: async (...asked) => {
          embedded += 1;
          return embedder.embed(...asked);
        },
      },
      reranker: {
        model: "counting",
        maxCandidates: 10,
        rerank: async (_, candidates) => {
          reranked += 1;
          return candidates.map(() => 1);
        },
      },
    };
    const words = readerOver(createMemoryIndex({ index, blobs }), meaning);
    const found = await findIn(words, mount, { query: "standard list" });
    expect(found.items.map((item) => item.path)).toEqual(["docs/b.md"]);
    expect(found.ranking).toBeUndefined();
    expect([embedded, reranked]).toEqual([0, 0]);

    // The same reader over an index with vectors asks both.
    const both = readerOver(
      createMemoryIndex({ index, blobs, vectors: { sectionsOf: () => [sectionOf([1, 0])] } }),
      meaning,
    );
    expect((await findIn(both, mount, { query: "standard list" })).ranking).toEqual({
      meaning: true,
      reranked: true,
    });
    expect([embedded, reranked]).toEqual([1, 1]);
  });
});
