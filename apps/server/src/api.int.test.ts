import type { Client } from "@modelcontextprotocol/client";
import {
  GitHostError,
  INDEXING_NOTICE,
  INSTRUCTIONS_MAX_LENGTH,
  type IndexEntry,
  NO_LICENSE,
  PROVENANCE_NOTICE,
  restFindSchema,
  restListedSchema,
  restListingSchema,
  restSkillSchema,
} from "@skillcdn/core";
import {
  claimSnapshot,
  createBlobStore,
  createDatabase,
  ensureSnapshot,
  findCachedRef,
  saveCachedRef,
  writeSnapshotIndex,
} from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { gitBlobHash, INDEX_VERSION } from "@skillcdn/indexer";
import { SURFACE_TTL_MS } from "@skillcdn/serve";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as z from "zod";
import { securityTxt } from "./http/security-txt.js";
import { standingClock } from "./testing/clock.js";
import { createFixtureHost, type FixtureHost, fixtureCommits } from "./testing/fixture-host.js";
import { createFixtureLogin } from "./testing/fixture-login.js";
import { CURRENT_REVISION, createHarness, type HarnessOptions } from "./testing/harness.js";
import {
  addressOf,
  answerOf,
  indexed,
  mountOf,
  mountService,
  readyOf,
  repoOf,
} from "./testing/mounts.js";
import { initialize, limitsOf, MCP_HEADERS, mcp, rpc, rpcResultOf } from "./testing/requests.js";
import { call, listedPaths } from "./testing/tool-text.js";

let testDatabase: TestDatabase;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});

afterAll(async () => {
  await testDatabase?.drop();
});

const harness = (options: HarnessOptions = {}) => createHarness(testDatabase, options);

/** The tools of an address, in the order a client is given them. */
const TOOLS = ["browse_repo", "search_repo", "load_skill", "read_repo_file"];

describe("process endpoints", () => {
  it("reports liveness and readiness", async () => {
    const { request } = harness();
    expect((await request("/healthz")).status).toBe(200);
    const ready = await request("/readyz");
    expect(ready.status).toBe(200);
    expect(await ready.json()).toEqual({ status: "ready" });
    expect((await request("/nothing-here")).status).toBe(404);
  });

  it("is alive and not ready while it stops, and over a database the migrations have not reached", async () => {
    // Every server has the database `postgres`, which nobody migrates.
    const url = new URL(testDatabase.connectionString);
    url.pathname = "/postgres";
    const unmigrated = createDatabase({ connectionString: url.href, maxConnections: 1 });
    try {
      for (const [h, status] of [
        [harness({ isShuttingDown: () => true }), "shutting_down"],
        [createHarness({ ...testDatabase, database: unmigrated }), "schema_behind"],
      ] as const) {
        const ready = await h.request("/readyz");
        expect(ready.status).toBe(503);
        expect(ready.headers.get("cache-control")).toBe("no-store");
        expect(await ready.json()).toMatchObject({ status });
        expect((await h.request("/healthz")).status).toBe(200);
      }
    } finally {
      await unmigrated.close();
    }
  });
});

describe("the proof of the hostname an app directory asks for", () => {
  const PATH = "/.well-known/openai-apps-challenge";

  it("answers the operator's token as plain text and nothing else, for nobody to keep", async () => {
    const token = "oa-challenge_1.2~3+/=";
    const { request } = harness({ openaiAppsChallenge: token });
    const response = await request(PATH);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/plain; charset=UTF-8");
    // A cache that kept the answer, or the absence of one, would fail the check that follows
    // the operator setting or changing the token.
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    // The token itself, with no line end after it: the directory compares what it reads.
    expect(await response.text()).toBe(token);
    expect((await request(PATH, { method: "HEAD" })).status).toBe(200);
    // Nothing else is under the path, and nothing is written there.
    expect((await request(`${PATH}/more`)).status).toBe(404);
    expect((await request(PATH, { method: "POST", body: "another" })).status).toBe(404);
  });

  it("is not there on a deployment that was given no token", async () => {
    const response = await harness().request(PATH);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: { code: "not_found", message: "There is nothing at this path." },
    });
  });
});

describe("where a security report goes (RFC 9116)", () => {
  const PATH = "/.well-known/security.txt";
  const securityContact = {
    contacts: ["mailto:security@example.com", "https://example.com/security"],
    policy: "https://example.com/policy",
  };
  const PUBLIC_URL = "https://skills.example.com";
  const ASKED = "2026-12-28T10:20:30.987Z";
  // The text is pinned where it is made (`http/security-txt.test.ts`): here, that the file is
  // written from what the deployment was told, its public origin and its clock.
  const FILE = securityTxt(securityContact, { publicUrl: PUBLIC_URL, now: new Date(ASKED) });

  it("answers the operator's contacts as the file of the RFC, to anyone, as often as asked", async () => {
    const stats = { count: vi.fn(), client: vi.fn() };
    const h = harness({
      securityContact,
      publicUrl: PUBLIC_URL,
      allowedHosts: ["packs.example"],
      clock: standingClock(ASKED),
      rateLimits: limitsOf("discover=1/3600 index=1/3600 search=1/3600"),
      stats,
    });
    const from = { peer: "203.0.113.9", host: "skills.example.com" };

    const response = await h.request(PATH, undefined, from);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    // It says until when it holds, from the moment it was asked for: nobody keeps the answer.
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe(FILE);
    expect(FILE).toContain(`Canonical: ${PUBLIC_URL}${PATH}`);

    const head = await h.request(PATH, { method: "HEAD" }, from);
    expect(head.status).toBe(200);
    expect(head.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await head.text()).toBe("");

    // Under another name of the deployment the file is the same, and names the public origin
    // as where it is; under a name that is not the deployment's nothing is answered.
    const aliased = await h.request(PATH, undefined, { ...from, host: "packs.example" });
    expect(await aliased.text()).toBe(FILE);
    expect((await h.request(PATH, undefined, { ...from, host: "elsewhere.example" })).status).toBe(
      421,
    );

    // The same to whoever asks, whatever they present, however often.
    const presented = { authorization: "Bearer nothing", cookie: "skillcdn_session=nothing" };
    for (let asked = 0; asked < 5; asked += 1) {
      const again = await h.request(PATH, { headers: presented }, from);
      expect(again.status).toBe(200);
      expect(again.headers.get("www-authenticate")).toBeNull();
      expect(await again.text()).toBe(FILE);
    }

    // Nothing else is under the path, and nothing is written there.
    expect((await h.request(`${PATH}/more`, undefined, from)).status).toBe(404);
    expect((await h.request(PATH, { method: "POST", body: "another" }, from)).status).toBe(404);

    // Reading it is no use of a pack: nothing is counted, and the git host is asked nothing.
    expect(stats.count).not.toHaveBeenCalled();
    expect(stats.client).not.toHaveBeenCalled();
    expect(h.usage).toEqual([]);
    expect(h.host.calls.getRepository).toBe(0);
  });

  it("is not there on a deployment that was given no contact", async () => {
    const { request } = harness({ publicUrl: "https://skills.example.com" });
    const response = await request(PATH);
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toContain("application/json");
    const nothing = await request("/.well-known/nothing-here");
    expect(nothing.status).toBe(404);
    // In the words of any path that is nothing.
    expect(await response.json()).toEqual(await nothing.json());
    expect((await request(PATH, { method: "HEAD" })).status).toBe(404);
  });
});

