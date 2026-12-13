import { AUTH_ROUTES, REST_ROUTES, restMeSchema, restSessionsSchema } from "@skillcdn/core";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Janitor } from "./janitor.js";
import { createFixtureLogin, type FixtureLogin } from "./testing/fixture-login.js";
import { createHarness, type Harness, type HarnessOptions } from "./testing/harness.js";

// The browsers a person is signed in on, and their past sign-ins (docs/specs/permissions.md,
// ADR-0166).

let testDatabase: TestDatabase;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});

afterAll(async () => {
  await testDatabase?.drop();
});

/** A clock a test can move forward. */
function movableClock() {
  let offset = 0;
  return {
    now: () => new Date(Date.now() + offset),
    advance(milliseconds: number) {
      offset += milliseconds;
    },
  };
}

/** The proxy in front, and the headers it names the visitor's place in. */
const PROXY = "10.1.2.3";
const PLACED: HarnessOptions = {
  trustedProxies: ["10.0.0.0/8"],
  clientCountryHeader: "x-country",
  clientRegionHeader: "x-region",
  clientCityHeader: "x-city",
};

function harness(options: HarnessOptions = {}) {
  const login = options.login ?? createFixtureLogin();
  return { login, ...createHarness(testDatabase, { login, ...PLACED, ...options }) };
}

let newcomers = 0;
/** A person nobody else in this file is: the sessions a person has stay theirs between tests. */
function newcomer(login: FixtureLogin): string {
  newcomers += 1;
  const name = `signed-in-${newcomers}`;
  login.people[name] = {
    user: { hostAccountId: String(9000 + newcomers), login: name, name: undefined },
    sees: [],
  };
  return name;
}

const SESSIONS = `${REST_ROUTES.me}/sessions`;
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

const DESK = {
  "user-agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "sec-ch-ua": '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"Windows"',
};
const PHONE = {
  "user-agent":
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
};

/** What the proxy sends on for a visitor at `address`, with the place it names when it names one. */
const via = (
  address: string,
  place: { country?: string; region?: string; city?: string } = {},
) => ({
  "x-forwarded-for": address,
  ...(place.country === undefined ? {} : { "x-country": place.country }),
  ...(place.region === undefined ? {} : { "x-region": place.region }),
  ...(place.city === undefined ? {} : { "x-city": place.city }),
});

type H = Pick<Harness, "request" | "origin">;

const listed = async (h: H, cookie: string, headers: Record<string, string> = {}) => {
  const response = await h.request(SESSIONS, { headers: { cookie, ...headers } }, { peer: PROXY });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  return restSessionsSchema.parse(await response.json());
};

/** What the person's browser sends to end sessions: from the deployment's own origin, or `null` for none. */
const end = (h: H, cookie: string, which: string, origin: string | null = h.origin) =>
  h.request(`${SESSIONS}/${which}`, {
    method: "DELETE",
    headers: { cookie, ...(origin === null ? {} : { origin }) },
  });

const who = async (h: H, cookie: string) =>
  restMeSchema.parse(await (await h.request(REST_ROUTES.me, { headers: { cookie } })).json()).user
    ?.login;

