import { createMcpHandler } from "@modelcontextprotocol/server";
import { RequestLimitedError } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { createHubServer, type HubServerOptions } from "./hub.js";
import { SURFACE_TTL_MS } from "./mount.js";
import { clientAt, kept, listed, type Revision, readingTool } from "./testing/client.js";
import { SERVER, SILENT } from "./testing/pack.js";

// What a client is told to keep of what the root of a deployment says of itself: its
// `server/discover` and its list of tools (docs/specs/tools.md). And what its tool says of itself.

async function clientOf(options: Partial<HubServerOptions>, revision: Revision = "current") {
  const handler = createMcpHandler(async () =>
    createHubServer({
      search: async () => {
        throw new Error("no search is made here");
      },
      packs: async () => 3,
      server: SERVER,
      logger: SILENT,
      origin: "http://deployment.test",
      ...options,
    }),
  );
  return clientAt("http://deployment.test/", (request) => handler.fetch(request), revision);
}

describe("the cache fields of the root of a deployment", () => {
  it("keeps discovery and the list of tools for everyone, as long as the deployment says", async () => {
    const hour = { ttlMs: SURFACE_TTL_MS, cacheScope: "public" };
    const client = await clientOf({ surfaceTtlMs: SURFACE_TTL_MS });
    expect(client.getInstructions()).toContain("3 public packs");
    expect(await kept(client)).toEqual({ discover: hour, tools: hour });
  });

  it("does not have a count kept that could not be had", async () => {
    const client = await clientOf({
      surfaceTtlMs: SURFACE_TTL_MS,
      packs: async () => {
        throw new Error("the database is away");
      },
    });
    expect(client.getInstructions()).toContain("0 public packs");
    expect(await kept(client)).toEqual({
      discover: { ttlMs: 0, cacheScope: "public" },
      tools: { ttlMs: SURFACE_TTL_MS, cacheScope: "public" },
    });
  });

  it("says to keep nothing where whoever composes the server gives no lifetime", async () => {
    const nothing = { ttlMs: 0, cacheScope: "public" };
    expect(await kept(await clientOf({}))).toEqual({ discover: nothing, tools: nothing });
  });

  it("adds nothing to the answers of the revisions before the current one", async () => {
    const client = await clientOf({ surfaceTtlMs: SURFACE_TTL_MS }, "earlier");
    expect(client.getNegotiatedProtocolVersion()).not.toBe("2026-07-28");
    const tools = await listed(client, "tools/list");
    await client.close();
    expect(tools).not.toHaveProperty("ttlMs");
    expect(tools).not.toHaveProperty("cacheScope");
  });
});

describe("what the tool of the root says of itself", () => {
  it("names itself for people and states all four hints, as the tools of a mount do", async () => {
    const client = await clientOf({});
    const { tools } = await client.listTools();
    await client.close();
    expect(tools.map((tool) => tool.name)).toEqual(["search_packs"]);
    for (const tool of tools) {
      expect(tool.title, tool.name).toMatch(/\S/);
      expect(tool.annotations, tool.name).toEqual(readingTool(tool.title));
    }
  });
});

describe("a search the deployment takes no more of from the client for now", () => {
  it("is answered by the tool in a sentence that says when to ask again, and is nobody's failure", async () => {
    const failures: unknown[] = [];
    const client = await clientOf({
      search: async () => {
        throw new RequestLimitedError(40);
      },
      logger: { ...SILENT, error: (fields) => failures.push(fields) },
    });
    const answer = await client.callTool({ name: "search_packs", arguments: { query: "ads" } });
    await client.close();
    expect(answer.isError).toBe(true);
    expect(answer.content).toEqual([
      { type: "text", text: "Too many requests. Try again in 40 seconds." },
    ]);
    expect(failures).toEqual([]);
  });
});