describe("behind a reverse proxy", () => {
  const accessLine = (logs: Record<string, unknown>[], path: string) =>
    logs.find((line) => line.msg === "request" && line.path === path);

  it("believes forwarding headers and request ids only from a trusted proxy", async () => {
    const { request, logs } = harness({ trustedProxies: ["10.0.0.0/8"] });
    const headers = { "x-forwarded-for": "198.51.100.7", "x-request-id": "edge-1234" };

    const trusted = await request("/via-proxy", { headers }, { peer: "10.1.2.3" });
    expect(trusted.headers.get("x-request-id")).toBe("edge-1234");
    expect(accessLine(logs, "/via-proxy")).toMatchObject({
      requestId: "edge-1234",
      clientAddress: "198.51.100.7",
      method: "GET",
      status: 404,
    });

    const direct = await request("/direct", { headers }, { peer: "203.0.113.9" });
    const generated = direct.headers.get("x-request-id");
    expect(generated).toMatch(/^[0-9a-f-]{36}$/);
    expect(accessLine(logs, "/direct")).toMatchObject({
      requestId: generated,
      clientAddress: "203.0.113.9",
    });
  });

  it("reads the client address from the configured header", async () => {
    const { request, logs } = harness({
      trustedProxies: ["127.0.0.1"],
      clientIpHeader: "x-real-ip",
    });
    await request("/real-ip", { headers: { "x-real-ip": "198.51.100.8" } }, { peer: "127.0.0.1" });
    expect(accessLine(logs, "/real-ip")).toMatchObject({ clientAddress: "198.51.100.8" });
  });

  it("logs the path without its query, and leaves probes out of the log", async () => {
    const { request, logs } = harness();
    await request("/somewhere?token=not-for-the-log", {}, { peer: "203.0.113.9" });
    await request("/healthz", {}, { peer: "203.0.113.9" });
    await request("/readyz", {}, { peer: "203.0.113.9" });
    expect(JSON.stringify(logs)).not.toContain("not-for-the-log");
    expect(accessLine(logs, "/somewhere")).toBeDefined();
    expect(logs.filter((line) => line.msg === "request")).toHaveLength(1);
  });

  it("logs the page of a search without the term that was searched for", async () => {
    const { request, logs } = harness();
    await request("/search/quarterly%20figures", {}, { peer: "203.0.113.9" });
    await request("/search/quarterly figures/more", {}, { peer: "203.0.113.9" });
    expect(JSON.stringify(logs)).not.toContain("quarterly");
    expect(logs.filter((line) => line.msg === "request" && line.path === "/search/")).toHaveLength(
      2,
    );
    // The page of the box has no term, and is logged as it was asked for.
    await request("/search", {}, { peer: "203.0.113.9" });
    expect(accessLine(logs, "/search")).toBeDefined();
  });

  it("gives MCP responses a request id too", async () => {
    // A commit of its own: the first test to index the default one counts the host's calls.
    const h = harness({ host: createFixtureHost("request-id") });
    const response = await mcp(h, `/gh/acme/multi-skill@${fixtureCommits("request-id").main}`);
    expect(response.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("a multi-skill repository", () => {
  it("serves browse_repo, search_repo, load_skill and read_repo_file to an MCP client", async () => {
    const { connect, host, usage } = harness();
    const client = await connect("/gh/acme/multi-skill");

    const tools = await client.listTools();
    expect(tools.tools.map((tool) => tool.name)).toEqual(TOOLS);
    // Each says that it reads and that it destroys nothing, outright (docs/specs/tools.md).
    expect(
      tools.tools.every(
        (tool) =>
          tool.annotations?.readOnlyHint === true && tool.annotations.destructiveHint === false,
      ),
    ).toBe(true);

    const listing = await call(client, "browse_repo", { path: "skills" });
    expect(listing.isError).toBe(false);
    expect(listing.text).toContain(
      `Acme/multi-skill (commit ${fixtureCommits().main.slice(0, 7)})`,
    );
    expect(listing.text).toContain("skill: skills/incident-review/SKILL.md (incident-review)");
    expect(listing.text).toContain("skill: skills/release-notes/SKILL.md (release-notes)");
    expect((await call(client, "browse_repo", { path: "docs" })).text).toContain(
      "file: docs/getting-started.md",
    );
    // A root overview is offered at the root, not as a skill or a child of skills/.
    expect(listing.text).not.toContain("README.md");
    // A skill's own files come with the skill, not on their own.
    expect(listing.text).not.toContain("references/style.md");
    expect(listing.text).toContain(PROVENANCE_NOTICE);

    const search = await call(client, "search_repo", { query: "how do I run a blameless review?" });
    expect(search.text).toContain("1. skill: incident-review");

    // A skill's file that matches is listed under the skill, which takes its place in the order.
    const fragment = await call(client, "search_repo", { query: "style guide" });
    expect(fragment.text).toContain("1. skill: release-notes (skills/release-notes/SKILL.md)");
    // The files that matched, on one line and by their paths in the skill's folder (ADR-0136).
    expect(fragment.text).toContain("   Matching files in its folder: references/style.md\n");
    expect(fragment.text).not.toContain("document: skills/release-notes/references/style.md");

    const skill = await call(client, "load_skill", { path: "skills/release-notes/SKILL.md" });
    expect(skill.isError).toBe(false);
    expect(skill.text).toContain("Skill: release-notes");
    expect(skill.text).toContain("- skills/release-notes/references/style.md");
    expect(skill.text).toContain("Group them into");
    expect(skill.text).not.toContain("name: release-notes");

    const byDirectory = await call(client, "load_skill", {
      path: "skills/incident-review/SKILL.md",
    });
    expect(byDirectory.text).toContain("Skill: incident-review");
    expect(byDirectory.text).toContain("- skills/incident-review/scripts/collect.sh");

    const reference = await call(client, "read_repo_file", {
      path: "skills/release-notes/references/style.md",
    });
    expect(reference.text).toContain("Lead with the benefit to the reader.");

    // A script is not searchable, but it is readable: fetched on demand, as text, never run.
    const script = await call(client, "read_repo_file", {
      path: "skills/incident-review/scripts/collect.sh",
    });
    expect(script.text).toContain("#!/bin/sh");

    expect(host.calls.getTree).toBe(1);
    expect(
      usage.filter((event) => event.type === "tool_call").map((event) => event.subject),
    ).toEqual([
      "browse_repo",
      "browse_repo",
      "search_repo",
      "search_repo",
      "load_skill",
      "load_skill",
      "read_repo_file",
      "read_repo_file",
    ]);
    expect(usage.some((event) => event.type === "index_completed")).toBe(true);
    await client.close();
  });

  it("pages long files and explains what it cannot read", async () => {
    const host = createFixtureHost("paging");
    host.addFile("docs/long.md", `# Long\n\n${"0123456789".repeat(200)}`);
    host.addFile("docs/huge.md", new Uint8Array(5000).fill(0x61));
    host.addFile("assets/logo.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 0xff]));
    const client = await harness({ host }).connect(
      `/gh/acme/single-skill@${fixtureCommits("paging").main}`,
    );
    await call(client, "browse_repo");

    const first = await call(client, "read_repo_file", { path: "docs/long.md", limit: 1000 });
    expect(first.text).toContain("characters 0 to 1000 of 2008");
    // The range asked for arrived whole: the page says where the file goes on, not to read on.
    expect(first.text).toContain("The file continues at offset 1000.");
    expect(first.text).not.toContain("More follows");
    const second = await call(client, "read_repo_file", { path: "docs/long.md", offset: 1000 });
    expect(second.text).toContain("characters 1000 to 2008 of 2008");

    for (const [path, reason] of [
      ["docs/huge.md", "too large to read"],
      ["assets/logo.png", "not a UTF-8 text file"],
      ["docs/missing.md", "No readable file at docs/missing.md"],
      ["nowhere", "No readable file at nowhere"],
      ["../single-skill/SKILL.md", "Invalid repository-root path"],
      ["/etc/passwd", "Invalid repository-root path"],
    ] as const) {
      const result = await call(client, "read_repo_file", { path });
      expect(result.isError).toBe(true);
      expect(result.text).toContain(reason);
    }
    await client.close();
  });

  it("serves the owner's picture as the icon of an address, from this origin", async () => {
    const host = createFixtureHost("server-icon");
    const commit = fixtureCommits("server-icon").main;
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
    const asked: string[] = [];
    const h = harness({
      host,
      fetch: async (input) => {
        asked.push(input);
        return new Response(png, { headers: { "content-type": "image/png" } });
      },
    });
    const icon = await h.request(`/icon/gh/acme/multi-skill@${commit}/skills`);
    expect(icon.status).toBe(200);
    expect(icon.headers.get("content-type")).toBe("image/png");
    expect(icon.headers.get("cache-control")).toBe("public, max-age=86400");
    expect(icon.headers.get("etag")).toBeTruthy();
    expect(new Uint8Array(await icon.arrayBuffer())).toEqual(png);
    // Fetched from the host by the account's immutable id at the icon's size, without a token.
    expect(asked).toEqual(["https://avatars.githubusercontent.com/u/42?s=128&v=4"]);
    // The same account's picture again is the kept copy, whatever address asks, and HEAD works.
    const head = await h.request(`/icon/gh/acme/multi-skill@${commit}`, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(asked).toHaveLength(1);
    // Nothing for an address that is nothing, and nothing said about why.
    expect((await h.request("/icon/gh/acme/no-such-repo")).status).toBe(404);
    expect((await h.request("/icon/gh/acme")).status).toBe(404);
  });

  it("serves no icon whose bytes are not a raster image, whatever the host called them", async () => {
    const host = createFixtureHost("server-icon-svg");
    const commit = fixtureCommits("server-icon-svg").main;
    const h = harness({
      host,
      fetch: async () =>
        new Response("<svg xmlns='http://www.w3.org/2000/svg'><script/></svg>", {
          headers: { "content-type": "image/png" },
        }),
    });
    expect((await h.request(`/icon/gh/acme/multi-skill@${commit}`)).status).toBe(404);
  });

  it("tells a client what the repository holds as it connects", async () => {
    const host = createFixtureHost("connect-catalog");
    // Pinned, so that the ref cache of the earlier tests does not answer with their commit.
    const commit = fixtureCommits("connect-catalog").main;
    const release = host.holdTrees();
    const h = harness({ host });

    // Until the index is there, the instructions say so and the tools still work.
    const early = await h.connect(`/gh/acme/multi-skill@${commit}`);
    expect(early.getInstructions()).toContain("Acme/multi-skill");
    expect(early.getInstructions()).toContain("The commit is being indexed");
    await early.close();
    release();
    await h.snapshots.idle();

    const client = await h.connect(`/gh/acme/multi-skill@${commit}/skills`);
    const instructions = client.getInstructions() ?? "";
    expect(instructions).toContain(
      `Acme/multi-skill@${commit} (commit ${commit.slice(0, 7)}, under skills)`,
    );
    expect(instructions).toContain("2 skills, 0 documents.");
    expect(instructions).toContain("skills/incident-review/SKILL.md");
    expect(instructions).toContain("skills/release-notes/SKILL.md");
    expect(instructions).toContain("load_skill loads an exact SKILL.md path");
    expect(instructions.length).toBeLessThanOrEqual(INSTRUCTIONS_MAX_LENGTH);
    expect(client.getServerVersion()).toMatchObject({
      name: "skillcdn",
      title: "Acme/multi-skill/skills",
      websiteUrl: `http://skillcdn.test/gh/acme/multi-skill@${commit}/skills`,
      // The owner's picture, from this origin: a client fetches an icon from nowhere else.
      icons: [
        {
          src: `http://skillcdn.test/icon/gh/acme/multi-skill@${commit}/skills`,
          sizes: ["128x128"],
        },
      ],
    });
    // Nothing changes within a connection, so no client is invited to watch for changes.
    expect(client.getServerCapabilities()).toMatchObject({
      tools: { listChanged: false },
      prompts: { listChanged: false },
    });
    const find = (await client.listTools()).tools.find((tool) => tool.name === "browse_repo");
    expect(find?.description).toContain("List a folder's children");
    await client.close();
  });

  it("offers one path-based prompt regardless of the number of skills", async () => {
    const h = harness();
    const first = await h.connect("/gh/acme/multi-skill");
    await call(first, "browse_repo");
    await first.close();

    // The list is what the index knows when the client connects.
    const client = await h.connect("/gh/acme/multi-skill");
    const listed = await client.listPrompts();
    expect(listed.prompts.map((prompt) => [prompt.name, prompt.title])).toEqual([
      ["use_skill", "Use a skill"],
    ]);
    expect(listed.prompts[0]?.arguments).toEqual([
      expect.objectContaining({ name: "path", required: true }),
    ]);

    const prompt = await client.getPrompt({
      name: "use_skill",
      arguments: { path: "skills/release-notes/SKILL.md" },
    });
    const [message] = prompt.messages;
    expect(message?.role).toBe("user");
    const text = message?.content.type === "text" ? message.content.text : "";
    expect(text).toContain("Skill: release-notes");
    expect(text).toContain("- skills/release-notes/references/style.md");
    expect(text).toContain("Group them into");
    expect(h.usage.filter((event) => event.subject === "load_skill")).toHaveLength(1);
    await client.close();
  });

  it("lists directories through browse and directs file reads to it", async () => {
    const client = await harness().connect("/gh/acme/multi-skill");

    const root = await call(client, "browse_repo");
    expect(root.isError).toBe(false);
    expect(root.text).toContain("Folder: repository root");
    expect(root.text).toContain("- directory: docs");
    expect(root.text).toContain("- directory: skills");
    expect(root.text).toContain("Optional overview: read_repo_file README.md");
    expect(listedPaths(root.text)).toHaveLength(2);
    expect((await call(client, "read_repo_file", { path: "README.md" })).isError).toBe(false);

    const skill = await call(client, "browse_repo", { path: "skills/release-notes" });
    expect(skill.text).toContain("Folder: skills/release-notes");
    expect(skill.text).toContain("- directory: skills/release-notes/references");
    expect(skill.text).toContain("- skill: skills/release-notes/SKILL.md (");
    expect((await call(client, "read_repo_file", { path: "skills/release-notes" })).text).toContain(
      "Call browse",
    );

    expect((await call(client, "read_repo_file", { path: "skills/nowhere" })).isError).toBe(true);
    await client.close();
  });

  it("does not publish hidden entries without declarations", async () => {
    const host = createFixtureHost("hidden");
    host.addFile(".editorconfig", "root = true\n");
    host.addFile(".github/workflows/ci.yml", "on: push\n");
    host.addFile("docs/.draft.md", "# Draft\n\nNot for agents.\n");
    const client = await harness({ host }).connect(
      `/gh/acme/multi-skill@${fixtureCommits("hidden").main}`,
    );

    const listing = await call(client, "browse_repo");
    expect(listing.text).toContain("directory: skills; 2 skills");
    expect(listing.text).not.toContain(".draft.md");
    const search = await call(client, "search_repo", { query: "draft agents" });
    expect(search.text).not.toContain(".draft.md");

    const root = await call(client, "browse_repo");
    expect(listedPaths(root.text)).toHaveLength(2);
    expect(root.text).not.toContain(".editorconfig");
    expect(root.text).not.toContain(".github");
    const docs = await call(client, "browse_repo", { path: "docs" });
    expect(docs.text).toContain("- file: docs/getting-started.md (");
    expect(docs.text).not.toContain(".draft.md");
    for (const path of [".editorconfig", ".github", ".github/workflows/ci.yml", "docs/.draft.md"]) {
      expect((await call(client, "read_repo_file", { path })).isError, path).toBe(true);
    }
    await client.close();
  });

  it("confines a sub-path mount to its directory", async () => {
    const client = await harness().connect("/gh/acme/multi-skill@main/skills/release-notes");

    const listing = await call(client, "browse_repo");
    expect(listing.text).toContain("under skills/release-notes");
    expect(listing.text).toContain("skill: skills/release-notes/SKILL.md (release-notes)");
    // The mount is one skill: its files come with the skill, not as documents of the mount.
    expect(listing.text).not.toContain("document: references/style.md");
    expect(listing.text).not.toContain("incident-review");

    expect(
      (await call(client, "load_skill", { path: "skills/release-notes/SKILL.md" })).text,
    ).toContain("- skills/release-notes/references/style.md");
    expect(
      (await call(client, "load_skill", { path: "skills/incident-review/SKILL.md" })).isError,
    ).toBe(true);
    expect(
      (await call(client, "read_repo_file", { path: "skills/release-notes/references/style.md" }))
        .isError,
    ).toBe(false);
    expect((await call(client, "read_repo_file", { path: "references/style.md" })).isError).toBe(
      true,
    );
    // The file exists in the repository, outside the mount: it must look like it does not exist.
    expect(
      (await call(client, "read_repo_file", { path: "docs/getting-started.md" })).isError,
    ).toBe(true);
    await client.close();
  });

  it("resolves refs that contain a slash", async () => {
    const client = await harness().connect("/gh/acme/multi-skill@release/1.2:docs");
    const listing = await call(client, "browse_repo");
    expect(listing.text).toContain(
      `Acme/multi-skill@release/1.2 (commit ${fixtureCommits().release.slice(0, 7)}, under docs)`,
    );
    expect(listing.text).toContain("file: docs/getting-started.md");
    await client.close();
  });
});

describe("other repository shapes", () => {
  it("treats a root manifest as one skill that owns the repository", async () => {
    const h = harness();
    const early = await h.connect("/gh/acme/single-skill");
    await early.close();
    await h.snapshots.idle();
    const client = await h.connect("/gh/acme/single-skill");
    // The skill is in no folder, so the instructions introduce it by name.
    expect(client.getInstructions()).toContain("1 skill, ");
    expect(client.getInstructions()).toContain("SKILL.md: Writes commit messages");
    const skill = await call(client, "load_skill", { path: "SKILL.md" });
    expect(skill.text).toContain("Relative paths in the instructions start at the mounted root.");
    expect(skill.text).toContain("- references/checklist.md");
    expect(skill.text).toContain("License: Apache-2.0");
    await client.close();
  });

  it("skips broken manifests, keeps serving the rest, and says what was skipped and why", async () => {
    const h = harness();
    await (await h.connect("/gh/acme/hostile")).close();
    await h.snapshots.idle();
    const client = await h.connect("/gh/acme/hostile");
    // The instructions count what could not be read, so that a model asked for one of those
    // skills by name does not look for it in vain.
    expect(client.getInstructions()).toContain("3 skills, 0 documents.");
    expect(client.getInstructions()).toMatch(
      /7 index issues reported \(skills\/alias-bomb\/SKILL\.md, skills\/bad-yaml\/SKILL\.md, skills\/colon-in-description\/SKILL\.md\)/,
    );

    const listing = await call(client, "browse_repo", { path: "skills", limit: 25 });
    expect(listing.text).toContain("skill: skills/Loud_Name/SKILL.md (Loud Name)");
    expect(listing.text).toContain("skill: skills/commented-value/SKILL.md (commented-value)");
    expect(listing.text).toContain("skill: skills/valid-neighbor/SKILL.md (valid-neighbor)");
    expect(listing.text).not.toContain("skill: alias-bomb");
    expect(listing.text).not.toContain("skill: tagged");
    // A SKILL.md that cannot be read as a skill is no document of the mount, but it stays
    // readable, so that the author can see what was found; the listing says why it is missing.
    expect(listing.text).not.toContain("document: skills/no-front-matter/SKILL.md");
    expect(listing.text).toContain("Index diagnostics (3 of 7):");
    expect(listing.text).toContain(
      '- skills/colon-in-description/SKILL.md (invalid_front_matter): front-matter is not valid YAML (BLOCK_AS_IMPLICIT_KEY): the value of "description" contains ": "; quote the value or write it as a block scalar (>)',
    );
    expect(listing.text).toContain("4 more; inspect the source manifests");
    const unread = await call(client, "read_repo_file", {
      path: "skills/no-front-matter/SKILL.md",
    });
    expect(unread.isError).toBe(false);
    expect(unread.text).toContain("No front-matter");

    // Among search results, one line points at the listing.
    const search = await call(client, "search_repo", { query: "neighbor" });
    expect(search.text).toContain("1. skill: valid-neighbor");
    expect(search.text).toContain("Note: 7 index issues reported; browse_repo provides details.");
    expect(search.text).not.toContain("BLOCK_AS_IMPLICIT_KEY");

    const loud = await call(client, "load_skill", { path: "skills/Loud_Name/SKILL.md" });
    expect(loud.isError).toBe(false);
    expect(loud.text).toContain("Warnings for the skill author:");
    // A value cut at a hash is served as YAML read it, and the author is told.
    const commented = await call(client, "load_skill", { path: "skills/commented-value/SKILL.md" });
    expect(commented.text).toContain("Description: Greets people\n");
    expect(commented.text).toContain('- the value of "description" is cut at " #"');

    // Asking for a skill that could not be read gets the reason, not only the list of the rest.
    const unknown = await call(client, "load_skill", {
      path: "skills/colon-in-description/SKILL.md",
    });
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain(
      "Available: skills/Loud_Name/SKILL.md, skills/commented-value/SKILL.md, skills/valid-neighbor/SKILL.md.",
    );
    expect(unknown.text).toContain(
      '- skills/colon-in-description/SKILL.md (invalid_front_matter): front-matter is not valid YAML (BLOCK_AS_IMPLICIT_KEY): the value of "description" contains ": "',
    );
    await client.close();
  });
});

describe("a repository with a manifest", () => {
  /** Connects once so that indexing starts, waits for it, and connects to the ready index. */
  async function connectIndexed(h: ReturnType<typeof harness>, address: string): Promise<Client> {
    await (await h.connect(address)).close();
    await h.snapshots.idle();
    return h.connect(address);
  }

  it("introduces itself, serves only what it declares, and hands its rules over with every skill", async () => {
    const h = harness();
    const client = await connectIndexed(h, "/gh/acme/with-manifest");
    expect(client.getInstructions()).toContain("Skills and documents from Acme/with-manifest");
    expect(client.getInstructions()).toContain("The playbooks every Acme team runs.");
    expect(client.getInstructions()).toContain("1 skill, 1 document. Written in en");
    expect(client.getInstructions()).toContain("load_skill loads an exact SKILL.md path");
    expect(client.getServerVersion()).toMatchObject({ title: "Acme playbooks" });

    const listing = await call(client, "browse_repo");
    expect(listing.text).toContain("directory: skills; 1 skill");
    expect((await call(client, "browse_repo", { path: "docs" })).text).toContain(
      "file: docs/guide.md",
    );
    expect(listing.text).toContain("Optional overview: read_repo_file README.md");
    expect(listing.text).not.toContain("notes/");
    expect((await call(client, "search_repo", { query: "not served" })).text).not.toContain(
      "private.md",
    );

    const root = await call(client, "browse_repo");
    expect(listedPaths(root.text)).toHaveLength(2);
    expect(root.text).toContain("- directory: docs");
    expect(root.text).toContain("- directory: skills");
    expect(root.text).not.toContain("- file: SKILLCDN.md");
    expect((await call(client, "read_repo_file", { path: "README.md" })).isError).toBe(false);
    for (const path of ["notes/private.md", "scripts/check.mjs", "notes"]) {
      expect((await call(client, "read_repo_file", { path })).isError, path).toBe(true);
    }
    expect((await call(client, "read_repo_file", { path: "SKILLCDN.md" })).text).toContain(
      "name: Acme playbooks",
    );
    expect((await call(client, "read_repo_file", { path: "docs/guide.md" })).isError).toBe(false);

    const skill = await call(client, "load_skill", { path: "skills/greeting/SKILL.md" });
    expect(skill.text).toContain(
      "--- applicable rules: SKILLCDN.md ---\n# Rules for every skill in this repository\n\n- Ask when a choice changes the result",
    );
    expect(skill.text.indexOf("--- applicable rules")).toBeLessThan(
      skill.text.indexOf("--- instructions"),
    );
    // The file the skill declares as needed on every run comes with it, after the instructions.
    expect(skill.text).toContain("- skills/greeting/references/tone.md (included below)");
    expect(skill.text).toContain(
      "--- included file: skills/greeting/references/tone.md ---\n# Tone\n\nWarm and brief.",
    );
    expect(skill.text.indexOf("--- instructions")).toBeLessThan(
      skill.text.indexOf("--- included file"),
    );
    // Translations are for people; a model reads the original.
    expect(skill.text).not.toContain("인사말");
    const prompt = await client.getPrompt({
      name: "use_skill",
      arguments: { path: "skills/greeting/SKILL.md" },
    });
    expect(prompt.messages[0]?.content).toMatchObject({ type: "text" });
    expect(JSON.stringify(prompt.messages[0]?.content)).toContain("applicable rules");
    expect(JSON.stringify(prompt.messages[0]?.content)).toContain("included file");
    await client.close();
  });

  it("governs a sub-path mount from above it", async () => {
    const client = await connectIndexed(harness(), "/gh/acme/with-manifest@main/skills");
    expect(client.getInstructions()).toContain("Acme playbooks");
    const skill = await call(client, "load_skill", { path: "skills/greeting/SKILL.md" });
    expect(skill.text).toContain("--- applicable rules: SKILLCDN.md ---");
    // The manifest lies outside the mount, so it cannot be read from here.
    expect((await call(client, "read_repo_file", { path: "SKILLCDN.md" })).isError).toBe(true);
    await client.close();
  });

  it("withholds descendants when the manifest policy cannot be read", async () => {
    const host = createFixtureHost("broken-manifest");
    host.addFile("SKILLCDN.md", "---\nname: Broken\n---\n# No description\n");
    const client = await connectIndexed(
      harness({ host }),
      `/gh/acme/multi-skill@${fixtureCommits("broken-manifest").main}`,
    );
    expect(client.getInstructions()).toContain("Skills and documents from");
    expect(client.getInstructions()).not.toContain("Broken");
    const listing = await call(client, "browse_repo");
    expect(listedPaths(listing.text)).toEqual([]);
    expect(listing.text).toContain("SKILLCDN.md (invalid_description)");
    expect((await call(client, "read_repo_file", { path: "README.md" })).isError).toBe(true);
    // The file itself stays readable, so the author can see what was found.
    expect((await call(client, "read_repo_file", { path: "SKILLCDN.md" })).isError).toBe(false);
    const excluded = await call(client, "load_skill", { path: "skills/release-notes/SKILL.md" });
    expect(excluded.isError).toBe(true);
    expect(excluded.text).toContain("No skill at");
    expect(
      (await call(client, "read_repo_file", { path: "skills/release-notes/SKILL.md" })).isError,
    ).toBe(true);
    expect((await call(client, "search_repo", { query: "release" })).text).toContain(
      "No results for",
    );
    await client.close();
  });

  it("keeps its files out of reach while the commit is still being indexed", async () => {
    const host = createFixtureHost("manifest-indexing");
    host.addFile("skills/broken/SKILL.md", "Invalid declaration.");
    host.addFile("skills/broken/notes.md", "Undeclared supporting file.");
    host.addFile("skills/greeting/references/wait.md", "Declared support.");
    const release = host.holdTrees();
    const { connect, snapshots } = harness({ host });
    const client = await connect(
      `/gh/acme/with-manifest@${fixtureCommits("manifest-indexing").main}`,
    );
    try {
      await vi.waitFor(() => expect(host.calls.getTree).toBe(1));
      for (const path of [
        ".",
        "docs/guide.md",
        "skills/greeting/SKILL.md",
        "skills/broken/notes.md",
        "skills/greeting/references/wait.md",
      ]) {
        const reading = await call(client, "read_repo_file", { path });
        expect(reading, path).toEqual({ text: INDEXING_NOTICE, isError: false });
      }
      // A read that asked the host for its file would have asked for the tree it is held in.
      expect(host.calls).toMatchObject({ getTree: 1, readBlob: 0 });

      release();
      await snapshots.idle();
      expect((await call(client, "read_repo_file", { path: "docs/guide.md" })).isError).toBe(false);
      expect(
        (await call(client, "read_repo_file", { path: "skills/broken/notes.md" })).isError,
      ).toBe(true);
      expect(
        (await call(client, "read_repo_file", { path: "skills/greeting/references/wait.md" }))
          .isError,
      ).toBe(false);
    } finally {
      release();
      await snapshots.idle();
      await client.close();
    }
  });
});

describe("a repository the operator vouches for", () => {
  it("carries no provenance notice on its default branch, while every other mount does", async () => {
    const h = harness();
    await h.lists.add("verified", "/gh/Acme/single-skill");
    const vouched = await h.connect("/gh/acme/single-skill");
    const skill = await call(vouched, "load_skill", { path: "SKILL.md" });
    expect(skill.isError).toBe(false);
    expect(skill.text).not.toContain(PROVENANCE_NOTICE);
    expect((await call(vouched, "read_repo_file", { path: "SKILL.md" })).text).not.toContain(
      PROVENANCE_NOTICE,
    );
    await vouched.close();

    // The word given holds for the default branch; another ref is whatever it is.
    const release = await h.connect("/gh/acme/single-skill@release/1.2:");
    expect((await call(release, "browse_repo")).text).toContain(PROVENANCE_NOTICE);
    await release.close();

    const other = await h.connect("/gh/acme/multi-skill");
    expect((await call(other, "browse_repo")).text).toContain(PROVENANCE_NOTICE);
    await other.close();

    await h.lists.remove("verified", "/gh/Acme/single-skill");
    const withdrawn = await h.connect("/gh/acme/single-skill");
    expect((await call(withdrawn, "browse_repo")).text).toContain(PROVENANCE_NOTICE);
    await withdrawn.close();
  });
});

describe("a repository the operator blocks", () => {
  it("answers exactly as one that does not exist, for every route", async () => {
    const h = harness();
    const missing = await h.request("/gh/acme/does-not-exist", { method: "POST", body: "{}" });
    await h.lists.add("blocked", "/gh/acme/multi-skill");
    const blocked = await h.request("/gh/acme/multi-skill", { method: "POST", body: "{}" });
    expect(blocked.status).toBe(missing.status);
    expect(await blocked.text()).toBe(await missing.text());
    const rest = await h.request("/api/v1/mounts/gh/acme/multi-skill");
    expect(rest.status).toBe(404);
    expect(await rest.json()).toMatchObject({ error: { code: "mount.repo_not_found" } });
    await h.lists.remove("blocked", "/gh/acme/multi-skill");
    expect((await h.request("/api/v1/mounts/gh/acme/multi-skill")).status).toBe(200);
  });
});

describe("addresses that cannot be served", () => {
  it("answers a missing and a private repository identically", async () => {
    const { request } = harness();
    const missing = await request("/gh/acme/does-not-exist", { method: "POST", body: "{}" });
    const hidden = await request("/gh/acme/private-repo", { method: "POST", body: "{}" });
    expect(missing.status).toBe(404);
    expect(hidden.status).toBe(404);
    expect(await hidden.json()).toEqual(await missing.json());
  });

  it("remembers that a name does not exist instead of asking the host every time", async () => {
    const { request, host } = harness();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await request("/gh/acme/never-existed", { method: "POST", body: "{}" });
      expect(response.status).toBe(404);
    }
    expect(host.calls.getRepository).toBe(1);
  });

  it("shares that a name does not exist with every process, for as long as it is believed", async () => {
    const clock = standingClock();
    const ask = async (process: ReturnType<typeof harness>) => {
      const response = await process.request("/gh/acme/nowhere-for-anyone", {
        method: "POST",
        body: "{}",
      });
      expect(response.status).toBe(404);
      return process.host.calls.getRepository;
    };
    expect(await ask(harness({ clock }))).toBe(1);
    // Another process has a memory of its own, and finds the note the first one left.
    expect(await ask(harness({ clock }))).toBe(0);
    // A note is believed as long as the first process believes its own, and no longer.
    clock.advance(61_000);
    expect(await ask(harness({ clock }))).toBe(1);
    // A note from a clock that runs ahead is not believed at all.
    clock.advance(-3_600_000);
    expect(await ask(harness({ clock }))).toBe(1);
  });

  it("rejects malformed addresses before touching the git host", async () => {
    const { request, host } = harness();
    for (const path of [
      "/gh/acme",
      "/gh/acme/multi-skill/",
      "/gh/acme/multi-skill@release%2F1.2",
    ]) {
      const response = await request(path, { method: "POST", body: "{}" });
      expect(response.status).toBe(400);
      expect(((await response.json()) as { error: { code: string } }).error.code).toMatch(
        /^address\./,
      );
    }
    expect(host.calls.getRepository).toBe(0);
  });

  it("points at the ref terminator when a ref is not found", async () => {
    const { request } = harness();
    const response = await request("/gh/acme/multi-skill@release/1.3", {
      method: "POST",
      body: "{}",
    });
    expect(response.status).toBe(404);
    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("mount.ref_not_found");
    expect(body.error.message).toContain('"@release/1.3:"');
  });

  it("serves a commit hash only when the host confirms it as the repository's own", async () => {
    const host = createFixtureHost("pinned-own");
    const { request } = harness({ host });
    const own = fixtureCommits("pinned-own").main;
    // A commit the host does not confirm: one that is nowhere, or one of a fork of the
    // repository, which a host serves under the repository's name all the same.
    const foreign = "f".repeat(40);
    expect((await request(`/api/v1/mounts/gh/acme/licensed@${own}`)).status).toBe(200);
    const refused = await request(`/api/v1/mounts/gh/acme/licensed@${foreign}`);
    expect(refused.status).toBe(404);
    expect(await refused.json()).toEqual({
      error: {
        code: "mount.ref_not_found",
        message:
          "The commit was not found in the history of this repository's default branch. A commit hash is served from there only; address anything else by the name of its branch or tag.",
      },
    });

    // What an older release remembered about a commit was only that it exists, under the bare
    // hash. That is not looked at: the host is asked, and what it confirms is kept under a key
    // of its own.
    const repo = await repoOf(testDatabase.database, "licensed");
    const scope = { accountId: repo.accountId, repoId: repo.id };
    const remembered = "e".repeat(40);
    await saveCachedRef(testDatabase.database, scope, remembered, remembered, new Date());
    const asked = host.calls.resolveRef;
    expect((await request(`/api/v1/mounts/gh/acme/licensed@${remembered}`)).status).toBe(404);
    expect(host.calls.resolveRef).toBe(asked + 1);
    expect(await findCachedRef(testDatabase.database, scope, `commit:${own}`)).toMatchObject({
      commitSha: own,
    });
    expect(await findCachedRef(testDatabase.database, scope, own)).toBeUndefined();
    // Confirmed once, a pinned commit is not asked about again; refused, it is not asked about
    // again for as long as a ref is believed (ADR-0155).
    expect((await request(`/api/v1/mounts/gh/acme/licensed@${own}`)).status).toBe(200);
    expect((await request(`/api/v1/mounts/gh/acme/licensed@${foreign}`)).status).toBe(404);
    expect(host.calls.resolveRef).toBe(asked + 1);
  });

  it("asks the entitlements port before serving", async () => {
    const { request } = harness({
      entitlements: { check: async () => ({ allowed: false, reason: "Not available." }) },
    });
    const response = await request("/gh/acme/multi-skill", { method: "POST", body: "{}" });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: { code: "mount.not_allowed", message: "Not available." },
    });
  });

  it("refuses oversized request bodies", async () => {
    const { request } = harness();
    const response = await request("/gh/acme/multi-skill", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ padding: "x".repeat(1024 * 1024 + 1) }),
    });
    expect(response.status).toBe(413);
  });
});

describe("a git host that limits its answers", () => {
  it("is asked nothing more with that credential until the time it named, while what is known stands in", async () => {
    const clock = standingClock();
    const fixture = createFixtureHost("rate-limited");
    let limited = false;
    let refused = 0;
    const limit = (): never => {
      refused += 1;
      throw new GitHostError("rate_limited", "the git host is rate limiting requests", {
        retryAfterSeconds: 120,
      });
    };
    const host: FixtureHost = {
      ...fixture,
      async getRepository(coordinates) {
        return limited ? limit() : fixture.getRepository(coordinates);
      },
      async resolveRef(coordinates, ref) {
        return limited ? limit() : fixture.resolveRef(coordinates, ref);
      },
    };
    const { request } = harness({ host, clock });
    expect((await request("/api/v1/mounts/gh/acme/document-pack")).status).toBe(200);

    // The facts are past their time, and the host limits its answers: it says so once, and
    // what was known of the repository stands in for as long as it may.
    clock.advance(61_000);
    limited = true;
    expect((await request("/api/v1/mounts/gh/acme/document-pack")).status).toBe(200);
    // A name nothing is known of is not asked about either until the time is up: it waits.
    const unknown = await request("/api/v1/mounts/gh/acme/never-asked-while-limited");
    expect(unknown.status).toBe(503);
    expect(Number(unknown.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(refused).toBe(1);

    // Once the time the host named is up, it is asked again.
    clock.advance(121_000);
    limited = false;
    const before = fixture.calls.getRepository;
    expect((await request("/api/v1/mounts/gh/acme/document-pack")).status).toBe(200);
    expect(fixture.calls.getRepository).toBe(before + 1);
    expect(refused).toBe(1);
  });
});

describe("a git host that cannot be asked", () => {
  it("is what a name never read is answered with, a private one as one that is nothing, until it can", async () => {
    // Ahead of everything this file wrote down: what is known is older than it may stand in for.
    const clock = standingClock(Date.now() + 86_400_000);
    const host = createFixtureHost("host-away");
    const h = harness({ host, clock, login: createFixtureLogin() });
    // Someone reads the private repository: the deployment knows it, and tells nobody else.
    const cookie = await h.signIn("alice");
    await mountOf(h, "/gh/acme/secret-skills", { headers: { cookie } });
    const back = host.fail("getRepository");
    const over =
      (route: string, q = "") =>
      (address: string) =>
        h.request(`/api/v1/${route}${address}${q}`);
    for (const ask of [
      (address: string) => mcp(h, address),
      over("mounts"),
      over("listing"),
      over("browse"),
      over("find", "?query=release"),
      over("skills", "?path=skills/release-notes/SKILL.md"),
      over("files", "?path=README.md"),
    ]) {
      const secret = await ask("/gh/acme/secret-skills");
      const nothing = await ask("/gh/acme/nothing-by-this-name");
      expect(secret.status, secret.url).toBe(503);
      expect(nothing.status, nothing.url).toBe(503);
      const said = await secret.json();
      expect(said).toMatchObject({ error: { code: "mount.unavailable" } });
      expect(await nothing.json()).toEqual(said);
    }
    expect((await h.request("/api/v1/mounts/gh/acme/licensed")).status).toBe(503);

    // Not to have been answered is not the answer that there is nothing: it is asked again.
    back();
    expect((await h.request("/api/v1/mounts/gh/acme/licensed")).status).toBe(200);
    expect((await h.request("/api/v1/mounts/gh/acme/secret-skills")).status).toBe(404);
  });
});

describe("while a commit is being indexed", () => {
  it("reports indexing for discovery and reads until publication policy is ready", async () => {
    const host = createFixtureHost("indexing");
    host.addFile("docs/only-here.md", "# Only here\n\nFresh content.\n");
    const release = host.holdTrees();
    const { connect, snapshots } = harness({ host, indexWaitMs: 200 });
    const client = await connect(`/gh/acme/hostile@${fixtureCommits("indexing").release}`);

    const early = await call(client, "search_repo", { query: "fresh" });
    expect(early.isError).toBe(false);
    expect(early.text).toBe(INDEXING_NOTICE);

    const reading = await call(client, "read_repo_file", { path: "docs/only-here.md" });
    expect(reading.text).toBe(INDEXING_NOTICE);
    release();

    await snapshots.idle();
    expect((await call(client, "read_repo_file", { path: "docs/only-here.md" })).text).toContain(
      "Fresh content.",
    );
    const late = await call(client, "search_repo", { query: "fresh" });
    expect(late.text).toContain("document: docs/only-here.md - Only here");
    await client.close();
  });

  it("is idle only once the indexing a request started has finished", async () => {
    // A request starts indexing without waiting for it, and a wait for idle right after the
    // response used to find nothing running yet, since the start was still claiming its row, and
    // return at once: the next read found an index still being made (the flake of
    // stats.int.test.ts on CI). Started the same way here, with nothing awaited in between.
    const host = createFixtureHost("idle");
    const { snapshots } = harness({ host });
    const mount = await mountService(testDatabase.database, host).resolve(
      addressOf(`/gh/acme/single-skill@${fixtureCommits("idle").main}`),
    );
    void snapshots.warm(mount);
    await snapshots.idle();
    expect((await snapshots.ready(mount, 0)).status).toBe("ready");
  });

  it("hands the commit back when its process stops, for another to index at once", async () => {
    const host = createFixtureHost("handed-back");
    const release = host.holdTrees();
    const stopping = harness({ host });
    const address = `/gh/acme/single-skill@${fixtureCommits("handed-back").main}`;
    expect((await mountOf(stopping, address)).index.status).toBe("indexing");
    await vi.waitFor(() => expect(host.calls.getTree).toBe(1));
    const closed = stopping.snapshots.close();
    release();
    await closed;
    expect(stopping.logs.at(-1)?.msg).toBe("indexing interrupted; the snapshot was handed back");

    // Its claim would have held for a minute, and a request would have waited for that long.
    const next = harness({ host });
    expect((await call(await next.connect(address), "browse_repo", {})).text).toContain("SKILL.md");
    // The one that stops starts nothing more.
    expect(host.calls.getTree).toBe(2);
  });
});

describe("when indexing fails", () => {
  it("survives the database going away while the failure is recorded", async () => {
    const fixture = createFixtureHost("database-gone");
    const commit = fixtureCommits("database-gone").main;
    const release = fixture.holdTrees();
    const host = {
      ...fixture,
      async getTree(...args: Parameters<typeof fixture.getTree>) {
        await fixture.getTree(...args);
        throw new GitHostError("transient", "the host went away");
      },
    };
    // A pool of its own, so that closing it leaves the other tests alone.
    const database = createDatabase({
      connectionString: testDatabase.connectionString,
      maxConnections: 2,
    });
    const h = createHarness({ ...testDatabase, database }, { host });
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => rejections.push(reason);
    process.on("unhandledRejection", onRejection);
    try {
      const started = await h.request(`/api/v1/mounts/gh/acme/multi-skill@${commit}`);
      expect(started.status).toBe(200);
      await database.close();
      release();
      await h.snapshots.idle();
      await new Promise((resolve) => setImmediate(resolve));
      expect(rejections).toEqual([]);
      expect(h.logs.some((line) => line.msg === "indexing failed")).toBe(true);
    } finally {
      process.off("unhandledRejection", onRejection);
    }
  });
});

describe("an index rebuilt under newer reading rules", () => {
  it("is read fresh, not from what was cached for the same snapshot", async () => {
    const host = createFixtureHost("rebuilt");
    const commit = fixtureCommits("rebuilt").main;
    const address = `/gh/acme/single-skill@${commit}`;
    const h = harness({ host });
    const first = await h.connect(address);
    await first.close();
    await h.snapshots.idle();
    const cached = await h.connect(address);
    expect(cached.getInstructions()).toContain("SKILL.md: Writes commit messages");
    await cached.close();
    // A request starts its mount's indexing without waiting for it: a start that is still on
    // its way when the row goes back below would claim it before the process this test plays.
    // Waiting for what has started is not enough, since a request may not have reached its start
    // yet (CI saw the claim below fail so): this process stops claiming, and reads on.
    await h.snapshots.idle();
    await h.snapshots.close();

    // A process with newer rules sends the snapshot back and rebuilds it under the same id.
    const { database } = testDatabase;
    const found = await repoOf(database, "single-skill");
    const now = new Date();
    const snapshot = await ensureSnapshot(
      database,
      { accountId: found.accountId, repoId: found.id },
      commit,
      INDEX_VERSION + 1,
      now,
    );
    const scope = { accountId: snapshot.accountId, snapshotId: snapshot.id };
    expect(await claimSnapshot(database, scope, "newer-process", now, 60_000)).toBeDefined();
    const rebuilt: IndexEntry = {
      path: "SKILL.md",
      kind: "skill",
      size: 1,
      blobSha: "a".repeat(40),
      skillDir: "",
      name: "commit-messages",
      title: undefined,
      description: "Rebuilt under newer rules.",
      frontMatter: { metadata: {}, warnings: [] },
      searchable: true,
      search: "'rebuilt':1",
      visible: true,
    };
    expect(
      await writeSnapshotIndex(
        database,
        scope,
        "newer-process",
        {
          entries: [rebuilt],
          truncated: false,
          indexedBytes: 1,
          diagnostics: [],
          license: NO_LICENSE,
          version: INDEX_VERSION + 1,
        },
        now,
      ),
    ).toBe(true);

    const fresh = await h.connect(address);
    expect(fresh.getInstructions()).toContain("SKILL.md: Rebuilt under newer rules.");
    await fresh.close();
  });
});

describe("indexing through the archive transport", () => {
  it("fetches a new commit in one request and checks every body against the tree", async () => {
    const host = createFixtureHost("archive", {
      archive: true,
      archiveAlters: (path) => path === "docs/notes/note-0.md",
    });
    // Bodies are content-addressed and other tests already stored the fixture files, so the
    // commit needs files of its own for there to be anything to fetch.
    for (let index = 0; index < 6; index += 1) {
      const note = `# Archive note ${index}

Only the archive test has this text: zeppelin ${index}.
`;
      host.addFile(`docs/notes/note-${index}.md`, note);
    }
    const { connect } = harness({ host });
    // Pinned: the default branch of this repository is already cached at another test's commit.
    const client = await connect(`/gh/acme/multi-skill@${fixtureCommits("archive").main}`);

    const found = await call(client, "search_repo", { query: "zeppelin", limit: 10 });
    expect(found.text).toContain("6 results");
    expect(host.calls.readArchive).toBe(1);
    // Only the file whose archived copy did not match its hash went the slow way.
    expect(host.calls.readBlob).toBe(1);

    const altered = await call(client, "read_repo_file", { path: "docs/notes/note-0.md" });
    expect(altered.text).toContain("zeppelin 0");
    expect(altered.text).not.toContain("converted");
    await client.close();
  });

  it("does not bother with an archive for a handful of files", async () => {
    const host = createFixtureHost("archive-small", { archive: true });
    const client = await harness({ host }).connect(
      `/gh/acme/single-skill@${fixtureCommits("archive-small").main}`,
    );
    expect((await call(client, "load_skill", { path: "SKILL.md" })).isError).toBe(false);
    expect(host.calls.readArchive).toBe(0);
    await client.close();
  });
});

describe("a client running in a browser, on another origin", () => {
  it("gets its preflight answered and may talk to the endpoint without credentials", async () => {
    const h = harness();
    const preflight = await h.request("/gh/acme/single-skill", {
      method: "OPTIONS",
      headers: {
        origin: "https://app.example",
        "access-control-request-method": "POST",
        "access-control-request-headers":
          "content-type, mcp-protocol-version, mcp-method, mcp-name",
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("*");
    expect(preflight.headers.get("access-control-allow-methods")).toContain("POST");
    // The current protocol revision names the method and the tool in headers of its own.
    for (const header of ["mcp-protocol-version", "mcp-method", "mcp-name"]) {
      expect(preflight.headers.get("access-control-allow-headers")).toContain(header);
    }
    expect(preflight.headers.get("access-control-max-age")).toBe("86400");

    const listed = await initialize(h, "/gh/acme/single-skill", { origin: "https://app.example" });
    expect(listed.status).toBe(200);
    expect(listed.headers.get("access-control-allow-origin")).toBe("*");
    expect(listed.headers.get("access-control-allow-credentials")).toBeNull();
    expect(listed.headers.get("access-control-expose-headers")).toContain("x-request-id");
  });
});

describe("clients from the previous protocol era", () => {
  it("refuses a JSON-RPC batch, which no revision it speaks needs", async () => {
    const { request } = harness();
    const post = (body: string) =>
      request("/gh/acme/single-skill", { method: "POST", headers: MCP_HEADERS, body });
    const ping = { jsonrpc: "2.0", id: 1, method: "ping" };
    for (const body of [JSON.stringify([ping, { ...ping, id: 2 }]), " \n[]"]) {
      const response = await post(body);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ jsonrpc: "2.0", error: { code: -32600 } });
    }
    expect((await post(JSON.stringify(ping))).status).toBe(200);
  });

  it("says the release it was built as, at an address and at the root (ADR-0133)", async () => {
    const serverInfoAt = async (h: ReturnType<typeof harness>, path: string) => {
      const { serverInfo } = await rpcResultOf(await initialize(h, path));
      return serverInfo as { name: string; version: string };
    };

    const released = harness({ version: "1.2.3" });
    const named = { name: "skillcdn", version: "1.2.3" };
    expect(await serverInfoAt(released, "/gh/acme/single-skill")).toMatchObject(named);
    expect(await serverInfoAt(released, "/")).toMatchObject(named);

    // A build that was told no release says so, rather than a release it is not.
    const fromSource = harness();
    expect((await serverInfoAt(fromSource, "/gh/acme/single-skill")).version).toBe("0.0.0");
    expect((await serverInfoAt(fromSource, "/")).version).toBe("0.0.0");
  });

  it("serves stateless JSON-RPC without a session", async () => {
    const h = harness();
    const answered = async (sent: Promise<Response>) => {
      const response = await sent;
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      return rpcResultOf(response);
    };

    const initialized = await answered(initialize(h, "/gh/acme/single-skill"));
    expect(initialized.serverInfo).toMatchObject({ name: "skillcdn" });
    expect(initialized.instructions).toContain("Acme/single-skill");

    const listed = await answered(mcp(h, "/gh/acme/single-skill"));
    expect((listed.tools as { name: string }[]).map((tool) => tool.name)).toEqual(TOOLS);

    const called = await answered(
      rpc(h, "/gh/acme/single-skill", {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "load_skill", arguments: { path: "SKILL.md" } },
      }),
    );
    expect(JSON.stringify(called.content)).toContain("Skill: commit-messages");

    const getRequest = await h.request("/gh/acme/single-skill", {
      headers: { accept: "text/event-stream" },
    });
    expect(getRequest.status).toBe(405);
  });
});

// The SDK's client speaks the previous era unless it is asked for the current revision, so every
// other test of this suite runs in that era. These talk to the same server the way the current
// revision does: no handshake, no session, every request on its own.
describe("clients of the current protocol revision", () => {
  const skillsPage = z.object({
    skills: z.array(z.object({ uri: z.string() })),
    ttlMs: z.number().int().nonnegative(),
    cacheScope: z.enum(["public", "private"]),
  });

  it("serves discovery, the tools and the skills extension without a handshake", async () => {
    const client = await harness().connect("/gh/acme/single-skill", { revision: "current" });
    try {
      expect(client.getNegotiatedProtocolVersion()).toBe(CURRENT_REVISION);
      expect(client.getServerVersion()).toMatchObject({ name: "skillcdn" });
      expect(client.getInstructions()).toContain("Acme/single-skill");
      expect(client.getServerCapabilities()).toMatchObject({
        extensions: { "io.modelcontextprotocol/skills": { directoryRead: true } },
      });

      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name)).toEqual(TOOLS);
      const loaded = await call(client, "load_skill", { path: "SKILL.md" });
      expect(loaded.isError).toBe(false);
      expect(loaded.text).toContain("Skill: commit-messages");

      // The extension's own method, the list the client walks page by page, and a read.
      const listed = await client.request({ method: "skills/list", params: {} }, skillsPage);
      const uris = listed.skills.map((skill) => skill.uri);
      expect(uris).toHaveLength(1);
      expect(listed.cacheScope).toBe("public");
      expect(listed.ttlMs).toBeGreaterThan(0);
      const { resources } = await client.listResources();
      expect(resources.map((resource) => resource.uri)).toEqual(uris);
      const read = await client.readResource({ uri: uris[0] ?? "" });
      expect(JSON.stringify(read.contents)).toContain("commit-messages");
    } finally {
      await client.close();
    }
  });

  it("tells a client how long to keep discovery and the lists, which the SDK answers itself", async () => {
    const cacheFields = z.looseObject({
      ttlMs: z.number().int().nonnegative(),
      cacheScope: z.enum(["public", "private"]),
    });
    const h = harness();
    const address = "/gh/acme/single-skill";
    const commit = `${address}@${fixtureCommits().main}`;
    await indexed(h, address);
    await indexed(h, commit);
    const moving = await h.connect(address, { revision: "current" });
    const pinned = await h.connect(commit, { revision: "current" });
    try {
      // The lists are the same at every address and change with a release alone: an hour.
      for (const client of [moving, pinned]) {
        for (const method of ["tools/list", "prompts/list"]) {
          const listed = await client.request({ method, params: {} }, cacheFields);
          expect(listed, method).toMatchObject({ ttlMs: SURFACE_TTL_MS, cacheScope: "public" });
        }
      }
      // Discovery introduces the commit too: no longer than the ref is believed (a minute in
      // this harness), and for a commit that never changes no longer than the lists.
      const discovered = cacheFields.parse(await moving.discover());
      expect(discovered.cacheScope).toBe("public");
      expect(discovered.ttlMs).toBeGreaterThan(0);
      expect(discovered.ttlMs).toBeLessThanOrEqual(60_000);
      expect(cacheFields.parse(await pinned.discover())).toMatchObject({
        ttlMs: SURFACE_TTL_MS,
        cacheScope: "public",
      });
    } finally {
      await moving.close();
      await pinned.close();
    }
  });

  it("ends a subscription it has nothing to send on, instead of holding its stream open", async () => {
    // What an address offers does not change within a connection, and the capabilities say so:
    // there is nothing a subscription could be told. A stream held open for one is a connection
    // kept for nothing, for as long as the client cares to keep it.
    const client = await harness().connect("/gh/acme/single-skill", { revision: "current" });
    try {
      const subscription = await client.listen({
        toolsListChanged: true,
        promptsListChanged: true,
        resourcesListChanged: true,
      });
      expect(subscription.honoredFilter).toEqual({});
      expect(await subscription.closed).toBe("graceful");
    } finally {
      await client.close();
    }
  });
});

describe("a process that indexes nothing", () => {
  it("serves what another process indexed and asks the git host for nothing itself", async () => {
    const host = createFixtureHost("no-indexing");
    const address = `/gh/acme/single-skill@${fixtureCommits("no-indexing").main}`;
    const reader = harness({ host, indexConcurrency: 0, indexWaitMs: 50 });
    const waiting = await reader.connect(address);
    expect(waiting.getInstructions()).toContain("The commit is being indexed");
    expect((await call(waiting, "browse_repo")).text).toContain(INDEXING_NOTICE);
    expect(host.calls.getTree).toBe(0);
    await waiting.close();

    // Another process, on the same database and git host, does the indexing.
    const indexer = harness({ host });
    const other = await indexer.connect(address);
    await other.close();
    await indexer.snapshots.idle();
    expect(host.calls.getTree).toBe(1);

    const served = await reader.connect(address);
    expect(served.getInstructions()).toContain("SKILL.md: Writes commit messages");
    expect((await call(served, "browse_repo")).text).toContain("SKILL.md");
    await served.close();
  });
});

describe("content policy (ADR-0026)", () => {
  it("serves what a permissive license allows and describes what a restrictive one keeps", async () => {
    const h = harness();
    const client = await h.connect("/gh/acme/licensed");
    const open = await call(client, "load_skill", { path: "skills/open/SKILL.md" });
    expect(open.isError).toBe(false);
    expect(open.text).toContain("License: MIT (LICENSE)");
    expect(open.text).toContain("--- instructions ---");

    const reserved = await call(client, "load_skill", { path: "skills/reserved/SKILL.md" });
    expect(reserved.isError).toBe(false);
    expect(reserved.text).toContain("License: All rights reserved (skills/reserved/LICENSE)");
    expect(reserved.text).toContain("Described only");
    expect(reserved.text).toContain("https://github.com/Acme/licensed/blob/");
    expect(reserved.text).not.toContain("--- instructions ---");
    expect(reserved.text).not.toContain("handshake");
    expect(reserved.text).not.toContain("Supporting files");

    const declared = await call(client, "load_skill", { path: "skills/declared/SKILL.md" });
    expect(declared.text).toContain("License: CC-BY-NC-4.0 (skills/declared/SKILL.md)");
    expect(declared.text).toContain("Described only");

    // The files of a described skill stay at the source; the rest of the repository is MIT.
    const secret = await call(client, "read_repo_file", {
      path: "skills/reserved/references/secret.md",
    });
    expect(secret.isError).toBe(true);
    expect(secret.text).toContain("described, not served");
    expect(secret.text).toContain("https://github.com/Acme/licensed/blob/");
    expect(secret.text).not.toContain("handshake");
    expect(
      (await call(client, "read_repo_file", { path: "skills/reserved/SKILL.md" })).isError,
    ).toBe(true);
    expect((await call(client, "read_repo_file", { path: "docs/guide.md" })).isError).toBe(false);
    expect(
      (await call(client, "read_repo_file", { path: "skills/open/references/notes.md" })).isError,
    ).toBe(false);

    // Discovery says which skills are described only, so that a model does not load them for nothing.
    const listing = await call(client, "search_repo", { query: "skill" });
    expect(listing.text).toContain(
      "skill: reserved (skills/reserved/SKILL.md); described only (license: All rights reserved)",
    );
    expect(listing.text).toContain(
      "skill: declared (skills/declared/SKILL.md); described only (license: CC-BY-NC-4.0)",
    );
    expect(listing.text).not.toContain("skill: open (skills/open/SKILL.md); described only");
    const browse = await call(client, "browse_repo", { path: "skills" });
    expect(browse.text).toContain(
      "skill: skills/reserved/SKILL.md (reserved); 1 skill; described only (license: All rights reserved)",
    );
    expect(browse.text).toContain("skill: skills/open/SKILL.md (open); 1 skill\n");
    await client.close();
  });

  it("serves everything once the operator vouches for the repository", async () => {
    const h = harness();
    await h.lists.add("verified", "/gh/acme/licensed");
    try {
      const client = await h.connect("/gh/acme/licensed");
      const reserved = await call(client, "load_skill", { path: "skills/reserved/SKILL.md" });
      expect(reserved.text).toContain("--- instructions ---");
      expect(reserved.text).not.toContain("Described only");
      const secret = await call(client, "read_repo_file", {
        path: "skills/reserved/references/secret.md",
      });
      expect(secret.isError).toBe(false);
      expect(secret.text).toContain("three taps");
      expect((await call(client, "search_repo", { query: "skill" })).text).not.toContain(
        "described only",
      );
      await client.close();
    } finally {
      await h.lists.remove("verified", "/gh/acme/licensed");
    }
  });

  it("serves a private repository in full whatever its licenses say (ADR-0062)", async () => {
    // The same restrictive skill in every repository of the host: described only where the
    // repository is public and nobody vouched for it, served whole where it is private, since
    // the people it is served to have it at the host already.
    const host = createFixtureHost("private-licenses");
    host.addFile(
      "skills/declared/SKILL.md",

      "---\nname: declared\ndescription: Declares a non-commercial license.\nlicense: CC-BY-NC-4.0\n---\n# Declared\n\nRead [the note](references/note.md).\n",
    );
    host.addFile("skills/declared/references/note.md", "# Note\n\nThe three taps.\n");
    const h = harness({ host, login: createFixtureLogin() });
    const cookie = await h.signIn("alice");
    // Pinned to this host's commit: the tests of this file share the repositories, and a ref
    // resolved for another host's files would be served from that other index.
    const commit = fixtureCommits("private-licenses").main;
    const secret = `/gh/acme/secret-skills@${commit}`;
    const open = `/gh/acme/multi-skill@${commit}`;
    const skillOf = async (address: string, init?: RequestInit) => {
      const path = `/api/v1/skills${address}?path=skills/declared/SKILL.md`;
      return readyOf(await answerOf(h, restSkillSchema, path, init)).skill;
    };

    await indexed(h, secret, { headers: { cookie } });
    const privately = await skillOf(secret, { headers: { cookie } });
    expect(privately.serving).toMatchObject({
      full: true,
      license: { kind: "restrictive", name: "CC-BY-NC-4.0" },
    });
    expect(privately.body).toContain("# Declared");
    const note = await h.request(`/api/v1/files${secret}?path=skills/declared/references/note.md`, {
      headers: { cookie },
    });
    expect(note.status).toBe(200);
    const found = readyOf(
      await answerOf(h, restFindSchema, `/api/v1/find${secret}?query=declared`, {
        headers: { cookie },
      }),
    );
    const declared = found.items.find((item) => item.kind === "skill" && item.name === "declared");
    expect(declared).toBeDefined();
    expect(declared).not.toHaveProperty("describedOnly");

    // The public repository with the same files, which nobody vouched for, describes the skill.
    await indexed(h, open);
    const publicly = await skillOf(open);
    expect(publicly.serving?.full).toBe(false);
    expect(publicly.body).toBe("");
    expect(
      (await h.request(`/api/v1/files${open}?path=skills/declared/references/note.md`)).status,
    ).toBe(403);
  });
});

describe("the files that are not text (ADR-0077)", () => {
  const OID = "4d7a214614ab2935c943f9e0ff69d22eadbb8f32b1258daaa5e2ca24d17e2393";
  const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${OID}\nsize 7340032\n`;
  it("keeps no bytes of a file that is not text, and fetches it from the host once", async () => {
    const host = createFixtureHost("not-text");
    // A name that says nothing of what the file is: the bytes decide. Outside every skill, so
    // that the index has no reason of its own to fetch it.
    const data = new Uint8Array([0xff, 0xfe, 0x00, 0x01, 0x80, 0x81]);
    host.addFile("docs/data/table.dat", data);
    const commit = fixtureCommits("not-text").main;
    const client = await harness({ host }).connect(`/gh/acme/multi-skill@${commit}`);
    await call(client, "browse_repo");
    const before = host.calls.readBlob;
    const first = await call(client, "read_repo_file", { path: "docs/data/table.dat" });
    expect(first.isError).toBe(true);
    expect(first.text).toContain("not a UTF-8 text file");
    expect(first.text).toContain(
      `https://raw.githubusercontent.com/Acme/multi-skill/${commit}/docs/data/table.dat`,
    );
    expect(host.calls.readBlob).toBe(before + 1);
    const second = await call(client, "read_repo_file", { path: "docs/data/table.dat" });
    expect(second.isError).toBe(true);
    expect(host.calls.readBlob).toBe(before + 1);
    expect(await createBlobStore(testDatabase.database).readBytes(gitBlobHash(data))).toBe(
      undefined,
    );
    // A picture is known by its name: it is never fetched.
    host.addFile("docs/images/figure.png", new Uint8Array(2048).fill(0x89));
    const pushed = host.push();
    const later = await harness({ host }).connect(`/gh/acme/multi-skill@${pushed}`);
    await call(later, "browse_repo");
    const fetched = host.calls.readBlob;
    const picture = await call(later, "read_repo_file", { path: "docs/images/figure.png" });
    expect(picture.isError).toBe(true);
    expect(picture.text).toContain("Fetch it from the source");
    expect(host.calls.readBlob).toBe(fetched);
    await client.close();
    await later.close();
  });

  it("sends a reader of a Git LFS pointer to where the host serves the file", async () => {
    const host = createFixtureHost("lfs");
    host.addFile("docs/sources/manual.pdf", pointer);
    const commit = fixtureCommits("lfs").main;
    const client = await harness({ host }).connect(`/gh/acme/multi-skill@${commit}`);
    await call(client, "browse_repo");
    const read = await call(client, "read_repo_file", { path: "docs/sources/manual.pdf" });
    expect(read.isError).toBe(true);
    expect(read.text).toContain(
      `The repository holds a Git LFS pointer to it; the file itself (7340032 bytes) is served by the host: https://github.com/Acme/multi-skill/raw/${commit}/docs/sources/manual.pdf`,
    );
    await client.close();
  });

  it("sends the reader of its own raw route on to the host for a repository of one", async () => {
    const host = createFixtureHost("raw-route");
    host.addFile("docs/images/figure.png", new Uint8Array(2048).fill(0x89));
    const commit = fixtureCommits("raw-route").main;
    const h = harness({ host });
    await indexed(h, `/gh/acme/multi-skill@${commit}`);
    const sent = await h.request(
      `/api/v1/raw/gh/acme/multi-skill@${commit}?path=docs%2Fimages%2Ffigure.png`,
      { redirect: "manual" },
    );
    expect(sent.status).toBe(302);
    expect(sent.headers.get("location")).toBe(
      `https://raw.githubusercontent.com/Acme/multi-skill/${commit}/docs/images/figure.png`,
    );
    expect(
      (await h.request(`/api/v1/raw/gh/acme/multi-skill@${commit}?path=nothing.png`)).status,
    ).toBe(404);
  });

  it("tells a reader of a private repository's file how to fetch it", async () => {
    const host = createFixtureHost("private-hint");
    host.addFile("docs/images/figure.png", new Uint8Array(2048).fill(0x89));
    const h = harness({ host, login: createFixtureLogin() });
    const cookie = await h.signIn("alice");
    await indexed(h, "/gh/acme/secret-skills", { headers: { cookie } });
    const refused = await h.request(
      "/api/v1/files/gh/acme/secret-skills?path=docs%2Fimages%2Ffigure.png",
      {
        headers: { cookie },
      },
    );
    expect(refused.status).toBe(415);
    const body = (await refused.json()) as { error: { message: string } };
    expect(body.error.message).toContain(
      "The repository Acme/secret-skills is private: fetch it with a GitHub credential that may read it",
    );
  });
});

