import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AUTH_ROUTES,
  restDirectoryPacksSchema,
  restErrorSchema,
  restFeaturedSchema,
  restPacksSchema,
  restPackVisibilitySetSchema,
  restSearchSchema,
} from "@skillcdn/core";
import {
  type AuditEventRecord,
  deleteAuditEventsBefore,
  findRepoByAlias,
  listAuditEvents,
  listPackVisibility,
  setPackVisibility,
} from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadWebBundle, type WebBundle } from "./http/web.js";
import { createHarness, type Harness, type HarnessOptions } from "./testing/harness.js";
import { createWebBuild, type WebBuildFixture } from "./testing/web-build.js";

// Who reads a pack of the directory (ADR-0180): a pack is public or private, by its own setting,
// else its owner's, else the installation's default. A private pack is read by an
// administrator, a member a grant covers it for, a token that reaches it and the operator; to
// anyone else it is a name that is nothing, on every surface, with the same answer. The setting
// is the operator's at the admin API and an administrator's under /api/v1/manage, holds from the
// next request on, and leaves an event of the audit record.

const ADMIN = "an-admin-token-of-at-least-thirty-two-characters";
const operator = { authorization: `Bearer ${ADMIN}`, "content-type": "application/json" };
const BROWSER = { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" };
const RIVERS = "/local/atlas/rivers";
const ROADS = "/local/atlas/roads";
const TIMETABLE = "/local/ferry/timetable";
const LEDGER = "/local/quay/ledger";
const NOTHING = "/local/atlas/nothing";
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
let build: WebBuildFixture;
let web: WebBundle;

/** A document pack of the directory, with one chapter that holds a word no other pack holds. */
function writePack(owner: string, name: string, title: string, word: string): void {
  const pack = join(root, owner, name);
  mkdirSync(join(pack, "docs"), { recursive: true });
  writeFileSync(
    join(pack, "SKILLCDN.md"),
    `---\nname: ${title}\ndescription: ${title}, as a pack of documents for the people of the valley.\ndocuments:\n  - docs\nlicense: MIT\n---\n`,
  );
  writeFileSync(join(pack, "docs", "README.md"), `# ${title}\n\n- crossing.md\n`);
  writeFileSync(
    join(pack, "docs", "crossing.md"),
    `# The crossing\n\nThe ${word} waits below the mill until the first rain.\n`,
  );
}

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  build = createWebBuild();
  web = await loadWebBundle(build.root, {
    publicUrl: "https://skillcdn.test",
    tags: { landingSections: [], packs: "public", signIn: "local", gitHost: false },
  });
  root = mkdtempSync(join(tmpdir(), "skillcdn-visibility-"));
  writePack("atlas", "rivers", "Rivers", "kestrel");
  writePack("atlas", "roads", "Roads", "milestone");
  writePack("ferry", "timetable", "Timetable", "lantern");
  writePack("quay", "ledger", "Ledger", "abacus");
});
afterAll(async () => {
  rmSync(root, { recursive: true, force: true });
  build?.remove();
  await testDatabase?.drop();
});
// The tests of this file share a database: each starts with no setting and an empty record.
beforeEach(async () => {
  const { database } = testDatabase;
  for (const setting of await listPackVisibility(database)) {
    await setPackVisibility(database, setting, null, new Date());
  }
  await deleteAuditEventsBefore(database, new Date("2200-01-01T00:00:00Z"));
});

/** An installation that keeps accounts, without a git host, its packs everyone's by default. */
const installation = (options: HarnessOptions = {}): Harness =>
  createHarness(testDatabase, {
    localAccounts: true,
    adminToken: ADMIN,
    packsRoot: root,
    packsAccess: "public",
    gitHosts: "none",
    landing: false,
    web,
    ...options,
  });

/** Sets who reads an owner's packs or one pack, as the operator does. */
async function setVisibility(
  h: Harness,
  scope: string,
  visibility: "public" | "private" | null,
): Promise<Response> {
  const response = await h.request(`/admin/v1/packs${scope}/visibility`, {
    method: "PUT",
    headers: operator,
    body: JSON.stringify({ visibility }),
  });
  expect(response.status).toBe(200);
  return response;
}

let made = 0;
/** An email nobody has yet: the tests of this file share a database. */
const fresh = (name: string): string => `${name}-${++made}@example.test`;
const passwordOf = (email: string): string => `a password of ${email}`;

