import type { IndexEntry } from "@skillcdn/core";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { drizzleOf } from "./client.js";
import {
  addEmbeddingUsage,
  blobsWithoutVectors,
  countSnapshotsToEmbed,
  type Database,
  deleteEmbeddingsOutsideKey,
  embeddedBytesOfRepository,
  ensureSnapshot,
  getEmbeddingUsage,
  getRepo,
  getSnapshotEmbedding,
  listSnapshotsToEmbed,
  markRepositoryNotPublic,
  type RepoScope,
  recordSnapshotEmbedding,
  type SnapshotScope,
  saveCachedRef,
  supportsSectionVectors,
  tierOfSnapshot,
  type VectorKey,
  writeSectionVectors,
} from "./index.js";
import {
  entry,
  indexCommit,
  KEY,
  NO_ID,
  savedRepository,
  sectionVector,
  T0,
  unique,
} from "./testing/fixtures.js";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "./testing.js";

// How far each snapshot has been embedded (ADR-0064): the worker's record of its slices, the
// list of what is served and still to embed under the configured key, ranked by what the
// repository is (ADR-0072), and what goes with a replaced model.

let testDatabase: TestDatabase;
let database: Database;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  database = testDatabase.database;
});

afterAll(async () => {
  await testDatabase?.drop();
});

const T1 = new Date("2026-01-01T01:00:00Z");
const T2 = new Date("2026-01-01T02:00:00Z");
const OLD_KEY: VectorKey = { ...KEY, model: "old-model" };

const DOCUMENT = entry({ path: "docs/a.md", blobSha: "blob-a", title: "A" });
const MANIFEST = entry({ path: "SKILLCDN.md", kind: "manifest", blobSha: "blob-m" });
const SKILL = entry({
  path: "skills/one/SKILL.md",
  kind: "skill",
  blobSha: "blob-s",
  skillDir: "skills/one",
  name: "one",
});

/** A declared pack, as most repositories here are: a manifest and a document. */
const ENTRIES: IndexEntry[] = [MANIFEST, DOCUMENT];

interface Made {
  readonly scope: SnapshotScope;
  readonly repo: RepoScope;
  readonly commit: string;
}

/** A ready snapshot of a repository of its own, the commit of its default branch when `served`. */
async function readySnapshot(options: {
  readonly served: boolean;
  readonly indexedAt?: Date;
  readonly ready?: boolean;
  readonly visibility?: "public" | "private";
  /** The repository's name at the host; `Docs` unless said. */
  readonly name?: string;
  /** A pack of the deployment's own directory, when `local`. */
  readonly host?: "gh" | "local";
  /** What the index holds; a declared pack unless said. */
  readonly entries?: IndexEntry[];
}): Promise<Made> {
  const { host = "gh", name = "Docs", visibility = "public" } = options;
  const repo = await savedRepository(
    database,
    { host, repo: name.toLowerCase() },
    { name, visibility },
  );
  const commit = unique().toString(16).padStart(40, "0");
  const scope =
    options.ready === false
      ? {
          accountId: repo.accountId,
          snapshotId: (await ensureSnapshot(database, repo, commit, 1, T0)).id,
        }
      : await indexCommit(database, repo, commit, options.entries ?? ENTRIES, {
          now: options.indexedAt ?? T0,
        });
  if (options.served) {
    await saveCachedRef(database, repo, "", commit, T0);
  }
  return { scope, repo, commit };
}

/** The snapshots still to embed under the key, in the order they are embedded. */
const idsToEmbed = async (options?: Parameters<typeof listSnapshotsToEmbed>[3]) =>
  (await listSnapshotsToEmbed(database, KEY, 100, options)).map((item) => item.snapshotId);

const progress = (
  bodies: number,
  sections: number,
  tokens: number,
  completed: boolean,
  bytes = sections * 100,
) => ({
  bodies,
  sections,
  tokens,
  bytes,
  completed,
});

