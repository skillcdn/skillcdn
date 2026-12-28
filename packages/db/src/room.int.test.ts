import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { drizzleOf } from "./client.js";
import {
  createRepoToken,
  type Database,
  findCachedRef,
  findRepoByAlias,
  findRepoTokenAccess,
  findRoom,
  findSnapshotOfCommit,
  INDEX_ENTRY_BYTES,
  type ListedRef,
  makeRoom,
  markRepositoryNotPublic,
  type RepoScope,
  type RoomFound,
  saveCachedRef,
  saveLogin,
  touchSnapshot,
} from "./index.js";
import { tryLockInstallation } from "./locks.js";
import { blobs, repoRefs, snapshots } from "./schema.js";
import { entry, indexCommit, savedRepository, unique } from "./testing/fixtures.js";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "./testing.js";

// Making room where an installation holds as much index as it may (ADR-0199): what goes and in
// which order, first what nobody read again after it was made, then the longest unread, and last
// what was read or written within the hour; what never goes, however much is asked for; and what
// goes with an index and what stays, the refs at its commit forgotten and its repository as it was. What is found is found in the whole
// installation, so each test starts with an empty one.

let testDatabase: TestDatabase;
let database: Database;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  database = testDatabase.database;
});

afterAll(async () => {
  await testDatabase?.drop();
});

beforeEach(async () => {
  await drizzleOf(database).delete(snapshots);
});

const NOW = new Date("2026-03-01T12:00:00Z");
const hoursAgo = (hours: number): Date => new Date(NOW.getTime() - hours * 3_600_000);
/** Reads are noted this often: an index counts as read lately for so long over the hour. */
const NOTE_MS = 600_000;
/** What each index of these tests is counted as. */
const SIZE = 1000;

/**
 * An index of a commit of its own, counted as {@link SIZE}: made and read so many hours ago, a
 * read of long ago after it was made unless said; `state` is what else its row holds.
 */
async function held(
  repo: RepoScope,
  of: { readonly made?: number; readonly read?: number } = {},
  state: Partial<typeof snapshots.$inferInsert> = {},
): Promise<{ readonly commit: string; readonly body: string; readonly snapshotId: string }> {
  const n = unique();
  const commit = n.toString(16).padStart(40, "0");
  const body = `body-${n}`;
  const { made = 200, read = 100 } = of;
  const { snapshotId } = await indexCommit(
    database,
    repo,
    commit,
    [entry({ path: "README.md", blobSha: body })],
    { bodies: { [body]: `# ${n}\n` }, now: hoursAgo(made) },
  );
  await drizzleOf(database)
    .update(snapshots)
    .set({
      createdAt: hoursAgo(made),
      readAt: hoursAgo(read),
      indexedBytes: SIZE - INDEX_ENTRY_BYTES,
      ...state,
    })
    .where(eq(snapshots.id, snapshotId));
  return { commit, body, snapshotId };
}

const find = (
  ask: { readonly target?: number; readonly limit?: number } = {},
  listed: readonly ListedRef[] = [],
): Promise<RoomFound> =>
  findRoom(database, { now: NOW, noteMs: NOTE_MS, listed, target: 0, limit: 100, ...ask });

const make = (found: RoomFound, more: Partial<Parameters<typeof makeRoom>[2]> = {}) =>
  makeRoom(database, found.going, { now: NOW, listed: [], ...more });

const commitsOf = (found: RoomFound): string[] => found.going.map(({ commitSha }) => commitSha);

/** The commits that have an index, in the order the indexes were made. */
const remaining = async (): Promise<string[]> =>
  (
    await drizzleOf(database)
      .select({ commit: snapshots.commitSha })
      .from(snapshots)
      .orderBy(asc(snapshots.commitSha))
  ).map(({ commit }) => commit);

