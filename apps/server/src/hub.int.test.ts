import type { Client } from "@modelcontextprotocol/client";
import { restSearchSchema } from "@skillcdn/core";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { SURFACE_TTL_MS } from "@skillcdn/serve";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as z from "zod";
import { HUB_DEFAULTS } from "./config/config.js";
import { createFixtureHost } from "./testing/fixture-host.js";
import { createHarness, type Harness, type HarnessOptions } from "./testing/harness.js";

// The search across every pack a deployment serves (ADR-0070): the REST route and the MCP server
// at the root, over the packs the deployment has indexed and the operator has not blocked. The
// tests share one database, so the packs of an earlier test are still there for a later one.

let testDatabase: TestDatabase;
beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});
afterAll(async () => {
  await testDatabase?.drop();
});

/**
 * A harness on a clock the test moves: the packs a search covers are read again after a moment.
 * Without the cache of answers (ADR-0075), unless a test asks for it: an answer kept would hide
 * the packs that arrived since.
 */
function harness(options: HarnessOptions = {}) {
  let now = Date.parse("2026-02-01T00:00:00Z");
  const h = createHarness(testDatabase, {
    clock: { now: () => new Date(now) },
    hub: { ...HUB_DEFAULTS, cacheMs: 0 },
    ...options,
  });
  const later = (): void => {
    now += 20_000;
  };
  return { ...h, later };
}
const INDEXED_WITHIN = { timeout: 15_000, interval: 50 };

/** Resolves the address and waits until its index is ready. */
async function indexed(h: Pick<Harness, "request">, address: string): Promise<void> {
  await expect
    .poll(async () => {
      const response = await h.request(`/api/v1/mounts${address}`);
      const body = (await response.json()) as { index: { status: string } };
      return body.index.status;
    }, INDEXED_WITHIN)
    .toBe("ready");
}

async function search(h: Pick<Harness, "request">, query: string) {
  const response = await h.request(`/api/v1/search?${query}`);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  return restSearchSchema.parse(await response.json());
}

async function searchText(client: Client, query: string, limit?: number): Promise<string> {
  const result = await client.callTool({
    name: "search_packs",
    arguments: limit === undefined ? { query } : { query, limit },
  });
  expect(result.structuredContent).toBeUndefined();
  return (result.content as { text?: string }[]).map((block) => block.text ?? "").join("\n");
}

