import { join } from "node:path";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
import { pathToFileURL } from "node:url";
import { SkillsClient } from "@modelcontextprotocol/client/ext/skills";
import {
  type RepoPath,
  restBrowseSchema,
  restCodeSchema,
  restListedSchema,
  restListingSchema,
  restMountSchema,
  restRowsSchema,
  restSkillSchema,
} from "@skillcdn/core";
import { openWorkingTreeFile } from "@skillcdn/indexer";
import type { Hono } from "hono";
import { describe, expect, it } from "vitest";
import * as z from "zod";
import {
  answersAt,
  createLocalApp,
  listensBeyondLoopback,
  localNames,
  serveOverStdio,
} from "./local.js";
import { clientAppOf, rawFileHeaders } from "./rest.js";
import { clientAt, type Revision, textOf } from "./testing/client.js";
import {
  mountAt,
  packOf,
  readerOf,
  routesOf,
  SERVER,
  SILENT,
  type TestMount,
} from "./testing/pack.js";

// A directory served from a machine, as an MCP client and a REST client meet it: the tools,
// the prompt, the skills extension and the address routes, over an index in memory.

const OUTLINE_SECTIONS = 25;

/** A document of more headings than a folder page lists, with a link in its first and last section. */
function outlineDocument(): string {
  const sections = Array.from({ length: OUTLINE_SECTIONS }, (_, index) => {
    const number = index + 1;
    const link =
      number === 1
        ? " It opens with [the guide](guide.md)."
        : number === OUTLINE_SECTIONS
          ? " It ends with [the ads](../marketing/ads/SKILL.md)."
          : "";
    return `## Section ${number}\n\nThe text of section ${number}.${link}\n`;
  });
  return ["# Outline", "", "A guide with many headings.", "", ...sections].join("\n");
}

async function pack(
  extra: Record<string, string | Uint8Array> = {},
): Promise<{ readonly root: string; readonly mount: TestMount }> {
  const { root, commit, index } = await packOf(
    {
      "SKILLCDN.md": "---\nname: Acme skills\ndescription: The skills of Acme.\n---\nBe brief.\n",
      "marketing/ads/SKILL.md":
        "---\nname: ads\ndescription: Writes ad copy for a product page.\n---\n# Ads\n\nWrite three variants.\n",
      "docs/guide.md": "# Guide\n\nHow the skills are used.\n",
      "docs/outline.md": outlineDocument(),
      ...extra,
    },
    { owner: "packs", name: "acme" },
  );
  const fileUrl = (path: RepoPath): string =>
    pathToFileURL(path.length === 0 ? root : join(root, ...path.split("/"))).href;
  // As the command mounts a directory: one machine's own, and never trusted for a moment.
  const mount = mountAt("/local/packs/acme", {
    commit,
    outcome: { status: "ready", index },
    sourceUrl: fileUrl,
    rawUrl: fileUrl,
    trustedUntil: new Date(0),
    visibility: "private",
  });
  return { root, mount };
}

const options = () => ({
  reader: readerOf(),
  clock: { now: () => new Date("2026-10-18T00:00:00Z") },
  logger: SILENT,
  server: SERVER,
});

const appOf = (mount: TestMount): Hono =>
  createLocalApp({ mounts: [mount], ...options(), host: "local.test" });

/** An MCP client of the app, and what one of its tools answers as text. */
async function connected(app: Hono, revision: Revision = "earlier") {
  const client = await clientAt(
    "http://local.test/local/packs/acme",
    (request) => app.fetch(request),
    revision,
  );
  const call = async (name: string, args: Record<string, unknown>): Promise<string> =>
    textOf(await client.callTool({ name, arguments: args }));
  return { client, call };
}

