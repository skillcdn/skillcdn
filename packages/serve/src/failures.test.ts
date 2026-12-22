import { GitHostError, INDEXING_NOTICE, type IndexOutcome } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import * as z from "zod";
import { clientOfMount } from "./testing/client.js";
import { mountAt, packOf, readerOf, routesOf } from "./testing/pack.js";

// What a caller is told where a mount cannot be read: its commit is not indexed yet or could not
// be, the git host refuses or is away, or the fault is ours. The routes and the tools say it
// (docs/specs/rest.md, docs/specs/tools.md), and no cache keeps it.

const COMMIT = "a".repeat(40);
const INDEXING = { status: "indexing" } as const;
const FAILED = { status: "failed", errorCode: "index.too_large" } as const;

// Pinned and public, so that an answer of its index would be kept a day.
const mount = mountAt(`/gh/acme/pack@${COMMIT}`, { commit: COMMIT, outcome: INDEXING });
const SKILL_URI = "skill://gh/acme/pack/ads/SKILL.md";

const TOOLS = [
  ["browse_repo", {}],
  ["search_repo", { query: "ads" }],
  ["load_skill", { path: "ads/SKILL.md" }],
  ["read_repo_file", { path: "README.md" }],
] as const;

/** What each tool answers over the index, and what of it was logged as a failure of ours. */
async function toolsOver(index: () => Promise<IndexOutcome>) {
  const logged: unknown[] = [];
  const client = await clientOfMount(mount, {
    now: 0,
    index,
    logger: { warn: () => {}, error: (fields) => logged.push(fields) },
  });
  const answers = [];
  for (const [name, args] of TOOLS) {
    const { isError, content } = await client.callTool({ name, arguments: args });
    answers.push({ isError: isError === true, content });
  }
  await client.close();
  return { answers, logged };
}

const everyTool = (isError: boolean, text: string) =>
  TOOLS.map(() => ({ isError, content: [{ type: "text", text }] }));

/** Asks a route of the mount for what it reads. */
async function ask(
  route: string,
  query: string,
  index: () => Promise<IndexOutcome>,
  logged: unknown[] = [],
) {
  const app = routesOf(mount, {
    reader: readerOf(index),
    logger: { warn: () => {}, error: (fields) => logged.push(fields) },
  });
  const answer = await app.request(
    `http://deployment.test/api/v1/${route}/gh/acme/pack@${COMMIT}${query}`,
  );
  expect(answer.headers.get("cache-control"), route).toBe("no-store");
  return {
    status: answer.status,
    retry: answer.headers.get("retry-after"),
    body: await answer.json(),
  };
}

describe("a mount whose commit has no index to read", () => {
  it.each([
    ["browse", ""],
    ["find", "?query=ads"],
    ["skills", "?path=ads/SKILL.md"],
    ["listing", ""],
    ["listing", `?uri=${encodeURIComponent(SKILL_URI)}`],
  ])("says its state as the answer of %s%s", async (route, query) => {
    for (const state of [INDEXING, FAILED]) {
      const answer = await ask(route, query, async () => state);
      expect(answer.status).toBe(200);
      expect(answer.body).toMatchObject(state);
    }
  });

  it.each([
    ["files", "?path=README.md"],
    ["raw", "?path=README.md"],
    ["rows", ""],
    ["code", ""],
  ])("refuses %s%s for now: there is no text to answer with", async (route, query) => {
    for (const [state, code] of [
      [INDEXING, "index.indexing"],
      [FAILED, "index.failed"],
    ] as const) {
      const answer = await ask(route, query, async () => state);
      expect(answer).toMatchObject({ status: 503, body: { error: { code } } });
    }
  });

  it("is said by every tool, as no error of the call while it is being indexed", async () => {
    expect((await toolsOver(async () => INDEXING)).answers).toEqual(
      everyTool(false, INDEXING_NOTICE),
    );
    expect((await toolsOver(async () => FAILED)).answers).toEqual(
      everyTool(true, "This commit could not be indexed (index.too_large). Try again later."),
    );
  });

  it("lists no skill for a few seconds, and refuses to read one", async () => {
    const answer = z.looseObject({});
    for (const [state, said] of [
      [INDEXING, "The commit is being indexed; retry shortly."],
      [FAILED, "This commit could not be indexed (index.too_large)."],
    ] as const) {
      const client = await clientOfMount(mount, { now: 0, index: async () => state });
      expect(await client.request({ method: "skills/list", params: {} }, answer)).toMatchObject({
        skills: [],
        ttlMs: 5_000,
      });
      for (const method of ["skills/get", "resources/read", "resources/directory/read"]) {
        await expect(
          client.request({ method, params: { uri: SKILL_URI } }, answer),
          method,
        ).rejects.toThrow(said);
      }
      await client.close();
    }
  });
});

describe("a mount that cannot be read because something failed", () => {
  const SECRET = "connection to db.internal refused";
  const failing = (error: Error) => async (): Promise<IndexOutcome> => {
    throw error;
  };

  it.each<readonly [string, Error, number, string | null, string]>([
    [
      "a git host that says when to come back",
      new GitHostError("rate_limited", SECRET, { retryAfterSeconds: 90 }),
      503,
      "90",
      "mount.rate_limited",
    ],
    [
      "a git host that does not",
      new GitHostError("rate_limited", SECRET),
      503,
      null,
      "mount.rate_limited",
    ],
    [
      "a git host that is away",
      new GitHostError("transient", SECRET),
      503,
      null,
      "mount.unavailable",
    ],
    ["a fault of ours", new Error(SECRET), 500, null, "internal"],
  ])(
    "tells a route of %s, without what the failure said",
    async (_what, error, status, retry, code) => {
      for (const [route, query] of [
        ["mounts", ""],
        ["browse", ""],
        ["find", ""],
        ["skills", "?path=ads/SKILL.md"],
        ["listing", ""],
        ["files", "?path=README.md"],
        ["raw", "?path=README.md"],
        ["rows", ""],
        ["code", ""],
      ] as const) {
        const logged: unknown[] = [];
        const answer = await ask(route, query, failing(error), logged);
        expect(answer, route).toMatchObject({ status, retry, body: { error: { code } } });
        expect(JSON.stringify(answer.body), route).not.toContain(SECRET);
        // Only a fault of ours is one to look at.
        expect(logged, route).toEqual(code === "internal" ? [{ err: error }] : []);
      }
    },
  );

  it.each<readonly [string, Error, string, boolean]>([
    [
      "a git host that takes no more requests",
      new GitHostError("rate_limited", SECRET),
      "The git host is rate limiting requests. Try again later.",
      false,
    ],
    [
      "a fault of ours",
      new Error(SECRET),
      "The tool failed on the server side. Try again later.",
      true,
    ],
  ])("tells a tool of %s, without what the failure said", async (_what, error, said, ours) => {
    // The index is there, and the text of what it names cannot be had.
    const { index } = await packOf({
      "README.md": "# Pack\n",
      "ads/SKILL.md": "---\nname: ads\ndescription: Writes ad copy.\n---\n# Ads\n",
    });
    const blobs = { ...index.blobs, read: async () => Promise.reject(error) };
    const { answers, logged } = await toolsOver(async () => ({
      status: "ready",
      index: { ...index, blobs },
    }));
    // Browsing and searching read no text here; loading a skill and reading a file do.
    expect(answers.slice(2)).toEqual(everyTool(true, said).slice(2));
    expect(logged).toEqual(
      ours ? ["load_skill", "read_repo_file"].map((tool) => ({ err: error, tool })) : [],
    );
  });
});