/** The operator makes an account, which sets its own password; answers with its session. */
async function account(
  h: Harness,
  email: string,
  more: { readonly role?: "admin" | "member"; readonly grants?: readonly string[] } = {},
): Promise<{ readonly id: string; readonly cookie: string }> {
  const response = await h.request("/admin/v1/accounts", {
    method: "POST",
    headers: operator,
    body: JSON.stringify({
      email,
      role: more.role ?? "member",
      ...(more.grants === undefined ? {} : { grants: more.grants.map((address) => ({ address })) }),
    }),
  });
  expect(response.status).toBe(201);
  const body = (await response.json()) as { password: string; item: { id: string } };
  const set = await h.request(AUTH_ROUTES.localPassword, {
    method: "POST",
    headers: { origin: h.origin, "content-type": "application/json" },
    body: JSON.stringify({ email, current: body.password, password: passwordOf(email) }),
  });
  expect(set.status).toBe(200);
  return { id: body.item.id, cookie: await h.signInAccount(email, passwordOf(email)) };
}

/** Makes a pack token through the admin API, and answers with its secret. */
async function tokenFor(h: Harness, address: string): Promise<string> {
  const response = await h.request("/admin/v1/pack-tokens", {
    method: "POST",
    headers: operator,
    body: JSON.stringify({ address, label: "an agent" }),
  });
  expect(response.status).toBe(201);
  return ((await response.json()) as { token: string }).token;
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

/** The packs the listing names to a request. */
async function listed(h: Harness, headers: Record<string, string> = {}): Promise<string[]> {
  const response = await h.request("/api/v1/packs", { headers });
  expect(response.status).toBe(200);
  return restPacksSchema.parse(await response.json()).items.map((item) => item.address);
}

const mountOf = (h: Harness, address: string, headers: Record<string, string> = {}) =>
  h.request(`/api/v1/mounts${address}`, { headers });

const mcp = (h: Harness, address: string, headers: Record<string, string> = {}) =>
  h.request(address, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...headers,
    },
    body: INITIALIZE,
  });

const page = (h: Harness, path: string, cookie?: string) =>
  h.request(path, { headers: { ...BROWSER, ...(cookie === undefined ? {} : { cookie }) } });

/** A response as a caller can tell it from another: its status, the headers that say, its body. */
async function seen(response: Response) {
  return {
    status: response.status,
    challenge: response.headers.get("www-authenticate"),
    body: await response.text(),
  };
}

/** The mount once its index is ready, for whoever the headers say asks. */
async function ready(h: Harness, address: string, headers: Record<string, string>) {
  await expect
    .poll(
      async () => {
        const response = await mountOf(h, address, headers);
        if (response.status !== 200) return response.status;
        const body = (await response.json()) as { index: { status: string } };
        return body.index.status;
      },
      { timeout: 15_000, interval: 200 },
    )
    .toBe("ready");
}

/** The addresses a search finds for a word, and how the answer may be kept. */
async function found(h: Harness, word: string, headers: Record<string, string> = {}) {
  const response = await h.request(`/api/v1/search?query=${word}`, { headers });
  expect(response.status).toBe(200);
  const body = restSearchSchema.parse(await response.json());
  if (body.status !== "ready") throw new Error("the search did not answer");
  return {
    addresses: body.items.map((item) => item.address),
    private: body.items.filter((item) => item.pack?.visibility === "private").length,
    cacheControl: response.headers.get("cache-control"),
    vary: response.headers.get("vary") ?? "",
  };
}

/** The whole audit record, oldest first. */
async function recorded(): Promise<AuditEventRecord[]> {
  return (await listAuditEvents(testDatabase.database, { limit: 1000 })).reverse();
}

