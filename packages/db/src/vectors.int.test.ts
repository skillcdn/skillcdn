import { HEAD_SECTION, type IndexEntry, sectionsOf } from "@skillcdn/core";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { drizzleOf } from "./client.js";
import {
  blobsWithoutVectors,
  countSkillBodiesWithoutHead,
  createIndexStore,
  type Database,
  entriesStillToEmbed,
  fillPartVectors,
  HEAD_PART,
  migrateDatabase,
  PART_SECTIONS,
  purgeRepositoryIndex,
  recordSnapshotEmbedding,
  type SectionVector,
  type SnapshotScope,
  saveCachedRef,
  searchSectionVectors,
  skillBodiesWithoutHead,
  supportsSectionVectors,
  vectorsOfTexts,
  writeSectionVectors,
} from "./index.js";
import { partVectors, sectionHalves, unfinishedBodies } from "./schema.js";
import {
  entry,
  fillAllParts,
  headVector,
  indexCommit,
  KEY,
  savedRepository,
  sectionVector,
  T0,
} from "./testing/fixtures.js";
import {
  createTestDatabase,
  DEV_DATABASE_URL,
  dropSectionHalves,
  type TestDatabase,
} from "./testing.js";

// The vectors of sections (ADR-0064) on a database that has the extension, which the compose
// database and the one of CI do. Four dimensions stand in for a model's thousand: the table
// takes the dimensions from the key, not from the column.

let testDatabase: TestDatabase;
let database: Database;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  database = testDatabase.database;
});

afterAll(async () => {
  await testDatabase?.drop();
});

/** What another model says is another key: nothing made under {@link KEY} is its own. */
const OTHER_KEY = { ...KEY, model: "other-model" };
/** The commit every snapshot here is of, each in a repository of its own. */
const COMMIT = "a".repeat(40);

const BILLING = [
  "# Billing",
  "",
  "How a workspace is charged.",
  "",
  "## Plans",
  "",
  "One plan at a time.",
  "",
  "## Invoices",
  "",
  "Sent on the first of the month.",
  "",
].join("\n");
const TOUR = ["A note before the heading.", "", "# Tour", "", "Around the office.", ""].join("\n");

/** The vectors of a body's sections, one unit vector each, in the order the sections come. */
function vectorsOf(blobSha: string, text: string, vectors: readonly number[][]): SectionVector[] {
  const sections = sectionsOf(text);
  expect(sections).toHaveLength(vectors.length);
  return sections.map((section, index) => ({
    ...section,
    blobSha,
    section: index,
    vector: Float32Array.from(vectors[index] ?? []),
  }));
}

const BILLING_VECTORS = vectorsOf("blob-billing", BILLING, [
  [1, 0, 0, 0],
  [0, 1, 0, 0],
  [0, 0, 1, 0],
]);
const TOUR_VECTORS = vectorsOf("blob-tour", TOUR, [
  [0, 0, 0, 1],
  [0.6, 0.8, 0, 0],
]);

/** A ready snapshot of a repository of its own, with these entries; their bodies are not needed here. */
const readySnapshot = async (entries: IndexEntry[]) =>
  indexCommit(database, await savedRepository(database), COMMIT, entries);

/** Notes a slice of the embedding of a snapshot: its last one when `completed`. */
const embedded = (scope: SnapshotScope, completed: boolean) =>
  recordSnapshotEmbedding(
    database,
    scope,
    KEY,
    { bodies: 1, sections: 2, tokens: 0, bytes: 10, completed },
    T0,
  );

/** The part vectors of a body under the key, by part: how many sections each stands for, and its vector. */
async function partsOf(
  blobSha: string,
): Promise<{ part: number; sections: number; vector: number[] }[]> {
  const rows = await drizzleOf(database)
    .select({
      part: partVectors.part,
      sections: partVectors.sections,
      vector: partVectors.vector,
      model: partVectors.model,
    })
    .from(partVectors)
    .where(eq(partVectors.blobSha, blobSha))
    .orderBy(partVectors.part);
  return rows
    .filter((row) => row.model === KEY.model)
    .map((row) => ({
      part: row.part,
      sections: row.sections,
      vector: Array.from(
        row.vector as unknown as Iterable<number>,
        (value) => Math.round(value * 1000) / 1000,
      ),
    }));
}

