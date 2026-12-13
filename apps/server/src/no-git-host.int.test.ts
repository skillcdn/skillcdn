import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseAddress, restFeaturedSchema, restMountSchema } from "@skillcdn/core";
import type { JobQueue } from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listDirectoryPacks } from "./directory/directory-host.js";
import { loadWebBundle, type WebBundle } from "./http/web.js";
import { createIndexAhead } from "./jobs/index-ahead.js";
import type { IndexJob } from "./jobs/queues.js";
import { createWorker, type Worker } from "./jobs/worker.js";
import { MountError } from "./mounts/mount-service.js";
import { createFixtureHost, type FixtureHost } from "./testing/fixture-host.js";
import { createHarness, type Harness } from "./testing/harness.js";
import { createWebBuild, type WebBuildFixture } from "./testing/web-build.js";

// A deployment without a git host (`GIT_HOSTS=none`, ADR-0168): the packs of its own directory
// are all it serves. An address of a git host is answered at once as a repository nobody has,
// over MCP, over REST and on the pages, and nothing is asked of a git host for any reason: the
// tests hand the deployment no host at all, and see on the fixture host that it was left alone.

const BROWSER = { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" };
/** A repository the fixture host has, and one it has not. */
const THERE = "/gh/acme/single-skill";
const NOWHERE = "/gh/acme/no-such-repo";
const ALMANAC = "/local/orchard/almanac";
/** A pack of a directory only the worker reads, which nobody asked for. */
const CELLAR = "/local/orchard/cellar";
const INITIALIZE = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "a-test", version: "1" },
  },
});

let testDatabase: TestDatabase;
let root: string;
let workerRoot: string;
let build: WebBuildFixture;
let web: WebBundle;
const closing: Worker[] = [];

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  build = createWebBuild();
  web = await loadWebBundle(build.root, {
    publicUrl: "https://skills.example",
    tags: { landingSections: [], gitHost: false, packs: "public" },
  });
  root = mkdtempSync(join(tmpdir(), "skillcdn-hostless-"));
  workerRoot = mkdtempSync(join(tmpdir(), "skillcdn-hostless-worker-"));
  for (const [directory, name, title] of [
    [root, "almanac", "Almanac"],
    [workerRoot, "cellar", "Cellar"],
  ] as const) {
    const pack = join(directory, "orchard", name);
    mkdirSync(join(pack, "docs"), { recursive: true });
    writeFileSync(
      join(pack, "SKILLCDN.md"),
      `---\nname: ${title}\ndescription: ${title} of the orchard: what is pruned, grafted, picked and kept, as a pack of documents.\ndocuments:\n  - docs\nlicense: MIT\n---\n`,
    );
    writeFileSync(join(pack, "docs", "README.md"), `# ${title}\n\n- pruning.md\n`);
    writeFileSync(
      join(pack, "docs", "pruning.md"),
      "# Pruning\n\nThe pear trees are pruned before the sap rises.\n",
    );
  }
});
afterAll(async () => {
  for (const worker of closing) {
    await worker.close(1000);
  }
  rmSync(root, { recursive: true, force: true });
  rmSync(workerRoot, { recursive: true, force: true });
  build?.remove();
  await testDatabase?.drop();
});

/** A deployment without a git host, and the host it was not given. */
function hostless(): { readonly h: Harness; readonly host: FixtureHost } {
  const host = createFixtureHost("hostless");
  const h = createHarness(testDatabase, {
    host,
    gitHosts: "none",
    packsRoot: root,
    web,
    landing: false,
  });
  return { h, host };
}

const mcp = (h: Harness, address: string) =>
  h.request(address, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: INITIALIZE,
  });

async function inputOf(page: Response): Promise<{ readonly data: unknown }> {
  const match = /<pre id="input">(.*?)<\/pre>/s.exec(await page.text());
  if (match?.[1] === undefined) {
    throw new Error("not a rendered page");
  }
  return JSON.parse(match[1]) as { readonly data: unknown };
}

