import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { restSearchSchema } from "@skillcdn/core";
import {
  findCachedRef,
  findRepoByAlias,
  getSnapshot,
  listLocalRepositories,
  removeLocalRepository,
} from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { reconcilePackRecords } from "./directory/pack-records.js";
import { createWorker } from "./jobs/worker.js";
import { CORNER } from "./publish/store.js";
import { createHarness, type Harness } from "./testing/harness.js";
import { recordingQueue, workerConfig } from "./testing/jobs.js";
import { packFiles, writePack, writtenDown } from "./testing/local-packs.js";
import { recordingLogger } from "./testing/logs.js";
import { makeSnapshot } from "./testing/made-snapshot.js";
import { indexed } from "./testing/mounts.js";

// What the deployment keeps of a pack of its directory is kept while the directory lists the
// pack's folder under its names (ADR-0198). When a role starts, a row under names the directory
// lists no folder by is removed with its names, its index and what was counted of it, and a row
// of a pack that is there stays with everything it has. A directory that cannot be listed or
// lists nothing removes nothing, nor does the instant in which a pack's tree is exchanged.

let testDatabase: TestDatabase;
const roots: string[] = [];
beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});
afterAll(async () => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
  await testDatabase?.drop();
});
// The tests of this file share a database: each starts with no pack written down.
beforeEach(async () => {
  for (const row of await listLocalRepositories(testDatabase.database)) {
    await removeLocalRepository(testDatabase.database, row);
  }
});

function directory(): string {
  const root = mkdtempSync(join(tmpdir(), "skillcdn-pack-records-"));
  roots.push(root);
  return root;
}

/** A pack written down under these names, with an index of one document it is served from. */
async function recorded(owner: string, name: string) {
  const { database } = testDatabase;
  const saved = await writtenDown(database, owner, name);
  const repo = { accountId: saved.accountId, repoId: saved.id };
  const made = await makeSnapshot(database, {
    visibility: "public",
    served: true,
    of: { repository: saved.repository, repo },
    files: [{ path: "docs/crossing.md", text: "# The crossing\n\nThe heron waits at the ford.\n" }],
  });
  return { repo, snapshot: made.scope };
}

/** What is left of a pack written down: its name, its index and where its ref points. */
async function leftOf(owner: string, name: string, pack: Awaited<ReturnType<typeof recorded>>) {
  const { database } = testDatabase;
  return {
    name: (await findRepoByAlias(database, { host: "local", owner, repo: name })) !== undefined,
    index: (await getSnapshot(database, pack.snapshot)) !== undefined,
    ref: (await findCachedRef(database, pack.repo, "")) !== undefined,
  };
}
const ALL = { name: true, index: true, ref: true };
const NOTHING = { name: false, index: false, ref: false };

const writtenNames = async (): Promise<string[]> =>
  (await listLocalRepositories(testDatabase.database))
    .map((row) => `${row.owner}/${row.name}`)
    .sort();

const reconciled = (root: string) =>
  reconcilePackRecords({ database: testDatabase.database, root, logger: recordingLogger().logger });