describe("a directory served from a machine", () => {
  it("serves the tools, the prompt and the skills extension to an MCP client", async () => {
    const { mount } = await pack();
    const { client, call } = await connected(appOf(mount));
    const tools = await client.listTools();
    expect(tools.tools.map((tool) => tool.name).sort()).toEqual([
      "browse_repo",
      "load_skill",
      "read_repo_file",
      "search_repo",
    ]);
    expect(client.getInstructions()).toContain("Acme skills: The skills of Acme.");
    const loaded = await call("load_skill", { path: "marketing/ads/SKILL.md" });
    expect(loaded).toContain("Skill: ads");
    expect(loaded).toContain("--- applicable rules: SKILLCDN.md ---\nBe brief.");
    expect(loaded).toContain("--- instructions ---\n# Ads");
    expect(loaded).not.toContain("Unverified repository content");
    expect(await call("search_repo", { query: "ad copy" })).toContain(
      "1. skill: ads (marketing/ads/SKILL.md)",
    );
    expect(await call("read_repo_file", { path: "docs/guide.md" })).toContain(
      "--- content ---\n# Guide",
    );
    const skills = await client.request(
      { method: "skills/list", params: {} },
      z.object({
        skills: z.array(z.object({ uri: z.string() })),
        ttlMs: z.number(),
        cacheScope: z.string(),
      }),
    );
    expect(skills.skills.map((skill) => skill.uri)).toEqual([
      "skill://local/packs/acme/marketing/ads/SKILL.md",
    ]);
    // A working tree may change at any moment, and is one machine's own.
    expect(skills.ttlMs).toBe(0);
    expect(skills.cacheScope).toBe("private");
    await client.close();
  });

  it("lists, gets and reads its skills as the SDK's own skills client verifies them", async () => {
    // A skill whose metadata holds a value YAML would read as a number: the listing serves the
    // front matter as data and the document as YAML, and the client parses the one to compare
    // it with the other, so both have to say the string the author wrote.
    const { mount } = await pack({
      "design/decks/SKILL.md":
        "---\nname: decks\ndescription: Makes a deck from an outline.\nmetadata:\n  version: 2\n  audience: founders\n---\n# Decks\n\nTen slides at most.\n",
    });
    // The current revision, where the cache fields are required and the client checks them.
    const { client } = await connected(appOf(mount), "current");
    const skills = new SkillsClient(client);
    expect(skills.supported).toBe(true);
    expect(skills.directoryRead).toBe(true);
    const listing = await skills.list();
    expect(listing.invalid).toEqual([]);
    expect(listing.skills.map((skill) => skill.uri)).toEqual([
      "skill://local/packs/acme/design/decks/SKILL.md",
      "skill://local/packs/acme/marketing/ads/SKILL.md",
    ]);
    expect(listing).toMatchObject({ ttlMs: 0, cacheScope: "private" });
    for (const entry of listing.skills) {
      const got = await skills.get(entry.uri);
      expect(got.skill).toEqual(entry);
      // The skill's own document: its size, digest and front matter checked against the entry.
      const document = await skills.read(entry);
      expect(document.verified).toBe(true);
      expect(document.frontmatter).toEqual(entry.frontmatter);
      expect(document.body).toContain("Be brief.");
    }
    const directory = await skills.readDirectory("skill://local/packs/acme/marketing/ads");
    expect(directory.resources.map((resource) => resource.name)).toEqual(["SKILL.md"]);
    await client.close();
  });

  it("outlines a file in one page and tells a section read only of its own links", async () => {
    const { mount } = await pack();
    const { client, call } = await connected(appOf(mount));
    // An outline page holds what the response budget takes, not the twenty entries of a folder page.
    const outline = await call("browse_repo", { path: "docs/outline.md" });
    expect(outline).toContain(`; ${OUTLINE_SECTIONS + 1} headings)`);
    expect(outline).toContain(`- ## Section ${OUTLINE_SECTIONS} (offset `);
    expect(outline).not.toContain("nextCursor");
    const section = (number: number): { offset: number; limit: number } => {
      const found = new RegExp(`- ## Section ${number} \\(offset (\\d+), limit (\\d+)\\)`).exec(
        outline,
      );
      if (found === null) throw new Error(`section ${number} is not in the outline`);
      return { offset: Number(found[1]), limit: Number(found[2]) };
    };
    // A section read delivers the range it was asked for, and is told where the file goes on,
    // not that more follows; it lists the links of its own text and no other.
    const first = await call("read_repo_file", { path: "docs/outline.md", ...section(1) });
    expect(first).toContain("--- content ---\n## Section 1\n");
    expect(first).toContain("The file continues at offset ");
    expect(first).not.toContain("More follows");
    expect(first).toContain("Resolved references:\n- docs/guide.md");
    expect(first).not.toContain("marketing/ads/SKILL.md");
    const middle = await call("read_repo_file", { path: "docs/outline.md", ...section(2) });
    expect(middle).not.toContain("Resolved references");
    const whole = await call("read_repo_file", { path: "docs/outline.md" });
    expect(whole).toContain("Resolved references:\n- docs/guide.md\n- marketing/ads/SKILL.md");
    await client.close();
  });

  it("answers the tables and the code blocks of a document as data, and an outline says where (ADR-0080)", async () => {
    // One table in two sections under the same header, and a definition in a notation of its own.
    const codes = [
      "# Codes",
      "",
      "## Codes: A to B",
      "",
      "| Code | Meaning |",
      "|---|---|",
      '| A | open, or "ajar" |',
      "| B | closed |",
      "",
      "## Codes: C to D",
      "",
      "| Code | Meaning |",
      "|---|---|",
      "| C | held |",
      "| D | lost |",
      "",
      "## Definition",
      "",
      "```tln",
      "Code ::= ENUMERATED { a, b, c, d }",
      "```",
      "",
    ].join("\n");
    const { mount } = await pack({ "docs/codes.md": codes });
    const app = appOf(mount);
    const at = "http://local.test/api/v1";
    const rows = async (query: string) => app.request(`${at}/rows/local/packs/acme?${query}`);

    const one = restRowsSchema.parse(await (await rows("path=docs%2Fcodes.md")).json());
    if (one.status !== "ready") throw new Error("not ready");
    expect(one).toMatchObject({ path: "docs/codes.md", rowCount: 4, nextCursor: null });
    expect(one.tables).toEqual([
      {
        path: "docs/codes.md",
        heading: ["Codes", "Codes: A to B"],
        columns: ["Code", "Meaning"],
        rows: [
          ["A", 'open, or "ajar"'],
          ["B", "closed"],
        ],
      },
      {
        path: "docs/codes.md",
        heading: ["Codes", "Codes: C to D"],
        columns: ["Code", "Meaning"],
        rows: [
          ["C", "held"],
          ["D", "lost"],
        ],
      },
    ]);
    // A heading keeps the tables whose heading path holds its words, whatever the case.
    const kept = restRowsSchema.parse(await (await rows("path=docs&heading=c+TO+d")).json());
    if (kept.status !== "ready") throw new Error("not ready");
    expect(kept.tables.map((table) => table.heading.at(-1))).toEqual(["Codes: C to D"]);

    // As CSV the table that stands in two sections is one, under one header.
    const csv = await rows("path=docs%2Fcodes.md&format=csv");
    expect(csv.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(csv.headers.get("x-next-cursor")).toBeNull();
    expect(await csv.text()).toBe(
      [
        "path,heading,Code,Meaning",
        'docs/codes.md,Codes > Codes: A to B,A,"open, or ""ajar"""',
        "docs/codes.md,Codes > Codes: A to B,B,closed",
        "docs/codes.md,Codes > Codes: C to D,C,held",
        "docs/codes.md,Codes > Codes: C to D,D,lost",
        "",
      ].join("\r\n"),
    );

    // A folder is read in pages of whole files: the first file with rows fills a page of one.
    const first = await rows("path=docs&limit=1&format=csv");
    const cursor = first.headers.get("x-next-cursor");
    expect(cursor).not.toBeNull();
    expect((await first.text()).split("\r\n")).toHaveLength(6);
    const rest = restRowsSchema.parse(
      await (await rows(`path=docs&limit=1&cursor=${encodeURIComponent(cursor ?? "")}`)).json(),
    );
    expect(rest).toMatchObject({ status: "ready", tables: [], rowCount: 0, nextCursor: null });

    // What names no document is refused, as a path that leaves the pack and a page limit past the most.
    expect((await rows("path=docs%2Fnothing.md")).status).toBe(404);
    expect((await rows("path=..%2Facme")).status).toBe(400);
    expect((await rows("path=docs&limit=5001")).status).toBe(400);
    expect((await rows("path=docs&format=xml")).status).toBe(400);

    const code = restCodeSchema.parse(
      await (await app.request(`${at}/code/local/packs/acme?path=docs`)).json(),
    );
    if (code.status !== "ready") throw new Error("not ready");
    expect(code.blocks).toEqual([
      {
        path: "docs/codes.md",
        heading: ["Codes", "Definition"],
        language: "tln",
        text: "Code ::= ENUMERATED { a, b, c, d }",
      },
    ]);
    expect((await app.request(`${at}/code/local/packs/acme?path=docs%2Fnothing.md`)).status).toBe(
      404,
    );

    // The outline of the document says what it holds as data and where a program gets it, the
    // rows of each section beside what reads the section.
    const browsed = restBrowseSchema.parse(
      await (await app.request(`${at}/browse/local/packs/acme?path=docs%2Fcodes.md`)).json(),
    );
    if (browsed.status !== "ready") throw new Error("not ready");
    expect(browsed.outline).toMatchObject({
      tables: { count: 2, rows: 4 },
      codeBlocks: 1,
      data: {
        rows: "http://local.test/api/v1/rows/local/packs/acme?path=docs%2Fcodes.md",
        code: "http://local.test/api/v1/code/local/packs/acme?path=docs%2Fcodes.md",
      },
    });
    expect(browsed.outline?.headings.map((heading) => heading.rows)).toEqual([
      undefined,
      2,
      2,
      undefined,
    ]);
    const { client, call } = await connected(app);
    const outline = await call("browse_repo", { path: "docs/codes.md" });
    expect(outline).toContain(
      "Tables: 2 with 4 rows; as data: http://local.test/api/v1/rows/local/packs/acme?path=docs%2Fcodes.md",
    );
    expect(outline).toContain(
      "Code blocks: 1; as data: http://local.test/api/v1/code/local/packs/acme?path=docs%2Fcodes.md",
    );
    expect(outline).toMatch(/- ## Codes: A to B \(offset \d+, limit \d+; 2 rows\)/);
    expect(outline).toMatch(/- ## Definition \(offset \d+, limit \d+\)/);
    // A document without either says nothing of it.
    expect(await call("browse_repo", { path: "docs/guide.md" })).not.toContain("as data");
    await client.close();
  });

  it("resolves a link that names a section to what reads the section (ADR-0082)", async () => {
    const procedures = [
      "# 4 Link control",
      "",
      "## 4.2.6 Link resumption",
      "",
      "A lost link is taken up again.",
      "",
      "### 4.2.6.1 Initiation",
      "",
      "The buoy asks in its next window.",
      "",
      "## 4.2.7 Detection of carrier loss",
      "",
      "A station counts the windows without carrier.",
      "",
    ].join("\n");
    const clauses = Array.from({ length: 14 }, (_, at) => `## 9.${at + 1} Clause\n\nText.\n`);
    const { mount } = await pack({
      "docs/procedures.md": procedures,
      "docs/clauses.md": ["# 9 Clauses", "", ...clauses].join("\n"),
      "docs/overview.md": [
        "# Overview",
        "",
        "Resumption is [4.2.6](procedures.md#4.2.6); the loss is [4.2.7](procedures.md#4.2.7).",
        "The whole chapter is [here](procedures.md), and [the guide](guide.md) says how to read it.",
        "Nothing is numbered [9.99](procedures.md#9.99).",
        "",
      ].join("\n"),
      "docs/index.md": [
        "# Index",
        "",
        ...Array.from({ length: 14 }, (_, at) => `- [9.${at + 1}](clauses.md#9.${at + 1})`),
        "",
      ].join("\n"),
    });
    const app = appOf(mount);
    const { client, call } = await connected(app);

    // The links of the page, by the file each names: a file once, with its sections.
    const overview = await call("read_repo_file", { path: "docs/overview.md" });
    const start = procedures.indexOf("## 4.2.6");
    const next = procedures.indexOf("## 4.2.7");
    expect(overview).toContain(
      [
        "Resolved references; a section is read with read_repo_file: the path, its offset and its limit.",
        `- docs/procedures.md: 4.2.6 (offset ${start}, limit ${next - start}); 4.2.7 (offset ${next}, limit ${procedures.length - next})`,
        "- docs/guide.md",
      ].join("\n"),
    );
    // The section read by what the reference gave: the clause with the clause under it.
    const section = await call("read_repo_file", {
      path: "docs/procedures.md",
      offset: start,
      limit: next - start,
    });
    expect(section).toContain("--- content ---\n## 4.2.6 Link resumption\n");
    expect(section).toContain("### 4.2.6.1 Initiation");
    expect(section).not.toContain("4.2.7 Detection");

    // A dozen links are listed, the rest counted: an index of one chapter names it once.
    const index = await call("read_repo_file", { path: "docs/index.md" });
    expect(index).toMatch(/- docs\/clauses\.md: 9\.1 \(offset \d+, limit \d+\); 9\.2 /);
    expect(index).toContain("; 9.12 (offset ");
    expect(index).not.toContain("9.13 (offset");
    expect(index).toContain("- ... (2 more)");

    // Over REST every reference carries its section, and the one that names none says so in the diagnostics.
    const read = (await (
      await app.request("/api/v1/files/local/packs/acme?path=docs%2Foverview.md")
    ).json()) as {
      references: { href: string; path: string; section?: { offset: number; length: number } }[];
    };
    expect(read.references.map((reference) => [reference.href, reference.section])).toEqual([
      ["procedures.md#4.2.6", { offset: start, length: next - start }],
      ["procedures.md#4.2.7", { offset: next, length: procedures.length - next }],
      ["procedures.md", undefined],
      ["guide.md", undefined],
      ["procedures.md#9.99", undefined],
    ]);
    const browsed = restBrowseSchema.parse(
      await (await app.request("/api/v1/browse/local/packs/acme?path=docs")).json(),
    );
    if (browsed.status !== "ready") throw new Error("not ready");
    expect(browsed.diagnostics).toEqual([
      {
        path: "docs/overview.md",
        code: "fragment_not_found",
        message: expect.stringContaining(
          "a link names a section its file does not have (procedures.md#9.99)",
        ),
      },
    ]);
    await client.close();
  });

  it("answers the REST routes of the address, and nothing at another", async () => {
    const { mount } = await pack();
    const app = appOf(mount);
    const mounted = restMountSchema.parse(
      await (await app.request("/api/v1/mounts/local/packs/acme")).json(),
    );
    expect(mounted.address).toBe("/local/packs/acme");
    expect(mounted.repository.host).toBe("local");
    expect(mounted.verified).toBe(true);
    if (mounted.index.status !== "ready") throw new Error("not ready");
    expect(mounted.index.skills.map((skill) => skill.path)).toEqual(["marketing/ads/SKILL.md"]);
    const browsed = restBrowseSchema.parse(
      await (await app.request("/api/v1/browse/local/packs/acme?path=marketing")).json(),
    );
    if (browsed.status !== "ready") throw new Error("not ready");
    expect(browsed.entries.map((entry) => entry.path)).toEqual(["marketing/ads/SKILL.md"]);
    const skill = restSkillSchema.parse(
      await (
        await app.request("/api/v1/skills/local/packs/acme?path=marketing%2Fads%2FSKILL.md")
      ).json(),
    );
    if (skill.status !== "ready") throw new Error("not ready");
    expect(skill.skill.name).toBe("ads");
    expect(skill.commit).toBe("0".repeat(40));
    const elsewhere = await app.request("/api/v1/mounts/local/packs/other");
    expect(elsewhere.status).toBe(404);
    const pinned = await app.request("/api/v1/mounts/local/packs/acme@main");
    expect(pinned.status).toBe(404);
    const home = await app.request("/");
    expect(home.status).toBe(200);
    expect(await home.text()).toContain("/local/packs/acme  packs/acme");
  });

  it("takes a folder as the instructions and a listing name it, with its closing slash (ADR-0148)", async () => {
    const { mount } = await pack();
    const app = appOf(mount);
    const { client } = await connected(app);
    // What a client is told on connect names a folder with its closing slash: the path a model
    // has in front of it when it asks for the folder.
    expect(client.getInstructions()).toContain("\nmarketing/: 1 skill\n");
    const browsed = await client.callTool({
      name: "browse_repo",
      arguments: { path: "marketing/" },
    });
    expect(browsed.isError).not.toBe(true);
    expect(textOf(browsed)).toContain("marketing/ads/SKILL.md");
    expect(textOf(browsed)).toBe(
      textOf(await client.callTool({ name: "browse_repo", arguments: { path: "marketing" } })),
    );
    const found = await client.callTool({
      name: "search_repo",
      arguments: { query: "ad copy", path: "marketing/" },
    });
    expect(found.isError).not.toBe(true);
    expect(textOf(found)).toContain("under marketing/ ");
    expect(textOf(found)).toContain("1. skill: ads (marketing/ads/SKILL.md)");
    // The read of a file says of a folder what it says of one named without the slash.
    const folder = await client.callTool({ name: "read_repo_file", arguments: { path: "docs/" } });
    expect(textOf(folder)).toContain('This path is a folder. Call browse_repo with path "docs".');
    // The one slash a folder is written with, and no other.
    const doubled = await client.callTool({
      name: "browse_repo",
      arguments: { path: "marketing//" },
    });
    expect(doubled.isError).toBe(true);
    expect(textOf(doubled)).toContain("Use a repository-root path inside the mounted folder.");
    await client.close();

    const listed = restBrowseSchema.parse(
      await (await app.request("/api/v1/browse/local/packs/acme?path=marketing%2F")).json(),
    );
    if (listed.status !== "ready") throw new Error("not ready");
    expect(listed.path).toBe("marketing");
    expect(listed.entries.map((entry) => entry.path)).toEqual(["marketing/ads/SKILL.md"]);
    const searched = await app.request(
      "/api/v1/find/local/packs/acme?query=ad%20copy&path=marketing%2F",
    );
    expect(searched.status).toBe(200);
    // The read of a file sends a folder to the listing, named with the slash or without: it
    // said that the path was no path.
    const files = await (await app.request("/api/v1/files/local/packs/acme?path=docs%2F")).text();
    expect(files).toBe(
      await (await app.request("/api/v1/files/local/packs/acme?path=docs")).text(),
    );
    expect(files).toContain("Use browse for directories.");
    const rows = await app.request("/api/v1/rows/local/packs/acme?path=docs%2F");
    expect(rows.status).toBe(200);
    expect((await app.request("/api/v1/browse/local/packs/acme?path=marketing%2F%2F")).status).toBe(
      400,
    );
    // The bytes of a file are asked for by the file's path: the slash is a folder's.
    expect((await app.request("/api/v1/raw/local/packs/acme?path=docs%2Fguide.md%2F")).status).toBe(
      400,
    );
  });

  it("tells a query a shell of a legacy code page sent from one sent as UTF-8", async () => {
    const { mount } = await pack();
    const app = appOf(mount);
    const find = (query: string) => app.request(`/api/v1/find/local/packs/acme?query=${query}`);
    // It is told so, and not answered with nothing.
    const legacy = await find("%C8%DE%B0%A1");
    expect(legacy.status).toBe(400);
    expect(await legacy.json()).toMatchObject({
      error: {
        code: "request.invalid",
        message: expect.stringContaining("not percent-encoded from UTF-8: query."),
      },
    });
    // The same word sent as UTF-8 is searched, and so is a percent sign that begins no escape.
    expect((await find("%ED%9C%B4%EA%B0%80")).status).toBe(200);
    expect((await find("50%")).status).toBe(200);
  });

  it("serves one mount to the client at the other end of standard input and output", async () => {
    const { mount } = await pack();
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const lines = createInterface({ input: stdout })[Symbol.asyncIterator]();
    const served = await serveOverStdio(mount, { ...options(), stdin, stdout });
    /** Asks, and reads on to the answer of that id: what else the server says is passed over. */
    const ask = async (id: number, method: string, params: unknown) => {
      stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      for (;;) {
        const line = await lines.next();
        if (line.done === true) throw new Error(`the server closed before it answered ${method}`);
        const message = JSON.parse(line.value) as { id?: unknown; result?: unknown };
        if (message.id === id) return message;
      }
    };
    const initialized = await ask(1, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "skillcdn-test", version: "0.0.0" },
    });
    const serverInfo = (initialized.result as { serverInfo: { name: string } }).serverInfo;
    expect(serverInfo.name).toBe("skillcdn");
    stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    const tools = await ask(2, "tools/list", {});
    const names = (tools.result as { tools: { name: string }[] }).tools.map((tool) => tool.name);
    expect(names.sort()).toEqual(["browse_repo", "load_skill", "read_repo_file", "search_repo"]);
    const loaded = await ask(3, "tools/call", {
      name: "load_skill",
      arguments: { path: "marketing/ads/SKILL.md" },
    });
    expect(textOf(loaded.result as { content?: unknown })).toContain("Skill: ads");
    // The client closes its end: the transport closes, and the command may return.
    stdin.end();
    await served.closed;
  });

  it("counts the reads through the routes as the tools count theirs, with the app the user agent names", async () => {
    const { mount } = await pack();
    const calls: string[] = [];
    const loads: string[] = [];
    const reads: string[] = [];
    const clients: string[] = [];
    const app = routesOf(mount, {
      clientAddress: (c) => c.req.header("x-test-peer"),
      hooks: {
        call: (_mount, subject) => calls.push(subject),
        skillLoad: (_mount, directory) => loads.push(directory),
        fileRead: (_mount, path) => reads.push(path),
        client: (_mount, address, named) => clients.push(`${address ?? "-"} ${named ?? "-"}`),
      },
    });
    const read = (path: string, agent?: string, peer = "203.0.113.7") =>
      app.request(path, {
        headers: { ...(agent === undefined ? {} : { "user-agent": agent }), "x-test-peer": peer },
      });
    const cli = "skillcdn-cli/0.2.0 (node 24.0.0; linux)";
    const at = "/local/packs/acme";
    expect((await read(`/api/v1/mounts${at}`, cli)).status).toBe(200);
    expect((await read(`/api/v1/browse${at}?path=marketing`, cli)).status).toBe(200);
    expect((await read(`/api/v1/find${at}?query=ad`, cli)).status).toBe(200);
    expect((await read(`/api/v1/skills${at}?path=marketing%2Fads%2FSKILL.md`, cli)).status).toBe(
      200,
    );
    // A skill that is not there is a call and no load.
    expect((await read(`/api/v1/skills${at}?path=marketing%2Fseo%2FSKILL.md`, cli)).status).toBe(
      404,
    );
    expect((await read(`/api/v1/files${at}?path=docs%2Fguide.md`, cli)).status).toBe(200);
    // The next page of a file is the same read; a skill's document read as a file is a load of
    // the skill.
    expect(
      (await read(`/api/v1/files${at}?path=docs%2Fguide.md&offset=5&limit=5`, cli)).status,
    ).toBe(200);
    expect((await read(`/api/v1/files${at}?path=marketing%2Fads%2FSKILL.md`, cli)).status).toBe(
      200,
    );
    // A browser, whichever it is, and a program that says nothing of itself.
    const browser =
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
    await read(`/api/v1/mounts${at}`, browser, "203.0.113.8");
    await read(`/api/v1/mounts${at}`, undefined, "203.0.113.9");
    expect(calls).toEqual([
      "rest/mounts",
      "rest/browse",
      "rest/find",
      "rest/skills",
      "rest/skills",
      "rest/files",
      "rest/files",
      "rest/files",
      "rest/mounts",
      "rest/mounts",
    ]);
    expect(loads).toEqual(["marketing/ads", "marketing/ads"]);
    expect(reads).toEqual(["docs/guide.md"]);
    expect(clients.slice(0, 2)).toEqual(["203.0.113.7 skillcdn-cli", "203.0.113.7 skillcdn-cli"]);
    expect(clients.slice(-2)).toEqual(["203.0.113.8 browser", "203.0.113.9 -"]);
    expect(clientAppOf("curl/8.5.0")).toBe("curl");
    expect(clientAppOf("node")).toBe("node");
    expect(clientAppOf("  ")).toBeUndefined();
  });
});

describe("the bytes of a file served from a machine (ADR-0077)", () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  const pictured = () =>
    pack({
      "docs/ch3.md": "# Chapter 3\n\n![A figure](images/a.png)\n",
      "docs/images/a.png": PNG,
    });

  it("sends a served file as an attachment from its own route, and names that route over HTTP", async () => {
    const { root, mount } = await pictured();
    const app = createLocalApp({
      mounts: [mount],
      ...options(),
      host: "local.test",
      rawFile: (_mount, path) => openWorkingTreeFile(root, path),
    });
    const sent = await app.request(
      "http://local.test/api/v1/raw/local/packs/acme?path=docs%2Fimages%2Fa.png",
    );
    expect(sent.status).toBe(200);
    expect(sent.headers.get("content-type")).toBe("application/octet-stream");
    expect(sent.headers.get("content-disposition")).toBe(
      `attachment; filename="a.png"; filename*=UTF-8''a.png`,
    );
    expect(sent.headers.get("x-content-type-options")).toBe("nosniff");
    expect(sent.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    expect(sent.headers.get("content-length")).toBe(String(PNG.byteLength));
    expect(new Uint8Array(await sent.arrayBuffer())).toEqual(PNG);
    // What is not a file of the pack is not sent, whatever is on the disk beside the pack.
    expect(
      (await app.request("http://local.test/api/v1/raw/local/packs/acme?path=nothing.png")).status,
    ).toBe(404);
    expect(
      (
        await app.request(
          "http://local.test/api/v1/raw/local/packs/acme?path=..%2Facme%2FSKILLCDN.md",
        )
      ).status,
    ).toBe(400);
    // A read of the picture sends the reader to that route, at the origin it asked at.
    const refused = await app.request(
      "http://local.test/api/v1/files/local/packs/acme?path=docs%2Fimages%2Fa.png",
    );
    expect(refused.status).toBe(415);
    const refusal = (await refused.json()) as { error: { message: string } };
    expect(refusal).toMatchObject({
      error: {
        code: "file.not_text",
        sourceUrl: "http://local.test/api/v1/raw/local/packs/acme?path=docs%2Fimages%2Fa.png",
      },
    });
    // The pack is one machine's, so the mount is private, but the route asks for no credential:
    // the line a private repository of a git host gets would send the reader looking for one.
    expect(refusal.error.message).not.toContain("credential");
    const { client, call } = await connected(app);
    const read = await client.callTool({
      name: "read_repo_file",
      arguments: { path: "docs/images/a.png" },
    });
    expect(read.isError).toBe(true);
    expect(textOf(read)).toContain(
      "Fetch it from the source: http://local.test/api/v1/raw/local/packs/acme?path=docs%2Fimages%2Fa.png",
    );
    expect(textOf(read)).not.toContain("credential");
    // The outline of the chapter names its picture with its words.
    expect(await call("browse_repo", { path: "docs/ch3.md" })).toContain(
      "1 image, read as text where the document describes them:\n- docs/images/a.png: A figure",
    );
    await client.close();
  });

  it.each([
    ["요금.md", `filename="__.md"; filename*=UTF-8''%EC%9A%94%EA%B8%88.md`],
    [
      'a"; filename="b.exe',
      `filename="a_; filename=_b.exe"; filename*=UTF-8''a%22%3B%20filename%3D%22b.exe`,
    ],
    [
      "a\r\nset-cookie: b",
      `filename="a__set-cookie: b"; filename*=UTF-8''a%0D%0Aset-cookie%3A%20b`,
    ],
  ])("names the file %j in one header, which the name says nothing else in", (name, named) => {
    const headers = new Headers(rawFileHeaders(`docs/${name}` as RepoPath, 1));
    expect(headers.get("content-disposition")).toBe(`attachment; ${named}`);
    expect(headers.has("set-cookie")).toBe(false);
  });

  it("sends the reader to the source where it has no bytes to send", async () => {
    const { mount } = await pictured();
    const app = appOf(mount);
    const sent = await app.request(
      "http://local.test/api/v1/raw/local/packs/acme?path=docs%2Fimages%2Fa.png",
      { redirect: "manual" },
    );
    expect(sent.status).toBe(302);
    expect(sent.headers.get("location")).toBe(
      "http://local.test/api/v1/raw/local/packs/acme?path=docs%2Fimages%2Fa.png",
    );
  });
});

describe("the listing of a directory served from a machine (REST)", () => {
  it("lists the skills with their digests, and answers one URI as a skill, a file or a directory", async () => {
    const { mount } = await pack({ "marketing/ads/references/tone.md": "# Tone\n\nFriendly.\n" });
    const app = appOf(mount);
    const base = "http://local.test/api/v1/listing/local/packs/acme";
    const listing = restListingSchema.parse(await (await app.request(base)).json());
    if (listing.status !== "ready") throw new Error("expected a ready index");
    expect(listing.total).toBe(1);
    expect(listing.nextCursor).toBeNull();
    const [ads] = listing.skills;
    if (ads === undefined) throw new Error("expected the ads skill");
    expect(ads.uri).toBe("skill://local/packs/acme/marketing/ads/SKILL.md");
    expect(ads.frontmatter).toMatchObject({ name: "ads" });
    expect(ads.resources.map((resource) => resource.uri).sort()).toEqual([
      "skill://local/packs/acme/marketing/ads/SKILL.md",
      "skill://local/packs/acme/marketing/ads/references/tone.md",
    ]);
    for (const resource of ads.resources) {
      expect(resource.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    }

    const listed = async (uri: string) =>
      restListedSchema.parse(
        await (await app.request(`${base}?uri=${encodeURIComponent(uri)}`)).json(),
      );
    const skill = await listed(ads.uri);
    if (skill.status !== "ready" || skill.item.kind !== "skill")
      throw new Error("expected the skill");
    expect(skill.item.skill).toEqual(ads);
    expect(skill.item.document).toContain("# Ads");
    expect(skill.item.document).toContain("Be brief.");
    expect(skill.item.digest).toBe(
      ads.resources.find((resource) => resource.uri === ads.uri)?.digest,
    );
    const file = await listed("skill://local/packs/acme/marketing/ads/references/tone.md");
    if (file.status !== "ready" || file.item.kind !== "file") throw new Error("expected the file");
    expect(file.item).toMatchObject({
      mimeType: "text/markdown",
      text: "# Tone\n\nFriendly.\n",
      blob: null,
    });
    const directory = await listed("skill://local/packs/acme/marketing/ads");
    if (directory.status !== "ready" || directory.item.kind !== "directory") {
      throw new Error("expected the directory");
    }
    expect(directory.item.resources.map((resource) => resource.name).sort()).toEqual([
      "SKILL.md",
      "references",
    ]);
    const nothing = await app.request(
      `${base}?uri=${encodeURIComponent("skill://local/packs/acme/nothing/SKILL.md")}`,
    );
    expect(nothing.status).toBe(404);
    expect(await nothing.json()).toMatchObject({ error: { code: "listing.not_found" } });
    // A page and a URI at once is a malformed request.
    expect((await app.request(`${base}?cursor=c&uri=x`)).status).toBe(400);
    // A working tree is one machine's: nothing of it is kept.
    expect((await app.request(base)).headers.get("cache-control")).toBe("no-store");
  });
});

describe("the address a directory served from a machine answers at", () => {
  const at = "/local/packs/acme";
  const guide = `/api/v1/files${at}?path=docs%2Fguide.md`;
  /** The first request of an MCP client, with the headers given. */
  const initialize = (headers: Record<string, string> = {}): RequestInit => ({
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "skillcdn-test", version: "0.0.0" },
      },
    }),
  });
  const refused = (answer: Response): void => {
    expect(answer.status).toBe(403);
    expect(answer.headers.get("access-control-allow-origin")).toBeNull();
  };

  it("refuses a request for another host name: its routes, its listing and its MCP endpoint", async () => {
    const { mount } = await pack();
    const app = appOf(mount);
    refused(await app.request(`http://pages.example:11189${guide}`));
    refused(await app.request("http://pages.example:11189/"));
    refused(await app.request(`http://pages.example:11189${at}`, initialize()));
    // The name a browser asks for, in the Host header, whatever the name stands for.
    refused(
      await app.request(`http://127.0.0.1:11189${guide}`, {
        headers: { host: "pages.example:11189" },
      }),
    );
    refused(
      await app.request(`http://127.0.0.1:11189${at}`, {
        ...initialize({ host: "localhost.pages.example:11189" }),
      }),
    );
  });

  it("refuses a request a page of another origin sent, to its routes and its MCP endpoint", async () => {
    const { mount } = await pack();
    const app = appOf(mount);
    for (const origin of [
      "https://pages.example",
      "http://localhost:3000",
      "http://127.0.0.1:3000",
      "null",
    ]) {
      refused(await app.request(`http://127.0.0.1:11189${guide}`, { headers: { origin } }));
      refused(await app.request(`http://127.0.0.1:11189${at}`, initialize({ origin })));
    }
    // Nor does it tell such a page that it may ask.
    refused(
      await app.request(`http://127.0.0.1:11189${guide}`, {
        method: "OPTIONS",
        headers: { origin: "https://pages.example", "access-control-request-method": "GET" },
      }),
    );
  });

  it("answers at a loopback name, an address and the host it listens on, from no origin or its own", async () => {
    const { mount } = await pack();
    const app = appOf(mount);
    for (const origin of [
      "http://127.0.0.1:11189",
      "http://localhost:11189",
      "http://[::1]:11189",
      "http://192.0.2.10:11189",
      "http://local.test",
    ]) {
      for (const headers of [{}, { origin }] as Record<string, string>[]) {
        const answer = await app.request(`${origin}${guide}`, { headers });
        expect(answer.status).toBe(200);
        // What is served from a machine is the person's own: no page elsewhere is let read it.
        expect(answer.headers.get("access-control-allow-origin")).toBeNull();
        expect((await app.request(`${origin}${at}`, initialize(headers))).status).toBe(200);
      }
    }
    const named = await app.request(`http://127.0.0.1:11189${guide}`, {
      headers: { host: "localhost:11189" },
    });
    expect(named.status).toBe(200);
    // Not told the host it listens on, it answers at a loopback name and an address alone.
    const unnamed = createLocalApp({ mounts: [mount], ...options() });
    expect((await unnamed.request(`http://localhost:11189${guide}`)).status).toBe(200);
    refused(await unnamed.request(`http://local.test${guide}`));
  });

  it("answers at the machine's own name where it listens beyond the loopback, and not on the loopback alone (ADR-0164)", async () => {
    const { mount } = await pack();
    const listening = (host: string | undefined, machine: string) =>
      createLocalApp({ mounts: [mount], ...options(), host, machine });
    for (const host of ["0.0.0.0", "::", "192.0.2.10", "bench.lab.example"]) {
      const app = listening(host, "Workbench-7");
      // As written and under .local, whatever the case it is asked in.
      for (const name of ["workbench-7", "WORKBENCH-7", "workbench-7.local", "Workbench-7.Local"]) {
        expect((await app.request(`http://${name}:11190${guide}`)).status).toBe(200);
        const asked = await app.request(`http://192.0.2.10:11190${guide}`, {
          headers: { host: `${name}:11190` },
        });
        expect({ host, name, status: asked.status }).toEqual({ host, name, status: 200 });
        expect((await app.request(`http://${name}:11190${at}`, initialize())).status).toBe(200);
      }
      // A name that is not the machine's is still refused, one that only begins or ends as it does too.
      for (const name of [
        "pages.example",
        "workbench-7.pages.example",
        "workbench-7.localhost",
        "my-workbench-7",
        "workbench-7.local.",
      ]) {
        refused(await app.request(`http://${name}:11190${guide}`));
        refused(
          await app.request(`http://192.0.2.10:11190${guide}`, {
            headers: { host: `${name}:11190` },
          }),
        );
      }
    }
    // A machine named with its domain is called by its first label as well.
    const domain = listening("0.0.0.0", "bench.lab.example");
    for (const name of ["bench.lab.example", "bench", "bench.local"]) {
      expect((await domain.request(`http://${name}:11190${guide}`)).status).toBe(200);
    }
    refused(await domain.request(`http://lab.example:11190${guide}`));
    refused(await domain.request(`http://bench.lab.example.local:11190${guide}`));
    // On the loopback alone nothing reaches the server by the machine's name, so it is no name of it.
    for (const host of [
      undefined,
      "127.0.0.1",
      "127.1",
      "127.8.9.10",
      "localhost",
      "LOCALHOST",
      "::1",
      "[::1]",
      "0:0:0:0:0:0:0:1",
      "::ffff:127.0.0.1",
    ]) {
      const app = listening(host, "Workbench-7");
      for (const name of ["workbench-7", "workbench-7.local"]) {
        const asked = await app.request(`http://${name}:11189${guide}`);
        expect({ host, name, status: asked.status }).toEqual({ host, name, status: 403 });
      }
      expect((await app.request(`http://localhost:11189${guide}`)).status).toBe(200);
    }
  });

  it("answers at the names it is given, on the loopback as well, and at no other (ADR-0164)", async () => {
    const { mount } = await pack();
    for (const host of ["127.0.0.1", "0.0.0.0"]) {
      const app = createLocalApp({
        mounts: [mount],
        ...options(),
        host,
        names: ["packs.example", "Alias.Lab.Example"],
      });
      for (const name of ["packs.example", "PACKS.example", "alias.lab.example"]) {
        expect((await app.request(`http://${name}${guide}`)).status).toBe(200);
        // Whatever port a proxy or a forwarded port gives it.
        expect((await app.request(`http://${name}:8443${at}`, initialize())).status).toBe(200);
      }
      for (const name of ["pages.example", "lab.example", "packs.example.pages.example"]) {
        refused(await app.request(`http://${name}${guide}`));
      }
    }
    // What is no host name alone names nothing, and never everything.
    const odd = createLocalApp({
      mounts: [mount],
      ...options(),
      names: ["*", "", "pages.example:8080", "http://pages.example", "a b", "pages.example/x"],
    });
    refused(await odd.request(`http://pages.example:8080${guide}`));
    refused(await odd.request(`http://pages.example${guide}`));
    refused(await odd.request(`http://anything.example${guide}`));
  });

  it("takes the origin of its own page under any of its names, and no other (ADR-0164)", async () => {
    const { mount } = await pack();
    const app = createLocalApp({
      mounts: [mount],
      ...options(),
      host: "0.0.0.0",
      machine: "Workbench-7",
      names: ["packs.example"],
    });
    for (const origin of [
      "http://workbench-7:11190",
      "http://workbench-7.local:11190",
      "http://packs.example",
      "http://192.0.2.10:11190",
    ]) {
      const own = await app.request(`${origin}${guide}`, { headers: { origin } });
      expect({ origin, status: own.status }).toEqual({ origin, status: 200 });
      expect(own.headers.get("access-control-allow-origin")).toBeNull();
      expect((await app.request(`${origin}${at}`, initialize({ origin }))).status).toBe(200);
    }
    // Another port, another scheme or another of its names is another origin, as to a browser.
    for (const origin of [
      "http://workbench-7:3000",
      "https://workbench-7:11190",
      "http://packs.example",
      "http://workbench-7.local:11190",
      "http://pages.example",
      "null",
    ]) {
      refused(await app.request(`http://workbench-7:11190${guide}`, { headers: { origin } }));
      refused(await app.request(`http://workbench-7:11190${at}`, initialize({ origin })));
    }
  });

  it("says which names it answers at, and whether it listens beyond the loopback (ADR-0164)", () => {
    expect(localNames({})).toEqual([]);
    expect(localNames({ host: "127.0.0.1", machine: "Workbench-7" })).toEqual([]);
    expect(localNames({ host: "0.0.0.0", machine: "Workbench-7" })).toEqual([
      "workbench-7",
      "workbench-7.local",
    ]);
    expect(localNames({ host: "::", machine: "bench.lab.example" })).toEqual([
      "bench.lab.example",
      "bench",
      "bench.local",
    ]);
    // A machine already named under .local is not named so twice.
    expect(localNames({ host: "0.0.0.0", machine: "Bench.local" })).toEqual([
      "bench.local",
      "bench",
    ]);
    // The host listened on first where it is a name, then the machine's, then the names given.
    expect(
      localNames({
        host: "Bench.Lab.Example",
        machine: "bench",
        names: ["packs.example", "bench", "192.0.2.10", "localhost", "[::1]"],
      }),
    ).toEqual(["bench.lab.example", "bench", "bench.local", "packs.example"]);
    expect(localNames({ host: "localhost", names: ["Packs.Example"] })).toEqual(["packs.example"]);
    // A name with letters outside ASCII is the one a browser asks for, as DNS spells it.
    expect(localNames({ host: "0.0.0.0", machine: "Bücher" })).toEqual([
      "xn--bcher-kva",
      "xn--bcher-kva.local",
    ]);
    // A machine with no name, or one no URL would write, adds nothing.
    expect(localNames({ host: "0.0.0.0", machine: "" })).toEqual([]);
    expect(localNames({ host: "0.0.0.0", machine: "work bench" })).toEqual([]);
    for (const host of ["0.0.0.0", "::", "192.0.2.10", "bench", "localhost.pages.example"]) {
      expect({ host, beyond: listensBeyondLoopback(host) }).toEqual({ host, beyond: true });
    }
    for (const host of [undefined, "127.0.0.1", "127.1", "localhost", "::1", "[::1]"]) {
      expect({ host, beyond: listensBeyondLoopback(host) }).toEqual({ host, beyond: false });
    }
  });

  it("says whether a server of those names answers at an authority, for an app that checks it itself", () => {
    const names = new Set(localNames({ names: ["Packs.Example"] }));
    for (const authority of [
      "localhost",
      "LOCALHOST:11190",
      "127.0.0.1:11190",
      "192.0.2.10",
      "[::1]:11190",
      "[2001:db8::10]",
      "packs.example",
      "PACKS.Example:8443",
      "packs.example:80",
    ]) {
      expect({ authority, answered: answersAt(names, authority) }).toEqual({
        authority,
        answered: true,
      });
    }
    for (const authority of [
      "pages.example",
      "packs.example.pages.example",
      "localhost.pages.example:11190",
      "packs.example.",
      // What is more than a host and a port addresses nothing.
      "user@packs.example",
      "packs.example/path",
      "packs.example:port",
      "",
    ]) {
      expect({ authority, answered: answersAt(names, authority) }).toEqual({
        authority,
        answered: false,
      });
    }
    // With no name of its own a server answers at localhost and an address alone.
    expect(answersAt(new Set(), "localhost:11190")).toBe(true);
    expect(answersAt(new Set(), "packs.example")).toBe(false);
  });

  it("leaves a deployment's address routes readable from a page of any origin", async () => {
    const { mount } = await pack();
    const app = routesOf(mount);
    for (const headers of [{}, { origin: "https://pages.example" }]) {
      const answer = await app.request(`https://deployment.example${guide}`, { headers });
      expect(answer.status).toBe(200);
      expect(answer.headers.get("access-control-allow-origin")).toBe("*");
    }
  });
});

describe("the type of an answer of the address routes", () => {
  it("is the one it says, a table sent as CSV included: every answer says nosniff", async () => {
    const { mount } = await pack({
      "docs/codes.md": "# Codes\n\n| Code | Meaning |\n|---|---|\n| A | <b>open</b> |\n",
    });
    const at = "http://localhost/api/v1";
    const csv = `${at}/rows/local/packs/acme?path=docs%2Fcodes.md&format=csv`;
    for (const app of [routesOf(mount), appOf(mount)]) {
      for (const url of [
        csv,
        `${at}/rows/local/packs/acme?path=docs%2Fcodes.md`,
        `${at}/mounts/local/packs/acme`,
        `${at}/files/local/packs/acme?path=docs%2Fnothing.md`,
        `${at}/browse/local/packs/acme?limit=0`,
      ]) {
        const answer = await app.request(url);
        expect(answer.headers.get("x-content-type-options")).toBe("nosniff");
      }
      // The cells are sent as they are written.
      const sent = await app.request(csv);
      expect(sent.headers.get("content-type")).toBe("text/csv; charset=utf-8");
      expect(await sent.text()).toContain("<b>open</b>");
    }
  });
});