describe("a deployment without a git host", () => {
  it("answers an address of a git host as a repository nobody has, and asks no host", async () => {
    const { h, host } = hostless();
    // What a deployment with a git host answers for a repository the host does not have.
    const usual = createHarness(testDatabase, { web });

    for (const path of [
      `/api/v1/mounts${THERE}`,
      `/api/v1/browse${THERE}`,
      `/api/v1/find${THERE}?query=release`,
      `/api/v1/raw${THERE}?path=README.md`,
    ]) {
      const refused = await h.request(path);
      const unknown = await usual.request(path.replace(THERE, NOWHERE));
      expect(refused.status, path).toBe(404);
      expect(refused.status, path).toBe(unknown.status);
      expect(await refused.json(), path).toEqual(await unknown.json());
    }

    const connected = await mcp(h, THERE);
    const unknown = await mcp(usual, NOWHERE);
    expect(connected.status).toBe(404);
    expect(connected.status).toBe(unknown.status);
    expect(await connected.json()).toEqual(await unknown.json());

    const page = await h.request(THERE, { headers: BROWSER });
    const unknownPage = await usual.request(NOWHERE, { headers: BROWSER });
    expect(page.status).toBe(404);
    expect((await inputOf(page)).data).toEqual((await inputOf(unknownPage)).data);

    // The pictures of an address, and the page and the listing of an account, are nothing.
    for (const path of [`/social${THERE}`, `/badge${THERE}`, `/icon${THERE}`]) {
      expect((await h.request(path)).status, path).toBe(404);
    }
    expect((await h.request("/gh/acme", { headers: BROWSER })).status).toBe(404);
    expect((await h.request("/api/v1/owners/gh/acme")).status).toBe(404);

    expect(host.asked).toEqual([]);
    expect(Object.values(host.calls).every((count) => count === 0)).toBe(true);
  });

  it("features nothing unless the operator features a pack of the directory", async () => {
    const { h, host } = hostless();
    const featured = async () =>
      restFeaturedSchema.parse(await (await h.request("/api/v1/featured")).json()).items;
    // No reference repository stands in: it is read from a git host.
    expect(await featured()).toEqual([]);
    // What the operator featured while there was a git host is not asked for either.
    await h.lists.add("featured", THERE);
    await h.lists.add("featured", ALMANAC);
    const fresh = hostless();
    const items = restFeaturedSchema.parse(
      await (await fresh.h.request("/api/v1/featured")).json(),
    ).items;
    expect(items.map((item) => item.address)).toEqual([ALMANAC]);
    expect(Object.values(host.calls).every((count) => count === 0)).toBe(true);
    expect(Object.values(fresh.host.calls).every((count) => count === 0)).toBe(true);
  });

  it("serves the packs of its directory as any deployment does, on a front page that is the browse page", async () => {
    const { h, host } = hostless();
    const mount = restMountSchema.parse(await (await h.request(`/api/v1/mounts${ALMANAC}`)).json());
    expect(mount.repository).toMatchObject({ host: "local", owner: "orchard", name: "almanac" });
    expect((await mcp(h, ALMANAC)).status).toBe(200);

    const front = await h.request("/", { headers: BROWSER });
    expect(front.status).toBe(200);
    const html = await front.text();
    // The pages are told there is no git host, and who reads the packs.
    expect(html).toContain('<meta name="skillcdn-git-hosts" content="none">');
    expect(html).toContain('<meta name="skillcdn-packs" content="public">');
    expect(html).toContain(ALMANAC);
    expect(Object.values(host.calls).every((count) => count === 0)).toBe(true);
  });

  it("indexes the directory ahead from a worker that has no git host either", async () => {
    const sent: IndexJob[] = [];
    const jobs: JobQueue = {
      ensureQueue: async () => {},
      send: async (_name, data) => {
        sent.push(data as IndexJob);
        return "sent";
      },
      work: async () => {},
      schedule: async () => {},
      unschedule: async () => {},
      waiting: async () => [],
      reorder: async () => false,
      counts: async () => [],
      failures: async () => [],
      stop: async () => {},
    };
    const logger = pino({ level: "silent" });
    const clock = { now: () => new Date() };
    const ahead = { scope: "listed", intervalMs: 900_000, limit: 50 } as const;
    const worker = createWorker(
      {
        mounts: { repoTtlMs: 60_000, refTtlMs: 60_000 },
        indexing: {
          waitMs: 10_000,
          concurrency: 2,
          leaseMs: 60_000,
          ahead,
          retentionMs: 0,
          limits: {
            maxTreeEntries: 1000,
            maxIndexedFiles: 100,
            maxIndexedFileBytes: 262_144,
            maxIndexedTotalBytes: 1_048_576,
            maxReadableFileBytes: 262_144,
            maxArchiveBytes: 10_000_000,
          },
        },
        embedConcurrency: 1,
        scope: "none",
        packs: { root: workerRoot, access: "public" },
      },
      { database: testDatabase.database, jobs, embedder: undefined, clock, logger },
    );
    closing.push(worker);
    const indexAhead = createIndexAhead({
      database: testDatabase.database,
      jobs,
      mounts: worker.mounts,
      snapshots: worker.snapshots,
      lists: { listedKeys: async () => [] },
      config: ahead,
      directoryPacks: (limit) => listDirectoryPacks(workerRoot, limit),
      clock,
      logger,
    });
    await indexAhead.look();
    const job = sent.find(({ address }) => address === CELLAR);
    if (job === undefined) throw new Error("the pack of the directory was not found");
    expect(await indexAhead.run(job)).toMatchObject({ refs: 1, indexed: 1 });

    // A repository of a git host is nothing to this worker, whoever asks for it.
    const there = parseAddress(THERE);
    if (!there.ok) throw new Error("not an address");
    await expect(worker.mounts.resolve(there.value)).rejects.toBeInstanceOf(MountError);
  });
});
