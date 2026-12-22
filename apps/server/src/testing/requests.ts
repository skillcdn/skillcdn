import { restErrorSchema } from "@skillcdn/core";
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
