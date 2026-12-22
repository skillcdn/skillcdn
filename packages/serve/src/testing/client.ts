import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import type { IndexOutcome } from "@skillcdn/core";
import * as z from "zod";
import { createMountServer, type ServeLogger } from "../tools.js";
import { readerOf, SERVER, SILENT, type TestMount } from "./pack.js";

// An MCP client of a server in this process: what it asks reaches the server's `fetch` and no
// network.

/**
 * The revision of the protocol the client asks for. The current one is the one that has cache
 * fields; the SDK's client speaks the revisions before it unless it is pinned.
 */
export type Revision = "current" | "earlier";

export async function clientAt(
  url: string,
  fetch: (request: Request) => Response | Promise<Response>,
  revision: Revision,
): Promise<Client> {
  const client = new Client(
    { name: "skillcdn-test", version: "0.0.0" },
    revision === "earlier" ? {} : { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      fetch: async (input, init) => fetch(new Request(input, init)),
    }),
  );
  return client;
}

/** A client of the server of one mount, as a deployment composes it. */
export async function clientOfMount(
  mount: TestMount,
  options: {
    readonly now: number;
    readonly surfaceTtlMs?: number | undefined;
    readonly revision?: Revision;
    /** What the reader is handed in place of the mount's own outcome. */
    readonly index?: () => Promise<IndexOutcome>;
    readonly logger?: ServeLogger;
  },
): Promise<Client> {
  const reader = readerOf(options.index);
  const handler = createMcpHandler(async () =>
    createMountServer(mount, {
      reader,
      clock: { now: () => new Date(options.now) },
      logger: options.logger ?? SILENT,
      indexWaitMs: 0,
      server: SERVER,
      surfaceTtlMs: options.surfaceTtlMs,
    }),
  );
  return clientAt(
    "http://deployment.test/gh/acme/pack",
    (request) => handler.fetch(request),
    options.revision ?? "current",
  );
}

/** The text of a tool result. */
export function textOf(result: { readonly content?: unknown }): string {
  const content = result.content as { type: string; text?: string }[] | undefined;
  return content?.map((block) => block.text ?? "").join("") ?? "";
}

const cacheFields = z.looseObject({
  ttlMs: z.number().optional(),
  cacheScope: z.string().optional(),
});

/** The answer of a list the SDK builds itself, with the cache fields it carries or none. */
export const listed = (client: Client, method: "tools/list" | "prompts/list") =>
  client.request({ method, params: {} }, cacheFields);

/** What a client is told to keep of the answers the SDK builds itself; closes the client. */
export async function kept(client: Client) {
  const fields = ({ ttlMs, cacheScope }: z.infer<typeof cacheFields>) => ({ ttlMs, cacheScope });
  const answers = {
    discover: fields(cacheFields.parse(await client.discover())),
    tools: fields(await listed(client, "tools/list")),
    prompts:
      client.getServerCapabilities()?.prompts === undefined
        ? undefined
        : fields(await listed(client, "prompts/list")),
  };
  await client.close();
  return answers;
}

/**
 * What a tool that only reads says of itself. All four hints are stated, not left to the
 * protocol's defaults: a tool that says nothing of `destructiveHint` is destructive by default,
 * and the directories that list MCP servers refuse a tool that leaves a hint out
 * (docs/specs/tools.md).
 */
export const readingTool = (title: string | undefined) => ({
  title,
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
});
