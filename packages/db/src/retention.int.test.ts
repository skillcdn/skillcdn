import type { IndexEntry } from "@skillcdn/core";
import { count, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { drizzleOf } from "./client.js";
import {
  blobsWithoutVectors,
  claimSnapshot,
  type Database,
  ensureSnapshot,
  evictSnapshots,
  findCachedRef,
  getSnapshot,
  INDEX_ENTRY_BYTES,
  type KeepBounds,
  listKeptRepositories,
  markRepositoryNotPublic,
  measureIndexes,
  pruneSnapshots,
  purgeRepositoryIndex,
  type RepoScope,
  type SnapshotScope,
  saveCachedRef,
  sizeOfIndexes,
  supportsSectionVectors,
  touchSnapshot,
  writeSectionVectors,
  writeSnapshotIndex,
} from "./index.js";
import { blobs, indexEntries, snapshots } from "./schema.js";
import {
  entry,
  indexCommit,
  indexOf,
  KEY,
  NO_ID,
  savedRepository,
  sectionVector,
  unique,
} from "./testing/fixtures.js";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "./testing.js";

// How the indexes nothing keeps are removed (ADR-0086, ADR-0139): each in a transaction of its
// own and its entries a batch at a time, the bodies and vectors only it named with it and those
// another repository names kept; a pass bounded by its number or told to stop goes on where it
// ended at the next; an index whose removal fails is kept whole and does not stay first in line;
// and what ADR-0086 keeps is left alone, a ref's commit where its repository is a pack and no
// other (ADR-0145). Each test dates its snapshots unread in a month of its
// own, long past, and removes what was unread before the end of that month, so that the tests of
// the file, which share a database, do not reach each other's snapshots. The listing of what is
// kept says, by repository, what those rules hold. And how many are kept of the indexes no ref
// holds (ADR-0199): the last read of a repository and of an account's repositories together,
// whatever a ref points at or pointed at last left alone, and what waits to be indexed with it.

let testDatabase: TestDatabase;
let database: Database;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  database = testDatabase.database;
});

afterAll(async () => {
  await testDatabase?.drop();
});

/**
 * A repository, public unless said, whose host spells its owner as its address does: of an owner
 * of its own, unless one is named.
 */
function repository(
  visibility: "public" | "private" = "public",
  of: { readonly owner?: string; readonly name?: string } = {},
) {
  const owner = of.owner ?? `owner${unique()}`;
  const name = of.name ?? "docs";
  return savedRepository(
    database,
    { owner, repo: name },
    {
      name,
      visibility,
      owner: { hostAccountId: owner, login: owner, kind: "organization" },
    },
    new Date(),
  );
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
  const entries = Object.entries(files).map(([path, blobSha]) =>
    entry({ path, blobSha, kind: kinds[path] ?? "markdown" }),
  );
  const bodies = Object.fromEntries(Object.values(files).map((sha) => [sha, `# ${sha}\n`]));
  const scope = await indexCommit(database, repo, commit, entries, { bodies, now: new Date() });
  await drizzleOf(database)
    .update(snapshots)
    .set({ readAt: unreadSince, updatedAt: unreadSince })
    .where(eq(snapshots.id, scope.snapshotId));
  return scope;
}

const commitOf = (n: number) => n.toString(16).padStart(40, "0");

