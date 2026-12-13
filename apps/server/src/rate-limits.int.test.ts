import { REST_ROUTES } from "@skillcdn/core";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadWebBundle, type WebBundle } from "./http/web.js";
import { parseRateLimits, RATE_LIMIT_DEFAULTS, type RateLimits } from "./limits/limits.js";
import { createFixtureHost } from "./testing/fixture-host.js";
import { createFixtureLogin } from "./testing/fixture-login.js";
import { createHarness, type Harness, type HarnessOptions } from "./testing/harness.js";
import { textOf } from "./testing/tool-text.js";
import { createWebBuild, type WebBuildFixture } from "./testing/web-build.js";

// What one client may ask of a deployment in a time (ADR-0165), through the whole server: who a
// request is counted as, what each bucket counts, and what a request past it is answered.

let testDatabase: TestDatabase;
let build: WebBuildFixture;
let web: WebBundle;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  build = createWebBuild();
  web = await loadWebBundle(build.root, { publicUrl: "https://skills.example" });
});

afterAll(async () => {
  build?.remove();
  await testDatabase?.drop();
});

/** What `RATE_LIMITS` set to this would configure. */
function limits(text: string): RateLimits {
  const parsed = parseRateLimits(text);
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }
  return parsed.value;
}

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

/** A deployment where people sign in, with the limits a test names. */
function harness(text: string, options: HarnessOptions = {}) {
  const login = options.login ?? createFixtureLogin();
  return createHarness(testDatabase, { login, rateLimits: limits(text), ...options });
}

/** Client addresses of the networks reserved for documentation: nobody's. */
const HERE = "203.0.113.7";
const THERE = "203.0.113.8";
const ELSEWHERE = "198.51.100.9";

