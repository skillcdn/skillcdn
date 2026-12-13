import type { HostRepository } from "@skillcdn/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type Database,
  listLocalRepositories,
  listPackVisibility,
  markRepositoryNotPublic,
  saveRepository,
  setLocalRepositoriesVisibility,
  setPackVisibility,
} from "./index.js";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "./testing.js";

// Who reads a pack of the directory (ADR-0180): a setting per pack or per owner, set, changed
// and removed; and the rows of the packs the deployment resolved, written down as their
// settings say, a withdrawn one left withdrawn.

let testDatabase: TestDatabase;
let database: Database;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  database = testDatabase.database;
});
afterAll(async () => {
  await testDatabase?.drop();
});

const now = new Date("2026-12-13T09:00:00Z");

function pack(owner: string, name: string): HostRepository {
  return {
    hostRepoId: `${owner}/${name}`,
    owner: { hostAccountId: owner, login: owner, kind: "organization" },
    name,
    defaultBranch: "working",
    description: undefined,
    visibility: "public",
  };
}

describe("pack visibility", () => {
  it("keeps one setting per pack and per owner, and removes it", async () => {
    await setPackVisibility(database, { owner: "team", name: null }, "private", now);
    await setPackVisibility(database, { owner: "team", name: "handbook" }, "public", now);
    await setPackVisibility(database, { owner: "team", name: "handbook" }, "private", now);
    expect(await listPackVisibility(database)).toEqual([
      { owner: "team", name: null, visibility: "private", updatedAt: now },
      { owner: "team", name: "handbook", visibility: "private", updatedAt: now },
    ]);
    await setPackVisibility(database, { owner: "team", name: "handbook" }, null, now);
    await setPackVisibility(database, { owner: "nobody", name: null }, null, now);
    expect(await listPackVisibility(database)).toEqual([
      { owner: "team", name: null, visibility: "private", updatedAt: now },
    ]);
  });

  it("writes down the rows of resolved packs as their settings say, and leaves a withdrawn one", async () => {
    const one = await saveRepository(
      database,
      { host: "local", owner: "docs", repo: "one" },
      pack("docs", "one"),
      now,
    );
    const two = await saveRepository(
      database,
      { host: "local", owner: "docs", repo: "two" },
      pack("docs", "two"),
      now,
    );
    await saveRepository(
      database,
      { host: "local", owner: "other", repo: "three" },
      pack("other", "three"),
      now,
    );
    const ofDocs = await listLocalRepositories(database, "docs");
    expect(ofDocs.map((row) => `${row.owner}/${row.name} ${row.visibility}`).sort()).toEqual([
      "docs/one public",
      "docs/two public",
    ]);
    expect(await listLocalRepositories(database)).toHaveLength(3);

    const scopes = [one, two].map((repo) => ({ accountId: repo.accountId, repoId: repo.id }));
    await markRepositoryNotPublic(database, scopes[1] ?? { accountId: "", repoId: "" }, now);
    expect(await setLocalRepositoriesVisibility(database, scopes, "private", now)).toBe(1);
    expect(await setLocalRepositoriesVisibility(database, scopes, "private", now)).toBe(0);
    const after = await listLocalRepositories(database, "docs");
    expect(after.map((row) => `${row.name} ${row.visibility}`).sort()).toEqual([
      "one private",
      "two withdrawn",
    ]);
    expect(await setLocalRepositoriesVisibility(database, scopes, "public", now)).toBe(1);
    expect(await setLocalRepositoriesVisibility(database, [], "public", now)).toBe(0);
    const back = await listLocalRepositories(database, "docs");
    expect(back.map((row) => `${row.name} ${row.visibility}`).sort()).toEqual([
      "one public",
      "two withdrawn",
    ]);
  });
});
