import { createServer, type IncomingMessage, type Server } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { boundRequestTime, isPublishRequest } from "./request-time.js";

// The time a request may take to arrive, per request (ADR-0173): where the listener's own time
// is an upload's, every other request is ended at the time it had.

let server: Server | undefined;
afterEach(async () => {
  await new Promise<void>((done) => {
    if (server === undefined) {
      done();
      return;
    }
    server.closeAllConnections();
    server.close(() => done());
  });
  server = undefined;
});

/** A server that answers `200` once a request arrived whole, bounded as the api bounds its own. */
async function listening(timeoutMs: number): Promise<number> {
  const made = createServer({ requestTimeout: 60_000 }, (request, response) => {
    request.resume();
    request.once("end", () => {
      response.writeHead(200, { "content-length": "2" });
      response.end("ok");
    });
  });
  boundRequestTime(made, { timeoutMs, exempt: isPublishRequest });
  server = made;
  await new Promise<void>((done) => made.listen(0, "127.0.0.1", done));
  return (made.address() as AddressInfo).port;
}

/** Sends the head of a request and half of the body it announces; answers what came back before the close. */
function half(port: number, method: string, path: string): Promise<string> {
  return new Promise((done, failed) => {
    const socket = connect(port, "127.0.0.1");
    let answer = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      answer += chunk;
    });
    socket.on("close", () => done(answer));
    socket.on("error", failed);
    socket.write(`${method} ${path} HTTP/1.1\r\nhost: test\r\ncontent-length: 10\r\n\r\nhalf.`);
    // A request that is let take its time is finished by the test itself.
    setTimeout(() => {
      if (!socket.destroyed) {
        socket.write("done.");
      }
    }, 400);
    setTimeout(() => socket.destroy(), 1500).unref();
  });
}

describe("the time a request may take to arrive", () => {
  it("ends a request whose body is still arriving, answered 408 and closed", async () => {
    const port = await listening(100);
    const answer = await half(port, "POST", "/api/v1/find/local/acme/handbook");
    expect(answer.startsWith("HTTP/1.1 408 ")).toBe(true);
    expect(answer.toLowerCase()).toContain("connection: close");
    expect(answer).not.toContain("ok");
  });

  it("leaves an upload of a pack the listener's own time", async () => {
    const port = await listening(100);
    const answer = await half(port, "PUT", "/api/v1/packs/local/acme/handbook");
    expect(answer.startsWith("HTTP/1.1 200 ")).toBe(true);
    expect(answer.endsWith("ok")).toBe(true);
  });

  it("holds nothing against a request that brings no body, or arrived whole in time", async () => {
    const port = await listening(100);
    const got = await fetch(`http://127.0.0.1:${port}/healthz`);
    expect(got.status).toBe(200);
    const posted = await fetch(`http://127.0.0.1:${port}/mcp`, { method: "POST", body: "whole" });
    expect(posted.status).toBe(200);
    // Past the time: nothing ends a connection that is merely kept open.
    await new Promise((done) => setTimeout(done, 200));
    expect((await fetch(`http://127.0.0.1:${port}/healthz`)).status).toBe(200);
  });

  it("tells an upload of a pack by its method and its path", () => {
    const request = (method: string, url: string) => ({ method, url }) as IncomingMessage;
    expect(isPublishRequest(request("PUT", "/api/v1/packs/local/acme/handbook"))).toBe(true);
    expect(isPublishRequest(request("GET", "/api/v1/packs/local/acme/handbook"))).toBe(false);
    expect(isPublishRequest(request("PUT", "/admin/v1/showcase/x"))).toBe(false);
    expect(isPublishRequest(request("POST", "/api/v1/packs/local/a/b/versions/c/restore"))).toBe(
      false,
    );
  });
});
