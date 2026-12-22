import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  REST_ROUTES,
  restDirectoryPacksSchema,
  restFeaturedSchema,
  restNewAccountTokenSchema,
  restPacksSchema,
  restPackVisibilitySetSchema,
  restSearchSchema,
} from "@skillcdn/core";
import { findRepoByAlias, listPackVisibility, setPackVisibility } from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadWebBundle, type WebBundle } from "./http/web.js";
import {
  ADMIN,
  account,
  forgetRecord,
  fresh,
  grant,
  operator,
  operatorHeaders,
  operatorReads,
  packToken,
  recorded,
  ungrant,
} from "./testing/accounts.js";
import { movableClock } from "./testing/clock.js";
import { createHarness, type Harness, type HarnessOptions } from "./testing/harness.js";
import { packFiles, writePack } from "./testing/local-packs.js";
import { bearer, codeOf, fromPage, get, initialize, page } from "./testing/requests.js";
import { createWebBuild, type WebBuildFixture } from "./testing/web-build.js";

// Who reads a pack of the directory (ADR-0180): a pack is public or private, by its own setting,
// else its owner's, else the installation's default. A private pack is read by an
// administrator, a member a grant covers it for, a token that reaches it and the operator; to
// anyone else it is a name that is nothing, on every surface, with the same answer. The setting
// is the operator's at the admin API and an administrator's under /api/v1/manage, holds from the
// next request on, and leaves an event of the audit record.

const RIVERS = "/local/atlas/rivers";
const ROADS = "/local/atlas/roads";
const TIMETABLE = "/local/ferry/timetable";
const LEDGER = "/local/quay/ledger";
const NOTHING = "/local/atlas/nothing";

let testDatabase: TestDatabase;
let root: string;
let build: WebBuildFixture;
let web: WebBundle;

/** What the chapter of a pack says, with a word no other pack holds. */
const waiting = (word: string) => `The ${word} waits below the mill until the first rain.`;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  build = createWebBuild();
  web = await loadWebBundle(build.root, {
    publicUrl: "https://skillcdn.test",
    tags: { landingSections: [], packs: "public", signIn: "local", gitHost: false },
  });
  root = mkdtempSync(join(tmpdir(), "skillcdn-visibility-"));
  writePack(root, "atlas", "rivers", packFiles("Rivers", waiting("kestrel")));
  writePack(root, "atlas", "roads", packFiles("Roads", waiting("milestone")));
  writePack(root, "ferry", "timetable", packFiles("Timetable", waiting("lantern")));
  writePack(root, "quay", "ledger", packFiles("Ledger", waiting("abacus")));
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
  await forgetRecord(testDatabase);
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
  const response = await operator(h, "PUT", `/packs${scope}/visibility`, { visibility });
  expect(response.status).toBe(200);
  return response;
}

/** The packs the listing names to a request. */
async function listed(
  h: Harness,
  headers: Record<string, string> = {},
  query = "",
): Promise<string[]> {
  const response = await h.request(`/api/v1/packs${query}`, { headers });
  expect(response.status).toBe(200);
  return restPacksSchema.parse(await response.json()).items.map((item) => item.address);
}