const BROWSER = { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" };
const MCP_HEADERS = {
  accept: "application/json, text/event-stream",
  "content-type": "application/json",
};
const LIST_TOOLS = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
const SENTENCE = /^Too many requests\. Try again in \d+ seconds?\.$/;
const INDEXED_WITHIN = { timeout: 15_000, interval: 50 };

const json = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

/** The refusal of the REST API: when to ask again, for no cache, in the form of its errors. */
async function expectLimited(response: Response, within: number): Promise<void> {
  expect(response.status).toBe(429);
  const seconds = Number(response.headers.get("retry-after"));
  expect(seconds).toBeGreaterThanOrEqual(1);
  expect(seconds).toBeLessThanOrEqual(within);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({
    error: { code: "request.limited", message: expect.stringMatching(SENTENCE) },
  });
}

/** What the fake render module was given, read back from the page. */
async function inputOf(page: Response): Promise<{ data: Record<string, unknown> }> {
  const html = await page.text();
  const match = /<pre id="input">(.*?)<\/pre>/s.exec(html);
  if (match?.[1] === undefined) {
    throw new Error(`not a rendered page: ${html.slice(0, 200)}`);
  }
  return JSON.parse(match[1]) as { data: Record<string, unknown> };
}

const mountOf = (h: Pick<Harness, "request">, name: string, peer?: string, cookie?: string) =>
  h.request(
    `${REST_ROUTES.mounts}/gh/acme/${name}`,
    cookie === undefined ? undefined : { headers: { cookie } },
    peer === undefined ? {} : { peer },
  );

/** Asks about a repository from an address until its index is ready. */
async function indexed(h: Pick<Harness, "request">, name: string, peer?: string): Promise<void> {
  await expect
    .poll(async () => {
      const response = await mountOf(h, name, peer);
      if (response.status !== 200) {
        return `status ${response.status}`;
      }
      return ((await response.json()) as { index: { status: string } }).index.status;
    }, INDEXED_WITHIN)
    .toBe("ready");
}

describe("a client registering itself", () => {
  const register = (h: Pick<Harness, "request">, peer?: string, headers = {}) =>
    h.request(
      "/oauth/register",
      {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify({
          client_name: "Test client",
          redirect_uris: ["http://127.0.0.1:43110/callback"],
        }),
      },
      peer === undefined ? {} : { peer },
    );

  it("is taken so many times from one address, and again once the time is over", async () => {
    const clock = movableClock();
    const h = harness("register=2/600", { clock });
    expect((await register(h, HERE)).status).toBe(201);
    expect((await register(h, HERE)).status).toBe(201);

    // Past the count: refused in the form the authorization server gives its errors, with when
    // to ask again. A refusal counts nothing, so the time does not start over with it.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const refused = await register(h, HERE);
      expect(refused.status).toBe(429);
      expect(Number(refused.headers.get("retry-after"))).toBeGreaterThanOrEqual(590);
      expect(Number(refused.headers.get("retry-after"))).toBeLessThanOrEqual(600);
      expect(refused.headers.get("cache-control")).toBe("no-store");
      expect(await refused.json()).toEqual({
        error: "temporarily_unavailable",
        error_description: expect.stringMatching(SENTENCE),
      });
    }

    // Another address is another client, and a request nothing places is not limited.
    expect((await register(h, THERE)).status).toBe(201);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      expect((await register(h)).status).toBe(201);
    }

    clock.advance(599_000);
    expect((await register(h, HERE)).status).toBe(429);
    clock.advance(2000);
    expect((await register(h, HERE)).status).toBe(201);
  });

  it("is counted for a whole /64 of IPv6, which one subscriber holds", async () => {
    const h = harness("register=2/600");
    expect((await register(h, "2001:db8:1:2::1")).status).toBe(201);
    expect((await register(h, "2001:db8:1:2:aaaa::9")).status).toBe(201);
    expect((await register(h, "2001:db8:1:2:ffff:ffff:ffff:ffff")).status).toBe(429);
    expect((await register(h, "2001:db8:1:3::1")).status).toBe(201);
  });

  it("is counted for the client a trusted proxy names, and for the peer when the proxy is not trusted", async () => {
    const h = harness("register=1/600", { trustedProxies: ["10.0.0.0/8"] });
    const through = (peer: string, client: string) =>
      register(h, peer, { "x-forwarded-for": client });
    // Two clients behind one proxy are two clients.
    expect((await through("10.0.0.1", "192.0.2.10")).status).toBe(201);
    expect((await through("10.0.0.1", "192.0.2.11")).status).toBe(201);
    expect((await through("10.0.0.1", "192.0.2.10")).status).toBe(429);
    // What a peer nobody trusts says of itself changes nothing: it is counted as the peer.
    expect((await through(ELSEWHERE, "192.0.2.12")).status).toBe(201);
    expect((await through(ELSEWHERE, "192.0.2.13")).status).toBe(429);
  });

  it("is counted when it is named for the first time by its document, before the document is fetched", async () => {
    let fetched = 0;
    const h = harness("register=1/600", {
      fetchClientDocument: async (url) => {
        fetched += 1;
        return {
          body: { client_id: url.href, redirect_uris: ["https://client.example/callback"] },
          maxAgeMs: undefined,
        };
      },
    });
    const named = (document: string) => `https://client.example/limited/${document}.json`;
    const authorize = (document: string, peer: string) =>
      h.request(
        `/oauth/authorize?${new URLSearchParams({
          response_type: "code",
          client_id: named(document),
          code_challenge: "a".repeat(43),
          code_challenge_method: "S256",
          redirect_uri: "https://client.example/callback",
          resource: `${h.origin}/gh/acme/secret-skills`,
        })}`,
        undefined,
        { peer },
      );
    expect((await authorize("one", HERE)).status).toBe(302);
    expect(fetched).toBe(1);
    // A second client nobody has seen: refused, and nothing is fetched for it.
    await expectLimited(await authorize("two", HERE), 600);
    const exchanged = await h.request(
      "/oauth/token",
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: named("three"),
          code: "none",
          code_verifier: "none",
        }).toString(),
      },
      { peer: HERE },
    );
    expect(exchanged.status).toBe(429);
    expect(await exchanged.json()).toEqual({
      error: "temporarily_unavailable",
      error_description: expect.stringMatching(SENTENCE),
    });
    expect(fetched).toBe(1);
    // A client that is known is read as before, and the refused one is nobody's failure:
    // whoever names it next has it fetched.
    expect((await authorize("one", HERE)).status).toBe(302);
    expect((await authorize("two", THERE)).status).toBe(302);
    expect(fetched).toBe(2);
  });

  it("is limited by default, and by nothing where the limits are off", async () => {
    const { count } = RATE_LIMIT_DEFAULTS.register;
    const byDefault = createHarness(testDatabase, { login: createFixtureLogin() });
    for (let attempt = 0; attempt < count; attempt += 1) {
      expect((await register(byDefault, HERE)).status).toBe(201);
    }
    expect((await register(byDefault, HERE)).status).toBe(429);

    const off = harness("off");
    for (let attempt = 0; attempt <= count; attempt += 1) {
      expect((await register(off, HERE)).status).toBe(201);
    }
  });
});

