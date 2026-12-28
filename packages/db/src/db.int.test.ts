import { readFileSync } from "node:fs";
import {
  type IndexEntry,
  type LicenseFact,
  queryLexemes,
  queryWeights,
  type RepoPath,
  ROOT_PATH,
  type ShowcaseTexts,
} from "@skillcdn/core";
import { eq, isNotNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase, drizzleOf } from "./client.js";
import {
  addOperatorRepository,
  addUsage,
  announceRepoRefs,
  BODY_GONE,
  claimSnapshot,
  countLexemes,
  countRepositoriesToIndex,
  createBlobStore,
  createIndexStore,
  type Database,
  deleteCachedRef,
  deleteMissingRefs,
  deleteMissingRepo,
  deleteRepoAlias,
  deleteStaleMissingRefs,
  deleteStaleMissingRepos,
  deleteStrayBodies,
  ensureSnapshot,
  expireRepoAliases,
  expireRepoRefs,
  failedStatementOf,
  failSnapshot,
  findCachedRef,
  findMissingRef,
  findMissingRepo,
  findRepoByAlias,
  findRepoByHostId,
  findSnapshotOfCommit,
  getOperatorMedia,
  getRepo,
  getRepoUsage,
  getSchemaStatus,
  getSnapshot,
  getSnapshotDiagnostics,
  licensedEntries,
  listAliasIndexStates,
  listAliasNamesOfHost,
  listLegalDocuments,
  listMovingRefs,
  listOperatorImages,
  listOperatorMedia,
  listOperatorRepositories,
  listRepositoriesToIndexAhead,
  listReposOfHostAccount,
  listShowcaseEntries,
  listShowcaseOrganizations,
  markRepositoryNotPublic,
  migrateDatabase,
  purgeRepository,
  purgeRepositoryIndex,
  putLegalDocument,
  putOperatorImage,
  putOperatorMedia,
  putShowcaseEntry,
  putShowcaseOrganization,
  releaseSnapshot,
  removeLegalDocument,
  removeLocalRepository,
  removeOperatorImage,
  removeOperatorMedia,
  removeOperatorRepository,
  removeShowcaseEntry,
  removeShowcaseOrganization,
  renewSnapshotLease,
  type SnapshotScope,
  saveCachedRef,
  saveMissingRef,
  saveMissingRepo,
  saveRepository,
  searchEntries,
  servedEntries,
  writeSnapshotIndex,
} from "./index.js";
import { deleteUnreferencedBodies } from "./queries/blobs.js";
import { blobs, repoRefs, snapshots } from "./schema.js";
import {
  entry,
  hostRepository,
  indexCommit,
  indexOf,
  minutes,
  NO_ID,
  overlapping,
  savedRepository,
  T0,
} from "./testing/fixtures.js";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "./testing.js";

let testDatabase: TestDatabase;
let database: Database;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  database = testDatabase.database;
});

afterAll(async () => {
  await testDatabase?.drop();
});

/** The entries as the index of the default branch of a repository of its own. */
const readySnapshot = async (entries: IndexEntry[], bodies: Record<string, string> = {}) =>
  indexCommit(database, await savedRepository(database), "a".repeat(40), entries, { bodies });

/** A search as the reader asks it: the words of the query, read with the English rules. */
const search = (scope: SnapshotScope, mountPath: string, query: string, limit?: number) =>
  searchEntries(database, scope, mountPath, queryLexemes(query), limit);

/** The paths of what an index serves, in their order. */
const servedPaths = async (scope: SnapshotScope) =>
  (await servedEntries(database, scope)).map((entry) => entry.path);

describe("migrations", () => {
  it("reports the schema as current after migrating, and migrating again is a no-op", async () => {
    // The newest migration in the journal, whichever that is by now.
    expect(await getSchemaStatus(database)).toEqual({
      current: true,
      expected: expect.stringMatching(/^\d{4}_[a-z0-9-]+$/),
    });
    await migrateDatabase(testDatabase.connectionString);
    expect((await getSchemaStatus(database)).current).toBe(true);
    expect(await database.ping()).toBe(true);
  });

  it("says nothing about an empty database whose server has all they need", () => {
    expect(testDatabase.notices).toEqual([]);
  });

  it("builds the index of a migration marked for it ahead of the migration, over one a build left unfinished", async () => {
    const db = drizzleOf(database);
    const indexOf = async () => {
      const found = await db.execute<{ valid: boolean; definition: string }>(
        sql`select indisvalid as valid, pg_get_indexdef(indexrelid) as definition from pg_index where indexrelid = to_regclass('index_entries_findable_idx')`,
      );
      return found.rows[0];
    };
    const made = await indexOf();
    expect(made?.valid).toBe(true);
    expect(made?.definition).toMatch(
      /\(snapshot_id\) WHERE \(visible AND \(search IS NOT NULL\)\)$/,
    );

    // The database as it was before the migration of the index, with entries in it, and with
    // what a concurrent build leaves behind when it is cut short: an index by that name which
    // nothing uses. A unique index over two entries of one kind is a build that fails.
    await readySnapshot([entry({ path: "docs/one.md" }), entry({ path: "docs/two.md" })]);
    // The record of the migration of the index goes, and of those after it, which are written
    // to run again.
    const journal = JSON.parse(
      readFileSync(new URL("../migrations/meta/_journal.json", import.meta.url), "utf8"),
    ) as { entries: { tag: string; when: number }[] };
    const indexed = journal.entries.find((item) => item.tag === "0029_findable-entries-index");
    expect(indexed).toBeDefined();
    await db.execute(
      sql`delete from drizzle.__drizzle_migrations where created_at >= ${indexed?.when ?? 0}`,
    );
    await db.execute(sql`drop index index_entries_findable_idx`);
    await expect(
      db.execute(
        sql`create unique index concurrently index_entries_findable_idx on index_entries (kind)`,
      ),
    ).rejects.toThrow();
    expect((await indexOf())?.valid).toBe(false);
    expect((await getSchemaStatus(database)).current).toBe(false);

    // The migration alone would find the name taken and leave it; the build ahead of it drops
    // what was left and makes the index the migration states.
    await migrateDatabase(testDatabase.connectionString);
    expect(await indexOf()).toEqual(made);
    expect((await getSchemaStatus(database)).current).toBe(true);
  });
});

describe("a statement that fails", () => {
  it("is told apart from the values it ran with", async () => {
    const path = "handbook/wages-2026.md";
    const failure: unknown = await drizzleOf(database)
      .execute(sql`select 1 from no_table_of_this_schema where path = ${path}`)
      .then(
        () => undefined,
        (error: unknown) => error,
      );

    // The error carries the value, which is why whoever writes it down asks for the statement.
    expect(String((failure as Error).message)).toContain(path);
    expect(failedStatementOf(failure)).toBe(
      "select 1 from no_table_of_this_schema where path = $1",
    );
    expect(String(((failure as Error).cause as Error).message)).toContain("does not exist");
  });

  it("is no other error", () => {
    expect(failedStatementOf(new Error("plain"))).toBeUndefined();
    expect(failedStatementOf({ query: "select 1", params: [] })).toBeUndefined();
    expect(failedStatementOf(undefined)).toBeUndefined();
  });
});