const mountOf = (h: Harness, address: string, headers: Record<string, string> = {}) =>
  h.request(`/api/v1/mounts${address}`, { headers });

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
    const asked = await seen(await initialize(h, RIVERS));
    expect(asked.status).toBe(401);
    expect(asked.challenge).toBe('Bearer realm="packs"');
    expect(asked).toEqual(await seen(await initialize(h, NOTHING)));
    const wrong = bearer(`scdn_pack_${"w".repeat(32)}`);
    const refused = await seen(await mountOf(h, RIVERS, wrong));
    expect(refused.status).toBe(401);
    expect(refused).toEqual(await seen(await mountOf(h, NOTHING, wrong)));
    expect(await seen(await initialize(h, RIVERS, wrong))).toEqual(
      await seen(await initialize(h, NOTHING, wrong)),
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
    expect(await listed(h, {}, "?owner=atlas")).toEqual([ROADS]);
    // A public pack is everyone's, whatever a request presents.
    for (const headers of [...asNobody, wrong]) {
      expect((await mountOf(h, ROADS, headers)).status).toBe(200);
    }
  });

  it("is read by an administrator, a member a grant covers it for, and a token that reaches it", async () => {
    const h = installation();
    await setVisibility(h, "/local/atlas", "private");
    const admin = await account(h, fresh("ada"), { role: "admin" });
    const granted = await account(h, fresh("joon"), { grants: [{ address: RIVERS }] });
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
    const { token } = await packToken(h, { address: RIVERS });
    expect((await mountOf(h, RIVERS, bearer(token))).status).toBe(200);
    expect((await initialize(h, RIVERS, bearer(token))).status).toBe(200);
    expect((await mountOf(h, ROADS, bearer(token))).status).toBe(401);
    const ferry = await packToken(h, { address: "/local/ferry" });
    expect((await mountOf(h, RIVERS, bearer(ferry.token))).status).toBe(401);

    // The listing, by who asks: each is shown what it reads, and a private pack says so.
    expect(await listed(h)).toEqual([TIMETABLE, LEDGER]);
    expect(await listed(h, { cookie: none.cookie })).toEqual([TIMETABLE, LEDGER]);
    expect(await listed(h, { cookie: granted.cookie })).toEqual([RIVERS, TIMETABLE, LEDGER]);
    expect(await listed(h, { cookie: admin.cookie })).toEqual([RIVERS, ROADS, TIMETABLE, LEDGER]);
    expect(await listed(h, bearer(token))).toEqual([RIVERS, TIMETABLE, LEDGER]);
    const cards = restPacksSchema.parse(
      await (await get(h, "/api/v1/packs", granted.cookie)).json(),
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

  it("is listed and found by a search for whoever reads it now, and for nobody who once did", async () => {
    const clock = movableClock();
    const h = installation({ clock });
    await ready(h, RIVERS, {});
    await ready(h, ROADS, {});
    await setVisibility(h, "/local/atlas", "private");
    const member = await account(h, fresh("joon"), { grants: [{ address: "/local/atlas" }] });
    const makesFor = async (address: string) => {
      const body = { address, label: "the atlas's agent" };
      const path = `${REST_ROUTES.me}/pack-tokens`;
      const made = await fromPage(h, member.cookie, "POST", path, body);
      return bearer(restNewAccountTokenSchema.parse(await made.json()).token);
    };
    const own = await makesFor("/local/atlas");
    const narrow = await makesFor(RIVERS);
    const week = { address: ROADS, expiresInDays: 7 };
    const operators = bearer((await packToken(h, week)).token);
    const session = { cookie: member.cookie };

    /** What of the owner's packs a request is listed, which has to be what it finds in them. */
    const shown = async (headers: Record<string, string>) => {
      const kestrel = await found(h, "kestrel", headers);
      const milestone = await found(h, "milestone", headers);
      const packs = await listed(h, headers, "?owner=atlas");
      expect([...kestrel.addresses, ...milestone.addresses]).toEqual(packs);
      return packs;
    };
    expect(await shown({})).toEqual([]);
    expect(await shown(session)).toEqual([RIVERS, ROADS]);
    expect(await shown(own)).toEqual([RIVERS, ROADS]);
    expect(await shown(narrow)).toEqual([RIVERS]);
    expect(await shown(operators)).toEqual([ROADS]);

    // The grant is of one pack now: so is what the member reads, and their token with them.
    await ungrant(h, member, "/local/atlas");
    expect(await shown(own)).toEqual([]);
    expect((await grant(h, member.id, RIVERS)).status).toBe(201);
    expect(await shown(session)).toEqual([RIVERS]);
    expect(await shown(own)).toEqual([RIVERS]);
    // Disabled, they read nothing by either. The operator's token is not theirs to lose, and
    // reads for the week it was made for.
    expect((await operator(h, "POST", `/accounts/${member.id}/disable`)).status).toBe(200);
    expect(await shown(session)).toEqual([]);
    expect(await shown(own)).toEqual([]);
    expect(await shown(operators)).toEqual([ROADS]);
    clock.advance(8 * 86_400_000);
    expect(await shown(operators)).toEqual([]);
  });

  it("is decided by its own setting, else its owner's, else the installation's default", async () => {
    const h = installation();
    await setVisibility(h, "/local/atlas", "private");
    await setVisibility(h, ROADS, "public");
    expect((await mountOf(h, ROADS)).status).toBe(200);
    expect((await mountOf(h, RIVERS)).status).toBe(404);
    const packs = restDirectoryPacksSchema.parse(await operatorReads(h, "/packs"));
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
    writePack(root, "harbour", "gauge", packFiles("Gauge", waiting("barometer")));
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
    expect((await operator(h, "PUT", `/repositories/featured${ROADS}`)).status).toBe(200);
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
    const myPage = await get(h, "/search/milestone", admin.cookie);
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
    const member = await account(h, fresh("ines"), { grants: [{ address: "/local" }] });
    const hide = (cookie?: string, scope = RIVERS, origin?: string) =>
      fromPage(
        h,
        cookie,
        "PUT",
        `/api/v1/manage/packs${scope}/visibility`,
        { visibility: "private" },
        origin,
      );

    const done = await hide(admin.cookie);
    expect(done.status).toBe(200);
    expect(restPackVisibilitySetSchema.parse(await done.json())).toEqual({
      address: RIVERS,
      visibility: "private",
      effective: "private",
    });
    expect((await hide(admin.cookie, "/local/ferry")).status).toBe(200);

    // A member, a visitor, a page of another origin and the operator's token are refused.
    const byMember = await hide(member.cookie);
    expect(byMember.status).toBe(403);
    expect(await codeOf(byMember)).toBe("manage.forbidden");
    expect((await hide()).status).toBe(401);
    const elsewhere = await hide(admin.cookie, RIVERS, "https://elsewhere.example");
    expect(elsewhere.status).toBe(403);
    expect(await codeOf(elsewhere)).toBe("auth.forbidden_origin");
    const visibility = `/packs${RIVERS}/visibility`;
    const body = { visibility: "private" };
    const byToken = await h.request(`/api/v1/manage${visibility}`, {
      method: "PUT",
      headers: operatorHeaders,
      body: JSON.stringify(body),
    });
    expect(byToken.status).toBe(401);
    // Nor is the admin API anyone's but the operator's.
    const bySession = await fromPage(h, admin.cookie, "PUT", `/admin/v1${visibility}`, body);
    expect(bySession.status).toBe(401);

    // A body that says nothing it takes is refused, and changes nothing.
    for (const wrong of ["{}", '{"visibility":"hidden"}', "not json"]) {
      const refused = await h.request(`/admin/v1/packs${ROADS}/visibility`, {
        method: "PUT",
        headers: operatorHeaders,
        body: wrong,
      });
      expect([wrong, refused.status]).toEqual([wrong, 400]);
    }
    expect((await mountOf(h, ROADS)).status).toBe(200);

    // Each change is an event of the audit record: its scope and its value, never more.
    await setVisibility(h, "/local/atlas", null);
    // A request refused for its body is one too, which says how it ended and nothing it held.
    const events = (await recorded(testDatabase)).filter(
      (event) => event.action === "pack.visibility_set",
    );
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
