import type { IndexLimits } from "@skillcdn/core";
import { createBlobStore } from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { gitBlobHash } from "@skillcdn/indexer";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixtureCommits } from "./testing/fixture-host.js";
import type { Harness } from "./testing/harness.js";
import type { Files } from "./testing/local-packs.js";
import {
  addressOf,
  browseIn,
  findIn,
  indexed,
  mountService,
  readerOf,
  repositoryWith,
  skillIn,
} from "./testing/mounts.js";
import { codeOf } from "./testing/requests.js";
import { call, listedPaths, skillSectionsOf } from "./testing/tool-text.js";

let database: TestDatabase;
beforeAll(async () => {
  database = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});
afterAll(async () => {
  await database?.drop();
});

const manifest = (body: string, fields = ""): string =>
  `---\ndescription: Shared collection.\ndocuments: []\n${fields}---\n${body}`;
const skill = (body: string, name = "write", fields = ""): string =>
  `---\nname: ${name}\ndescription: Practical copper guidance.\n${fields}---\n${body}`;

/** A deployment that serves these files, and their address once it is indexed. */
async function repository(variant: string, files: Files, limits: Partial<IndexLimits> = {}) {
  const { h, address } = repositoryWith(database, variant, files, {
    entitlements: {
      check: async () => ({ allowed: true, limits: { maxIndexedFiles: 500, ...limits } }),
    },
  });
  await indexed(h, address);
  return { h, address };
}

/** The status of a file of an address over REST. */
const fileStatus = async (h: Harness, address: string, path: string): Promise<number> =>
  (await h.request(`/api/v1/files${address}?${new URLSearchParams({ path })}`)).status;

/** Every page of an answer, from the first to the one that names no other. */
async function pagesOf<T extends { readonly nextCursor?: string | null | undefined }>(
  read: (cursor: string | undefined) => Promise<T>,
  most: number,
): Promise<T[]> {
  const pages: T[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await read(cursor);
    pages.push(page);
    cursor = page.nextCursor ?? undefined;
    if (cursor !== undefined) {
      expect(seen, "a cursor given before").not.toContain(cursor);
      seen.add(cursor);
    }
    expect(pages.length).toBeLessThanOrEqual(most);
  } while (cursor !== undefined);
  return pages;
}

/** What the pages of a skill add up to: each rule and each included file by its path, and the body. */
async function contextOf(h: Harness, address: string, path: string) {
  const rules: Record<string, string> = {};
  const included: Record<string, string> = {};
  let body = "";
  const pages = await pagesOf((cursor) => skillIn(h, address, path, cursor), 20);
  for (const page of pages) {
    expect(page.complete).toBe(page.nextCursor === null);
    for (const rule of page.ruleChain ?? []) {
      rules[rule.path] = (rules[rule.path] ?? "") + rule.body;
    }
    for (const file of page.includedContents ?? []) {
      expect(file.content, file.path).not.toBeNull();
      included[file.path] = (included[file.path] ?? "") + (file.content ?? "");
    }
    body += page.body;
  }
  return { pages, rules, body, included };
}

