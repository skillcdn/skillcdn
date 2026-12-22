import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import {
  fitSkillListing,
  parseAddress,
  type ReadableIndex,
  restListedSchema,
  restListingSchema,
  SKILL_LISTING_MAX_LENGTH,
} from "@skillcdn/core";
import { INDEX_LIMIT_DEFAULTS, readDirectory } from "@skillcdn/indexer";
import { createMemoryIndex, Reader } from "@skillcdn/reader";
import { Hono } from "hono";
import { beforeAll, describe, expect, it } from "vitest";
import * as z from "zod";
import { localMountBody } from "./local.js";
import type { ServedMount } from "./mount.js";
import { registerAddressRoutes } from "./rest.js";
import { createMountServer } from "./tools.js";

// Which skills `skills/list` names (docs/specs/tools.md, ADR-0196): every skill the extension
// serves inside the mount while their names and descriptions fit the bound, and none over it,
// with every one of them answered by its URI either way. Over a pack that is over the bound as
// a whole, with one folder that is over it by itself and one that fits.

const NOW = Date.parse("2026-12-22T00:00:00Z");
const REF_LEFT_MS = 40_000;
const COMMIT = "a".repeat(40);

interface TestMount extends ServedMount {
  readonly index: ReadableIndex;
}

/** A description of `length` characters that says what and when in its first sentence. */
const described = (what: string, length: number): string =>
  `${`${what} ${"Use when the work is due and the brief is in hand. ".repeat(20)}`
    .slice(0, length - 1)
    .trimEnd()}.`;

/** The skills by their directories: more in `design/` than a page of the listing holds. */
const SKILLS: Record<string, string> = {
  ...Object.fromEntries(
    Array.from({ length: 22 }, (_, index) => {
      const number = String(index + 1).padStart(2, "0");
      return [`design/look-${number}`, described(`Draws look ${number} of a page.`, 200)];
    }),
  ),
  "marketing/ads": described("Writes ad copy for a product page.", 900),
  "marketing/launch": described("Plans a launch week by week.", 900),
};
const nameOf = (directory: string): string => directory.slice(directory.lastIndexOf("/") + 1);
const uriOf = (directory: string): string => `skill://gh/acme/pack/${directory}/SKILL.md`;
/** What the names and descriptions of the skills under a folder come to, by the rule. */
const fitOf = (folder: string) =>
  fitSkillListing(
    Object.entries(SKILLS)
      .filter(([directory]) => directory.startsWith(folder))
      .map(([directory, description]) => ({ name: nameOf(directory), description })),
  );

let index: ReadableIndex;
beforeAll(async () => {
  const root = join(await mkdtemp(join(tmpdir(), "skillcdn-serve-")), "pack");
  const files: Record<string, string> = {
    "SKILLCDN.md": "---\nname: Acme skills\ndescription: The skills of Acme.\n---\nBe brief.\n",
    // The folders say what their skills are for: the kinds of work the instructions name.
    "design/SKILLCDN.md":
      "---\nname: Design\ndescription: The looks of a page. Use when a page is drawn.\n---\n",
    "marketing/SKILLCDN.md":
      "---\nname: Marketing\ndescription: Ad copy and launch plans. Use when a campaign starts.\n---\n",
    ...Object.fromEntries(
      Object.entries(SKILLS).map(([directory, description]) => [
        `${directory}/SKILL.md`,
        `---\nname: ${nameOf(directory)}\ndescription: ${description}\n---\n# ${nameOf(directory)}\n\nDo the work.\n`,
      ]),
    ),
  };
  for (const [file, contents] of Object.entries(files)) {
    const parts = file.split("/");
    await mkdir(join(root, ...parts.slice(0, -1)), { recursive: true });
    await writeFile(join(root, ...parts), contents);
  }
  const read = await readDirectory({
    directory: root,
    limits: INDEX_LIMIT_DEFAULTS,
    repository: { owner: "acme", name: "pack" },
  });
  index = createMemoryIndex({ index: read.index, blobs: read.blobs });
});

/** The pack mounted at its root, or at one of its folders. */
function mountOf(folder = ""): TestMount {
  const address = parseAddress(`/gh/acme/pack${folder === "" ? "" : `/${folder}`}`);
  if (!address.ok) throw new Error("invalid test address");
  const url = (path: string): string => `https://git.example/acme/pack/${path}`;
  return {
    address: address.value,
    commit: COMMIT,
    verified: true,
    limits: {},
    repository: "acme/pack",
    description: undefined,
    sourceUrl: url,
    rawUrl: url,
    trustedUntil: new Date(NOW + REF_LEFT_MS),
    visibility: "public",
    index,
  };
}

