import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { answeredUnder, corsOf } from "./browser-guard.js";
import type { CorsOrigins } from "./browser-rules.js";

// The two rules over a route that answers anything, so that what is seen is the rules' own.
// What they do to the deployment's routes is in browser-rules.int.test.ts.

const ROUTE = {
  allowMethods: ["GET", "POST", "OPTIONS"],
  allowHeaders: ["authorization", "content-type"],
  exposeHeaders: ["x-request-id"],
};
const CORS_HEADERS = [
  "access-control-allow-origin",
  "access-control-allow-methods",
  "access-control-allow-headers",
  "access-control-allow-credentials",
  "access-control-expose-headers",
  "access-control-max-age",
];

function readBy(origins: CorsOrigins): Hono {
  const app = new Hono();
  app.use("/read/*", corsOf(origins)(ROUTE));
  app.all("/read/*", (c) => c.json({ read: true }, 200, { vary: "accept" }));
  return app;
}

const preflight = (app: Hono, origin: string) =>
  app.request("http://192.0.2.10/read/it", {
    method: "OPTIONS",
    headers: {
      origin,
      "access-control-request-method": "POST",
      "access-control-request-headers": "content-type",
    },
  });
const read = (app: Hono, origin?: string) =>
  app.request("http://192.0.2.10/read/it", origin === undefined ? {} : { headers: { origin } });

/** The CORS headers an answer carries, by name. */
const corsHeadersOf = (response: Response): string[] =>
  CORS_HEADERS.filter((name) => response.headers.has(name));

describe("the CORS of a route", () => {
  it("answers a page of any origin where the deployment lets any read, without credentials", async () => {
    const app = readBy("*");
    const asked = await preflight(app, "https://pages.example");
    expect(asked.status).toBe(204);
    expect(asked.headers.get("access-control-allow-origin")).toBe("*");
    expect(asked.headers.get("access-control-allow-methods")).toBe("GET,POST,OPTIONS");
    expect(asked.headers.get("access-control-allow-headers")).toBe("authorization,content-type");
    expect(asked.headers.get("access-control-max-age")).toBe("86400");
    expect(asked.headers.get("access-control-allow-credentials")).toBeNull();
    for (const origin of ["https://pages.example", undefined]) {
      const answer = await read(app, origin);
      expect(answer.status).toBe(200);
      expect(answer.headers.get("access-control-allow-origin")).toBe("*");
      expect(answer.headers.get("access-control-expose-headers")).toBe("x-request-id");
      expect(answer.headers.get("access-control-allow-credentials")).toBeNull();
      // The same answer for every origin, so it varies by none.
      expect(answer.headers.get("vary")).toBe("accept");
    }
  });

  it("says nothing of CORS where the deployment lets none read, to a preflight neither", async () => {
    const app = readBy([]);
    const asked = await preflight(app, "https://pages.example");
    expect(asked.status).toBe(204);
    expect(corsHeadersOf(asked)).toEqual([]);
    expect(asked.headers.get("vary")).toBeNull();
    for (const origin of ["https://pages.example", "http://192.0.2.10", "null", undefined]) {
      const answer = await read(app, origin);
      // The request is answered as any is: what keeps the page from the answer is its browser.
      expect(answer.status).toBe(200);
      expect(corsHeadersOf(answer)).toEqual([]);
      expect(answer.headers.get("vary")).toBe("accept");
    }
  });

  it("answers a page of a listed origin with its origin, and says the answer varies by it", async () => {
    const app = readBy(["https://app.example", "http://10.0.0.7:8080"]);
    for (const origin of ["https://app.example", "http://10.0.0.7:8080"]) {
      const asked = await preflight(app, origin);
      expect(asked.status).toBe(204);
      expect(asked.headers.get("access-control-allow-origin")).toBe(origin);
      expect(asked.headers.get("access-control-allow-methods")).toBe("GET,POST,OPTIONS");
      expect(asked.headers.get("access-control-max-age")).toBe("86400");
      expect(asked.headers.get("access-control-allow-credentials")).toBeNull();
      expect(asked.headers.get("vary")).toContain("Origin");
      const answer = await read(app, origin);
      expect(answer.status).toBe(200);
      expect(answer.headers.get("access-control-allow-origin")).toBe(origin);
      expect(answer.headers.get("access-control-expose-headers")).toBe("x-request-id");
      expect(answer.headers.get("access-control-allow-credentials")).toBeNull();
      expect(answer.headers.get("vary")).toBe("accept, Origin");
    }
  });

  it("says nothing of CORS to a page of an origin that is not listed, and that this varies too", async () => {
    const app = readBy(["https://app.example"]);
    for (const origin of [
      "https://pages.example",
      "http://app.example",
      "https://app.example:8443",
      "https://app.example.pages.example",
      "null",
    ]) {
      const asked = await preflight(app, origin);
      expect(asked.status).toBe(204);
      expect(corsHeadersOf(asked)).toEqual([]);
      expect(asked.headers.get("vary")).toBe("Origin");
      const answer = await read(app, origin);
      expect(answer.status).toBe(200);
      expect(corsHeadersOf(answer)).toEqual([]);
      expect(answer.headers.get("vary")).toBe("accept, Origin");
    }
    const unasked = await read(app);
    expect(corsHeadersOf(unasked)).toEqual([]);
    expect(unasked.headers.get("vary")).toBe("accept, Origin");
  });
});