describe("repository-root publication and progressive loading", () => {
  it("searches canonical metadata and bodies, and a skill's translation for a query in its language alone", async () => {
    const translated = String.fromCodePoint(0xd64d, 0xbcf4, 0x20, 0xc601, 0xc0c1);
    const original = String.fromCodePoint(0xd68c, 0xc758);
    const path = "media/compose/SKILL.md";
    const { h, address } = await repository("canonical-search-language", {
      [path]: skill(
        `Plan a storyboard. ${original}`,
        "compose",
        `skillcdn:\n  translations:\n    ko:\n      title: ${translated}\n      description: Presentationonlyquartz\n`,
      ),
      "media/compose/reference.md":
        "---\ntitle: Canonical guidance\ntranslations:\n  ko:\n    title: Presentationonlyquartz\n---\nReference details.",
    });
    const client = await h.connect(address);
    const search = async (query: string) => {
      const found = await call(client, "search_repo", { query, path: "media" });
      expect(found.isError).toBe(false);
      return listedPaths(found.text);
    };
    for (const query of ["compose", "copper", "storyboard", original]) {
      expect(await search(query), query).toEqual([path]);
    }
    // A query in Korean, of a pack read as English, finds the skill by its Korean title
    // (ADR-0146). A word in Latin letters that only a translation holds finds nothing, in a
    // skill's translation and in a document's front-matter alike: the words of the index are
    // the original's, and such a query is theirs.
    for (const [query, paths] of [
      [translated, [path]],
      ["presentationonlyquartz", []],
    ] as const) {
      expect(await search(query), query).toEqual(paths);
      const human = await findIn(h, address, { query, path: "media" });
      expect(human.items.map((item) => (item.kind === "skill" ? item.path : undefined))).toEqual(
        paths,
      );
    }
    const none = await call(client, "search_repo", { query: "presentationonlyquartz" });
    expect(none.text).toContain("No results for");
    expect((await skillIn(h, address, path)).translations.ko?.title).toBe(translated);
    await client.close();
  });

  it("applies the same ancestor rule chain through whole-repository and nested mounts", async () => {
    const { h, address } = await repository("nested-rules", {
      "SKILLCDN.md": manifest("Company rules.", "language: en\n"),
      "marketing/SKILLCDN.md": manifest("Marketing rules.", "name: Marketing\nlanguage: ko\n"),
      "marketing/skills/write/SKILL.md": skill("Write the result."),
    });
    const path = "marketing/skills/write/SKILL.md";
    const whole = await skillIn(h, address, path);
    const nested = await skillIn(h, `${address}/marketing/skills/write`, path);
    expect(whole.path).toBe(path);
    expect(whole.ruleChain).toEqual([
      { path: "SKILLCDN.md", body: "Company rules.", truncated: false },
      { path: "marketing/SKILLCDN.md", body: "Marketing rules.", truncated: false },
    ]);
    expect(nested.ruleChain).toEqual(whole.ruleChain);
    expect(nested.directory).toBe("marketing/skills/write");
    expect(nested.complete).toBe(true);
    expect(await fileStatus(h, `${address}/marketing/skills/write`, "SKILLCDN.md")).toBe(404);
    const root = await browseIn(h, address);
    expect(root.entries.find((entry) => entry.path === "marketing")).toMatchObject({
      name: "Marketing",
      manifestPath: "marketing/SKILLCDN.md",
      language: "ko",
      skillCount: 1,
    });
  });

  it("delivers a shared page with the skill on a mount that does not contain it", async () => {
    const page = "# Shared\n\nWhat every skill of the tool family knows.";
    const path = "marketing/skills/write/SKILL.md";
    const { h, address } = await repository("shared-include-mount", {
      "SKILLCDN.md": "---\ndescription: Shared collection.\ndocuments: [docs]\n---\nCompany rules.",
      "docs/shared.md": page,
      [path]: skill("Write the result.", "write", "skillcdn:\n  include: [/docs/shared.md]\n"),
    });
    const nested = `${address}/marketing/skills/write`;
    for (const at of [address, nested]) {
      const loaded = await skillIn(h, at, path);
      expect(loaded.complete).toBe(true);
      expect(loaded.included).toEqual(["docs/shared.md"]);
      expect(loaded.includedContents).toEqual([
        { path: "docs/shared.md", content: page, truncated: false },
      ]);
      expect(loaded.files).toEqual([]);
    }
    // The page arrives with the skill, as the ancestor rules do; its path still does not
    // become a file the mount reads.
    expect(await fileStatus(h, nested, "docs/shared.md")).toBe(404);
    const client = await h.connect(nested);
    const result = await call(client, "load_skill", { path });
    expect(result.isError).toBe(false);
    expect(skillSectionsOf(result.text).included).toEqual([
      { path: "docs/shared.md", content: page, continues: false },
    ]);
    await client.close();
  });

  it("continues long ancestor rules outside the mount without losing their content or provenance", async () => {
    const company = `Company begins. ${"a".repeat(55_000)} Company ends.`;
    const team = `Team begins. ${"b".repeat(31_000)} Team ends.`;
    const body = `Skill begins. ${"c".repeat(12_000)} Skill ends.`;
    const required = `Required file begins. ${"d".repeat(110_000)} Required file ends.`;
    const { h, address } = await repository("rule-continuation", {
      "SKILLCDN.md": manifest(company),
      "team/SKILLCDN.md": manifest(team),
      "team/skills/write/SKILL.md": skill(
        body,
        "write",
        "skillcdn:\n  include: [references/required.md]\n",
      ),
      "team/skills/write/references/required.md": required,
    });
    const mount = `${address}/team/skills/write`;
    const path = "team/skills/write/SKILL.md";
    const context = await contextOf(h, mount, path);
    expect(context.pages.length).toBeGreaterThan(2);
    expect(context.rules).toEqual({ "SKILLCDN.md": company, "team/SKILLCDN.md": team });
    expect(context.body).toBe(body);
    expect(context.included).toEqual({ "team/skills/write/references/required.md": required });
    expect(await fileStatus(h, mount, "SKILLCDN.md")).toBe(404);
  });

  it.each(["inside", "between"])(
    "keeps context pages bounded around surrogate pairs %s sections",
    async (boundary) => {
      const emoji = String.fromCodePoint(0x1f642);
      const company =
        boundary === "inside" ? `${"a".repeat(16_383)}${emoji} company tail` : "a".repeat(16_383);
      const body =
        boundary === "inside"
          ? `${"b".repeat(16_366)}${emoji} skill tail`
          : `${emoji}${"b".repeat(45_000)}`;
      const required = `${emoji} Required text.`;
      const { h, address } = await repository(`unicode-context-${boundary}`, {
        "SKILLCDN.md": manifest(company),
        "team/write/SKILL.md": skill(body, "write", "skillcdn:\n  include: [required.md]\n"),
        "team/write/required.md": required,
      });
      const context = await contextOf(h, address, "team/write/SKILL.md");
      for (const page of context.pages) {
        const texts = [
          ...(page.ruleChain ?? []).map((rule) => rule.body),
          page.body,
          ...(page.includedContents ?? []).map((file) => file.content),
        ];
        expect(Buffer.byteLength(texts.join(""), "utf8")).toBeLessThanOrEqual(16_384);
      }
      expect(context.rules).toEqual({ "SKILLCDN.md": company });
      expect(context.body).toBe(body);
      expect(context.included).toEqual({ "team/write/required.md": required });
    },
  );

  it("keeps an unindexed required file unavailable after a raw read warms its blob", async () => {
    const required = `Not indexed: ${"r".repeat(270_000)}`;
    const path = "team/write/SKILL.md";
    const includePath = "team/write/required.md";
    const { h, address } = await repository(
      "unindexed-include-cache",
      {
        [path]: skill("b".repeat(45_000), "write", "skillcdn:\n  include: [required.md]\n"),
        [includePath]: required,
      },
      { maxReadableFileBytes: 400_000 },
    );
    const first = await skillIn(h, address, path);
    expect(first.complete).toBe(false);
    expect(first.nextCursor).toBeNull();
    expect(first.includedContents).toEqual([
      { path: includePath, content: null, truncated: false },
    ]);
    expect(await fileStatus(h, address, includePath)).toBe(200);
    const warmed = await skillIn(h, address, path);
    expect(warmed.complete).toBe(false);
    expect(warmed.nextCursor).toBeNull();
    expect(warmed.includedContents).toEqual(first.includedContents);
    expect(warmed.warnings.join("\n")).toContain(includePath);
  });

  it("withholds continuation while an indexed required blob is unavailable", async () => {
    const path = "team/write/SKILL.md";
    const required = "Required blob temporarily unavailable.";
    const { h, address } = await repository("missing-required-blob", {
      [path]: skill("b".repeat(45_000), "write", "skillcdn:\n  include: [required.md]\n"),
      "team/write/required.md": required,
    });
    const mount = await mountService(database.database, h.host).resolve(addressOf(address));
    const stored = createBlobStore(database.database);
    const missingHash = gitBlobHash(new TextEncoder().encode(required));
    let unavailable = true;
    const reader = readerOf(database.database, h, {
      blobStore: {
        ...stored,
        read: async (hash) => (unavailable && hash === missingHash ? undefined : stored.read(hash)),
      },
    });
    const read = async () => {
      const answer = await reader.skill(mount, path, 0, undefined, true);
      if (answer.status !== "ready" || answer.lookup.kind !== "found")
        throw new Error("skill not ready");
      return answer.lookup.skill;
    };
    const missing = await read();
    expect(missing.complete).toBe(false);
    expect(missing.nextCursor).toBeUndefined();
    expect(missing.warnings.join("\n")).toContain("team/write/required.md");
    unavailable = false;
    const restored = await read();
    expect(restored.complete).toBe(false);
    expect(restored.nextCursor).toBeDefined();
  });

  it("pages folder contents and folded search results completely without duplicate skills", async () => {
    const files: Record<string, string> = { "SKILLCDN.md": manifest("Shared policy.") };
    for (let i = 0; i < 37; i += 1) {
      const name = `write-${String(i).padStart(2, "0")}`;
      files[`department/${name}/SKILL.md`] = skill("Apply copper guidance.", name);
      files[`department/${name}/references/one.md`] = "# Copper guide\nA copper support document.";
      files[`department/${name}/references/two.md`] = "# Copper examples\nMore copper support.";
    }
    for (let i = 0; i < 215; i += 1)
      files[`department/write-00/references/appendix-${String(i).padStart(3, "0")}.md`] =
        `# Appendix ${i}\nAdditional reference.`;
    const { h, address } = await repository("complete-pagination", files);
    const paged = (query: Record<string, string>) => (cursor: string | undefined) => ({
      ...query,
      ...(cursor === undefined ? {} : { cursor }),
    });

    const folder = paged({ path: "department", limit: "7" });
    const folders = await pagesOf((cursor) => browseIn(h, address, folder(cursor)), 6);
    for (const page of folders) expect(page.entries.length).toBeLessThanOrEqual(7);
    const browsed = folders.flatMap((page) => page.entries.map((entry) => entry.path));
    expect(browsed).toHaveLength(37);
    expect(new Set(browsed).size).toBe(37);

    const query = paged({ query: "copper", path: "department", limit: "5" });
    const results = await pagesOf((cursor) => findIn(h, address, query(cursor)), 8);
    for (const page of results) expect(page.items.length).toBeLessThanOrEqual(5);
    const found = results.flatMap((page) =>
      page.items.map((item) => {
        // Both of its files matched, and stand under the skill they belong to.
        if (item.kind !== "skill") throw new Error(`a file by itself: ${item.path}`);
        expect(item.files, item.directory).toHaveLength(2);
        return item.directory;
      }),
    );
    expect(found).toHaveLength(37);
    expect(new Set(found).size).toBe(37);

    const loaded = await skillIn(h, address, "department/write-00/SKILL.md");
    expect(loaded.filesTruncated).toBe(true);
    const references = paged({ path: "department/write-00/references" });
    const support = (
      await pagesOf((cursor) => browseIn(h, address, references(cursor)), 217)
    ).flatMap((page) => page.entries.map((entry) => entry.path));
    expect(support).toHaveLength(217);
    expect(new Set(support).size).toBe(217);
  });

  it("resolves shared and hidden references while keeping link-only files outside discovery", async () => {
    const { h, address } = await repository("shared-reference-graph", {
      "SKILLCDN.md": manifest("[Policy](/shared/policy.md)"),
      ".agents/.curated/write/SKILL.md": skill(
        "[Shared](/shared/guide.md) [Hidden](/.context/guide.md) [Missing](/missing.md)",
      ),
      ".agents/.curated/write/references/style.md": "# Style\nNormal support.",
      "shared/guide.md": "# Copper reference\n[Policy](policy.md)",
      "shared/policy.md": "# Copper policy\n[Guide](guide.md)",
      ".context/guide.md": "# Copper hidden reference\n",
      ".context/unpublished.md": "# Copper unpublished\n",
    });
    const loaded = await skillIn(h, address, ".agents/.curated/write/SKILL.md");
    expect(loaded.references).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          href: "/shared/guide.md",
          path: "shared/guide.md",
          status: "available",
        }),
        expect.objectContaining({
          href: "/.context/guide.md",
          path: ".context/guide.md",
          status: "available",
        }),
        expect.objectContaining({ href: "/missing.md", path: "missing.md", status: "missing" }),
      ]),
    );
    const nested = await skillIn(
      h,
      `${address}/.agents/.curated/write`,
      ".agents/.curated/write/SKILL.md",
    );
    expect(
      nested.references?.find((reference) => reference.path === "shared/guide.md")?.status,
    ).toBe("outside_mount");
    for (const path of ["shared/guide.md", "shared/policy.md", ".context/guide.md"]) {
      expect(await fileStatus(h, address, path), path).toBe(200);
    }
    expect(await fileStatus(h, address, ".context/unpublished.md")).toBe(404);
    const root = (await browseIn(h, address)).entries.map((entry) => entry.path);
    expect(root).toContain(".agents");
    expect(root).not.toContain("shared");
    const found = await findIn(h, address, { query: "copper" });
    expect(found.items.every((item) => item.kind === "skill")).toBe(true);
  });

  it("binds cursors to commit, scope, operation and query and rejects path escapes", async () => {
    const { h, address } = await repository("cursor-validation", {
      "team/one/SKILL.md": skill("First."),
      "team/two/SKILL.md": skill("Second.", "second"),
    });
    const first = await browseIn(h, address, { path: "team", limit: "1" });
    const searched = await findIn(h, address, { path: "team", query: "copper", limit: "1" });
    const [cursor, searchCursor] = [first.nextCursor, searched.nextCursor].map((next) => {
      if (!next) throw new Error("expected another page");
      return encodeURIComponent(next);
    });
    for (const endpoint of [
      `/api/v1/browse${address}?path=skills&cursor=${cursor}`,
      `/api/v1/find${address}?query=copper&path=team&cursor=${cursor}`,
      `/api/v1/browse${address}?cursor=not-a-cursor`,
      `/api/v1/browse${address}/team?path=skills`,
      `/api/v1/browse${address}?path=../outside`,
      `/api/v1/find${address}/team?query=copper&path=skills`,
      `/api/v1/find${address}?path=team&query=changed&cursor=${searchCursor}`,
    ]) {
      const response = await h.request(endpoint);
      expect(response.status, endpoint).toBe(400);
      expect(await codeOf(response), endpoint).toBe("request.invalid");
    }
    const client = await h.connect(`${address}/team`);
    for (const [name, path] of [
      ["browse_repo", "skills"],
      ["load_skill", "skills/release-notes/SKILL.md"],
      ["read_repo_file", "team/../skills/release-notes/SKILL.md"],
    ] as const) {
      expect((await call(client, name, { path })).isError, name).toBe(true);
    }
    await client.close();
    const changed = await h.connect(
      `/gh/acme/multi-skill@${fixtureCommits("cursor-validation").release}`,
    );
    expect(
      (await call(changed, "browse_repo", { path: "team", cursor: first.nextCursor })).isError,
    ).toBe(true);
    await changed.close();
  });

  it("withholds skills and linked documents behind a failed policy manifest", async () => {
    const { h, address } = await repository("failed-boundary", {
      "SKILLCDN.md": manifest("[Restricted](/restricted/docs/guide.md)"),
      "restricted/SKILLCDN.md": "---\nname: Broken\n---\nNo description.",
      "restricted/docs/guide.md": "# Not published\n",
      "restricted/skills/write/SKILL.md": skill("Perform the task."),
      "restricted/reopened/SKILLCDN.md": manifest(
        "A nearer policy cannot reopen a failed boundary.",
      ),
      "restricted/reopened/SKILL.md": skill("Still not published.", "reopened"),
    });
    for (const path of ["restricted/skills/write/SKILL.md", "restricted/reopened/SKILL.md"]) {
      expect((await h.request(`/api/v1/skills${address}?path=${path}`)).status, path).toBe(404);
      expect(await fileStatus(h, address, path), path).toBe(404);
    }
    expect(await fileStatus(h, address, "restricted/docs/guide.md")).toBe(404);
    expect(await fileStatus(h, address, "restricted/SKILLCDN.md")).toBe(200);
    expect(await fileStatus(h, address, "restricted/reopened/SKILLCDN.md")).toBe(404);
    for (const mount of [address, `${address}/restricted`]) {
      expect((await browseIn(h, mount, { path: "restricted" })).entries, mount).toEqual([]);
    }
  });
});