describe("a private pack of the directory", () => {
  it("is answered exactly as a name that is nothing, on every surface, to whoever may not read it", async () => {
    const h = installation();
    await setVisibility(h, RIVERS, "private");
    const member = await account(h, fresh("ines"));
    const asNobody: Record<string, string>[] = [{}, { cookie: member.cookie }];
    for (const headers of asNobody) {
      // REST: not found, the same body as for nothing.
      const pack = await seen(await mountOf(h, RIVERS, headers));
      expect(pack.status).toBe(404);
      expect(pack).toEqual(await seen(await mountOf(h, NOTHING, headers)));
      for (const path of ["/api/v1/browse", "/api/v1/raw"]) {
        const query = path.endsWith("raw") ? "?path=docs/crossing.md" : "?path=docs";
        expect(await seen(await h.request(`${path}${RIVERS}${query}`, { headers }))).toEqual(
          await seen(await h.request(`${path}${NOTHING}${query}`, { headers })),
        );
      }
    }
    // MCP: the challenge, the same for both; and a credential that is no good is that alone.
    const asked = await seen(await mcp(h, RIVERS));
    expect(asked.status).toBe(401);
    expect(asked.challenge).toBe('Bearer realm="packs"');
    expect(asked).toEqual(await seen(await mcp(h, NOTHING)));
    const wrong = bearer(`scdn_pack_${"w".repeat(32)}`);
    const refused = await seen(await mountOf(h, RIVERS, wrong));
    expect(refused.status).toBe(401);
    expect(refused).toEqual(await seen(await mountOf(h, NOTHING, wrong)));
    expect(await seen(await mcp(h, RIVERS, wrong))).toEqual(
      await seen(await mcp(h, NOTHING, wrong)),
    );
    // The pages, the pictures of an address and the listing.
    for (const cookie of [undefined, member.cookie]) {
      expect((await page(h, RIVERS, cookie)).status).toBe(404);
    }
    for (const path of ["/social", "/badge", "/icon"]) {
      expect((await h.request(`${path}${RIVERS}`)).status, path).toBe(
        (await h.request(`${path}${NOTHING}`)).status,
      );
    }
    expect(await listed(h)).toEqual([ROADS, TIMETABLE, LEDGER]);
    expect(await listed(h, { cookie: member.cookie })).toEqual([ROADS, TIMETABLE, LEDGER]);
    const owner = await h.request("/api/v1/packs?owner=atlas");
    expect(restPacksSchema.parse(await owner.json()).items.map((item) => item.address)).toEqual([
      ROADS,
    ]);
    // A public pack is everyone's, whatever a request presents.
    for (const headers of [...asNobody, wrong]) {
      expect((await mountOf(h, ROADS, headers)).status).toBe(200);
    }
  });

  it("is read by an administrator, a member a grant covers it for, and a token that reaches it", async () => {
    const h = installation();
    await setVisibility(h, "/local/atlas", "private");
    const admin = await account(h, fresh("ada"), { role: "admin" });
    const granted = await account(h, fresh("joon"), { grants: [RIVERS] });
    const none = await account(h, fresh("mina"));

    const read = await mountOf(h, RIVERS, { cookie: admin.cookie });
    expect(read.status).toBe(200);
    expect(read.headers.get("cache-control")).toContain("no-store");
    expect(await read.json()).toMatchObject({ repository: { visibility: "private" } });
    expect((await mountOf(h, ROADS, { cookie: admin.cookie })).status).toBe(200);
    expect((await mountOf(h, RIVERS, { cookie: granted.cookie })).status).toBe(200);
    expect((await mountOf(h, ROADS, { cookie: granted.cookie })).status).toBe(404);
    expect((await mountOf(h, RIVERS, { cookie: none.cookie })).status).toBe(404);

    // The page of the pack, for one person alone.
    const mine = await page(h, RIVERS, granted.cookie);
    expect(mine.status).toBe(200);
    expect(mine.headers.get("cache-control")).toBe("private, no-store");
    expect((await page(h, ROADS, granted.cookie)).status).toBe(404);

    // A token of the pack reads it over REST and MCP; at another private pack it is no good.
    const token = await tokenFor(h, RIVERS);
    expect((await mountOf(h, RIVERS, bearer(token))).status).toBe(200);
    expect((await mcp(h, RIVERS, bearer(token))).status).toBe(200);
    expect((await mountOf(h, ROADS, bearer(token))).status).toBe(401);
    const ferry = await tokenFor(h, "/local/ferry");
    expect((await mountOf(h, RIVERS, bearer(ferry))).status).toBe(401);

    // The listing, by who asks: each is shown what it reads, and a private pack says so.
    expect(await listed(h)).toEqual([TIMETABLE, LEDGER]);
    expect(await listed(h, { cookie: none.cookie })).toEqual([TIMETABLE, LEDGER]);
    expect(await listed(h, { cookie: granted.cookie })).toEqual([RIVERS, TIMETABLE, LEDGER]);
    expect(await listed(h, { cookie: admin.cookie })).toEqual([RIVERS, ROADS, TIMETABLE, LEDGER]);
    expect(await listed(h, bearer(token))).toEqual([RIVERS, TIMETABLE, LEDGER]);
    const cards = restPacksSchema.parse(
      await (await h.request("/api/v1/packs", { headers: { cookie: granted.cookie } })).json(),
    );
    expect(cards.restricted).toBe(true);
    expect(cards.items.map((item) => item.repository.visibility)).toEqual([
      "private",
      "public",
      "public",
    ]);
    // The browse page and the owner's page are the reader's where they show a private pack.
    const front = await page(h, "/", granted.cookie);
    expect(front.headers.get("cache-control")).toBe("private, no-store");
    const everyones = await page(h, "/");
    expect(everyones.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate");
    expect((await page(h, "/local/atlas")).status).toBe(404);
    const owner = await page(h, "/local/atlas", granted.cookie);
    expect(owner.status).toBe(200);
    expect(owner.headers.get("cache-control")).toBe("private, no-store");
  });

  it("is decided by its own setting, else its owner's, else the installation's default", async () => {
    const h = installation();
    await setVisibility(h, "/local/atlas", "private");
    await setVisibility(h, ROADS, "public");
    expect((await mountOf(h, ROADS)).status).toBe(200);
    expect((await mountOf(h, RIVERS)).status).toBe(404);
    const packs = restDirectoryPacksSchema.parse(
      await (await h.request("/admin/v1/packs", { headers: operator })).json(),
    );
    expect(packs.visibility).toEqual({
      default: "public",
      owners: [{ owner: "atlas", visibility: "private" }],
    });
    expect(Object.fromEntries(packs.items.map((item) => [item.address, item.visibility]))).toEqual({
      [RIVERS]: { own: null, owner: "private", effective: "private", from: "owner" },
      [ROADS]: { own: "public", owner: "private", effective: "public", from: "pack" },
      [TIMETABLE]: { own: null, owner: null, effective: "public", from: "installation" },
      [LEDGER]: { own: null, owner: null, effective: "public", from: "installation" },
    });
    // Taken back, the owner's setting leaves its packs to the default.
    const back = restPackVisibilitySetSchema.parse(
      await (await setVisibility(h, "/local/atlas", null)).json(),
    );
    expect(back).toEqual({ address: "/local/atlas", visibility: null, effective: "public" });
    expect((await mountOf(h, RIVERS)).status).toBe(200);

    // Where the default is private, a setting makes a pack or an owner public.
    const closed = installation({ packsAccess: "token" });
    expect((await mountOf(closed, LEDGER)).status).toBe(404);
    await setVisibility(closed, LEDGER, "public");
    expect((await mountOf(closed, LEDGER)).status).toBe(200);
    await setVisibility(closed, "/local/quay", "public");
    await setVisibility(closed, LEDGER, null);
    expect((await mountOf(closed, LEDGER)).status).toBe(200);
    // The pack set public above stays so over either default: its own setting decides.
    expect(await listed(closed)).toEqual([ROADS, LEDGER]);
    await setVisibility(closed, "/local/quay", null);
    expect((await mountOf(closed, LEDGER)).status).toBe(404);
    expect(await listed(closed)).toEqual([ROADS]);
  });

  it("is private from its first request where its owner is, as a pack published there is", async () => {
    const h = installation();
    await setVisibility(h, "/local/harbour", "private");
    writePack("harbour", "gauge", "Gauge", "barometer");
    expect((await mountOf(h, "/local/harbour/gauge")).status).toBe(404);
    const admin = await account(h, fresh("ada"), { role: "admin" });
    expect((await mountOf(h, "/local/harbour/gauge", { cookie: admin.cookie })).status).toBe(200);
    // What the deployment writes down of it is private too: nothing that lists what everyone
    // is served reads it as public.
    const known = await findRepoByAlias(testDatabase.database, {
      host: "local",
      owner: "harbour",
      repo: "gauge",
    });
    expect(known?.repository.visibility).toBe("private");
  });

  it("holds a change from the next request on: the pack, the listing, the featured list and the search", async () => {
    const h = installation();
    const admin = await account(h, fresh("ada"), { role: "admin" });
    await ready(h, ROADS, {});
    await ready(h, RIVERS, {});
    const featured = await h.request(`/admin/v1/repositories/featured${ROADS}`, {
      method: "PUT",
      headers: operator,
    });
    expect(featured.status).toBeLessThan(300);
    const featuredNow = async () =>
      restFeaturedSchema
        .parse(await (await h.request("/api/v1/featured")).json())
        .items.map((item) => item.address);
    expect(await featuredNow()).toEqual([ROADS]);
    const open = await found(h, "milestone");
    expect(open.addresses).toEqual([ROADS]);
    expect(open.vary).not.toContain("cookie");

    await setVisibility(h, ROADS, "private");
    expect((await mountOf(h, ROADS)).status).toBe(404);
    expect(await listed(h)).not.toContain(ROADS);
    // The featured list is kept a while, and what everyone may not be shown leaves it at once.
    expect(await featuredNow()).toEqual([]);
    const visitor = await found(h, "milestone");
    expect(visitor.addresses).toEqual([]);
    // Everyone's answer is kept for those who present no session and no token, the browser of
    // one who signs in next included.
    expect(visitor.vary).toContain("authorization, cookie");
    const everyonesPage = await h.request("/search/milestone");
    expect(everyonesPage.status).toBe(200);
    expect(everyonesPage.headers.get("vary")).toContain("authorization, cookie");
    const myPage = await h.request("/search/milestone", { headers: { cookie: admin.cookie } });
    expect(myPage.headers.get("cache-control")).toBe("private, no-store");
    // Whoever reads it finds it, marked, in an answer no cache keeps for anyone else.
    const mine = await found(h, "milestone", { cookie: admin.cookie });
    expect(mine.addresses).toEqual([ROADS]);
    expect(mine.private).toBe(1);
    expect(mine.cacheControl).toBe("private, no-store");
    expect((await found(h, "kestrel", { cookie: admin.cookie })).private).toBe(0);

    await setVisibility(h, ROADS, null);
    expect((await mountOf(h, ROADS)).status).toBe(200);
    expect(await featuredNow()).toEqual([ROADS]);
    expect((await found(h, "milestone")).addresses).toEqual([ROADS]);
  });
});

describe("the setting of who reads a pack", () => {
  it("is taken from the operator and from an administrator alike, and from nobody else", async () => {
    const h = installation();
    const admin = await account(h, fresh("ada"), { role: "admin" });
    const member = await account(h, fresh("ines"), { grants: ["/local"] });
    const path = `/api/v1/manage/packs${RIVERS}/visibility`;
    const body = JSON.stringify({ visibility: "private" });
    const json = { "content-type": "application/json" };

    const done = await h.request(path, {
      method: "PUT",
      headers: { ...json, cookie: admin.cookie, origin: h.origin },
      body,
    });
    expect(done.status).toBe(200);
    expect(restPackVisibilitySetSchema.parse(await done.json())).toEqual({
      address: RIVERS,
      visibility: "private",
      effective: "private",
    });
    const owner = await h.request("/api/v1/manage/packs/local/ferry/visibility", {
      method: "PUT",
      headers: { ...json, cookie: admin.cookie, origin: h.origin },
      body,
    });
    expect(owner.status).toBe(200);

    // A member, a visitor, a page of another origin and the operator's token are refused.
    const member403 = await h.request(path, {
      method: "PUT",
      headers: { ...json, cookie: member.cookie, origin: h.origin },
      body,
    });
    expect(member403.status).toBe(403);
    expect(restErrorSchema.parse(await member403.json()).error.code).toBe("manage.forbidden");
    expect((await h.request(path, { method: "PUT", headers: json, body })).status).toBe(401);
    const elsewhere = await h.request(path, {
      method: "PUT",
      headers: { ...json, cookie: admin.cookie, origin: "https://elsewhere.example" },
      body,
    });
    expect(elsewhere.status).toBe(403);
    expect(restErrorSchema.parse(await elsewhere.json()).error.code).toBe("auth.forbidden_origin");
    expect((await h.request(path, { method: "PUT", headers: operator, body })).status).toBe(401);
    // Nor is the admin API anyone's but the operator's.
    const noToken = await h.request(`/admin/v1/packs${RIVERS}/visibility`, {
      method: "PUT",
      headers: { ...json, cookie: admin.cookie },
      body,
    });
    expect(noToken.status).toBe(401);

    // A body that says nothing it takes is refused, and changes nothing.
    for (const wrong of ["{}", '{"visibility":"hidden"}', "not json"]) {
      const refused = await h.request(`/admin/v1/packs${ROADS}/visibility`, {
        method: "PUT",
        headers: operator,
        body: wrong,
      });
      expect([wrong, refused.status]).toEqual([wrong, 400]);
    }
    expect((await mountOf(h, ROADS)).status).toBe(200);

    // Each change is an event of the audit record: its scope and its value, never more.
    await setVisibility(h, "/local/atlas", null);
    // A request refused for its body is one too, which says how it ended and nothing it held.
    const events = (await recorded()).filter((event) => event.action === "pack.visibility_set");
    expect(
      events.map((event) => [event.actorKind, event.target, event.outcome, event.details]),
    ).toEqual([
      ["account", RIVERS, "done", { visibility: "private" }],
      ["account", "/local/ferry", "done", { visibility: "private" }],
      ...["{}", "hidden", "not json"].map(() => ["operator", ROADS, "refused", { status: 400 }]),
      ["operator", "/local/atlas", "done", { visibility: null }],
    ]);
  });
});
