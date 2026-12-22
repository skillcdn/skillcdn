import { type Embedder, HEAD_SECTION, ROOT_PATH } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { createMemoryIndex, type MemorySectionVector } from "./memory-index.js";
import { blobsOf, entryOf, indexOf, mountOf, readerOver, ready } from "./testing/pack.js";

// An index in memory with the vectors of its sections (ADR-0064): it answers a search by meaning
// over them as a deployment's database does, counts how far their embedding has come as the
// worker counts it, and the reader says how the mount is searched from that.

const index = indexOf([
  entryOf({ path: "docs/a.md", blobSha: "a", title: "Fees" }),
  entryOf({ path: "docs/b.md", blobSha: "b", title: "Guide" }),
  entryOf({
    path: "docs/private/SKILLCDN.md",
    blobSha: "m",
    kind: "manifest",
    searchable: false,
    frontMatter: { metadata: {}, warnings: [], search: { meaning: false } },
  }),
  entryOf({ path: "docs/private/c.md", blobSha: "c", title: "Notes" }),
  entryOf({ path: "docs/data.json", blobSha: "j", kind: "json" }),
]);

const blobs = blobsOf({
  a: "# Fees\n\nA late fee is a fixed amount.\n",
  b: "# Guide\n\nHow to write ad copy.\n",
  m: "---\nname: Private notes\nsearch:\n  meaning: false\n---\n",
  c: "# Notes\n\nThe secret recipe.\n",
});

const vectorOf = (heading: string, numbers: number[]): MemorySectionVector => ({
  heading: [heading],
  offset: 0,
  length: 10,
  section: 0,
  vector: Float32Array.from(numbers),
});

/** The vectors of some bodies, by hash, which the test fills in as the embedding goes. */
function vectorsOf(known: Record<string, MemorySectionVector[]>) {
  return { sectionsOf: (blobSha: string) => known[blobSha] };
}

const embedder: Pick<Embedder, "embed"> = {
  async embed(texts) {
    return { vectors: texts.map(() => Float32Array.from([1, 0, 0, 0])), tokens: 0 };
  },
};

describe("an index in memory with vectors", () => {
  it("answers a search by meaning over the vectors it has, nearest first and in path order on a tie", async () => {
    const known = {
      a: [vectorOf("Fees", [1, 0, 0, 0]), vectorOf("Late fee", [0.8, 0.6, 0, 0])],
      b: [vectorOf("Guide", [0, 1, 0, 0])],
      // Another model's vectors are not compared.
      c: [vectorOf("Notes", [1, 0])],
    };
    const memory = createMemoryIndex({ index, blobs, vectors: vectorsOf(known) });
    const found = await memory.store.searchByMeaning?.(
      ROOT_PATH,
      Float32Array.from([1, 0, 0, 0]),
      10,
    );
    expect(found?.map((match) => [match.path, match.heading[0], match.similarity])).toEqual([
      ["docs/a.md", "Fees", 1],
      ["docs/a.md", "Late fee", expect.closeTo(0.8, 5)],
      ["docs/b.md", "Guide", 0],
    ]);
    expect(
      await memory.store.searchByMeaning?.(ROOT_PATH, Float32Array.from([1, 0, 0, 0]), 1),
    ).toHaveLength(1);
    // Without vectors there is no search by meaning at all.
    expect(createMemoryIndex({ index, blobs }).store.searchByMeaning).toBeUndefined();
  });

  it("compares a skill's head for the skill, and for no document that holds the same bytes (ADR-0094)", async () => {
    const head: MemorySectionVector = {
      heading: [],
      offset: 0,
      length: 0,
      section: HEAD_SECTION,
      vector: Float32Array.from([1, 0, 0, 0]),
    };
    const withSkill = indexOf([
      entryOf({
        path: "skills/fees/SKILL.md",
        blobSha: "s",
        kind: "skill",
        skillDir: "skills/fees",
        name: "fees",
        description: "Charges a late fee.",
      }),
      entryOf({ path: "notes/fees.md", blobSha: "s", title: "Fees" }),
    ]);
    const memory = createMemoryIndex({
      index: withSkill,
      blobs,
      vectors: vectorsOf({ s: [head, vectorOf("Steps", [0, 1, 0, 0])] }),
    });
    const found = await memory.store.searchByMeaning?.(
      ROOT_PATH,
      Float32Array.from([1, 0, 0, 0]),
      10,
    );
    expect(found?.map((match) => [match.path, match.section, match.similarity])).toEqual([
      ["skills/fees/SKILL.md", HEAD_SECTION, 1],
      ["notes/fees.md", 0, 0],
      ["skills/fees/SKILL.md", 0, 0],
    ]);
  });

  it("counts the embedding as the worker counts it: findable documents a manifest does not keep out", async () => {
    const known: Record<string, MemorySectionVector[]> = {};
    const memory = createMemoryIndex({ index, blobs, vectors: vectorsOf(known) });
    expect(await memory.store.embeddingProgress?.()).toEqual({
      status: "in_progress",
      embedded: 0,
      total: 2,
    });
    known.a = [vectorOf("Fees", [1, 0, 0, 0])];
    expect(await memory.store.embeddingProgress?.()).toEqual({
      status: "in_progress",
      embedded: 1,
      total: 2,
    });
    // The notes under the manifest that keeps them to the words count for nothing.
    known.c = [vectorOf("Notes", [1, 0, 0, 0])];
    known.b = [vectorOf("Guide", [0, 1, 0, 0])];
    expect(await memory.store.embeddingProgress?.()).toEqual({ status: "complete" });
  });

  it("tells the reader how the mount is searched, which the catalog and the overview carry", async () => {
    const known: Record<string, MemorySectionVector[]> = {};
    const memory = createMemoryIndex({ index, blobs, vectors: vectorsOf(known) });
    const reader = readerOver(memory, { embedder });
    const mount = mountOf("/local/acme/docs", { visibility: "private" });
    const before = ready(await reader.catalog(mount));
    expect(before.catalog.search).toEqual({
      meaning: false,
      embedding: { status: "in_progress", embedded: 0, total: 2 },
    });
    known.a = [vectorOf("Fees", [1, 0, 0, 0])];
    const during = ready(await reader.overview(mount, 10));
    expect(during.overview.search).toEqual({
      meaning: true,
      embedding: { status: "in_progress", embedded: 1, total: 2 },
    });
    // A reader without an embedder has nothing to say of meaning, vectors or not.
    const plain = ready(await readerOver(memory).catalog(mount));
    expect(plain.catalog.search).toBeUndefined();
  });
});
