import type { LookupAddress } from "node:dns";
import { EventEmitter, once } from "node:events";
import { createServer, type RequestListener, type Server } from "node:http";
import { Agent, globalAgent, type RequestOptions } from "node:https";
import type { AddressInfo } from "node:net";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentFetchError, fetchPublicDocument } from "./document-fetch.js";

// What a client's metadata document is fetched with. No request leaves the machine: each is
// taken where it would be sent. It fails there as one that could not connect, or, where a test
// says what answers, goes to a server of the test's own over plain HTTP.
const network = vi.hoisted(() => ({
  sent: [] as { url: URL; options: RequestOptions }[],
  port: undefined as number | undefined,
  addresses: undefined as (() => Promise<LookupAddress[]>) | undefined,
}));

vi.mock("node:https", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:https")>();
  const { request } = await import("node:http");
  return {
    ...actual,
    request: (url: URL, options: RequestOptions, answered: Parameters<typeof request>[2]) => {
      network.sent.push({ url, options });
      if (network.port !== undefined) {
        const { method, headers, signal } = options;
        const path = `${url.pathname}${url.search}`;
        return request(
          { host: "127.0.0.1", port: network.port, path, method, headers, signal },
          answered,
        );
      }
      const outgoing = new EventEmitter();
      return Object.assign(outgoing, {
        end: () => {
          queueMicrotask(() => outgoing.emit("error", new Error("not sent anywhere")));
        },
        destroy: () => {},
      });
    },
  };
});

vi.mock("node:dns/promises", () => ({ lookup: () => network.addresses?.() }));

const DOCUMENT = new URL("https://client.example/oauth/client.json?v=1");
const MAX_BYTES = 64 * 1024;

const servers: Server[] = [];

/** Has the requests of this test answered by `answer`. */
async function served(answer: RequestListener): Promise<void> {
  const server = createServer(answer);
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  network.port = (server.address() as AddressInfo).port;
}

/** What a fetch of the document is refused with: always the fetch's own error. */
async function refusal(url = DOCUMENT): Promise<string> {
  const error = await fetchPublicDocument(url).then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(DocumentFetchError);
  return (error as DocumentFetchError).message;
}

beforeEach(() => {
  network.sent.length = 0;
  network.port = undefined;
  network.addresses = undefined;
});

afterAll(() => {
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
});

describe("where a client's metadata document is fetched from", () => {
  it("connects to the address it checked, through an agent of its own and never a proxy's", async () => {
    await refusal();
    await refusal(new URL("https://other.example/client.json"));
    expect(network.sent).toHaveLength(2);
    const [first, second] = network.sent.map(({ options }) => options);
    // The global agent may send a request through the proxy the environment names, and the
    // address that is checked would then be the proxy's. Every request goes through the same
    // agent of the fetch's own, which keeps no connection to reuse.
    expect(first?.agent).toBeInstanceOf(Agent);
    expect(first?.agent).not.toBe(globalAgent);
    expect(second?.agent).toBe(first?.agent);
    expect(first?.agent).toMatchObject({ keepAlive: false });
    // And the name is resolved for the connection itself, where the address is checked.
    expect(first?.lookup).toEqual(expect.any(Function));
  });

  it.each([
    "http://client.example/client.json",
    "https://client.example:8443/client.json",
    "https://somebody@client.example/client.json",
    "https://:secret@client.example/client.json",
    "https://127.0.0.1/client.json",
    "https://169.254.169.254/latest/meta-data",
    // The same machine, as a URL also spells it.
    "https://2130706433/client.json",
    "https://0x7f.1/client.json",
    "https://[::1]/client.json",
    "https://[::ffff:127.0.0.1]/client.json",
  ])("sends nothing to %s", async (url) => {
    await refusal(new URL(url));
    expect(network.sent).toEqual([]);
  });

  const PUBLIC = { address: "93.184.216.34", family: 4 };
  const ALSO_PUBLIC = { address: "2606:4700:4700::1111", family: 6 };

  /** What the connection is told when it asks for the addresses of the document's name. */
  async function resolved(all: boolean): Promise<readonly unknown[]> {
    await refusal();
    const lookup = network.sent[0]?.options.lookup;
    return new Promise((resolve) =>
      lookup?.("client.example", { all }, (...told) => resolve(told)),
    );
  }

  it("connects to a name whose every address is public", async () => {
    network.addresses = async () => [PUBLIC, ALSO_PUBLIC];
    expect(await resolved(true)).toEqual([null, [PUBLIC, ALSO_PUBLIC]]);
    expect(await resolved(false)).toEqual([null, PUBLIC.address, PUBLIC.family]);
  });

  it.each([
    ["is this machine", [{ address: "127.0.0.1", family: 4 }]],
    ["is of a private network", [{ address: "fd12:3456::1", family: 6 }]],
    ["is a private one written as IPv6", [{ address: "::ffff:10.0.0.1", family: 6 }]],
    ["is public but for one address", [PUBLIC, { address: "169.254.169.254", family: 4 }]],
    ["has no address", []],
  ])("connects to no name that %s", async (_, addresses) => {
    network.addresses = async () => addresses;
    for (const all of [true, false]) {
      expect(await resolved(all)).toEqual([expect.any(DocumentFetchError), "", 0]);
    }
  });

  it("connects to no name that does not resolve", async () => {
    const unknown = new Error("getaddrinfo ENOTFOUND client.example");
    network.addresses = () => Promise.reject(unknown);
    expect(await resolved(true)).toEqual([unknown, "", 0]);
  });
});