const readerOf = () =>
  new Reader<TestMount>({
    limits: INDEX_LIMIT_DEFAULTS,
    index: async (served) => ({ status: "ready", index: served.index }),
  });

async function clientOf(mount: TestMount): Promise<Client> {
  const reader = readerOf();
  const handler = createMcpHandler(async () =>
    createMountServer(mount, {
      reader,
      clock: { now: () => new Date(NOW) },
      logger: { warn: () => {}, error: () => {} },
      indexWaitMs: 0,
      server: { name: "skillcdn", version: "0.0.0-test" },
    }),
  );
  const client = new Client(
    { name: "skillcdn-test", version: "0.0.0" },
    // The current revision, whose answers carry the cache fields.
    { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://deployment.test/gh/acme/pack"), {
      fetch: async (input, init) => handler.fetch(new Request(input, init)),
    }),
  );
  return client;
}

function restOf(mount: TestMount): Hono {
  const app = new Hono();
  registerAddressRoutes(app, {
    reader: readerOf(),
    logger: { warn: () => {}, error: () => {} },
    mountAt: async () => mount,
    mountBody: localMountBody,
  });
  return app;
}

const skillsPage = z.looseObject({
  skills: z.array(
    z.looseObject({ uri: z.string(), frontmatter: z.record(z.string(), z.unknown()) }),
  ),
  nextCursor: z.string().optional(),
  ttlMs: z.number(),
  cacheScope: z.string(),
});
const resourcesPage = z.looseObject({
  resources: z.array(z.looseObject({ uri: z.string(), name: z.string() })),
  nextCursor: z.string().optional(),
  ttlMs: z.number(),
  cacheScope: z.string(),
});
const listSkills = (client: Client, cursor?: string) =>
  client.request(
    { method: "skills/list", params: cursor === undefined ? {} : { cursor } },
    skillsPage,
  );
const listResources = (client: Client, cursor?: string) =>
  client.request(
    { method: "resources/list", params: cursor === undefined ? {} : { cursor } },
    resourcesPage,
  );

