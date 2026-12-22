import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  formatAddress,
  ICON_ROUTE,
  restErrorSchema,
  restFeaturedSchema,
  restSearchSchema,
} from "@skillcdn/core";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadWebBundle, type WebBundle } from "./http/web.js";
import { indexRepositoryJob } from "./jobs/index-repository.js";
import { createWorker } from "./jobs/worker.js";
import { standingClock } from "./testing/clock.js";
import { createFixtureLogin } from "./testing/fixture-login.js";
import { createHarness, type Harness, type HarnessOptions } from "./testing/harness.js";
import { recordingQueue, workerConfig } from "./testing/jobs.js";
import { writePack } from "./testing/local-packs.js";
import { recordingLogger } from "./testing/logs.js";
import { addressOf, answerOf, browseIn, indexed, mountOf } from "./testing/mounts.js";
import { BROWSER, inputOf } from "./testing/requests.js";
import { call } from "./testing/tool-text.js";
import { createWebBuild, type WebBuildFixture } from "./testing/web-build.js";

// A deployment serves packs from a directory of its own at `local` addresses (ADR-0071): as a
// repository of a git host is served, by the same routes and tools, with the hash of the tree
// as the commit. The tests share one database and one directory of packs; a test that changes
// a pack has one of its own.

const FIXTURES = fileURLToPath(new URL("../fixtures/.repositories", import.meta.url));
const HANDBOOK = "/local/acme/handbook";
const NOTES = "/local/acme/notes";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

let testDatabase: TestDatabase;
let root: string;
let build: WebBuildFixture;
let web: WebBundle;
beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  build = createWebBuild();
  web = await loadWebBundle(build.root, { publicUrl: "https://skills.example" });
  root = mkdtempSync(join(tmpdir(), "skillcdn-packs-"));
  cpSync(join(FIXTURES, "document-pack"), join(root, "acme", "handbook"), { recursive: true });
  // A document pack of this file's own, which one test changes.
  writePack(root, "acme", "notes", {
    "SKILLCDN.md":
      "---\nname: Notes\ndescription: Notes about kettles, as a pack of documents.\ndocuments:\n  - docs\nlicense: MIT\n---\n",
    "README.md": "# Notes\n\nNotes about kettles.\n",
    "docs/README.md": "# The notes\n\n- big.md\n- kettle.md\n",
    // A chapter with its picture and its original beside it (ADR-0076).
    "docs/kettle.md":
      "---\ntitle: The kettle\nsource: sources/kettle.pdf\n---\n# The kettle\n\n![A kettle on a stove](images/kettle.png)\n\nIt boils.\n",
    "docs/images/kettle.png": PNG,
    "docs/sources/kettle.pdf": "%PDF-1.7 pretend",
    // Over the read limit of the harness: indexed, never read, so that its source is named.
    "docs/big.md": `# Big\n\n${"word ".repeat(1200)}\n`,
  });
});
afterAll(async () => {
  rmSync(root, { recursive: true, force: true });
  build?.remove();
  await testDatabase?.drop();
});

/** A harness on a clock the test moves: a ref is trusted for a minute, and the test lets it pass. */
function harness(options: HarnessOptions = {}) {
  const clock = standingClock("2026-03-01T00:00:00Z");
  const h = createHarness(testDatabase, { packsRoot: root, clock, ...options });
  return { ...h, later: () => clock.advance(90_000) };
}

async function errorOf(h: Pick<Harness, "request">, path: string) {
  const response = await h.request(path);
  return { status: response.status, body: restErrorSchema.parse(await response.json()) };
}