describe("the answer a client's metadata document comes in", () => {
  it.each([
    [undefined, undefined],
    ["max-age=60", 60_000],
    ["public, max-age=86400", 86_400_000],
    ["max-age=0", 0],
    ["no-store, max-age=60", undefined],
    ["no-cache, max-age=60", undefined],
    ["s-maxage=60", undefined],
    ["max-age=soon", undefined],
    ["max-age=99999999999999999999", undefined],
  ])("is JSON, kept for as long as it says: %s", async (cacheControl, maxAgeMs) => {
    const asked: unknown[] = [];
    await served((request, response) => {
      asked.push([request.method, request.url, request.headers.accept, request.headers.cookie]);
      response.writeHead(200, cacheControl === undefined ? {} : { "cache-control": cacheControl });
      response.end('{"client_name":"Écho"}');
    });
    expect(await fetchPublicDocument(DOCUMENT)).toEqual({
      body: { client_name: "Écho" },
      maxAgeMs,
    });
    expect(asked).toEqual([["GET", "/oauth/client.json?v=1", "application/json", undefined]]);
  });

  it.each([301, 302, 307, 308, 201, 204, 401, 404, 500])(
    "is followed nowhere and read from no other status: %i",
    async (status) => {
      let requests = 0;
      await served((_, response) => {
        requests += 1;
        response.writeHead(status, { location: "/elsewhere.json" });
        response.end(status === 204 ? undefined : "{}");
      });
      expect(await refusal()).toBe(`the document answered ${status}`);
      expect(requests).toBe(1);
    },
  );

  it("is 64 KiB at most, and one that goes on is left there", async () => {
    const largest = JSON.stringify("x".repeat(MAX_BYTES - 2));
    let body = largest;
    await served((_, response) => response.end(body));
    expect((await fetchPublicDocument(DOCUMENT)).body).toHaveLength(MAX_BYTES - 2);
    body = `${largest} `;
    expect(await refusal()).toBe("the document is too large");

    // No length is said, and there is no end: what is too much is known while it arrives, and
    // the rest is not waited for until the time is up.
    let left: Promise<unknown> | undefined;
    await served((_, response) => {
      const more = setInterval(() => response.write(" ".repeat(MAX_BYTES / 4)), 1);
      left = once(response, "close").finally(() => clearInterval(more));
    });
    expect(await refusal()).toBe("the document is too large");
    await left;
    expect(network.sent.at(-1)?.options.signal?.aborted).toBe(false);
  });

  it.each([
    ["never comes", () => {}],
    [
      "never ends",
      (response: Parameters<RequestListener>[1]) => {
        response.writeHead(200);
        response.write("{");
      },
    ],
  ])("has five seconds, and is given up when it %s", async (_, begin) => {
    const inFiveSeconds = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(inFiveSeconds.signal);
    await served((_request, response) => {
      begin(response);
      setTimeout(() => inFiveSeconds.abort(new Error("the time is up")), 20);
    });
    try {
      expect(await refusal()).toMatch(/^the document could not be (fetched|read)$/);
      expect(timeout).toHaveBeenCalledExactlyOnceWith(5_000);
    } finally {
      timeout.mockRestore();
    }
  });

  it.each([
    ["a page", Buffer.from("<!doctype html><title>Sign in</title>")],
    ["nothing", Buffer.from("")],
    ["bytes that are no text", Buffer.from([0x22, 0xff, 0xfe, 0x22])],
  ])("is refused when it is %s", async (_, body) => {
    await served((_request, response) => response.end(body));
    expect(await refusal()).toBe("the document is not JSON");
  });

  it("is refused when the connection ends before it does, however much of it reads as JSON", async () => {
    await served((_, response) => {
      response.writeHead(200, { "content-length": "100" });
      response.write('{"client_name":"Half"}', () => response.destroy());
    });
    expect(await refusal()).toMatch(/^the document could not be (fetched|read)$/);
  });
});