describe("what skills/list names of a mount (ADR-0196)", () => {
  it("has a pack over the bound, a folder over it by itself and a folder that fits", () => {
    expect(fitOf("").length).toBeGreaterThan(SKILL_LISTING_MAX_LENGTH);
    expect(fitOf("design/")).toMatchObject({ skills: 22, listed: false });
    expect(fitOf("marketing/")).toMatchObject({ skills: 2, listed: true });
  });

  it("names no skill of a mount over the bound, with the cache fields of a list", async () => {
    for (const folder of ["", "design"]) {
      const client = await clientOf(mountOf(folder));
      const skills = await listSkills(client);
      expect(skills.skills, folder).toEqual([]);
      expect(skills).not.toHaveProperty("nextCursor");
      expect(skills).toMatchObject({ ttlMs: REF_LEFT_MS, cacheScope: "public" });
      const resources = await listResources(client);
      expect(resources.resources, folder).toEqual([]);
      expect(resources).not.toHaveProperty("nextCursor");
      expect(resources).toMatchObject({ ttlMs: REF_LEFT_MS, cacheScope: "public" });
      await client.close();
    }
  });

  it("answers every skill it serves by its URI, named by skills/list or not", async () => {
    const client = await clientOf(mountOf());
    for (const directory of ["design/look-01", "design/look-22", "marketing/ads"]) {
      const got = await client.request(
        { method: "skills/get", params: { uri: uriOf(directory) } },
        z.looseObject({
          skill: z.looseObject({
            uri: z.string(),
            frontmatter: z.record(z.string(), z.unknown()),
            resources: z.array(z.looseObject({ uri: z.string(), digest: z.string() })),
          }),
          ttlMs: z.number(),
          cacheScope: z.string(),
        }),
      );
      expect(got.skill.uri).toBe(uriOf(directory));
      expect(got.skill.frontmatter).toMatchObject({
        name: nameOf(directory),
        description: SKILLS[directory],
      });
      expect(got.skill.resources.map((resource) => resource.uri)).toEqual([uriOf(directory)]);
      expect(got).toMatchObject({ ttlMs: REF_LEFT_MS, cacheScope: "public" });
    }
    const read = await client.readResource({ uri: uriOf("design/look-07") });
    const [document] = read.contents;
    expect(document !== undefined && "text" in document ? document.text : "").toContain(
      "--- applicable rules: SKILLCDN.md ---\nBe brief.",
    );
    const directory = await client.request(
      { method: "resources/directory/read", params: { uri: "skill://gh/acme/pack/marketing" } },
      z.looseObject({ resources: z.array(z.looseObject({ name: z.string() })) }),
    );
    expect(directory.resources.map((resource) => resource.name)).toEqual([
      "ads",
      "launch",
      "SKILLCDN.md",
    ]);
    // A URI that names no skill the extension serves is nothing, as it was.
    await expect(
      client.request(
        { method: "skills/get", params: { uri: uriOf("design/look-99") } },
        z.looseObject({}),
      ),
    ).rejects.toThrow("design/look-99");
    await client.close();
  });

  it("tells a model the kinds of work and the way to a skill, where skills/list names none", async () => {
    const client = await clientOf(mountOf());
    const instructions = client.getInstructions() ?? "";
    expect(instructions).toMatch(
      /^Acme skills: The skills of Acme\. Skills and documents from acme\/pack \(commit aaaaaaa\)\. 24 skills, 0 documents\.\n/,
    );
    expect(instructions).toContain(
      "\nIt has skills for these kinds of work:\ndesign/: The looks of a page\nmarketing/: Ad copy and launch plans\nA job of one of these kinds begins with its skill: search_repo finds it by two or three nouns of the job, kept to the kind's folder, and load_skill loads it by the path of its SKILL.md. A job of none of them needs no search.\n",
    );
    // No model can use an address of the extension, and a host that implements it has them from it.
    expect(instructions).not.toContain("skill://");
    await client.close();
  });

  it("names every skill of a folder that fits, mounted by its own address", async () => {
    const client = await clientOf(mountOf("marketing"));
    const skills = await listSkills(client);
    expect(skills.skills.map((skill) => skill.uri)).toEqual([
      uriOf("marketing/ads"),
      uriOf("marketing/launch"),
    ]);
    expect(skills.skills[0]?.frontmatter).toMatchObject({
      name: "ads",
      description: SKILLS["marketing/ads"],
    });
    expect(skills).not.toHaveProperty("nextCursor");
    expect(skills).toMatchObject({ ttlMs: REF_LEFT_MS, cacheScope: "public" });
    const resources = await listResources(client);
    expect(resources.resources.map((resource) => resource.name)).toEqual(["ads", "launch"]);
    await client.close();
  });

  it("keeps naming every served skill over REST, and answers a page of that listing with no entry", async () => {
    const app = restOf(mountOf());
    const base = "http://deployment.test/api/v1/listing/gh/acme/pack";
    const first = restListingSchema.parse(await (await app.request(base)).json());
    if (first.status !== "ready") throw new Error("expected a ready index");
    expect(first.total).toBe(24);
    expect(first.skills.map((skill) => skill.uri)).toEqual(
      Object.keys(SKILLS).slice(0, 20).map(uriOf),
    );
    expect(first.skills[0]?.frontmatter).toMatchObject({ description: SKILLS["design/look-01"] });
    const cursor = first.nextCursor;
    if (cursor === null) throw new Error("expected a second page");
    const second = restListingSchema.parse(
      await (await app.request(`${base}?cursor=${encodeURIComponent(cursor)}`)).json(),
    );
    expect(second.status === "ready" ? second.skills.map((skill) => skill.uri) : []).toEqual(
      Object.keys(SKILLS).slice(20).map(uriOf),
    );
    const one = restListedSchema.parse(
      await (
        await app.request(`${base}?uri=${encodeURIComponent(uriOf("design/look-03"))}`)
      ).json(),
    );
    expect(one.status === "ready" && one.item.kind === "skill" ? one.item.skill.uri : "").toBe(
      uriOf("design/look-03"),
    );
    // The cursor is the listing's own, so the extension takes it, and names nothing on that page either.
    const client = await clientOf(mountOf());
    expect((await listSkills(client, cursor)).skills).toEqual([]);
    expect((await listResources(client, cursor)).resources).toEqual([]);
    await expect(listSkills(client, "not-a-cursor")).rejects.toThrow();
    await client.close();
  });
});
