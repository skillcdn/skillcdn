import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AUTH_ROUTES, restErrorSchema, restMountSchema, restPacksSchema } from "@skillcdn/core";
import { type AuditEventRecord, deleteAuditEventsBefore, listAuditEvents } from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadWebBundle, type WebBundle } from "./http/web.js";
import { createHarness, type Harness, type HarnessOptions } from "./testing/harness.js";
import { createWebBuild, type WebBuildFixture } from "./testing/web-build.js";

// What an account of the installation reads (ADR-0172): where the packs of the directory are
// read with a token only, an administrator reads every pack with a session and a member the
// packs its grants cover, on the pages, on the REST API and in the listing, and nothing else.
// A grant covers every pack, an owner's packs or one pack; it is given and taken through the
// operations of the accounts. An agent still reads with a pack token, and MCP knows no session.

const ADMIN = "an-admin-token-of-at-least-thirty-two-characters";
const operator = { authorization: `Bearer ${ADMIN}`, "content-type": "application/json" };
const ACCOUNTS = "/admin/v1/accounts";
const BROWSER = { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" };
const RIVERS = "/local/atlas/rivers";
const ROADS = "/local/atlas/roads";
const TIMETABLE = "/local/ferry/timetable";
const EVERY = [RIVERS, ROADS, TIMETABLE];

let testDatabase: TestDatabase;
let root: string;
let build: WebBuildFixture;
let web: WebBundle;

/** A document pack of the directory, with one chapter. */
function writePack(owner: string, name: string, title: string): void {
  const pack = join(root, owner, name);
  mkdirSync(join(pack, "docs"), { recursive: true });
  writeFileSync(
    join(pack, "SKILLCDN.md"),
    `---\nname: ${title}\ndescription: ${title}, as a pack of documents for the people of the valley.\ndocuments:\n  - docs\nlicense: MIT\n---\n`,
  );
  writeFileSync(join(pack, "docs", "README.md"), `# ${title}\n\n- crossing.md\n`);
  writeFileSync(
    join(pack, "docs", "crossing.md"),
    "# The crossing\n\nThe ford below the mill is passable until the first rain.\n",
  );
}

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  build = createWebBuild();
  web = await loadWebBundle(build.root, {
    publicUrl: "https://skillcdn.test",
    tags: { landingSections: [], packs: "token", signIn: "local", gitHost: false },
  });
  root = mkdtempSync(join(tmpdir(), "skillcdn-granted-"));
  writePack("atlas", "rivers", "Rivers");
  writePack("atlas", "roads", "Roads");
  writePack("ferry", "timetable", "Timetable");
});
afterAll(async () => {
  rmSync(root, { recursive: true, force: true });
  build?.remove();
  await testDatabase?.drop();
});
// The tests of this file share a database: each starts with an empty audit record.
beforeEach(async () => {
  await deleteAuditEventsBefore(testDatabase.database, new Date("2200-01-01T00:00:00Z"));
});

/** An installation that keeps accounts and reads its packs with a token only. */
const guarded = (options: HarnessOptions = {}): Harness =>
  createHarness(testDatabase, {
    localAccounts: true,
    adminToken: ADMIN,
    packsRoot: root,
    packsAccess: "token",
    gitHosts: "none",
    landing: false,
    web,
    ...options,
  });

/** The whole audit record, oldest first. */
async function recorded(): Promise<AuditEventRecord[]> {
  return (await listAuditEvents(testDatabase.database, { limit: 1000 })).reverse();
}

interface Grant {
  readonly id: string;
  readonly address: string;
  readonly may: string;
}
interface Shown {
  readonly id: string;
  readonly email: string;
  readonly role: string;
  readonly grants: readonly Grant[];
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
): Promise<{ readonly id: string; readonly email: string; readonly cookie: string }> {
  const response = await h.request(ACCOUNTS, {
    method: "POST",
    headers: operator,
    body: JSON.stringify({
      email,
      role: more.role ?? "member",
      ...(more.grants === undefined ? {} : { grants: more.grants.map((address) => ({ address })) }),
    }),
  });
  expect(response.status).toBe(201);
  const body = (await response.json()) as { password: string; item: Shown };
  const set = await h.request(AUTH_ROUTES.localPassword, {
    method: "POST",
    headers: { origin: h.origin, "content-type": "application/json" },
    body: JSON.stringify({ email, current: body.password, password: passwordOf(email) }),
  });
  expect(set.status).toBe(200);
  return { id: body.item.id, email, cookie: await h.signInAccount(email, passwordOf(email)) };
}