describe("repositories", () => {
  it("round-trips what the host reported", async () => {
    const alias = { host: "gh" as const, owner: "acme", repo: "skills" };
    const repository = hostRepository({ description: "Skills for every team." });
    expect(await findRepoByAlias(database, alias)).toBeUndefined();
    const saved = await saveRepository(database, alias, repository, T0);
    expect(await findRepoByAlias(database, alias)).toEqual({
      id: saved.id,
      accountId: saved.accountId,
      host: "gh",
      checkedAt: T0,
      repository,
    });
  });

  it("follows a rename: the same host id keeps its row and gains an alias", async () => {
    const repository = hostRepository();
    const before = await saveRepository(
      database,
      { host: "gh", owner: "acme", repo: "old-name" },
      repository,
      T0,
    );
    const after = await saveRepository(
      database,
      { host: "gh", owner: "acme", repo: "new-name" },
      { ...repository, name: "new-name" },
      minutes(5),
    );
    expect(after.id).toBe(before.id);
    const viaOld = await findRepoByAlias(database, { host: "gh", owner: "acme", repo: "old-name" });
    expect(viaOld?.repository.name).toBe("new-name");
    expect(viaOld?.checkedAt).toEqual(T0);
  });

  it("re-points a recycled name at the repository that owns it now", async () => {
    const alias = { host: "gh" as const, owner: "acme", repo: "recycled" };
    const first = await saveRepository(database, alias, hostRepository(), T0);
    const second = await saveRepository(database, alias, hostRepository(), minutes(1));
    expect(second.id).not.toBe(first.id);
    expect((await findRepoByAlias(database, alias))?.id).toBe(second.id);

    await deleteRepoAlias(database, alias);
    expect(await findRepoByAlias(database, alias)).toBeUndefined();
  });

  it("keeps that a repository is not public from an answer asked before it was said", async () => {
    const alias = { host: "gh" as const, owner: "acme", repo: "interleaved" };
    const repository = hostRepository();
    const visibility = async () => (await findRepoByAlias(database, alias))?.repository.visibility;
    await saveRepository(database, alias, repository, T0);

    // Asked at 2 minutes, the host says private, and that is written first. An answer asked at
    // 1 minute, while the repository was still public, lands after it: it is the older of the
    // two, and is answered with what is written down.
    await saveRepository(database, alias, { ...repository, visibility: "private" }, minutes(2));
    const late = await saveRepository(database, alias, repository, minutes(1));
    expect(late.repository.visibility).toBe("private");
    expect(await visibility()).toBe("private");

    // The same when the newer word closed it: what the host stopped showing to everyone.
    await saveRepository(database, alias, repository, minutes(3));
    expect(await visibility()).toBe("public");
    const repo = await findRepoByAlias(database, alias);
    await markRepositoryNotPublic(
      database,
      { accountId: repo?.accountId ?? "", repoId: repo?.id ?? "" },
      minutes(5),
    );
    await saveRepository(database, alias, repository, minutes(4));
    expect(await visibility()).not.toBe("public");

    // An answer asked after the newer word stands. And that it is not public stands whenever it
    // was asked: an answer that closes is never held back for its age.
    await saveRepository(database, alias, repository, minutes(6));
    expect(await visibility()).toBe("public");
    await saveRepository(database, alias, { ...repository, visibility: "private" }, minutes(5));
    expect(await visibility()).toBe("private");
  });

  it("caches refs per repository and account", async () => {
    const scope = await savedRepository(database);
    expect(await findCachedRef(database, scope, "")).toBeUndefined();
    await saveCachedRef(database, scope, "", "a".repeat(40), T0);
    await saveCachedRef(database, scope, "", "b".repeat(40), minutes(2));
    await saveCachedRef(database, scope, "release/1.2", "c".repeat(40), minutes(2));
    expect(await findCachedRef(database, scope, "")).toEqual({
      commitSha: "b".repeat(40),
      previousCommitSha: null,
      checkedAt: minutes(2),
    });
    const otherAccount = { ...scope, accountId: NO_ID };
    expect(await findCachedRef(database, otherAccount, "")).toBeUndefined();
  });

  it("notes refs that are nothing per repository and account, and forgets them (ADR-0155)", async () => {
    const scope = await savedRepository(database);
    const pinned = `commit:${"d".repeat(40)}`;
    expect(await findMissingRef(database, scope, "gone")).toBeUndefined();
    await saveMissingRef(database, scope, "gone", T0);
    await saveMissingRef(database, scope, "gone", minutes(2));
    await saveMissingRef(database, scope, "other", minutes(1));
    await saveMissingRef(database, scope, pinned, minutes(1));
    expect(await findMissingRef(database, scope, "gone")).toEqual(minutes(2));
    const otherAccount = { ...scope, accountId: NO_ID };
    expect(await findMissingRef(database, otherAccount, "gone")).toBeUndefined();

    // One, once the host answered for it after all; then every one, as a push ends them.
    await deleteMissingRefs(database, scope, "gone");
    expect(await findMissingRef(database, scope, "gone")).toBeUndefined();
    expect(await findMissingRef(database, scope, "other")).toEqual(minutes(1));
    await deleteMissingRefs(database, otherAccount);
    expect(await findMissingRef(database, scope, "other")).toEqual(minutes(1));
    await deleteMissingRefs(database, scope);
    expect(await findMissingRef(database, scope, "other")).toBeUndefined();
    expect(await findMissingRef(database, scope, pinned)).toBeUndefined();

    // What nothing believes any more is removed.
    await saveMissingRef(database, scope, "old", T0);
    await saveMissingRef(database, scope, "new", minutes(5));
    expect(await deleteStaleMissingRefs(database, minutes(1))).toBeGreaterThanOrEqual(1);
    expect(await findMissingRef(database, scope, "old")).toBeUndefined();
    expect(await findMissingRef(database, scope, "new")).toEqual(minutes(5));
  });

  it("remembers the commit a ref moves away from when that commit has an index (ADR-0068)", async () => {
    const scope = await savedRepository(database);
    const [a, b, c] = ["a".repeat(40), "b".repeat(40), "c".repeat(40)];
    await saveCachedRef(database, scope, "main", a, T0);
    // Away from a commit that was never indexed: nothing that could answer in its place.
    expect(
      (await saveCachedRef(database, scope, "main", b, minutes(1))).previousCommitSha,
    ).toBeNull();
    await ensureSnapshot(database, scope, b, 1, minutes(1));
    await drizzleOf(database)
      .update(snapshots)
      .set({ indexVersion: 1 })
      .where(eq(snapshots.commitSha, b));
    expect((await saveCachedRef(database, scope, "main", c, minutes(2))).previousCommitSha).toBe(b);
    // Away from a commit that has no index, the one remembered stays; the same commit again changes nothing.
    expect((await saveCachedRef(database, scope, "main", a, minutes(3))).previousCommitSha).toBe(b);
    expect((await saveCachedRef(database, scope, "main", a, minutes(4))).previousCommitSha).toBe(b);
    expect(await findCachedRef(database, scope, "main")).toEqual({
      commitSha: a,
      previousCommitSha: b,
      checkedAt: minutes(4),
    });
  });

  it("is found by the host's id, alone or with the others of its account", async () => {
    const owner = { hostAccountId: "77001", login: "Events", kind: "organization" } as const;
    const closed = { owner, hostRepoId: "77101", visibility: "private" } as const;
    const first = await savedRepository(database, { repo: "open" }, { owner });
    const second = await savedRepository(database, { repo: "closed" }, closed);
    expect(await findRepoByHostId(database, { host: "gh", hostRepoId: "77101" })).toEqual({
      repoId: second.repoId,
      accountId: second.accountId,
      visibility: "private",
    });
    expect(
      await findRepoByHostId(database, { host: "gh", hostRepoId: "no-such-id" }),
    ).toBeUndefined();
    const all = await listReposOfHostAccount(database, { host: "gh", hostAccountId: "77001" });
    expect(all.map((repo) => [repo.repoId, repo.visibility]).sort()).toEqual(
      [
        [first.repoId, "public"],
        [second.repoId, "private"],
      ].sort(),
    );
    expect(await listReposOfHostAccount(database, { host: "gh", hostAccountId: "77002" })).toEqual(
      [],
    );
  });

  it("makes what is believed about its names and refs due, and never fresher than it was", async () => {
    const alias = { host: "gh", owner: "acme", repo: "due" } as const;
    const repo = await saveRepository(database, alias, hostRepository(), minutes(10));
    const scope = { accountId: repo.accountId, repoId: repo.id };
    await saveRepository(database, { ...alias, repo: "due-older" }, repo.repository, minutes(2));
    await saveCachedRef(database, scope, "", "a".repeat(40), minutes(10));
    await saveCachedRef(database, scope, "v1", "b".repeat(40), minutes(2));

    await expireRepoAliases(database, scope, minutes(5));
    await expireRepoRefs(database, scope, minutes(5));
    // Confirmed after that instant: counted as confirmed then. Confirmed before: left as it was.
    expect((await findRepoByAlias(database, alias))?.checkedAt).toEqual(minutes(5));
    expect((await findRepoByAlias(database, { ...alias, repo: "due-older" }))?.checkedAt).toEqual(
      minutes(2),
    );
    expect(await findCachedRef(database, scope, "")).toEqual({
      commitSha: "a".repeat(40),
      previousCommitSha: null,
      checkedAt: minutes(5),
    });
    expect((await findCachedRef(database, scope, "v1"))?.checkedAt).toEqual(minutes(2));
    // Another account's scope names no ref of this repository.
    await expireRepoRefs(database, { ...scope, accountId: NO_ID }, minutes(1));
    expect((await findCachedRef(database, scope, ""))?.checkedAt).toEqual(minutes(5));
  });

  it("notes a name that is nothing to the public, once per name, until the note is stale", async () => {
    const alias = { host: "gh", owner: "acme", repo: "nothing-here" } as const;
    expect(await findMissingRepo(database, alias)).toBeUndefined();
    await saveMissingRepo(database, alias, T0);
    await saveMissingRepo(database, alias, minutes(2));
    await saveMissingRepo(database, { ...alias, repo: "nor-here" }, T0);
    expect(await findMissingRepo(database, alias)).toEqual(minutes(2));
    expect(await findMissingRepo(database, { ...alias, owner: "other" })).toBeUndefined();

    expect(await deleteStaleMissingRepos(database, minutes(1))).toBe(1);
    expect(await findMissingRepo(database, { ...alias, repo: "nor-here" })).toBeUndefined();
    expect(await findMissingRepo(database, alias)).toEqual(minutes(2));

    // A pack published under the name is asked for at the next request, and no other name is.
    await deleteMissingRepo(database, { ...alias, owner: "other" });
    expect(await findMissingRepo(database, alias)).toEqual(minutes(2));
    await deleteMissingRepo(database, alias);
    expect(await findMissingRepo(database, alias)).toBeUndefined();
  });

  it("tells the refs that move from a commit that is pinned, and forgets one of them at a time", async () => {
    const scope = await savedRepository(database);
    const other = await savedRepository(database);
    const pinned = `commit:${"c".repeat(40)}`;
    for (const [ref, at] of [
      ["", 1],
      ["v1", 3],
      ["main", 2],
      [pinned, 4],
    ] as const) {
      await saveCachedRef(database, scope, ref, "c".repeat(40), minutes(at));
    }
    await saveCachedRef(database, other, "v1", "d".repeat(40), minutes(1));
    const moving = async (limit = 10) =>
      (await listMovingRefs(database, scope, limit)).map(({ ref }) => ref);
    expect(await moving()).toEqual(["v1", "main", ""]);
    expect(await moving(2)).toEqual(["v1", "main"]);
    const stranger = { ...scope, accountId: NO_ID };
    expect(await listMovingRefs(database, stranger, 10)).toEqual([]);

    // A push says where to look: at every ref that moves, of this repository.
    await announceRepoRefs(database, stranger, minutes(8));
    await announceRepoRefs(database, scope, minutes(9));
    const announced = await drizzleOf(database)
      .select({ repoId: repoRefs.repoId, ref: repoRefs.ref, at: repoRefs.announcedAt })
      .from(repoRefs)
      .where(isNotNull(repoRefs.announcedAt))
      .orderBy(repoRefs.ref);
    expect(announced).toEqual(
      ["", "main", "v1"].map((ref) => ({ repoId: scope.repoId, ref, at: minutes(9) })),
    );

    // A branch that was deleted: its own row, and only where the repository is the account's.
    expect(await deleteCachedRef(database, stranger, "v1")).toBe(false);
    expect(await deleteCachedRef(database, scope, "v1")).toBe(true);
    expect(await deleteCachedRef(database, scope, "v1")).toBe(false);
    expect(await moving()).toEqual(["main", ""]);
    expect(await findCachedRef(database, other, "v1")).toBeDefined();
  });

  it("gives the state of the index of every pack of a host, at the commit it is at now", async () => {
    // The host `local`, which no other test of the file names.
    const pack = (repo: string, host: "local" | "gh" = "local") =>
      savedRepository(database, { host, owner: "harbour", repo });
    const [old, current] = ["a".repeat(40), "b".repeat(40)];
    const moved = await pack("moved");
    await indexCommit(database, moved, old, []);
    await saveCachedRef(database, moved, "", current, T0);
    const waiting = await ensureSnapshot(database, moved, current, 1, T0);
    const ready = await pack("ready");
    await indexCommit(database, ready, current, []);
    await saveCachedRef(database, ready, "", current, T0);
    // One nobody asked for yet has no index, and one of another host is not asked about.
    await saveCachedRef(database, await pack("unasked"), "", current, T0);
    const elsewhere = await pack("elsewhere", "gh");
    await indexCommit(database, elsewhere, current, []);
    await saveCachedRef(database, elsewhere, "", current, T0);

    const states = async () =>
      (await listAliasIndexStates(database, "local")).sort((a, b) => (a.name < b.name ? -1 : 1));
    const state = (name: string, status: string, errorCode: string | null = null) => ({
      owner: "harbour",
      name,
      status,
      errorCode,
    });
    expect(await states()).toEqual([state("moved", "pending"), state("ready", "ready")]);
    const failing = { ...moved, snapshotId: waiting.id };
    await claimSnapshot(database, failing, "builder", T0, 60_000);
    await failSnapshot(database, failing, "builder", {
      errorCode: "host_unavailable",
      now: minutes(1),
      retryAt: minutes(5),
    });
    expect(await states()).toEqual([
      state("moved", "failed", "host_unavailable"),
      state("ready", "ready"),
    ]);
    expect((await listAliasNamesOfHost(database, "local", 10)).sort()).toEqual([
      "harbour/moved",
      "harbour/ready",
      "harbour/unasked",
    ]);
    expect(await listAliasNamesOfHost(database, "local", 2)).toHaveLength(2);
  });
});