describe("a command asking to connect", () => {
  const begin = (h: Pick<Harness, "request">, peer: string) =>
    h.request(
      REST_ROUTES.connect,
      json({ address: "/gh/acme/secret-skills", agent: "An agent on a laptop" }),
      { peer },
    );

  it("is taken so many times from one address, and refused before anything is kept", async () => {
    const h = harness("connect=2/600");
    expect((await begin(h, HERE)).status).toBe(201);
    expect((await begin(h, HERE)).status).toBe(201);
    await expectLimited(await begin(h, HERE), 600);
    // A body that is nothing is refused the same way: the count comes before it is read.
    await expectLimited(await h.request(REST_ROUTES.connect, json({}), { peer: HERE }), 600);
    expect((await begin(h, THERE)).status).toBe(201);
  });

  it("lets a person look for so many codes that name nothing, each person for themselves", async () => {
    const h = harness("connect-code=2/600");
    const [alice, bob] = [await h.signIn("alice"), await h.signIn("bob")];
    const look = (cookie: string, code: string) =>
      h.request(`${REST_ROUTES.connect}/${code}`, { headers: { cookie } }, { peer: HERE });
    const started = (await (await begin(h, THERE)).json()) as { code: string };

    // A code that names a request is not counted, however often it is read.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      expect((await look(alice, started.code)).status).toBe(200);
    }
    expect((await look(alice, "ABCD-EFGH")).status).toBe(404);
    expect((await look(alice, "not a code")).status).toBe(404);
    // Past the count nothing is looked up for them, whatever the code names.
    await expectLimited(await look(alice, "HJKM-NPQR"), 600);
    await expectLimited(await look(alice, started.code), 600);
    // The person beside them, behind the same address, is another client.
    expect((await look(bob, "ABCD-EFGH")).status).toBe(404);
    expect((await look(bob, started.code)).status).toBe(200);
  });
});