function namedApp(hostNames: readonly string[]): { app: Hono; reads: () => number } {
  const app = new Hono();
  let reads = 0;
  app.get("/healthz", (c) => c.json({ status: "ok" }));
  app.use(answeredUnder(hostNames));
  app.all("*", (c) => {
    reads += 1;
    return c.text("read");
  });
  return { app, reads: () => reads };
}

describe("the names a deployment answers under", () => {
  it("are localhost, an IP address and the names it was given, whatever the port and the case", async () => {
    const { app } = namedApp(["packs.example", "shelf"]);
    for (const host of [
      "localhost",
      "localhost:11188",
      "127.0.0.1:11188",
      "192.0.2.10",
      "[::1]:11188",
      "[2001:db8::10]:11188",
      "packs.example",
      "Packs.Example:8443",
      "shelf:11188",
    ]) {
      const asked = await app.request(`http://${host}/local/a/b`);
      expect({ host, status: asked.status }).toEqual({ host, status: 200 });
      // As a server reads it: the address it was reached at, and the name in the Host header.
      const named = await app.request("http://192.0.2.10:11188/local/a/b", { headers: { host } });
      expect({ host, status: named.status }).toEqual({ host, status: 200 });
    }
  });

  it("refuses any other name before the request is read, with what the operator sets", async () => {
    const { app, reads } = namedApp(["packs.example"]);
    for (const host of [
      "pages.example",
      "packs.example.pages.example",
      "localhost.pages.example:11188",
      "shelf",
      "packs.example.",
    ]) {
      for (const request of [
        () => app.request(`http://${host}/local/a/b`),
        () => app.request("http://192.0.2.10:11188/local/a/b", { headers: { host } }),
        () => app.request(`http://${host}/`, { method: "POST", body: "{}" }),
      ]) {
        const refused = await request();
        expect({ host, status: refused.status }).toEqual({ host, status: 421 });
        expect(refused.headers.get("cache-control")).toBe("no-store");
        expect(refused.headers.get("x-content-type-options")).toBe("nosniff");
        expect(refused.headers.get("access-control-allow-origin")).toBeNull();
      }
    }
    expect(reads()).toBe(0);

    const page = await app.request("http://Pages.Example:11188/", {
      headers: { accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
    });
    expect(page.headers.get("content-type")).toMatch(/^text\/plain/);
    expect(await page.text()).toBe(
      [
        "This server is not set to answer under the name pages.example.",
        "To have it answer, add the name to ALLOWED_HOSTS, or set PUBLIC_URL to the address people use, and start the server again. It answers under an IP address and under localhost as it is.",
        "",
      ].join("\n"),
    );
    const data = await app.request("http://pages.example/api/v1/packs", {
      headers: { accept: "application/json" },
    });
    expect(data.status).toBe(421);
    expect(await data.json()).toEqual({
      error: {
        code: "request.misdirected",
        message:
          "This server is not set to answer under the name pages.example. To have it answer, add the name to ALLOWED_HOSTS, or set PUBLIC_URL to the address people use, and start the server again. It answers under an IP address and under localhost as it is.",
      },
    });
  });

  it("says back no name that is not spelled as one", async () => {
    const { app, reads } = namedApp([]);
    const odd = await app.request("http://192.0.2.10/", {
      headers: { host: "<script>alert(1)</script>" },
    });
    expect(odd.status).toBe(421);
    expect(await odd.text()).toMatch(/^This server is not set to answer under this name\.\n/);
    expect(reads()).toBe(0);
  });

  it("with no name given, are localhost and an address alone; what is registered before is answered under any", async () => {
    const { app } = namedApp([]);
    expect((await app.request("http://localhost:11188/")).status).toBe(200);
    expect((await app.request("http://10.0.0.5:11188/")).status).toBe(200);
    expect((await app.request("http://packs.example/")).status).toBe(421);
    expect((await app.request("http://packs.example/healthz")).status).toBe(200);
  });
});