describe("what goes to make room", () => {
  it("is what nobody read again after it was made, and then the longest unread, as much as is over", async () => {
    const repo = await savedRepository(database);
    const usedLongAgo = await held(repo, { made: 100, read: 80 });
    const used = await held(repo, { made: 100, read: 20 });
    // Read by whoever asked for it, and by nobody an hour later.
    const onceLater = await held(repo, { made: 50, read: 50 });
    const atOnce = await held(repo, { made: 60, read: 59.5 });
    const once = await held(repo, { made: 90, read: 90 });
    const order = [once, atOnce, onceLater, usedLongAgo, used].map(({ commit }) => commit);

    expect(await find({ target: 5 * SIZE })).toEqual({
      held: 5 * SIZE,
      removable: 5 * SIZE,
      going: [],
    });
    expect(commitsOf(await find({ target: 5 * SIZE - 1 }))).toEqual(order.slice(0, 1));
    expect(commitsOf(await find({ target: 2 * SIZE + 1 }))).toEqual(order.slice(0, 3));
    expect(commitsOf(await find())).toEqual(order);
    // No more than are asked for, and what there is to remove is said all the same.
    const two = await find({ limit: 2 });
    expect(commitsOf(two)).toEqual(order.slice(0, 2));
    expect(two.removable).toBe(5 * SIZE);
  });

  it("is last what was read, written or made within the hour, the longest ago of it first and read again or not", async () => {
    const repo = await savedRepository(database);
    const madeNow = await held(repo, { made: 0, read: 0 });
    // Read long ago, and read again by the server under newer rules a moment ago.
    const rebuilt = await held(repo, {}, { updatedAt: hoursAgo(0.2) });
    const again = await held(repo, { read: 0.5 });
    const once = await held(repo, { made: 0.6, read: 0.6 });
    const readLately = await held(repo, { read: 69 / 60 });
    const read = await held(repo, { read: 71 / 60 });
    const onceBefore = await held(repo, { made: 71 / 60, read: 71 / 60 });

    const order = [onceBefore, read, readLately, once, again, rebuilt, madeNow];
    const found = await find();
    expect(found).toMatchObject({ held: 7 * SIZE, removable: 7 * SIZE });
    expect(commitsOf(found)).toEqual(order.map(({ commit }) => commit));
    // As much as is over and no more: what was made last is there once room was made.
    expect(await make(await find({ target: SIZE }))).toMatchObject({ snapshots: 6 });
    expect(await remaining()).toEqual([madeNow.commit]);
  });

  it("is no index that is being built or waits for it, and none of the deployment's directory", async () => {
    const repo = await savedRepository(database);
    const local = await savedRepository(database, { host: "local", owner: "team" });
    const building = await held(
      repo,
      {},
      { status: "indexing", leaseExpiresAt: new Date(NOW.getTime() + 60_000) },
    );
    const abandoned = await held(repo, {}, { status: "indexing", leaseExpiresAt: hoursAgo(99) });
    const ofDirectory = await held(local);
    // Sent back to be built again: a moment ago by somebody who waits for it, and long ago.
    const waited = await held(repo, {}, { status: "pending", updatedAt: hoursAgo(0.1) });
    const forgotten = await held(repo, { read: 90 }, { status: "pending" });
    // A commit that waits for its first index: there is nothing to remove of it.
    const waiting = await held(repo, {}, { status: "pending", fileCount: 0, indexedBytes: 0 });

    const found = await find();
    expect(found).toMatchObject({ held: 5 * SIZE, removable: 2 * SIZE });
    expect(commitsOf(found)).toEqual([abandoned.commit, forgotten.commit]);
    expect(await make(found)).toEqual({
      snapshots: 2,
      entries: 2,
      blobs: 2,
      size: 2 * SIZE,
      failures: [],
    });
    expect(await remaining()).toEqual(
      [building, ofDirectory, waited, waiting].map(({ commit }) => commit),
    );
  });

  it("is nothing that answers for a ref the operator lists, while everyone may see its repository", async () => {
    const repo = await savedRepository(database, { repo: "handbook" }, { name: "handbook" });
    const before = await held(repo);
    const now = await held(repo);
    const branch = await held(repo);
    const pinned = await held(repo);
    await saveCachedRef(database, repo, "", before.commit, hoursAgo(9));
    await saveCachedRef(database, repo, "", now.commit, hoursAgo(8));
    await saveCachedRef(database, repo, "next", branch.commit, hoursAgo(8));
    await saveCachedRef(database, repo, `commit:${pinned.commit}`, pinned.commit, hoursAgo(8));
    const known = await findRepoByAlias(database, repo.alias);
    const repository = `/gh/${known?.repository.owner.login}/handbook`;

    // Listed by its name, its default branch is: where it is, and where it was before.
    const byName = [{ repository, ref: "" }];
    expect(commitsOf(await find({}, byName)).sort()).toEqual([branch.commit, pinned.commit]);
    expect(
      commitsOf(await find({}, [{ repository: repository.toUpperCase(), ref: "next" }])).sort(),
    ).toEqual([before.commit, now.commit, pinned.commit]);
    // And found before it was listed, it is not removed once it is.
    expect(await make(await find(), { listed: byName })).toMatchObject({ snapshots: 2 });
    expect(await remaining()).toEqual([before.commit, now.commit]);

    // The host stopped showing it to everyone: the lists vouch for it no longer.
    await markRepositoryNotPublic(database, repo, hoursAgo(1));
    expect(commitsOf(await find({}, byName)).sort()).toEqual([before.commit, now.commit]);
  });
});

