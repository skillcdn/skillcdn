import { findSnapshotOfCommit } from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../config/config.js";
import { recordingLogger } from "../testing/logs.js";
import { makeSnapshot, SKILL_FILE } from "../testing/made-snapshot.js";
import { runPurge } from "./purge.js";

let testDatabase: TestDatabase;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});
afterAll(async () => {
  await testDatabase?.drop();
});

// The removal itself is tested where the admin API offers it. An operator at a shell has the
// exit code to know by whether anything was removed.
describe("the purge role", () => {
  it("exits with whether it removed what was indexed, and removes nothing of any other repository", async () => {
    const { database, connectionString } = testDatabase;
    const config = loadConfig({ DATABASE_URL: connectionString }, () => {
      throw new Error("no file expected");
    });
    const made = await makeSnapshot(database, { visibility: "public", files: [SKILL_FILE] });
    const other = await makeSnapshot(database, { visibility: "public", files: [SKILL_FILE] });
    const held = ({ repo, commit }: typeof made) => findSnapshotOfCommit(database, repo, commit);
    const purge = (address: string) => runPurge(config, recordingLogger().logger, address);
    const address = `/gh/${made.repository.owner.login}/${made.repository.name}`;

    expect(await purge("not an address")).toBe(64);
    expect(await purge("/gh/acme/never-indexed")).toBe(1);
    // A part of a repository is not removed for the whole, nor the whole for a part.
    expect(await purge(`${address}/skills`)).toBe(64);
    expect((await held(made))?.status).toBe("ready");
    expect(await purge(address)).toBe(0);
    expect(await held(made)).toBeUndefined();
    expect((await held(other))?.status).toBe("ready");
  });
});
