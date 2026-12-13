import { createServer } from "node:net";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "./config/config.js";
import { loadWebBundle, type WebBundle } from "./http/web.js";
import { parseRateLimits, type RateLimits } from "./limits/limits.js";
import { startApi } from "./roles/api.js";
import { createHarness } from "./testing/harness.js";
import { createWebBuild, type WebBuildFixture } from "./testing/web-build.js";

// Where the admin API answers, and what a token that is not the operator's is answered
// (ADR-0169): on a port of its own the listener everyone reaches holds nothing of it, and wrong
// tokens are counted for their client address and refused past the count.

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

const TOKEN = "an-admin-token-that-is-long-enough-to-pass";
const WRONG = "another-token-that-is-just-as-long-as-that";
const authorized = { authorization: `Bearer ${TOKEN}` };
const guessing = { authorization: `Bearer ${WRONG}` };

/** Client addresses of the networks reserved for documentation: nobody's. */
const HERE = "203.0.113.31";
const THERE = "203.0.113.32";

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

/** What a response says, without what differs from one request to the next. */
async function said(response: Response) {
  const headers = Object.fromEntries(response.headers);
  delete headers["x-request-id"];
  return { status: response.status, headers, body: await response.text() };
}

/** A port of this machine nothing listens on right now. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

describe("the admin API on a port of its own", () => {
  it("is nothing on the listener everyone reaches, with the operator's token and without", async () => {
    const h = createHarness(testDatabase, { adminToken: TOKEN, adminPort: 11187 });
    for (const init of [{}, { headers: authorized }, { headers: guessing }]) {
      for (const [admin, unknown] of [
        ["/admin/v1/repositories", "/nothing/v1/repositories"],
        ["/admin/v1", "/nothing/v1"],
        ["/admin/v1/pack-tokens", "/nothing/v1/pack-tokens"],
      ] as const) {
        const answer = await said(await h.request(admin, init, { peer: HERE }));
        expect(answer).toEqual(await said(await h.request(unknown, init, { peer: HERE })));
        expect(answer.status).toBe(404);
        expect(answer.headers["www-authenticate"]).toBeUndefined();
      }
    }
    // A request that changes something is as much nothing as one that reads.
    const put = await h.request(
      "/admin/v1/repositories/blocked/gh/acme/skills",
      { method: "PUT", headers: authorized },
      { peer: HERE },
    );
    expect(put.status).toBe(404);
    expect(await h.lists.all("blocked")).toEqual([]);
    // Nothing was compared there, so nothing was counted: the operator's own listener answers.
    expect(h.logs.filter((line) => line.level === 40)).toEqual([]);
  });

  it("is a page that is not there for a browser, like any path that is nothing", async () => {
    const h = createHarness(testDatabase, { adminToken: TOKEN, adminPort: 11187, web });
    const browser = { accept: "text/html", ...authorized };
    const answer = await said(await h.request("/admin/v1/repositories", { headers: browser }));
    expect(answer.status).toBe(404);
    expect(answer.headers["content-type"]).toContain("text/html");
    const unknown = await said(await h.request("/nothing/v1/repositories", { headers: browser }));
    expect({ ...answer, body: "" }).toEqual({ ...unknown, body: "" });
  });

  it("answers the operator on their own listener, and nothing else is there", async () => {
    const h = createHarness(testDatabase, { adminToken: TOKEN, adminPort: 11187 });
    const listed = await h.operatorRequest("/admin/v1/repositories", { headers: authorized });
    expect(listed.status).toBe(200);
    expect(listed.headers.get("cache-control")).toBe("no-store");
    expect(listed.headers.get("x-request-id")).toBeTruthy();
    expect(await listed.json()).toEqual({ items: [] });

    const refused = await h.operatorRequest("/admin/v1/repositories");
    expect(refused.status).toBe(401);
    expect(refused.headers.get("www-authenticate")).toBe('Bearer realm="admin"');
    expect(await refused.json()).toMatchObject({ error: { code: "admin.unauthorized" } });

    // What a visitor needs is on the other listener: a probe, a page, an address, the REST API.
    for (const path of ["/", "/healthz", "/readyz", "/gh/acme/skills", "/api/v1/featured"]) {
      const response = await h.operatorRequest(path, { headers: authorized });
      expect(response.status, path).toBe(404);
      expect(await response.json()).toEqual({
        error: { code: "not_found", message: "There is nothing at this path." },
      });
    }
    // The listener everyone reaches goes on answering what it answered.
    expect((await h.request("/healthz")).status).toBe(200);
  });

  it("is one listener without a port of its own, as before", async () => {
    const h = createHarness(testDatabase, { adminToken: TOKEN });
    expect(h.operator).toBeUndefined();
    expect((await h.request("/admin/v1/repositories", { headers: authorized })).status).toBe(200);
    expect((await h.request("/admin/v1/repositories")).status).toBe(401);
    // A port without a token opens nothing: there is no admin API to answer there.
    const tokenless = createHarness(testDatabase, { adminPort: 11187 });
    expect(tokenless.operator).toBeUndefined();
    expect((await tokenless.request("/admin/v1/repositories")).status).toBe(404);
  });
});

describe("a token that is not the operator's", () => {
  it("is refused ten times, and the eleventh request is told to wait", async () => {
    const h = createHarness(testDatabase, { adminToken: TOKEN, adminPort: 11187 });
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      const response = await h.operatorRequest(
        "/admin/v1/repositories",
        { headers: { authorization: `Bearer ${WRONG}-${attempt}` } },
        { peer: HERE },
      );
      expect(response.status, `attempt ${attempt}`).toBe(401);
    }
    const eleventh = await h.operatorRequest(
      "/admin/v1/repositories",
      { headers: guessing },
      { peer: HERE },
    );
    expect(eleventh.status).toBe(429);
    const wait = Number(eleventh.headers.get("retry-after"));
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(600);
    expect(eleventh.headers.get("cache-control")).toBe("no-store");
    expect(await eleventh.json()).toMatchObject({ error: { code: "request.limited" } });
  });

  it("is counted for its address, a missing one with it, and the right token waits as well", async () => {
    const clock = movableClock();
    const h = createHarness(testDatabase, {
      adminToken: TOKEN,
      adminPort: 11187,
      rateLimits: limits("operator=3/60"),
      clock,
    });
    const ask = (headers: Record<string, string>, peer: string, path = "/admin/v1/repositories") =>
      h.operatorRequest(path, { headers }, { peer });

    expect((await ask(guessing, HERE)).status).toBe(401);
    // The right token is taken and resets nothing.
    expect((await ask(authorized, HERE)).status).toBe(200);
    expect((await ask({}, HERE)).status).toBe(401);
    expect((await ask({ authorization: "Basic b3BlcmF0b3I6c2VjcmV0" }, HERE)).status).toBe(401);

    // Past the count nothing is compared: the right token is refused like any other, at every
    // path of the admin API, and a refusal counts nothing, so the time does not move.
    const first = await ask(authorized, HERE);
    expect(first.status).toBe(429);
    expect(Number(first.headers.get("retry-after"))).toBeLessThanOrEqual(60);
    clock.advance(30_000);
    const second = await ask(authorized, HERE, "/admin/v1/usage");
    expect(second.status).toBe(429);
    expect(Number(second.headers.get("retry-after"))).toBeLessThanOrEqual(30);
    expect((await ask(guessing, HERE)).status).toBe(429);
    // Another address is another client.
    expect((await ask(authorized, THERE)).status).toBe(200);

    clock.advance(31_000);
    expect((await ask(authorized, HERE)).status).toBe(200);
    expect((await ask(guessing, HERE)).status).toBe(401);
  });

  it("is bounded on the one listener too, and not at all where the bucket is off", async () => {
    const one = createHarness(testDatabase, {
      adminToken: TOKEN,
      rateLimits: limits("operator=2/60"),
    });
    const ask = (h: typeof one, headers: Record<string, string>) =>
      h.request("/admin/v1/repositories", { headers }, { peer: HERE });
    expect((await ask(one, guessing)).status).toBe(401);
    expect((await ask(one, guessing)).status).toBe(401);
    expect((await ask(one, authorized)).status).toBe(429);
    // What else the address asks of that listener is not the admin API's to refuse.
    expect((await one.request("/healthz", {}, { peer: HERE })).status).toBe(200);

    const off = createHarness(testDatabase, {
      adminToken: TOKEN,
      rateLimits: limits("operator=off"),
    });
    for (let attempt = 0; attempt < 12; attempt += 1) {
      expect((await ask(off, guessing)).status).toBe(401);
    }
    expect((await ask(off, authorized)).status).toBe(200);
  });

  it("leaves a warning that says where from and never what was presented", async () => {
    const h = createHarness(testDatabase, { adminToken: TOKEN, adminPort: 11187 });
    await h.operatorRequest(
      "/admin/v1/pack-tokens?token=in-the-query",
      { method: "POST", headers: guessing },
      { peer: HERE },
    );
    await h.operatorRequest("/admin/v1/usage", {}, { peer: THERE });
    const warnings = h.logs.filter((line) => line.level === 40);
    expect(warnings).toMatchObject([
      {
        msg: "a request to the admin API without the operator's token",
        clientAddress: HERE,
        method: "POST",
        path: "/admin/v1/pack-tokens",
        credential: "wrong",
      },
      { clientAddress: THERE, method: "GET", path: "/admin/v1/usage", credential: "none" },
    ]);
    expect(warnings[0]?.requestId).toBeTruthy();
    const written = JSON.stringify(h.logs);
    expect(written).not.toContain(WRONG);
    expect(written).not.toContain(WRONG.slice(0, 8));
    expect(written).not.toContain("in-the-query");
    expect(written).not.toContain(TOKEN);
  });
});

describe("the api role", () => {
  it("opens the two listeners, each with its own answers, and closes both", async () => {
    const [main, operator] = [await freePort(), await freePort()];
    const api = await startApi(
      loadConfig(
        {
          DATABASE_URL: testDatabase.connectionString,
          HOST: "127.0.0.1",
          PORT: String(main),
          ADMIN_PORT: String(operator),
          ADMIN_TOKEN: TOKEN,
          USAGE_STATS: "false",
        },
        () => {
          throw new Error("no file expected");
        },
      ),
      pino({ level: "silent" }),
    );
    try {
      expect(api.ports).toEqual({ main, operator });
      const ready = await fetch(`http://127.0.0.1:${main}/readyz`);
      expect(await ready.json()).toEqual({ status: "ready" });
      const visitor = await fetch(`http://127.0.0.1:${main}/admin/v1/repositories`, {
        headers: authorized,
      });
      expect(visitor.status).toBe(404);
      expect(await visitor.json()).toMatchObject({ error: { code: "not_found" } });

      const listed = await fetch(`http://127.0.0.1:${operator}/admin/v1/repositories`, {
        headers: authorized,
      });
      expect(listed.status).toBe(200);
      expect(await listed.json()).toEqual({ items: [] });
      expect((await fetch(`http://127.0.0.1:${operator}/admin/v1/repositories`)).status).toBe(401);
      expect((await fetch(`http://127.0.0.1:${operator}/readyz`)).status).toBe(404);
    } finally {
      await api.shutdown("test");
    }
    await expect(fetch(`http://127.0.0.1:${main}/healthz`)).rejects.toThrow();
    await expect(fetch(`http://127.0.0.1:${operator}/admin/v1/repositories`)).rejects.toThrow();
  });

  it("opens one listener where the admin API has no port of its own", async () => {
    const main = await freePort();
    const api = await startApi(
      loadConfig(
        {
          DATABASE_URL: testDatabase.connectionString,
          HOST: "127.0.0.1",
          PORT: String(main),
          ADMIN_TOKEN: TOKEN,
          USAGE_STATS: "false",
        },
        () => {
          throw new Error("no file expected");
        },
      ),
      pino({ level: "silent" }),
    );
    try {
      expect(api.ports).toEqual({ main, operator: undefined });
      const listed = await fetch(`http://127.0.0.1:${main}/admin/v1/repositories`, {
        headers: authorized,
      });
      expect(listed.status).toBe(200);
    } finally {
      await api.shutdown("test");
    }
  });
});
