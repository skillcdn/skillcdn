import { type IndexOutcome, type ReadableIndex, RequestLimitedError } from "@skillcdn/core";
import { beforeAll, describe, expect, it } from "vitest";
import * as z from "zod";
import { PINNED_TTL_MS, SURFACE_TTL_MS } from "./mount.js";
import { clientOfMount, kept, listed, readingTool } from "./testing/client.js";
import { mountAt, packOf, readerOf, routesOf, type TestMount } from "./testing/pack.js";

// What a client is told to keep of the three answers the SDK builds itself, `server/discover`,
// `tools/list` and `prompts/list` (docs/specs/tools.md), over mounts as a deployment resolves
// them: a moving ref and a pinned commit, a public repository and a private one. And what the
// tools say of themselves in that list.

const NOW = Date.parse("2026-10-18T00:00:00Z");
/** What is left of the ref resolution's life in these tests. */
const REF_LEFT_MS = 40_000;
const COMMIT = "a".repeat(40);
const NEWER = "b".repeat(40);

let index: ReadableIndex;
beforeAll(async () => {
  ({ index } = await packOf({
    "SKILLCDN.md": "---\nname: Acme skills\ndescription: The skills of Acme.\n---\n",
    "ads/SKILL.md": "---\nname: ads\ndescription: Writes ad copy.\n---\n# Ads\n\nThree variants.\n",
  }));
});

function mountOf(options: {
  readonly pinned?: boolean;
  readonly visibility?: "public" | "private";
  readonly trustedUntil?: Date;
  readonly outcome?: IndexOutcome;
}): TestMount {
  const pinned = options.pinned === true;
  return mountAt(`/gh/acme/pack${pinned ? `@${COMMIT}` : ""}`, {
    commit: COMMIT,
    trustedUntil: pinned ? undefined : (options.trustedUntil ?? new Date(NOW + REF_LEFT_MS)),
    visibility: options.visibility ?? "public",
    outcome: options.outcome ?? { status: "ready", index },
  });
}

/** A client of the mount's server, as a deployment that keeps what it says of itself builds it. */
const clientOf = (mount: TestMount, options: Partial<Parameters<typeof clientOfMount>[1]> = {}) =>
  clientOfMount(mount, { now: NOW, surfaceTtlMs: SURFACE_TTL_MS, ...options });