/** The operator gives an account a grant. */
async function grant(h: Harness, id: string, address: string): Promise<Response> {
  return h.request(`${ACCOUNTS}/${id}/grants`, {
    method: "POST",
    headers: operator,
    body: JSON.stringify({ address }),
  });
}

async function shownOf(response: Response): Promise<Shown> {
  return ((await response.json()) as { item: Shown }).item;
}

/** The packs the listing names to a request. */
async function listed(h: Harness, headers: Record<string, string>, query = ""): Promise<string[]> {
  const response = await h.request(`/api/v1/packs${query}`, { headers });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("www-authenticate")).toBeNull();
  return restPacksSchema.parse(await response.json()).items.map((item) => item.address);
}

const mountOf = (h: Harness, address: string, headers: Record<string, string>) =>
  h.request(`/api/v1/mounts${address}`, { headers });

/** What a page was rendered with, as the build of the tests repeats it. */
interface Rendered {
  readonly pathname: string;
  readonly data: {
    readonly mount?: {
      readonly ready?: { readonly address: string };
      readonly error?: { readonly status: number; readonly code: string };
    };
    readonly packs?: { readonly ready: { readonly items: readonly { address: string }[] } };
  };
}

async function inputOf(page: Response): Promise<Rendered> {
  const html = await page.text();
  const match = /<pre id="input">(.*?)<\/pre>/s.exec(html);
  if (match?.[1] === undefined) {
    throw new Error(`not a rendered page: ${html.slice(0, 200)}`);
  }
  return JSON.parse(match[1]) as Rendered;
}

const page = (h: Harness, path: string, cookie?: string) =>
  h.request(path, { headers: { ...BROWSER, ...(cookie === undefined ? {} : { cookie }) } });

const packsOn = async (response: Response): Promise<string[] | undefined> =>
  (await inputOf(response)).data.packs?.ready.items.map((item) => item.address);

