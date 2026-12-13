import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findRepoByAlias } from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadWebBundle, type WebBundle } from "./http/web.js";
import { createFixtureHost } from "./testing/fixture-host.js";
import { createFixtureLogin } from "./testing/fixture-login.js";
import { createHarness, type Harness, type HarnessOptions } from "./testing/harness.js";
import { createWebBuild, type WebBuildFixture } from "./testing/web-build.js";

// What a browser may be used for (ADR-0177). A deployment with a git host serves what anyone
// may read: a page of any origin reads it, and it answers under any name, as it always did. An
// installation without one serves the people of a network of its own, where a browser is on
// the network too: no page of another origin reads it unless its origin is listed, and it
// answers only under a name of its own, so that a page whose host name is made to resolve to
// it is not answered as a page of its own.

const BROWSER = { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" };
/** A page somewhere else, open in a browser on the installation's network. */
const ELSEWHERE = "https://pages.example";
/** A browser client of another origin that the installation lets read. */
const LISTED = "http://desk.example:8080";
const TIDES = "/local/harbor/tides";
/** The pack of a directory of its own, which only the test of a refused name serves. */
const MOORINGS = "/local/quay/moorings";
const CORS_HEADERS = [
  "access-control-allow-origin",
  "access-control-allow-methods",
  "access-control-allow-headers",
  "access-control-allow-credentials",
  "access-control-expose-headers",
  "access-control-max-age",
];
const LIST_TOOLS = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });

let testDatabase: TestDatabase;
let root: string;
let quay: string;
let build: WebBuildFixture;
let web: WebBundle;
let hostlessWeb: WebBundle;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  build = createWebBuild();
  web = await loadWebBundle(build.root, { publicUrl: undefined, tags: {} });
  hostlessWeb = await loadWebBundle(build.root, {
    publicUrl: undefined,
    tags: { landingSections: [], gitHost: false, packs: "public" },
  });
  root = mkdtempSync(join(tmpdir(), "skillcdn-browser-rules-"));
  quay = mkdtempSync(join(tmpdir(), "skillcdn-browser-rules-quay-"));
  for (const [directory, owner, name, title] of [
    [root, "harbor", "tides", "Tides"],
    [quay, "quay", "moorings", "Moorings"],
  ] as const) {
    const pack = join(directory, owner, name);
    mkdirSync(join(pack, "docs"), { recursive: true });
    writeFileSync(
      join(pack, "SKILLCDN.md"),
      `---\nname: ${title}\ndescription: ${title} of the harbor, kept by the harbor office as a pack of documents for its crews.\ndocuments:\n  - docs\nlicense: MIT\n---\n`,
    );
    writeFileSync(join(pack, "docs", "README.md"), `# ${title}\n\n- spring.md\n`);
    writeFileSync(
      join(pack, "docs", "spring.md"),
      "# Spring\n\nThe spring tide covers the lower quay for an hour.\n",
    );
  }
});
afterAll(async () => {
  rmSync(root, { recursive: true, force: true });
  rmSync(quay, { recursive: true, force: true });
  build?.remove();
  await testDatabase?.drop();
});

/** An installation without a git host, which was told no name and no origin unless said. */
const hostless = (options: HarnessOptions = {}): Harness =>
  createHarness(testDatabase, {
    gitHosts: "none",
    packsRoot: root,
    web: hostlessWeb,
    landing: false,
    allowedHosts: [],
    ...options,
  });

const corsHeadersOf = (response: Response): string[] =>
  CORS_HEADERS.filter((name) => response.headers.has(name));

/** A request as a client told `host` sends it: a page, a read of the REST API, an MCP call. */
const page = (h: Harness, path: string, host: string) =>
  h.request(path, { headers: BROWSER }, { host });
const rest = (h: Harness, path: string, host: string, headers: Record<string, string> = {}) =>
  h.request(path, { headers: { accept: "application/json", ...headers } }, { host });
const mcp = (h: Harness, address: string, host: string, headers: Record<string, string> = {}) =>
  h.request(
    address,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...headers,
      },
      body: LIST_TOOLS,
    },
    { host },
  );