/** What a pass says that removed so much, none of it searchable by its text, and failed at nothing. */
const wentOf = (removed: number, entries: number, bodies: number) => ({
  snapshots: removed,
  entries,
  blobs: bodies,
  size: entries * INDEX_ENTRY_BYTES,
  failures: [],
});
const nothing = wentOf(0, 0, 0);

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
        await writeSectionVectors(database, KEY, [sectionVector(sha, 0, [1, 0, 0, 0])]);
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

    expect(removed).toEqual(wentOf(1, 13, 11));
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

  it("removes a body with the last index that names it, whichever of two removals at once that is", async () => {
    const unread = new Date("2019-01-10T00:00:00Z");
    const shas = Array.from({ length: 200 }, (_, n) => `ret-at-once-${n}`);
    const files = Object.fromEntries(shas.map((sha) => [`${sha}.md`, sha]));
    // Two repositories that hold the same files, each at two commits over what is kept of it:
    // of one, two evictions that begin together take a commit each; the other is purged.
    const evicted = await repository();
    const purged = await repository();
    for (const repo of [evicted, purged]) {
      await snapshotOf(repo, commitOf(3), files, unread);
      await snapshotOf(repo, commitOf(4), files, unread);
      await snapshotOf(repo, commitOf(5), { "a.md": `ret-kept-${repo.repoId}` }, new Date());
    }
    const evict = () =>
      evictSnapshots(database, evicted.accountId, {
        now: new Date(),
        keep: { perRepository: 1, perAccount: 0 },
        limit: 10,
      });

    const [one, other, purge] = await Promise.all([
      evict(),
      evict(),
      purgeRepositoryIndex(database, purged.repoId),
    ]);

    expect(one.snapshots + other.snapshots).toBe(2);
    expect(purge.snapshots).toBe(3);
    expect(await storedOf(shas)).toEqual([]);
    expect(await storedOf([`ret-kept-${evicted.repoId}`])).toHaveLength(1);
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
    expect(await pass()).toEqual(nothing);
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

      expect(await pass()).toEqual(nothing);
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

    expect(removed).toEqual(wentOf(1, 1, 1));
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
      const scope = await snapshotOf(
        repo,
        commitOf(n),
        more.files ?? docs(name),
        more.readAt ?? unread,
        more.kinds,
      );
      await saveCachedRef(database, repo, "", commitOf(n), new Date());
      return { repo, scope };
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
    const first = await pass([`/gh/${listed.repo.alias.owner.toUpperCase()}/docs`]);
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
      const scope = await snapshotOf(repo, commitOf(n), { "skills/a/SKILL.md": name }, unread, {
        "skills/a/SKILL.md": "skill",
      });
      await saveCachedRef(database, repo, "", commitOf(n), new Date());
      await markRepositoryNotPublic(database, repo, new Date());
      return { repo, scope };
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

    const names = [`/gh/${listed.repo.alias.owner}/docs`];
    const kept = await listKeptRepositories(database, { listed: names, limit: 500 });
    for (const { repo } of [skilled, listed]) {
      expect(kept.find((row) => row.owner === repo.alias.owner)).toMatchObject({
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

  it("keeps an index from the moment it is noted as read, for the account it is of", async () => {
    const unread = new Date("2021-02-01T00:00:00Z");
    const read = new Date("2021-03-15T00:00:00Z");
    const scope = await snapshotOf(
      await repository(),
      commitOf(71),
      { "a.md": "ret-read" },
      unread,
    );
    const month = read.getTime() - unread.getTime();
    // Noted at most once in a while: that long after the last note it is written, and not before.
    expect(await touchSnapshot(database, scope, read, month)).toBe(false);
    expect(await touchSnapshot(database, { ...scope, accountId: NO_ID }, read, month - 1)).toBe(
      false,
    );
    expect((await getSnapshot(database, scope))?.readAt).toEqual(unread);
    expect(await touchSnapshot(database, scope, read, month - 1)).toBe(true);
    await pruneSnapshots(database, {
      now: new Date(),
      before: new Date("2021-03-01T00:00:00Z"),
      limit: 10,
    });
    expect(await entriesOf(scope)).toBe(1);
  });
});

describe("keeping only so many of the indexes no ref holds (ADR-0199)", () => {
  const day = (n: number) => new Date(`2021-06-0${n}T00:00:00Z`);
  const longBefore = new Date("2021-05-01T00:00:00Z");
  const remain = async (scopes: readonly SnapshotScope[]) =>
    (await Promise.all(scopes.map((scope) => getSnapshot(database, scope)))).map(
      (row) => row !== undefined,
    );
  const evict = (
    accountId: string,
    keep: Partial<KeepBounds>,
    more: Partial<Parameters<typeof evictSnapshots>[2]> = {},
  ) =>
    evictSnapshots(database, accountId, {
      now: new Date(),
      keep: { perRepository: 0, perAccount: 0, ...keep },
      limit: 50,
      ...more,
    });

  it("keeps the last read of a repository, and whatever a ref points at or pointed at last", async () => {
    const repo = await repository();
    // Five commits an address was pinned to, each read on a day of its own.
    const pinned: SnapshotScope[] = [];
    for (const n of [1, 2, 3, 4, 5]) {
      const commit = commitOf(100 + n);
      pinned.push(await snapshotOf(repo, commit, { "README.md": `keep1-${n}` }, day(n)));
      await saveCachedRef(database, repo, `commit:${commit}`, commit, new Date());
    }
    // Read before any of them: where the default branch was, where it is, and a second branch.
    const was = await snapshotOf(repo, commitOf(106), { "README.md": "keep1-was" }, longBefore);
    const is = await snapshotOf(repo, commitOf(107), { "README.md": "keep1-is" }, longBefore);
    const branch = await snapshotOf(repo, commitOf(108), { "README.md": "keep1-b" }, longBefore);
    await saveCachedRef(database, repo, "", commitOf(106), new Date());
    await saveCachedRef(database, repo, "", commitOf(107), new Date());
    await saveCachedRef(database, repo, "next", commitOf(108), new Date());

    // No bound on the account: a bound of 0 is none.
    const removed = await evict(repo.accountId, { perRepository: 2 });

    expect(removed).toEqual(wentOf(3, 3, 3));
    expect(await remain(pinned)).toEqual([false, false, false, true, true]);
    expect(await remain([was, is, branch])).toEqual([true, true, true]);
    expect(await storedOf([1, 2, 3, 4, 5].map((n) => `keep1-${n}`))).toEqual([
      "keep1-4",
      "keep1-5",
    ]);
    // The note that a commit was confirmed goes with its index: the next request asks again.
    expect(await findCachedRef(database, repo, `commit:${commitOf(101)}`)).toBeUndefined();
    expect(await findCachedRef(database, repo, `commit:${commitOf(105)}`)).toBeDefined();
    // Within what is kept, nothing goes, however often it is asked.
    expect(await evict(repo.accountId, { perRepository: 2 })).toEqual(nothing);
  });

  it("keeps the last read across the repositories of one account, of those each repository keeps", async () => {
    const owner = `owner${unique()}`;
    const guides = await repository("public", { owner, name: "guides" });
    const notes = await repository("public", { owner, name: "notes" });
    expect(notes.accountId).toBe(guides.accountId);
    const ofGuides: SnapshotScope[] = [];
    for (const n of [1, 3, 5, 7]) {
      ofGuides.push(
        await snapshotOf(guides, commitOf(200 + n), { "README.md": `keep2-${n}` }, day(n)),
      );
    }
    const ofNotes: SnapshotScope[] = [];
    for (const n of [2, 4, 6]) {
      ofNotes.push(
        await snapshotOf(notes, commitOf(200 + n), { "README.md": `keep2-${n}` }, day(n)),
      );
    }
    // Another account's, read long before all of them.
    const other = await repository();
    const ofOther: SnapshotScope[] = [];
    for (const n of [1, 2, 3]) {
      ofOther.push(
        await snapshotOf(other, commitOf(210 + n), { "README.md": `keep2-o${n}` }, longBefore),
      );
    }

    // Seven of the account, and no more are kept of it than seven, of a repository any number.
    expect(await evict(guides.accountId, {})).toEqual(nothing);
    expect(await evict(guides.accountId, { perAccount: 7 })).toEqual(nothing);

    const keep = { perRepository: 3, perAccount: 4 };
    // A call removes so many at most, the longest unread first: the one over what `guides` keeps.
    expect(await evict(guides.accountId, keep, { limit: 1 })).toMatchObject({ snapshots: 1 });
    expect(await remain(ofGuides)).toEqual([false, true, true, true]);
    // Of the six the two repositories keep, the four read last stay.
    expect(await evict(guides.accountId, keep)).toMatchObject({ snapshots: 2, failures: [] });
    expect(await remain(ofGuides)).toEqual([false, false, true, true]);
    expect(await remain(ofNotes)).toEqual([false, true, true]);
    expect(await remain(ofOther)).toEqual([true, true, true]);
    expect(await evict(guides.accountId, keep)).toEqual(nothing);
  });

  it("leaves what waits to be indexed or is being indexed, and ends where it is told to", async () => {
    const repo = await repository();
    const made = async (n: number, state: Partial<typeof snapshots.$inferInsert>) => {
      const scope = await snapshotOf(
        repo,
        commitOf(300 + n),
        { "README.md": `keep3-${n}` },
        longBefore,
      );
      await drizzleOf(database)
        .update(snapshots)
        .set(state)
        .where(eq(snapshots.id, scope.snapshotId));
      return scope;
    };
    // Sent back to be read again, and claimed by a process whose claim holds: whoever waits for
    // either is given it.
    const waiting = await made(1, { status: "pending" });
    const building = await made(2, {
      status: "indexing",
      leaseExpiresAt: new Date(Date.now() + 3_600_000),
    });
    // Claimed by a process that is gone: its claim ran out long ago.
    const abandoned = await made(3, { status: "indexing", leaseExpiresAt: longBefore });
    const read: SnapshotScope[] = [];
    for (const n of [4, 5, 6]) {
      read.push(await snapshotOf(repo, commitOf(300 + n), { "README.md": `keep3-${n}` }, day(n)));
    }

    // Told to stop after one: the longest unread went.
    let asked = 0;
    expect(
      await evict(repo.accountId, { perRepository: 1 }, { stop: () => asked++ > 0 }),
    ).toMatchObject({ snapshots: 1 });
    expect(await remain([abandoned])).toEqual([false]);
    expect(await evict(repo.accountId, { perRepository: 1 })).toMatchObject({
      snapshots: 2,
      failures: [],
    });
    expect(await remain(read)).toEqual([false, false, true]);
    expect(await remain([waiting, building])).toEqual([true, true]);
  });
});

describe("what the indexes of an installation come to (ADR-0199)", () => {
  it("counts each index by the files it lists and the text it made searchable, and an index as read when it is first written", async () => {
    const before = await measureIndexes(database);
    const repo = await repository();
    const made = await ensureSnapshot(database, repo, commitOf(401), 1, new Date());
    const scope = { accountId: repo.accountId, snapshotId: made.id };
    // A commit that has no index yet is one more snapshot, of no size.
    expect(await measureIndexes(database)).toEqual({ ...before, snapshots: before.snapshots + 1 });

    const written = new Date("2031-01-01T00:00:00Z");
    expect(await claimSnapshot(database, scope, "builder", written, 60_000)).toBeDefined();
    const index = indexOf(
      [entry({ path: "a.md", searchable: false }), entry({ path: "b.md", searchable: false })],
      { indexedBytes: 1000 },
    );
    expect(await writeSnapshotIndex(database, scope, "builder", index, written)).toBe(true);

    const after = await measureIndexes(database);
    expect(after).toEqual({
      snapshots: before.snapshots + 1,
      entries: before.entries + 2,
      bytes: before.bytes + 1000,
      size: before.size + 1000 + 2 * INDEX_ENTRY_BYTES,
    });
    expect(after.size).toBe(sizeOfIndexes(after));
    // The index just written is the last read of its account, whenever its row was made.
    expect((await getSnapshot(database, scope))?.readAt).toEqual(written);

    // Written again under newer rules it is in its own place, and as unread as it was.
    const later = new Date("2031-02-01T00:00:00Z");
    const stale = await ensureSnapshot(database, repo, commitOf(401), 2, later);
    expect(stale).toMatchObject({ id: made.id, status: "pending" });
    expect(await claimSnapshot(database, scope, "builder", later, 60_000)).toBeDefined();
    const again = { ...index, version: 2 };
    expect(await writeSnapshotIndex(database, scope, "builder", again, later)).toBe(true);
    expect(await getSnapshot(database, scope)).toMatchObject({
      indexVersion: 2,
      readAt: written,
    });
    expect(await measureIndexes(database)).toEqual(after);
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
    await snapshotOf(plain, commitOf(41), files("kept1"), unread);
    await snapshotOf(plain, commitOf(42), files("kept2"), new Date("2020-09-03T00:00:00Z"));
    await snapshotOf(plain, commitOf(43), files("kept3"), unread);
    await saveCachedRef(database, plain, "", commitOf(41), new Date());
    await saveCachedRef(database, plain, "", commitOf(42), new Date());
    await saveCachedRef(database, plain, "next", commitOf(42), new Date());
    await saveCachedRef(database, plain, `commit:${commitOf(43)}`, commitOf(43), new Date());
    // A pack by its skill, one by its manifest, and a repository the operator lists.
    const skilled = await repository();
    await snapshotOf(skilled, commitOf(44), { "skills/a/SKILL.md": "kept4" }, unread, {
      "skills/a/SKILL.md": "skill",
    });
    const declared = await repository();
    await snapshotOf(declared, commitOf(45), { "SKILLCDN.md": "kept5" }, unread, {
      "SKILLCDN.md": "manifest",
    });
    const listed = await repository();
    await snapshotOf(listed, commitOf(46), { "README.md": "kept6" }, unread);

    const rows = await listKeptRepositories(database, {
      listed: [`/gh/${listed.alias.owner.toUpperCase()}/docs`],
      limit: 500,
    });
    const at = (repo: typeof plain) => rows.findIndex((row) => row.owner === repo.alias.owner);

    expect(rows[at(plain)]).toEqual({
      host: "gh",
      owner: plain.alias.owner,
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
    expect(rows[at(skilled)]).toMatchObject({
      tier: "skills",
      snapshots: 1,
      held: 0,
      refs: 0,
    });
    expect(rows[at(declared)]).toMatchObject({ tier: "declared", entries: 1 });
    expect(rows[at(listed)]).toMatchObject({ tier: "listed", entries: 1 });
    expect(at(plain)).toBeLessThan(at(skilled));
    // Cut at its limit, the most entries first.
    const [first] = await listKeptRepositories(database, { listed: [], limit: 1 });
    expect(first?.entries).toBe(Math.max(...rows.map((row) => row.entries)));
  });
});