describe("snapshot lifecycle", () => {
  async function pendingSnapshot(): Promise<SnapshotScope> {
    const repo = await savedRepository(database);
    const first = await ensureSnapshot(database, repo, "d".repeat(40), 1, T0);
    const again = await ensureSnapshot(database, repo, "d".repeat(40), 1, T0);
    expect(again.id).toBe(first.id);
    expect(first).toMatchObject({ status: "pending", attempts: 0, truncated: false });
    return { accountId: repo.accountId, snapshotId: first.id };
  }

  it("lets exactly one claimant in, until the lease runs out", async () => {
    const scope = await pendingSnapshot();
    const claims = await Promise.all(
      Array.from({ length: 5 }, (_, i) => claimSnapshot(database, scope, `p${i}`, T0, 60_000)),
    );
    expect(claims.filter((claim) => claim !== undefined)).toHaveLength(1);
    const winner = `p${claims.findIndex((claim) => claim !== undefined)}`;

    expect(await claimSnapshot(database, scope, "late", minutes(0.5), 60_000)).toBeUndefined();
    expect(await renewSnapshotLease(database, scope, winner, minutes(0.5), 60_000)).toBe(true);
    expect(await claimSnapshot(database, scope, "late", minutes(1.2), 60_000)).toBeUndefined();

    const takeover = await claimSnapshot(database, scope, "late", minutes(2), 60_000);
    expect(takeover).toMatchObject({ status: "indexing", attempts: 2 });
  });

  it("keeps a holder whose lease ran out from touching what its successor holds", async () => {
    const scope = await pendingSnapshot();
    expect(await claimSnapshot(database, scope, "first", T0, 60_000)).toBeDefined();
    expect(await claimSnapshot(database, scope, "second", minutes(2), 60_000)).toMatchObject({
      status: "indexing",
      attempts: 2,
    });
    // The first holder, back from a long pause, can neither extend, finish, fail nor release it.
    expect(await renewSnapshotLease(database, scope, "first", minutes(2), 60_000)).toBe(false);
    expect(await writeSnapshotIndex(database, scope, "first", indexOf(), minutes(2))).toBe(false);
    await failSnapshot(database, scope, "first", {
      errorCode: "indexer.failed",
      retryAt: minutes(9),
      now: minutes(2),
    });
    await releaseSnapshot(database, scope, "first", minutes(2));
    expect(await getSnapshot(database, scope)).toMatchObject({ status: "indexing", attempts: 2 });
    expect(await renewSnapshotLease(database, scope, "second", minutes(2), 60_000)).toBe(true);
    expect(await writeSnapshotIndex(database, scope, "second", indexOf(), minutes(3))).toBe(true);
    expect(await getSnapshot(database, scope)).toMatchObject({ status: "ready", attempts: 2 });
  });

  it("hands a released snapshot to the next claimant", async () => {
    const scope = await pendingSnapshot();
    await claimSnapshot(database, scope, "first", T0, 60_000);
    await releaseSnapshot(database, scope, "first", T0);
    expect((await getSnapshot(database, scope))?.status).toBe("pending");
    expect(await claimSnapshot(database, scope, "second", T0, 60_000)).toBeDefined();
  });

  it("retries a failed snapshot only when it is due", async () => {
    const scope = await pendingSnapshot();
    await claimSnapshot(database, scope, "first", T0, 60_000);
    await failSnapshot(database, scope, "first", {
      errorCode: "git_host.rate_limited",
      retryAt: minutes(10),
      now: T0,
    });
    expect(await getSnapshot(database, scope)).toMatchObject({
      status: "failed",
      errorCode: "git_host.rate_limited",
      retryAt: minutes(10),
    });
    expect(await claimSnapshot(database, scope, "second", minutes(9), 60_000)).toBeUndefined();
    expect(await claimSnapshot(database, scope, "second", minutes(10), 60_000)).toMatchObject({
      status: "indexing",
      errorCode: null,
    });
  });

  it("leaves a failure no retry mends alone until the reading rules are newer", async () => {
    const repo = await savedRepository(
      database,
      { owner: "acme", repo: "settled-failure" },
      { name: "settled-failure" },
    );
    const commit = "f".repeat(40);
    await saveCachedRef(database, repo, "", commit, T0);
    const created = await ensureSnapshot(database, repo, commit, 1, T0);
    const scope = { accountId: repo.accountId, snapshotId: created.id };
    await claimSnapshot(database, scope, "first", T0, 60_000);
    await failSnapshot(database, scope, "first", {
      errorCode: "indexer.tree_truncated",
      permanentUnder: 1,
      now: T0,
    });
    expect(await getSnapshot(database, scope)).toMatchObject({
      status: "failed",
      errorCode: "indexer.tree_truncated",
      retryAt: null,
      failedIndexVersion: 1,
    });
    // However long after, under the same rules: not claimed, not sent back, not due ahead.
    const later = minutes(7 * 24 * 60);
    expect(await claimSnapshot(database, scope, "second", later, 60_000)).toBeUndefined();
    expect(await ensureSnapshot(database, repo, commit, 1, later)).toMatchObject({
      status: "failed",
    });
    const ahead = (indexVersion: number) =>
      listRepositoriesToIndexAhead(database, {
        now: later,
        staleBefore: T0,
        indexVersion,
        listed: ["/gh/acme/settled-failure"],
        everyPack: false,
        limit: 1000,
      }).then((rows) => rows.map((row) => row.repoId));
    const left = (indexVersion: number) =>
      countRepositoriesToIndex(database, {
        indexVersion,
        listed: ["/gh/acme/settled-failure"],
        everyPack: false,
      });
    expect(await ahead(1)).not.toContain(repo.repoId);
    expect(await ahead(2)).toContain(repo.repoId);
    const settled = await left(1);
    expect(await left(2)).toBeGreaterThan(settled);

    // Newer rules: back to pending, for whoever asks next to claim.
    expect(await ensureSnapshot(database, repo, commit, 2, later)).toMatchObject({
      status: "pending",
      errorCode: null,
      failedIndexVersion: null,
    });
    expect(await claimSnapshot(database, scope, "second", later, 60_000)).toMatchObject({
      status: "indexing",
    });
  });

  it("is neither claimed nor read by another account", async () => {
    const stranger = { ...(await pendingSnapshot()), accountId: NO_ID };
    expect(await claimSnapshot(database, stranger, "stranger", T0, 60_000)).toBeUndefined();
    expect(await getSnapshot(database, stranger)).toBeUndefined();
  });

  it("records what an index came to, and is claimed by nobody once it is ready", async () => {
    const scope = await pendingSnapshot();
    await claimSnapshot(database, scope, "first", T0, 60_000);
    const diagnostics = [{ path: "skills/x/SKILL.md", code: "invalid_name", message: "bad" }];
    await writeSnapshotIndex(
      database,
      scope,
      "first",
      indexOf([entry({ path: "a.md" })], { truncated: true, diagnostics }),
      T0,
    );
    expect(await getSnapshot(database, scope)).toMatchObject({
      status: "ready",
      truncated: true,
      indexVersion: 1,
    });
    expect(await getSnapshotDiagnostics(database, scope)).toEqual(diagnostics);
    expect(await servedPaths(scope)).toEqual(["a.md"]);
    expect(await claimSnapshot(database, scope, "second", minutes(60), 60_000)).toBeUndefined();
  });

  it("is written only where the bodies it was read from are stored", async () => {
    const store = createBlobStore(database);
    const [read, other] = ["lifecycle-read", "lifecycle-other"];
    const index = indexOf([
      // Read whole, which is what a digest says: its body has to be there for whoever reads it.
      entry({ path: "a.md", blobSha: read, digest: "a".repeat(64) }),
      entry({ path: "b.md", blobSha: other, digest: "b".repeat(64) }),
      // Listed and never fetched: nothing was stored of it.
      entry({ path: "c.pdf", kind: "other", blobSha: "lifecycle-unread", searchable: false }),
    ]);
    await store.write(read, new TextEncoder().encode("# A\n"));
    await store.write(other, new TextEncoder().encode("# B\n"));
    const scope = await pendingSnapshot();
    await claimSnapshot(database, scope, "first", T0, 60_000);

    // The last index that named a body goes while this one is written: the write waits for it,
    // finds the body gone, and leaves everything as it was, the claim with it.
    await expect(
      overlapping(
        database,
        (tx) => deleteUnreferencedBodies(tx, [read]),
        () => writeSnapshotIndex(database, scope, "first", index, T0),
      ),
    ).rejects.toMatchObject({ code: BODY_GONE });
    expect(await getSnapshot(database, scope)).toMatchObject({ status: "indexing", attempts: 1 });
    expect(await servedPaths(scope)).toEqual([]);

    await store.write(read, new TextEncoder().encode("# A\n"));
    expect(await writeSnapshotIndex(database, scope, "first", index, T0)).toBe(true);
    expect(await servedPaths(scope)).toEqual(["a.md", "b.md", "c.pdf"]);
  });

  it("waits for a removal of bodies longer than for any other lock", async () => {
    const read = "lifecycle-patient";
    await createBlobStore(database).write(read, new TextEncoder().encode("# A\n"));
    const scope = await pendingSnapshot();
    await claimSnapshot(database, scope, "first", T0, 60_000);
    const index = indexOf([entry({ path: "a.md", blobSha: read, digest: "a".repeat(64) })]);

    // One connection, which gives up on a lock and on a statement sooner than the removal ends.
    const { connectionString } = testDatabase;
    const hasty = createDatabase({ connectionString, maxConnections: 1 });
    try {
      await drizzleOf(hasty).execute(sql`set lock_timeout = '50ms'`);
      await drizzleOf(hasty).execute(sql`set statement_timeout = '1s'`);
      const { written } = await drizzleOf(database).transaction(async (tx) => {
        await deleteUnreferencedBodies(tx, ["lifecycle-removed"]);
        const writing = writeSnapshotIndex(hasty, scope, "first", index, T0);
        // Read below, once the removal is over: a refusal before that is not one nobody handles.
        writing.catch(() => {});
        await tx.execute(sql`select pg_sleep(1.3)`);
        return { written: writing };
      });
      expect(await written).toBe(true);
    } finally {
      await hasty.close();
    }
    expect(await servedPaths(scope)).toEqual(["a.md"]);
  });

  it("sends an index that older reading rules built back for a rebuild", async () => {
    const scope = await savedRepository(database);
    const commit = "e".repeat(40);
    const snapshot = await indexCommit(database, scope, commit, [], { version: 1 });
    expect(await ensureSnapshot(database, scope, commit, 1, T0)).toMatchObject({
      status: "ready",
      indexVersion: 1,
    });

    // Newer rules: back to pending, for whoever asks next to claim.
    expect(await ensureSnapshot(database, scope, commit, 2, minutes(1))).toMatchObject({
      status: "pending",
      indexVersion: 1,
    });
    expect(await claimSnapshot(database, snapshot, "newer", minutes(1), 60_000)).toMatchObject({
      status: "indexing",
      attempts: 2,
    });
    await writeSnapshotIndex(database, snapshot, "newer", indexOf([], { version: 2 }), minutes(1));
    // Older rules never undo a newer index.
    expect(await ensureSnapshot(database, scope, commit, 1, minutes(2))).toMatchObject({
      status: "ready",
      indexVersion: 2,
    });
  });

  it("asks before it makes a row or sends one back, says which, and writes nothing where that is refused", async () => {
    const scope = await savedRepository(database);
    const commit = "f".repeat(40);
    const asked: string[] = [];
    const starts = async (what: string): Promise<void> => {
      asked.push(what);
    };
    const refuses = async (): Promise<void> => {
      throw new Error("not now");
    };

    // A commit nobody asked for: refused, there is no row; allowed, there is one.
    await expect(ensureSnapshot(database, scope, commit, 1, T0, refuses)).rejects.toThrow(
      "not now",
    );
    expect(await findSnapshotOfCommit(database, scope, commit)).toBeUndefined();
    const made = await ensureSnapshot(database, scope, commit, 1, T0, starts);
    expect(made).toMatchObject({ status: "pending" });
    expect(asked).toEqual(["new"]);

    // A row that is there and current is read: nothing is asked, whatever state it is in.
    expect((await ensureSnapshot(database, scope, commit, 1, T0, refuses)).id).toBe(made.id);
    await indexCommit(database, scope, commit, []);
    expect(await ensureSnapshot(database, scope, commit, 1, T0, refuses)).toMatchObject({
      status: "ready",
    });
    expect(asked).toEqual(["new"]);

    // Newer rules send it back: refused, it stays as it was built; allowed, it is pending.
    await expect(ensureSnapshot(database, scope, commit, 2, minutes(1), refuses)).rejects.toThrow(
      "not now",
    );
    expect(await findSnapshotOfCommit(database, scope, commit)).toMatchObject({
      status: "ready",
      indexVersion: 1,
    });
    expect(await ensureSnapshot(database, scope, commit, 2, minutes(1), starts)).toMatchObject({
      status: "pending",
    });
    // The index that is there is built again in its place: no index more than there was.
    expect(asked).toEqual(["new", "rebuild"]);
  });

  it("gives a commit whose index went while it was asked for a row of its own again", async () => {
    const scope = await savedRepository(database);
    const commit = "f".repeat(40);
    const { snapshotId } = await indexCommit(database, scope, commit, []);
    // Newer rules send it back, and meanwhile it is removed, as one over what is kept is.
    const asked: string[] = [];
    const goes = async (what: string): Promise<void> => {
      asked.push(what);
      await drizzleOf(database).delete(snapshots).where(eq(snapshots.id, snapshotId));
    };
    const made = await ensureSnapshot(database, scope, commit, 2, minutes(1), goes);
    expect(made).toMatchObject({ status: "pending", attempts: 0 });
    expect(made.id).not.toBe(snapshotId);
    // It has no index any more, which is what is asked about: there will be one more than there is.
    expect(asked).toEqual(["rebuild", "new"]);
  });
});

