import { createHash } from "node:crypto";
import type { Client } from "@modelcontextprotocol/client";
import { renderSkillSections } from "@skillcdn/core";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { gitBlobHash } from "@skillcdn/indexer";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as z from "zod";
import { createFixtureHost, fixtureCommits } from "./testing/fixture-host.js";
import { createHarness } from "./testing/harness.js";
import type { Files } from "./testing/local-packs.js";
import { indexed, repositoryWith } from "./testing/mounts.js";
import { call } from "./testing/tool-text.js";

// The MCP skills extension (ADR-0024, ADR-0025): what a host that implements it gets.

let database: TestDatabase;
beforeAll(async () => {
  database = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});
afterAll(async () => {
  await database?.drop();
});

const skill = (body: string, name = "write", fields = ""): string =>
  `---\nname: ${name}\ndescription: Practical guidance.\n${fields}---\n${body}`;

/** A deployment that serves these files, and a client of it once they are indexed. */
async function served(variant: string, files: Files) {
  const { h, address } = repositoryWith(database, variant, files, { indexWaitMs: 100 });
  await indexed(h, address);
  return { h, address, client: await h.connect(address) };
}

const PREFIX = "skill://gh/acme/multi-skill";

const cacheable = {
  ttlMs: z.number().int().nonnegative(),
  cacheScope: z.enum(["public", "private"]),
};
const resource = z.object({ uri: z.string(), digest: z.string(), size: z.number().int() });
const entry = z.object({
  uri: z.string(),
  frontmatter: z.record(z.string(), z.unknown()),
  resources: z.array(resource),
});
const listSchema = z.object({
  skills: z.array(entry),
  nextCursor: z.string().optional(),
  ...cacheable,
});
const getSchema = z.object({ skill: entry, ...cacheable });
const directorySchema = z.object({
  resources: z.array(z.object({ uri: z.string(), name: z.string(), mimeType: z.string() })),
  ...cacheable,
});

const list = (client: Client) => client.request({ method: "skills/list", params: {} }, listSchema);
const get = (client: Client, uri: string) =>
  client.request({ method: "skills/get", params: { uri } }, getSchema);
const readDirectory = (client: Client, uri: string) =>
  client.request({ method: "resources/directory/read", params: { uri } }, directorySchema);
/** How a host is told that a URI is nothing: with the code of invalid parameters. */
const NOTHING = { code: -32602 };

const sha256 = (bytes: Uint8Array): string =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

/** Reads a resource the way a host does: the bytes, whether they came as text or as base64. */
async function readBytes(client: Client, uri: string): Promise<Uint8Array> {
  const read = await client.readResource({ uri });
  const [content] = read.contents;
  if (content === undefined) throw new Error(`nothing at ${uri}`);
  return "text" in content && typeof content.text === "string"
    ? new TextEncoder().encode(content.text)
    : new Uint8Array(Buffer.from(String((content as { blob?: string }).blob ?? ""), "base64"));
}