const preflight = (h: Harness, path: string, host: string, origin: string, method = "GET") =>
  h.request(
    path,
    {
      method: "OPTIONS",
      headers: {
        origin,
        "access-control-request-method": method,
        "access-control-request-headers": "content-type",
      },
    },
    { host },
  );

describe("a deployment with a git host", () => {
  it("is read by a page of any origin and answers under any name, as before", async () => {
    const h = createHarness(testDatabase, { host: createFixtureHost("browser-rules"), web });
    for (const host of ["192.0.2.10:11188", "anything.example", "pages.example:8080"]) {
      const listed = await rest(h, "/api/v1/featured", host, { origin: ELSEWHERE });
      expect({ host, status: listed.status }).toEqual({ host, status: 200 });
      expect(listed.headers.get("access-control-allow-origin")).toBe("*");
      expect(listed.headers.get("access-control-allow-credentials")).toBeNull();
      expect(listed.headers.get("vary")).toBeNull();

      const asked = await preflight(h, "/gh/acme/single-skill", host, ELSEWHERE, "POST");
      expect(asked.status).toBe(204);
      expect(asked.headers.get("access-control-allow-origin")).toBe("*");
      expect(asked.headers.get("access-control-max-age")).toBe("86400");

      const tools = await mcp(h, "/gh/acme/single-skill", host, { origin: ELSEWHERE });
      expect({ host, status: tools.status }).toEqual({ host, status: 200 });
      expect(tools.headers.get("access-control-allow-origin")).toBe("*");

      expect((await page(h, "/", host)).status).toBe(200);
    }
  });

  it("keeps to the origins and the names it is told, where it is told any", async () => {
    const h = createHarness(testDatabase, {
      host: createFixtureHost("browser-rules"),
      web,
      publicUrl: "https://skills.example",
      corsOrigins: [LISTED],
      allowedHosts: ["skills.internal"],
    });
    for (const host of ["skills.example", "skills.internal:11188", "192.0.2.10", "localhost"]) {
      const listed = await rest(h, "/api/v1/featured", host, { origin: LISTED });
      expect({ host, status: listed.status }).toEqual({ host, status: 200 });
      expect(listed.headers.get("access-control-allow-origin")).toBe(LISTED);
      const unlisted = await rest(h, "/api/v1/featured", host, { origin: ELSEWHERE });
      expect(unlisted.status).toBe(200);
      expect(corsHeadersOf(unlisted)).toEqual([]);
    }
    expect((await rest(h, "/api/v1/featured", "pages.example")).status).toBe(421);
    expect((await mcp(h, "/gh/acme/single-skill", "pages.example")).status).toBe(421);
  });

  it("says nothing of CORS on the operator's API, whatever the origins it lets read", async () => {
    const ADMIN = "an-admin-token-of-at-least-thirty-two-characters";
    const h = createHarness(testDatabase, {
      host: createFixtureHost("browser-rules"),
      adminToken: ADMIN,
      corsOrigins: "*",
    });
    const listed = await h.request("/admin/v1/legal", {
      headers: { origin: ELSEWHERE, authorization: `Bearer ${ADMIN}` },
    });
    expect(listed.status).toBe(200);
    expect(corsHeadersOf(listed)).toEqual([]);
    const asked = await h.request("/admin/v1/legal", {
      method: "OPTIONS",
      headers: { origin: ELSEWHERE, "access-control-request-method": "PUT" },
    });
    expect(corsHeadersOf(asked)).toEqual([]);
  });

  it("opens its authorization server's documents to the origins it lets read, and to no other", async () => {
    const METADATA = "/.well-known/oauth-authorization-server/oauth";
    const signingIn = (options: HarnessOptions): Harness =>
      createHarness(testDatabase, {
        host: createFixtureHost("browser-rules"),
        login: createFixtureLogin(),
        ...options,
      });
    const open = await signingIn({}).request(METADATA, { headers: { origin: ELSEWHERE } });
    expect(open.status).toBe(200);
    expect(open.headers.get("access-control-allow-origin")).toBe("*");

    const closed = signingIn({ corsOrigins: [] });
    const unread = await closed.request(METADATA, { headers: { origin: ELSEWHERE } });
    expect(unread.status).toBe(200);
    expect(corsHeadersOf(unread)).toEqual([]);
    const refused = await closed.request("/oauth/register", {
      method: "OPTIONS",
      headers: { origin: ELSEWHERE, "access-control-request-method": "POST" },
    });
    expect(refused.status).toBe(204);
    expect(corsHeadersOf(refused)).toEqual([]);

    const some = signingIn({ corsOrigins: [LISTED] });
    const read = await some.request(METADATA, { headers: { origin: LISTED } });
    expect(read.headers.get("access-control-allow-origin")).toBe(LISTED);
    expect(read.headers.get("vary")).toContain("Origin");
    const other = await some.request(METADATA, { headers: { origin: ELSEWHERE } });
    expect(corsHeadersOf(other)).toEqual([]);
  });
});

