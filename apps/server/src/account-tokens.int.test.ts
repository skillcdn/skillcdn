import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AUTH_ROUTES,
  PACK_TOKEN_DEFAULT_DAYS,
  PACK_TOKEN_MAX_DAYS,
  PACK_TOKEN_MAX_LABEL_LENGTH,
  REST_ROUTES,
  restAccountTokensSchema,
  restConnectClaimedSchema,
  restConnectStartedSchema,
  restConnectViewSchema,
  restErrorSchema,
  restNewAccountTokenSchema,
  restPackSchema,
  restPublicationsSchema,
  restPublishedSchema,
} from "@skillcdn/core";
import { type AuditEventRecord, deleteAuditEventsBefore, listAuditEvents } from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { packTar } from "@skillcdn/indexer";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  MAX_PACK_TOKENS_PER_ACCOUNT,
  PACK_TOKEN_PREFIX,
  PUBLISH_TOKEN_PREFIX,
} from "./auth/pack-tokens.js";
import { loadWebBundle } from "./http/web.js";
import { createHarness, type Harness, type HarnessOptions } from "./testing/harness.js";
import { createWebBuild } from "./testing/web-build.js";

// What an account of the installation hands its agents (ADR-0178, ADR-0179): a pack token it
// makes itself, within one of its grants and doing no more than that grant allows, which holds
// only while its maker still may do what it asks; and a token a command is given when the
// account approves the code it asked with. A grant says read or publish; an administrator
// makes any token while it is one. Every test has a directory of its own; all share a database.

const ADMIN = "an-admin-token-of-at-least-thirty-two-characters";
const operatorHeaders = { authorization: `Bearer ${ADMIN}`, "content-type": "application/json" };
const ACCOUNTS = "/admin/v1/accounts";
const MINE = `${REST_ROUTES.me}/pack-tokens`;
const MANAGE = "/api/v1/manage";
const CONNECT = REST_ROUTES.connect;
const RIVERS = "/local/atlas/rivers";
const ROADS = "/local/atlas/roads";
const TIMETABLE = "/local/ferry/timetable";
const DAY_MS = 86_400_000;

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
// The tests of this file share a database: each starts with an empty audit record.
beforeEach(async () => {
  await deleteAuditEventsBefore(testDatabase.database, new Date("2200-01-01T00:00:00Z"));
});

/** A pack of documents, with one chapter: as files, to be written or published. */
function packFiles(title: string): Record<string, string> {
  return {
    "SKILLCDN.md": `---\nname: ${title}\ndescription: ${title}, as a pack of documents for the people of the valley.\ndocuments:\n  - docs\nlicense: MIT\n---\n`,
    "docs/README.md": `# ${title}\n\n- crossing.md\n`,
    "docs/crossing.md":
      "# The crossing\n\nThe ford below the mill is passable until the first rain.\n",
  };
}

/** A directory of its own, with three packs of two owners in it. */
function directory(): string {
  const root = mkdtempSync(join(tmpdir(), "skillcdn-agents-"));
  roots.push(root);
  for (const [owner, name, title] of [
    ["atlas", "rivers", "Rivers"],
    ["atlas", "roads", "Roads"],
    ["ferry", "timetable", "Timetable"],
  ] as const) {
    for (const [path, body] of Object.entries(packFiles(title))) {
      const file = join(root, owner, name, path);
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, body);
    }
  }
  return root;
}

/** An installation that keeps accounts, reads its packs with a token only and takes published packs. */
const installation = (options: HarnessOptions = {}): Harness =>
  createHarness(testDatabase, {
    localAccounts: true,
    adminToken: ADMIN,
    packsRoot: directory(),
    packsAccess: "token",
    packsPublish: {},
    gitHosts: "none",
    landing: false,
    ...options,
  });

let made = 0;
/** An email nobody has yet: the tests of this file share a database. */
const fresh = (name: string): string => `${name}-${++made}@example.test`;
const passwordOf = (email: string): string => `a password of ${email}`;

interface Grant {
  readonly id: string;
  readonly address: string;
  readonly may: string;
}
interface Account {
  readonly id: string;
  readonly email: string;
  readonly cookie: string;
}

/** The operator makes an account, which sets its own password; answers with its session. */
async function account(
  h: Harness,
  email: string,
  more: {
    readonly role?: "admin" | "member";
    readonly grants?: readonly { address: string; may?: "read" | "publish" }[];
  } = {},
): Promise<Account> {
  const response = await h.request(ACCOUNTS, {
    method: "POST",
    headers: operatorHeaders,
    body: JSON.stringify({ email, role: more.role ?? "member", grants: more.grants ?? [] }),
  });
  expect(response.status).toBe(201);
  const body = (await response.json()) as { password: string; item: { id: string } };
  const set = await h.request(AUTH_ROUTES.localPassword, {
    method: "POST",
    headers: { origin: h.origin, "content-type": "application/json" },
    body: JSON.stringify({ email, current: body.password, password: passwordOf(email) }),
  });
  expect(set.status).toBe(200);
  return { id: body.item.id, email, cookie: await h.signInAccount(email, passwordOf(email)) };
}