describe("search", () => {
  let scope: SnapshotScope;

  beforeAll(async () => {
    scope = await readySnapshot(
      [
        entry({
          path: "skills/release-notes/SKILL.md",
          kind: "skill",
          blobSha: "body-release",
          skillDir: "skills/release-notes",
          name: "release-notes",
          description: "Drafts release notes from merged changes.",
          frontMatter: { metadata: { author: "acme" }, warnings: [] },
        }),
        entry({
          path: "skills/release-notes/references/style.md",
          blobSha: "body-style",
          skillDir: "skills/release-notes",
          title: "Style guide",
        }),
        entry({
          path: "skills/release-notes/scripts/collect.sh",
          kind: "other",
          skillDir: "skills/release-notes",
          searchable: false,
        }),
        entry({
          path: "skills/incident-review/SKILL.md",
          kind: "skill",
          blobSha: "body-incident",
          skillDir: "skills/incident-review",
          name: "Incident-Review",
          description: "Guides a blameless incident review.",
        }),
        entry({ path: "docs/releasing.md", blobSha: "body-doc", title: "How we release" }),
        entry({ path: "docs_extra/100%_notes.md", blobSha: "body-percent", title: "Percent" }),
      ],
      {
        "body-release": "Collect the merged changes. Group them for the reader.",
        "body-style": "Lead with the benefit. Keep each release entry to one sentence.",
        "body-incident": "Build the timeline first. Ask what made sense at the time.",
        "body-doc": "Releasing happens every week. The release captain drafts the notes.",
        "body-percent": "Unrelated text about percentages.",
      },
    );
  });

  it("matches on any word, ranks by the words alone and stems words", async () => {
    const results = await search(scope, "", "how do I write release notes", 10);
    expect(results.map((result) => result.path)).toEqual([
      "skills/release-notes/SKILL.md",
      "docs/releasing.md",
      "skills/release-notes/references/style.md",
      // Only its file name matches ("notes"), so it comes last.
      "docs_extra/100%_notes.md",
    ]);
    expect(results[0]).toMatchObject({
      kind: "skill",
      name: "release-notes",
      frontMatter: { metadata: { author: "acme" }, warnings: [] },
    });
  });

  it("searches bodies, not only metadata", async () => {
    const results = await search(scope, "", "timeline", 10);
    expect(results.map((result) => result.path)).toEqual(["skills/incident-review/SKILL.md"]);
  });

  it("stores the vector it is given, and searches nothing of the body beyond it", async () => {
    const canonical = await readySnapshot(
      [
        entry({
          path: "skills/compose/SKILL.md",
          kind: "skill",
          blobSha: "body-search-override",
          name: "compose",
          description: "Practical copper guidance.",
          search: "'compos':1A 'copper':3B 'practic':2B 'storyboard':5",
        }),
        entry({
          path: "docs/empty.md",
          blobSha: "body-empty-override",
          search: "",
        }),
      ],
      {
        "body-search-override": "Presentationonlyquartz is a translated label.",
        "body-empty-override": "Presentationonlyquartz must not enter the search vector.",
      },
    );
    for (const query of ["compose", "copper", "storyboard"])
      expect((await search(canonical, "", query)).map((row) => row.path)).toEqual([
        "skills/compose/SKILL.md",
      ]);
    expect(await search(canonical, "", "presentationonlyquartz")).toEqual([]);
    expect(await createBlobStore(database).read("body-search-override")).toContain(
      "Presentationonlyquartz",
    );
  });

  it("stays inside the mounted path and takes the path literally", async () => {
    const inSkills = await search(scope, "skills", "release", 10);
    expect(inSkills.every((result) => result.path.startsWith("skills/"))).toBe(true);
    expect(inSkills.length).toBeGreaterThan(0);

    // "docs" must not match "docs_extra", and "%" and "_" are not wildcards.
    const under = async (mountPath: string) =>
      (await search(scope, mountPath, "notes", 10)).map((result) => result.path);
    expect(await under("docs")).toEqual(["docs/releasing.md"]);
    expect(await under("docs_extra")).toEqual(["docs_extra/100%_notes.md"]);
    expect(await under("doc%")).toEqual([]);
    expect(await under("docs_extr_")).toEqual([]);
  });

  it("returns nothing for queries without usable words, and survives hostile ones", async () => {
    for (const query of ["the and of", "", "   ", "!!! ((( &&& |||", "'; drop table blobs; --"]) {
      expect(await search(scope, "", query, 10)).toEqual([]);
    }
    const noisy = await search(scope, "", "release & | ! ( ) : * <-> '", 10);
    expect(noisy.length).toBeGreaterThan(0);
    expect(await createBlobStore(database).read("body-doc")).toContain("Releasing");
  });

  it("honors the limit", async () => {
    expect(await search(scope, "", "release", 1)).toHaveLength(1);
  });

  it("counts how many entries hold each word, and ranks with the weights made of it (ADR-0069)", async () => {
    // The common word in two short documents, the rare one in a longer document.
    const weighed = await readySnapshot(
      [entry({ path: "codes/a.md" }), entry({ path: "codes/b.md" }), entry({ path: "codes/c.md" })],
      {
        "sha-codes/a.md": "VDS",
        "sha-codes/b.md": "4205 standard list",
        "sha-codes/c.md": "VDS other",
      },
    );
    const lexemes = queryLexemes("VDS 4205");
    expect(await countLexemes(database, weighed, "", lexemes)).toEqual({
      total: 3,
      counts: [2, 1],
    });
    expect(await countLexemes(database, weighed, "codes", [])).toEqual({ total: 3, counts: [] });
    expect(await countLexemes(database, weighed, "elsewhere", lexemes)).toEqual({
      total: 0,
      counts: [0, 0],
    });
    // Every word the same, the shorter documents win; weighed, the one with the rare word does.
    const plain = await searchEntries(database, weighed, "", lexemes);
    expect(plain.map((row) => row.path)).toEqual(["codes/a.md", "codes/c.md", "codes/b.md"]);
    const { total, counts } = await countLexemes(database, weighed, "", lexemes);
    const ranked = await searchEntries(
      database,
      weighed,
      "",
      lexemes,
      undefined,
      queryWeights(total, counts),
    );
    expect(ranked.map((row) => row.path)).toEqual(["codes/b.md", "codes/a.md", "codes/c.md"]);
  });

  it("does not show another account the entries", async () => {
    const stranger = { ...scope, accountId: NO_ID };
    expect(await search(stranger, "", "release", 10)).toEqual([]);
    expect(await servedPaths(stranger)).toEqual([]);
  });
});