describe("the search across every pack", () => {
  it("answers the words of every indexed public pack, each result under the address of its pack", async () => {
    const host = createFixtureHost("hub-rest");
    const h = harness({ host });
    const before = (await search(h, "query=release")).packs;
    await indexed(h, "/gh/acme/multi-skill");
    await indexed(h, "/gh/acme/document-pack");
    // The packs searched are kept for a moment: the two just indexed are seen after it.
    expect((await search(h, "query=release")).packs).toBe(before);
    h.later();

    const found = await search(h, "query=release+notes");
    expect(found.packs).toBe(before + 2);
    expect(found.query).toBe("release notes");
    const addresses = new Set(found.items.map((item) => item.address));
    expect(addresses.has("/gh/acme/multi-skill")).toBe(true);
    expect(addresses.has("/gh/acme/document-pack")).toBe(true);
    const skill = found.items.find(
      (item) => item.item.kind === "skill" && item.address === "/gh/acme/multi-skill",
    );
    expect(skill).toMatchObject({
      repository: "Acme/multi-skill",
      item: { kind: "skill", name: "release-notes", path: "skills/release-notes/SKILL.md" },
    });
    const document = found.items.find(
      (item) => item.item.kind === "document" && item.item.path === "docs/release-notes.md",
    );
    expect(document?.address).toBe("/gh/acme/document-pack");
    expect(document?.item.kind === "document" ? document.item.sections?.length : 0).toBeGreaterThan(
      0,
    );
    // Without a model, the ranking says nothing of meaning.
    expect(found.ranking).toBeUndefined();
    // The words judge how a result matches, as inside a mount (ADR-0141): a skill whose name
    // and description hold the query is a close match by them, and so is the document whose
    // best section does.
    expect(skill?.item.match).toMatchObject({ strength: "close", by: ["words"], words: 1 });
    expect(document?.item.match).toMatchObject({ strength: "close", by: ["words"] });
    // A skill whose description holds next to nothing of a query written in its language has
    // the words against it.
    const far = await search(h, "query=release+quarterly+payroll+invoices+reconciliation");
    const loose = far.items.find((item) => item.item.kind === "skill");
    expect(loose?.item.match).toMatchObject({ strength: "loose", by: ["words"] });
    // A code asked for by itself: the document one of whose headings names it stands first,
    // before the release notes that mention it (ADR-0079).
    const coded = await search(h, "query=JOB-4090");
    expect(coded.items[0]).toMatchObject({
      address: "/gh/acme/document-pack",
      item: { kind: "document", path: "docs/api/jobs.md" },
    });
    expect(coded.ranking).toBeUndefined();

    expect((await search(h, "query=release+notes&limit=1")).items).toHaveLength(1);
    for (const bad of [
      "query=",
      "query=%20",
      "limit=3",
      "query=release&limit=0",
      "query=release&limit=99",
    ]) {
      expect((await h.request(`/api/v1/search?${bad}`)).status, bad).toBe(400);
    }
  });

  it("serves the one tool at the root to an MCP client, and leaves a browser's GET to the pages", async () => {
    const host = createFixtureHost("hub-mcp");
    const h = harness({ host });
    await indexed(h, "/gh/acme/multi-skill");
    const client = await h.connect("/");
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(["search_packs"]);
    const instructions = client.getInstructions() ?? "";
    expect(instructions).toMatch(/\d+ public packs? served at http:\/\//);
    expect(instructions).toContain("search_packs");
    expect(instructions).toContain("/gh/<owner>/<repo>");

    const text = await searchText(client, "release notes");
    expect(text).toContain("/gh/acme/multi-skill");
    expect(text).toContain("skill: release-notes (skills/release-notes/SKILL.md)");
    expect(text).toContain("Connect to a pack at http://");
    expect(await searchText(client, "nothingmatchesthisword")).toContain("No results for");
    await client.close();

    // What the root says of itself is the same for everyone and changes with a release, but for
    // the count of the packs: a client of the current revision may keep it an hour.
    const current = await h.connect("/", { revision: "current" });
    const cacheFields = z.looseObject({ ttlMs: z.number(), cacheScope: z.string() });
    const hour = { ttlMs: SURFACE_TTL_MS, cacheScope: "public" };
    expect(cacheFields.parse(await current.discover())).toMatchObject(hour);
    expect(await current.request({ method: "tools/list", params: {} }, cacheFields)).toMatchObject(
      hour,
    );
    await current.close();

    // A plain GET of the root is not an MCP request: without the pages, there is nothing at it.
    const page = await h.request("/", { headers: { accept: "text/html" } });
    expect(page.status).toBe(404);
    expect(await page.json()).toMatchObject({ error: { code: "not_found" } });
  });

  it("keeps an answer for as long as it is told, says so to the caches, and refuses more searches than it runs at once", async () => {
    const host = createFixtureHost("hub-cache");
    const h = harness({ host, hub: { ...HUB_DEFAULTS, cacheMs: 60_000, concurrency: 1 } });
    await indexed(h, "/gh/acme/multi-skill");
    await indexed(h, "/gh/acme/document-pack");
    h.later();
    const first = await h.request("/api/v1/search?query=release+notes");
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toBe(
      "public, max-age=60, s-maxage=60, stale-while-revalidate=60",
    );
    const inPack = (found: { items: { address: string }[] }) =>
      found.items.some((item) => item.address === "/gh/acme/document-pack");
    expect(inPack(restSearchSchema.parse(await first.json()))).toBe(true);
    // A pack the operator blocks since stays in the answer kept, however spaced the question;
    // it is gone once the answer has been let go of.
    await h.lists.add("blocked", "/gh/acme/document-pack");
    h.later();
    const kept = await h.request("/api/v1/search?query=release++notes");
    expect(inPack(restSearchSchema.parse(await kept.json()))).toBe(true);
    h.later();
    h.later();
    h.later();
    const fresh = await h.request("/api/v1/search?query=release+notes");
    expect(inPack(restSearchSchema.parse(await fresh.json()))).toBe(false);
    await h.lists.remove("blocked", "/gh/acme/document-pack");
    // Two different questions at once, one search at a time: the second is told to come back.
    const [one, two] = await Promise.all([
      h.request("/api/v1/search?query=skills+one"),
      h.request("/api/v1/search?query=skills+two"),
    ]);
    const statuses = [one.status, two.status].sort();
    expect(statuses).toEqual([200, 503]);
    const refused = one.status === 503 ? one : two;
    expect(refused.headers.get("retry-after")).toBe("2");
    expect(refused.headers.get("cache-control")).toBe("no-store");
    expect(await refused.json()).toMatchObject({ error: { code: "search.busy" } });
  });

  it("leaves out a pack the operator blocked, once it reads the packs again", async () => {
    const host = createFixtureHost("hub-blocked");
    const h = harness({ host });
    await indexed(h, "/gh/acme/multi-skill");
    await indexed(h, "/gh/acme/document-pack");
    const before = (await search(h, "query=release")).packs;
    expect(before).toBeGreaterThanOrEqual(2);
    await h.lists.add("blocked", "/gh/acme/document-pack");
    h.later();
    const found = await search(h, "query=release");
    expect(found.packs).toBe(before - 1);
    expect(found.items.some((item) => item.address === "/gh/acme/document-pack")).toBe(false);
    expect(found.items.some((item) => item.address === "/gh/acme/multi-skill")).toBe(true);
    await h.lists.remove("blocked", "/gh/acme/document-pack");
  });

  it("shows no result of a repository the git host no longer shows to everyone, once a day has passed since it was asked", async () => {
    const host = createFixtureHost("hub-public");
    let now = Date.parse("2026-02-10T00:00:00Z");
    const h = createHarness(testDatabase, {
      host,
      clock: { now: () => new Date(now) },
      hub: { ...HUB_DEFAULTS, cacheMs: 0 },
    });
    const addresses = async (): Promise<string[]> =>
      (await search(h, "query=conventional+commits")).items.map((item) => item.address);
    await indexed(h, "/gh/acme/single-skill");
    await indexed(h, "/gh/acme/multi-skill");
    now += 20_000;
    expect(await addresses()).toContain("/gh/acme/single-skill");
    const repositoryCalls = (): number =>
      host.asked.filter((call) => call.method === "getRepository").length;

    // Its owner makes it private. Nobody asks for its address, so the index has it as it was,
    // and what the host said within the day is believed: the host is not asked.
    host.hide("single-skill");
    now += 60 * 60_000;
    const asked = repositoryCalls();
    expect(await addresses()).toContain("/gh/acme/single-skill");
    expect(repositoryCalls()).toBe(asked);

    // A day on, the host is asked before a result is shown, and shows the name to nobody.
    now += 24 * 60 * 60_000;
    const logged = h.logs.length;
    const covered = (await search(h, "query=conventional+commits")).packs;
    expect(repositoryCalls()).toBeGreaterThan(asked);
    expect(await addresses()).not.toContain("/gh/acme/single-skill");
    // The log says which way it left: the host said so when a result was to be shown.
    expect(h.logs.slice(logged)).toContainEqual(
      expect.objectContaining({
        renamed: false,
        msg: "a pack of a search is not public now, and is left out of it",
      }),
    );
    // The index has it as public no longer: the packs read again do not cover it, and the
    // host is not asked about it again.
    now += 20_000;
    const again = repositoryCalls();
    const after = await search(h, "query=conventional+commits");
    expect(after.packs).toBe(covered - 1);
    expect(repositoryCalls()).toBe(again);

    // A host that cannot say whether a repository is public is not a yes either: a result of
    // a pack it was not asked about for a day is left out, and comes back with the host.
    now += 24 * 60 * 60_000;
    const unreachable = createFixtureHost("hub-public");
    unreachable.fail("getRepository");
    const cautious = createHarness(testDatabase, {
      host: unreachable,
      clock: { now: () => new Date(now) },
      hub: { ...HUB_DEFAULTS, cacheMs: 0 },
    });
    const guarded = await search(cautious, "query=release+notes");
    expect(guarded.items.some((item) => item.address === "/gh/acme/multi-skill")).toBe(false);
    const back = await search(h, "query=release+notes");
    expect(back.items.some((item) => item.address === "/gh/acme/multi-skill")).toBe(true);
  });

  it("shows no result of a repository whose name the git host has given to another", async () => {
    const host = createFixtureHost("hub-replaced");
    let now = Date.parse("2026-03-01T00:00:00Z");
    const h = createHarness(testDatabase, {
      host,
      clock: { now: () => new Date(now) },
      hub: { ...HUB_DEFAULTS, cacheMs: 0 },
    });
    const addresses = async (): Promise<string[]> =>
      (await search(h, "query=conventional+commits")).items.map((item) => item.address);
    await indexed(h, "/gh/acme/single-skill");
    now += 20_000;
    expect(await addresses()).toContain("/gh/acme/single-skill");

    // Its owner deletes it and makes a new public repository of the same name, which nobody has
    // asked for. The name is public, but it is another repository: the one the index holds is
    // not shown under it, today or later.
    host.replace("single-skill");
    now += 25 * 60 * 60_000;
    expect(await addresses()).not.toContain("/gh/acme/single-skill");
    now += 20_000;
    expect(await addresses()).not.toContain("/gh/acme/single-skill");
  });

  it("waits for the git host once a search, and keeps no answer it left a result out of", async () => {
    const host = createFixtureHost("hub-waits");
    let now = Date.parse("2026-04-01T00:00:00Z");
    const h = createHarness(testDatabase, {
      host,
      clock: { now: () => new Date(now) },
      hub: { ...HUB_DEFAULTS, cacheMs: 60_000 },
    });
    await indexed(h, "/gh/acme/single-skill");
    await indexed(h, "/gh/acme/multi-skill");
    await indexed(h, "/gh/acme/licensed");
    await indexed(h, "/gh/acme/with-manifest");
    now += 20_000;
    const all = await h.request("/api/v1/search?query=skill&limit=20");
    const packs = new Set(
      restSearchSchema.parse(await all.json()).items.map((item) => item.address),
    );
    expect(packs.size).toBeGreaterThanOrEqual(3);

    // A day on, with a host that does not answer: every pack of the results is to be asked
    // about, one result is asked for, and the search goes down its order through pack after
    // pack. It waits two seconds for all of them, not two for each, and answers without them.
    now += 25 * 60 * 60_000;
    const silent = { ...host, getRepository: () => new Promise<never>(() => {}) };
    const waiting = createHarness(testDatabase, {
      host: silent,
      clock: { now: () => new Date(now) },
      hub: { ...HUB_DEFAULTS, cacheMs: 60_000 },
    });
    const started = performance.now();
    const answer = await waiting.request("/api/v1/search?query=skill&limit=1");
    expect(performance.now() - started).toBeLessThan(3_500);
    expect(answer.status).toBe(200);
    expect(restSearchSchema.parse(await answer.json()).items).toEqual([]);
    // What it left out may be there the next time: no cache keeps the answer, and the search
    // keeps nothing of it either.
    expect(answer.headers.get("cache-control")).toBe("no-store");
    const answered = await h.request("/api/v1/search?query=skill&limit=1");
    expect(restSearchSchema.parse(await answered.json()).items).toHaveLength(1);
    expect(answered.headers.get("cache-control")).toBe(
      "public, max-age=60, s-maxage=60, stale-while-revalidate=60",
    );
  });

  it("is not there when the operator turns it off", async () => {
    const host = createFixtureHost("hub-off");
    const h = harness({ host, hub: { ...HUB_DEFAULTS, enabled: false } });
    expect((await h.request("/api/v1/search?query=release")).status).toBe(404);
    const posted = await h.request("/", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    });
    expect(posted.status).toBe(404);
  });
});
