import { createBlobStore, listPublications, recordPublication } from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Janitor } from "./janitor.js";
import { movableClock } from "./testing/clock.js";
import { recordingLogger } from "./testing/logs.js";

// What the janitor removes of the stored bodies, those no index came to name (ADR-0139); and
// for a deployment that takes published packs (ADR-0173): the rows of the record past the time
// they are kept, and what a process left unpacked in the directory.

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-13T12:00:00Z");

let testDatabase: TestDatabase;
beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});
afterAll(async () => {
  await testDatabase?.drop();
});

describe("the stored bodies no index names", () => {
  it("go once an indexing can no longer be what stored them, whatever the pass begins at", async () => {
    const { database } = testDatabase;
    const store = createBlobStore(database);
    const shas = ["0", "8", "f"].map((digit) => digit.repeat(40));
    for (const sha of shas) {
      await store.write(sha, new TextEncoder().encode(sha));
    }
    const { logger, lines } = recordingLogger();
    const clock = movableClock();
    const janitor = new Janitor({
      database,
      clock,
      logger,
      sessionHistoryMs: 0,
      strayBodyMs: 600_000,
    });
    // Two passes see them all: from anywhere among them to the last, and from the first on.
    const passes = async (): Promise<void> => {
      await janitor.sweep();
      await janitor.sweep();
    };
    await passes();
    expect(await store.missing(shas)).toEqual(new Set());

    clock.advance(660_000);
    await passes();
    expect(await store.missing(shas)).toEqual(new Set(shas));
    const removed = lines.map((line) => Number(line.strayBodies ?? 0));
    expect(removed.reduce((sum, count) => sum + count, 0)).toBe(3);
  });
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