describe("the list of a person's sessions", () => {
  it("names the browsers they are signed in on, the one that asks first, by what each said and where it was", async () => {
    const h = harness();
    const person = newcomer(h.login);
    const seoul = via("203.0.113.7", { country: "kr", region: "Seoul", city: "Gangnam-gu" });
    const phone = await h.signIn(person, {
      headers: { ...PHONE, ...via("198.51.100.20") },
      peer: PROXY,
    });
    const desk = await h.signIn(person, { headers: { ...DESK, ...seoul }, peer: PROXY });

    expect((await h.request(SESSIONS)).status).toBe(401);
    // A session reads the list, and nothing else does.
    const bearer = await h.request(SESSIONS, {
      headers: { authorization: "Bearer scdn_r_nothing" },
    });
    expect(bearer.status).toBe(401);

    const body = await listed(h, phone, via("198.51.100.20"));
    expect(body.idleDays).toBe(30);
    expect(body.historyDays).toBe(90);
    expect(body.past).toEqual([]);
    expect(body.items.map((item) => item.current)).toEqual([true, false]);
    const [first, second] = body.items;
    expect(first).toMatchObject({
      device: "phone",
      browser: "Safari",
      browserVersion: "17",
      platform: "iOS",
      platformVersion: "17.5",
      model: null,
      signedInWith: "gh",
      signedInFrom: { address: "198.51.100.20", country: null, region: null, city: null },
      lastSeenFrom: { address: "198.51.100.20", country: null, region: null, city: null },
    });
    expect(second).toMatchObject({
      device: "desktop",
      browser: "Chrome",
      browserVersion: "131",
      platform: "Windows",
      platformVersion: null,
      model: null,
      signedInWith: "gh",
      signedInFrom: { address: "203.0.113.7", country: "KR", region: "Seoul", city: "Gangnam-gu" },
    });
    expect(Date.parse(first?.expiresAt ?? "") - Date.parse(first?.createdAt ?? "")).toBe(
      30 * DAY_MS,
    );
    // The browser that asks is the first, whichever it is.
    expect((await listed(h, desk, seoul)).items.map((item) => item.browser)).toEqual([
      "Chrome",
      "Safari",
    ]);
    // Neither a user agent as it was sent nor anything of a token is in the answer.
    const text = JSON.stringify(body);
    expect(text).not.toContain("Mozilla");
    expect(text).not.toContain("scdn_");
    expect(text).not.toMatch(/token|hash/i);
  });

  it("states nothing of a browser that said nothing, and believes a place from the proxy alone", async () => {
    const h = harness();
    const person = newcomer(h.login);
    // Straight to the server, with the headers a proxy would have set: they say nothing.
    const cookie = await h.signIn(person, {
      headers: via("203.0.113.7", { country: "KR", region: "Seoul", city: "Seoul" }),
      peer: "198.51.100.99",
    });
    const [item] = (await listed(h, cookie)).items;
    expect(item).toMatchObject({
      current: true,
      device: null,
      browser: null,
      browserVersion: null,
      platform: null,
      platformVersion: null,
      model: null,
      signedInFrom: { address: "198.51.100.99", country: null, region: null, city: null },
    });
    // With no address on the socket at all, not even that is known.
    const nowhere = await h.signIn(newcomer(h.login));
    const response = await h.request(SESSIONS, { headers: { cookie: nowhere } });
    expect(restSessionsSchema.parse(await response.json()).items[0]?.signedInFrom).toEqual({
      address: null,
      country: null,
      region: null,
      city: null,
    });
  });

  it("notes where a session was last seen when it is used after a while", async () => {
    const clock = movableClock();
    const h = harness({ clock });
    const person = newcomer(h.login);
    const home = via("203.0.113.7", { country: "KR", city: "Seoul" });
    const away = via("198.51.100.20", {
      country: "JP",
      region: "Tokyo",
      city: "S%C3%A3o%20Paulo%0A",
    });
    const cookie = await h.signIn(person, { headers: { ...DESK, ...home }, peer: PROXY });
    const before = (await listed(h, cookie, away)).items[0];
    expect(before?.lastSeenFrom.address).toBe("203.0.113.7");

    clock.advance(2 * HOUR_MS);
    await h.request(REST_ROUTES.me, { headers: { cookie, ...away } }, { peer: PROXY });
    // The note is not waited for by the answer.
    await vi.waitFor(async () => {
      const [item] = (await listed(h, cookie, away)).items;
      expect(item?.lastSeenFrom).toEqual({
        address: "198.51.100.20",
        country: "JP",
        region: "Tokyo",
        city: `S${String.fromCodePoint(0xe3)}o Paulo`,
      });
      expect(item?.signedInFrom).toEqual({
        address: "203.0.113.7",
        country: "KR",
        region: null,
        city: "Seoul",
      });
      expect(Date.parse(item?.lastSeenAt ?? "")).toBeGreaterThan(
        Date.parse(before?.lastSeenAt ?? ""),
      );
      // A session lives as long as it is used: its end moved with its use.
      expect(Date.parse(item?.expiresAt ?? "")).toBeGreaterThan(
        Date.parse(before?.expiresAt ?? ""),
      );
    });
  });
});

