import { listPublications, recordPublication } from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Janitor } from "./janitor.js";

// What the janitor removes for a deployment that takes published packs (ADR-0173): the rows of
// the record past the time they are kept, and what a process left unpacked in the directory.

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-13T12:00:00Z");

let testDatabase: TestDatabase;
beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});
afterAll(async () => {
  await testDatabase?.drop();
});

describe("the janitor of a deployment that takes published packs", () => {
  it("removes the rows of the record past their time, and the uploads left unpacked", async () => {
    const { database } = testDatabase;
    for (const [pack, daysAgo] of [
      ["harbour/old", 400],
      ["harbour/kept", 300],
      ["harbour/new", 0],
    ] as const) {
      await recordPublication(database, {
        pack,
        action: "publish",
        outcome: "published",
        now: new Date(NOW - daysAgo * DAY),
      });
    }
    const packs = async (): Promise<string[]> =>
      (await listPublications(database, { limit: 10 })).map((row) => row.pack);
    const swept: number[] = [];
    const janitor = (recordMs: number | undefined): Janitor =>
      new Janitor({
        database,
        clock: { now: () => new Date(NOW) },
        logger: pino({ level: "silent" }),
        sessionHistoryMs: 0,
        publishing: {
          store: {
            sweep: async (olderThanMs) => {
              swept.push(olderThanMs);
              return 0;
            },
          },
          recordMs,
          stagingMs: 2_400_000,
        },
      });

    // Kept for good where the deployment says so.
    await janitor(undefined).sweep();
    expect(await packs()).toEqual(["harbour/new", "harbour/kept", "harbour/old"]);
    await janitor(365 * DAY).sweep();
    expect(await packs()).toEqual(["harbour/new", "harbour/kept"]);
    // Each pass looks for what was left in the directory longer than an upload may take.
    expect(swept).toEqual([2_400_000, 2_400_000]);
    // A deployment that takes no published packs is asked nothing of them.
    await new Janitor({
      database,
      clock: { now: () => new Date(NOW) },
      logger: pino({ level: "silent" }),
      sessionHistoryMs: 0,
    }).sweep();
    expect(await packs()).toEqual(["harbour/new", "harbour/kept"]);
  });
});