describe("making room", () => {
  it("takes the refs at a commit with its index, and leaves the repository, its other refs and its tokens", async () => {
    const repo = await savedRepository(database, {}, { visibility: "private" });
    const going = await held(repo);
    const staying = await held(repo, { read: 0.5 });
    await saveCachedRef(database, repo, "", going.commit, NOW);
    await saveCachedRef(database, repo, "release", going.commit, NOW);
    await saveCachedRef(database, repo, `commit:${going.commit}`, going.commit, NOW);
    // It was at the commit that goes before, and is at one that stays now.
    await saveCachedRef(database, repo, "next", going.commit, NOW);
    await saveCachedRef(database, repo, "next", staying.commit, NOW);
    const user = await saveLogin(database, {
      host: "gh",
      user: { hostAccountId: String(unique()), login: "reader", name: "A Reader" },
      now: NOW,
    });
    const token = {
      userId: user.id,
      repoId: repo.repoId,
      address: "/gh/acme/handbook",
      label: "The nightly job",
      tokenHash: `hash-${unique()}`,
      expiresAt: undefined,
      now: NOW,
    };
    await createRepoToken(database, token, 10);
    const known = await findRepoByAlias(database, repo.alias);

    const over = await find({ target: SIZE });
    expect(await make(over)).toMatchObject({ snapshots: 1, blobs: 1, size: SIZE });

    expect(await findSnapshotOfCommit(database, repo, going.commit)).toBeUndefined();
    expect(await drizzleOf(database).select().from(blobs).where(eq(blobs.sha, going.body))).toEqual(
      [],
    );
    const refs = await drizzleOf(database)
      .select({ ref: repoRefs.ref })
      .from(repoRefs)
      .where(eq(repoRefs.repoId, repo.repoId));
    expect(refs).toEqual([{ ref: "next" }]);
    expect((await findCachedRef(database, repo, "next"))?.commitSha).toBe(staying.commit);
    expect(await findRepoByAlias(database, repo.alias)).toEqual(known);
    expect((await findRepoTokenAccess(database, token.tokenHash, NOW))?.repoId).toBe(repo.repoId);
  });

  it("keeps an index that was read or written since it was found, and ends where it is told to", async () => {
    const repo = await savedRepository(database);
    const read = await held(repo, { read: 100 });
    const written = await held(repo, { read: 95 });
    const first = await held(repo, { read: 90 });
    const readLately = await held(repo, { read: 0.5 });
    const second = await held(repo, { read: 0.4 });
    const third = await held(repo, { read: 0.3 });
    const all = [read, written, first, readLately, second, third].map(({ commit }) => commit);
    const found = await find();
    expect(commitsOf(found)).toEqual(all);

    for (const { snapshotId } of [read, readLately]) {
      const scope = { accountId: repo.accountId, snapshotId };
      expect(await touchSnapshot(database, scope, NOW, NOTE_MS)).toBe(true);
    }
    // As the start of its rebuild does, whoever's clock it is written by.
    await drizzleOf(database)
      .update(snapshots)
      .set({ updatedAt: hoursAgo(10) })
      .where(eq(snapshots.id, written.snapshotId));
    let asked = 0;
    expect(await make(found, { stop: () => asked++ > 4 })).toMatchObject({ snapshots: 2 });
    expect(await remaining()).toEqual(
      [read, written, readLately, third].map(({ commit }) => commit),
    );
  });

  it("is left to the process that is at it, and waits for nothing", async () => {
    const repo = await savedRepository(database);
    const one = await held(repo, { read: 100 });
    const other = await held(repo, { read: 90 });
    const found = await find();

    await drizzleOf(database).transaction(async (tx) => {
      expect(await tryLockInstallation(tx, "indexRoom")).toBe(true);
      // Within the transaction of the other: waiting for its end here would never end.
      expect(await make(found)).toEqual({
        snapshots: 0,
        entries: 0,
        blobs: 0,
        size: 0,
        failures: [],
      });
    });
    expect(await remaining()).toEqual([one.commit, other.commit]);
    expect(await make(found)).toMatchObject({ snapshots: 2 });
  });

  it("goes on with the next where an index could not be removed, and says which", async () => {
    const repo = await savedRepository(database);
    const failing = await held(repo, { read: 100 });
    await held(repo, { read: 90 });
    const db = drizzleOf(database);
    await db.execute(sql`
      create function refuse_room() returns trigger language plpgsql as $$
      begin raise exception 'not this one'; end $$`);
    await db.execute(
      sql.raw(
        `create trigger refuse_room before delete on snapshots for each row when (old.commit_sha = '${failing.commit}') execute function refuse_room()`,
      ),
    );
    try {
      const made = await make(await find());
      expect(made).toMatchObject({ snapshots: 1 });
      expect(made.failures).toMatchObject([
        { snapshotId: failing.snapshotId, commitSha: failing.commit },
      ]);
      expect(await remaining()).toEqual([failing.commit]);
      // It counts as read now, so that what is found next does not begin with it.
      const later = await held(repo, { read: 0.1 });
      expect(commitsOf(await find())).toEqual([later.commit, failing.commit]);
    } finally {
      await db.execute(sql`drop trigger refuse_room on snapshots`);
      await db.execute(sql`drop function refuse_room()`);
    }
  });
});