describe("the index store", () => {
  it("gives the served entries as the indexer wrote them, to the account they are of", async () => {
    const skill = entry({
      path: "tides/SKILL.md",
      kind: "skill",
      skillDir: "tides",
      name: "tides",
      title: "Tides",
      description: "Reads the tides.",
      frontMatter: { metadata: { author: "acme" }, warnings: ["one"] },
      digest: "d".repeat(64),
      servedSize: 120,
      listed: true,
      licenseKind: "restrictive",
    });
    const document = entry({ path: "docs/tides.md", title: "The tide tables" });
    const scope = await readySnapshot(
      [
        skill,
        document,
        entry({ path: "drafts/tides.md", title: "Tides, withheld", visible: false }),
      ],
      { [skill.blobSha]: "# Tides\n" },
    );
    const written = [{ ...document, listed: false }, skill];
    const store = createIndexStore(database, scope);
    expect(await store.entries()).toEqual(written);
    const found = await store.search(ROOT_PATH, queryLexemes("tides"));
    expect(new Set(found.map(({ path }) => path))).toEqual(new Set([skill.path, document.path]));
    expect(found.find(({ path }) => path === skill.path)).toEqual(skill);
    expect(await store.frequencies?.(ROOT_PATH, queryLexemes("tides"))).toEqual({
      total: 2,
      counts: [2],
    });

    const stranger = createIndexStore(database, { ...scope, accountId: NO_ID });
    expect(await stranger.entries()).toEqual([]);
    expect(await stranger.search(ROOT_PATH, queryLexemes("tides"))).toEqual([]);
    expect(await stranger.diagnostics()).toEqual([]);
  });

  it("says what a snapshot holds about licenses: its skills and manifests, of what is served", async () => {
    const reserved: LicenseFact = {
      kind: "restrictive",
      name: "All rights reserved",
      source: "tides/LICENSE" as RepoPath,
    };
    const manifest = (path: string, license?: string) =>
      entry({
        path,
        kind: "manifest",
        searchable: false,
        frontMatter: { metadata: {}, warnings: [], ...(license === undefined ? {} : { license }) },
      });
    const skill = (skillDir: string, licenseFact?: LicenseFact, visible = true) =>
      entry({
        path: skillDir === "" ? "SKILL.md" : `${skillDir}/SKILL.md`,
        kind: "skill",
        skillDir,
        name: "tides",
        visible,
        frontMatter: {
          metadata: {},
          warnings: [],
          license: "MIT",
          ...(licenseFact === undefined ? {} : { licenseFact }),
        },
      });
    const scope = await readySnapshot([
      manifest("SKILLCDN.md"),
      manifest("handbook/SKILLCDN.md", "CC-BY-4.0"),
      manifest("drafts/SKILLCDN.md", "Proprietary"),
      skill("tides", reserved),
      skill("", undefined),
      skill("drafts/tides", reserved, false),
      entry({ path: "handbook/tides.md", frontMatter: { metadata: {}, warnings: [] } }),
      entry({ path: "tides/LICENSE", kind: "other", searchable: false }),
    ]);
    // The skill under `drafts` is one the root manifest leaves out: nothing is served of it.
    expect(await licensedEntries(database, scope)).toEqual([
      { path: "SKILL.md", kind: "skill", skillDir: "", license: "MIT" },
      { path: "SKILLCDN.md", kind: "manifest" },
      { path: "drafts/SKILLCDN.md", kind: "manifest", license: "Proprietary" },
      { path: "handbook/SKILLCDN.md", kind: "manifest", license: "CC-BY-4.0" },
      {
        path: "tides/SKILL.md",
        kind: "skill",
        skillDir: "tides",
        license: "MIT",
        licenseFact: reserved,
      },
    ]);
    expect(await licensedEntries(database, { ...scope, accountId: NO_ID })).toEqual([]);
  });
});