describe("snapshot embeddings", () => {
  it("add up the slices of a snapshot and mark it complete once", async () => {
    const { scope } = await readySnapshot({ served: true });
    expect(await getSnapshotEmbedding(database, scope, KEY)).toBeUndefined();

    await recordSnapshotEmbedding(database, scope, KEY, progress(1, 2, 10, false), T0);
    expect(await getSnapshotEmbedding(database, scope, KEY)).toMatchObject({
      snapshotId: scope.snapshotId,
      model: KEY.model,
      bodies: 1,
      sections: 2,
      tokens: 10,
      completedAt: null,
      updatedAt: T0,
    });

    await recordSnapshotEmbedding(database, scope, KEY, progress(1, 3, 5, true), T1);
    expect(await getSnapshotEmbedding(database, scope, KEY)).toMatchObject({
      bodies: 2,
      sections: 5,
      tokens: 15,
      bytes: 500,
      completedAt: T1,
      updatedAt: T1,
    });

    // A later slice over a complete snapshot adds its counts and leaves the mark where it was.
    await recordSnapshotEmbedding(database, scope, KEY, progress(0, 0, 0, false), T2);
    expect(await getSnapshotEmbedding(database, scope, KEY)).toMatchObject({
      bodies: 2,
      completedAt: T1,
      updatedAt: T2,
    });
    // Another key is another record.
    expect(await getSnapshotEmbedding(database, scope, OLD_KEY)).toBeUndefined();
  });

  it("list the served snapshots that have no complete embedding under the key, newest index first", async () => {
    const unembedded = await readySnapshot({ served: true, indexedAt: T1 });
    const complete = await readySnapshot({ served: true });
    await recordSnapshotEmbedding(database, complete.scope, KEY, progress(1, 1, 1, true), T0);
    const halfway = await readySnapshot({ served: true, indexedAt: T2 });
    await recordSnapshotEmbedding(database, halfway.scope, KEY, progress(1, 1, 1, false), T0);
    const underOldKey = await readySnapshot({ served: true, indexedAt: T0 });
    await recordSnapshotEmbedding(
      database,
      underOldKey.scope,
      OLD_KEY,
      progress(1, 1, 1, true),
      T0,
    );
    const unserved = await readySnapshot({ served: false });
    const pending = await readySnapshot({ served: true, ready: false });

    const listed = await listSnapshotsToEmbed(database, KEY, 100);
    const ids = listed.map((item) => item.snapshotId);
    expect(ids).toContain(unembedded.scope.snapshotId);
    expect(ids).toContain(halfway.scope.snapshotId);
    expect(ids).toContain(underOldKey.scope.snapshotId);
    expect(ids).not.toContain(complete.scope.snapshotId);
    expect(ids).not.toContain(unserved.scope.snapshotId);
    expect(ids).not.toContain(pending.scope.snapshotId);
    // Newest index first, as the backfill is worth the most where the pack moves.
    expect(ids.indexOf(halfway.scope.snapshotId)).toBeLessThan(
      ids.indexOf(unembedded.scope.snapshotId),
    );
    expect(ids.indexOf(unembedded.scope.snapshotId)).toBeLessThan(
      ids.indexOf(underOldKey.scope.snapshotId),
    );
    expect(listed.find((item) => item.snapshotId === unembedded.scope.snapshotId)).toEqual({
      accountId: unembedded.repo.accountId,
      repoId: unembedded.repo.repoId,
      snapshotId: unembedded.scope.snapshotId,
      commitSha: unembedded.commit,
      tier: "declared",
      held: false,
    });
    expect(await listSnapshotsToEmbed(database, KEY, 1)).toHaveLength(1);
  });

  it("list what a bound held when it was last tried after everything else, the one tried longest ago first", async () => {
    const stopped = { ...progress(1, 1, 1, false), held: true };
    // The newest index of a declared pack, held, and one held before it; and an older index of a
    // lower rank, which nothing holds, nor another key's bound.
    const later = await readySnapshot({ served: true, indexedAt: T2 });
    await recordSnapshotEmbedding(database, later.scope, KEY, stopped, T1);
    const first = await readySnapshot({ served: true, indexedAt: T2 });
    await recordSnapshotEmbedding(database, first.scope, KEY, stopped, T0);
    const free = await readySnapshot({ served: true, indexedAt: T0, entries: [SKILL] });
    await recordSnapshotEmbedding(database, free.scope, OLD_KEY, stopped, T0);

    const all = await listSnapshotsToEmbed(database, KEY, 100);
    expect(all.find((item) => item.snapshotId === free.scope.snapshotId)?.held).toBe(false);
    expect(all.slice(-2).map((item) => [item.snapshotId, item.held])).toEqual([
      [first.scope.snapshotId, true],
      [later.scope.snapshotId, true],
    ]);
    expect(all.filter((item) => item.held)).toHaveLength(2);
    // With room for the rest alone, none of the two is listed; they are counted all the same.
    const ids = (await listSnapshotsToEmbed(database, KEY, all.length - 2)).map(
      (item) => item.snapshotId,
    );
    expect(ids).toContain(free.scope.snapshotId);
    expect(ids).not.toContain(first.scope.snapshotId);
    expect(await countSnapshotsToEmbed(database, KEY)).toBe(all.length);

    // Whoever only says how the embedding stands leaves the mark; the next slice moves it.
    const heldAt = async (made: Made) =>
      (await getSnapshotEmbedding(database, made.scope, KEY))?.heldAt;
    await recordSnapshotEmbedding(database, first.scope, KEY, progress(0, 0, 0, false), T2);
    expect(await heldAt(first)).toEqual(T0);
    await recordSnapshotEmbedding(database, first.scope, KEY, stopped, T2);
    expect(await heldAt(first)).toEqual(T2);
    expect((await idsToEmbed()).slice(-2)).toEqual([
      later.scope.snapshotId,
      first.scope.snapshotId,
    ]);
    // A slice that went past the bound takes it away, and so does the last one.
    await recordSnapshotEmbedding(
      database,
      later.scope,
      KEY,
      { ...progress(1, 1, 1, false), held: false },
      T2,
    );
    expect(await heldAt(later)).toBeNull();
    await recordSnapshotEmbedding(database, first.scope, KEY, progress(1, 1, 1, true), T2);
    expect(await heldAt(first)).toBeNull();
    expect(await idsToEmbed()).not.toContain(first.scope.snapshotId);
  });

  it("rank the repositories, the operator's and the deployment's own first, and leave what is no pack out", async () => {
    // Indexed newest to oldest in the order that rank alone reverses.
    const other = await readySnapshot({ served: true, indexedAt: T2, entries: [DOCUMENT] });
    const skills = await readySnapshot({
      served: true,
      indexedAt: T2,
      entries: [SKILL, DOCUMENT],
    });
    const closed = await readySnapshot({
      served: true,
      indexedAt: T1,
      visibility: "private",
      entries: [DOCUMENT],
    });
    const declared = await readySnapshot({ served: true, indexedAt: T2 });
    const listed = await readySnapshot({ served: true, indexedAt: T0, name: "Listed" });
    const local = await readySnapshot({
      served: true,
      indexedAt: T1,
      host: "local",
      entries: [DOCUMENT],
    });
    // The operator writes the address as the host spells it; the rank ignores case.
    const options = { listed: ["/gh/ACME/listed"] };

    const all = await listSnapshotsToEmbed(database, KEY, 100, options);
    const ids = all.map((item) => item.snapshotId);
    expect(ids).not.toContain(other.scope.snapshotId);
    const ranked = all.filter((item) =>
      [skills, closed, declared, listed, local].some(
        (made) => made.scope.snapshotId === item.snapshotId,
      ),
    );
    expect(ranked.map((item) => [item.snapshotId, item.tier])).toEqual([
      [local.scope.snapshotId, "listed"],
      [listed.scope.snapshotId, "listed"],
      [declared.scope.snapshotId, "declared"],
      [closed.scope.snapshotId, "declared"],
      [skills.scope.snapshotId, "skills"],
    ]);
    // Within a rank, the newest index first: the same tier, the later `indexedAt` ahead.
    expect(ids.indexOf(local.scope.snapshotId)).toBeLessThan(ids.indexOf(listed.scope.snapshotId));
    // Without the operator's list, the listed one is what its index makes it: a declared pack.
    expect(
      (await listSnapshotsToEmbed(database, KEY, 100)).find(
        (item) => item.snapshotId === listed.scope.snapshotId,
      )?.tier,
    ).toBe("declared");
    // The count agrees with the list, and leaves the private one out under the public visibility.
    expect(await countSnapshotsToEmbed(database, KEY, options)).toBe(all.length);
    expect(await countSnapshotsToEmbed(database, KEY, { ...options, visibility: "public" })).toBe(
      all.length - 1,
    );

    // The rank of one snapshot, as whatever queues its embedding asks it.
    const tierOf = (made: Made, keys: readonly string[] = options.listed) =>
      tierOfSnapshot(database, made.scope, keys);
    expect(await tierOf(other)).toBe("other");
    expect(await tierOf(skills)).toBe("skills");
    expect(await tierOf(closed)).toBe("declared");
    expect(await tierOf(declared)).toBe("declared");
    expect(await tierOf(listed)).toBe("listed");
    expect(await tierOf(listed, [])).toBe("declared");
    expect(await tierOf(local, [])).toBe("listed");
    // A pack the host stopped showing to everyone is none, whatever its index holds and whoever
    // lists it, until someone who can see it says what it is.
    const gone = await readySnapshot({ served: true, entries: [SKILL, DOCUMENT], name: "Gone" });
    await markRepositoryNotPublic(database, gone.repo, T2);
    expect(await tierOf(gone, ["/gh/ACME/gone"])).toBe("other");
    expect(await idsToEmbed()).not.toContain(gone.scope.snapshotId);
    expect(
      await tierOfSnapshot(database, { ...other.scope, snapshotId: NO_ID }, []),
    ).toBeUndefined();
    // Another account's scope sees nothing of it.
    expect(
      await tierOfSnapshot(database, { ...other.scope, accountId: closed.scope.accountId }, []),
    ).toBeUndefined();
  });

  it("leave the snapshots of private repositories out when asked for public ones", async () => {
    const open = await readySnapshot({ served: true });
    const closed = await readySnapshot({ served: true, visibility: "private" });
    const ids = await idsToEmbed({ visibility: "public" });
    expect(ids).toContain(open.scope.snapshotId);
    expect(ids).not.toContain(closed.scope.snapshotId);
    expect(await idsToEmbed()).toContain(closed.scope.snapshotId);
    expect(await getRepo(database, closed.repo)).toMatchObject({
      id: closed.repo.repoId,
      accountId: closed.repo.accountId,
      host: "gh",
      repository: { visibility: "private", owner: { login: "Acme", kind: "organization" } },
    });
    expect(
      await getRepo(database, { accountId: open.repo.accountId, repoId: closed.repo.repoId }),
    ).toBeUndefined();
  });

  it("add up the bytes of a repository over its snapshots, and of an account over a day", async () => {
    const first = await readySnapshot({ served: true });
    // A second snapshot of the same repository, under another commit.
    const second = await ensureSnapshot(database, first.repo, "b".repeat(40), 1, T0);
    const secondScope = { accountId: first.repo.accountId, snapshotId: second.id };
    await recordSnapshotEmbedding(database, first.scope, KEY, progress(2, 4, 40, true, 1000), T0);
    await recordSnapshotEmbedding(database, secondScope, KEY, progress(1, 1, 10, true, 250), T0);
    await recordSnapshotEmbedding(
      database,
      first.scope,
      OLD_KEY,
      progress(1, 1, 1, true, 9999),
      T0,
    );
    expect(await embeddedBytesOfRepository(database, first.repo, KEY)).toBe(1250);
    const other = await readySnapshot({ served: true });
    expect(await embeddedBytesOfRepository(database, other.repo, KEY)).toBe(0);

    const account = first.repo.accountId;
    expect(await getEmbeddingUsage(database, account, "2026-01-01")).toBeUndefined();
    await addEmbeddingUsage(
      database,
      account,
      "2026-01-01",
      { bytes: 1000, sections: 4, tokens: 40 },
      T0,
    );
    await addEmbeddingUsage(
      database,
      account,
      "2026-01-01",
      { bytes: 250, sections: 1, tokens: 10 },
      T1,
    );
    await addEmbeddingUsage(
      database,
      account,
      "2026-01-02",
      { bytes: 5, sections: 1, tokens: 1 },
      T2,
    );
    expect(await getEmbeddingUsage(database, account, "2026-01-01")).toEqual({
      bytes: 1250,
      sections: 5,
      tokens: 50,
    });
    expect(await getEmbeddingUsage(database, account, "2026-01-02")).toEqual({
      bytes: 5,
      sections: 1,
      tokens: 1,
    });
  });

  it("are forgotten when the snapshot's index is written again", async () => {
    const { scope, repo, commit } = await readySnapshot({ served: true });
    await recordSnapshotEmbedding(database, scope, KEY, progress(1, 1, 1, true), T0);
    // The reading rules moved on: the ready index goes back to pending and is built again.
    const again = await ensureSnapshot(database, repo, commit, 2, T1);
    expect(again.status).toBe("pending");
    await indexCommit(database, repo, commit, ENTRIES, { version: 2, now: T1 });
    expect(await getSnapshotEmbedding(database, scope, KEY)).toBeUndefined();
    expect(await idsToEmbed()).toContain(scope.snapshotId);
  });

  it("drop the vectors and the records of every other key, and keep the key's", async () => {
    expect(await supportsSectionVectors(database)).toBe(true);
    const { scope } = await readySnapshot({ served: true });
    await writeSectionVectors(database, OLD_KEY, [
      sectionVector("blob-old-1", 0, [1, 0, 0, 0]),
      sectionVector("blob-old-2", 0, [0, 1, 0, 0]),
    ]);
    await writeSectionVectors(database, KEY, [sectionVector("blob-old-1", 0, [0, 0, 1, 0])]);
    await recordSnapshotEmbedding(database, scope, OLD_KEY, progress(2, 2, 2, true), T0);
    await recordSnapshotEmbedding(database, scope, KEY, progress(1, 1, 1, true), T0);

    // The records under the old key: this snapshot's, and the ones earlier tests left.
    const removed = await deleteEmbeddingsOutsideKey(database, KEY);
    expect(removed.vectors).toBe(2);
    expect(removed.snapshots).toBeGreaterThanOrEqual(1);
    expect(await blobsWithoutVectors(database, KEY, ["blob-old-1"])).toEqual(new Set());
    expect(await blobsWithoutVectors(database, OLD_KEY, ["blob-old-1", "blob-old-2"])).toEqual(
      new Set(["blob-old-1", "blob-old-2"]),
    );
    expect(await getSnapshotEmbedding(database, scope, KEY)).toMatchObject({ bodies: 1 });
    expect(await getSnapshotEmbedding(database, scope, OLD_KEY)).toBeUndefined();
    // The vectors of the parts, made from the sections, went with those of the old key alone.
    const parts = await drizzleOf(database).execute<{ model: string; parts: number }>(
      sql`select model, count(*)::integer as parts from part_vectors where blob_sha in ('blob-old-1', 'blob-old-2') group by model`,
    );
    expect(parts.rows).toEqual([{ model: KEY.model, parts: 1 }]);
    // And so did the sections at half precision (ADR-0103).
    const halves = await drizzleOf(database).execute<{ model: string; sections: number }>(
      sql`select model, count(*)::integer as sections from section_halves where blob_sha in ('blob-old-1', 'blob-old-2') group by model`,
    );
    expect(halves.rows).toEqual([{ model: KEY.model, sections: 1 }]);
    // Nothing left of other keys: nothing more goes.
    expect(await deleteEmbeddingsOutsideKey(database, KEY)).toEqual({ vectors: 0, snapshots: 0 });
  });
});