describe("the cache fields of discovery and the lists", () => {
  it("keeps the lists an hour and discovery as long as the ref is trusted, for everyone at a public address", async () => {
    const lists = { ttlMs: SURFACE_TTL_MS, cacheScope: "public" };
    expect(await kept(await clientOf(mountOf({})))).toEqual({
      discover: { ttlMs: REF_LEFT_MS, cacheScope: "public" },
      tools: lists,
      prompts: lists,
    });
  });

  it("keeps them for one person at an address that is not public", async () => {
    const lists = { ttlMs: SURFACE_TTL_MS, cacheScope: "private" };
    expect(await kept(await clientOf(mountOf({ visibility: "private" })))).toEqual({
      discover: { ttlMs: REF_LEFT_MS, cacheScope: "private" },
      tools: lists,
      prompts: lists,
    });
  });

  it("keeps discovery of a pinned commit no longer than the lists, which the same release wrote", async () => {
    expect(SURFACE_TTL_MS).toBeLessThan(PINNED_TTL_MS);
    const answers = await kept(await clientOf(mountOf({ pinned: true })));
    expect(answers.discover).toEqual({ ttlMs: SURFACE_TTL_MS, cacheScope: "public" });
    expect(answers.tools).toEqual({ ttlMs: SURFACE_TTL_MS, cacheScope: "public" });
  });

  it("keeps discovery five seconds while the commit is not indexed or another index answers for it", async () => {
    const unsettled: IndexOutcome[] = [
      { status: "indexing" },
      { status: "failed", errorCode: "index.too_large" },
      {
        status: "ready",
        index,
        substitute: { commit: COMMIT, newest: { commit: NEWER, status: "indexing" } },
      },
    ];
    for (const outcome of unsettled) {
      for (const pinned of [false, true]) {
        const answers = await kept(await clientOf(mountOf({ outcome, pinned })));
        expect(answers.discover, outcome.status).toEqual({ ttlMs: 5_000, cacheScope: "public" });
        // The lists say nothing of the commit, and are the same whatever becomes of its index.
        expect(answers.tools.ttlMs).toBe(SURFACE_TTL_MS);
        expect(answers.prompts?.ttlMs).toBe(SURFACE_TTL_MS);
      }
    }
  });

  it("keeps discovery no longer than the ref is trusted, even while the commit is indexed", async () => {
    const nearly = mountOf({
      outcome: { status: "indexing" },
      trustedUntil: new Date(NOW + 1_200),
    });
    expect((await kept(await clientOf(nearly))).discover.ttlMs).toBe(1_200);
    // A ref served on borrowed time is trusted until now, and no longer.
    const borrowed = await kept(await clientOf(mountOf({ trustedUntil: new Date(NOW) })));
    expect(borrowed.discover.ttlMs).toBe(0);
    expect(borrowed.tools.ttlMs).toBe(SURFACE_TTL_MS);
  });

  it("says to keep nothing where whoever composes the server gives no lifetime", async () => {
    const nothing = { ttlMs: 0, cacheScope: "public" };
    for (const pinned of [false, true]) {
      const client = await clientOf(mountOf({ pinned }), { surfaceTtlMs: undefined });
      expect(await kept(client)).toEqual({ discover: nothing, tools: nothing, prompts: nothing });
    }
  });

  it("adds nothing to the answers of the revisions before the current one", async () => {
    const client = await clientOf(mountOf({}), { revision: "earlier" });
    expect(client.getNegotiatedProtocolVersion()).not.toBe("2026-07-28");
    const tools = await listed(client, "tools/list");
    const prompts = await listed(client, "prompts/list");
    await client.close();
    for (const answer of [tools, prompts]) {
      expect(answer).not.toHaveProperty("ttlMs");
      expect(answer).not.toHaveProperty("cacheScope");
    }
  });
});

describe("what the tools say of themselves", () => {
  it("names each for people and states all four hints, the ones a default would give too", async () => {
    const client = await clientOf(mountOf({}));
    const { tools } = await client.listTools();
    await client.close();
    expect(tools.map((tool) => tool.name)).toEqual([
      "browse_repo",
      "search_repo",
      "load_skill",
      "read_repo_file",
    ]);
    for (const tool of tools) {
      expect(tool.title, tool.name).toMatch(/\S/);
      expect(tool.annotations, tool.name).toEqual(readingTool(tool.title));
    }
  });
});

describe("a mount whose app takes no more from the client for now", () => {
  const SENTENCE = "Too many requests. Try again in 40 seconds.";
  const refuses = async (): Promise<IndexOutcome> => {
    throw new RequestLimitedError(40);
  };

  it("still has a server, whose tools and skills say when to ask again", async () => {
    const client = await clientOf(mountOf({}), { index: refuses });
    // The server says what it is, as one whose commit is not indexed yet.
    expect(client.getInstructions()).toContain("acme/pack");
    const browsed = await client.callTool({ name: "browse_repo", arguments: {} });
    expect(browsed.isError).toBe(true);
    expect(browsed.content).toEqual([{ type: "text", text: SENTENCE }]);
    await expect(
      client.request({ method: "skills/list", params: {} }, z.looseObject({})),
    ).rejects.toThrow(SENTENCE);
    await client.close();
  });

  it("answers the address routes with 429 and when to ask again, for no cache", async () => {
    const app = routesOf(mountOf({}), { reader: readerOf(refuses) });
    for (const route of ["mounts", "browse", "find"]) {
      const answer = await app.request(`http://deployment.test/api/v1/${route}/gh/acme/pack`);
      expect(answer.status, route).toBe(429);
      expect(answer.headers.get("retry-after")).toBe("40");
      expect(answer.headers.get("cache-control")).toBe("no-store");
      expect(await answer.json()).toEqual({
        error: { code: "request.limited", message: SENTENCE },
      });
    }
  });
});
