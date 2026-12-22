import { readFileSync } from "node:fs";
import {
  type HostRepository,
  type IndexEntry,
  NO_LICENSE,
  queryLexemes,
  queryWeights,
  type ShowcaseTexts,
  searchFieldsOf,
  searchVectorOf,
  serializeSearchVector,
} from "@skillcdn/core";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { drizzleOf } from "./client.js";
import {
  addOperatorRepository,
  claimSnapshot,
  countEntries,
  countLexemes,
  countRepositoriesToIndex,
  createBlobStore,
  type Database,
  deleteMissingRefs,
  deleteRepoAlias,
  deleteStaleMissingRefs,
  deleteStaleMissingRepos,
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
  findSkills,
  findSnapshotOfCommit,
  getEntry,
  getLegalDocument,
  getManifest,
  getOperatorMedia,
  getSchemaStatus,
  getSnapshot,
  getSnapshotDiagnostics,
  listDirectory,
  listEntries,
  listLegalDocuments,
  listOperatorImages,
  listOperatorMedia,
  listOperatorRepositories,
  listRepositoriesToIndexAhead,
  listReposOfHostAccount,
  listShowcaseEntries,
  listShowcaseOrganizations,
  listSkillFiles,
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
  writeSnapshotIndex,
} from "./index.js";
import { blobs, snapshots } from "./schema.js";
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

const T0 = new Date("2026-01-01T00:00:00Z");
const minutes = (count: number) => new Date(T0.getTime() + count * 60_000);

let nextHostId = 1000;
function hostRepository(patch: Partial<HostRepository> = {}): HostRepository {
  nextHostId += 1;
  return {
    hostRepoId: String(nextHostId),
    name: "Skills",
    defaultBranch: "main",
    description: undefined,
    visibility: "public",
    owner: { hostAccountId: `9${nextHostId}`, login: "Acme", kind: "organization" },
    ...patch,
  };
}

async function readySnapshot(entries: IndexEntry[], bodies: Record<string, string> = {}) {
  const alias = { host: "gh" as const, owner: `owner${nextHostId}`, repo: "skills" };
  const repo = await saveRepository(database, alias, hostRepository(), T0);
  const snapshot = await ensureSnapshot(
    database,
    { accountId: repo.accountId, repoId: repo.id },
    "a".repeat(40),
    1,
    T0,
  );
  const scope: SnapshotScope = { accountId: repo.accountId, snapshotId: snapshot.id };
  const store = createBlobStore(database);
  for (const [sha, content] of Object.entries(bodies)) {
    await store.write(sha, new TextEncoder().encode(content));
  }
  expect(await claimSnapshot(database, scope, "builder", T0, 60_000)).toBeDefined();
  // The indexer builds the search vector of every searchable entry from its body (ADR-0063);
  // these tests hand the store entries written by hand, so the vector is built here the same way.
  const vectorized = entries.map((item) =>
    item.searchable && item.search === undefined
      ? {
          ...item,
          search: serializeSearchVector(searchVectorOf(searchFieldsOf(item, bodies[item.blobSha]))),
        }
      : item,
  );
  expect(
    await writeSnapshotIndex(
      database,
      scope,
      "builder",
      {
        entries: vectorized,
        truncated: false,
        indexedBytes: 0,
        diagnostics: [],
        license: NO_LICENSE,
        version: 1,
      },
      T0,
    ),
  ).toBe(true);
  return scope;
}

/** A search as the reader asks it: the words of the query, read with the English rules. */
const search = (scope: SnapshotScope, mountPath: string, query: string, limit?: number) =>
  searchEntries(database, scope, mountPath, queryLexemes(query), limit);