describe("the MCP skills extension", () => {
  it("lists skills whose every file reads back as the digest and size it declared", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff]);
    const { client } = await served("ext-list", {
      "SKILLCDN.md":
        "---\ndescription: Collection guidance.\ndocuments: [docs]\n---\n# Rules\n\nAsk first.",
      "docs/shared.md": "# Shared\n\nWhat the family knows.",
      "skills/write/SKILL.md": skill(
        "Write the document.",
        "write",
        "skillcdn:\n  include: [/docs/shared.md, style.md]\n",
      ),
      "skills/write/style.md": "Short sentences.",
      "skills/write/assets/logo.png": png,
    });
    try {
      expect(client.getServerCapabilities()).toMatchObject({
        resources: {},
        extensions: { "io.modelcontextprotocol/skills": { directoryRead: true } },
      });
      const listed = await list(client);
      expect(listed.cacheScope).toBe("public");
      expect(listed.ttlMs).toBeGreaterThan(0);
      expect(listed.nextCursor).toBeUndefined();
      expect(listed.skills.map((item) => item.uri)).toEqual([
        `${PREFIX}/skills/incident-review/SKILL.md`,
        `${PREFIX}/skills/release-notes/SKILL.md`,
        `${PREFIX}/skills/write/SKILL.md`,
      ]);
      const write = listed.skills.find((item) => item.uri.endsWith("/write/SKILL.md"));
      if (write === undefined) throw new Error("the added skill must be listed");
      // The listing declares the served front matter: the author's fields, without what
      // SkillCDN adds, and the files of the skill with digests over what a read returns. A page
      // shared between skills is no file of the skill: it is in the text of its document.
      expect(write.frontmatter).toEqual({ name: "write", description: "Practical guidance." });
      expect(write.resources.map((file) => file.uri)).toEqual([
        `${PREFIX}/skills/write/SKILL.md`,
        `${PREFIX}/skills/write/assets/logo.png`,
        `${PREFIX}/skills/write/style.md`,
      ]);
      for (const item of listed.skills) {
        for (const file of item.resources) {
          const bytes = await readBytes(client, file.uri);
          expect(sha256(bytes), file.uri).toBe(file.digest);
          expect(bytes.byteLength, file.uri).toBe(file.size);
        }
      }
      const logo = await client.readResource({ uri: `${PREFIX}/skills/write/assets/logo.png` });
      expect(logo.contents[0]).toMatchObject({ mimeType: "image/png" });
      expect(logo.contents[0]).not.toHaveProperty("text");

      // The SKILL.md is the assembled document: a plain skill with the rules and the included
      // file inside it, and the same sections the tool serves.
      const read = await client.readResource({ uri: write.uri });
      const document = (read.contents[0] as { text?: string }).text ?? "";
      expect(read.contents[0]).toMatchObject({ mimeType: "text/markdown" });
      expect(
        document.startsWith('---\nname: "write"\ndescription: "Practical guidance."\n---\n'),
      ).toBe(true);
      expect(document).not.toContain("skillcdn");
      expect(document).toContain(
        "> Assembled by SkillCDN from `SKILLCDN.md`, `skills/write/SKILL.md`, `docs/shared.md` and `skills/write/style.md`.\n",
      );
      // Nothing of the document moves with the commit (ADR-0117).
      expect(document).not.toContain("at commit");
      const sections = renderSkillSections({
        rules: [{ path: "SKILLCDN.md", body: "# Rules\n\nAsk first." }],
        body: "Write the document.",
        included: [
          { path: "docs/shared.md", content: "# Shared\n\nWhat the family knows." },
          { path: "skills/write/style.md", content: "Short sentences." },
        ],
      });
      expect(document).toContain(sections);
      const loaded = await call(client, "load_skill", { path: "skills/write/SKILL.md" });
      expect(loaded.text).toContain(sections);

      // skills/get answers for a listed skill and refuses anything else with invalid params.
      const got = await get(client, write.uri);
      expect(got.skill).toEqual(write);
      for (const uri of [
        `${PREFIX}/skills/nowhere/SKILL.md`,
        `${PREFIX}/skills/write/style.md`,
        "skill://gh/acme/other/skills/write/SKILL.md",
        "not a uri",
      ]) {
        await expect(get(client, uri), uri).rejects.toMatchObject(NOTHING);
      }
      await expect(
        client.readResource({ uri: `${PREFIX}/skills/write/missing.md` }),
      ).rejects.toMatchObject(NOTHING);

      // Directory reads, and the resource list of the current revision's own catalog.
      const folder = await readDirectory(client, `${PREFIX}/skills/write`);
      expect(folder.resources).toEqual([
        { uri: `${PREFIX}/skills/write/assets`, name: "assets", mimeType: "inode/directory" },
        { uri: `${PREFIX}/skills/write/SKILL.md`, name: "SKILL.md", mimeType: "text/markdown" },
        { uri: `${PREFIX}/skills/write/style.md`, name: "style.md", mimeType: "text/markdown" },
      ]);
      await expect(readDirectory(client, `${PREFIX}/skills/nowhere`)).rejects.toMatchObject(
        NOTHING,
      );
      const resources = await client.listResources();
      expect(resources.resources.map((item) => item.uri)).toEqual(
        listed.skills.map((item) => item.uri),
      );
      expect(resources.resources[2]).toMatchObject({ name: "write", mimeType: "text/markdown" });
    } finally {
      await client.close();
    }
  });

  it("names a root skill's files after the skill, and no address of them in the instructions", async () => {
    const h = createHarness(database, { host: createFixtureHost("ext-root"), indexWaitMs: 100 });
    const address = `/gh/acme/single-skill@${fixtureCommits("ext-root").main}`;
    await indexed(h, address);
    const client = await h.connect(address);
    try {
      const root = "skill://gh/acme/single-skill/commit-messages";
      // A host that implements the extension has the addresses from it, and no model can use one.
      expect(client.getInstructions()).not.toContain("skill://");
      const listed = await list(client);
      expect(listed.skills).toHaveLength(1);
      const [only] = listed.skills;
      expect(only?.uri).toBe(`${root}/SKILL.md`);
      expect(only?.resources.map((file) => file.uri)).toEqual([
        `${root}/SKILL.md`,
        `${root}/references/checklist.md`,
      ]);
      for (const file of only?.resources ?? []) {
        expect(sha256(await readBytes(client, file.uri))).toBe(file.digest);
      }
      const folder = await readDirectory(client, root);
      expect(folder.resources.map((item) => item.name)).toEqual(["references", "SKILL.md"]);
    } finally {
      await client.close();
    }
  });

  it("lists a skill that a host could not hold whole through the tools only", async () => {
    const { client } = await served("ext-unlisted", {
      "skills/ad-copy/SKILL.md": skill("Named write, in a directory that is not.", "write"),
    });
    try {
      const listed = await list(client);
      expect(listed.skills.map((item) => item.uri)).not.toContainEqual(
        expect.stringContaining("ad-copy"),
      );
      const loaded = await call(client, "load_skill", { path: "skills/ad-copy/SKILL.md" });
      expect(loaded.isError).toBe(false);
      expect(loaded.text).toContain("directory must be named after the skill");
    } finally {
      await client.close();
    }
  });

  it("lists a skill without a file over the read limit, and names the file with its source", async () => {
    const big = `{"fonts":"${"x".repeat(5000)}"}`;
    const { client } = await served("ext-oversized", {
      "skills/write/SKILL.md": skill("Write the document."),
      "skills/write/style.md": "Short sentences.",
      "skills/write/data/fonts.json": big,
    });
    try {
      const commit = fixtureCommits("ext-oversized").main;
      // The URL spells the repository as its host does, however the address was typed.
      const sourceUrl = `https://raw.githubusercontent.com/Acme/multi-skill/${commit}/skills/write/data/fonts.json`;
      const listed = await list(client);
      const write = listed.skills.find((item) => item.uri.endsWith("/write/SKILL.md"));
      if (write === undefined) throw new Error("the skill must be listed without the file");
      // The listing holds what the host can hold; the document says what was left out and where.
      expect(write.resources.map((file) => file.uri)).toEqual([
        `${PREFIX}/skills/write/SKILL.md`,
        `${PREFIX}/skills/write/style.md`,
      ]);
      const read = await client.readResource({ uri: write.uri });
      const document = (read.contents[0] as { text?: string }).text ?? "";
      // In the document the file is named by what it holds, so that the line, and the digest
      // over it, stay from commit to commit while the file does (ADR-0117).
      const blobUrl = `https://api.github.com/repos/Acme/multi-skill/git/blobs/${gitBlobHash(new TextEncoder().encode(big))}`;
      expect(document).toContain(
        `> Not included, over this server's file size limit: \`skills/write/data/fonts.json\` (${big.length} bytes); fetch it from ${blobUrl} with the header \`Accept: application/vnd.github.raw+json\`\n`,
      );
      expect(document).not.toContain(commit);
      expect(sha256(new TextEncoder().encode(document))).toBe(write.resources[0]?.digest);
      await expect(
        client.readResource({ uri: `${PREFIX}/skills/write/data/fonts.json` }),
      ).rejects.toMatchObject(NOTHING);
      const folder = await readDirectory(client, `${PREFIX}/skills/write`);
      expect(folder.resources.map((item) => item.name)).toEqual(["SKILL.md", "style.md"]);

      // The tools say the same: the file is named with its source, and a read sends there.
      const loaded = await call(client, "load_skill", { path: "skills/write/SKILL.md" });
      expect(loaded.text).toContain(
        `Files over this server's size limit, not readable here; fetch them from the source:\n- skills/write/data/fonts.json (${big.length} bytes): ${sourceUrl}`,
      );
      expect(loaded.text).toContain("is over the read limit");
      const refused = await call(client, "read_repo_file", {
        path: "skills/write/data/fonts.json",
      });
      expect(refused.isError).toBe(true);
      expect(refused.text).toContain(sourceUrl);
    } finally {
      await client.close();
    }
  });

  it("answers an empty, short-lived listing while the commit is being indexed", async () => {
    const host = createFixtureHost("ext-indexing");
    const release = host.holdTrees();
    const h = createHarness(database, { host, indexWaitMs: 50 });
    const client = await h.connect(`/gh/acme/multi-skill@${fixtureCommits("ext-indexing").main}`);
    try {
      const listed = await list(client);
      expect(listed.skills).toEqual([]);
      expect(listed.ttlMs).toBeLessThanOrEqual(5_000);
      await expect(
        client.readResource({ uri: "skill://gh/acme/multi-skill/skills/release-notes/SKILL.md" }),
      ).rejects.toMatchObject({ code: -32603 });
    } finally {
      release();
      await client.close();
      await h.snapshots.idle();
    }
  });

  it("lists a skill under a restrictive license only where the repository is verified", async () => {
    const h = createHarness(database, { indexWaitMs: 100 });
    const address = "/gh/acme/licensed";
    await indexed(h, address);
    const licensed = "skill://gh/acme/licensed/skills";
    const client = await h.connect(address);
    try {
      const listed = await list(client);
      // A described skill is not a skill a host can hold, so its URI names nothing (ADR-0026).
      expect(listed.skills.map((item) => item.uri)).toEqual([`${licensed}/open/SKILL.md`]);
      for (const uri of [
        `${licensed}/reserved/SKILL.md`,
        `${licensed}/reserved/references/secret.md`,
        `${licensed}/declared/SKILL.md`,
      ]) {
        await expect(get(client, uri), uri).rejects.toMatchObject(NOTHING);
        await expect(client.readResource({ uri })).rejects.toMatchObject(NOTHING);
      }
      await expect(readDirectory(client, `${licensed}/reserved`)).rejects.toMatchObject(NOTHING);
    } finally {
      await client.close();
    }

    await h.lists.add("verified", address);
    const vouched = await createHarness(database, { indexWaitMs: 100 }).connect(address);
    try {
      const listed = await list(vouched);
      expect(listed.skills.map((item) => item.uri)).toEqual([
        `${licensed}/declared/SKILL.md`,
        `${licensed}/open/SKILL.md`,
        `${licensed}/reserved/SKILL.md`,
      ]);
      expect(listed.cacheScope).toBe("public");
      const secret = await vouched.readResource({
        uri: `${licensed}/reserved/references/secret.md`,
      });
      expect((secret.contents[0] as { text?: string }).text).toContain("three taps");
    } finally {
      await vouched.close();
      await h.lists.remove("verified", address);
    }
  });
});