describe("a repository manifest", () => {
  let scope: SnapshotScope;

  beforeAll(async () => {
    scope = await readySnapshot(
      [
        entry({
          path: "SKILLCDN.md",
          kind: "manifest",
          blobSha: "body-manifest",
          name: "Acme playbooks",
          description: "The playbooks every Acme team runs.",
          frontMatter: { metadata: {}, warnings: [], documents: ["docs"] },
          searchable: false,
        }),
        entry({
          path: "packages/a/SKILLCDN.md",
          kind: "manifest",
          blobSha: "body-manifest-a",
          description: "Package a.",
          frontMatter: { metadata: {}, warnings: [], documents: [] },
          searchable: false,
        }),
        entry({
          path: "skills/release-notes/SKILL.md",
          kind: "skill",
          blobSha: "body-release",
          skillDir: "skills/release-notes",
          name: "release-notes",
          description: "Drafts release notes.",
        }),
        entry({ path: "docs/releasing.md", blobSha: "body-doc", title: "How we release" }),
        entry({ path: "README.md", blobSha: "body-readme", title: "Readme", visible: false }),
        entry({ path: "scripts/check.mjs", kind: "other", searchable: false, visible: false }),
      ],
      {
        "body-release": "Collect the merged changes.",
        "body-doc": "Releasing happens every week.",
        "body-readme": "Releasing is described in the readme too.",
      },
    );
  });

  it("keeps what it leaves out away from every query", async () => {
    // README.md says "releasing" too, and is left out. The document is named for the word and
    // the skill only says it: the words rank a skill as they rank a document (ADR-0095).
    expect((await search(scope, "", "releasing", 10)).map((r) => r.path)).toEqual([
      "docs/releasing.md",
      "skills/release-notes/SKILL.md",
    ]);
    // The manifest itself is served, though no search returns it.
    expect(await servedPaths(scope)).toEqual([
      "SKILLCDN.md",
      "docs/releasing.md",
      "packages/a/SKILLCDN.md",
      "skills/release-notes/SKILL.md",
    ]);
  });
});

describe("blob store", () => {
  const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

  it("stores bytes by hash, idempotently, and reports what is missing", async () => {
    const store = createBlobStore(database);
    expect(await store.read("missing-hash")).toBeUndefined();
    expect(await store.readBytes("missing-hash")).toBeUndefined();
    await store.write("hash-1", encode("first body with unicode: 한글 ✓"));
    await store.write("hash-1", encode("a second write must not replace the first"));
    expect(await store.read("hash-1")).toBe("first body with unicode: 한글 ✓");
    expect(await store.readBytes("hash-1")).toEqual(encode("first body with unicode: 한글 ✓"));
    expect(await store.missing(["hash-1", "hash-2", "hash-2", "hash-3"])).toEqual(
      new Set(["hash-2", "hash-3"]),
    );
    expect(await store.missing([])).toEqual(new Set());
  });

  it("keeps bytes that are not text, and reads them as no text at all", async () => {
    const store = createBlobStore(database);
    const binary = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe]);
    await store.write("hash-binary", binary);
    expect(await store.readBytes("hash-binary")).toEqual(binary);
    expect(await store.read("hash-binary")).toBeUndefined();
  });

  it("removes the bodies no index names a page at a time, in their order, and none stored lately", async () => {
    const store = createBlobStore(database);
    // Hashes after every other the file stores, so that a page holds these alone.
    const stray = ["z-stray-1", "z-stray-3", "z-stray-4"];
    const named = "z-stray-2";
    for (const sha of [...stray, named]) {
      await store.write(sha, encode(sha));
    }
    await readySnapshot([entry({ path: "a.md", blobSha: named })]);
    const page = { limit: 2, before: new Date(Date.now() + 60_000) };

    // Stored since: the indexing that stored them may be under way.
    expect(
      await deleteStrayBodies(database, { after: "z", limit: 10, before: new Date(0) }),
    ).toEqual({ blobs: 0, next: undefined });
    const first = await deleteStrayBodies(database, { ...page, after: "z" });
    expect(first).toEqual({ blobs: 1, next: named });
    const second = await deleteStrayBodies(database, { ...page, after: first.next ?? "" });
    expect(second).toEqual({ blobs: 2, next: "z-stray-4" });
    expect(await deleteStrayBodies(database, { ...page, after: second.next ?? "" })).toEqual({
      blobs: 0,
      next: undefined,
    });
    expect(await store.missing([...stray, named])).toEqual(new Set(stray));
  });

  it("reads a row from before bytes were stored, counts it as missing, and fills it in", async () => {
    const store = createBlobStore(database);
    await drizzleOf(database)
      .insert(blobs)
      .values({ sha: "hash-legacy", content: "text only", size: 9 });
    expect(await store.read("hash-legacy")).toBe("text only");
    expect(await store.readBytes("hash-legacy")).toEqual(encode("text only"));
    expect(await store.missing(["hash-legacy"])).toEqual(new Set(["hash-legacy"]));
    await store.write("hash-legacy", encode("text only"));
    expect(await store.missing(["hash-legacy"])).toEqual(new Set());
    expect(await store.read("hash-legacy")).toBe("text only");
  });
});

