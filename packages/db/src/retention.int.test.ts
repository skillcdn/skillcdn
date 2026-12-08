import { type HostRepository, type IndexEntry, NO_LICENSE } from "@skillcdn/core";
import { count, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { drizzleOf } from "./client.js";
import {
  blobsWithoutVectors,
  claimSnapshot,
  createBlobStore,
  type Database,
  ensureSnapshot,
  findCachedRef,
  getSnapshot,
  listKeptRepositories,
  markRepositoryNotPublic,
  pruneSnapshots,
  type RepoScope,
  type SnapshotScope,
  saveCachedRef,
  saveRepository,
  supportsSectionVectors,
  type VectorKey,
  writeSectionVectors,
  writeSnapshotIndex,
} from "./index.js";
import { blobs, indexEntries, snapshots } from "./schema.js";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "./testing.js";

// How the indexes nothing keeps are removed (ADR-0086, ADR-0139): each in a transaction of its
// own and its entries a batch at a time, the bodies and vectors only it named with it and those
// another repository names kept; a pass bounded by its number or told to stop goes on where it
// ended at the next; an index whose removal fails is kept whole and does not stay first in line;
// and what ADR-0086 keeps is left alone, a ref's commit where its repository is a pack and no
// other (ADR-0145). Each test dates its snapshots unread in a month of its
// own, long past, and removes what was unread before the end of that month, so that the tests of
// the file, which share a database, do not reach each other's snapshots. The listing of what is
// kept says, by repository, what those rules hold.

let testDatabase: TestDatabase;
let database: Database;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  database = testDatabase.database;
});

afterAll(async () => {
  await testDatabase?.drop();
});

const KEY: VectorKey = { model: "retention-model", dimensions: 4, sectioningVersion: 1 };

let nextHostId = 7000;

/** A repository of its own, public unless said. */
async function repository(visibility: "public" | "private" = "public"): Promise<RepoScope> {
  nextHostId += 1;
  const host: HostRepository = {
    hostRepoId: String(nextHostId),
    name: "docs",
    defaultBranch: "main",
    description: undefined,
    visibility,
    owner: { hostAccountId: `7${nextHostId}`, login: `owner${nextHostId}`, kind: "organization" },
  };
  const saved = await saveRepository(
    database,
    { host: "gh", owner: `owner${nextHostId}`, repo: "docs" },
    host,
    new Date(),
  );
  return { accountId: saved.accountId, repoId: saved.id };
}

/**
 * A ready snapshot of a commit of the repository, with a body of its own text at each path, the
 * bodies stored; nobody read it or wrote it since `unreadSince`. A path is a document unless
 * `kinds` says what else it is.
 */
async function snapshotOf(
  repo: RepoScope,
  commit: string,
  files: Readonly<Record<string, string>>,
  unreadSince: Date,
  kinds: Readonly<Record<string, IndexEntry["kind"]>> = {},
): Promise<SnapshotScope> {
  const now = new Date();
  const snapshot = await ensureSnapshot(database, repo, commit, 1, now);
  const scope: SnapshotScope = { accountId: repo.accountId, snapshotId: snapshot.id };
  expect(await claimSnapshot(database, scope, "builder", now, 60_000)).toBeDefined();
  const store = createBlobStore(database);
  const entries: IndexEntry[] = [];
  for (const [path, blobSha] of Object.entries(files)) {
    await store.write(blobSha, new TextEncoder().encode(`# ${blobSha}\n`));
    entries.push({
      path,
      kind: kinds[path] ?? "markdown",
      size: 10,
      blobSha,
      skillDir: undefined,
      name: undefined,
      title: undefined,
      description: undefined,
      frontMatter: undefined,
      searchable: true,
      visible: true,
    });
  }
  const index = {
    entries,
    truncated: false,
    indexedBytes: 0,
    diagnostics: [],
    license: NO_LICENSE,
    version: 1,
  };
  expect(await writeSnapshotIndex(database, scope, "builder", index, now)).toBe(true);
  await drizzleOf(database)
    .update(snapshots)
    .set({ readAt: unreadSince, updatedAt: unreadSince })
    .where(eq(snapshots.id, scope.snapshotId));
  return scope;
}

const commitOf = (n: number) => n.toString(16).padStart(40, "0");