describe("what a cache may keep (docs/specs/rest.md)", () => {
  it("keeps a ready answer of a public address pinned to a commit for a day, and nothing else", async () => {
    const host = createFixtureHost("pinned-cache");
    host.addFile("docs/images/figure.png", new Uint8Array(2048).fill(0x89));
    const commit = fixtureCommits("pinned-cache").main;
    const h = harness({ host, login: createFixtureLogin() });
    const control = async (path: string, init?: RequestInit): Promise<string | null> =>
      (await h.request(path, { redirect: "manual", ...init })).headers.get("cache-control");
    const kept = "public, max-age=86400";

    const pinned = `/gh/acme/multi-skill@${commit}`;
    await indexed(h, pinned);
    expect(await control(`/api/v1/mounts${pinned}`)).toBe(kept);
    expect(await control(`/api/v1/browse${pinned}?path=skills`)).toBe(kept);
    expect(await control(`/api/v1/find${pinned}?query=release`)).toBe(kept);
    expect(await control(`/api/v1/skills${pinned}?path=skills/release-notes/SKILL.md`)).toBe(kept);
    expect(await control(`/api/v1/files${pinned}?path=README.md`)).toBe(kept);
    expect(await control(`/api/v1/raw${pinned}?path=docs/images/figure.png`)).toBe(kept);
    // An error is not kept, whatever the address.
    expect(await control(`/api/v1/files${pinned}?path=nothing.md`)).toBe("no-store");
    // Nor is what a moving ref answers, since it moves.
    await indexed(h, "/gh/acme/multi-skill");
    expect(await control("/api/v1/mounts/gh/acme/multi-skill")).toBe("no-store");
    expect(await control("/api/v1/files/gh/acme/multi-skill?path=README.md")).toBe("no-store");
    // Nor a private repository's, whose answers are one person's.
    const cookie = await h.signIn("alice");
    const secret = `/gh/acme/secret-skills@${commit}`;
    await indexed(h, secret, { headers: { cookie } });
    expect(await control(`/api/v1/mounts${secret}`, { headers: { cookie } })).toBe("no-store");
    expect(await control(`/api/v1/files${secret}?path=README.md`, { headers: { cookie } })).toBe(
      "no-store",
    );
  });
});