describe("a request about a name nothing is known of", () => {
  it("is refused before the git host is asked, the same for a private repository as for nothing", async () => {
    const host = createFixtureHost();
    const h = harness("discover=1/600", { host });
    // A public repository somebody asked about before is known to everyone.
    await indexed(h, "single-skill");

    expect((await mountOf(h, "nothing-here-1", HERE)).status).toBe(404);
    const asked = host.asked.length;
    const nothing = await mountOf(h, "nothing-here-2", HERE);
    const secret = await mountOf(h, "secret-skills", HERE);
    await expectLimited(nothing.clone(), 600);
    await expectLimited(secret.clone(), 600);
    expect(await secret.json()).toEqual(await nothing.json());
    // Over MCP the address is refused the same way, before it is resolved.
    const agent = await h.request(
      "/gh/acme/secret-skills",
      { method: "POST", headers: MCP_HEADERS, body: LIST_TOOLS },
      { peer: HERE },
    );
    await expectLimited(agent, 600);
    expect(host.asked.length).toBe(asked);

    // What is known is read by a client past its count, and anyone else asks as before.
    expect((await mountOf(h, "single-skill", HERE)).status).toBe(200);
    expect((await mountOf(h, "nothing-here-2", THERE)).status).toBe(404);
    expect((await mountOf(h, "secret-skills", ELSEWHERE)).status).toBe(404);
    // A name that was just found to be nothing is nothing to everyone, the limited included:
    // the host is not asked about it again.
    expect((await mountOf(h, "nothing-here-2", HERE)).status).toBe(404);
  });

  it("is counted for the person who asks, not for the address they share", async () => {
    // Two people nobody else in this file is: what a person was let read stays theirs.
    const login = createFixtureLogin();
    login.people.dana = {
      user: { hostAccountId: "7001", login: "dana", name: undefined },
      sees: ["other-secrets"],
    };
    login.people.eli = {
      user: { hostAccountId: "7002", login: "eli", name: undefined },
      sees: ["secret-skills"],
    };
    const h = harness("discover=1/600", { login });
    const [dana, eli] = [await h.signIn("dana"), await h.signIn("eli")];
    expect((await mountOf(h, "nowhere-a1", HERE, dana)).status).toBe(404);
    await expectLimited(await mountOf(h, "nowhere-a2", HERE, dana), 600);
    // Their own private repository, never read before, is one more name to them.
    await expectLimited(await mountOf(h, "other-secrets", HERE, dana), 600);
    // The person beside them, and whoever is nobody at that address, each have their own.
    expect((await mountOf(h, "secret-skills", HERE, eli)).status).toBe(200);
    await expectLimited(await mountOf(h, "nowhere-b1", HERE, eli), 600);
    expect((await mountOf(h, "nowhere-x1", HERE)).status).toBe(404);
    await expectLimited(await mountOf(h, "nowhere-x2", HERE), 600);
    // What a person was let read stays theirs to read past the count.
    expect((await mountOf(h, "secret-skills", HERE, eli)).status).toBe(200);
  });

  it("is answered by the page with the status, and when to ask again", async () => {
    const h = harness("discover=1/600 search=1/60", { web });
    const page = (path: string) => h.request(path, { headers: BROWSER }, { peer: HERE });
    expect((await page("/gh/acme/no-page-1")).status).toBe(404);
    const repository = await page("/gh/acme/no-page-2");
    expect(repository.status).toBe(429);
    expect(repository.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(Number(repository.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect(repository.headers.get("cache-control")).toBe("no-store");
    const refusal = {
      error: { status: 429, code: "request.limited", message: expect.stringMatching(SENTENCE) },
    };
    expect((await inputOf(repository)).data).toEqual({ mount: refusal });
    const account = await page("/gh/an-account-nobody-asked-about");
    expect(account.status).toBe(429);
    expect((await inputOf(account)).data).toEqual({ owner: refusal });

    expect((await page("/search/alpha")).status).toBe(200);
    const search = await page("/search/beta");
    expect(search.status).toBe(429);
    expect(Number(search.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect(search.headers.get("cache-control")).toBe("no-store");
    expect((await inputOf(search)).data).toMatchObject({ results: refusal });
  });
});

describe("a request that starts an indexing", () => {
  it("is taken so many times from one client, which reads on what is indexed", async () => {
    const host = createFixtureHost("limited-indexing");
    const h = harness("index=1/3600", { host, ttlMs: 0 });
    await indexed(h, "single-skill", HERE);
    const trees = host.calls.getTree;

    // A second repository would be a second indexing: refused over REST, and over MCP by the
    // tool, in a sentence, while the server still says what it is.
    await expectLimited(await mountOf(h, "multi-skill", HERE), 3600);
    const client = await h.connect("/gh/acme/multi-skill", { peer: HERE });
    const browsed = await client.callTool({ name: "browse_repo", arguments: {} });
    expect(browsed.isError).toBe(true);
    expect(textOf(browsed)).toMatch(SENTENCE);
    await client.close();
    await h.snapshots.idle();
    expect(host.calls.getTree).toBe(trees);

    // Indexed for someone else, it is there for the client past its count too.
    await indexed(h, "multi-skill", THERE);
    expect((await mountOf(h, "multi-skill", HERE)).status).toBe(200);

    // A push to what the client reads: the index of the commit before goes on answering it.
    const pushed = host.push();
    const after = await mountOf(h, "single-skill", HERE);
    expect(after.status).toBe(200);
    expect(await after.json()).toMatchObject({ index: { status: "ready" } });
    await h.snapshots.idle();
    expect(host.calls.getTree).toBe(trees + 1);
    // Whoever may start it does, and then it is the pushed commit for everyone.
    await expect
      .poll(async () => {
        const body = (await (await mountOf(h, "single-skill", ELSEWHERE)).json()) as {
          commit: string;
          index: { status: string };
        };
        return `${body.commit} ${body.index.status}`;
      }, INDEXED_WITHIN)
      .toBe(`${pushed} ready`);
  });
});

describe("a search across the packs", () => {
  it("is run so many times for one client, over REST and for an agent at the root", async () => {
    const h = harness("search=2/60");
    const search = (query: string, peer: string) =>
      h.request(`${REST_ROUTES.search}?query=${query}`, undefined, { peer });
    expect((await search("alpha", HERE)).status).toBe(200);
    expect((await search("beta", HERE)).status).toBe(200);
    await expectLimited(await search("gamma", HERE), 60);
    // An answer that is kept is given again without a search, so it counts nothing.
    expect((await search("alpha", HERE)).status).toBe(200);

    const agent = await h.connect("/", { peer: HERE });
    const refused = await agent.callTool({ name: "search_packs", arguments: { query: "delta" } });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toMatch(SENTENCE);
    await agent.close();

    expect((await search("gamma", THERE)).status).toBe(200);
  });
});