function entry(patch: Partial<IndexEntry> & Pick<IndexEntry, "path">): IndexEntry {
  return {
    kind: "markdown",
    size: 10,
    blobSha: `sha-${patch.path}`,
    skillDir: undefined,
    name: undefined,
    title: undefined,
    description: undefined,
    frontMatter: undefined,
    searchable: true,
    visible: true,
    ...patch,
  };
}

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
    const repo = await saveRepository(
      database,
      { host: "gh", owner: "acme", repo: "refs" },
      hostRepository(),
      T0,
    );
    const scope = { accountId: repo.accountId, repoId: repo.id };
    expect(await findCachedRef(database, scope, "")).toBeUndefined();
    await saveCachedRef(database, scope, "", "a".repeat(40), T0);
    await saveCachedRef(database, scope, "", "b".repeat(40), minutes(2));
    await saveCachedRef(database, scope, "release/1.2", "c".repeat(40), minutes(2));
    expect(await findCachedRef(database, scope, "")).toEqual({
      commitSha: "b".repeat(40),
      previousCommitSha: null,
      checkedAt: minutes(2),
    });
    const otherAccount = { ...scope, accountId: "00000000-0000-7000-8000-000000000000" };
    expect(await findCachedRef(database, otherAccount, "")).toBeUndefined();
  });

  it("notes refs that are nothing per repository and account, and forgets them (ADR-0155)", async () => {
    const repo = await saveRepository(
      database,
      { host: "gh", owner: "acme", repo: "missing-refs" },
      hostRepository(),
      T0,
    );
    const scope = { accountId: repo.accountId, repoId: repo.id };
    const pinned = `commit:${"d".repeat(40)}`;
    expect(await findMissingRef(database, scope, "gone")).toBeUndefined();
    await saveMissingRef(database, scope, "gone", T0);
    await saveMissingRef(database, scope, "gone", minutes(2));
    await saveMissingRef(database, scope, "other", minutes(1));
    await saveMissingRef(database, scope, pinned, minutes(1));
    expect(await findMissingRef(database, scope, "gone")).toEqual(minutes(2));
    const otherAccount = { ...scope, accountId: "00000000-0000-7000-8000-000000000000" };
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
    const repo = await saveRepository(
      database,
      { host: "gh", owner: "acme", repo: "previous" },
      hostRepository(),
      T0,
    );
    const scope = { accountId: repo.accountId, repoId: repo.id };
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
    const open = hostRepository({ owner, name: "open" });
    const closed = hostRepository({ owner, name: "closed", visibility: "private" });
    const first = await saveRepository(
      database,
      { host: "gh", owner: "events", repo: "open" },
      open,
      T0,
    );
    const second = await saveRepository(
      database,
      { host: "gh", owner: "events", repo: "closed" },
      closed,
      T0,
    );
    expect(await findRepoByHostId(database, { host: "gh", hostRepoId: closed.hostRepoId })).toEqual(
      { repoId: second.id, accountId: second.accountId, visibility: "private" },
    );
    expect(
      await findRepoByHostId(database, { host: "gh", hostRepoId: "no-such-id" }),
    ).toBeUndefined();
    const all = await listReposOfHostAccount(database, { host: "gh", hostAccountId: "77001" });
    expect(all.map((repo) => [repo.repoId, repo.visibility]).sort()).toEqual(
      [
        [first.id, "public"],
        [second.id, "private"],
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
    await expireRepoRefs(
      database,
      { ...scope, accountId: "00000000-0000-7000-8000-000000000000" },
      minutes(1),
    );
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
  });
});