describe("the operator's lists", () => {
  it("keep one entry per kind and address, idempotently", async () => {
    await addOperatorRepository(database, "featured", "/gh/acme/skills");
    await addOperatorRepository(database, "featured", "/gh/acme/skills");
    await addOperatorRepository(database, "verified", "/gh/acme/skills");
    await addOperatorRepository(database, "blocked", "/gh/acme/private");
    expect(
      (await listOperatorRepositories(database)).map((entry) => [entry.kind, entry.address]),
    ).toEqual([
      ["featured", "/gh/acme/skills"],
      ["verified", "/gh/acme/skills"],
      ["blocked", "/gh/acme/private"],
    ]);
    expect(
      (await listOperatorRepositories(database, "blocked")).map((entry) => entry.address),
    ).toEqual(["/gh/acme/private"]);
    expect(await removeOperatorRepository(database, "featured", "/gh/acme/skills")).toBe(true);
    expect(await removeOperatorRepository(database, "featured", "/gh/acme/skills")).toBe(false);
    expect((await listOperatorRepositories(database, "featured")).length).toBe(0);
  });
});

/** Stores an upload of these bytes. */
const upload = (sha: string, contentType: string, ...bytes: number[]) =>
  putOperatorMedia(database, { sha, contentType, bytes: new Uint8Array(bytes) });

describe("the landing showcase", () => {
  const words: ShowcaseTexts = {
    title: "A spring ad",
    body: "One picture in, an ad out.",
    tags: ["Ready to post"],
    action: "Make one",
    requirement: null,
    clip: null,
    credit: null,
    demo: null,
  };
  const poster = "p".repeat(64);
  const clip = "c".repeat(64);
  const base = {
    slug: "spring",
    position: 2,
    address: "/gh/acme/skills",
    link: null,
    origin: "pack" as const,
    width: 640,
    height: 480,
    durationMs: null,
    published: null,
    texts: { en: words },
    cuts: {},
  };

  it("keeps entries by name with the upload in each slot, and refuses uploads that are not there", async () => {
    expect(await upload(poster, "image/webp", 1, 2, 3)).toEqual({
      contentType: "image/webp",
      size: 3,
    });
    // The same hash is the same upload: what was stored first stays, and is what is answered.
    expect(await upload(poster, "image/png", 9)).toEqual({ contentType: "image/webp", size: 3 });
    expect(await putShowcaseEntry(database, { ...base, media: { poster, clip } })).toEqual({
      outcome: "media_missing",
      missing: [clip],
    });
    expect(await listShowcaseEntries(database)).toEqual([]);
    expect(await putShowcaseEntry(database, { ...base, media: { poster } })).toEqual({
      outcome: "created",
    });
    await upload(clip, "video/mp4", 4, 5);
    expect(
      await putShowcaseEntry(database, {
        ...base,
        position: 1,
        link: "https://example.com/the-ad",
        origin: "builder",
        durationMs: 8000,
        published: "2026-10-01",
        media: { poster, clip },
      }),
    ).toEqual({ outcome: "updated" });
    const entries = await listShowcaseEntries(database);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      slug: "spring",
      position: 1,
      address: "/gh/acme/skills",
      link: "https://example.com/the-ad",
      origin: "builder",
      durationMs: 8000,
      published: "2026-10-01",
      texts: { en: words },
      media: {
        poster: { sha: poster, contentType: "image/webp" },
        clip: { sha: clip, contentType: "video/mp4" },
      },
    });
    const stored = await getOperatorMedia(database, poster);
    expect(stored).toMatchObject({ contentType: "image/webp", size: 3 });
    expect(Array.from(stored?.bytes ?? [])).toEqual([1, 2, 3]);

    // A cut of the result in another language has uploads of its own in the same slots, and
    // may have a link of its own; a cut names only uploads that exist, like the entry.
    const koClip = "k".repeat(64);
    expect(
      await putShowcaseEntry(database, {
        ...base,
        media: { poster, clip },
        cuts: { ko: { link: null, media: { clip: koClip } } },
      }),
    ).toEqual({ outcome: "media_missing", missing: [koClip] });
    await upload(koClip, "video/mp4", 6);
    expect(
      await putShowcaseEntry(database, {
        ...base,
        durationMs: 8000,
        published: "2026-10-01",
        media: { poster, clip },
        cuts: {
          ko: { link: `/media/${koClip}`, media: { clip: koClip, poster } },
          fr: { link: "https://example.com/fr", media: {} },
        },
      }),
    ).toEqual({ outcome: "updated" });
    const [cut] = await listShowcaseEntries(database);
    expect(cut?.media).toEqual({
      poster: { sha: poster, contentType: "image/webp" },
      clip: { sha: clip, contentType: "video/mp4" },
    });
    expect(cut?.cuts).toEqual({
      ko: {
        link: `/media/${koClip}`,
        media: {
          clip: { sha: koClip, contentType: "video/mp4" },
          poster: { sha: poster, contentType: "image/webp" },
        },
      },
      fr: { link: "https://example.com/fr", media: {} },
    });
    // An upload a cut shows is in use; replacing the entry without the cut frees it. The entry
    // is left as the test after this one expects it: with its poster and its clip.
    expect(await removeOperatorMedia(database, koClip)).toBe("in_use");
    await putShowcaseEntry(database, {
      ...base,
      durationMs: 8000,
      published: "2026-10-01",
      media: { poster, clip },
    });
    expect((await listShowcaseEntries(database))[0]?.cuts).toEqual({});
    expect(await removeOperatorMedia(database, koClip)).toBe("removed");
  });

  it("keeps organizations by name with the upload that is their mark", async () => {
    const mark = "m".repeat(64);
    const organization = {
      slug: "acme",
      name: "Acme",
      url: "https://acme.example",
      logo: mark,
      position: 0,
    };
    expect(await putShowcaseOrganization(database, organization)).toEqual({
      outcome: "media_missing",
      missing: [mark],
    });
    await upload(mark, "image/png", 8);
    expect(await putShowcaseOrganization(database, organization)).toEqual({ outcome: "created" });
    expect(
      await putShowcaseOrganization(database, { ...organization, name: "Acme Corp.", position: 3 }),
    ).toEqual({ outcome: "updated" });
    expect(
      await putShowcaseOrganization(database, { ...organization, slug: "zed", position: 1 }),
    ).toEqual({ outcome: "created" });
    expect(
      (await listShowcaseOrganizations(database)).map((found) => [found.slug, found.name]),
    ).toEqual([
      ["zed", "Acme"],
      ["acme", "Acme Corp."],
    ]);
    expect((await listShowcaseOrganizations(database))[0]?.logo).toEqual({
      sha: mark,
      contentType: "image/png",
    });
    // The mark is in use by both; gone with them.
    expect(await removeOperatorMedia(database, mark)).toBe("in_use");
    expect(await removeShowcaseOrganization(database, "zed")).toBe(true);
    expect(await removeShowcaseOrganization(database, "zed")).toBe(false);
    expect(
      (await listOperatorMedia(database)).find((upload) => upload.sha === mark)?.usedBy,
    ).toEqual(["acme"]);
    expect(await removeShowcaseOrganization(database, "acme")).toBe(true);
    expect(await removeOperatorMedia(database, mark)).toBe("removed");
  });

  it("lists uploads with the entries that use them, and deletes only what nothing uses", async () => {
    const listed = await listOperatorMedia(database);
    expect(listed.map((upload) => [upload.sha, upload.usedBy]).sort()).toEqual([
      [clip, ["spring"]],
      [poster, ["spring"]],
    ]);
    expect(await removeOperatorMedia(database, poster)).toBe("in_use");
    expect(await removeOperatorMedia(database, "f".repeat(64))).toBe("missing");
    expect(await removeShowcaseEntry(database, "spring")).toBe(true);
    expect(await removeShowcaseEntry(database, "spring")).toBe(false);
    expect(await removeOperatorMedia(database, poster)).toBe("removed");
    expect(await getOperatorMedia(database, poster)).toBeUndefined();
    expect((await listOperatorMedia(database)).map((upload) => upload.sha)).toEqual([clip]);
  });
});

