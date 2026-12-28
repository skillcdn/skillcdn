import { allowEverything } from "@skillcdn/core";
import {
  addEmbeddingUsage,
  getSnapshotEmbedding,
  usageDayOf,
  type VectorKey,
  writeSectionVectors,
} from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { embedSnapshotSlice } from "./jobs/embed-snapshot.js";
import type { EmbedJob } from "./jobs/queues.js";
import { sweepEmbeddings } from "./jobs/sweep.js";
import { standingClock } from "./testing/clock.js";
import { HASH_KEY, hashEmbedder, hashVectorOf } from "./testing/embedders.js";
import { jobOf, noLists, recordingQueue, sliceDeps } from "./testing/jobs.js";
import { recordingLogger } from "./testing/logs.js";
import { MANIFEST_FILE, type MadeSnapshot, makeSnapshot } from "./testing/made-snapshot.js";

// What a bound on the embedding (ADR-0203) holds back, over the sweeps that come after it. A
// database of its own, since a sweep looks at everything that is served.

const KEY = HASH_KEY;
const OLD_KEY: VectorKey = { ...KEY, model: "older-embedding" };

let testDatabase: TestDatabase;
const fake = hashEmbedder();
const { logger } = recordingLogger();

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});

afterAll(async () => {
  await testDatabase?.drop();
});

/** A served pack of an owner, with one document in words of its own. */
const packOf = (owner: string, name: string): Promise<MadeSnapshot> =>
  makeSnapshot(testDatabase.database, {
    visibility: "public",
    served: true,
    owner,
    files: [
      MANIFEST_FILE,
      { path: `docs/${name}.md`, text: `# ${name}\n\n${`About the ${name}. `.repeat(8)}\n` },
    ],
  });

describe("packs that a bound holds", () => {
  it("take the place of no other in a sweep, are tried again in their turn, and keep no vector of a replaced model", async () => {
    const { database } = testDatabase;
    const clock = standingClock("2026-03-04T12:00:00.000Z");
    const bounds = { maxBytesPerAccountPerDay: 10_000 };
    const run = async (job: EmbedJob) => {
      clock.advance(60_000);
      return embedSnapshotSlice(
        sliceDeps(database, fake.embedder, {
          clock,
          logger,
          policy: { scope: "public", entitlements: allowEverything, bounds },
        }),
        job,
      );
    };
    /** A sweep with room for two, an hour after the one before, and then the slices it queued. */
    const sweep = async () => {
      clock.advance(3_600_000);
      const { jobs, sent } = recordingQueue();
      const outcome = await sweepEmbeddings({
        database,
        jobs,
        key: KEY,
        scope: "public",
        lists: noLists,
        logger,
        limit: 2,
      });
      for (const { job } of sent) {
        await run(job);
      }
      return { queued: sent.map(({ job }) => job.snapshotId), dropped: outcome.dropped };
    };
    const isComplete = async (made: MadeSnapshot) => {
      const record = await getSnapshotEmbedding(database, made.scope, KEY);
      return record?.completedAt instanceof Date;
    };

    // The pack that waits is the oldest of all, and the ones the bound holds are more than a
    // sweep takes: the day of their account is spent, and each was tried when it was indexed.
    const waiting = await packOf("quiet", "dowel");
    const anvil = await packOf("busy", "anvil");
    const bellows = await packOf("busy", "bellows");
    const chisel = await packOf("busy", "chisel");
    await addEmbeddingUsage(
      database,
      anvil.repo.accountId,
      usageDayOf(clock.now()),
      { bytes: bounds.maxBytesPerAccountPerDay, sections: 1, tokens: 1 },
      clock.now(),
    );
    for (const made of [anvil, bellows, chisel]) {
      expect(await run(jobOf(made, "indexed"))).toMatchObject({
        status: "limited",
        bound: "account",
      });
    }
    // And a model was replaced.
    await writeSectionVectors(database, OLD_KEY, [
      {
        blobSha: "blob-of-an-older-model",
        section: 0,
        heading: [],
        offset: 0,
        length: 1,
        vector: hashVectorOf("old"),
      },
    ]);

    const idOf = (made: MadeSnapshot) => made.scope.snapshotId;
    // The one that can be embedded goes first, and what is left of the sweep's room to the one
    // tried longest ago. With something still to embed, the older model keeps its vectors.
    expect(await sweep()).toEqual({ queued: [waiting, anvil].map(idOf), dropped: undefined });
    expect(await isComplete(waiting)).toBe(true);
    // Only what the bound holds is left: each is tried in its turn, and the older vectors go.
    expect(await sweep()).toEqual({
      queued: [bellows, chisel].map(idOf),
      dropped: { vectors: 1, snapshots: 0 },
    });
    expect((await sweep()).queued).toEqual([anvil, bellows].map(idOf));
    expect(await isComplete(anvil)).toBe(false);

    // The next day has room again, and the sweep finds it by trying.
    clock.advance(24 * 3_600_000);
    expect((await sweep()).queued).toEqual([chisel, anvil].map(idOf));
    expect((await sweep()).queued).toEqual([idOf(bellows)]);
    expect(await Promise.all([anvil, bellows, chisel].map(isComplete))).toEqual([true, true, true]);
    expect((await sweep()).queued).toEqual([]);
  });
});