/** The operator gives an account a grant, or changes what the grant of those packs allows. */
async function grant(
  h: Harness,
  id: string,
  address: string,
  may?: "read" | "publish",
): Promise<{ readonly status: number; readonly grants: readonly Grant[] }> {
  const response = await h.request(`${ACCOUNTS}/${id}/grants`, {
    method: "POST",
    headers: operatorHeaders,
    body: JSON.stringify(may === undefined ? { address } : { address, may }),
  });
  const body = (await response.json()) as { item?: { grants: Grant[] } };
  return { status: response.status, grants: body.item?.grants ?? [] };
}

async function grantsOf(h: Harness, id: string): Promise<readonly Grant[]> {
  const response = await h.request(`${ACCOUNTS}/${id}`, { headers: operatorHeaders });
  if (response.status === 200) {
    return ((await response.json()) as { item: { grants: Grant[] } }).item.grants;
  }
  const listed = await h.request(ACCOUNTS, { headers: operatorHeaders });
  const all = (await listed.json()) as { items: { id: string; grants: Grant[] }[] };
  return all.items.find((item) => item.id === id)?.grants ?? [];
}

async function ungrant(h: Harness, id: string, address: string): Promise<void> {
  const held = (await grantsOf(h, id)).find((one) => one.address === address);
  expect(held, address).toBeDefined();
  const response = await h.request(`${ACCOUNTS}/${id}/grants/${held?.id}`, {
    method: "DELETE",
    headers: operatorHeaders,
  });
  expect(response.status).toBe(200);
}

const operatorPost = (h: Harness, path: string) =>
  h.request(`${ACCOUNTS}/${path}`, { method: "POST", headers: operatorHeaders });

