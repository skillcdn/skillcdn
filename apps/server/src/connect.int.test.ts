import {
  CONNECT_SECRET_PREFIX,
  REPO_TOKEN_DEFAULT_DAYS,
  REPO_TOKEN_PREFIX,
  REST_ROUTES,
  restConnectClaimedSchema,
  restConnectStartedSchema,
  restConnectViewSchema,
  restRepoTokensSchema,
} from "@skillcdn/core";
import { deleteExpiredConnectRequests } from "@skillcdn/db";
import {
  createTestDatabase,
  DEV_DATABASE_URL,
  fillConnectRequests,
  type TestDatabase,
} from "@skillcdn/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CONNECT_REQUEST_TTL_MS,
  MAX_WAITING_CONNECT_REQUESTS,
  MAX_WAITING_CONNECT_REQUESTS_PER_ADDRESS,
} from "./auth/connections.js";
import { MAX_REPO_TOKENS_PER_USER } from "./auth/repo-tokens.js";
import { movableClock } from "./testing/clock.js";
import { createFixtureLogin } from "./testing/fixture-login.js";
import { createHarness, type Harness, type HarnessOptions } from "./testing/harness.js";
import { newcomer, OTHER, SECRET } from "./testing/people.js";
import { codeOf, fromPage, get, jsonPost, mcp } from "./testing/requests.js";
import { inWaves } from "./testing/waves.js";

// A command connecting with a code a person approves (docs/specs/permissions.md, ADR-0059).

let testDatabase: TestDatabase;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});

afterAll(async () => {
  await testDatabase?.drop();
});

function harness(options: HarnessOptions = {}) {
  const login = options.login ?? createFixtureLogin();
  return { login, ...createHarness(testDatabase, { login, ...options }) };
}

const CONNECT = REST_ROUTES.connect;
const DAY_MS = 86_400_000;
const CODE = /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;

/** What the command sends to begin: as nobody, from nowhere in particular. */
const begin = (h: Pick<Harness, "request">, body: unknown) => h.request(CONNECT, jsonPost(body));

async function started(
  h: Pick<Harness, "request">,
  address = SECRET,
  agent = "Claude Code on a laptop",
) {
  const response = await begin(h, { address, agent });
  expect(response.status).toBe(201);
  return restConnectStartedSchema.parse(await response.json());
}

const decide = (
  h: Pick<Harness, "request" | "origin">,
  cookie: string | undefined,
  code: string,
  body: unknown,
  origin?: string | null,
) => fromPage(h, cookie, "POST", `${CONNECT}/${code}/decision`, body, origin);

const look = (h: Pick<Harness, "request">, cookie: string | undefined, code: string) =>
  get(h, `${CONNECT}/${code}`, cookie);
const viewOf = async (response: Promise<Response>) =>
  restConnectViewSchema.parse(await (await response).json());

const claim = (h: Pick<Harness, "request">, secret: unknown) =>
  h.request(`${CONNECT}/claim`, jsonPost({ secret }));

const tokensOf = async (h: Pick<Harness, "request">, cookie: string) =>
  restRepoTokensSchema.parse(await (await get(h, `${REST_ROUTES.me}/tokens`, cookie)).json());