describe("a deployment with a directory of packs", () => {
  it("serves a directory as a public, verified pack of the local host, at the hash of its tree", async () => {
    const h = harness();
    const body = await indexed(h, HANDBOOK);
    expect(body.address).toBe(HANDBOOK);
    expect(body.repository).toEqual({
      host: "local",
      owner: "acme",
      name: "handbook",
      defaultBranch: "working",
      description: null,
      avatar: "",
      visibility: "public",
    });
    expect(body.verified).toBe(true);
    expect(body.ref).toBeNull();
    expect(body.commit).toMatch(/^[0-9a-f]{40}$/);
    // The same files read by another process are the same commit.
    expect((await indexed(harness(), HANDBOOK)).commit).toBe(body.commit);
    // The owner of a directory is a name: there is no picture to serve as the icon.
    expect((await h.request(`${ICON_ROUTE}${HANDBOOK}`)).status).toBe(404);
  });

  it("answers MCP at the address as it answers a repository", async () => {
    const h = harness();
    const body = await indexed(h, HANDBOOK);
    const client = await h.connect(HANDBOOK);
    const instructions = client.getInstructions() ?? "";
    expect(instructions).toContain("acme/handbook");
    expect(instructions).toContain(`(commit ${body.commit.slice(0, 7)}`);
    const tools = (await client.listTools()).tools.map((tool) => tool.name).sort();
    expect(tools).toEqual(["browse_repo", "load_skill", "read_repo_file", "search_repo"]);
    expect((await call(client, "search_repo", { query: "invoice" })).text).toContain(
      "docs/invoicing.md",
    );
    await client.close();
  });

  it("renders the page of the address for a browser with what the address serves", async () => {
    const h = harness({ web });
    const body = await indexed(h, HANDBOOK);
    const page = await h.request(HANDBOOK, { headers: BROWSER });
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await inputOf(page)).toMatchObject({
      pathname: HANDBOOK,
      data: {
        mount: {
          ready: { address: HANDBOOK, commit: body.commit, repository: { host: "local" } },
        },
      },
    });
    // One segment short of a pack is the page of its owner (ADR-0168), where it owns one.
    expect((await h.request("/local/acme", { headers: BROWSER })).status).toBe(200);
    expect((await h.request("/local/nobody", { headers: BROWSER })).status).toBe(404);
  });

  it("knows no ref of a working tree, and nothing by another name, in the words of any name that is nothing", async () => {
    const h = harness();
    const ref = await errorOf(h, `/api/v1/mounts${HANDBOOK}@main`);
    expect(ref.status).toBe(404);
    const missing = await errorOf(h, "/api/v1/mounts/local/acme/nothing");
    const unknown = await errorOf(h, "/api/v1/mounts/gh/acme/nothing");
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual(unknown.body);
    // A name the grammar allows and the directory does not have: a file, or a hidden directory.
    expect((await errorOf(h, "/api/v1/mounts/local/acme/notes.md")).status).toBe(404);
  });

  it("asks the git host people sign in at nothing about a name of the directory", async () => {
    // A person signed in asks for a pack the directory does not have. Their git host is asked
    // which repository a name means to them, and that host has nothing to say about this one.
    const login = createFixtureLogin();
    const h = harness({ login });
    const cookie = await h.signIn("alice");
    const before = login.calls.visibleRepository;
    for (const address of ["/local/acme/nothing-for-alice", "/local/alice/nothing"]) {
      const response = await h.request(`/api/v1/mounts${address}`, { headers: { cookie } });
      expect(response.status, address).toBe(404);
    }
    expect(login.calls.visibleRepository).toBe(before);
  });

  it("serves no local address without a directory of packs", async () => {
    const h = createHarness(testDatabase);
    const local = await errorOf(h, `/api/v1/mounts${HANDBOOK}`);
    const unknown = await errorOf(h, "/api/v1/mounts/gh/acme/nothing");
    expect(local.status).toBe(404);
    expect(local.body).toEqual(unknown.body);
  });

  it("names its own route as the source of what it does not carry, and sends the bytes from there as an attachment (ADR-0077)", async () => {
    const h = harness();
    await indexed(h, NOTES);
    const { outline } = await browseIn(h, NOTES, { path: "docs/big.md" });
    expect(outline?.unavailable).toBe("too_large");
    expect(outline?.sourceUrl).toBe("/api/v1/raw/local/acme/notes?path=docs%2Fbig.md");
    // The file over the read limit, whole, from the disk, with no size limit of the route's own.
    const big = await h.request("/api/v1/raw/local/acme/notes?path=docs%2Fbig.md");
    expect(big.status).toBe(200);
    expect(big.headers.get("content-type")).toBe("application/octet-stream");
    expect(big.headers.get("content-disposition")).toBe(
      `attachment; filename="big.md"; filename*=UTF-8''big.md`,
    );
    expect(big.headers.get("x-content-type-options")).toBe("nosniff");
    expect(big.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    expect(big.headers.get("cache-control")).toBe("no-store");
    expect((await big.text()).startsWith("# Big\n")).toBe(true);
    // A picture: a read names the route, the outline of the chapter names the picture.
    const refused = await h.request(`/api/v1/files${NOTES}?path=docs%2Fimages%2Fkettle.png`);
    expect(refused.status).toBe(415);
    expect(await refused.json()).toMatchObject({
      error: {
        code: "file.not_text",
        sourceUrl: "/api/v1/raw/local/acme/notes?path=docs%2Fimages%2Fkettle.png",
      },
    });
    const picture = await h.request("/api/v1/raw/local/acme/notes?path=docs%2Fimages%2Fkettle.png");
    expect(picture.status).toBe(200);
    expect(new Uint8Array(await picture.arrayBuffer())).toEqual(PNG);
    const outlined = await browseIn(h, NOTES, { path: "docs/kettle.md" });
    expect(outlined.outline?.images).toEqual([
      { path: "docs/images/kettle.png", alt: "A kettle on a stove" },
    ]);
    expect(outlined.outline?.sources).toEqual([
      {
        text: "sources/kettle.pdf",
        path: "docs/sources/kettle.pdf",
        url: "/api/v1/raw/local/acme/notes?path=docs%2Fsources%2Fkettle.pdf",
      },
    ]);
    // Nothing outside the index is sent, and nothing of another name.
    expect((await h.request("/api/v1/raw/local/acme/notes?path=README.md")).status).toBe(200);
    expect((await h.request("/api/v1/raw/local/acme/notes?path=nothing.png")).status).toBe(404);
    expect((await h.request("/api/v1/raw/local/acme/nothing?path=README.md")).status).toBe(404);
  });

  it("sees a changed file as a new commit once the ref's time is up, and lists what changed", async () => {
    const h = harness();
    const first = await indexed(h, NOTES);
    writePack(root, "acme", "notes", { "docs/kettles.md": "# Kettles\n\nBoil, then pour.\n" });
    // Within the minute the ref is trusted, the pack is what it was.
    expect((await mountOf(h, NOTES)).commit).toBe(first.commit);
    h.later();
    // Served from the first commit while the new one is indexed (ADR-0068), then from the new one.
    await vi.waitFor(
      async () => expect((await indexed(h, NOTES)).commit).not.toBe(first.commit),
      15_000,
    );
    const { entries } = await browseIn(h, NOTES, { path: "docs" });
    expect(entries.map((entry) => entry.path)).toContain("docs/kettles.md");
  });

  it("is featured as any repository is, and found by the search across every pack", async () => {
    const h = harness();
    await indexed(h, HANDBOOK);
    await h.lists.add("featured", HANDBOOK);
    const featured = await answerOf(h, restFeaturedSchema, "/api/v1/featured");
    const card = featured.items.find((item) => item.address === HANDBOOK);
    expect(card?.repository).toMatchObject({ host: "local", owner: "acme", avatar: "" });
    expect(card?.verified).toBe(true);

    h.later();
    const search = await answerOf(h, restSearchSchema, "/api/v1/search?query=invoicing");
    const found = search.items.find((item) => item.address.startsWith(HANDBOOK));
    expect(found).toBeDefined();
    // Vouched for by whoever put it there, in a result as on its page (ADR-0168).
    expect(found?.pack?.verified).toBe(true);
  });

  it("is found by that search no longer once its directory is gone, a day on at the latest", async () => {
    const clock = standingClock("2026-04-01T00:00:00Z");
    const h = harness({ clock });
    const found = async (word: string) =>
      (await answerOf(h, restSearchSchema, `/api/v1/search?query=${word}`)).items.map(
        (item) => item.address,
      );
    writePack(root, "acme", "samovars", {
      "SKILLCDN.md": "---\ndescription: How to keep a samovar.\ndocuments:\n  - docs\n---\n",
      "docs/samovar.md": "# The samovar\n\nDescale it monthly.\n",
    });
    await indexed(h, "/local/acme/samovars");
    await indexed(h, HANDBOOK);
    clock.advance(90_000);
    expect(await found("samovar")).toEqual(["/local/acme/samovars"]);

    // Nothing announces it, and nobody asks for the address: what was read of it is still there.
    rmSync(join(root, "acme", "samovars"), { recursive: true });
    clock.advance(86_400_000);
    expect(await found("samovar")).toEqual([]);
    expect(await found("invoicing")).toContain(HANDBOOK);
  });
});

describe("the worker of a deployment that reads its packs with a token", () => {
  it("indexes a private pack it is asked to, which is nothing to everyone", async () => {
    const address = addressOf("/local/acme/ledgers");
    writePack(root, "acme", "ledgers", { "docs/README.md": "# Ledgers\n\nKept in ink.\n" });
    const clock = standingClock("2026-04-02T00:00:00Z");
    const { logger } = recordingLogger();
    const { jobs } = recordingQueue();
    const { mounts, snapshots } = createWorker(workerConfig({ packs: { root, access: "token" } }), {
      database: testDatabase.database,
      jobs,
      gitHost: undefined,
      embedder: undefined,
      clock,
      logger,
    });
    await expect(mounts.resolve(address)).rejects.toMatchObject({ reason: "repo_not_found" });
    const job = { address: formatAddress(address) };
    await indexRepositoryJob({ mounts, snapshots, jobs, key: undefined, clock, logger }, job);
    const mount = await mounts.resolveGranted(address);
    expect(mount.repo.repository.visibility).toBe("private");
    expect((await snapshots.ready(mount, 0)).status).toBe("ready");
  });
});