/** What the account page sends: with the session, from the installation's own origin unless said. */
function mine(
  h: Harness,
  cookie: string | undefined,
  init: { method?: string; path?: string; body?: unknown; origin?: string | null } = {},
): Promise<Response> {
  const origin = init.origin === undefined ? h.origin : init.origin;
  return h.request(`${MINE}${init.path ?? ""}`, {
    method: init.method ?? "GET",
    headers: {
      ...(cookie === undefined ? {} : { cookie }),
      ...(origin === null ? {} : { origin }),
      ...(init.body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}

/** An account makes a token for its agents, and is answered with it. */
async function makeMine(
  h: Harness,
  who: Account,
  body: {
    address: string;
    label?: string;
    may?: "read" | "publish";
    expiresInDays?: number | null;
  },
) {
  const response = await mine(h, who.cookie, {
    method: "POST",
    body: { label: "the valley's agent", ...body },
  });
  expect(response.status, await response.clone().text()).toBe(201);
  return restNewAccountTokenSchema.parse(await response.json());
}

const codeOf = async (response: Response): Promise<string> =>
  restErrorSchema.parse(await response.json()).error.code;

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

/** What reading a pack over REST answers a token: 200 where it reads, 401 where it does not. */
const reads = async (h: Harness, address: string, token: string): Promise<number> =>
  (await h.request(`/api/v1/mounts${address}`, { headers: bearer(token) })).status;

async function tarOf(files: Record<string, string>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  const entries = Object.entries(files).map(([path, body]) => {
    const bytes = new TextEncoder().encode(body);
    return {
      path,
      size: bytes.byteLength,
      mtimeMs: Date.parse("2026-05-01T00:00:00Z"),
      read: async function* () {
        yield bytes;
      },
    };
  });
  for await (const chunk of packTar(entries)) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** What publishing a pack answers a token: 200 where it publishes, 401 where it does not. */
async function publishes(h: Harness, address: string, token: string, title = "Maps") {
  return h.request(`/api/v1/packs${address}`, {
    method: "PUT",
    headers: bearer(token),
    body: await tarOf(packFiles(title)),
  });
}

/** The whole audit record, oldest first. */
async function recorded(): Promise<AuditEventRecord[]> {
  return (await listAuditEvents(testDatabase.database, { limit: 1000 })).reverse();
}

describe("the tokens an account makes for its agents", () => {
  it("makes one within a grant, and none beyond it or above what it allows", async () => {
    const h = installation();
    const member = await account(h, fresh("ines"), { grants: [{ address: "/local/atlas" }] });

    const empty = await mine(h, member.cookie);
    expect(empty.status).toBe(200);
    expect(empty.headers.get("cache-control")).toBe("no-store");
    expect(restAccountTokensSchema.parse(await empty.json())).toEqual({
      items: [],
      limit: MAX_PACK_TOKENS_PER_ACCOUNT,
      grants: [{ address: "/local/atlas", may: "read" }],
      publishing: true,
    });

    const before = Date.now();
    const one = await makeMine(h, member, { address: RIVERS, label: "  the   rivers' agent " });
    expect(one.token.startsWith(PACK_TOKEN_PREFIX)).toBe(true);
    expect(one.item).toMatchObject({
      address: RIVERS,
      may: "read",
      label: "the rivers' agent",
      lastUsedAt: null,
    });
    // The lifetime a token has where its maker names none: an end, never none.
    const ends = Date.parse(one.item.expiresAt ?? "");
    expect(ends - before).toBeGreaterThanOrEqual(90 * DAY_MS - 60_000);
    expect(ends - before).toBeLessThanOrEqual(90 * DAY_MS + 60_000);

    expect(await reads(h, RIVERS, one.token)).toBe(200);
    expect(await reads(h, ROADS, one.token)).toBe(401);
    expect(await reads(h, TIMETABLE, one.token)).toBe(401);

    for (const body of [
      { address: "/local/ferry" },
      { address: TIMETABLE },
      { address: "/local" },
      { address: "/local/atlas", may: "publish" as const },
      { address: RIVERS, may: "publish" as const },
    ]) {
      const refused = await mine(h, member.cookie, {
        method: "POST",
        body: { label: "too far", ...body },
      });
      expect(refused.status, JSON.stringify(body)).toBe(403);
      expect(await codeOf(refused)).toBe("token.beyond_grants");
    }

    const listed = restAccountTokensSchema.parse(await (await mine(h, member.cookie)).json());
    expect(listed.items.map((item) => item.id)).toEqual([one.item.id]);
    expect(listed.items[0]?.lastUsedAt).not.toBeNull();
    // Nobody else's list holds it.
    const other = await account(h, fresh("olga"), { grants: [{ address: "/local" }] });
    expect(restAccountTokensSchema.parse(await (await mine(h, other.cookie)).json()).items).toEqual(
      [],
    );
  });

  it("publishes exactly where a grant lets its maker publish, and the record says whose it is", async () => {
    const h = installation();
    const name = "Ines of the valley";
    const member = await account(h, fresh("ines"), {
      grants: [{ address: "/local/atlas", may: "publish" }, { address: "/local/ferry" }],
    });
    const renamed = await h.request(`${ACCOUNTS}/${member.id}`, {
      method: "PATCH",
      headers: operatorHeaders,
      body: JSON.stringify({ name }),
    });
    expect(renamed.status).toBe(200);
    expect(
      restAccountTokensSchema.parse(await (await mine(h, member.cookie)).json()).grants,
    ).toEqual([
      { address: "/local/atlas", may: "publish" },
      { address: "/local/ferry", may: "read" },
    ]);

    const publisher = await makeMine(h, member, {
      address: "/local/atlas",
      label: "the atlas publisher",
      may: "publish",
    });
    expect(publisher.token.startsWith(PUBLISH_TOKEN_PREFIX)).toBe(true);
    const refused = await mine(h, member.cookie, {
      method: "POST",
      body: { address: "/local/ferry", label: "the ferry publisher", may: "publish" },
    });
    expect(await codeOf(refused)).toBe("token.beyond_grants");

    const done = await publishes(h, "/local/atlas/maps", publisher.token);
    expect(done.status).toBe(200);
    const answer = restPublishedSchema.parse(await done.json());
    expect((await publishes(h, "/local/ferry/maps", publisher.token)).status).toBe(401);

    const shown = { kind: "token", id: publisher.item.id, label: "the atlas publisher" };
    const account_ = { email: member.email, name };
    const pack = await h.request("/api/v1/packs/local/atlas/maps", {
      headers: bearer(publisher.token),
    });
    expect(pack.status).toBe(200);
    expect(restPackSchema.parse(await pack.json()).published?.publishedBy).toEqual({
      ...shown,
      account: account_,
    });
    const record = await h.request("/admin/v1/publications", { headers: operatorHeaders });
    const items = restPublicationsSchema.parse(await record.json()).items;
    expect(items[0]).toMatchObject({
      version: answer.version,
      by: { ...shown, account: account_ },
    });

    // Once the token is gone, its label alone says who published.
    expect((await mine(h, member.cookie, { method: "DELETE", path: `/${shown.id}` })).status).toBe(
      204,
    );
    const after = await h.request("/admin/v1/publications", { headers: operatorHeaders });
    expect(restPublicationsSchema.parse(await after.json()).items[0]?.by).toEqual({
      ...shown,
      account: null,
    });
    const directory = await h.request("/admin/v1/packs", { headers: operatorHeaders });
    const maps = ((await directory.json()) as { items: { address: string; published: unknown }[] })
      .items;
    expect(maps.find((item) => item.address === "/local/atlas/maps")?.published).toMatchObject({
      publishedBy: { ...shown, account: null },
    });
  });

  it("holds only while its maker may: a grant narrowed or taken, or the account disabled, stops it at once, and given back brings it back", async () => {
    const h = installation();
    const member = await account(h, fresh("ines"), {
      grants: [{ address: "/local/atlas", may: "publish" }],
    });
    const reader = await makeMine(h, member, { address: RIVERS });
    const publisher = await makeMine(h, member, { address: "/local/atlas", may: "publish" });
    const operatorMade = await h.request("/admin/v1/pack-tokens", {
      method: "POST",
      headers: operatorHeaders,
      body: JSON.stringify({ address: "/local/atlas", label: "the operator's", may: "publish" }),
    });
    expect(operatorMade.status).toBe(201);
    const operators = ((await operatorMade.json()) as { token: string }).token;

    const allRead = async () => [
      await reads(h, RIVERS, reader.token),
      await reads(h, RIVERS, operators),
    ];
    expect(await allRead()).toEqual([200, 200]);
    expect((await publishes(h, "/local/atlas/maps", publisher.token)).status).toBe(200);

    // Narrowed: the grant of the same packs that published reads only now.
    const narrowed = await grant(h, member.id, "/local/atlas", "read");
    expect(narrowed.status).toBe(200);
    expect(narrowed.grants.map((one) => [one.address, one.may])).toEqual([
      ["/local/atlas", "read"],
    ]);
    const change = (await recorded()).filter((event) => event.action === "grant.made").at(-1);
    expect(change?.details).toMatchObject({
      address: "/local/atlas",
      may: "read",
      changed: true,
      was: "publish",
    });
    expect((await publishes(h, "/local/atlas/maps", publisher.token, "Maps two")).status).toBe(401);
    expect(await allRead()).toEqual([200, 200]);
    expect((await publishes(h, "/local/atlas/maps", operators, "Maps two")).status).toBe(200);
    // Widened again: it publishes again.
    expect((await grant(h, member.id, "/local/atlas", "publish")).status).toBe(200);
    expect((await publishes(h, "/local/atlas/maps", publisher.token, "Maps three")).status).toBe(
      200,
    );

    // Taken away: nothing, at once; given back as one pack: that pack.
    await ungrant(h, member.id, "/local/atlas");
    expect(await allRead()).toEqual([401, 200]);
    expect((await publishes(h, "/local/atlas/maps", publisher.token)).status).toBe(401);
    expect((await grant(h, member.id, RIVERS)).status).toBe(201);
    expect(await allRead()).toEqual([200, 200]);
    // A token reaches no more than it was made for, whatever its maker is given after.
    expect((await grant(h, member.id, "/local")).status).toBe(201);
    expect(await reads(h, TIMETABLE, reader.token)).toBe(401);

    // Disabled: nothing, at once; enabled: as before.
    expect((await operatorPost(h, `${member.id}/disable`)).status).toBe(200);
    expect(await allRead()).toEqual([401, 200]);
    expect((await operatorPost(h, `${member.id}/enable`)).status).toBe(200);
    expect(await allRead()).toEqual([200, 200]);
  });

  it("bounds an administrator's token by what the administrator is now", async () => {
    const h = installation();
    const admin = await account(h, fresh("hana"), { role: "admin" });
    // Another administrator, so that this one may be made a member.
    await account(h, fresh("yuna"), { role: "admin" });
    expect(
      restAccountTokensSchema.parse(await (await mine(h, admin.cookie)).json()).grants,
    ).toEqual([{ address: "/local", may: "publish" }]);
    const everything = await makeMine(h, admin, { address: "/local", may: "publish" });
    // One made at the operations given to administrators is theirs as well.
    const given = await h.request(`${MANAGE}/pack-tokens`, {
      method: "POST",
      headers: { cookie: admin.cookie, origin: h.origin, "content-type": "application/json" },
      body: JSON.stringify({ address: "/local/ferry", label: "the ferry's agent" }),
    });
    expect(given.status).toBe(201);
    const ferry = ((await given.json()) as { token: string; item: { maker: unknown } }).token;

    expect(await reads(h, TIMETABLE, everything.token)).toBe(200);
    expect(await reads(h, TIMETABLE, ferry)).toBe(200);
    expect((await publishes(h, "/local/ferry/maps", everything.token)).status).toBe(200);

    const demoted = await h.request(`${ACCOUNTS}/${admin.id}`, {
      method: "PATCH",
      headers: operatorHeaders,
      body: JSON.stringify({ role: "member" }),
    });
    expect(demoted.status).toBe(200);
    expect(await reads(h, TIMETABLE, everything.token)).toBe(401);
    expect(await reads(h, TIMETABLE, ferry)).toBe(401);
    // As a member, the grants it is given bound it.
    expect((await grant(h, admin.id, "/local/ferry")).status).toBe(201);
    expect(await reads(h, TIMETABLE, everything.token)).toBe(200);
    expect(await reads(h, TIMETABLE, ferry)).toBe(200);
    expect(await reads(h, RIVERS, everything.token)).toBe(401);
    expect((await publishes(h, "/local/ferry/maps", everything.token)).status).toBe(401);
  });

  it("is ended by its maker alone, and kept within its bounds", async () => {
    const h = installation();
    const member = await account(h, fresh("ines"), { grants: [{ address: "/local" }] });
    const other = await account(h, fresh("olga"), { grants: [{ address: "/local" }] });

    for (const body of [
      { address: RIVERS, label: "x".repeat(PACK_TOKEN_MAX_LABEL_LENGTH + 1) },
      { address: RIVERS, label: "   " },
      { address: RIVERS, label: "a label", expiresInDays: PACK_TOKEN_MAX_DAYS + 1 },
      { address: RIVERS, label: "a label", expiresInDays: 0 },
      { address: RIVERS, label: "a label", expiresInDays: 1.5 },
      { address: `${RIVERS}/docs`, label: "a label" },
      { address: "/gh/acme/skills", label: "a label" },
      { address: RIVERS, label: "a label", may: "write" },
    ]) {
      const refused = await mine(h, member.cookie, { method: "POST", body });
      expect(refused.status, JSON.stringify(body)).toBe(400);
      expect(await codeOf(refused)).toBe("token.invalid");
    }
    const forever = await makeMine(h, member, { address: RIVERS, expiresInDays: 7 });
    expect(Date.parse(forever.item.expiresAt ?? "") - Date.now()).toBeLessThanOrEqual(7 * DAY_MS);
    // A token without an end (ADR-0181), which its maker's grants still bound at every use.
    const endless = await makeMine(h, member, { address: RIVERS, expiresInDays: null });
    expect(endless.item.expiresAt).toBeNull();
    expect(await reads(h, RIVERS, endless.token)).toBe(200);
    expect(
      (await mine(h, member.cookie, { method: "DELETE", path: `/${endless.item.id}` })).status,
    ).toBe(204);

    const theirs = await mine(h, other.cookie, { method: "DELETE", path: `/${forever.item.id}` });
    expect(theirs.status).toBe(404);
    expect(await reads(h, RIVERS, forever.token)).toBe(200);
    expect((await mine(h, member.cookie, { method: "DELETE", path: "/not-an-id" })).status).toBe(
      404,
    );
    const ended = await mine(h, member.cookie, { method: "DELETE", path: `/${forever.item.id}` });
    expect(ended.status).toBe(204);
    expect(await reads(h, RIVERS, forever.token)).toBe(401);

    for (let index = 0; index < MAX_PACK_TOKENS_PER_ACCOUNT; index += 1) {
      await makeMine(h, member, { address: RIVERS, label: `agent ${index}` });
    }
    const over = await mine(h, member.cookie, {
      method: "POST",
      body: { address: RIVERS, label: "one more" },
    });
    expect(over.status).toBe(409);
    expect(await codeOf(over)).toBe("token.limit");
    // Another account's tokens are not this one's count.
    await makeMine(h, other, { address: RIVERS });
  });

  it("takes a change only with a session from the installation's own pages, and records each as the account", async () => {
    const h = installation();
    const member = await account(h, fresh("ines"), { grants: [{ address: "/local/atlas" }] });

    expect((await mine(h, undefined)).status).toBe(401);
    const anonymous = await mine(h, undefined, {
      method: "POST",
      body: { address: RIVERS, label: "a label" },
    });
    expect(anonymous.status).toBe(401);
    for (const origin of ["https://elsewhere.example", null]) {
      const foreign = await mine(h, member.cookie, {
        method: "POST",
        body: { address: RIVERS, label: "a label" },
        origin,
      });
      expect(foreign.status, String(origin)).toBe(403);
      expect(await codeOf(foreign)).toBe("auth.forbidden_origin");
    }
    const one = await makeMine(h, member, { address: RIVERS, label: "the rivers' agent" });
    const foreignEnd = await mine(h, member.cookie, {
      method: "DELETE",
      path: `/${one.item.id}`,
      origin: "https://elsewhere.example",
    });
    expect(foreignEnd.status).toBe(403);
    expect(await reads(h, RIVERS, one.token)).toBe(200);
    expect(
      (await mine(h, member.cookie, { method: "DELETE", path: `/${one.item.id}` })).status,
    ).toBe(204);

    const events = (await recorded()).filter((event) => event.action.startsWith("pack_token."));
    expect(
      events.map((event) => [event.action, event.actorKind, event.actorId, event.outcome]),
    ).toEqual([
      ["pack_token.made", "account", member.id, "done"],
      ["pack_token.ended", "account", member.id, "done"],
    ]);
    expect(events[0]?.target).toBe(one.item.id);
    expect(events[0]?.details).toMatchObject({
      address: RIVERS,
      label: "the rivers' agent",
      may: "read",
    });
    expect(events[1]?.target).toBe(one.item.id);
    // The token is gone once it ended: its event says which it was.
    expect(events[1]?.details).toMatchObject({
      address: RIVERS,
      label: "the rivers' agent",
      may: "read",
    });
    // The secret is in the answer alone.
    expect(JSON.stringify(await recorded())).not.toContain(one.token);
    expect(JSON.stringify(h.logs)).not.toContain(one.token);
  });

  it("lists every token to an administrator with who made it, and lets one end any", async () => {
    const h = installation();
    const admin = await account(h, fresh("hana"), { role: "admin" });
    const member = await account(h, fresh("ines"), { grants: [{ address: "/local/atlas" }] });
    const theirs = await makeMine(h, member, { address: RIVERS });
    const operatorMade = await h.request("/admin/v1/pack-tokens", {
      method: "POST",
      headers: operatorHeaders,
      body: JSON.stringify({ address: "/local", label: "the operator's" }),
    });
    expect(operatorMade.status).toBe(201);
    const operators = ((await operatorMade.json()) as { item: { id: string } }).item.id;

    const session = { cookie: admin.cookie, origin: h.origin };
    const listed = await h.request(`${MANAGE}/pack-tokens`, { headers: session });
    expect(listed.status).toBe(200);
    const items = ((await listed.json()) as { items: { id: string; maker: unknown }[] }).items;
    expect(items.find((item) => item.id === theirs.item.id)?.maker).toEqual({
      email: member.email,
      name: null,
    });
    expect(items.find((item) => item.id === operators)?.maker).toBeNull();

    const ended = await h.request(`${MANAGE}/pack-tokens/${theirs.item.id}`, {
      method: "DELETE",
      headers: session,
    });
    expect(ended.status).toBe(204);
    expect(await reads(h, RIVERS, theirs.token)).toBe(401);
    expect(
      restAccountTokensSchema.parse(await (await mine(h, member.cookie)).json()).items,
    ).toEqual([]);
  });

  it("is there where the packs are everyone's by default, for a pack made private (ADR-0180)", async () => {
    const h = installation({ packsAccess: "public", packsPublish: undefined });
    const member = await account(h, fresh("ines"));
    expect((await mine(h, member.cookie)).status).toBe(200);
    expect(
      (
        await h.request(CONNECT, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ address: RIVERS, agent: "a command" }),
        })
      ).status,
    ).not.toBe(404);
  });
});

/** What the command sends to begin: as nobody. */
async function begin(h: Harness, body: unknown) {
  return h.request(CONNECT, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "skillcdn/0.0.0 (cli)" },
    body: JSON.stringify(body),
  });
}

