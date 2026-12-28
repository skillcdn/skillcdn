import { restMountSchema } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import * as z from "zod";
import { clientOfMount, textOf } from "./testing/client.js";
import { mountAt, packOf, routesOf, type TestMount } from "./testing/pack.js";

// Where a pack says it is listed (ADR-0209) is for the page of the pack and for a program that
// asks the REST API. An agent is connected already when it could be told, so nothing it is told
// on connect and nothing a tool or the skills extension answers holds it.

const NOW = Date.parse("2026-12-28T00:00:00Z");
const COMMIT = "a".repeat(40);
const LISTINGS = [
  "https://directory.example/connectors/acme-skills",
  "https://apps.example/acme?tab=about",
];

/** The mount at an address of a pack whose root manifest names these listings. */
async function mounted(address: string, listings: readonly string[]): Promise<TestMount> {
  const named =
    listings.length === 0
      ? ""
      : `listings:\n${listings.map((listing) => `  - ${listing}\n`).join("")}`;
  const { index } = await packOf({
    "SKILLCDN.md": `---\nname: Acme skills\ndescription: The skills of Acme.\n${named}---\nBe brief.\n`,
    "marketing/ads/SKILL.md":
      "---\nname: ads\ndescription: Writes ad copy for a product page.\n---\n# Ads\n\nWrite three variants.\n",
    "docs/guide.md": "# Guide\n\nHow the skills are used.\n",
  });
  return mountAt(address, { commit: COMMIT, outcome: { status: "ready", index } });
}

/** What the manifest of the `mounts` answer of an address says. */
async function manifestOf(address: string, listings: readonly string[]) {
  const app = routesOf(await mounted(address, listings));
  const answer = restMountSchema.parse(
    await (await app.request(`http://deployment.test/api/v1/mounts${address}`)).json(),
  );
  if (answer.index.status !== "ready") throw new Error("expected a ready index");
  return answer.index.manifest;
}

describe("where a pack says it is listed", () => {
  it("is in the mounts answer of the repository's address, as the manifest names it", async () => {
    expect((await manifestOf("/gh/acme/pack", LISTINGS))?.listings).toEqual(LISTINGS);
    // Left out where the manifest names none, and for a folder, which is another address.
    expect(await manifestOf("/gh/acme/pack", [])).not.toHaveProperty("listings");
    const folder = await manifestOf("/gh/acme/pack/docs", LISTINGS);
    expect(folder).toMatchObject({ path: "SKILLCDN.md", name: "Acme skills" });
    expect(folder).not.toHaveProperty("listings");
  });

  it("is nowhere in what an agent is told and answered over MCP", async () => {
    const answered = async (listings: readonly string[]) => {
      const client = await clientOfMount(await mounted("/gh/acme/pack", listings), { now: NOW });
      const call = async (name: string, args: Record<string, unknown>): Promise<string> =>
        textOf(await client.callTool({ name, arguments: args }));
      const list = (method: string) => client.request({ method, params: {} }, z.looseObject({}));
      const answers = {
        instructions: client.getInstructions(),
        tools: await client.listTools(),
        prompts: await client.listPrompts(),
        skills: await list("skills/list"),
        resources: await list("resources/list"),
        browse: await call("browse_repo", {}),
        search: await call("search_repo", { query: "ad copy" }),
        skill: await call("load_skill", { path: "marketing/ads/SKILL.md" }),
        file: await call("read_repo_file", { path: "docs/guide.md" }),
      };
      await client.close();
      return answers;
    };
    const listed = await answered(LISTINGS);
    expect(listed).toEqual(await answered([]));
    expect(JSON.stringify(listed)).not.toContain("directory.example");
  });
});