describe("what an account reads where the packs are read with a token only", () => {
  it("shows a member without a grant nothing, as it shows nobody anything", async () => {
    const h = guarded();
    const member = await account(h, fresh("ines"));
    const session = { cookie: member.cookie };

    expect(await listed(h, session)).toEqual([]);
    expect(await listed(h, {})).toEqual([]);
    // A pack that is there and a name that is nothing are one answer, with a session too.
    const unread = await mountOf(h, RIVERS, session);
    const unknown = await mountOf(h, "/local/atlas/nothing", session);
    expect(unread.status).toBe(404);
    expect(restErrorSchema.parse(await unread.json())).toEqual(
      restErrorSchema.parse(await unknown.json()),
    );
    expect((await page(h, RIVERS, member.cookie)).status).toBe(404);
    expect((await page(h, "/local/atlas", member.cookie)).status).toBe(404);
    const front = await page(h, "/", member.cookie);
    expect(front.status).toBe(200);
    expect(await packsOn(front)).toEqual([]);
    // Nothing of the directory was written down for a request that reads none of it.
    expect(h.logs.some((line) => line.msg === "a listed pack failed")).toBe(false);
  });

  it("serves a member the pack a grant names: the listing, the REST API and the pages", async () => {
    const h = guarded();
    const member = await account(h, fresh("ines"));
    const session = { cookie: member.cookie };
    const given = await grant(h, member.id, RIVERS);
    expect(given.status).toBe(201);
    expect((await shownOf(given)).grants).toEqual([
      { id: expect.any(String), address: RIVERS, may: "read", createdAt: expect.any(String) },
    ]);

    expect(await listed(h, session)).toEqual([RIVERS]);
    const read = await mountOf(h, RIVERS, session);
    expect(read.status).toBe(200);
    expect(read.headers.get("cache-control")).toBe("no-store");
    expect(restMountSchema.parse(await read.json()).address).toBe(RIVERS);
    expect((await mountOf(h, ROADS, session)).status).toBe(404);
    expect((await mountOf(h, TIMETABLE, session)).status).toBe(404);
    // The other routes of the pack are read the same way.
    expect(
      (await h.request(`/api/v1/browse${RIVERS}?path=docs`, { headers: session })).status,
    ).toBe(200);
    expect((await h.request(`/api/v1/browse${ROADS}?path=docs`, { headers: session })).status).toBe(
      404,
    );

    const mine = await page(h, RIVERS, member.cookie);
    expect(mine.status).toBe(200);
    // What one account may read is on the page: it is that request's alone.
    expect(mine.headers.get("cache-control")).toBe("private, no-store");
    expect((await inputOf(mine)).data.mount?.ready?.address).toBe(RIVERS);
    const other = await page(h, ROADS, member.cookie);
    expect(other.status).toBe(404);
    expect((await inputOf(other)).data.mount?.error?.code).toBe("mount.repo_not_found");

    const owner = await page(h, "/local/atlas", member.cookie);
    expect(owner.status).toBe(200);
    expect(owner.headers.get("cache-control")).toBe("private, no-store");
    expect(await packsOn(owner)).toEqual([RIVERS]);
    expect((await page(h, "/local/ferry", member.cookie)).status).toBe(404);
    const front = await page(h, "/", member.cookie);
    expect(await packsOn(front)).toEqual([RIVERS]);
    expect(front.headers.get("cache-control")).toBe("private, no-store");

    // Without the session the same requests read nothing.
    expect((await mountOf(h, RIVERS, {})).status).toBe(404);
    expect((await page(h, RIVERS)).status).toBe(404);
    expect(await packsOn(await page(h, "/"))).toEqual([]);
  });

  it("covers an owner's packs with one grant, and every pack with another", async () => {
    const h = guarded();
    const ofOwner = await account(h, fresh("joon"), { grants: ["/local/atlas"] });
    expect(await listed(h, { cookie: ofOwner.cookie })).toEqual([RIVERS, ROADS]);
    expect((await mountOf(h, ROADS, { cookie: ofOwner.cookie })).status).toBe(200);
    expect((await mountOf(h, TIMETABLE, { cookie: ofOwner.cookie })).status).toBe(404);
    expect(await listed(h, { cookie: ofOwner.cookie }, "?owner=ferry")).toEqual([]);
    // A pack that is not there is nothing to an account a grant would cover it for.
    expect((await mountOf(h, "/local/atlas/nothing", { cookie: ofOwner.cookie })).status).toBe(404);

    const ofAll = await account(h, fresh("mira"), { grants: ["/local"] });
    expect(await listed(h, { cookie: ofAll.cookie })).toEqual(EVERY);
    expect((await mountOf(h, TIMETABLE, { cookie: ofAll.cookie })).status).toBe(200);
    expect(await listed(h, { cookie: ofAll.cookie }, "?limit=2")).toEqual(EVERY.slice(0, 2));
  });

  it("serves an administrator every pack, with no grant", async () => {
    const h = guarded();
    const admin = await account(h, fresh("hana"), { role: "admin" });
    expect(await listed(h, { cookie: admin.cookie })).toEqual(EVERY);
    for (const address of EVERY) {
      expect((await mountOf(h, address, { cookie: admin.cookie })).status, address).toBe(200);
      expect((await page(h, address, admin.cookie)).status, address).toBe(200);
    }
    // Made a member, the account reads what its grants say, which is nothing. Another
    // administrator is there first: the last one stays one.
    await account(h, fresh("keeper"), { role: "admin" });
    const demoted = await h.request(`${ACCOUNTS}/${admin.id}`, {
      method: "PATCH",
      headers: operator,
      body: JSON.stringify({ role: "member" }),
    });
    expect(demoted.status).toBe(200);
    expect(await listed(h, { cookie: admin.cookie })).toEqual([]);
    expect((await mountOf(h, RIVERS, { cookie: admin.cookie })).status).toBe(404);
  });

  it("ends the reading with the grant, and with the account", async () => {
    const h = guarded();
    const member = await account(h, fresh("ines"), { grants: [RIVERS, TIMETABLE] });
    const session = { cookie: member.cookie };
    expect(await listed(h, session)).toEqual([RIVERS, TIMETABLE]);

    const before = await shownOf(
      await h.request(`${ACCOUNTS}/${member.id}`, {
        method: "PATCH",
        headers: operator,
        body: JSON.stringify({ name: "Ines" }),
      }),
    );
    const rivers = before.grants.find((one) => one.address === RIVERS);
    const removed = await h.request(`${ACCOUNTS}/${member.id}/grants/${rivers?.id}`, {
      method: "DELETE",
      headers: operator,
    });
    expect(removed.status).toBe(200);
    expect((await shownOf(removed)).grants.map((one) => one.address)).toEqual([TIMETABLE]);
    // The next request reads without it: nothing is remembered of a grant.
    expect(await listed(h, session)).toEqual([TIMETABLE]);
    expect((await mountOf(h, RIVERS, session)).status).toBe(404);
    expect((await page(h, RIVERS, member.cookie)).status).toBe(404);

    const disabled = await h.request(`${ACCOUNTS}/${member.id}/disable`, {
      method: "POST",
      headers: operator,
    });
    expect(disabled.status).toBe(200);
    expect(await listed(h, session)).toEqual([]);
    expect((await mountOf(h, TIMETABLE, session)).status).toBe(404);
  });

  it("knows no session over MCP, and lets a token presented win over one", async () => {
    const h = guarded();
    const admin = await account(h, fresh("hana"), { role: "admin" });
    const initialize = {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "a-client", version: "0" },
      },
    };
    const mcp = await h.request(RIVERS, {
      method: "POST",
      headers: {
        cookie: admin.cookie,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify(initialize),
    });
    expect(mcp.status).toBe(401);
    expect(mcp.headers.get("www-authenticate")).toBe('Bearer realm="packs"');

    // A credential that is no good is no good, whoever's session came with it.
    const wrong = await mountOf(h, RIVERS, {
      cookie: admin.cookie,
      authorization: "Bearer scdn_pack_nobody-made-this-one",
    });
    expect(wrong.status).toBe(401);
    expect(await listed(h, { cookie: admin.cookie, authorization: "Bearer nothing" })).toEqual([]);

    // An agent reads with a token made for the pack, as before.
    const token = await h.request("/admin/v1/pack-tokens", {
      method: "POST",
      headers: operator,
      body: JSON.stringify({ address: ROADS, label: "a reader" }),
    });
    const secret = ((await token.json()) as { token: string }).token;
    expect((await mountOf(h, ROADS, { authorization: `Bearer ${secret}` })).status).toBe(200);
  });

  it("says nothing with a grant where everyone reads the packs", async () => {
    const h = guarded({ packsAccess: "public" });
    const member = await account(h, fresh("ines"));
    expect(await listed(h, { cookie: member.cookie })).toEqual(EVERY);
    expect(await listed(h, {})).toEqual(EVERY);
    expect((await mountOf(h, TIMETABLE, {})).status).toBe(200);
  });
});

