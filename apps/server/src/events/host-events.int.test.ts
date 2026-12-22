import type { GitHostEvent } from "@skillcdn/core";
import { findSnapshotOfCommit } from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeSnapshot, SKILL_FILE } from "../testing/made-snapshot.js";
import { HostEvents } from "./host-events.js";

// What an event of the git host does to what was read of its repository. What it does to who is
// served, and the deliveries themselves, are in webhooks.int.test.ts.

let testDatabase: TestDatabase;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});
afterAll(async () => {
  await testDatabase?.drop();
});

describe("an event that closes a repository", () => {
  it("leaves what was read of one made private to its people, and nothing of one that was deleted", async () => {
    const { database } = testDatabase;
    let told = 0;
    const events = new HostEvents({
      database,
      clock: { now: () => new Date() },
      host: "gh",
      repoTtlMs: 60_000,
      refTtlMs: 60_000,
      onClosed: () => {
        told += 1;
      },
    });
    const made = await makeSnapshot(database, { visibility: "public", files: [SKILL_FILE] });
    const other = await makeSnapshot(database, { visibility: "public", files: [SKILL_FILE] });
    const held = ({ repo, commit }: typeof made) => findSnapshotOfCommit(database, repo, commit);
    const closed = (how: "private" | "gone"): GitHostEvent => ({
      kind: "repository_changed",
      hostRepoId: made.repository.hostRepoId,
      closed: how,
    });

    expect(await events.apply(closed("private"))).toBe(1);
    expect((await held(made))?.status).toBe("ready");
    expect(await events.apply(closed("gone"))).toBe(1);
    expect(await held(made)).toBeUndefined();
    expect((await held(other))?.status).toBe("ready");
    // The answers this process keeps of the search across packs go with either.
    expect(told).toBe(2);
  });
});