describe("ending a session from the list", () => {
  it("ends one of the person's own, from the deployment's own pages, and leaves it as a past sign-in", async () => {
    const h = harness();
    const person = newcomer(h.login);
    const phone = await h.signIn(person, { headers: PHONE });
    const desk = await h.signIn(person, { headers: DESK });
    const stranger = await h.signIn(newcomer(h.login));
    const other = (await listed(h, desk)).items.find((item) => !item.current)?.id ?? "";
    expect(other).toMatch(/^[0-9a-f-]{36}$/);

    expect((await end(h, desk, other, null)).status).toBe(403);
    expect((await end(h, desk, other, "https://elsewhere.example")).status).toBe(403);
    expect((await end(h, "", other)).status).toBe(401);
    // Another person's session is nothing to end, as one that never was.
    for (const [cookie, id] of [
      [stranger, other],
      [desk, "00000000-0000-4000-8000-000000000000"],
      [desk, "not-an-id"],
    ] as const) {
      const response = await end(h, cookie, id);
      expect(response.status, id).toBe(404);
      expect(await response.json()).toMatchObject({ error: { code: "session.not_found" } });
    }
    expect(await who(h, phone)).toBe(person);

    const ended = await end(h, desk, other);
    expect(ended.status).toBe(200);
    expect(ended.headers.get("cache-control")).toBe("no-store");
    expect(await ended.json()).toEqual({ id: other, ended: true });
    // The browser that asked keeps its own session and its cookie.
    expect(ended.headers.getSetCookie()).toEqual([]);
    expect(await who(h, desk)).toBe(person);
    expect(await who(h, phone)).toBeUndefined();
    // What ended is ended: there is nothing left under the id.
    expect((await end(h, desk, other)).status).toBe(404);

    const after = await listed(h, desk);
    expect(after.items.map((item) => item.id)).not.toContain(other);
    expect(after.past).toHaveLength(1);
    expect(after.past[0]).toMatchObject({
      id: other,
      endedBy: "ended",
      device: "phone",
      browser: "Safari",
      platform: "iOS",
    });
    expect(Date.parse(after.past[0]?.endedAt ?? "")).toBeGreaterThanOrEqual(
      Date.parse(after.past[0]?.createdAt ?? ""),
    );
  });

  it("takes the cookie from the browser that ends its own session", async () => {
    const h = harness();
    const person = newcomer(h.login);
    const desk = await h.signIn(person, { headers: DESK });
    const phone = await h.signIn(person, { headers: PHONE });
    const own = (await listed(h, phone)).items.find((item) => item.current)?.id ?? "";
    const ended = await end(h, phone, own.toUpperCase());
    expect(ended.status).toBe(200);
    expect(await ended.json()).toEqual({ id: own, ended: true });
    expect(ended.headers.getSetCookie()[0]).toMatch(/^__Host-skillcdn_session=; .*Max-Age=0/);
    expect(await who(h, phone)).toBeUndefined();
    expect((await h.request(SESSIONS, { headers: { cookie: phone } })).status).toBe(401);
    expect((await listed(h, desk)).past.map((past) => [past.id, past.endedBy])).toEqual([
      [own, "ended"],
    ]);
  });

  it("ends every other session of the person and keeps the one that asks", async () => {
    const h = harness();
    const person = newcomer(h.login);
    const first = await h.signIn(person, { headers: PHONE });
    const second = await h.signIn(person);
    const kept = await h.signIn(person, { headers: DESK });
    const stranger = await h.signIn(newcomer(h.login));

    expect((await end(h, kept, "others", null)).status).toBe(403);
    expect((await end(h, kept, "others", "https://elsewhere.example")).status).toBe(403);
    expect((await end(h, "", "others")).status).toBe(401);
    expect(await who(h, first)).toBe(person);

    const ended = await end(h, kept, "others");
    expect(ended.status).toBe(200);
    expect(await ended.json()).toEqual({ ended: 2 });
    expect(ended.headers.getSetCookie()).toEqual([]);
    expect(await who(h, kept)).toBe(person);
    expect(await who(h, first)).toBeUndefined();
    expect(await who(h, second)).toBeUndefined();
    expect(await who(h, stranger)).toMatch(/^signed-in-/);
    expect(await (await end(h, kept, "others")).json()).toEqual({ ended: 0 });

    const after = await listed(h, kept);
    expect(after.items).toHaveLength(1);
    expect(after.past.map((past) => past.endedBy)).toEqual(["ended", "ended"]);
  });
});

