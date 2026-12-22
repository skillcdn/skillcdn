import { restErrorSchema } from "@skillcdn/core";
import { parseRateLimits, type RateLimits } from "../limits/limits.js";
import type { Harness } from "./harness.js";

// Test support: the requests browsers and agents send, and what a test reads of the answers.

/** What a browser asks for a page with. */
export const BROWSER = {
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
};

/** What an MCP client sends with every message. */
export const MCP_HEADERS = {
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
};
export const LIST_TOOLS = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "tools/list",
  params: {},
});
const INITIALIZE = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "a-test", version: "1" },
  },
});

export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

/** A GET, with the session of whoever is signed in. */
export const get = (
  h: Pick<Harness, "request">,
  path: string,
  cookie?: string,
): Promise<Response> => h.request(path, cookie === undefined ? {} : { headers: { cookie } });

/** A page, as the browser of whoever is signed in asks for it. */
export const page = (
  h: Pick<Harness, "request">,
  path: string,
  cookie?: string,
): Promise<Response> =>
  h.request(path, { headers: { ...BROWSER, ...(cookie === undefined ? {} : { cookie }) } });

/** A POST of JSON from nowhere in particular, as a program sends it. */
export const jsonPost = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify(body),
});

/**
 * What a page sends for the person who is signed in: with their session, and from the
 * deployment's own origin, without which nothing is changed for them (or from `origin`, and from
 * none that says so where it is `null`).
 */
export const fromPage = (
  h: Pick<Harness, "request" | "origin">,
  cookie: string | undefined,
  method: string,
  path: string,
  body?: unknown,
  origin: string | null = h.origin,
): Promise<Response> =>
  h.request(path, {
    method,
    headers: {
      ...(cookie === undefined ? {} : { cookie }),
      ...(origin === null ? {} : { origin }),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

/** An MCP client's request for the tools of an address, with a token when it has one. */
export const mcp = (h: Pick<Harness, "request">, address: string, token?: string) =>
  h.request(address, {
    method: "POST",
    headers: { ...MCP_HEADERS, ...(token === undefined ? {} : bearer(token)) },
    body: LIST_TOOLS,
  });

/** The first message of an MCP client of the previous era, with whatever headers it sends. */
export const initialize = (
  h: Pick<Harness, "request">,
  address: string,
  headers: Record<string, string> = {},
) =>
  h.request(address, {
    method: "POST",
    headers: { ...MCP_HEADERS, ...headers },
    body: INITIALIZE,
  });

/** Any message of an MCP client to an address, as the protocol without a session has it. */
export const rpc = (h: Pick<Harness, "request">, address: string, message: unknown) =>
  h.request(address, { method: "POST", headers: MCP_HEADERS, body: JSON.stringify(message) });

/** What such a message was answered, as JSON or as the one event of a stream: either is allowed. */
export async function rpcResultOf(response: Response): Promise<Record<string, unknown>> {
  const body = await response.text();
  const payload = response.headers.get("content-type")?.includes("text/event-stream")
    ? (/^data: (.*)$/m.exec(body)?.[1] ?? "")
    : body;
  return (JSON.parse(payload) as { result: Record<string, unknown> }).result;
}

/** The code of an error the REST API answers with. */
export const codeOf = async (response: Response): Promise<string> =>
  restErrorSchema.parse(await response.json()).error.code;

/** What a page was rendered with, as the build of the tests (`web-build.ts`) repeats it. */
export async function inputOf<T = Record<string, unknown>>(page: Response): Promise<T> {
  const html = await page.text();
  const match = /<pre id="input">(.*?)<\/pre>/s.exec(html);
  if (match?.[1] === undefined) {
    throw new Error(`not a rendered page: ${html.slice(0, 200)}`);
  }
  return JSON.parse(match[1]) as T;
}

/** Client addresses of the networks reserved for documentation: nobody's. */
export const HERE = "203.0.113.7";
export const THERE = "203.0.113.8";

/** What `RATE_LIMITS` set to this would configure. */
export function limitsOf(text: string): RateLimits {
  const parsed = parseRateLimits(text);
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }
  return parsed.value;
}