async function entriesOf(scope: SnapshotScope): Promise<number> {
  const [row] = await drizzleOf(database)
    .select({ n: count() })
    .from(indexEntries)
    .where(eq(indexEntries.snapshotId, scope.snapshotId));
  return row?.n ?? 0;
}

async function storedOf(shas: readonly string[]): Promise<string[]> {
  const rows = await drizzleOf(database)
    .select({ sha: blobs.sha })
    .from(blobs)
    .where(sql`${blobs.sha} = any(${sql.param([...shas])}::text[])`);
  return rows.map((row) => row.sha).sort();
}

describe("removing the indexes nothing keeps", () => {
  it("removes an index larger than a batch, with what only it named, and keeps what another repository names", async () => {
    const unread = new Date("2020-01-10T00:00:00Z");
    const own = Array.from({ length: 10 }, (_, n) => `ret1-own-${n}`);
    const files: Record<string, string> = {
      "a/twice.md": "ret1-twice",
      "z/twice.md": "ret1-twice",
      "shared.md": "ret1-shared",
    };
    for (const [n, sha] of own.entries()) {
      files[`own-${n}.md`] = sha;
    }
    const going = await snapshotOf(await repository(), commitOf(1), files, unread);
    // Another repository, a pack, names one of its bodies, at the commit its default branch
    // points at.
    const other = await repository();
    const keeping = await snapshotOf(
      other,
      commitOf(2),
      { "README.md": "ret1-shared", "SKILLCDN.md": "ret1-manifest" },
      unread,
      { "SKILLCDN.md": "manifest" },
    );
    await saveCachedRef(database, other, "", commitOf(2), new Date());
    const vectors = await supportsSectionVectors(database);
    if (vectors) {
      for (const sha of ["ret1-own-0", "ret1-shared"]) {
        await writeSectionVectors(database, KEY, [
          {
            blobSha: sha,
            section: 0,
            heading: [],
            offset: 0,
            length: 10,
            vector: Float32Array.from([1, 0, 0, 0]),
          },
        ]);
      }
    }

    // A batch of one entry: the body named twice is looked at once its first entry went, while
    // its second still names it, and again after that one.
    const removed = await pruneSnapshots(database, {
      now: new Date(),
      before: new Date("2020-02-01T00:00:00Z"),
      limit: 10,
      batch: 1,
    });

    expect(removed).toEqual({ snapshots: 1, entries: 13, blobs: 11, failures: [] });
    expect(await getSnapshot(database, going)).toBeUndefined();
    expect(await entriesOf(going)).toBe(0);
    expect(await storedOf([...own, "ret1-twice", "ret1-shared"])).toEqual(["ret1-shared"]);
    expect((await getSnapshot(database, keeping))?.status).toBe("ready");
    expect(await entriesOf(keeping)).toBe(2);
    if (vectors) {
      expect(await blobsWithoutVectors(database, KEY, ["ret1-own-0", "ret1-shared"])).toEqual(
        new Set(["ret1-own-0"]),
      );
    }
  });

  it("goes on at the next pass where a pass ended, the longest unread first", async () => {
    const made: SnapshotScope[] = [];
    for (const day of [1, 2, 3, 4]) {
      made.push(
        await snapshotOf(
          await repository(),
          commitOf(10 + day),
          { "README.md": `ret2-${day}`, "guide.md": `ret2-guide-${day}` },
          new Date(`2020-03-0${day}T00:00:00Z`),
        ),
      );
    }
    const pass = (more: Partial<Parameters<typeof pruneSnapshots>[1]> = {}) =>
      pruneSnapshots(database, {
        now: new Date(),
        before: new Date("2020-04-01T00:00:00Z"),
        limit: 2,
        ...more,
      });
    const left = async () =>
      (await Promise.all(made.map((scope) => getSnapshot(database, scope)))).map(
        (row) => row !== undefined,
      );

    // Bounded by its number: the two read longest ago.
    expect(await pass()).toMatchObject({ snapshots: 2, entries: 4, blobs: 4 });
    expect(await left()).toEqual([false, false, true, true]);
    // Told to stop before anything: nothing.
    expect(await pass({ stop: () => true })).toMatchObject({ snapshots: 0, entries: 0 });
    // Told to stop after one.
    let asked = 0;
    expect(await pass({ stop: () => asked++ > 0 })).toMatchObject({ snapshots: 1 });
    expect(await left()).toEqual([false, false, false, true]);
    expect(await pass()).toMatchObject({ snapshots: 1 });
    expect(await left()).toEqual([false, false, false, false]);
    expect(await pass()).toEqual({ snapshots: 0, entries: 0, blobs: 0, failures: [] });
  });

  it("keeps an index whose removal failed whole, goes on with the next, and does not start with it again", async () => {
    const db = drizzleOf(database);
    // The database refuses to remove one entry, as a statement that ran out of its time would.
    await db.execute(sql`
      create function refuse_removal() returns trigger language plpgsql as $$
      begin raise exception 'removal refused'; end $$`);
    await db.execute(sql`
      create trigger refuse_removal before delete on index_entries for each row
      when (old.path = 'refused.md') execute function refuse_removal()`);
    try {
      const failing = await snapshotOf(
        await repository(),
        commitOf(21),
        { "README.md": "ret3-failing", "refused.md": "ret3-refused" },
        new Date("2020-05-01T00:00:00Z"),
      );
      const next = await snapshotOf(
        await repository(),
        commitOf(22),
        { "README.md": "ret3-next" },
        new Date("2020-05-02T00:00:00Z"),
      );
      const now = new Date();
      const pass = () =>
        pruneSnapshots(database, {
          now,
          before: new Date("2020-06-01T00:00:00Z"),
          limit: 10,
          batch: 1,
        });

      const first = await pass();
      expect(first).toMatchObject({ snapshots: 1, entries: 1, blobs: 1 });
      expect(first.failures).toHaveLength(1);
      expect(first.failures[0]?.snapshotId).toBe(failing.snapshotId);
      expect(await getSnapshot(database, next)).toBeUndefined();
      // Whole, as its transaction left it, and counted as read at the pass.
      const kept = await getSnapshot(database, failing);
      expect(kept?.status).toBe("ready");
      expect(kept?.readAt).toEqual(now);
      expect(await entriesOf(failing)).toBe(2);
      expect(await storedOf(["ret3-failing", "ret3-refused"])).toEqual([
        "ret3-failing",
        "ret3-refused",
      ]);

      expect(await pass()).toEqual({ snapshots: 0, entries: 0, blobs: 0, failures: [] });
    } finally {
      await db.execute(sql`drop trigger refuse_removal on index_entries`);
      await db.execute(sql`drop function refuse_removal()`);
    }
  });

  it("leaves alone what a ref of a pack points at or pointed at last, what is being indexed and what was read since", async () => {
    const unread = new Date("2020-07-01T00:00:00Z");
    // A pack by the skill the newer of its commits holds: any index of a repository says so.
    const repo = await repository();
    const before = await snapshotOf(repo, commitOf(31), { "README.md": "ret4-a" }, unread);
    const pointed = await snapshotOf(
      repo,
      commitOf(32),
      { "skills/a/SKILL.md": "ret4-b" },
      unread,
      { "skills/a/SKILL.md": "skill" },
    );
    await saveCachedRef(database, repo, "", commitOf(31), new Date());
    // The branch moves on: the commit it was at is what answers while the new one is not ready.
    await saveCachedRef(database, repo, "", commitOf(32), new Date());
    expect((await findCachedRef(database, repo, ""))?.previousCommitSha).toBe(commitOf(31));
    const read = await snapshotOf(
      await repository(),
      commitOf(33),
      { "README.md": "ret4-c" },
      new Date("2020-08-15T00:00:00Z"),
    );
    // A commit being indexed again right now, by a process whose claim still holds.
    const building = await snapshotOf(
      await repository(),
      commitOf(34),
      { "README.md": "ret4-d" },
      unread,
    );
    await drizzleOf(database)
      .update(snapshots)
      .set({ status: "indexing", leaseExpiresAt: new Date(Date.now() + 3_600_000) })
      .where(eq(snapshots.id, building.snapshotId));
    // A pinned commit nobody read: it goes, and the note that it was confirmed with it.
    const pinnedRepo = await repository();
    const pinned = await snapshotOf(pinnedRepo, commitOf(35), { "README.md": "ret4-e" }, unread);
    await saveCachedRef(database, pinnedRepo, `commit:${commitOf(35)}`, commitOf(35), new Date());

    const removed = await pruneSnapshots(database, {
      now: new Date(),
      before: new Date("2020-08-01T00:00:00Z"),
      limit: 10,
    });

    expect(removed).toEqual({ snapshots: 1, entries: 1, blobs: 1, failures: [] });
    expect(await getSnapshot(database, pinned)).toBeUndefined();
    expect(await findCachedRef(database, pinnedRepo, `commit:${commitOf(35)}`)).toBeUndefined();
    for (const scope of [before, pointed, read]) {
      expect((await getSnapshot(database, scope))?.status).toBe("ready");
      expect(await entriesOf(scope)).toBe(1);
    }
    expect((await getSnapshot(database, building))?.status).toBe("indexing");
    expect(await storedOf(["ret4-a", "ret4-b", "ret4-c", "ret4-d", "ret4-e"])).toEqual([
      "ret4-a",
      "ret4-b",
      "ret4-c",
      "ret4-d",
    ]);
  });

  it("keeps what a ref points at for a pack alone: the index of any other repository lives by being read (ADR-0145)", async () => {
    const unread = new Date("2020-10-01T00:00:00Z");
    const before = new Date("2020-11-01T00:00:00Z");
    const docs = (name: string) => ({ "README.md": `ret5-${name}` });
    /** A repository with its default branch at a commit of documents alone, or of what is said. */
    const served = async (
      n: number,
      name: string,
      more: {
        readonly visibility?: "public" | "private";
        readonly readAt?: Date;
        readonly files?: Readonly<Record<string, string>>;
        readonly kinds?: Readonly<Record<string, IndexEntry["kind"]>>;
      } = {},
    ) => {
      const repo = await repository(more.visibility);
      const owner = `owner${nextHostId}`;
      const scope = await snapshotOf(
        repo,
        commitOf(n),
        more.files ?? docs(name),
        more.readAt ?? unread,
        more.kinds,
      );
      await saveCachedRef(database, repo, "", commitOf(n), new Date());
      return { repo, owner, scope };
    };
    // No pack, and nobody read it for the time; the same, read since.
    const idle = await served(51, "idle");
    const read = await served(52, "read", { readAt: new Date("2020-11-15T00:00:00Z") });
    // Packs, each for a reason of its own: a manifest, a skill, not public, on the operator's list.
    const declared = await served(53, "declared", {
      files: { "SKILLCDN.md": "ret5-declared" },
      kinds: { "SKILLCDN.md": "manifest" },
    });
    const skilled = await served(54, "skilled", {
      files: { "skills/a/SKILL.md": "ret5-skilled" },
      kinds: { "skills/a/SKILL.md": "skill" },
    });
    const secret = await served(55, "secret", { visibility: "private" });
    const listed = await served(56, "listed");
    const pass = (names: readonly string[]) =>
      pruneSnapshots(database, { now: new Date(), before, limit: 50, listed: names });

    // The operator's list names it as a git host would, whatever the case.
    const first = await pass([`/gh/${listed.owner.toUpperCase()}/docs`]);
    expect(first.failures).toEqual([]);
    expect(await getSnapshot(database, idle.scope)).toBeUndefined();
    expect(await storedOf(["ret5-idle"])).toEqual([]);
    // Its ref stays remembered: the next request asks the host and reads the commit again.
    expect((await findCachedRef(database, idle.repo, ""))?.commitSha).toBe(commitOf(51));
    for (const kept of [read, declared, skilled, secret, listed]) {
      expect((await getSnapshot(database, kept.scope))?.status).toBe("ready");
    }

    // Off the list, it is a repository like any other.
    await pass([]);
    expect(await getSnapshot(database, listed.scope)).toBeUndefined();
    for (const kept of [read, declared, skilled, secret]) {
      expect((await getSnapshot(database, kept.scope))?.status).toBe("ready");
    }
  });

  it("keeps nothing by its refs of a repository the host stopped showing to everyone", async () => {
    const unread = new Date("2020-12-01T00:00:00Z");
    const before = new Date("2021-01-01T00:00:00Z");
    // A pack by its skill and one on the operator's list, each closed since: gone or private,
    // which nobody who can see it has said since.
    const closed = async (n: number, name: string) => {
      const repo = await repository();
      const owner = `owner${nextHostId}`;
      const scope = await snapshotOf(repo, commitOf(n), { "skills/a/SKILL.md": name }, unread, {
        "skills/a/SKILL.md": "skill",
      });
      await saveCachedRef(database, repo, "", commitOf(n), new Date());
      await markRepositoryNotPublic(database, repo, new Date());
      return { repo, owner, scope };
    };
    const skilled = await closed(61, "ret6-skilled");
    const listed = await closed(62, "ret6-listed");
    // Private, as someone who can see it said: a pack, as before.
    const secret = await repository("private");
    const secretScope = await snapshotOf(
      secret,
      commitOf(63),
      { "README.md": "ret6-secret" },
      unread,
    );
    await saveCachedRef(database, secret, "", commitOf(63), new Date());

    const names = [`/gh/${listed.owner}/docs`];
    const kept = await listKeptRepositories(database, { listed: names, limit: 500 });
    for (const { owner } of [skilled, listed]) {
      expect(kept.find((row) => row.owner === owner)).toMatchObject({
        visibility: "withdrawn",
        tier: "other",
        held: 1,
      });
    }
    const result = await pruneSnapshots(database, {
      now: new Date(),
      before,
      limit: 50,
      listed: names,
    });
    expect(result.failures).toEqual([]);
    expect(await getSnapshot(database, skilled.scope)).toBeUndefined();
    expect(await getSnapshot(database, listed.scope)).toBeUndefined();
    expect((await getSnapshot(database, secretScope))?.status).toBe("ready");
  });
});