describe("a past sign-in", () => {
  it("says that the person signed out, and its session is gone for good", async () => {
    const h = harness();
    const person = newcomer(h.login);
    const desk = await h.signIn(person, { headers: DESK });
    const phone = await h.signIn(person, { headers: PHONE });
    const out = await h.request(AUTH_ROUTES.logout, {
      method: "POST",
      headers: { cookie: phone, origin: h.origin },
    });
    expect(out.status).toBe(204);
    expect(await who(h, phone)).toBeUndefined();
    const after = await listed(h, desk);
    expect(after.items).toHaveLength(1);
    expect(after.past).toHaveLength(1);
    expect(after.past[0]).toMatchObject({ endedBy: "sign_out", browser: "Safari" });
  });

  it("says that a session was not used for its idle time, from the moment that time was up", async () => {
    const clock = movableClock();
    const h = harness({ clock });
    const person = newcomer(h.login);
    const idle = await h.signIn(person, { headers: PHONE });
    const signedInAt = Date.parse((await listed(h, idle)).items[0]?.createdAt ?? "");
    clock.advance(29 * DAY_MS);
    const desk = await h.signIn(person, { headers: DESK });
    clock.advance(2 * DAY_MS);

    // Nobody has swept yet: the session is past all the same.
    expect(await who(h, idle)).toBeUndefined();
    const expected = {
      endedBy: "expired",
      endedAt: new Date(signedInAt + 30 * DAY_MS).toISOString(),
    };
    const before = await listed(h, desk);
    expect(before.items).toHaveLength(1);
    expect(before.past).toEqual([expect.objectContaining(expected)]);

    const janitor = new Janitor({
      database: testDatabase.database,
      clock,
      logger: pino({ level: "silent" }),
      sessionHistoryMs: 90 * DAY_MS,
    });
    await janitor.sweep();
    expect((await listed(h, desk)).past).toEqual([expect.objectContaining(expected)]);
    // A session that expired cannot be ended again, and never comes back.
    expect((await end(h, desk, before.past[0]?.id ?? "")).status).toBe(404);
    expect(await who(h, idle)).toBeUndefined();
  });

  it("says that the git host stopped vouching for the person, which ended every session they had", async () => {
    const login = createFixtureLogin();
    const h = harness({ login, permissionTtlMs: 0 });
    const person = newcomer(login);
    login.people[person]?.sees.push("secret-skills");
    const desk = await h.signIn(person, { headers: DESK });
    const phone = await h.signIn(person, { headers: PHONE });
    login.revoke(person);
    // The next question to the host as the person finds the credential refused.
    await h.request("/api/v1/mounts/gh/acme/secret-skills", { headers: { cookie: desk } });
    expect(await who(h, desk)).toBeUndefined();
    expect(await who(h, phone)).toBeUndefined();
    const again = await h.signIn(person, { headers: DESK });
    const after = await listed(h, again);
    expect(after.items).toHaveLength(1);
    expect(after.past.map((past) => past.endedBy)).toEqual(["access", "access"]);
  });

  it("is kept for as long as the deployment says, and not at all where it says none", async () => {
    const clock = movableClock();
    const h = harness({ clock, sessionHistoryMs: 7 * DAY_MS });
    const person = newcomer(h.login);
    const desk = await h.signIn(person, { headers: DESK });
    const phone = await h.signIn(person, { headers: PHONE });
    const other = (await listed(h, desk)).items.find((item) => !item.current)?.id ?? "";
    expect((await end(h, desk, other)).status).toBe(200);
    expect(await who(h, phone)).toBeUndefined();
    const kept = await listed(h, desk);
    expect(kept.historyDays).toBe(7);
    expect(kept.past).toHaveLength(1);
    // Past its time it is listed no more, swept or not.
    clock.advance(6 * DAY_MS);
    expect((await listed(h, desk)).past).toHaveLength(1);
    clock.advance(1 * DAY_MS + HOUR_MS);
    expect((await listed(h, desk)).past).toEqual([]);

    const none = harness({ sessionHistoryMs: 0 });
    const forgetful = newcomer(none.login);
    const one = await none.signIn(forgetful, { headers: DESK });
    const two = await none.signIn(forgetful, { headers: PHONE });
    expect(await (await end(none, one, "others")).json()).toEqual({ ended: 1 });
    expect(await who(none, two)).toBeUndefined();
    const nothing = await listed(none, one);
    expect(nothing.historyDays).toBe(0);
    expect(nothing.past).toEqual([]);
    expect(nothing.items).toHaveLength(1);
  });
});

describe("the sessions of a deployment where nobody signs in", () => {
  it("do not exist", async () => {
    const h = createHarness(testDatabase);
    expect((await h.request(SESSIONS)).status).toBe(404);
    expect(
      (await h.request(`${SESSIONS}/others`, { method: "DELETE", headers: { origin: h.origin } }))
        .status,
    ).toBe(404);
  });
});