describe("giving and taking a grant", () => {
  it("takes the address of every pack, of an owner's or of one, and nothing else", async () => {
    const h = guarded();
    const member = await account(h, fresh("ines"));
    for (const address of [
      "/gh/acme/skills",
      "/local/atlas/rivers/docs",
      "/local/atlas/rivers@main",
      "/local/.hidden",
      "local/atlas",
      "/local/",
      "",
    ]) {
      const refused = await grant(h, member.id, address);
      expect(refused.status, address).toBe(400);
      expect(restErrorSchema.parse(await refused.json()).error.code, address).toBe("grant.invalid");
    }
    const other = await h.request(`${ACCOUNTS}/${member.id}/grants`, {
      method: "POST",
      headers: operator,
      body: JSON.stringify({ address: RIVERS, may: "publish" }),
    });
    expect(other.status).toBe(400);

    for (const address of ["/local", "/local/atlas", RIVERS]) {
      expect((await grant(h, member.id, address)).status, address).toBe(201);
    }
    // What the account has already changes nothing, and says so.
    const again = await grant(h, member.id, "/local/atlas");
    expect(again.status).toBe(200);
    expect((await shownOf(again)).grants.map((one) => one.address)).toEqual([
      "/local",
      "/local/atlas",
      RIVERS,
    ]);

    const unknown = "00000000-0000-7000-8000-000000000000";
    expect((await grant(h, unknown, RIVERS)).status).toBe(404);
    const missing = await h.request(`${ACCOUNTS}/${member.id}/grants/${unknown}`, {
      method: "DELETE",
      headers: operator,
    });
    expect(missing.status).toBe(404);
    expect(restErrorSchema.parse(await missing.json()).error.code).toBe("grant.not_found");
    // A grant of another account is none of this one's.
    const neighbour = await account(h, fresh("joon"), { grants: [ROADS] });
    const listedAccounts = (await (await h.request(ACCOUNTS, { headers: operator })).json()) as {
      items: Shown[];
    };
    const theirs = listedAccounts.items.find((item) => item.id === neighbour.id)?.grants[0];
    expect(theirs?.address).toBe(ROADS);
    const crossed = await h.request(`${ACCOUNTS}/${member.id}/grants/${theirs?.id}`, {
      method: "DELETE",
      headers: operator,
    });
    expect(crossed.status).toBe(404);
    expect(await listed(h, { cookie: neighbour.cookie })).toEqual([ROADS]);
  });

  it("refuses an account made with a grant that is none, and makes nothing", async () => {
    const h = guarded();
    const email = fresh("ines");
    const refused = await h.request(ACCOUNTS, {
      method: "POST",
      headers: operator,
      body: JSON.stringify({ email, role: "member", grants: [{ address: "/gh/acme/skills" }] }),
    });
    expect(refused.status).toBe(400);
    expect(restErrorSchema.parse(await refused.json()).error.code).toBe("account.invalid");
    const accounts = (await (await h.request(ACCOUNTS, { headers: operator })).json()) as {
      items: Shown[];
    };
    expect(accounts.items.some((item) => item.email === email)).toBe(false);
  });

  it("holds an account to a count of grants", async () => {
    const h = guarded();
    const member = await account(h, fresh("ines"));
    for (let index = 0; index < 100; index += 1) {
      const added = await h.accounts?.addGrant(member.id, {
        owner: "atlas",
        pack: `pack-${index}`,
        may: "read",
        by: undefined,
      });
      expect(added?.status).toBe("made");
    }
    const over = await grant(h, member.id, TIMETABLE);
    expect(over.status).toBe(409);
    expect(restErrorSchema.parse(await over.json()).error.code).toBe("grant.limit");
  });

  it("leaves an event for a grant given and one for a grant taken, by whoever did it", async () => {
    const h = guarded();
    const member = await account(h, fresh("ines"));
    await deleteAuditEventsBefore(testDatabase.database, new Date("2200-01-01T00:00:00Z"));
    const given = await shownOf(await grant(h, member.id, "/local/atlas"));
    await grant(h, member.id, "/local/atlas");
    await h.request(`${ACCOUNTS}/${member.id}/grants/${given.grants[0]?.id}`, {
      method: "DELETE",
      headers: operator,
    });
    await grant(h, member.id, "/gh/acme/skills");

    const events = await recorded();
    expect(
      events.map((event) => [event.action, event.outcome, event.actorKind, event.target]),
    ).toEqual([
      ["grant.made", "done", "operator", member.email],
      ["grant.made", "done", "operator", member.email],
      ["grant.removed", "done", "operator", member.email],
      ["grant.made", "refused", "operator", member.id],
    ]);
    expect(events[0]?.details).toEqual({
      id: member.id,
      address: "/local/atlas",
      may: "read",
      grant: given.grants[0]?.id,
      changed: true,
    });
    expect(events[1]?.details).toMatchObject({ changed: false });
    expect(events[2]?.details).toEqual({
      id: member.id,
      address: "/local/atlas",
      may: "read",
      grant: given.grants[0]?.id,
    });
    expect(events[3]?.details).toEqual({ status: 400 });
  });
});