describe("what is kept of the packs of the directory, when a role starts", () => {
  it("is removed under names the directory lists no folder by, and stays whole for a pack it lists", async () => {
    const root = directory();
    writePack(root, "quay", "almanac", packFiles("Almanac"));
    writePack(root, "Pier", "Charts", packFiles("Charts"));
    const almanac = await recorded("quay", "almanac");
    const charts = await recorded("Pier", "Charts");
    const others = [
      ["QUAY", "almanac"],
      ["quay", "Almanac"],
      ["quay", "almanac."],
      ["pier", "charts"],
      ["quay", "taken-away"],
      ["nobody", "almanac"],
    ] as const;
    const kept = [];
    for (const [owner, name] of others) {
      kept.push(await recorded(owner, name));
    }

    expect(await reconciled(root)).toBe(others.length);
    expect(await writtenNames()).toEqual(["Pier/Charts", "quay/almanac"]);
    for (const [at, [owner, name]] of others.entries()) {
      const pack = kept[at];
      if (pack === undefined) throw new Error("no such record");
      expect(await leftOf(owner, name, pack), `${owner}/${name}`).toEqual(NOTHING);
    }
    expect(await leftOf("quay", "almanac", almanac)).toEqual(ALL);
    expect(await leftOf("Pier", "Charts", charts)).toEqual(ALL);
    // And nothing more the next time.
    expect(await reconciled(root)).toBe(0);
  });

  it("leaves a pack that is there served from the index it had, and answers nothing under the other names", async () => {
    const root = directory();
    writePack(root, "quay", "almanac", packFiles("Almanac", "The heron waits at the ford."));
    const installation = (): Harness =>
      createHarness(testDatabase, { packsRoot: root, gitHosts: "none", landing: false });
    const before = await indexed(installation(), "/local/quay/almanac");
    for (const [owner, name] of [
      ["QUAY", "almanac"],
      ["quay", "Almanac"],
    ] as const) {
      await recorded(owner, name);
    }

    expect(await reconciled(root)).toBe(2);
    // A process that starts after it, as a role does.
    const h = installation();
    const served = await h.request("/api/v1/mounts/local/quay/almanac");
    expect(await served.json()).toMatchObject({
      commit: before.commit,
      index: { status: "ready" },
      newest: null,
    });
    const nothing = await (await h.request("/api/v1/mounts/local/quay/nothing")).text();
    for (const other of ["/local/QUAY/almanac", "/local/quay/Almanac"]) {
      const answer = await h.request(`/api/v1/mounts${other}`);
      expect(answer.status).toBe(404);
      expect(await answer.text()).toBe(nothing);
    }
    const search = restSearchSchema.parse(
      await (await h.request("/api/v1/search?query=heron")).json(),
    );
    if (search.status !== "ready") throw new Error("the search did not answer");
    expect(search.items.map((item) => item.address)).toEqual(["/local/quay/almanac"]);
  });

  it.each([
    ["is not there", (root: string) => join(root, "missing")],
    [
      "is a file",
      (root: string) => {
        writeFileSync(join(root, "packs"), "not a directory");
        return join(root, "packs");
      },
    ],
    ["lists nothing", (root: string) => root],
    [
      "lists no folder an address names",
      (root: string) => {
        mkdirSync(join(root, CORNER, "staging"), { recursive: true });
        writeFileSync(join(root, "notes.md"), "a file, not an owner\n");
        return root;
      },
    ],
  ])("removes nothing on the word of a directory that %s", async (_what, made) => {
    const root = made(directory());
    const almanac = await recorded("quay", "almanac");
    const other = await recorded("QUAY", "almanac");
    const { logger, lines } = recordingLogger();
    expect(await reconcilePackRecords({ database: testDatabase.database, root, logger })).toBe(0);
    expect(await leftOf("quay", "almanac", almanac)).toEqual(ALL);
    expect(await leftOf("QUAY", "almanac", other)).toEqual(ALL);
    // And says so, with how much it left.
    expect(lines).toMatchObject([{ level: 40, records: 2 }]);
  });

  it("removes nothing of an owner whose folder lists nothing, whatever the directory lists beside it", async () => {
    const root = directory();
    writePack(root, "pier", "charts", packFiles("Charts"));
    mkdirSync(join(root, "quay"));
    const almanac = await recorded("quay", "almanac");
    const gone = await recorded("nobody", "almanac");
    expect(await reconciled(root)).toBe(1);
    expect(await leftOf("quay", "almanac", almanac)).toEqual(ALL);
    expect(await leftOf("nobody", "almanac", gone)).toEqual(NOTHING);
  });

  it("leaves a pack whose tree is being exchanged, and removes one that is in neither place for good", async () => {
    const root = directory();
    writePack(root, "quay", "almanac", packFiles("Almanac"));
    writePack(root, "quay", "ledger", packFiles("Ledger"));
    const almanac = await recorded("quay", "almanac");
    // Between the two moves of a publish: the tree is out of its place, and the note stands.
    const place = join(root, "quay", "almanac");
    const away = join(root, CORNER, "versions", "quay", "almanac", "tree");
    const note = join(root, CORNER, "swapping", "quay", "almanac.json");
    mkdirSync(join(away, ".."), { recursive: true });
    mkdirSync(join(note, ".."), { recursive: true });
    renameSync(place, away);
    writeFileSync(note, '{"version":null}');
    // The second move comes while the role is starting: the pack is there, and stays.
    const moved = new Promise<void>((done) => {
      setTimeout(() => {
        renameSync(away, place);
        rmSync(note);
        done();
      }, 150);
    });
    expect(await reconciled(root)).toBe(0);
    await moved;
    expect(await leftOf("quay", "almanac", almanac)).toEqual(ALL);
    // Taken away by other means, with no publish under way, it is a pack no more.
    renameSync(place, away);
    expect(await reconciled(root)).toBe(1);
    expect(await leftOf("quay", "almanac", almanac)).toEqual(NOTHING);
  });

  it("is held to the directory by the worker role as it starts", async () => {
    const root = directory();
    writePack(root, "quay", "almanac", packFiles("Almanac"));
    const almanac = await recorded("quay", "almanac");
    const other = await recorded("QUAY", "almanac");
    const { logger } = recordingLogger();
    const worker = createWorker(workerConfig({ packs: { root, access: "public" } }), {
      database: testDatabase.database,
      jobs: recordingQueue().jobs,
      embedder: undefined,
      clock: { now: () => new Date() },
      logger,
    });
    try {
      await worker.start();
      expect(await leftOf("quay", "almanac", almanac)).toEqual(ALL);
      expect(await leftOf("QUAY", "almanac", other)).toEqual(NOTHING);
    } finally {
      await worker.close(1000);
    }
  });
});