describe("an installation without a git host", () => {
  it("tells no page of another origin that it may read, on any route, unless told otherwise", async () => {
    const h = hostless();
    const host = "192.0.2.10:11188";
    for (const origin of [ELSEWHERE, LISTED, "http://localhost:3000", "null"]) {
      const answers = [
        await rest(h, "/api/v1/packs", host, { origin }),
        await rest(h, `/api/v1/mounts${TIDES}`, host, { origin }),
        await mcp(h, TIDES, host, { origin }),
        await page(h, TIDES, host),
      ];
      for (const answer of answers) {
        // Answered as any request is: what keeps the page from the answer is its browser.
        expect({ origin, status: answer.status }).toEqual({ origin, status: 200 });
        expect(corsHeadersOf(answer)).toEqual([]);
      }
      for (const asked of [
        await preflight(h, "/api/v1/packs", host, origin),
        await preflight(h, TIDES, host, origin, "POST"),
      ]) {
        expect(asked.status).toBe(204);
        expect(corsHeadersOf(asked)).toEqual([]);
      }
    }
  });

  it("answers a page of a listed origin with its origin, and says the answer varies by it", async () => {
    const h = hostless({ corsOrigins: [LISTED] });
    const host = "192.0.2.10:11188";
    for (const answer of [
      await rest(h, "/api/v1/packs", host, { origin: LISTED }),
      await mcp(h, TIDES, host, { origin: LISTED }),
    ]) {
      expect(answer.status).toBe(200);
      expect(answer.headers.get("access-control-allow-origin")).toBe(LISTED);
      expect(answer.headers.get("access-control-allow-credentials")).toBeNull();
      expect(answer.headers.get("vary")).toContain("Origin");
    }
    const asked = await preflight(h, TIDES, host, LISTED, "POST");
    expect(asked.status).toBe(204);
    expect(asked.headers.get("access-control-allow-origin")).toBe(LISTED);
    expect(asked.headers.get("access-control-allow-methods")).toContain("POST");
    expect(asked.headers.get("access-control-allow-headers")).toContain("mcp-protocol-version");
    expect(asked.headers.get("vary")).toContain("Origin");

    for (const answer of [
      await rest(h, "/api/v1/packs", host, { origin: ELSEWHERE }),
      await mcp(h, TIDES, host, { origin: ELSEWHERE }),
      await preflight(h, TIDES, host, ELSEWHERE, "POST"),
    ]) {
      expect(corsHeadersOf(answer)).toEqual([]);
      expect(answer.headers.get("vary")).toContain("Origin");
    }
  });

  it("answers a page of any origin where it is told to", async () => {
    const h = hostless({ corsOrigins: "*" });
    const host = "192.0.2.10:11188";
    for (const answer of [
      await rest(h, "/api/v1/packs", host, { origin: ELSEWHERE }),
      await mcp(h, TIDES, host, { origin: ELSEWHERE }),
      await preflight(h, TIDES, host, ELSEWHERE, "POST"),
    ]) {
      expect(answer.headers.get("access-control-allow-origin")).toBe("*");
      expect(answer.headers.get("access-control-allow-credentials")).toBeNull();
    }
  });

  it("answers under an IP address, localhost, the host of its public URL and the names it is given", async () => {
    const h = hostless({
      publicUrl: "http://packs.example:11188",
      allowedHosts: ["shelf", "shelf.lab.example"],
    });
    for (const host of [
      "192.0.2.10:11188",
      "10.0.0.5",
      "[2001:db8::10]:11188",
      "localhost:11188",
      "packs.example:11188",
      // Whatever the port and the case: a proxy or a forwarded port may change the one.
      "Packs.Example",
      "shelf:8080",
      "shelf.lab.example",
    ]) {
      for (const [what, answer] of [
        ["page", await page(h, "/", host)],
        ["rest", await rest(h, "/api/v1/packs", host)],
        ["mcp", await mcp(h, TIDES, host)],
      ] as const) {
        expect({ host, what, status: answer.status }).toEqual({ host, what, status: 200 });
      }
    }
  });

  it("refuses any other name before anything is read, for a page, the REST API and MCP alike", async () => {
    const h = hostless({
      packsRoot: quay,
      publicUrl: "http://packs.example:11188",
      allowedHosts: ["shelf"],
    });
    const alias = { host: "local", owner: "quay", repo: "moorings" } as const;
    for (const host of [
      "pages.example",
      "pages.example:11188",
      "packs.example.pages.example",
      "shelf.pages.example",
      "moorings",
    ]) {
      const refusals = [
        await page(h, "/", host),
        await page(h, MOORINGS, host),
        await rest(h, `/api/v1/mounts${MOORINGS}`, host),
        await rest(h, "/api/v1/packs", host, { origin: ELSEWHERE }),
        await mcp(h, MOORINGS, host),
        await preflight(h, MOORINGS, host, ELSEWHERE, "POST"),
        await h.request("/assets/app.js", {}, { host }),
      ];
      for (const refused of refusals) {
        expect({ host, status: refused.status }).toEqual({ host, status: 421 });
        expect(refused.headers.get("cache-control")).toBe("no-store");
        expect(corsHeadersOf(refused)).toEqual([]);
        expect(refused.headers.get("x-request-id")).not.toBeNull();
      }
    }
    // Nothing was looked up for the pack those requests named.
    expect(await findRepoByAlias(testDatabase.database, alias)).toBeUndefined();

    // What it says: the name asked for and the settings, to a browser as text and to a program
    // as the API's error.
    const told = await page(h, "/", "Pages.Example:11188");
    expect(told.headers.get("content-type")).toMatch(/^text\/plain/);
    const text = await told.text();
    expect(text).toContain("not set to answer under the name pages.example.");
    expect(text).toContain("ALLOWED_HOSTS");
    expect(text).toContain("PUBLIC_URL");
    expect(text).not.toContain("quay");
    expect(text).not.toContain("packs.example");
    expect(text).not.toContain("shelf");
    const data = (await (await rest(h, "/api/v1/packs", "pages.example")).json()) as {
      error: { code: string; message: string };
    };
    expect(data.error.code).toBe("request.misdirected");
    expect(data.error.message).toContain("ALLOWED_HOSTS");

    // Under a name of its own the same request reads the pack.
    expect((await rest(h, `/api/v1/mounts${MOORINGS}`, "shelf")).status).toBe(200);
    expect(await findRepoByAlias(testDatabase.database, alias)).toBeDefined();
  });

  it("answers under no name it was not told, its public URL's included, when it has none", async () => {
    const h = hostless();
    expect((await page(h, "/", "192.0.2.10:11188")).status).toBe(200);
    expect((await page(h, "/", "localhost:11188")).status).toBe(200);
    for (const host of ["packs.example:11188", "shelf", "skillcdn.test"]) {
      expect((await page(h, "/", host)).status).toBe(421);
    }
  });

  it("answers its probes under any name", async () => {
    const h = hostless();
    for (const host of ["192.0.2.10:11188", "balancer.internal", "pages.example:11188"]) {
      const healthy = await h.request("/healthz", {}, { host });
      expect({ host, status: healthy.status }).toEqual({ host, status: 200 });
      expect(await healthy.json()).toEqual({ status: "ok" });
      const ready = await h.request("/readyz", {}, { host });
      expect({ host, status: ready.status }).toEqual({ host, status: 200 });
    }
  });
});