/** The sections of a body kept at half precision under the key (ADR-0103), by section, with their vectors. */
async function halvesOf(blobSha: string): Promise<{ section: number; vector: number[] }[]> {
  const rows = await drizzleOf(database)
    .select({ section: sectionHalves.section, vector: sectionHalves.vector })
    .from(sectionHalves)
    .where(and(eq(sectionHalves.blobSha, blobSha), eq(sectionHalves.model, KEY.model)))
    .orderBy(sectionHalves.section);
  return rows.map((row) => ({
    section: row.section,
    vector: Array.from(row.vector as unknown as Iterable<number>),
  }));
}

const search = (scope: SnapshotScope, mountPath: string, query: number[], limit = 10) =>
  searchSectionVectors(database, scope, mountPath, KEY, Float32Array.from(query), limit);

describe("section vectors", () => {
  it("are kept by a database whose migration found the extension", async () => {
    expect(await supportsSectionVectors(database)).toBe(true);
  });

  it("are written once per body and key, and say which bodies are left", async () => {
    expect(await writeSectionVectors(database, KEY, BILLING_VECTORS)).toBe(3);
    expect(await writeSectionVectors(database, KEY, BILLING_VECTORS)).toBe(0);
    expect(await writeSectionVectors(database, KEY, [])).toBe(0);
    expect(await blobsWithoutVectors(database, KEY, ["blob-billing", "blob-tour"])).toEqual(
      new Set(["blob-tour"]),
    );
    // Another model, other rules: nothing of this is theirs.
    expect(await blobsWithoutVectors(database, OTHER_KEY, ["blob-billing"])).toEqual(
      new Set(["blob-billing"]),
    );
    expect(
      await blobsWithoutVectors(database, { ...KEY, sectioningVersion: 99 }, ["blob-billing"]),
    ).toEqual(new Set(["blob-billing"]));
    expect(await writeSectionVectors(database, KEY, TOUR_VECTORS)).toBe(2);
  });

  it("refuse a vector of other dimensions than the key's, and a query that is not a vector", async () => {
    const [first] = BILLING_VECTORS;
    if (first === undefined) throw new Error("no section");
    await expect(
      writeSectionVectors(database, { ...KEY, model: "wrong-size" }, [
        { ...first, vector: Float32Array.from([1, 0, 0]) },
      ]),
    ).rejects.toMatchObject({ cause: { constraint: "section_vectors_dimensions_check" } });
    const scope = await readySnapshot([
      entry({ path: "docs/billing.md", blobSha: "blob-billing" }),
    ]);
    await expect(search(scope, "", [1, 0, 0])).rejects.toThrow(RangeError);
    await expect(search(scope, "", [1, Number.NaN, 0, 0])).rejects.toThrow(RangeError);
  });

  it("find the nearest sections of a mount's searchable entries, exactly, best first", async () => {
    const scope = await readySnapshot([
      entry({ path: "docs/billing.md", blobSha: "blob-billing" }),
      entry({ path: "tour.md", blobSha: "blob-tour" }),
      // The same bytes, listed but not searchable: found by no search.
      entry({ path: "docs/listed-only.md", blobSha: "blob-billing", searchable: false }),
    ]);
    const found = await search(scope, "", [1, 0, 0, 0]);
    expect(
      found.map((match) => [match.path, match.section, Number(match.similarity.toFixed(3))]),
    ).toEqual([
      ["docs/billing.md", 0, 1],
      ["tour.md", 1, 0.6],
      // Nothing in common with the query: the ties fall in path order, then section order.
      ["docs/billing.md", 1, 0],
      ["docs/billing.md", 2, 0],
      ["tour.md", 0, 0],
    ]);
    // What names a section is what the rules cut: the heading path and what reads it.
    const [best] = found;
    expect(best).toMatchObject({
      blobSha: "blob-billing",
      heading: ["Billing"],
      offset: 0,
      length: BILLING.indexOf("## Plans"),
    });
    expect(found[1]).toMatchObject({ heading: ["Tour"], offset: TOUR.indexOf("# Tour") });

    // A mount sees its own entries only; a limit cuts the list; another key has no vectors.
    expect((await search(scope, "docs", [0, 1, 0, 0])).map((match) => match.path)).toEqual([
      "docs/billing.md",
      "docs/billing.md",
      "docs/billing.md",
    ]);
    expect((await search(scope, "", [0, 0, 0, 1], 1)).map((match) => match.section)).toEqual([0]);
    expect(
      await searchSectionVectors(
        database,
        scope,
        "",
        OTHER_KEY,
        Float32Array.from([1, 0, 0, 0]),
        10,
      ),
    ).toEqual([]);
  });

  it("serve a second repository that holds the same bytes, through its own entries", async () => {
    const scope = await readySnapshot([entry({ path: "copy.md", blobSha: "blob-billing" })]);
    const found = await search(scope, "", [0, 0, 1, 0]);
    expect(found.map((match) => [match.path, match.section])).toEqual([
      ["copy.md", 2],
      ["copy.md", 0],
      ["copy.md", 1],
    ]);
  });

  it("say how far the embedding of a snapshot has come, as the index store answers it", async () => {
    const scope = await readySnapshot([
      entry({
        path: "SKILLCDN.md",
        blobSha: "blob-progress-root",
        kind: "manifest",
        searchable: false,
      }),
      entry({ path: "docs/a.md", blobSha: "blob-progress-a" }),
      entry({ path: "docs/b.md", blobSha: "blob-progress-b" }),
      entry({
        path: "docs/private/SKILLCDN.md",
        blobSha: "blob-progress-private",
        kind: "manifest",
        searchable: false,
        frontMatter: { metadata: {}, warnings: [], search: { meaning: false } },
      }),
      entry({ path: "docs/private/notes.md", blobSha: "blob-progress-notes" }),
      entry({ path: "docs/data.json", blobSha: "blob-progress-json", kind: "json" }),
    ]);
    expect(createIndexStore(database, scope).embeddingProgress).toBeUndefined();
    const store = createIndexStore(database, scope, { vectors: KEY });
    // Nothing has embedded the snapshot: nothing to say.
    expect(await store.embeddingProgress?.()).toBeUndefined();
    // A slice wrote one of the two bodies to embed: the manifest keeps the notes out, and the
    // JSON file has no sections.
    await writeSectionVectors(
      database,
      KEY,
      vectorsOf("blob-progress-a", TOUR, [
        [1, 0, 0, 0],
        [0, 1, 0, 0],
      ]),
    );
    await embedded(scope, false);
    expect(await store.embeddingProgress?.()).toEqual({
      status: "in_progress",
      embedded: 1,
      total: 2,
    });
    await embedded(scope, true);
    expect(await store.embeddingProgress?.()).toEqual({ status: "complete" });
  });

  it("go with the bodies a purge finds unreferenced, and stay with the ones another repository holds", async () => {
    const own = vectorsOf("blob-own", TOUR, [
      [0, 0, 0, 1],
      [0, 0, 1, 0],
    ]);
    expect(await writeSectionVectors(database, KEY, own)).toBe(2);
    const scope = await readySnapshot([
      entry({ path: "own.md", blobSha: "blob-own" }),
      entry({ path: "shared.md", blobSha: "blob-billing" }),
    ]);
    expect(await purgeRepositoryIndex(database, scope.repoId)).toMatchObject({ snapshots: 1 });
    expect(await blobsWithoutVectors(database, KEY, ["blob-own", "blob-billing"])).toEqual(
      new Set(["blob-own"]),
    );
  });

  it("are found again by the hash of the text they were made from, under the model that made them (ADR-0093)", async () => {
    const hashed: SectionVector[] = [
      sectionVector("blob-hashed", 0, [0, 0, 1, 0], { textHash: "hash-of-one" }),
      sectionVector("blob-hashed", 1, [0, 0, 0, 1], { textHash: "hash-of-two" }),
    ];
    expect(await writeSectionVectors(database, KEY, hashed)).toBe(2);
    const found = await vectorsOfTexts(database, KEY, [
      "hash-of-one",
      "hash-of-two",
      "hash-of-nothing",
      "hash-of-one",
    ]);
    expect([...found.keys()].sort()).toEqual(["hash-of-one", "hash-of-two"]);
    expect(Array.from(found.get("hash-of-two") ?? [])).toEqual([0, 0, 0, 1]);
    // The vector is the model's reading of the text: the rules that cut it out do not change it,
    // and another model reads it otherwise.
    const cutOtherwise = { ...KEY, sectioningVersion: KEY.sectioningVersion + 1 };
    expect((await vectorsOfTexts(database, cutOtherwise, ["hash-of-one"])).size).toBe(1);
    expect((await vectorsOfTexts(database, OTHER_KEY, ["hash-of-one"])).size).toBe(0);
    // The vectors written without a hash, as every one before this was, are found by none.
    expect((await vectorsOfTexts(database, KEY, [])).size).toBe(0);
    expect(await blobsWithoutVectors(database, KEY, ["blob-hashed", "blob-billing"])).toEqual(
      new Set(),
    );
  });

  it("count a body written as unfinished as left to embed, until it is written to the end (ADR-0107)", async () => {
    const [first, second, third] = vectorsOf("blob-edited", BILLING, [
      [1, 0, 0, 0],
      [0, 1, 0, 0],
      [0, 0, 1, 0],
    ]);
    if (first === undefined || second === undefined || third === undefined) throw new Error("3");
    // Two of three sections given at once, the third to come.
    expect(
      await writeSectionVectors(database, KEY, [first, second], { unfinished: ["blob-edited"] }),
    ).toBe(2);
    expect(await blobsWithoutVectors(database, KEY, ["blob-edited", "blob-billing"])).toEqual(
      new Set(["blob-edited"]),
    );
    // Searched meanwhile by what it has: its part is the mean of the two.
    expect(await partsOf("blob-edited")).toEqual([
      { part: 0, sections: 2, vector: [0.5, 0.5, 0, 0] },
    ]);
    // Under another key it is nothing at all, as it was.
    expect(await blobsWithoutVectors(database, OTHER_KEY, ["blob-edited"])).toEqual(
      new Set(["blob-edited"]),
    );
    // The worker writes the body whole, and it is done, with its part made of all three.
    expect(
      await writeSectionVectors(database, KEY, [first, second, third], {
        finished: ["blob-edited"],
      }),
    ).toBe(1);
    expect(await blobsWithoutVectors(database, KEY, ["blob-edited"])).toEqual(new Set());
    expect(await partsOf("blob-edited")).toEqual([
      { part: 0, sections: 3, vector: [0.333, 0.333, 0.333, 0] },
    ]);
    // A body written as unfinished that no entry names goes with its vectors.
    expect(
      await writeSectionVectors(database, KEY, [{ ...first, blobSha: "blob-orphan" }], {
        unfinished: ["blob-orphan"],
      }),
    ).toBe(1);
    const scope = await readySnapshot([entry({ path: "orphan.md", blobSha: "blob-orphan" })]);
    await purgeRepositoryIndex(database, scope.repoId);
    expect(
      await drizzleOf(database)
        .select({ blobSha: unfinishedBodies.blobSha })
        .from(unfinishedBodies)
        .where(eq(unfinishedBodies.blobSha, "blob-orphan")),
    ).toEqual([]);
  });

  it("name the entries the embedding of their snapshot has still to reach (ADR-0126)", async () => {
    const files = (tag: string): IndexEntry[] => [
      entry({ path: "docs/a.md", blobSha: `blob-wait-${tag}-a` }),
      entry({ path: "docs/b.md", blobSha: `blob-wait-${tag}-b` }),
      entry({ path: "docs/c.md", blobSha: `blob-wait-${tag}-c` }),
      entry({
        path: "docs/private/SKILLCDN.md",
        blobSha: `blob-wait-${tag}-manifest`,
        kind: "manifest",
        searchable: false,
        frontMatter: { metadata: {}, warnings: [], search: { meaning: false } },
      }),
      entry({ path: "docs/private/notes.md", blobSha: `blob-wait-${tag}-notes` }),
      entry({ path: "docs/data.json", blobSha: `blob-wait-${tag}-json`, kind: "json" }),
    ];
    const candidatesOf = (snapshotId: string, entries: readonly IndexEntry[]) =>
      entries.map((item) => ({
        snapshotId,
        path: item.path,
        kind: item.kind,
        searchable: item.searchable,
        blobSha: item.blobSha,
      }));
    const going = await readySnapshot(files("going"));
    const never = await readySnapshot(files("never"));
    const asked = [
      ...candidatesOf(going.snapshotId, files("going")),
      ...candidatesOf(never.snapshotId, files("never")),
    ];
    const pathsOf = async () =>
      (await entriesStillToEmbed(database, KEY, asked)).map(
        (item) => `${item.snapshotId === going.snapshotId ? "going" : "never"} ${item.path}`,
      );
    // Nothing embeds either snapshot: their entries are found by their words for good.
    expect(await pathsOf()).toEqual([]);
    // The embedding of one is under way: a body with its vectors is reached, one with some of
    // them is not, the notes a manifest keeps to the words and the JSON file wait for nothing.
    await embedded(going, false);
    await writeSectionVectors(
      database,
      KEY,
      vectorsOf("blob-wait-going-a", TOUR, [
        [1, 0, 0, 0],
        [0, 1, 0, 0],
      ]),
    );
    await writeSectionVectors(
      database,
      KEY,
      vectorsOf("blob-wait-going-b", TOUR, [
        [1, 0, 0, 0],
        [0, 1, 0, 0],
      ]),
      { unfinished: ["blob-wait-going-b"] },
    );
    expect(await pathsOf()).toEqual(["going docs/b.md", "going docs/c.md"]);
    // The index store names the same bodies for a search inside the mount.
    const store = createIndexStore(database, going, { vectors: KEY });
    expect(
      await store.unembedded?.(["blob-wait-going-a", "blob-wait-going-b", "blob-wait-going-c"]),
    ).toEqual(new Set(["blob-wait-going-b", "blob-wait-going-c"]));
    expect(createIndexStore(database, going).unembedded).toBeUndefined();
    // Under another key nothing is under way.
    expect(await entriesStillToEmbed(database, OTHER_KEY, asked)).toEqual([]);
    // Complete, with a body it could not read left without vectors: nothing waits.
    await embedded(going, true);
    expect(await pathsOf()).toEqual([]);
  });

  it("have the vectors of the body's parts made with them, the mean of every few sections (ADR-0092)", async () => {
    // Billing was written above: three sections, so one part, the mean of the three.
    expect(await partsOf("blob-billing")).toEqual([
      { part: 0, sections: 3, vector: [0.333, 0.333, 0.333, 0] },
    ]);
    // A body of more sections than a part holds has a part for each run of them.
    const long = Array.from({ length: PART_SECTIONS + 2 }, (_, section) =>
      sectionVector("blob-long", section, section < PART_SECTIONS ? [1, 0, 0, 0] : [0, 0, 0, 1]),
    );
    expect(await writeSectionVectors(database, KEY, long)).toBe(PART_SECTIONS + 2);
    expect(await partsOf("blob-long")).toEqual([
      { part: 0, sections: PART_SECTIONS, vector: [1, 0, 0, 0] },
      { part: 1, sections: 2, vector: [0, 0, 0, 1] },
    ]);
    // Each section is kept at half precision beside them (ADR-0103).
    expect(await halvesOf("blob-long")).toEqual(
      long.map((item) => ({ section: item.section, vector: Array.from(item.vector) })),
    );
    // Nothing is left to fill where every body was written with its parts.
    expect(await fillPartVectors(database, KEY, 100)).toBe(0);
  });

  it("fills the part vectors of bodies whose sections were written before there were any", async () => {
    // As a deployment's vectors are on the day it is given the table: sections, and no parts.
    await drizzleOf(database).delete(partVectors);
    expect(await partsOf("blob-billing")).toEqual([]);
    // In steps of as many bodies as it is asked for, until none is left.
    expect(await fillPartVectors(database, KEY, 1)).toBe(1);
    expect(await fillAllParts(database, 2)).toBeGreaterThanOrEqual(2);
    expect(await partsOf("blob-billing")).toEqual([
      { part: 0, sections: 3, vector: [0.333, 0.333, 0.333, 0] },
    ]);
    expect((await partsOf("blob-long")).map((part) => part.sections)).toEqual([PART_SECTIONS, 2]);
    // Another key's sections are not this key's to fill.
    expect(await fillPartVectors(database, OTHER_KEY, 100)).toBe(0);
  });

  it("fills the sections at half precision of bodies whose parts were made before there were any (ADR-0103)", async () => {
    // As a deployment's vectors are on the day it is given that table: sections and parts.
    expect(await dropSectionHalves(database)).toBeGreaterThan(0);
    const parts = await partsOf("blob-long");
    expect(await halvesOf("blob-long")).toEqual([]);
    expect(await fillAllParts(database, 2)).toBeGreaterThanOrEqual(3);
    expect((await halvesOf("blob-long")).map((half) => half.section)).toEqual(
      Array.from({ length: PART_SECTIONS + 2 }, (_, section) => section),
    );
    expect(await partsOf("blob-long")).toEqual(parts);
    // A body one of whose sections was left without is filled as well.
    await drizzleOf(database)
      .delete(sectionHalves)
      .where(and(eq(sectionHalves.blobSha, "blob-long"), eq(sectionHalves.section, 1)));
    expect(await fillPartVectors(database, KEY, 100)).toBe(1);
    expect(await halvesOf("blob-long")).toHaveLength(PART_SECTIONS + 2);
  });

  it("drops the part vectors with the sections of a body nothing names any more", async () => {
    const gone = vectorsOf("blob-gone", TOUR, [
      [0, 0, 0, 1],
      [0, 0, 1, 0],
    ]);
    expect(await writeSectionVectors(database, KEY, gone)).toBe(2);
    expect(await partsOf("blob-gone")).toHaveLength(1);
    const scope = await readySnapshot([entry({ path: "gone.md", blobSha: "blob-gone" })]);
    expect(await halvesOf("blob-gone")).toHaveLength(2);
    expect(await purgeRepositoryIndex(database, scope.repoId)).toMatchObject({ snapshots: 1 });
    expect(await partsOf("blob-gone")).toEqual([]);
    expect(await halvesOf("blob-gone")).toEqual([]);
    // A body another repository still holds keeps them all.
    expect(await partsOf("blob-billing")).toHaveLength(1);
    expect(await halvesOf("blob-billing")).toHaveLength(3);
  });

  it("keep a skill's head before its sections, a part of its own, compared for the skill alone (ADR-0094)", async () => {
    const skill = [
      headVector("blob-skill", [1, 0, 0, 0]),
      ...vectorsOf("blob-skill", TOUR, [
        [0, 0, 0, 1],
        [0, 0, 1, 0],
      ]),
    ];
    expect(await writeSectionVectors(database, KEY, skill)).toBe(3);
    // The head is a part alone, and the mean of the sections is of the sections.
    expect(await partsOf("blob-skill")).toEqual([
      { part: HEAD_PART, sections: 1, vector: [1, 0, 0, 0] },
      { part: 0, sections: 2, vector: [0, 0, 0.5, 0.5] },
    ]);
    const scope = await readySnapshot([
      entry({
        path: "skills/tour/SKILL.md",
        blobSha: "blob-skill",
        kind: "skill",
        skillDir: "skills/tour",
        name: "tour",
        description: "Shows people around.",
      }),
      // The same bytes as a document of another folder: the head is the skill's alone.
      entry({ path: "notes/tour.md", blobSha: "blob-skill" }),
    ]);
    const found = await search(scope, "", [1, 0, 0, 0]);
    expect(
      found.map((match) => [match.path, match.section, Number(match.similarity.toFixed(3))]),
    ).toEqual([
      ["skills/tour/SKILL.md", HEAD_SECTION, 1],
      ["notes/tour.md", 0, 0],
      ["notes/tour.md", 1, 0],
      ["skills/tour/SKILL.md", 0, 0],
      ["skills/tour/SKILL.md", 1, 0],
    ]);
    // A head names no passage.
    expect(found[0]).toMatchObject({ heading: [], offset: 0, length: 0 });
  });

  it("name the skills embedded before a skill had a head, until each has its own (ADR-0094)", async () => {
    // Sections and no head, as a deployment's skills are on the day a skill is given one.
    const old = vectorsOf("blob-old-skill", TOUR, [
      [0, 1, 0, 0],
      [0, 0, 1, 0],
    ]);
    expect(await writeSectionVectors(database, KEY, old)).toBe(2);
    await readySnapshot([
      entry({
        path: "skills/old/SKILL.md",
        blobSha: "blob-old-skill",
        kind: "skill",
        skillDir: "skills/old",
        name: "old",
        description: "Was here before.",
      }),
      // A skill none of whose sections has a vector is the slice's to embed, head and all.
      entry({
        path: "skills/new/SKILL.md",
        blobSha: "blob-unembedded",
        kind: "skill",
        skillDir: "skills/new",
        name: "new",
        description: "Not embedded yet.",
      }),
      // A document has no head to lack, and a skill nobody can find is given none.
      entry({ path: "docs/billing.md", blobSha: "blob-billing" }),
      entry({
        path: "skills/hidden/SKILL.md",
        blobSha: "blob-tour",
        kind: "skill",
        skillDir: "skills/hidden",
        name: "hidden",
        description: "Listed, not searched.",
        searchable: false,
      }),
    ]);
    expect(await skillBodiesWithoutHead(database, KEY, 10)).toEqual([
      { blobSha: "blob-old-skill", name: "old", description: "Was here before." },
    ]);
    expect(await countSkillBodiesWithoutHead(database, KEY)).toBe(1);
    expect(await skillBodiesWithoutHead(database, OTHER_KEY, 10)).toEqual([]);
    expect(await countSkillBodiesWithoutHead(database, OTHER_KEY)).toBe(0);
    // A skill of the commit a ref is served from is what a search reads now: it comes before
    // the skill of a commit kept from before, whatever their hashes.
    const read = vectorsOf("blob-z-read-now", TOUR, [
      [0, 1, 0, 0],
      [0, 0, 1, 0],
    ]);
    expect(await writeSectionVectors(database, KEY, read)).toBe(2);
    const served = await readySnapshot([
      entry({
        path: "skills/read/SKILL.md",
        blobSha: "blob-z-read-now",
        kind: "skill",
        skillDir: "skills/read",
        name: "read",
        description: "Read by a search now.",
      }),
    ]);
    await saveCachedRef(database, served, "", COMMIT, T0);
    expect(await skillBodiesWithoutHead(database, KEY, 10)).toEqual([
      { blobSha: "blob-z-read-now", name: "read", description: "Read by a search now." },
      { blobSha: "blob-old-skill", name: "old", description: "Was here before." },
    ]);
    expect(await skillBodiesWithoutHead(database, KEY, 1)).toEqual([
      { blobSha: "blob-z-read-now", name: "read", description: "Read by a search now." },
    ]);
    expect(await countSkillBodiesWithoutHead(database, KEY)).toBe(2);
    expect(
      await writeSectionVectors(database, KEY, [headVector("blob-z-read-now", [1, 0, 0, 0])]),
    ).toBe(1);
    // The head written, its part is made beside the part of the sections, and it is named no more.
    expect(
      await writeSectionVectors(database, KEY, [headVector("blob-old-skill", [0, 0, 0, 1])]),
    ).toBe(1);
    expect(await partsOf("blob-old-skill")).toEqual([
      { part: HEAD_PART, sections: 1, vector: [0, 0, 0, 1] },
      { part: 0, sections: 2, vector: [0, 0.5, 0.5, 0] },
    ]);
    expect(await skillBodiesWithoutHead(database, KEY, 10)).toEqual([]);
    expect(await countSkillBodiesWithoutHead(database, KEY)).toBe(0);
  });

  it("get their table on the next migrate where it is missing and the extension is there", async () => {
    // As on a database that was migrated before the extension was installed on its server.
    await drizzleOf(database).execute(sql`drop table section_halves`);
    await drizzleOf(database).execute(sql`drop table part_vectors`);
    await drizzleOf(database).execute(sql`drop table section_vectors`);
    expect(await supportsSectionVectors(database)).toBe(false);
    const { notices } = await migrateDatabase(testDatabase.connectionString);
    expect(notices).toEqual([]);
    expect(await supportsSectionVectors(database)).toBe(true);
    expect(await writeSectionVectors(database, KEY, BILLING_VECTORS)).toBe(3);
    // The tables of the parts and of the sections at half precision came back with it.
    expect(await partsOf("blob-billing")).toHaveLength(1);
    expect(await halvesOf("blob-billing")).toHaveLength(3);
  });

  it("gets the tables of the part vectors and the half sections on the next migrate where the extension was updated since", async () => {
    // As on a database whose extension had no half-precision type when it was migrated: the
    // table of the sections, and none of the parts or of the sections at half precision.
    await drizzleOf(database).execute(sql`drop table section_halves`);
    await drizzleOf(database).execute(sql`drop table part_vectors`);
    expect(await fillPartVectors(database, KEY, 100)).toBe(0);
    await migrateDatabase(testDatabase.connectionString);
    expect(await fillPartVectors(database, KEY, 100)).toBe(1);
    expect(await partsOf("blob-billing")).toHaveLength(1);
    expect(await halvesOf("blob-billing")).toHaveLength(3);
  });

  it("gets the table of the half sections on the next migrate where the parts had theirs already", async () => {
    // As on a database migrated by a release that knew the parts and not the half sections,
    // where a migration was skipped since.
    await drizzleOf(database).execute(sql`drop table section_halves`);
    expect(await fillPartVectors(database, KEY, 100)).toBe(0);
    await migrateDatabase(testDatabase.connectionString);
    expect(await fillPartVectors(database, KEY, 100)).toBe(1);
    expect(await halvesOf("blob-billing")).toHaveLength(3);
  });
});