describe("the repositories a deployment keeps indexes of", () => {
  it("lists each with its indexes, those a ref holds, their entries and its rank, the most entries first", async () => {
    const unread = new Date("2020-09-01T00:00:00Z");
    const files = (name: string) => ({
      "README.md": `${name}-readme`,
      "docs/a.md": `${name}-a`,
      "docs/b.md": `${name}-b`,
    });
    // No pack: three commits read, two of them where its default branch is and was, and a
    // second branch at the same commit; the pinned commit's ref is not one that moves.
    const plain = await repository();
    const plainOwner = `owner${nextHostId}`;
    await snapshotOf(plain, commitOf(41), files("kept1"), unread);
    await snapshotOf(plain, commitOf(42), files("kept2"), new Date("2020-09-03T00:00:00Z"));
    await snapshotOf(plain, commitOf(43), files("kept3"), unread);
    await saveCachedRef(database, plain, "", commitOf(41), new Date());
    await saveCachedRef(database, plain, "", commitOf(42), new Date());
    await saveCachedRef(database, plain, "next", commitOf(42), new Date());
    await saveCachedRef(database, plain, `commit:${commitOf(43)}`, commitOf(43), new Date());
    // A pack by its skill, one by its manifest, and a repository the operator lists.
    const skilled = await repository();
    const skilledOwner = `owner${nextHostId}`;
    await snapshotOf(skilled, commitOf(44), { "skills/a/SKILL.md": "kept4" }, unread, {
      "skills/a/SKILL.md": "skill",
    });
    const declared = await repository();
    const declaredOwner = `owner${nextHostId}`;
    await snapshotOf(declared, commitOf(45), { "SKILLCDN.md": "kept5" }, unread, {
      "SKILLCDN.md": "manifest",
    });
    const listed = await repository();
    const listedOwner = `owner${nextHostId}`;
    await snapshotOf(listed, commitOf(46), { "README.md": "kept6" }, unread);

    const rows = await listKeptRepositories(database, {
      listed: [`/gh/${listedOwner.toUpperCase()}/docs`],
      limit: 500,
    });
    const at = (owner: string) => rows.findIndex((row) => row.owner === owner);

    expect(rows[at(plainOwner)]).toEqual({
      host: "gh",
      owner: plainOwner,
      name: "docs",
      visibility: "public",
      tier: "other",
      snapshots: 3,
      held: 2,
      entries: 9,
      bytes: 0,
      refs: 2,
      lastReadAt: new Date("2020-09-03T00:00:00Z"),
    });
    expect(rows[at(skilledOwner)]).toMatchObject({
      tier: "skills",
      snapshots: 1,
      held: 0,
      refs: 0,
    });
    expect(rows[at(declaredOwner)]).toMatchObject({ tier: "declared", entries: 1 });
    expect(rows[at(listedOwner)]).toMatchObject({ tier: "listed", entries: 1 });
    expect(at(plainOwner)).toBeLessThan(at(skilledOwner));
    // Cut at its limit, the most entries first.
    const [first] = await listKeptRepositories(database, { listed: [], limit: 1 });
    expect(first?.entries).toBe(Math.max(...rows.map((row) => row.entries)));
  });
});