async function started(h: Harness, address: string, may?: "read" | "publish") {
  const response = await begin(h, {
    address,
    agent: "  the skillcdn command on   a laptop ",
    ...(may === undefined ? {} : { may }),
  });
  expect(response.status, await response.clone().text()).toBe(201);
  return restConnectStartedSchema.parse(await response.json());
}

const look = (h: Harness, cookie: string | undefined, code: string) =>
  h.request(`${CONNECT}/${code}`, { headers: cookie === undefined ? {} : { cookie } });

const decide = (h: Harness, cookie: string, code: string, approve: boolean, origin = h.origin) =>
  h.request(`${CONNECT}/${code}/decision`, {
    method: "POST",
    headers: { cookie, origin, "content-type": "application/json" },
    body: JSON.stringify({ approve }),
  });

const claim = (h: Harness, secret: string) =>
  h.request(`${CONNECT}/claim`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ secret }),
  });

describe("connecting a command with a code an account approves", () => {
  it("hands a command that asked to read a token of the account that approved, within its grant", async () => {
    const h = installation();
    const member = await account(h, fresh("ines"), { grants: [{ address: "/local/atlas" }] });
    const asked = await started(h, "/local/atlas/rivers");
    expect(asked.url).toBe(`${h.origin}/connect/${asked.code}`);
    expect(
      restConnectClaimedSchema.parse(await (await claim(h, asked.secret)).json()),
    ).toMatchObject({ status: "pending" });

    expect((await look(h, undefined, asked.code)).status).toBe(401);
    const view = restConnectViewSchema.parse(
      await (await look(h, member.cookie, asked.code)).json(),
    );
    expect(view).toMatchObject({
      address: RIVERS,
      may: "read",
      agent: "the skillcdn command on   a laptop",
      approved: false,
      visible: true,
      installUrl: null,
    });
    expect(
      (await decide(h, member.cookie, asked.code, true, "https://elsewhere.example")).status,
    ).toBe(403);
    expect((await decide(h, member.cookie, asked.code, true)).status).toBe(200);

    const claimed = restConnectClaimedSchema.parse(await (await claim(h, asked.secret)).json());
    if (claimed.status !== "connected") {
      throw new Error(`not connected: ${claimed.status}`);
    }
    expect(claimed.token.startsWith(PACK_TOKEN_PREFIX)).toBe(true);
    expect(claimed.item).toMatchObject({
      address: RIVERS,
      label: "the skillcdn command on a laptop",
    });
    expect(await reads(h, RIVERS, claimed.token)).toBe(200);
    expect(await reads(h, ROADS, claimed.token)).toBe(401);
    // Taken once: the secret is good for nothing after.
    expect((await claim(h, asked.secret)).status).toBe(404);

    // It is the account's, in its list, ended there, and bounded as any of its tokens.
    const listed = restAccountTokensSchema.parse(await (await mine(h, member.cookie)).json());
    expect(listed.items).toMatchObject([
      { id: claimed.item.id, address: RIVERS, may: "read", label: claimed.item.label },
    ]);
    await ungrant(h, member.id, "/local/atlas");
    expect(await reads(h, RIVERS, claimed.token)).toBe(401);

    const events = (await recorded()).filter((event) => event.action === "pack_token.made");
    expect(events.map((event) => [event.actorKind, event.actorId, event.target])).toEqual([
      ["account", member.id, claimed.item.id],
    ]);
    expect(events[0]?.details).toMatchObject({ address: RIVERS, may: "read", connected: true });
    expect(JSON.stringify(await recorded())).not.toContain(claimed.token);
    expect(JSON.stringify(h.logs)).not.toContain(claimed.token);
    expect(JSON.stringify(h.logs)).not.toContain(asked.secret);
  });

  it("approves a command that asks to publish only where a grant lets the person publish", async () => {
    const h = installation();
    const member = await account(h, fresh("ines"), { grants: [{ address: "/local/atlas" }] });
    const asked = await started(h, "/local/atlas", "publish");

    const before = restConnectViewSchema.parse(
      await (await look(h, member.cookie, asked.code)).json(),
    );
    expect(before).toMatchObject({ address: "/local/atlas", may: "publish", visible: false });
    const refused = await decide(h, member.cookie, asked.code, true);
    expect(refused.status).toBe(403);
    expect(await codeOf(refused)).toBe("connect.beyond_grants");

    expect((await grant(h, member.id, "/local/atlas", "publish")).status).toBe(200);
    expect(
      restConnectViewSchema.parse(await (await look(h, member.cookie, asked.code)).json()).visible,
    ).toBe(true);
    expect((await decide(h, member.cookie, asked.code, true)).status).toBe(200);
    const claimed = restConnectClaimedSchema.parse(await (await claim(h, asked.secret)).json());
    if (claimed.status !== "connected") {
      throw new Error(`not connected: ${claimed.status}`);
    }
    expect(claimed.token.startsWith(PUBLISH_TOKEN_PREFIX)).toBe(true);
    expect((await publishes(h, "/local/atlas/maps", claimed.token)).status).toBe(200);
    expect((await publishes(h, "/local/ferry/maps", claimed.token)).status).toBe(401);

    // A request to read is never approved as one to publish: the decision takes a yes or a no.
    const reading = await started(h, "/local/atlas");
    const widened = await h.request(`${CONNECT}/${reading.code}/decision`, {
      method: "POST",
      headers: { cookie: member.cookie, origin: h.origin, "content-type": "application/json" },
      body: JSON.stringify({ approve: true, may: "publish" }),
    });
    expect(widened.status).toBe(200);
    const read = restConnectClaimedSchema.parse(await (await claim(h, reading.secret)).json());
    if (read.status !== "connected") {
      throw new Error(`not connected: ${read.status}`);
    }
    expect(read.token.startsWith(PACK_TOKEN_PREFIX)).toBe(true);
    expect((await publishes(h, "/local/atlas/maps", read.token)).status).toBe(401);
  });

  it("approves under the name and for the lifetime the person chose, none meaning no end", async () => {
    const h = installation();
    const member = await account(h, fresh("ines"), { grants: [{ address: "/local/atlas" }] });
    const decideWith = (code: string, body: unknown) =>
      h.request(`${CONNECT}/${code}/decision`, {
        method: "POST",
        headers: { cookie: member.cookie, origin: h.origin, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const connected = async (body: unknown) => {
      const asked = await started(h, "/local/atlas/rivers");
      const decided = await decideWith(asked.code, body);
      expect(decided.status, await decided.clone().text()).toBe(200);
      const claimed = restConnectClaimedSchema.parse(await (await claim(h, asked.secret)).json());
      if (claimed.status !== "connected") {
        throw new Error(`not connected: ${claimed.status}`);
      }
      return claimed;
    };

    const named = await connected({
      approve: true,
      label: "  the valley's   laptop ",
      expiresInDays: null,
    });
    expect(named.item).toMatchObject({ label: "the valley's laptop", expiresAt: null });
    expect(await reads(h, RIVERS, named.token)).toBe(200);

    const week = await connected({ approve: true, expiresInDays: 7 });
    expect(week.item.label).toBe("the skillcdn command on a laptop");
    const weekLeft = Date.parse(week.item.expiresAt ?? "") - Date.now();
    expect(weekLeft).toBeGreaterThan(6 * DAY_MS);
    expect(weekLeft).toBeLessThanOrEqual(7 * DAY_MS);

    // Left out, the lifetime the pages offer first.
    const usual = await connected({ approve: true });
    const usualLeft = Date.parse(usual.item.expiresAt ?? "") - Date.now();
    expect(usualLeft).toBeGreaterThan((PACK_TOKEN_DEFAULT_DAYS - 1) * DAY_MS);
    expect(usualLeft).toBeLessThanOrEqual(PACK_TOKEN_DEFAULT_DAYS * DAY_MS);

    const asked = await started(h, "/local/atlas/rivers");
    for (const body of [
      { approve: true, expiresInDays: 0 },
      { approve: true, expiresInDays: PACK_TOKEN_MAX_DAYS + 1 },
      { approve: true, label: "x".repeat(PACK_TOKEN_MAX_LABEL_LENGTH + 1) },
      { approve: true, label: "   " },
    ]) {
      const refused = await decideWith(asked.code, body);
      expect(refused.status, JSON.stringify(body)).toBe(400);
      expect(await codeOf(refused)).toBe("connect.invalid");
    }
    // A refused answer leaves the request to be answered.
    expect((await decideWith(asked.code, { approve: false })).status).toBe(200);
  });

  it("offers nothing to approve where no grant covers what is asked", async () => {
    const h = installation();
    const member = await account(h, fresh("ines"), { grants: [{ address: RIVERS }] });
    for (const address of ["/local/ferry/timetable", "/local/atlas", "/local"]) {
      const asked = await started(h, address);
      const view = restConnectViewSchema.parse(
        await (await look(h, member.cookie, asked.code)).json(),
      );
      expect([address, view.visible]).toEqual([address, false]);
      const refused = await decide(h, member.cookie, asked.code, true);
      expect(await codeOf(refused)).toBe("connect.beyond_grants");
      // A no is always taken.
      expect((await decide(h, member.cookie, asked.code, false)).status).toBe(200);
      expect((await claim(h, asked.secret)).status).toBe(404);
    }
    for (const address of ["/local/atlas/rivers/docs", "/gh/acme/skills", "local"]) {
      const response = await begin(h, { address, agent: "a command" });
      expect([address, response.status]).toEqual([address, 400]);
    }
  });

  it("makes nothing at the claim when the person may no longer give what was approved", async () => {
    const h = installation();
    const member = await account(h, fresh("ines"), { grants: [{ address: "/local/atlas" }] });
    const asked = await started(h, RIVERS);
    expect((await decide(h, member.cookie, asked.code, true)).status).toBe(200);
    await ungrant(h, member.id, "/local/atlas");
    const refused = await claim(h, asked.secret);
    expect(refused.status).toBe(403);
    expect(await codeOf(refused)).toBe("connect.beyond_grants");
    expect((await claim(h, asked.secret)).status).toBe(404);
    expect(
      restAccountTokensSchema.parse(await (await mine(h, member.cookie)).json()).items,
    ).toEqual([]);
  });

  it("asks to publish only where the deployment takes published packs", async () => {
    const h = installation({ packsPublish: undefined });
    const response = await begin(h, {
      address: "/local/atlas",
      agent: "a command",
      may: "publish",
    });
    expect(response.status).toBe(400);
    expect(await codeOf(response)).toBe("connect.not_published");
    await started(h, "/local/atlas");
  });

  it("serves the page where an account approves a code, where the server makes tokens", async () => {
    const build = createWebBuild();
    try {
      const web = await loadWebBundle(build.root, {
        publicUrl: "https://skillcdn.test",
        tags: { landingSections: [], packs: "token", signIn: "local", gitHost: false },
      });
      const browser = { accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8" };
      const h = installation({ web });
      for (const path of ["/connect", "/connect/ABCD-2345"]) {
        expect([path, (await h.request(path, { headers: browser })).status]).toEqual([path, 200]);
      }
      // Where the packs are everyone's by default, a pack may still be made private (ADR-0180).
      const open = installation({ web, packsAccess: "public", packsPublish: undefined });
      expect((await open.request("/connect/ABCD-2345", { headers: browser })).status).toBe(200);
    } finally {
      build.remove();
    }
  });

  it("answers a client that asks a pack of the directory for its authorization server as before", async () => {
    const root = directory();
    const h = installation({ packsRoot: root });
    const without = createHarness(testDatabase, {
      adminToken: ADMIN,
      packsRoot: root,
      packsAccess: "token",
      gitHosts: "none",
      landing: false,
    });
    for (const path of [
      "/.well-known/oauth-authorization-server",
      `/.well-known/oauth-protected-resource${RIVERS}`,
      "/oauth/authorize?client_id=x&response_type=code",
    ]) {
      const here = await h.request(path);
      const there = await without.request(path);
      expect([path, here.status]).toEqual([path, there.status]);
    }
    const asked = await h.request(RIVERS, {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
      },
      body: "{}",
    });
    const there = await without.request(RIVERS, {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
      },
      body: "{}",
    });
    expect(asked.status).toBe(401);
    expect(asked.headers.get("www-authenticate")).toBe(there.headers.get("www-authenticate"));
  });
});
