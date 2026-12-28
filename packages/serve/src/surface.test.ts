import type { Client } from "@modelcontextprotocol/client";
import { createMcpHandler, type McpServer } from "@modelcontextprotocol/server";
import { REST_ROUTES } from "@skillcdn/core";
import { inspectRoutes } from "hono/dev";
import { beforeAll, describe, expect, it } from "vitest";
import * as z from "zod";
import { createHubServer } from "./hub.js";
import { ADDRESS_QUERIES } from "./rest.js";
import { clientAt, clientOfMount } from "./testing/client.js";
import {
  mountAt,
  packOf,
  readerOf,
  routesOf,
  SERVER,
  SILENT,
  type TestMount,
} from "./testing/pack.js";
import { expectRecorded, fieldNames } from "./testing/surface.js";
import { createMountServer } from "./tools.js";

// What this package serves of the surface a release may not break without saying so
// (docs/specs/stability.md), compared with its records in `surface/`. Each record is printed
// from a server as it is composed: what a client is answered, and the routes of the router.

const NOW = Date.parse("2026-10-18T00:00:00Z");
const HUB = {
  search: async () => {
    throw new Error("no search is made here");
  },
  packs: async () => 1,
  server: SERVER,
  logger: SILENT,
  origin: "http://deployment.test",
};

let mount: TestMount;
beforeAll(async () => {
  const { commit, index } = await packOf({
    "SKILLCDN.md": "---\nname: Acme skills\ndescription: The skills of Acme.\n---\n",
    "ads/SKILL.md": "---\nname: ads\ndescription: Writes ad copy.\n---\n# Ads\n\nThree variants.\n",
  });
  mount = mountAt("/gh/acme/pack", { commit, outcome: { status: "ready", index } });
});

/** What a server says it can do, one line a statement. */
function statements(value: unknown, path: string): string[] {
  if (typeof value !== "object" || value === null) {
    return [`${path} = ${JSON.stringify(value)}`];
  }
  const entries = Object.entries(value);
  return entries.length === 0
    ? [path]
    : entries.flatMap(([key, inner]) => statements(inner, `${path}.${key}`));
}

/**
 * The methods a server answers. The SDK keeps them in a field it does not declare: a release
 * of it that moves the field fails here and says so, and this is then read another way.
 */
function methodsOf(server: McpServer): string[] {
  const handlers: unknown = Reflect.get(server.server, "_requestHandlers");
  if (!(handlers instanceof Map)) {
    throw new Error("the SDK no longer keeps a server's request handlers where this test reads");
  }
  return [...handlers.keys()].map(String);
}

/** A server's surface: what it states, the methods it answers, and what it lists by name. */
async function surfaceOf(server: McpServer, client: Client): Promise<string[]> {
  const capabilities = client.getServerCapabilities() ?? {};
  const lines = [
    ...statements(capabilities, "capability"),
    ...methodsOf(server).map((method) => `method ${method}`),
  ];
  const { tools } = await client.listTools();
  lines.push(...tools.map((tool) => `tool ${tool.name}: ${fieldNames(tool.inputSchema)}`));
  if (capabilities.prompts !== undefined) {
    const { prompts } = await client.listPrompts();
    lines.push(
      ...prompts.map((prompt) => {
        const inputs = (prompt.arguments ?? [])
          .map((input) => (input.required === true ? input.name : `${input.name}?`))
          .sort();
        return `prompt ${prompt.name}: ${inputs.join(", ")}`;
      }),
    );
  }
  if (capabilities.resources !== undefined) {
    const { resourceTemplates } = await client.listResourceTemplates();
    lines.push(...resourceTemplates.map((template) => `resource template ${template.uriTemplate}`));
  }
  await client.close();
  return lines.sort();
}

describe("the surface this package serves", () => {
  it("answers over MCP what is recorded, of a mount and of the root of a deployment", async () => {
    const dependencies = {
      reader: readerOf(),
      clock: { now: () => new Date(NOW) },
      logger: SILENT,
      indexWaitMs: 0,
      server: SERVER,
    };
    const mounted = await surfaceOf(
      await createMountServer(mount, dependencies),
      await clientOfMount(mount, { now: NOW }),
    );
    const handler = createMcpHandler(async () => createHubServer(HUB));
    const root = await surfaceOf(
      await createHubServer(HUB),
      await clientAt("http://deployment.test/", (request) => handler.fetch(request), "current"),
    );
    await expectRecorded(
      "mcp",
      [
        "The MCP surface as the servers of this package answer it: of a mount, at its address,",
        "and of the root of a deployment. What each states it can do, the methods it answers,",
        "and its tools, prompts and resource templates with the names of their inputs. What an",
        "input holds is in packages/core/surface/tools.txt.",
      ],
      [...mounted.map((line) => `mount ${line}`), "", ...root.map((line) => `root ${line}`)],
    );
  });

  it("registers the address routes that are recorded, with the parameters each reads", async () => {
    const read: string[] = [];
    const lines = inspectRoutes(routesOf(mount))
      .filter((route) => !route.isMiddleware)
      .map((route) => {
        const name = Object.entries(REST_ROUTES).find(
          ([, prefix]) => route.path === `${prefix}/*`,
        )?.[0];
        const query = Object.entries(ADDRESS_QUERIES).find(([key]) => key === name)?.[1];
        if (name === undefined || query === undefined) {
          return `${route.method} ${route.path}`;
        }
        read.push(name);
        const said = z.toJSONSchema(query, { io: "input", unrepresentable: "any" });
        return `${route.method} ${route.path} query: ${fieldNames(said)}`;
      })
      .sort();
    // A list of parameters that no route reads would be recorded nowhere.
    expect(read.sort()).toEqual(Object.keys(ADDRESS_QUERIES).sort());
    await expectRecorded(
      "rest",
      [
        "The routes of the REST API that read an address, as registerAddressRoutes registers",
        "them: the method, the path, whose `*` is the address, and the parameters of the query",
        "string, with `?` after one that may be left out. The bodies are in",
        "packages/core/surface/rest.txt; which of them a route answers with, its handler says.",
      ],
      lines,
    );
  });
});