describe("snapshot lifecycle", () => {
  async function pendingSnapshot(): Promise<SnapshotScope> {
    const repo = await saveRepository(
      database,
      { host: "gh", owner: "acme", repo: `life${nextHostId}` },
      hostRepository(),
      T0,
    );
    const scope = { accountId: repo.accountId, repoId: repo.id };
    const first = await ensureSnapshot(database, scope, "d".repeat(40), 1, T0);
    const again = await ensureSnapshot(database, scope, "d".repeat(40), 1, T0);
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
    const index = {
      entries: [],
      truncated: false,
      indexedBytes: 0,
      diagnostics: [],
      license: NO_LICENSE,
      version: 1,
    };
    expect(await claimSnapshot(database, scope, "first", T0, 60_000)).toBeDefined();
    expect(await claimSnapshot(database, scope, "second", minutes(2), 60_000)).toMatchObject({
      status: "indexing",
      attempts: 2,
    });
    // The first holder, back from a long pause, can neither extend, finish, fail nor release it.
    expect(await renewSnapshotLease(database, scope, "first", minutes(2), 60_000)).toBe(false);
    expect(await writeSnapshotIndex(database, scope, "first", index, minutes(2))).toBe(false);
    await failSnapshot(database, scope, "first", {
      errorCode: "indexer.failed",
      retryAt: minutes(9),
      now: minutes(2),
    });
    await releaseSnapshot(database, scope, "first", minutes(2));
    expect(await getSnapshot(database, scope)).toMatchObject({ status: "indexing", attempts: 2 });
    expect(await renewSnapshotLease(database, scope, "second", minutes(2), 60_000)).toBe(true);
    expect(await writeSnapshotIndex(database, scope, "second", index, minutes(3))).toBe(true);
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
    const repo = await saveRepository(
      database,
      { host: "gh", owner: "acme", repo: "settled-failure" },
      hostRepository({ name: "settled-failure" }),
      T0,
    );
    const repoScope = { accountId: repo.accountId, repoId: repo.id };
    const commit = "f".repeat(40);
    await saveCachedRef(database, repoScope, "", commit, T0);
    const created = await ensureSnapshot(database, repoScope, commit, 1, T0);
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
    expect(await ensureSnapshot(database, repoScope, commit, 1, later)).toMatchObject({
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
    expect(await ahead(1)).not.toContain(repo.id);
    expect(await ahead(2)).toContain(repo.id);
    const settled = await left(1);
    expect(await left(2)).toBeGreaterThan(settled);

    // Newer rules: back to pending, for whoever asks next to claim.
    expect(await ensureSnapshot(database, repoScope, commit, 2, later)).toMatchObject({
      status: "pending",
      errorCode: null,
      failedIndexVersion: null,
    });
    expect(await claimSnapshot(database, scope, "second", later, 60_000)).toMatchObject({
      status: "indexing",
    });
  });

  it("refuses to write an index for a snapshot it no longer holds", async () => {
    const scope = await pendingSnapshot();
    const index = {
      entries: [],
      truncated: false,
      indexedBytes: 0,
      diagnostics: [],
      license: NO_LICENSE,
      version: 1,
    };
    expect(await writeSnapshotIndex(database, scope, "nobody", index, T0)).toBe(false);
    expect(await renewSnapshotLease(database, scope, "nobody", T0, 60_000)).toBe(false);

    const stranger = { ...scope, accountId: "00000000-0000-7000-8000-000000000000" };
    expect(await claimSnapshot(database, stranger, "stranger", T0, 60_000)).toBeUndefined();
    expect(await getSnapshot(database, stranger)).toBeUndefined();
  });

  it("replaces the entries of an earlier attempt and records the outcome", async () => {
    const scope = await pendingSnapshot();
    await claimSnapshot(database, scope, "first", T0, 60_000);
    const diagnostics = [{ path: "skills/x/SKILL.md", code: "invalid_name", message: "bad" }];
    await writeSnapshotIndex(
      database,
      scope,
      "first",
      {
        entries: [entry({ path: "a.md" })],
        truncated: true,
        indexedBytes: 10,
        diagnostics,
        license: NO_LICENSE,
        version: 1,
      },
      T0,
    );
    expect(await getSnapshot(database, scope)).toMatchObject({
      status: "ready",
      truncated: true,
      indexVersion: 1,
    });
    expect(await getSnapshotDiagnostics(database, scope)).toEqual(diagnostics);
    expect(await getEntry(database, scope, "a.md")).toMatchObject({ path: "a.md" });
    // Once ready, nobody can claim it again.
    expect(await claimSnapshot(database, scope, "second", minutes(60), 60_000)).toBeUndefined();
  });

  it("sends an index that older reading rules built back for a rebuild", async () => {
    const repo = await saveRepository(
      database,
      { host: "gh", owner: "acme", repo: `rules${nextHostId}` },
      hostRepository(),
      T0,
    );
    const scope = { accountId: repo.accountId, repoId: repo.id };
    const commit = "e".repeat(40);
    const built = (version: number) => ({
      entries: [],
      truncated: false,
      indexedBytes: 0,
      diagnostics: [],
      license: NO_LICENSE,
      version,
    });
    const first = await ensureSnapshot(database, scope, commit, 1, T0);
    const snapshot = { accountId: repo.accountId, snapshotId: first.id };
    await claimSnapshot(database, snapshot, "older", T0, 60_000);
    await writeSnapshotIndex(database, snapshot, "older", built(1), T0);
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
    await writeSnapshotIndex(database, snapshot, "newer", built(2), minutes(1));
    // Older rules never undo a newer index.
    expect(await ensureSnapshot(database, scope, commit, 1, minutes(2))).toMatchObject({
      status: "ready",
      indexVersion: 2,
    });
  });

  it("asks before it makes a row or sends one back, and writes nothing where that is refused", async () => {
    const repo = await saveRepository(
      database,
      { host: "gh", owner: "acme", repo: `asked${nextHostId}` },
      hostRepository(),
      T0,
    );
    const scope = { accountId: repo.accountId, repoId: repo.id };
    const commit = "f".repeat(40);
    let asked = 0;
    const starts = async (): Promise<void> => {
      asked += 1;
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
    expect(asked).toBe(1);

    // A row that is there and current is read: nothing is asked, whatever state it is in.
    expect((await ensureSnapshot(database, scope, commit, 1, T0, refuses)).id).toBe(made.id);
    const snapshot = { accountId: repo.accountId, snapshotId: made.id };
    await claimSnapshot(database, snapshot, "older", T0, 60_000);
    await writeSnapshotIndex(
      database,
      snapshot,
      "older",
      {
        entries: [],
        truncated: false,
        indexedBytes: 0,
        diagnostics: [],
        license: NO_LICENSE,
        version: 1,
      },
      T0,
    );
    expect(await ensureSnapshot(database, scope, commit, 1, T0, refuses)).toMatchObject({
      status: "ready",
    });
    expect(asked).toBe(1);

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
    expect(asked).toBe(2);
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

  it("finds files by the words in their path", async () => {
    const results = await search(scope, "", "style", 10);
    expect(results[0]?.path).toBe("skills/release-notes/references/style.md");
  });

  it("stays inside the mounted path and takes the path literally", async () => {
    const inSkills = await search(scope, "skills", "release", 10);
    expect(inSkills.every((result) => result.path.startsWith("skills/"))).toBe(true);
    expect(inSkills.length).toBeGreaterThan(0);

    // "docs" must not match "docs_extra", and "%" and "_" are not wildcards.
    const inDocs = await listEntries(database, scope, "docs", 10);
    expect(inDocs.map((result) => result.path)).toEqual(["docs/releasing.md"]);
    expect(await listEntries(database, scope, "doc%", 10)).toEqual([]);
    expect(await listEntries(database, scope, "docs_extr_", 10)).toEqual([]);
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

  it("lists skills before documents and leaves unsearchable files out", async () => {
    const listed = await listEntries(database, scope, "", 10);
    expect(listed.map((result) => result.path)).toEqual([
      "skills/incident-review/SKILL.md",
      "skills/release-notes/SKILL.md",
      "docs/releasing.md",
      "docs_extra/100%_notes.md",
      "skills/release-notes/references/style.md",
    ]);
  });

  it("lists and counts skills and documents separately, inside the mounted path", async () => {
    const skills = await listEntries(database, scope, "", 10, "skills");
    expect(skills.map((result) => result.path)).toEqual([
      "skills/incident-review/SKILL.md",
      "skills/release-notes/SKILL.md",
    ]);
    const documents = await listEntries(database, scope, "", 2, "documents");
    expect(documents.map((result) => result.path)).toEqual([
      "docs/releasing.md",
      "docs_extra/100%_notes.md",
    ]);
    // A skill's own files are not documents of the mount: they come with the skill.
    const standalone = await listEntries(database, scope, "", 10, "documents_outside_skills");
    expect(standalone.map((result) => result.path)).toEqual([
      "docs/releasing.md",
      "docs_extra/100%_notes.md",
    ]);
    expect(await countEntries(database, scope, "")).toEqual({ skills: 2, documents: 2 });
    expect(await countEntries(database, scope, "skills/release-notes")).toEqual({
      skills: 1,
      documents: 0,
    });
    expect(
      await listEntries(database, scope, "skills/release-notes", 10, "documents_outside_skills"),
    ).toEqual([]);
    expect(await countEntries(database, scope, "nowhere")).toEqual({ skills: 0, documents: 0 });
  });

  it("finds a skill by name, by name in another case, and by directory", async () => {
    const byName = await findSkills(
      database,
      scope,
      "",
      { name: "release-notes", directory: undefined },
      5,
    );
    expect(byName.map((skill) => skill.path)).toEqual(["skills/release-notes/SKILL.md"]);

    const byCase = await findSkills(
      database,
      scope,
      "",
      { name: "incident-review", directory: undefined },
      5,
    );
    expect(byCase.map((skill) => skill.name)).toEqual(["Incident-Review"]);

    const byDirectory = await findSkills(
      database,
      scope,
      "",
      { name: "skills/incident-review", directory: "skills/incident-review" },
      5,
    );
    expect(byDirectory.map((skill) => skill.name)).toEqual(["Incident-Review"]);

    expect(
      await findSkills(database, scope, "docs", { name: "release-notes", directory: undefined }, 5),
    ).toEqual([]);
  });

  it("lists a directory: subdirectories first, then files with their sizes", async () => {
    expect(await listDirectory(database, scope, "", 10)).toEqual([
      { path: "docs", kind: "directory", size: null },
      { path: "docs_extra", kind: "directory", size: null },
      { path: "skills", kind: "directory", size: null },
    ]);
    const skill = await listDirectory(database, scope, "skills/release-notes", 10);
    expect(skill.map((entry) => [entry.path, entry.kind])).toEqual([
      ["skills/release-notes/references", "directory"],
      ["skills/release-notes/scripts", "directory"],
      ["skills/release-notes/SKILL.md", "file"],
    ]);
    expect(typeof skill[2]?.size).toBe("number");
    expect(await listDirectory(database, scope, "skills/release-notes", 2)).toHaveLength(2);
    expect(await listDirectory(database, scope, "nowhere", 10)).toEqual([]);
    expect(await listDirectory(database, scope, "docs/releasing.md", 10)).toEqual([]);
  });

  it("lists the supporting files of a skill without its manifest", async () => {
    expect(await listSkillFiles(database, scope, "skills/release-notes", 10)).toEqual([
      "skills/release-notes/references/style.md",
      "skills/release-notes/scripts/collect.sh",
    ]);
    expect(await listSkillFiles(database, scope, "skills/release-notes", 1)).toHaveLength(1);
  });

  it("does not show another account the entries", async () => {
    const stranger = { ...scope, accountId: "00000000-0000-7000-8000-000000000000" };
    expect(await search(stranger, "", "release", 10)).toEqual([]);
    expect(await listEntries(database, stranger, "", 10)).toEqual([]);
    expect(await getEntry(database, stranger, "docs/releasing.md")).toBeUndefined();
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

  it("is found from the mounted directory or the nearest one above it", async () => {
    expect((await getManifest(database, scope, ""))?.path).toBe("SKILLCDN.md");
    expect((await getManifest(database, scope, "skills"))?.path).toBe("SKILLCDN.md");
    expect((await getManifest(database, scope, "packages/a"))?.path).toBe("packages/a/SKILLCDN.md");
    expect((await getManifest(database, scope, "packages/a/deep/er"))?.path).toBe(
      "packages/a/SKILLCDN.md",
    );
    expect(await getManifest(database, scope, "packages/b")).toMatchObject({
      path: "SKILLCDN.md",
      name: "Acme playbooks",
      frontMatter: { documents: ["docs"] },
    });
  });

  it("keeps what it leaves out away from every query", async () => {
    // README.md says "releasing" too, and is left out. The document is named for the word and
    // the skill only says it: the words rank a skill as they rank a document (ADR-0095).
    expect((await search(scope, "", "releasing", 10)).map((r) => r.path)).toEqual([
      "docs/releasing.md",
      "skills/release-notes/SKILL.md",
    ]);
    expect((await listEntries(database, scope, "", 10)).map((r) => r.path)).toEqual([
      "skills/release-notes/SKILL.md",
      "docs/releasing.md",
    ]);
    expect(await countEntries(database, scope, "")).toEqual({ skills: 1, documents: 1 });
    expect(await getEntry(database, scope, "README.md")).toBeUndefined();
    expect(await getEntry(database, scope, "scripts/check.mjs")).toBeUndefined();
    // The manifest itself is readable, though never listed by find.
    expect((await getEntry(database, scope, "SKILLCDN.md"))?.kind).toBe("manifest");
    expect((await listDirectory(database, scope, "", 10)).map((child) => child.path)).toEqual([
      "docs",
      "packages",
      "skills",
      "SKILLCDN.md",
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
    expect(
      await putOperatorMedia(database, {
        sha: poster,
        contentType: "image/webp",
        bytes: new Uint8Array([1, 2, 3]),
      }),
    ).toEqual({ contentType: "image/webp", size: 3 });
    // The same hash is the same upload: what was stored first stays, and is what is answered.
    expect(
      await putOperatorMedia(database, {
        sha: poster,
        contentType: "image/png",
        bytes: new Uint8Array([9]),
      }),
    ).toEqual({ contentType: "image/webp", size: 3 });
    expect(await putShowcaseEntry(database, { ...base, media: { poster, clip } })).toEqual({
      outcome: "media_missing",
      missing: [clip],
    });
    expect(await listShowcaseEntries(database)).toEqual([]);
    expect(await putShowcaseEntry(database, { ...base, media: { poster } })).toEqual({
      outcome: "created",
    });
    await putOperatorMedia(database, {
      sha: clip,
      contentType: "video/mp4",
      bytes: new Uint8Array([4, 5]),
    });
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
    await putOperatorMedia(database, {
      sha: koClip,
      contentType: "video/mp4",
      bytes: new Uint8Array([6]),
    });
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
    await putOperatorMedia(database, {
      sha: mark,
      contentType: "image/png",
      bytes: new Uint8Array([8]),
    });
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
    await putOperatorMedia(database, {
      sha: picture,
      contentType: "image/png",
      bytes: new Uint8Array([7]),
    });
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
    expect(await getLegalDocument(database, "privacy")).toBeUndefined();
    expect(await getLegalDocument(database, "terms")).toMatchObject({
      kind: "terms",
      revised: "2026-10-01",
      texts: { en: texts.en, ko: { title: "이용약관" } },
    });
    expect((await listLegalDocuments(database)).map((document) => document.kind)).toEqual([
      "terms",
    ]);
    expect(await removeLegalDocument(database, "terms")).toBe(true);
    expect(await removeLegalDocument(database, "terms")).toBe(false);
  });
});

describe("purging a repository by its id", () => {
  it("removes what purging by name removes", async () => {
    const scope = await readySnapshot([entry({ path: "README.md", blobSha: "sha-by-id" })], {
      "sha-by-id": "only here",
    });
    const [repoId] = await drizzleOf(database)
      .select({ repoId: snapshots.repoId })
      .from(snapshots)
      .where(eq(snapshots.id, scope.snapshotId))
      .then((rows) => rows.map((row) => row.repoId));
    expect(repoId).toBeDefined();
    expect(await purgeRepositoryIndex(database, repoId ?? "")).toEqual({ snapshots: 1, blobs: 1 });
    expect(await getSnapshot(database, scope)).toBeUndefined();
    expect(await purgeRepositoryIndex(database, repoId ?? "")).toEqual({ snapshots: 0, blobs: 0 });
  });
});

describe("purging a repository", () => {
  it("removes its snapshots and the bodies nothing references, and nothing else", async () => {
    const store = createBlobStore(database);
    await store.write("shared-body", new TextEncoder().encode("shared"));
    await store.write("own-body", new TextEncoder().encode("own"));
    const kept = await readySnapshot([entry({ path: "keep.md", blobSha: "shared-body" })]);
    const alias = { host: "gh" as const, owner: `owner${nextHostId}`, repo: "skills" };
    const repo = await saveRepository(database, alias, hostRepository(), T0);
    const snapshot = await ensureSnapshot(
      database,
      { accountId: repo.accountId, repoId: repo.id },
      "b".repeat(40),
      1,
      T0,
    );
    const scope = { accountId: repo.accountId, snapshotId: snapshot.id };
    await claimSnapshot(database, scope, "builder", T0, 60_000);
    await writeSnapshotIndex(
      database,
      scope,
      "builder",
      {
        entries: [
          entry({ path: "a.md", blobSha: "shared-body" }),
          entry({ path: "b.md", blobSha: "own-body" }),
        ],
        truncated: false,
        indexedBytes: 0,
        diagnostics: [],
        license: NO_LICENSE,
        version: 1,
      },
      T0,
    );
    await saveCachedRef(
      database,
      { accountId: repo.accountId, repoId: repo.id },
      "",
      "b".repeat(40),
      T0,
    );

    expect(await purgeRepository(database, { ...alias, repo: "never" })).toBeUndefined();
    expect(await purgeRepository(database, alias)).toEqual({ snapshots: 1, blobs: 1 });
    expect(await getSnapshot(database, scope)).toBeUndefined();
    expect(
      await findCachedRef(database, { accountId: repo.accountId, repoId: repo.id }, ""),
    ).toBeUndefined();
    expect(await store.read("shared-body")).toBe("shared");
    expect(await store.read("own-body")).toBeUndefined();
    expect(await getEntry(database, kept, "keep.md")).toBeDefined();
    expect(await findRepoByAlias(database, alias)).toBeDefined();
  });
});