describe("beginning a connection", () => {
  it("gives the command a code for the person and a secret for itself, and asks nothing about the repository", async () => {
    const h = harness();
    const response = await begin(h, {
      address: "/gh/Acme/Secret-Skills",
      agent: "  Codex on ci-7  ",
    });
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = restConnectStartedSchema.parse(await response.json());
    expect(body.code).toMatch(CODE);
    expect(body.url).toBe(`${h.origin}/connect/${body.code}`);
    expect(body.secret).toMatch(new RegExp(`^${CONNECT_SECRET_PREFIX}[\\w-]{40,}$`));
    expect(body.intervalSeconds).toBeGreaterThan(0);
    expect(Date.parse(body.expiresAt) - Date.now()).toBeLessThanOrEqual(CONNECT_REQUEST_TTL_MS);
    // A name that is nothing begins a connection like any other: nobody learns anything here.
    const nothing = await begin(h, { address: "/gh/acme/nothing-by-this-name", agent: "An agent" });
    expect(nothing.status).toBe(201);
    expect(h.login.calls.visibleRepository).toBe(0);
    expect(JSON.stringify(h.logs)).not.toContain(body.secret);
  });

  it("refuses what is not a repository and what the command calls itself", async () => {
    const h = harness();
    const good = { address: SECRET, agent: "An agent" };
    for (const body of [
      undefined,
      {},
      { ...good, address: "" },
      { ...good, address: "/gh/acme" },
      { ...good, address: "local/packs/acme" },
      { ...good, agent: "" },
      { ...good, agent: "   " },
      { ...good, agent: "x".repeat(81) },
      { ...good, agent: `C${String.fromCodePoint(0x202e)}I` },
      { ...good, agent: 7 },
    ]) {
      const response = await begin(h, body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(await codeOf(response)).toBe("connect.invalid");
    }
    for (const address of [`${SECRET}@main`, `${SECRET}/skills`]) {
      const response = await begin(h, { ...good, address });
      expect(response.status).toBe(400);
      expect(await codeOf(response)).toBe("token.not_a_repository");
    }
    // A repository is read and changed by a push: a command asks to read it, and nothing else.
    const publishing = await begin(h, { ...good, may: "publish" });
    expect(publishing.status).toBe(400);
    expect(await codeOf(publishing)).toBe("connect.not_published");
    expect((await begin(h, { ...good, may: "read" })).status).toBe(201);
  });

  it("is refused, with when to come back, while as many wait as a deployment holds", async () => {
    // At a time of its own, long past for every other request of this file.
    const clock = movableClock();
    clock.advance(30 * DAY_MS);
    const h = harness({ clock });
    const now = clock.now();
    const expiresAt = new Date(now.getTime() + CONNECT_REQUEST_TTL_MS);
    await fillConnectRequests(testDatabase.database, MAX_WAITING_CONNECT_REQUESTS - 1, {
      now,
      expiresAt,
    });
    try {
      const last = await started(h);
      const refused = await begin(h, { address: SECRET, agent: "An agent" });
      expect(refused.status).toBe(503);
      expect(refused.headers.get("retry-after")).toBe("60");
      expect(await codeOf(refused)).toBe("connect.busy");
      // Whoever waits is not put out by those who come after.
      expect(await (await claim(h, last.secret)).json()).toMatchObject({ status: "pending" });
      // A request whose time is up holds no place.
      clock.advance(CONNECT_REQUEST_TTL_MS + 1000);
      await started(h);
    } finally {
      await deleteExpiredConnectRequests(testDatabase.database, clock.now());
    }
  });

  it("leaves one address a share of the places, and says so to whoever asks past it", async () => {
    // At a time of its own, long past for every other request of this file.
    const clock = movableClock();
    clock.advance(60 * DAY_MS);
    const h = harness({ clock });
    const now = clock.now();
    const expiresAt = new Date(now.getTime() + CONNECT_REQUEST_TTL_MS);
    const from = (peer: string) =>
      h.request(CONNECT, jsonPost({ address: SECRET, agent: "An agent" }), { peer });
    // One short of the share wait already, from one address of an IPv6 network.
    await fillConnectRequests(testDatabase.database, MAX_WAITING_CONNECT_REQUESTS_PER_ADDRESS - 1, {
      now,
      expiresAt,
      fromAddress: "2001:db8::1",
    });
    try {
      // The addresses of a /64 are one holder's, so they share.
      const last = await from("2001:db8::2");
      expect(last.status).toBe(201);
      const { secret } = restConnectStartedSchema.parse(await last.json());
      const refused = await from("2001:db8::3");
      expect(refused.status).toBe(429);
      expect(refused.headers.get("retry-after")).toBe("60");
      expect(await codeOf(refused)).toBe("connect.limit");
      // The places that are left are for everyone else, and whoever waits keeps theirs.
      expect((await from("2001:db8:0:1::3")).status).toBe(201);
      expect((await from("203.0.113.7")).status).toBe(201);
      expect((await begin(h, { address: SECRET, agent: "An agent" })).status).toBe(201);
      expect(await (await claim(h, secret)).json()).toMatchObject({ status: "pending" });
      // A request whose time is up holds no place of its address either.
      clock.advance(CONNECT_REQUEST_TTL_MS + 1000);
      expect((await from("2001:db8::3")).status).toBe(201);
    } finally {
      clock.advance(CONNECT_REQUEST_TTL_MS + 1000);
      await deleteExpiredConnectRequests(testDatabase.database, clock.now());
    }
  });

  it("does not exist on a deployment where nobody signs in", async () => {
    const h = createHarness(testDatabase);
    expect((await begin(h, { address: SECRET, agent: "An agent" })).status).toBe(404);
    expect((await claim(h, "scdn_cx_nothing")).status).toBe(404);
  });
});

describe("looking at what asks to connect", () => {
  it("is for a person signed in, under the code however they typed it", async () => {
    const h = harness();
    const { code } = await started(h);
    expect((await look(h, undefined, code)).status).toBe(401);
    const person = newcomer(h.login);
    const cookie = await h.signIn(person);
    for (const typed of [code, code.toLowerCase(), code.replace("-", "")]) {
      const response = await look(h, cookie, typed);
      expect(response.status, typed).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const view = restConnectViewSchema.parse(await response.json());
      expect(view).toMatchObject({
        code,
        agent: "Claude Code on a laptop",
        address: SECRET,
        approved: false,
        visible: true,
        installUrl: expect.stringContaining("https://"),
      });
      expect(view.user.login).toBe(person);
    }
    // One that cannot open the repository is told so, in the same words as for a name that is nothing.
    const outsider = await h.signIn(newcomer(h.login, []));
    expect((await viewOf(look(h, outsider, code))).visible).toBe(false);
    const nothing = await started(h, "/gh/acme/nothing-by-this-name");
    expect((await viewOf(look(h, cookie, nothing.code))).visible).toBe(false);
  });

  it("finds nothing under a code that is not one, is unknown, or whose time is up", async () => {
    const clock = movableClock();
    const h = harness({ clock });
    const cookie = await h.signIn(newcomer(h.login));
    const { code, secret } = await started(h);
    for (const wrong of ["ABCD", "ABCD-EFG0", "ZZZZ-ZZZZ"]) {
      const response = await look(h, cookie, wrong);
      expect(response.status, wrong).toBe(404);
      expect(await codeOf(response)).toBe("connect.not_found");
    }
    // A person has fifteen minutes: one who comes back after fourteen still finds it.
    clock.advance(14 * 60_000);
    expect((await look(h, cookie, code)).status).toBe(200);
    clock.advance(CONNECT_REQUEST_TTL_MS - 14 * 60_000 + 1000);
    expect((await look(h, cookie, code)).status).toBe(404);
    expect((await claim(h, secret)).status).toBe(404);
  });

  it("says when the request was made, where it came from and what sent it, and whether that is where the browser is", async () => {
    const proxy = "10.1.2.3";
    const h = harness({
      trustedProxies: ["10.0.0.0/8"],
      clientCountryHeader: "x-country",
      clientRegionHeader: "x-region",
      clientCityHeader: "x-city",
    });
    const cookie = await h.signIn(newcomer(h.login));
    const begun = await h.request(
      CONNECT,
      jsonPost(
        { address: SECRET, agent: "An agent on a server" },
        {
          "user-agent": "skillcdn-cli/0.7.0 (node 22.11.0; linux)",
          "x-forwarded-for": "203.0.113.7",
          "x-country": "kr",
          "x-region": "Seoul",
          "x-city": "Gangnam-gu",
        },
      ),
      { peer: proxy },
    );
    expect(begun.status).toBe(201);
    const { code, expiresAt } = restConnectStartedSchema.parse(await begun.json());
    /** What a browser at `address` is shown; one whose address nobody knows when it is left out. */
    const viewFrom = (address: string | undefined) =>
      viewOf(
        h.request(
          `${CONNECT}/${code}`,
          { headers: { cookie, ...(address === undefined ? {} : { "x-forwarded-for": address }) } },
          address === undefined ? undefined : { peer: proxy },
        ),
      );
    const same = await viewFrom("203.0.113.7");
    expect(same).toMatchObject({
      expiresAt,
      from: { address: "203.0.113.7", country: "KR", region: "Seoul", city: "Gangnam-gu" },
      command: { version: "0.7.0", platform: "Linux" },
      sameAddress: true,
    });
    expect(Date.parse(same.expiresAt) - Date.parse(same.createdAt)).toBe(CONNECT_REQUEST_TTL_MS);
    // Approved from elsewhere, which a person does who ran the command on another machine.
    expect((await viewFrom("198.51.100.20")).sameAddress).toBe(false);
    // A browser whose address is not known is told neither.
    expect((await viewFrom(undefined)).sameAddress).toBeNull();
  });

  it("says nothing of where a request came from when that is not known, and believes a place from the proxy alone", async () => {
    const h = harness({
      trustedProxies: ["10.0.0.0/8"],
      clientCountryHeader: "x-country",
      clientCityHeader: "x-city",
    });
    const cookie = await h.signIn(newcomer(h.login));
    const nowhere = { address: null, country: null, region: null, city: null };
    // No address on the socket, and nothing that calls itself the command.
    const { code } = await started(h);
    const unknown = await viewOf(
      h.request(`${CONNECT}/${code}`, { headers: { cookie } }, { peer: "203.0.113.7" }),
    );
    expect(unknown).toMatchObject({ from: nowhere, command: null, sameAddress: null });

    // Straight to the server, with the headers a proxy would have set and a user agent of its own.
    const direct = await h.request(
      CONNECT,
      jsonPost(
        { address: SECRET, agent: "An agent" },
        {
          "user-agent": `<script>${"x".repeat(600)}`,
          "x-forwarded-for": "203.0.113.7",
          "x-country": "KR",
          "x-city": "Seoul",
        },
      ),
      { peer: "198.51.100.99" },
    );
    const view = await viewOf(
      h.request(
        `${CONNECT}/${restConnectStartedSchema.parse(await direct.json()).code}`,
        { headers: { cookie } },
        { peer: "198.51.100.99" },
      ),
    );
    expect(view).toMatchObject({
      from: { ...nowhere, address: "198.51.100.99" },
      command: null,
      sameAddress: true,
    });
    expect(JSON.stringify(view)).not.toContain("script");
  });
});

describe("deciding", () => {
  it("takes a yes or a no from the person signed in, on the deployment's own pages", async () => {
    const h = harness();
    const cookie = await h.signIn(newcomer(h.login));
    const { code, secret } = await started(h);
    expect((await decide(h, cookie, code, { approve: true }, null)).status).toBe(403);
    expect(
      (await decide(h, cookie, code, { approve: true }, "https://elsewhere.example")).status,
    ).toBe(403);
    expect((await decide(h, undefined, code, { approve: true })).status).toBe(401);
    for (const body of [
      undefined,
      {},
      { approve: "yes" },
      { approve: true, label: "" },
      { approve: true, expiresInDays: 0 },
    ]) {
      const response = await decide(h, cookie, code, body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(await codeOf(response)).toBe("connect.invalid");
    }
    // Meanwhile the command waits.
    expect(await (await claim(h, secret)).json()).toMatchObject({ status: "pending" });

    const declined = await decide(h, cookie, code, { approve: false });
    expect(declined.status).toBe(200);
    expect(await declined.json()).toEqual({ status: "denied" });
    // A no spends the code: there is nothing under it for anyone, the command included.
    expect((await look(h, cookie, code)).status).toBe(404);
    expect((await decide(h, cookie, code, { approve: true })).status).toBe(404);
    expect((await claim(h, secret)).status).toBe(404);
  });

  it("approves only a private repository the person can open", async () => {
    const h = harness();
    const bob = await h.signIn(newcomer(h.login, ["secret-skills"]));
    const hidden = await started(h, OTHER);
    const refused = await decide(h, bob, hidden.code, { approve: true });
    expect(refused.status).toBe(404);
    expect(await codeOf(refused)).toBe("mount.repo_not_found");
    // Refused, not spent: someone who can open it may still approve it.
    const alice = await h.signIn(newcomer(h.login));
    expect(await (await decide(h, alice, hidden.code, { approve: true })).json()).toEqual({
      status: "approved",
    });

    // What everyone reads needs no connection, and the code is spent saying so.
    const open = await started(h, "/gh/acme/multi-skill");
    const pointless = await decide(h, alice, open.code, { approve: true });
    expect(pointless.status).toBe(400);
    expect(await codeOf(pointless)).toBe("token.public_repository");
    expect((await claim(h, open.secret)).status).toBe(404);

    // Approved once: the view says so, and a second answer finds nothing to decide.
    expect((await viewOf(look(h, alice, hidden.code))).approved).toBe(true);
    expect((await decide(h, alice, hidden.code, { approve: true })).status).toBe(404);
    expect((await decide(h, alice, hidden.code, { approve: false })).status).toBe(404);
  });

  it("is not answered while the git host cannot say whether the repository is theirs", async () => {
    const login = createFixtureLogin();
    const h = harness({ login, permissionTtlMs: 0 });
    const cookie = await h.signIn(newcomer(h.login));
    const { code, secret } = await started(h);
    login.unreachable(true);
    expect((await decide(h, cookie, code, { approve: true })).status).toBe(503);
    login.unreachable(false);
    expect(await (await claim(h, secret)).json()).toMatchObject({ status: "pending" });
  });
});

describe("claiming", () => {
  it("hands the command a token for the repository, once, that reads as the person who approved", async () => {
    const h = harness();
    const cookie = await h.signIn(newcomer(h.login));
    const { code, secret } = await started(h, SECRET, "Codex on ci-7");
    for (const wrong of [undefined, "", "x".repeat(300), "scdn_cx_nothing"]) {
      const response = await claim(h, wrong);
      expect(response.status, String(wrong)).toBe(wrong === "scdn_cx_nothing" ? 404 : 400);
    }
    expect(await (await claim(h, secret)).json()).toMatchObject({ status: "pending" });

    expect(await (await decide(h, cookie, code, { approve: true })).json()).toEqual({
      status: "approved",
    });
    const before = Date.now();
    const response = await claim(h, secret);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const claimed = restConnectClaimedSchema.parse(await response.json());
    if (claimed.status !== "connected") {
      throw new Error("the claim was approved");
    }
    expect(claimed.token).toMatch(new RegExp(`^${REPO_TOKEN_PREFIX}[\\w-]{40,}$`));
    // Named after the command, good for the pages' default lifetime, as nothing else was said.
    expect(claimed.item).toMatchObject({
      address: SECRET,
      label: "Codex on ci-7",
      lastUsedAt: null,
    });
    expect(Date.parse(claimed.item.expiresAt ?? "") - Date.parse(claimed.item.createdAt)).toBe(
      REPO_TOKEN_DEFAULT_DAYS * DAY_MS,
    );
    expect(Date.parse(claimed.item.createdAt)).toBeGreaterThanOrEqual(before - 1000);

    // The token is the person's, listed with theirs, and reads the repository as they do.
    expect((await tokensOf(h, cookie)).items).toEqual([claimed.item]);
    expect((await mcp(h, SECRET, claimed.token)).status).toBe(200);
    expect((await mcp(h, OTHER, claimed.token)).status).toBe(401);
    expect((await mcp(h, SECRET)).status).toBe(401);
    expect(JSON.stringify(h.logs)).not.toContain(claimed.token);
    expect(JSON.stringify(h.logs)).not.toContain(secret);

    // Handed over once: the code and the secret are spent.
    expect((await claim(h, secret)).status).toBe(404);
    expect((await look(h, cookie, code)).status).toBe(404);
  });

  it("makes one token, however many claims arrive at once", async () => {
    const h = harness();
    const cookie = await h.signIn(newcomer(h.login));
    const { code, secret } = await started(h);
    await decide(h, cookie, code, { approve: true });
    const claims = await Promise.all(Array.from({ length: 4 }, () => claim(h, secret)));
    expect(claims.map(({ status }) => status).sort()).toEqual([200, 404, 404, 404]);
    expect((await tokensOf(h, cookie)).items).toHaveLength(1);
  });

  it("makes none for a person who holds as many as one may", async () => {
    const h = harness();
    const cookie = await h.signIn(newcomer(h.login));
    const { code, secret } = await started(h);
    await decide(h, cookie, code, { approve: true });
    const body = { address: SECRET, label: "The nightly job", expiresInDays: 30 };
    await inWaves(MAX_REPO_TOKENS_PER_USER, () =>
      fromPage(h, cookie, "POST", `${REST_ROUTES.me}/tokens`, body),
    );
    const full = await claim(h, secret);
    expect(full.status).toBe(409);
    expect(await codeOf(full)).toBe("token.limit");
    expect((await tokensOf(h, cookie)).items).toHaveLength(MAX_REPO_TOKENS_PER_USER);
  });

  it("names and times the token as the person chose", async () => {
    const h = harness();
    const cookie = await h.signIn(newcomer(h.login));
    const { code, secret } = await started(h);
    await decide(h, cookie, code, { approve: true, label: "  The laptop  ", expiresInDays: 7 });
    const claimed = restConnectClaimedSchema.parse(await (await claim(h, secret)).json());
    expect(claimed).toMatchObject({ status: "connected", item: { label: "The laptop" } });
    if (claimed.status === "connected") {
      expect(Date.parse(claimed.item.expiresAt ?? "") - Date.parse(claimed.item.createdAt)).toBe(
        7 * DAY_MS,
      );
    }
  });

  it("waits for the git host when it cannot be asked, and ends when the person lost the repository", async () => {
    const login = createFixtureLogin();
    const h = harness({ login, permissionTtlMs: 0 });
    const person = newcomer(h.login, ["secret-skills"]);
    const cookie = await h.signIn(person);
    const { code, secret } = await started(h);
    await decide(h, cookie, code, { approve: true });

    login.unreachable(true);
    const down = await claim(h, secret);
    expect(down.status).toBe(503);
    login.unreachable(false);
    // Nothing was spent by a host that did not answer: the next claim is answered.
    const again = await claim(h, secret);
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ status: "connected" });

    // Approved, then taken away at the host before the command claimed: nothing is handed over.
    const second = await started(h);
    await decide(h, cookie, second.code, { approve: true });
    login.people[person]?.sees.splice(0);
    const lost = await claim(h, second.secret);
    expect(lost.status).toBe(404);
    expect(await codeOf(lost)).toBe("mount.repo_not_found");
    expect((await claim(h, second.secret)).status).toBe(404);
  });
});