describe("the listing of a repository over REST (docs/specs/rest.md)", () => {
  it("lists what the extension lists, keeps a described skill out, and is kept for a pinned commit", async () => {
    const host = createFixtureHost("listing");
    const commit = fixtureCommits("listing").main;
    const h = harness({ host });
    const pinned = `/gh/acme/licensed@${commit}`;
    const uriOf = (name: string) => `skill://gh/acme/licensed/skills/${name}/SKILL.md`;
    const listed = (name: string) =>
      `/api/v1/listing${pinned}?uri=${encodeURIComponent(uriOf(name))}`;
    await indexed(h, pinned);
    const page = await h.request(`/api/v1/listing${pinned}`);
    expect(page.headers.get("cache-control")).toBe("public, max-age=86400");
    const listing = readyOf(restListingSchema.parse(await page.json()));
    expect(listing.commit).toBe(commit);
    // The open skill is listed; the ones their licenses keep at the source are not.
    expect(listing.skills.map((skill) => skill.uri)).toEqual([uriOf("open")]);
    expect(listing.total).toBe(1);
    const reserved = await h.request(listed("reserved"));
    expect(reserved.status).toBe(404);
    expect(reserved.headers.get("cache-control")).toBe("no-store");

    // The digests are the ones the extension declares over MCP.
    const client = await h.connect(pinned, { revision: "current" });
    const over = await client.request(
      { method: "skills/list", params: {} },
      z.object({
        skills: z.array(
          z.object({
            uri: z.string(),
            resources: z.array(z.object({ uri: z.string(), digest: z.string() })),
          }),
        ),
      }),
    );
    await client.close();
    expect(over.skills).toEqual(
      listing.skills.map((skill) => ({
        uri: skill.uri,
        resources: skill.resources.map(({ uri, digest }) => ({ uri, digest })),
      })),
    );

    // The open skill by its URI: the assembled document, with the digest the listing declared.
    const open = readyOf(await answerOf(h, restListedSchema, listed("open")));
    if (open.item.kind !== "skill") throw new Error("expected the skill");
    expect(open.item.document).toContain("# Open");
    expect(open.item.digest).toBe(
      listing.skills[0]?.resources.find((resource) => resource.uri === uriOf("open"))?.digest,
    );
  });
});