describe("the pictures of addresses", () => {
  it("keep one picture per address, an upload or a URL, and hold an upload while it is shown", async () => {
    const picture = "d".repeat(64);
    expect(
      await putOperatorImage(database, { address: "/gh/acme/skills", mediaSha: picture }),
    ).toEqual({ outcome: "media_missing" });
    await upload(picture, "image/png", 7);
    expect(
      await putOperatorImage(database, { address: "/gh/acme/skills", mediaSha: picture }),
    ).toEqual({ outcome: "created" });
    expect(
      await putOperatorImage(database, {
        address: "/gh/acme/other@main/skills",
        url: "https://example.com/other.png",
      }),
    ).toEqual({ outcome: "created" });
    expect(
      (await listOperatorImages(database)).map((image) => [
        image.address,
        image.media?.sha,
        image.media?.contentType,
        image.url,
      ]),
    ).toEqual([
      ["/gh/acme/skills", picture, "image/png", undefined],
      ["/gh/acme/other@main/skills", undefined, undefined, "https://example.com/other.png"],
    ]);
    expect(
      (await listOperatorMedia(database)).find((upload) => upload.sha === picture)?.usedBy,
    ).toEqual(["/gh/acme/skills"]);
    expect(await removeOperatorMedia(database, picture)).toBe("in_use");
    // Replacing the picture frees the upload.
    expect(
      await putOperatorImage(database, {
        address: "/gh/acme/skills",
        url: "https://example.com/skills.png",
      }),
    ).toEqual({ outcome: "updated" });
    expect((await listOperatorImages(database)).map((image) => image.url)).toEqual([
      "https://example.com/skills.png",
      "https://example.com/other.png",
    ]);
    expect(await removeOperatorMedia(database, picture)).toBe("removed");
    expect(await removeOperatorImage(database, "/gh/acme/skills")).toBe(true);
    expect(await removeOperatorImage(database, "/gh/acme/skills")).toBe(false);
    expect((await listOperatorImages(database)).map((image) => image.address)).toEqual([
      "/gh/acme/other@main/skills",
    ]);
  });
});

describe("the deployment's own pages", () => {
  it("keep one document per kind, replaced as a whole", async () => {
    const texts = { en: { title: "Terms", body: "Be kind." } };
    expect(await putLegalDocument(database, { kind: "terms", revised: null, texts })).toBe(
      "created",
    );
    expect(
      await putLegalDocument(database, {
        kind: "terms",
        revised: "2026-10-01",
        texts: { ...texts, ko: { title: "이용약관", body: "친절하세요." } },
      }),
    ).toBe("updated");
    // Whatever the clock says: replaced again and again, within one instant for some.
    for (let again = 0; again < 20; again += 1) {
      expect(
        await putLegalDocument(database, {
          kind: "terms",
          revised: "2026-10-01",
          texts: { ...texts, ko: { title: "이용약관", body: "친절하세요." } },
        }),
      ).toBe("updated");
    }
    expect(await listLegalDocuments(database)).toMatchObject([
      {
        kind: "terms",
        revised: "2026-10-01",
        texts: { en: texts.en, ko: { title: "이용약관" } },
      },
    ]);
    expect(await removeLegalDocument(database, "terms")).toBe(true);
    expect(await removeLegalDocument(database, "terms")).toBe(false);
  });
});

describe("purging a repository", () => {
  it("removes its snapshots and the bodies nothing references, and nothing else", async () => {
    const store = createBlobStore(database);
    const kept = await readySnapshot([entry({ path: "keep.md", blobSha: "shared-body" })], {
      "shared-body": "shared",
    });
    const repo = await savedRepository(database);
    const commit = "b".repeat(40);
    const scope = await indexCommit(
      database,
      repo,
      commit,
      [
        entry({ path: "a.md", blobSha: "shared-body" }),
        entry({ path: "b.md", blobSha: "own-body" }),
      ],
      { bodies: { "own-body": "own" } },
    );
    await saveCachedRef(database, repo, "", commit, T0);

    expect(await purgeRepository(database, { ...repo.alias, repo: "never" })).toBeUndefined();
    expect(await purgeRepository(database, repo.alias)).toEqual({ snapshots: 1, blobs: 1 });
    expect(await getSnapshot(database, scope)).toBeUndefined();
    expect(await findCachedRef(database, repo, "")).toBeUndefined();
    expect(await store.read("shared-body")).toBe("shared");
    expect(await store.read("own-body")).toBeUndefined();
    expect(await servedPaths(kept)).toEqual(["keep.md"]);
    expect(await findRepoByAlias(database, repo.alias)).toBeDefined();
  });

  it("by its id removes what purging by name removes", async () => {
    const scope = await readySnapshot([entry({ path: "README.md", blobSha: "sha-by-id" })], {
      "sha-by-id": "only here",
    });
    expect(await purgeRepositoryIndex(database, scope.repoId)).toEqual({ snapshots: 1, blobs: 1 });
    expect(await getSnapshot(database, scope)).toBeUndefined();
    expect(await purgeRepositoryIndex(database, scope.repoId)).toEqual({ snapshots: 0, blobs: 0 });
  });
});

describe("removing a pack of the directory", () => {
  it("removes its row and all that is kept of it, and nothing of another pack or of a git host", async () => {
    const store = createBlobStore(database);
    const pack = (name: string) =>
      savedRepository(
        database,
        { host: "local", owner: "quay", repo: name },
        {
          hostRepoId: `quay/${name}`,
          owner: { hostAccountId: "quay", login: "quay", kind: "organization" },
          name,
        },
      );
    const gone = await pack("ledger");
    const kept = await pack("almanac");
    const commit = "c".repeat(40);
    const goneIndex = await indexCommit(
      database,
      gone,
      commit,
      [
        entry({ path: "a.md", blobSha: "of-both-packs" }),
        entry({ path: "b.md", blobSha: "of-the-ledger" }),
      ],
      { bodies: { "of-both-packs": "shared", "of-the-ledger": "own" } },
    );
    const keptIndex = await indexCommit(database, kept, commit, [
      entry({ path: "a.md", blobSha: "of-both-packs" }),
    ]);
    const day = "2026-01-01";
    for (const scope of [gone, kept]) {
      await saveCachedRef(database, scope, "", commit, T0);
      await addUsage(
        database,
        [{ scope, day, metric: "tool_call", subject: "find", count: 2 }],
        T0,
      );
    }

    expect(await removeLocalRepository(database, gone)).toBe(true);
    expect(await removeLocalRepository(database, gone)).toBe(false);
    expect(await getRepo(database, gone)).toBeUndefined();
    expect(await findRepoByAlias(database, gone.alias)).toBeUndefined();
    expect(await getSnapshot(database, goneIndex)).toBeUndefined();
    expect(await getRepoUsage(database, gone, { from: day, to: day })).toEqual([]);
    expect(await store.read("of-the-ledger")).toBeUndefined();
    // The other pack of the owner is as it was, the body both held included.
    expect(await findRepoByAlias(database, kept.alias)).toBeDefined();
    expect(await servedPaths(keptIndex)).toEqual(["a.md"]);
    expect(await findCachedRef(database, kept, "")).toBeDefined();
    expect(await store.read("of-both-packs")).toBe("shared");
    expect(await getRepoUsage(database, kept, { from: day, to: day })).toHaveLength(1);

    // A repository of a git host is no pack of the directory, and a pack is removed for its own
    // account alone.
    const hosted = await readySnapshot([entry({ path: "README.md", blobSha: "of-a-git-host" })], {
      "of-a-git-host": "hosted",
    });
    expect(await removeLocalRepository(database, hosted)).toBe(false);
    expect(await servedPaths(hosted)).toEqual(["README.md"]);
    const anothers = { accountId: hosted.accountId, repoId: kept.repoId };
    expect(await removeLocalRepository(database, anothers)).toBe(false);
    expect(await servedPaths(keptIndex)).toEqual(["a.md"]);
  });
});
