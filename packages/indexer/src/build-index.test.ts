import { createHash } from "node:crypto";
import {
  assembleSkillDocument,
  MAX_LICENSE_TEXT_LENGTH,
  MAX_LINK_MARKDOWN_LENGTH,
  MAX_MARKDOWN_LINKS,
  MAX_MARKDOWN_REFERENCES,
  skillDocumentInput,
} from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { TEXT_PER_TURN } from "./build-index.js";
import { gitBlobHash } from "./git-hash.js";
import { type IndexOptions, index, path } from "./testing/pack.js";

const skill = (body = "", extra = ""): string =>
  `---\nname: example\ndescription: An example skill.\n${extra}---\n${body}`;
const manifest = (body = "", extra = "documents: []\n"): string =>
  `---\ndescription: Example collection.\n${extra}---\n${body}`;

describe("repository publication and link indexing", () => {
  it("keeps translated front-matter out of skill and Markdown search bodies", async () => {
    const result = await index({
      "skills/example/SKILL.md": skill(
        "Plan a storyboard.",
        "skillcdn:\n  translations:\n    ko:\n      title: Presentationonlyquartz\n",
      ),
      "skills/example/reference.md":
        "---\ntitle: Canonical reference\ntranslations:\n  ko:\n    title: Presentationonlyquartz\n---\nReference instructions.",
      "skills/example/broken/SKILL.md":
        "---\nname: broken\nskillcdn:\n  translations:\n    ko:\n      title: Presentationonlyquartz\n---\nRepair these instructions.",
      "skills/example/unterminated.md": "---\ntranslations: Presentationonlyquartz",
      "skills/example/values.json": '{"value":"Searchable JSON"}',
    });
    // The vector is built here, from the parsed body: the translation enters no search.
    const skillVector = result.byPath.get("skills/example/SKILL.md")?.search ?? "";
    expect(skillVector).toContain("'storyboard'");
    expect(skillVector).not.toContain("presentationonlyquartz");
    expect(result.byPath.get("skills/example/SKILL.md")).toMatchObject({
      frontMatter: { translations: { ko: { title: "Presentationonlyquartz" } } },
    });
    const reference = result.byPath.get("skills/example/reference.md");
    expect(reference?.title).toBe("Canonical reference");
    expect(reference?.search).toContain("'instruct'");
    expect(reference?.search).not.toContain("presentationonlyquartz");
    const broken = result.byPath.get("skills/example/broken/SKILL.md");
    expect(broken?.kind).toBe("markdown");
    expect(broken?.search).toContain("'repair'");
    expect(broken?.search).not.toContain("presentationonlyquartz");
    expect(result.byPath.get("skills/example/unterminated.md")?.search).not.toContain(
      "presentationonlyquartz",
    );
    // A JSON file is searched as its text.
    expect(result.byPath.get("skills/example/values.json")?.search).toContain("'searchabl'");
  });

  it("reads the vector of an entry with the word rules of the language its manifest declares", async () => {
    const particle = String.fromCodePoint(0xb97c);
    const result = await index({
      "SKILLCDN.md": manifest("", "documents: [docs]\nlanguage: ko\n"),
      "docs/guide.md": `# Guide\n\nMCP${particle} campaigns\n`,
    });
    const vector = result.byPath.get("docs/guide.md")?.search ?? "";
    // The particle is cut off the Latin word, and the English word is stemmed.
    expect(vector).toContain("'mcp'");
    expect(vector).toContain(`'${particle}'`);
    expect(vector).toContain("'campaign'");
    expect(result.byPath.get("SKILLCDN.md")?.search).toBeUndefined();
  });

  it("stores that a manifest turns the search by meaning off, and nothing when it does not", async () => {
    const result = await index({
      "SKILLCDN.md": manifest("", "documents: [docs]\n"),
      "docs/guide.md": "# Guide\n\nPublic.\n",
      "docs/private/SKILLCDN.md": manifest("", "documents: [.]\nsearch:\n  meaning: false\n"),
      "docs/private/notes.md": "# Notes\n\nKept to the words.\n",
    });
    expect(result.byPath.get("SKILLCDN.md")?.frontMatter?.search).toBeUndefined();
    expect(result.byPath.get("docs/private/SKILLCDN.md")?.frontMatter?.search).toEqual({
      meaning: false,
      hub: true,
    });
    // The documents themselves are indexed as before: what is embedded is decided later.
    expect(result.byPath.get("docs/private/notes.md")?.search).toContain("'word'");
  });

  it("keeps the picture a manifest declares as the page loads it, and reports one the tree lacks", async () => {
    const result = await index({
      "SKILLCDN.md": manifest("", "documents: []\nimage: ./assets/banner.svg\n"),
      "assets/banner.svg": "<svg xmlns='http://www.w3.org/2000/svg'/>",
      "team/SKILLCDN.md": manifest("", "documents: []\nimage: https://example.com/team.png\n"),
      "team/docs/SKILLCDN.md": manifest("", "documents: []\nimage: missing.png\n"),
      "team/docs/guide.md": "# Guide",
    });
    // A path is kept from the repository root, a URL as written.
    expect(result.byPath.get("SKILLCDN.md")?.frontMatter).toMatchObject({
      image: "assets/banner.svg",
      warnings: [],
    });
    expect(result.byPath.get("team/SKILLCDN.md")?.frontMatter).toMatchObject({
      image: "https://example.com/team.png",
    });
    const nested = result.byPath.get("team/docs/SKILLCDN.md")?.frontMatter;
    expect(nested?.image).toBeUndefined();
    expect(nested?.warnings).toEqual([
      '"image" is ignored: team/docs/missing.png is not a file of the repository',
    ]);
  });

  it("keeps where the root manifest says the pack is listed, and of no other manifest (ADR-0209)", async () => {
    const listed = "https://directory.example/connectors/acme";
    const result = await index({
      "SKILLCDN.md": manifest(
        "",
        `documents: []\nlistings:\n  - ${listed}\n  - http://directory.example/acme\n`,
      ),
      // A listing is of the repository's address, which one manifest speaks for.
      "team/SKILLCDN.md": manifest("", `documents: []\nlistings:\n  - ${listed}\n`),
      "plain/SKILLCDN.md": manifest(),
    });
    // As written, with what the parser said of the entry it dropped.
    const root = result.byPath.get("SKILLCDN.md")?.frontMatter;
    expect(root?.listings).toEqual([listed]);
    expect(root?.warnings).toEqual([expect.stringMatching(/^1 "listings" entries are ignored: /)]);
    const nested = result.byPath.get("team/SKILLCDN.md")?.frontMatter;
    expect(nested).not.toHaveProperty("listings");
    expect(nested?.warnings).toEqual([
      '"listings" is ignored: only the SKILLCDN.md at the root of the repository says where the pack is listed',
    ]);
    // A manifest that names none stores nothing, so that its index is what it was.
    expect(result.byPath.get("plain/SKILLCDN.md")?.frontMatter).not.toHaveProperty("listings");
    const without = await index({ "SKILLCDN.md": manifest() });
    expect(without.byPath.get("SKILLCDN.md")?.frontMatter).not.toHaveProperty("listings");
    expect(result.diagnostics).toEqual([]);
  });

  it("keeps the page a manifest starts an agent at, serves it wherever it stands, and reports one that is not a document (ADR-0119)", async () => {
    const result = await index({
      "SKILLCDN.md": manifest("", "documents: []\nstart: ./guide/finding-a-skill.md\n"),
      // Under no directory of documents, and linked from nowhere: served because it is named.
      "guide/finding-a-skill.md": "# Finding a skill\n\nSearch by the task.\n",
      "guide/other.md": "# Other\n",
      "team/SKILLCDN.md": manifest("", "documents: [docs]\nstart: docs/start.md\n"),
      "team/docs/start.md": "# Start\n",
      "missing/SKILLCDN.md": manifest("", "documents: []\nstart: nowhere.md\n"),
      "data/SKILLCDN.md": manifest("", "documents: []\nstart: table.json\n"),
      "data/table.json": "{}",
      "closed/SKILLCDN.md": manifest(
        "",
        "documents: []\nexclude: [notes]\nstart: notes/start.md\n",
      ),
      "closed/notes/start.md": "# Withheld\n",
    });
    // A path is kept from the repository root, as a picture's is.
    expect(result.byPath.get("SKILLCDN.md")?.frontMatter).toMatchObject({
      start: "guide/finding-a-skill.md",
      warnings: [],
    });
    expect(result.byPath.get("guide/finding-a-skill.md")).toMatchObject({
      kind: "markdown",
      visible: true,
      searchable: true,
      title: "Finding a skill",
    });
    // Naming one page serves that page and no other file of its folder.
    expect(result.byPath.get("guide/other.md")).toMatchObject({ visible: false });
    expect(result.byPath.get("team/SKILLCDN.md")?.frontMatter?.start).toBe("team/docs/start.md");
    // A page that is not there, is not Markdown, or is withheld is not told to a client, and
    // the author is: the manifest promised a page.
    for (const name of ["missing/SKILLCDN.md", "data/SKILLCDN.md", "closed/SKILLCDN.md"]) {
      expect(result.byPath.get(name)?.frontMatter?.start).toBeUndefined();
    }
    expect(result.byPath.get("closed/notes/start.md")).toMatchObject({ visible: false });
    expect(
      result.diagnostics
        .filter((diagnostic) => diagnostic.code === "start_missing")
        .map((diagnostic) => [diagnostic.path, diagnostic.message]),
    ).toEqual([
      [
        "data/SKILLCDN.md",
        '"start" names data/table.json, which is not a Markdown document of the repository',
      ],
      [
        "missing/SKILLCDN.md",
        '"start" names missing/nowhere.md, which is not a Markdown document of the repository',
      ],
      [
        "closed/SKILLCDN.md",
        '"start" names closed/notes/start.md, which is not served: it is excluded, or over the indexing limits',
      ],
    ]);
  });

  it("discovers flat, nested, root and hidden skill declarations through one rule", async () => {
    const result = await index({
      "SKILL.md": skill(),
      "team/skills/write/SKILL.md": skill(),
      ".agents/.curated/review/SKILL.md": skill(
        "[Explicit](.context/note.md)",
        "skillcdn:\n  include: [.data/template.json]\n",
      ),
      ".agents/.curated/review/references/style.md": "# Style\n",
      ".agents/.curated/review/.context/note.md": "# Explicit context\n",
      ".agents/.curated/review/.context/other.md": "# Unpublished\n",
      ".agents/.curated/review/.data/template.json": "{}",
      ".agents/config.json": "{}",
      "root.txt": "root support",
    });
    expect(
      result.entries.filter((entry) => entry.kind === "skill").map((entry) => entry.path),
    ).toEqual([".agents/.curated/review/SKILL.md", "SKILL.md", "team/skills/write/SKILL.md"]);
    expect(result.byPath.get(".agents/.curated/review/references/style.md")?.visible).toBe(true);
    expect(result.byPath.get(".agents/.curated/review/.context/note.md")?.visible).toBe(true);
    expect(result.byPath.get(".agents/.curated/review/.context/other.md")?.visible).toBe(false);
    expect(result.byPath.get(".agents/.curated/review/.data/template.json")?.visible).toBe(true);
    expect(result.byPath.get(".agents/config.json")?.visible).toBe(false);
    expect(result.byPath.get("root.txt")?.visible).toBe(true);
  });

  it("follows shared, recursive and cyclic links without adding catalog/search documents", async () => {
    const result = await index({
      "SKILLCDN.md": manifest("[Policy](/shared/policy.md)"),
      "team/skills/write/SKILL.md": skill(
        "[Shared](../../../shared/start.md) [Missing](/missing.md)",
      ),
      "shared/start.md": "# Shared\n[Next](next.md) [Policy](policy.md)",
      "shared/next.md": "# Next\n[Cycle](start.md) [Hidden](/.context/guide.md)",
      "shared/policy.md": "# Policy\n[Next](next.md)",
      ".context/guide.md": "# Hidden\n",
      ".context/unlinked.md": "# Private\n",
      "README.md": "# Repository overview\n",
    });
    // A link to nothing is the author's to hear of (ADR-0076); it changes nothing else.
    expect(result.diagnostics).toEqual([
      {
        path: "team/skills/write/SKILL.md",
        code: "link_missing",
        message: "a link names no file of the repository (/missing.md)",
      },
    ]);
    for (const name of [
      "shared/start.md",
      "shared/next.md",
      "shared/policy.md",
      ".context/guide.md",
    ]) {
      expect(result.byPath.get(name)).toMatchObject({
        visible: true,
        searchable: false,
        frontMatter: { linkedOnly: true },
      });
    }
    expect(result.byPath.get("team/skills/write/SKILL.md")?.frontMatter?.references).toEqual([
      { href: "../../../shared/start.md", path: "shared/start.md" },
      { href: "/missing.md", path: "missing.md" },
    ]);
    expect(result.byPath.get("shared/start.md")?.frontMatter?.references).toEqual([
      { href: "next.md", path: "shared/next.md" },
      { href: "policy.md", path: "shared/policy.md" },
    ]);
    expect(result.byPath.get(".context/unlinked.md")?.visible).toBe(false);
    expect(result.byPath.get("README.md")).toMatchObject({
      visible: true,
      searchable: false,
      frontMatter: { overviewOnly: true },
    });
    expect(result.fetched).toHaveLength(7);
  });

  it("starts expansion at served documents and preserves skill and manifest identities", async () => {
    const result = await index({
      "SKILLCDN.md": manifest("", "documents: [docs, .manual]\n"),
      "docs/guide.md": "# Guide\n[External reference](/shared/one.md) [Skill](/flat/SKILL.md)",
      ".manual/guide.md": "# Declared hidden document\n[Rules](/team/SKILLCDN.md)",
      "shared/one.md": "# One\n",
      "flat/SKILL.md": skill(),
      "team/SKILLCDN.md": manifest(),
      ".manual/.draft.md": "# Draft\n",
    });
    expect(result.byPath.get("docs/guide.md")?.searchable).toBe(true);
    expect(result.byPath.get(".manual/guide.md")?.searchable).toBe(true);
    expect(result.byPath.get(".manual/.draft.md")?.visible).toBe(false);
    expect(result.byPath.get("shared/one.md")?.searchable).toBe(false);
    expect(result.byPath.get("flat/SKILL.md")?.kind).toBe("skill");
    expect(result.byPath.get("team/SKILLCDN.md")?.kind).toBe("manifest");
  });

  it.each<[string, string, IndexOptions]>([
    ["malformed", "broken YAML", {}],
    ["unavailable", manifest(), { unreadable: ["private/SKILLCDN.md"] }],
    ["oversized", manifest("x".repeat(500)), { limits: { maxIndexedFileBytes: 200 } }],
    ["admission", manifest(), { limits: { maxIndexedFiles: 1 } }],
  ])(
    "retains %s manifest boundaries and blocks link expansion through them",
    async (_failure, policy, options) => {
      const result = await index(
        {
          "SKILLCDN.md": manifest("[Link](/private/docs/guide.md)", "documents: [.]\n"),
          "private/SKILLCDN.md": policy,
          "private/docs/guide.md": "# Must stay closed\n",
          "private/secret.md": "# Secret\n",
        },
        options,
      );
      expect(result.byPath.get("private/SKILLCDN.md")).toMatchObject({
        kind: "manifest",
        visible: true,
        frontMatter: { manifestError: expect.any(String) },
      });
      expect(result.byPath.get("private/docs/guide.md")?.visible).toBe(false);
      expect(result.byPath.get("private/secret.md")?.visible).toBe(false);
      expect(
        result.diagnostics.some((diagnostic) => diagnostic.path === "private/SKILLCDN.md"),
      ).toBe(true);
    },
  );

  it("blocks skills, nested policies and references under a broken hidden ancestor", async () => {
    const result = await index({
      ".agents/SKILLCDN.md": "invalid",
      ".agents/skills/read/SKILL.md": skill("[Private](/private.md)"),
      ".agents/skills/read/references/local.md": "# Local support\n",
      ".agents/skills/SKILLCDN.md": manifest("", "documents: [.]\n"),
      ".agents/skills/README.md": "# Must stay closed\n",
      ".agents/docs/guide.md": "# Closed\n",
      "private.md": "# Closed link\n",
    });
    expect(result.byPath.get(".agents/SKILLCDN.md")?.frontMatter?.manifestError).toBe(
      "missing_front_matter",
    );
    expect(result.byPath.get(".agents/skills/read/SKILL.md")?.visible).toBe(false);
    expect(result.byPath.get(".agents/skills/read/references/local.md")?.visible).toBe(false);
    expect(result.byPath.get(".agents/skills/SKILLCDN.md")?.visible).toBe(false);
    expect(result.byPath.get(".agents/skills/README.md")?.visible).toBe(false);
    expect(result.byPath.get(".agents/docs/guide.md")?.visible).toBe(false);
    expect(result.byPath.get("private.md")?.visible).toBe(false);
    expect(result.diagnostics).toHaveLength(1);
    expect(result.fetched).toHaveLength(1);
  });

  it("excludes exact files and subtrees before skills, documents, includes and links", async () => {
    const result = await index({
      "SKILLCDN.md": manifest(
        "[Hidden](/.private/README.md)",
        "documents: [.]\nexclude: [fixtures, skills/write/private.md, .private]\n",
      ),
      "fixtures/SKILLCDN.md": "invalid child policy",
      "fixtures/SKILL.md": "invalid child skill",
      "fixtures/README.md": "# Private fixtures\n",
      "fixtures/nested/SKILL.md": skill(),
      "fixtures-extra/SKILL.md": skill(),
      ".private/README.md": "# Private\n",
      "skills/write/SKILL.md": skill(
        "[Private](private.md)",
        "skillcdn:\n  include: [private.md]\n",
      ),
      "skills/write/private.md": "# Excluded support\n",
      "skills/write/public.md": "# Public support\n",
    });
    expect(result.diagnostics).toEqual([]);
    for (const name of [
      "fixtures/SKILLCDN.md",
      "fixtures/SKILL.md",
      "fixtures/README.md",
      "fixtures/nested/SKILL.md",
      ".private/README.md",
      "skills/write/private.md",
    ]) {
      expect(result.byPath.get(name)).toMatchObject({ visible: false, searchable: false });
    }
    expect(result.byPath.get("fixtures-extra/SKILL.md")?.visible).toBe(true);
    expect(result.byPath.get("skills/write/public.md")?.visible).toBe(true);
    expect(result.fetched).toHaveLength(4);
  });

  it.each([
    {
      by: "an ancestor, by name",
      root: manifest("", "documents: [team]\nexclude: [team/SKILLCDN.md]\n"),
      team: manifest("Team rules.", "documents: [.]\n"),
      reported: ["team/SKILLCDN.md excluded_policy"],
    },
    {
      by: "itself",
      root: manifest("", "documents: [team]\n"),
      team: manifest("Team rules.", "documents: [.]\nexclude: [SKILLCDN.md]\n"),
      reported: ["team/SKILLCDN.md excluded_policy"],
    },
    {
      // Excluding the directory says the same thing the intended way, without a diagnostic.
      by: "an ancestor, with its directory",
      root: manifest("", "documents: [team]\nexclude: [team]\n"),
      team: manifest("Team rules.", "documents: [.]\n"),
      reported: [],
    },
  ])("withholds the whole directory of a manifest excluded by $by", async (excluded) => {
    const result = await index({
      "SKILLCDN.md": excluded.root,
      "team/SKILLCDN.md": excluded.team,
      "team/skills/deploy/SKILL.md": skill(),
      "team/guide.md": "# Guide\n",
      "skills/other/SKILL.md": skill(),
    });
    for (const name of ["team/SKILLCDN.md", "team/skills/deploy/SKILL.md", "team/guide.md"]) {
      expect(result.byPath.get(name)?.visible).toBe(false);
    }
    expect(result.byPath.get("skills/other/SKILL.md")?.visible).toBe(true);
    expect(result.diagnostics.map(({ path, code }) => `${path} ${code}`)).toEqual(
      excluded.reported,
    );
  });

  it("excludes a hidden fixture container locally without changing independently mounted children", async () => {
    const fixture = { "SKILL.md": skill(), "references/guide.md": "# Fixture reference\n" };
    const prefix = "apps/server/fixtures/.repositories";
    const combined = await index({
      [`${prefix}/SKILLCDN.md`]: manifest("", "exclude: [.]\n"),
      [`${prefix}/broken/SKILL.md`]: "intentional failure",
      ...Object.fromEntries(
        Object.entries(fixture).map(([name, body]) => [`${prefix}/single/${name}`, body]),
      ),
      "real/SKILL.md": skill(),
    });
    expect(combined.diagnostics).toEqual([]);
    expect(combined.entries.filter((entry) => entry.visible).map((entry) => entry.path)).toEqual([
      "real/SKILL.md",
    ]);
    const independent = await index(fixture);
    expect(independent.entries.every((entry) => entry.visible)).toBe(true);
    expect(independent.entries.some((entry) => entry.kind === "skill")).toBe(true);
  });

  it("fails closed for invalid exclusions even beside a valid nested policy", async () => {
    const result = await index({
      "SKILLCDN.md": manifest("", "exclude: ['../private']\n"),
      "nested/SKILLCDN.md": manifest("", "documents: [.]\nexclude: []\n"),
      "nested/SKILL.md": skill(),
      "README.md": "# Closed\n",
    });
    expect(result.entries.filter((entry) => entry.visible).map((entry) => entry.path)).toEqual([
      "SKILLCDN.md",
    ]);
    expect(result.diagnostics).toEqual([
      { path: "SKILLCDN.md", code: "invalid_exclude", message: expect.any(String) },
    ]);
    expect(result.fetched).toHaveLength(1);
  });

  it("offers root and existing folder introductions without publishing unrelated folders or search aliases", async () => {
    const result = await index({
      "README.md": "# Repository title\n\nChoose a cloud skill.\n\n[Guide](shared/guide.md)",
      "readme.md": "# Alternate spelling\n",
      "README.ko.md": "# Translation\n",
      "skills/README.markdown": "# Available skills\n\nSelect a topic.",
      "skills/cloud/README.mdx": "# Cloud\n\nCloud task selection.",
      "skills/cloud/query/SKILL.md": skill(),
      "skills/cloud/query/README.md": "# Query reference\n",
      "unrelated/README.md": "# Unrelated introduction\n",
      ".hidden/README.md": "# Hidden introduction\n",
      "shared/guide.md": "# Explicit reference\n[More](more.md)",
      "shared/more.md": "# More\n",
      "shared/README.md": "# References do not create an overview scope\n",
    });
    for (const name of ["README.md", "skills/README.markdown", "skills/cloud/README.mdx"]) {
      expect(result.byPath.get(name)).toMatchObject({
        visible: true,
        searchable: false,
        frontMatter: { overviewOnly: true },
      });
    }
    expect(result.byPath.get("README.md")).toMatchObject({
      title: "Repository title",
      description: "Choose a cloud skill.",
    });
    for (const name of [
      "readme.md",
      "README.ko.md",
      "unrelated/README.md",
      ".hidden/README.md",
      "shared/README.md",
    ]) {
      expect(result.byPath.get(name)?.visible).toBe(false);
    }
    expect(result.byPath.get("skills/cloud/query/README.md")).toMatchObject({
      visible: true,
      searchable: true,
    });
    expect(
      result.byPath.get("skills/cloud/query/README.md")?.frontMatter?.overviewOnly,
    ).toBeUndefined();
    expect(result.byPath.get("shared/guide.md")).toMatchObject({
      visible: true,
      searchable: false,
      frontMatter: { linkedOnly: true },
    });
    expect(result.byPath.get("shared/more.md")?.visible).toBe(true);
  });

  it("keeps README readable beside a manifest without turning it into inherited rules", async () => {
    const result = await index({
      "SKILLCDN.md": manifest(),
      "README.md": "# Optional introduction\n",
      "team/SKILLCDN.md": manifest("", "documents: []\nexclude: [README.md]\n"),
      "team/README.md": "# Excluded introduction\n",
      "team/SKILL.md": skill(),
    });
    expect(result.byPath.get("README.md")).toMatchObject({
      kind: "markdown",
      visible: true,
      searchable: false,
    });
    expect(result.byPath.get("team/README.md")?.visible).toBe(false);
    expect(result.byPath.get("team/SKILL.md")?.visible).toBe(true);
  });

  it("prioritizes manifest presence under tree limits and never follows symlinks", async () => {
    const result = await index(
      {
        "docs/guide.md": "# Guide\n",
        "SKILLCDN.md": "invalid",
        "skills/read/SKILL.md": skill("[Link](/linked.md)"),
        "linked.md": "# Symlink\n",
      },
      { limits: { maxTreeEntries: 3 }, symlinks: ["linked.md"] },
    );
    expect(result.byPath.get("SKILLCDN.md")?.kind).toBe("manifest");
    expect(result.byPath.get("docs/guide.md")?.visible).toBe(false);
    expect(result.byPath.has("linked.md")).toBe(false);
  });

  it("publishes nothing from a listing that may be missing a manifest", async () => {
    await expect(
      index({ "docs/guide.md": "# Guide\n" }, { truncated: true }),
    ).rejects.toMatchObject({ code: "indexer.tree_truncated" });
    const manifests = Object.fromEntries(
      Array.from({ length: 4 }, (_, i) => [`team-${i}/SKILLCDN.md`, manifest()]),
    );
    await expect(
      index({ ...manifests, "docs/guide.md": "# Guide\n" }, { limits: { maxTreeEntries: 3 } }),
    ).rejects.toMatchObject({ code: "indexer.tree_truncated" });
    // Over the limit without losing a manifest, the index is partial and says so.
    const partial = await index(
      {
        "SKILLCDN.md": manifest("", "documents: [docs]\n"),
        "docs/a.md": "# A\n",
        "docs/b.md": "# B\n",
      },
      { limits: { maxTreeEntries: 2 } },
    );
    expect(partial.truncated).toBe(true);
    expect(partial.byPath.get("docs/a.md")?.visible).toBe(true);
    expect(partial.byPath.has("docs/b.md")).toBe(false);
  });

  it.each(["transient", "rate_limited"] as const)(
    "makes no index without a file a host in trouble (%s) did not hand out",
    async (refusal) => {
      const files = { "docs/guide.md": "# Guide\n", "docs/other.md": "# Other\n" };
      await expect(index(files, { unreadable: ["docs/other.md"], refusal })).rejects.toMatchObject({
        kind: refusal,
      });
    },
  );

  it("goes without a skill the host does not have or a limit leaves out, and says which", async () => {
    const files = {
      "skills/kept/SKILL.md": skill().replace("example", "kept"),
      "skills/lost/SKILL.md": skill("x".repeat(500)).replace("example", "lost"),
      "skills/lost/reference.md": "# Of the lost skill\n",
    };
    const said = async (options: IndexOptions) => {
      const { byPath, diagnostics, truncated } = await index(files, options);
      expect(byPath.get("skills/kept/SKILL.md")).toMatchObject({ kind: "skill", visible: true });
      expect(byPath.get("skills/lost/SKILL.md")?.kind).not.toBe("skill");
      return { diagnostics: diagnostics.map(({ path, code }) => [path, code]), truncated };
    };
    expect(await said({ unreadable: ["skills/lost/SKILL.md"] })).toEqual({
      diagnostics: [["skills/lost/SKILL.md", "unavailable"]],
      truncated: false,
    });
    expect(await said({ limits: { maxIndexedFileBytes: 200 } })).toEqual({
      diagnostics: [["skills/lost/SKILL.md", "index_limit"]],
      truncated: true,
    });
  });

  it("keeps the first fifty things to say of a pack, however many are wrong with it", async () => {
    const { diagnostics, entries } = await index(
      Object.fromEntries(
        Array.from({ length: 60 }, (_, at) => [`docs/${at}.md`, "# Page\n\n[Gone](gone.md)\n"]),
      ),
    );
    expect(diagnostics).toHaveLength(50);
    expect(entries.filter((entry) => entry.searchable)).toHaveLength(60);
  });

  it("retains a symlink policy as a closed boundary without fetching its target or descendants", async () => {
    const result = await index(
      {
        "SKILLCDN.md": manifest("[Closed](/private/README.md)", "documents: [.]\n"),
        "private/SKILLCDN.md": "../policy.md",
        "private/SKILL.md": skill(),
        "private/nested/SKILLCDN.md": manifest("", "documents: [.]\n"),
        "private/nested/SKILL.md": skill(),
        "private/README.md": "# Private introduction\n",
        "policy.md": manifest(),
      },
      { symlinks: ["private/SKILLCDN.md"] },
    );
    expect(result.byPath.get("private/SKILLCDN.md")).toMatchObject({
      kind: "manifest",
      frontMatter: { manifestError: "unsupported_type" },
    });
    for (const name of [
      "private/SKILL.md",
      "private/nested/SKILLCDN.md",
      "private/nested/SKILL.md",
      "private/README.md",
    ]) {
      expect(result.byPath.get(name)?.visible).toBe(false);
    }
    expect(result.diagnostics).toEqual([
      {
        path: "private/SKILLCDN.md",
        code: "unsupported_type",
        message: expect.any(String),
      },
    ]);
    expect(result.fetched).toHaveLength(2);
  });

  it("bounds link depth and total admitted files", async () => {
    const chain = Object.fromEntries(
      Array.from({ length: 12 }, (_, i) => [`shared/${i}.md`, `[Next](${i + 1}.md)`]),
    );
    const files = { "skills/read/SKILL.md": skill("[Start](/shared/0.md)"), ...chain };
    const depth = await index(files);
    expect(depth.truncated).toBe(true);
    expect(depth.byPath.get("shared/7.md")?.visible).toBe(true);
    expect(depth.byPath.get("shared/8.md")?.visible).toBe(false);
    const count = await index(files, { limits: { maxIndexedFiles: 3 } });
    expect(count.truncated).toBe(true);
    expect(count.byPath.get("shared/1.md")?.visible).toBe(true);
    expect(count.byPath.get("shared/2.md")?.visible).toBe(false);
  });

  it("indexes a map of 250 documents whole: no diagnostic, and an index that is not partial (ADR-0186)", async () => {
    const sections = Object.fromEntries(
      Array.from({ length: 250 }, (_, i) => [
        `docs/tides/section-${i}.md`,
        `# Section ${i}\n\nThe tide table of berth ${i}.\n`,
      ]),
    );
    const map = [
      "# Tide tables",
      "",
      ...Array.from({ length: 250 }, (_, i) => `- [Section ${i}](section-${i}.md): berth ${i}`),
    ].join("\n");
    const result = await index({ "docs/tides/README.md": map, ...sections });
    expect(result.truncated).toBe(false);
    expect(result.diagnostics).toEqual([]);
    expect(result.byPath.get("docs/tides/README.md")?.frontMatter?.references).toHaveLength(250);
    for (const name of Object.keys(sections)) {
      expect(result.byPath.get(name)).toMatchObject({ visible: true, searchable: true });
    }
  });

  it.each(["SKILLCDN.md", "docs/guide.md"])(
    "follows every link of %s, a document, within the limits of the index",
    async (source) => {
      // The files a document links to outside the document directories are made readable, as many
      // as it names: what bounds them is the index's own limit of files, which says so.
      const shared = Object.fromEntries(
        Array.from({ length: MAX_MARKDOWN_REFERENCES + 1 }, (_, i) => [
          `shared/${i}.md`,
          `# Shared ${i}\n`,
        ]),
      );
      const links = Object.keys(shared)
        .map((name) => `[Reference](/${name})`)
        .join("\n");
      const files = { [source]: source === "SKILLCDN.md" ? manifest(links) : links, ...shared };
      const result = await index(files);
      expect(result.truncated).toBe(false);
      expect(result.diagnostics).toEqual([]);
      expect(result.byPath.get(source)?.frontMatter?.references).toHaveLength(
        MAX_MARKDOWN_REFERENCES + 1,
      );
      expect(result.byPath.get(`shared/${MAX_MARKDOWN_REFERENCES}.md`)).toMatchObject({
        visible: true,
        searchable: false,
        frontMatter: { linkedOnly: true },
      });
      const bounded = await index(files, { limits: { maxIndexedFiles: 50 } });
      expect(bounded.truncated).toBe(true);
      expect(bounded.diagnostics).toEqual([]);
      expect(bounded.entries.filter((entry) => entry.visible).length).toBeLessThanOrEqual(50);
      expect(bounded.byPath.get(`shared/${MAX_MARKDOWN_REFERENCES}.md`)?.visible).toBe(false);
    },
  );

  it("stops a skill at the 200 files it names, and marks the index partial", async () => {
    const links = Array.from(
      { length: MAX_MARKDOWN_REFERENCES + 1 },
      (_, i) => `[Reference](/shared/${i}.md)`,
    ).join("\n");
    for (const source of ["skills/read/SKILL.md", "skills/read/references/list.md"]) {
      const result = await index({
        "skills/read/SKILL.md": skill(source.endsWith("SKILL.md") ? links : ""),
        ...(source.endsWith("SKILL.md") ? {} : { [source]: links }),
      });
      expect(result.truncated).toBe(true);
      expect(result.diagnostics).toContainEqual({
        path: source,
        code: "reference_limit",
        message:
          "links to more than 200 Markdown files: the rest were not inspected, so a dead link among them is not reported and a file outside the skill's folder that only they name is not served; split the list over several files of the skill, or name fewer files",
      });
      expect(result.byPath.get(source)?.frontMatter?.references).toHaveLength(
        MAX_MARKDOWN_REFERENCES,
      );
    }
  });

  it("leaves the index whole for a skill whose pictures were not all inspected", async () => {
    const pictures = Array.from(
      { length: MAX_MARKDOWN_REFERENCES + 1 },
      (_, i) => `![Step ${i}](steps/${i}.png)`,
    ).join("\n");
    const result = await index({
      "skills/read/SKILL.md": skill(pictures),
      ...Object.fromEntries(
        Array.from({ length: MAX_MARKDOWN_REFERENCES + 1 }, (_, i) => [
          `skills/read/steps/${i}.png`,
          "",
        ]),
      ),
    });
    // A picture extends nothing that is read: the links not inspected leave no file out.
    expect(result.truncated).toBe(false);
    expect(result.diagnostics).toEqual([
      {
        path: "skills/read/SKILL.md",
        code: "reference_limit",
        message:
          "more than 200 pictures: the rest were not inspected, so a dead link among them is not reported; split the list over several files of the skill, or name fewer files",
      },
    ]);
  });

  it("reports a document past the limit of links, and leaves the index whole", async () => {
    const count = MAX_MARKDOWN_LINKS + 1;
    const sections = Object.fromEntries(
      Array.from({ length: count }, (_, i) => [`docs/codes/code-${i}.md`, `# Code ${i}\n`]),
    );
    const map = Object.keys(sections)
      .map((name) => `- [${name}](/${name})`)
      .join("\n");
    const result = await index(
      { "docs/codes/README.md": `# Codes\n\n${map}\n`, ...sections },
      { limits: { maxIndexedFiles: count + 10 } },
    );
    expect(result.truncated).toBe(false);
    expect(result.diagnostics).toEqual([
      {
        path: "docs/codes/README.md",
        code: "reference_limit",
        message:
          "more than 2000 links to Markdown files: the rest were not inspected, so a dead link among them is not reported; every file under a document directory is still indexed; split the map into smaller maps to have every link inspected",
      },
    ]);
    expect(result.byPath.get("docs/codes/README.md")?.frontMatter?.references).toHaveLength(
      MAX_MARKDOWN_LINKS,
    );
    // The file the last link names is indexed like the others, though the link was not inspected.
    expect(result.byPath.get(`docs/codes/code-${count - 1}.md`)).toMatchObject({
      visible: true,
      searchable: true,
    });
    expect(result.entries.filter((entry) => entry.searchable)).toHaveLength(count + 1);
  }, 30_000);

  it("reports a document too long to have its links inspected, and leaves the index whole", async () => {
    const result = await index(
      { "docs/large.md": "a".repeat(MAX_LINK_MARKDOWN_LENGTH + 1) },
      { limits: { maxIndexedFileBytes: MAX_LINK_MARKDOWN_LENGTH + 100 } },
    );
    expect(result.truncated).toBe(false);
    expect(result.diagnostics).toEqual([
      {
        path: "docs/large.md",
        code: "reference_limit",
        message:
          "more than 262144 characters, so its links were not inspected: a dead link among them is not reported; every file under a document directory is still indexed; split the file into smaller files to have every link inspected",
      },
    ]);
    expect(result.byPath.get("docs/large.md")).toMatchObject({ visible: true, searchable: true });
  });

  it("marks the index partial for a file of a skill too long to have its links inspected", async () => {
    const result = await index(
      {
        "skills/read/SKILL.md": skill("[Long](references/long.md)"),
        "skills/read/references/long.md": "a".repeat(MAX_LINK_MARKDOWN_LENGTH + 1),
      },
      { limits: { maxIndexedFileBytes: MAX_LINK_MARKDOWN_LENGTH + 100 } },
    );
    expect(result.truncated).toBe(true);
    expect(result.diagnostics).toEqual([
      {
        path: "skills/read/references/long.md",
        code: "reference_limit",
        message:
          "more than 262144 characters, so its links were not inspected: a dead link among them is not reported and a file outside the skill's folder that only they name is not served; split the file into smaller files",
      },
    ]);
  });

  it("reports a file whose links take more reading than its length is given", async () => {
    // Links that never close, each inside the one before.
    const open = "[Part](".repeat(2000);
    const document = await index({
      "docs/parts.md": `# Parts\n\n[First](first.md)\n\n${open}\n`,
      "docs/first.md": "# First\n",
    });
    // The links in front of the bound are inspected, and a document leaves the index whole.
    expect(document.truncated).toBe(false);
    expect(document.byPath.get("docs/parts.md")?.frontMatter?.references).toHaveLength(1);
    expect(document.diagnostics).toEqual([
      {
        path: "docs/parts.md",
        code: "reference_limit",
        message:
          "links that take more than 4 times its length to read: the rest were not inspected, so a dead link among them is not reported; every file under a document directory is still indexed; close each link before the next one opens to have every link inspected",
      },
    ]);
    const ofSkill = await index({ "skills/read/SKILL.md": skill(open) });
    expect(ofSkill.truncated).toBe(true);
    expect(ofSkill.diagnostics).toEqual([
      {
        path: "skills/read/SKILL.md",
        code: "reference_limit",
        message:
          "links that take more than 4 times its length to read: the rest were not inspected, so a dead link among them is not reported and a file outside the skill's folder that only they name is not served; close each link before the next one opens",
      },
    ]);
  });
});

describe("what the skills extension lists", () => {
  const digestOf = (text: string): string => createHash("sha256").update(text).digest("hex");

  it("digests every served file, and a listed skill as the document it is served as", async () => {
    const rules = manifest("# Rules\n\nAsk first.", "documents: [docs]\n");
    const write = skill("Write it.", "skillcdn:\n  include: [notes.md]\n");
    const result = await index({
      "SKILLCDN.md": rules,
      "skills/example/SKILL.md": write,
      "skills/example/notes.md": "Notes.",
      "docs/guide.md": "# Guide\n",
    });
    const input = skillDocumentInput({
      skill: { path: path("skills/example/SKILL.md"), text: write },
      manifests: [{ path: path("SKILLCDN.md"), text: rules }],
      included: [{ path: path("skills/example/notes.md"), text: "Notes." }],
    });
    if (input === undefined) throw new Error("the skill must assemble");
    const document = assembleSkillDocument(input);
    expect(result.byPath.get("skills/example/SKILL.md")).toMatchObject({
      listed: true,
      digest: digestOf(document),
      servedSize: Buffer.byteLength(document),
    });
    expect(result.byPath.get("skills/example/notes.md")).toMatchObject({
      digest: digestOf("Notes."),
      servedSize: 6,
    });
    expect(result.byPath.get("SKILLCDN.md")?.digest).toBe(digestOf(rules));
    expect(result.byPath.get("docs/guide.md")?.digest).toBe(digestOf("# Guide\n"));
  });

  it("carries a shared page a manifest above the skill declares, and digests it with the skill", async () => {
    const rules = manifest("# Rules\n\nAsk first.", "documents: [docs]\n");
    const area = manifest("# Marketing\n\nSell well.", "documents: [docs]\n");
    const ad = skill(
      "Make the ad.",
      "skillcdn:\n  include: [/docs/tool/models.md, ../../docs/style.md, references/own.md]\n",
    );
    const result = await index({
      "SKILLCDN.md": rules,
      "marketing/SKILLCDN.md": area,
      "marketing/skills/example/SKILL.md": ad,
      "marketing/skills/example/references/own.md": "Own notes.",
      "marketing/docs/style.md": "House style.",
      "docs/tool/models.md": "# Models\n\nHow the tool's models behave.",
    });
    expect(result.diagnostics).toEqual([]);
    const listed = result.byPath.get("marketing/skills/example/SKILL.md");
    // The include list is kept as repository-root paths, in the author's order.
    expect(listed).toMatchObject({
      listed: true,
      frontMatter: {
        include: [
          "docs/tool/models.md",
          "marketing/docs/style.md",
          "marketing/skills/example/references/own.md",
        ],
        warnings: [],
      },
    });
    const input = skillDocumentInput({
      skill: { path: path("marketing/skills/example/SKILL.md"), text: ad },
      manifests: [
        { path: path("SKILLCDN.md"), text: rules },
        { path: path("marketing/SKILLCDN.md"), text: area },
      ],
      included: [
        { path: path("docs/tool/models.md"), text: "# Models\n\nHow the tool's models behave." },
        { path: path("marketing/docs/style.md"), text: "House style." },
        { path: path("marketing/skills/example/references/own.md"), text: "Own notes." },
      ],
    });
    if (input === undefined) throw new Error("the skill must assemble");
    const document = assembleSkillDocument(input);
    expect(listed?.digest).toBe(digestOf(document));
    expect(document).toContain("--- included file: docs/tool/models.md ---");
    // The page stays a document of the repository in its own right: searched, not a skill's file.
    expect(result.byPath.get("docs/tool/models.md")).toMatchObject({
      visible: true,
      searchable: true,
      skillDir: undefined,
      title: "Models",
    });
  });

  it("drops an include outside the skill that is not such a page, and says so", async () => {
    const rules = manifest("# Rules", "documents: [docs]\nexclude: [docs/private.md]\n");
    const ad = skill(
      "Make the ad.",
      [
        "skillcdn:",
        "  include:",
        "    - /docs/shared.md",
        "    - /media/docs/cast.md",
        "    - /notes/plan.md",
        "    - /skills/other/reference.md",
        "    - /docs/private.md",
        "    - /docs/.drafts/next.md",
        "",
      ].join("\n"),
    );
    const result = await index({
      "SKILLCDN.md": rules,
      "media/SKILLCDN.md": manifest("# Media", "documents: [docs]\n"),
      "marketing/skills/example/SKILL.md": ad,
      "docs/shared.md": "Shared.",
      "docs/private.md": "Private.",
      "docs/.drafts/next.md": "Draft.",
      "media/docs/cast.md": "A sibling area's page.",
      "notes/plan.md": "Not served.",
      "skills/other/SKILL.md": skill("Other."),
      "skills/other/reference.md": "Another skill's file.",
    });
    const listed = result.byPath.get("marketing/skills/example/SKILL.md");
    expect(listed).toMatchObject({ listed: true, frontMatter: { include: ["docs/shared.md"] } });
    expect(listed?.frontMatter?.warnings).toEqual(
      [
        "media/docs/cast.md",
        "notes/plan.md",
        "skills/other/reference.md",
        "docs/private.md",
        "docs/.drafts/next.md",
      ].map((dropped) =>
        expect.stringContaining(`"skillcdn.include" entry ignored: ${dropped} is outside`),
      ),
    );
    // Naming a page in an include list publishes nothing outside the skill directory.
    for (const name of ["notes/plan.md", "docs/private.md", "docs/.drafts/next.md"]) {
      expect(result.byPath.get(name)).toMatchObject({ visible: false });
    }
    // The document is assembled from what was kept, in the author's order.
    const input = skillDocumentInput({
      skill: { path: path("marketing/skills/example/SKILL.md"), text: ad },
      manifests: [{ path: path("SKILLCDN.md"), text: rules }],
      included: [{ path: path("docs/shared.md"), text: "Shared." }],
    });
    if (input === undefined) throw new Error("the skill must assemble");
    expect(listed?.digest).toBe(digestOf(assembleSkillDocument(input)));
  });

  it("keeps a skill off the extension while a shared page it includes cannot be served", async () => {
    const result = await index(
      {
        "skills/example/SKILL.md": skill("Fine.", "skillcdn:\n  include: [/docs/big.md]\n"),
        "docs/big.md": `# Big\n\n${"x".repeat(5000)}`,
      },
      { limits: { maxIndexedFileBytes: 4096, maxReadableFileBytes: 4096 } },
    );
    expect(result.byPath.get("skills/example/SKILL.md")).toMatchObject({
      listed: false,
      searchable: true,
      frontMatter: { include: ["docs/big.md"], unlisted: "file_unavailable" },
    });
    expect(result.byPath.get("skills/example/SKILL.md")?.frontMatter?.warnings).toContainEqual(
      expect.stringContaining("docs/big.md"),
    );
    // Listed and readable as a document where the limits allow, not searched (ADR-0033).
    expect(result.byPath.get("docs/big.md")).toMatchObject({ visible: true, kind: "other" });
    expect(result.truncated).toBe(false);
  });

  it("keeps a skill with the tools, and says why, when a host could not hold it whole", async () => {
    const result = await index(
      {
        "skills/ad-copy/SKILL.md": skill("Named example, in a directory that is not."),
        "skills/example/SKILL.md": skill("Fine."),
        "skills/example/notes.md": "Notes the host cannot fetch.",
      },
      { unreadable: ["skills/example/notes.md"] },
    );
    expect(result.byPath.get("skills/ad-copy/SKILL.md")).toMatchObject({
      listed: false,
      searchable: true,
      frontMatter: { unlisted: "name_directory_mismatch" },
    });
    expect(result.byPath.get("skills/ad-copy/SKILL.md")?.frontMatter?.warnings).toContainEqual(
      expect.stringContaining("directory must be named after the skill"),
    );
    expect(result.byPath.get("skills/example/SKILL.md")).toMatchObject({
      listed: false,
      searchable: true,
      frontMatter: { unlisted: "file_unavailable" },
    });
    expect(result.byPath.get("skills/example/SKILL.md")?.frontMatter?.warnings).toContainEqual(
      expect.stringContaining("skills/example/notes.md"),
    );
    expect(result.byPath.get("skills/example/notes.md")?.digest).toBeUndefined();
  });

  it("lists a skill without a file over the read limit, and names the file with its source", async () => {
    const result = await index(
      {
        "skills/example/SKILL.md": skill("Fine."),
        "skills/example/notes.md": "Notes.",
        "skills/example/data/fonts.json": `{"fonts":"${"x".repeat(5000)}"}`,
      },
      { limits: { maxReadableFileBytes: 4096 } },
    );
    // The file is named by what it holds, its git object, and not by the commit: the line, and
    // so the digest, stay while the file does (ADR-0117).
    const fonts = new TextEncoder().encode(`{"fonts":"${"x".repeat(5000)}"}`);
    const sourceUrl = `https://api.github.com/repos/example/skills/git/blobs/${gitBlobHash(fonts)}`;
    const omitted = [
      {
        path: "skills/example/data/fonts.json",
        size: 5012,
        sourceUrl,
        accept: "application/vnd.github.raw+json",
      },
    ];
    const listed = result.byPath.get("skills/example/SKILL.md");
    expect(listed).toMatchObject({ listed: true, searchable: true, frontMatter: { omitted } });
    expect(listed?.frontMatter?.unlisted).toBeUndefined();
    expect(listed?.frontMatter?.warnings).toEqual([
      expect.stringContaining(
        "skills/example/data/fonts.json is over the read limit (5012 bytes; the limit is 4096)",
      ),
    ]);
    // The document names the file, and its digest covers that line, so the file is not fetched
    // and the skill is still served as a whole the host can verify.
    const input = skillDocumentInput({
      skill: { path: path("skills/example/SKILL.md"), text: skill("Fine.") },
      manifests: [],
      included: [],
      omitted,
    });
    if (input === undefined) throw new Error("the skill must assemble");
    const document = assembleSkillDocument(input);
    expect(document).toContain(
      `(5012 bytes); fetch it from ${sourceUrl} with the header \`Accept: application/vnd.github.raw+json\``,
    );
    expect(listed?.digest).toBe(digestOf(document));
    // Fetched for search under the larger indexing limit, the file is still not served: no digest
    // lists it, whatever the limits are in relation to each other.
    expect(result.byPath.get("skills/example/data/fonts.json")).toMatchObject({ visible: true });
    expect(result.byPath.get("skills/example/data/fonts.json")?.digest).toBeUndefined();
    expect(result.byPath.get("skills/example/notes.md")?.digest).toBe(digestOf("Notes."));
    // A data file over the per-file limit is listed, not lost: the index is not partial for it.
    expect(result.truncated).toBe(false);
  });

  it("gives a skill the same digest in every commit that holds the same skill", async () => {
    const including = "skillcdn:\n  include: [notes.md]\n";
    const files = {
      "SKILLCDN.md": manifest("# Rules\n\nAsk first."),
      "README.md": "# A pack\n",
      "skills/example/SKILL.md": skill("Write it.", including),
      "skills/example/notes.md": "Notes.",
      "skills/example/data/fonts.json": `{"fonts":"${"x".repeat(5000)}"}`,
    };
    const limits = { maxReadableFileBytes: 4096 };
    const digestIn = async (commit: string, changed: Record<string, string>) =>
      (await index({ ...files, ...changed }, { limits, commit })).byPath.get(
        "skills/example/SKILL.md",
      )?.digest;
    const first = await digestIn("a".repeat(40), {});
    expect(first).toBeDefined();
    // A push that touches nothing of the skill: another commit, the same document.
    expect(await digestIn("b".repeat(40), { "README.md": "# A pack, described\n" })).toBe(first);
    // What the skill is made of changes it: its body, a file it includes, a rule above it, and
    // the file it is served without.
    const changes: Record<string, string>[] = [
      { "skills/example/SKILL.md": skill("Write it well.", including) },
      { "skills/example/notes.md": "Other notes." },
      { "SKILLCDN.md": manifest("# Rules\n\nAsk twice.") },
      { "skills/example/data/fonts.json": `{"fonts":"${"y".repeat(5000)}"}` },
    ];
    for (const changed of changes) {
      expect(await digestIn("b".repeat(40), changed)).not.toBe(first);
    }
  });

  it("counts a file that several copies share once toward the byte budget", async () => {
    const big = "x".repeat(3000);
    const files = {
      "plugin/skills/example/SKILL.md": skill("Same."),
      "plugin/skills/example/data.bin": big,
      ".claude/skills/example/SKILL.md": skill("Same."),
      ".claude/skills/example/data.bin": big,
      ".cursor/skills/example/SKILL.md": skill("Same."),
      ".cursor/skills/example/data.bin": big,
    };
    // Three manifests and one body of 3,000 bytes fit; three bodies would not.
    const result = await index(files, { limits: { maxIndexedTotalBytes: 3500 } });
    expect(result.truncated).toBe(false);
    expect(result.byPath.get("plugin/skills/example/SKILL.md")).toMatchObject({ listed: true });
    for (const copy of [".claude", ".cursor"]) {
      expect(result.byPath.get(`${copy}/skills/example/SKILL.md`)).toMatchObject({
        frontMatter: { unlisted: "duplicate" },
      });
      expect(result.byPath.get(`${copy}/skills/example/data.bin`)?.digest).toBeDefined();
    }
  });

  it("takes the files of a hidden or duplicate copy out of search with the copy", async () => {
    const result = await index({
      "plugin/skills/example/SKILL.md": skill("Visible."),
      "plugin/skills/example/reference/notes.md": "Shared notes.",
      ".claude/skills/example/SKILL.md": skill("Hidden, and not identical."),
      ".claude/skills/example/reference/notes.md": "Shared notes.",
      ".cursor/skills/example/SKILL.md": skill("Visible."),
      ".cursor/skills/example/reference/notes.md": "Shared notes.",
    });
    expect(result.byPath.get("plugin/skills/example/SKILL.md")).toMatchObject({
      listed: true,
      searchable: true,
    });
    expect(result.byPath.get("plugin/skills/example/reference/notes.md")).toMatchObject({
      visible: true,
      searchable: true,
    });
    for (const copy of [".claude", ".cursor"]) {
      expect(result.byPath.get(`${copy}/skills/example/SKILL.md`)).toMatchObject({
        listed: false,
        searchable: false,
        frontMatter: { unlisted: copy === ".claude" ? "hidden" : "duplicate" },
      });
      expect(result.byPath.get(`${copy}/skills/example/reference/notes.md`)).toMatchObject({
        visible: true,
        searchable: false,
      });
    }
  });

  it("lists identical copies once, and hidden skills only when nothing visible is there", async () => {
    const other = "---\nname: other\ndescription: Another skill.\n---\nOther.";
    const result = await index({
      "skills/example/SKILL.md": skill("Same."),
      ".claude/skills/example/SKILL.md": skill("Same."),
      ".agents/skills/example/SKILL.md": skill("Same."),
      ".agents/skills/other/SKILL.md": other,
    });
    expect(result.byPath.get("skills/example/SKILL.md")).toMatchObject({
      listed: true,
      searchable: true,
    });
    for (const copy of [".claude/skills/example/SKILL.md", ".agents/skills/example/SKILL.md"]) {
      expect(result.byPath.get(copy)).toMatchObject({
        listed: false,
        searchable: false,
        visible: true,
        frontMatter: { unlisted: "duplicate" },
      });
      expect(result.byPath.get(copy)?.frontMatter?.warnings).toContainEqual(
        expect.stringContaining("as skills/example/SKILL.md"),
      );
    }
    expect(result.byPath.get(".agents/skills/other/SKILL.md")).toMatchObject({
      listed: false,
      searchable: false,
      frontMatter: { unlisted: "hidden" },
    });

    const alone = await index({
      ".claude/skills/example/SKILL.md": skill("Same."),
      ".agents/skills/example/SKILL.md": skill("Same."),
      ".agents/skills/other/SKILL.md": other,
    });
    expect(alone.byPath.get(".agents/skills/example/SKILL.md")).toMatchObject({ listed: true });
    expect(alone.byPath.get(".claude/skills/example/SKILL.md")).toMatchObject({
      listed: false,
      frontMatter: { unlisted: "duplicate" },
    });
    expect(alone.byPath.get(".agents/skills/other/SKILL.md")).toMatchObject({ listed: true });
  });

  it("does not list a root skill whose name is also a directory of the repository", async () => {
    const result = await index({
      "SKILL.md": skill("Root."),
      "example/readme.md": "# Not the skill\n",
    });
    expect(result.byPath.get("SKILL.md")).toMatchObject({
      listed: false,
      frontMatter: { unlisted: "uri_collision" },
    });
    const fine = await index({ "SKILL.md": skill("Root."), "references/a.md": "# A\n" });
    expect(fine.byPath.get("SKILL.md")).toMatchObject({ listed: true });
  });
});

describe("licenses (ADR-0026)", () => {
  const MIT =
    "MIT License\n\nCopyright (c) 2026 Acme\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software...";

  it("resolves each skill's license from the nearest source, and the repository's from the root", async () => {
    const result = await index({
      LICENSE: MIT,
      "SKILLCDN.md": manifest("", "documents: []\nlicense: Apache-2.0\n"),
      "skills/inherits/SKILL.md": skill("Inherits."),
      "skills/own-file/SKILL.md": skill("Own file."),
      "skills/own-file/LICENSE": "Copyright (c) 2026 Acme. All rights reserved.",
      "skills/own-field/SKILL.md": skill("Own field.", "license: CC-BY-NC-4.0\n"),
      "skills/pointer/SKILL.md": skill("Pointer.", "license: See LICENSE\n"),
      "skills/kept/SKILL.md": skill("Kept.", "license: See EULA - all rights reserved\n"),
      "group/SKILLCDN.md": manifest("", "documents: []\nlicense: Proprietary\n"),
      "group/nested/SKILL.md": skill("Nested."),
    });
    const factOf = (path: string) => result.byPath.get(path)?.frontMatter?.licenseFact;
    // The file at the root outranks the root manifest's field.
    expect(result.license).toEqual({ kind: "permissive", name: "MIT", source: "LICENSE" });
    expect(factOf("skills/inherits/SKILL.md")).toEqual(result.license);
    expect(result.byPath.get("skills/inherits/SKILL.md")).toMatchObject({
      licenseKind: "permissive",
    });
    expect(factOf("skills/own-file/SKILL.md")).toEqual({
      kind: "restrictive",
      name: "All rights reserved",
      source: "skills/own-file/LICENSE",
    });
    expect(result.byPath.get("skills/own-file/SKILL.md")).toMatchObject({
      licenseKind: "restrictive",
    });
    expect(factOf("skills/own-field/SKILL.md")).toEqual({
      kind: "restrictive",
      name: "CC-BY-NC-4.0",
      source: "skills/own-field/SKILL.md",
    });
    expect(factOf("skills/pointer/SKILL.md")).toEqual(result.license);
    // A field that points elsewhere and keeps the content is not one the root's file answers for.
    expect(factOf("skills/kept/SKILL.md")).toEqual({
      kind: "restrictive",
      name: "See EULA - all rights reserved",
      source: "skills/kept/SKILL.md",
    });
    expect(factOf("group/nested/SKILL.md")).toEqual({
      kind: "restrictive",
      name: "Proprietary",
      source: "group/SKILLCDN.md",
    });
  });

  it("serves a skill as closed as a shared page it carries, and says which page that is", async () => {
    const RESERVED = "Copyright (c) 2026 Acme. All rights reserved.";
    const includes = (page: string) => `license: MIT\nskillcdn:\n  include: [${page}]\n`;
    const result = await index({
      LICENSE: RESERVED,
      "SKILLCDN.md": manifest("", "documents: [docs]\n"),
      "docs/brand.md": "House rules.",
      "open/SKILLCDN.md": manifest("", "documents: [docs]\nlicense: Apache-2.0\n"),
      "open/docs/style.md": "Style.",
      "open/carries-closed/SKILL.md": skill("Carries.", includes("/docs/brand.md")),
      "open/carries-open/SKILL.md": skill("Carries.", includes("/open/docs/style.md")),
      "open/own-notes/SKILL.md": skill("Its own.", includes("notes.md")),
      "open/own-notes/notes.md": "Notes.",
      "closed/SKILL.md": skill("Closed anyway.", "skillcdn:\n  include: [/docs/brand.md]\n"),
    });
    const closed = result.byPath.get("open/carries-closed/SKILL.md");
    // The document it is served as holds the page, for the mounts that serve it whole.
    expect(closed).toMatchObject({
      licenseKind: "restrictive",
      frontMatter: {
        include: ["docs/brand.md"],
        licenseFact: { kind: "restrictive", name: "All rights reserved", source: "LICENSE" },
        warnings: expect.arrayContaining([
          "described only, unless the repository is verified: the skill includes docs/brand.md, a page under a license that keeps it at its source, All rights reserved (LICENSE)",
        ]),
      },
    });
    expect(closed?.digest).toBeDefined();
    for (const open of ["open/carries-open/SKILL.md", "open/own-notes/SKILL.md"]) {
      expect(result.byPath.get(open), open).toMatchObject({
        licenseKind: "permissive",
        frontMatter: { licenseFact: { name: "MIT", source: open } },
      });
    }
    // One that is closed by itself says nothing of the page.
    const itself = result.byPath.get("closed/SKILL.md");
    expect(itself?.licenseKind).toBe("restrictive");
    expect(itself?.frontMatter?.warnings.join()).not.toContain("docs/brand.md");
  });

  it("falls back to the root manifest's field, and says when there is none", async () => {
    const declared = await index({
      "SKILLCDN.md": manifest("", "documents: []\nlicense: Apache-2.0\n"),
      "skills/a/SKILL.md": skill("A."),
    });
    expect(declared.license).toEqual({
      kind: "permissive",
      name: "Apache-2.0",
      source: "SKILLCDN.md",
    });
    const none = await index({ "skills/a/SKILL.md": skill("A.") });
    expect(none.license).toEqual({ kind: "none", name: undefined, source: undefined });
    expect(none.byPath.get("skills/a/SKILL.md")).toMatchObject({
      licenseKind: "none",
      frontMatter: { licenseFact: { kind: "none" } },
    });
  });

  it("treats a license file it cannot read, or does not know, as restrictive", async () => {
    const unknown = await index({ LICENSE: "Ask first.", "skills/a/SKILL.md": skill("A.") });
    expect(unknown.license).toEqual({ kind: "restrictive", name: undefined, source: "LICENSE" });
    const unreadable = await index(
      { LICENSE: MIT, "skills/a/SKILL.md": skill("A.") },
      { unreadable: ["LICENSE"] },
    );
    expect(unreadable.license).toEqual({
      kind: "restrictive",
      name: undefined,
      source: "LICENSE",
    });
    const huge = await index({
      LICENSE: `${MIT}${"x".repeat(MAX_LICENSE_TEXT_LENGTH)}`,
      "skills/a/SKILL.md": skill("A."),
    });
    expect(huge.license).toEqual({ kind: "restrictive", name: undefined, source: "LICENSE" });
    expect(huge.truncated).toBe(false);
  });

  it("takes the plainest of several license files, and ignores what only looks like one", async () => {
    const result = await index({
      "LICENSE.md": "Copyright (c) 2026 Acme. All rights reserved.",
      LICENSE: MIT,
      "skills/a/SKILL.md": skill("A."),
      "skills/a/LICENSE_PLATE.jpg": "not a license",
    });
    expect(result.license).toEqual({ kind: "permissive", name: "MIT", source: "LICENSE" });
    expect(result.byPath.get("skills/a/SKILL.md")?.frontMatter?.licenseFact).toEqual(
      result.license,
    );
  });
});

describe("the section a link's fragment names (ADR-0082)", () => {
  const PROCEDURES = [
    "# 4 Link control",
    "",
    "## 4.2.6 Link resumption",
    "",
    "Taken up again.",
    "",
    "### 4.2.6.1 Initiation",
    "",
    "The buoy asks.",
    "",
    "## 4.2.7 Detection of carrier loss",
    "",
    "Counted in windows.",
    "",
  ].join("\n");
  const resumption = PROCEDURES.indexOf("## 4.2.6");
  const loss = PROCEDURES.indexOf("## 4.2.7");

  it("keeps with a reference the offset and the length that read the section it names", async () => {
    const result = await index({
      "docs/procedures.md": PROCEDURES,
      "docs/overview.md":
        "# Overview\n\nSee [4.2.6](procedures.md#4.2.6), [4.2.7](procedures.md#4.2.7) and [the chapter](procedures.md).\n",
    });
    expect(result.byPath.get("docs/overview.md")?.frontMatter?.references).toEqual([
      {
        href: "procedures.md#4.2.6",
        path: "docs/procedures.md",
        section: { offset: resumption, length: loss - resumption },
      },
      {
        href: "procedures.md#4.2.7",
        path: "docs/procedures.md",
        section: { offset: loss, length: PROCEDURES.length - loss },
      },
      { href: "procedures.md", path: "docs/procedures.md" },
    ]);
    expect(result.diagnostics).toEqual([]);
  });

  it("reports a fragment that names no section, once per file, and names its own file's sections", async () => {
    const result = await index({
      "docs/procedures.md": `${PROCEDURES}\nBack to [4.2.6](procedures.md#4.2.6), and on to [5](procedures.md#5) and [6](procedures.md#6).\n`,
    });
    const references = result.byPath.get("docs/procedures.md")?.frontMatter?.references;
    expect(references?.[0]).toMatchObject({ section: { offset: resumption } });
    expect(references?.[1]).toEqual({ href: "procedures.md#5", path: "docs/procedures.md" });
    expect(result.diagnostics).toEqual([
      {
        path: "docs/procedures.md",
        code: "fragment_not_found",
        message:
          "2 links name sections their files do not have (procedures.md#5, procedures.md#6): a fragment is the words a heading begins with, in lower case and joined by hyphens",
      },
    ]);
  });

  it("says nothing of the sections of a file that is not served", async () => {
    const result = await index({
      "SKILLCDN.md": manifest("", "documents: [docs]\nexclude: [private]\n"),
      "docs/overview.md":
        "# Overview\n\n[Kept back](/private/notes.md#4.2.6) and [not there](/private/notes.md#nothing).\n",
      "private/notes.md": PROCEDURES,
    });
    expect(result.byPath.get("private/notes.md")?.visible).toBe(false);
    expect(result.byPath.get("docs/overview.md")?.frontMatter?.references).toEqual([
      { href: "/private/notes.md#4.2.6", path: "private/notes.md" },
      { href: "/private/notes.md#nothing", path: "private/notes.md" },
    ]);
    expect(result.diagnostics).toEqual([]);
  });

  it("counts the files an index names, not its rows", async () => {
    const rows = Array.from(
      { length: MAX_MARKDOWN_REFERENCES + 50 },
      (_, at) => `- [row ${at}](procedures.md#4.2.${at % 2 === 0 ? 6 : 7})`,
    ).join("\n");
    const result = await index({
      "docs/procedures.md": PROCEDURES,
      "docs/index.md": `# Index\n\n${rows}\n`,
    });
    expect(result.truncated).toBe(false);
    expect(result.diagnostics).toEqual([]);
    expect(result.byPath.get("docs/index.md")?.frontMatter?.references).toHaveLength(2);
  });
});

describe("a document made from the pack's documents (ADR-0083)", () => {
  const CHAPTER = [
    "# 4 Link control",
    "",
    "## 4.2.7 Detection of carrier loss",
    "",
    "At the count maxSilentWindows the carrier is lost. A single window of noise is no loss.",
    "",
    "## 4.2.8 Recovery reporting",
    "",
    "After a resumption the shore station sends a RecoveryReport to the harbour board.",
    "",
  ].join("\n");
  /** A note with one quotation of the chapter, under a link to the clause it names. */
  const note = (
    quotation: string,
    source = "> — [4.2.7](chapter.md#4.2.7)",
    front = "derived:\n  kind: note\n  from: chapter.md\n",
  ): string =>
    [
      "---",
      "title: Notes",
      front.trimEnd(),
      "---",
      "# Notes",
      "",
      `> ${quotation}`,
      ">",
      source,
      "",
    ]
      .filter((line) => line !== "")
      .join("\n");
  const check = (text: string) => index({ "docs/chapter.md": CHAPTER, "docs/notes.md": text });

  it("marks the document, and finds nothing wrong with a quotation that stands in its section", async () => {
    const result = await check(note("At the count maxSilentWindows the carrier is lost."));
    expect(result.diagnostics).toEqual([]);
    expect(result.byPath.get("docs/notes.md")?.frontMatter?.derived).toEqual({ kind: "note" });
    expect(result.byPath.get("docs/chapter.md")?.frontMatter?.derived).toBeUndefined();
    // An elision stands for the words left out.
    expect((await check(note("At the count … is lost."))).diagnostics).toEqual([]);
  });

  it.each([
    ["a word changed", "At the count maxSilentWindows the carrier is found."],
    ["the words in another order", "The carrier is lost at the count maxSilentWindows."],
    [
      "a sentence of another section",
      "After a resumption the shore station sends a RecoveryReport",
    ],
    ["words nothing says", "The carrier is lost after ten seconds."],
  ])("reports a quotation with %s", async (_what, quotation) => {
    const result = await check(note(quotation));
    expect(result.diagnostics).toEqual([
      {
        path: "docs/notes.md",
        code: "quote_not_in_source",
        message: expect.stringContaining(
          "a quotation is not in the section the link under it names, word for word",
        ),
      },
    ]);
  });

  it("reports a block quote that names no source, and a source the pack does not have", async () => {
    const unsourced = await check(
      note(
        "At the count maxSilentWindows the carrier is lost.",
        "> A second line of the quotation.",
      ),
    );
    expect(unsourced.diagnostics).toEqual([
      {
        path: "docs/notes.md",
        code: "quote_without_link",
        message: expect.stringContaining("a block quote has no link to the section quoted"),
      },
    ]);
    const lost = await check(
      note(
        "At the count maxSilentWindows the carrier is lost.",
        undefined,
        "derived:\n  from: [chapter.md, ../gone]\n",
      ),
    );
    expect(lost.diagnostics).toEqual([
      {
        path: "docs/notes.md",
        code: "derived_from_missing",
        message: "derived.from names ../gone, which is no file or folder of the repository",
      },
    ]);
  });

  it("holds a quotation against the whole file when its link names no section, and leaves a document that is not derived alone", async () => {
    const whole = await check(
      note(
        "After a resumption the shore station sends a RecoveryReport",
        "> — [the chapter](chapter.md)",
      ),
    );
    expect(whole.diagnostics).toEqual([]);
    const plain = await check(note("Nothing the chapter says.", undefined, ""));
    expect(plain.diagnostics).toEqual([]);
    expect(plain.byPath.get("docs/notes.md")?.frontMatter?.derived).toBeUndefined();
  });
});

describe("the process the build runs in (ADR-0106)", () => {
  // Eighty documents of some four thousand characters, each with a link to a section: several
  // turns of text, through the documents and through their links.
  const documents = Object.fromEntries(
    Array.from({ length: 80 }, (_, at) => [
      `docs/page-${String(at).padStart(3, "0")}.md`,
      `# Page ${at}\n\nSee [the first page](page-000.md#page-0).\n\n${"How the office runs on a Monday. ".repeat(120)}\n`,
    ]),
  );
  const total = Object.values(documents).reduce((sum, text) => sum + text.length, 0);

  it("gives the process back as it reads, and makes the same index", async () => {
    let pauses = 0;
    const paused = await index(documents, {
      pause: async () => {
        pauses += 1;
      },
    });
    // Once a turn of text through the documents, and again through their links.
    expect(pauses).toBeGreaterThanOrEqual(Math.floor(total / TEXT_PER_TURN));
    const whole = await index(documents);
    expect(paused.entries).toEqual(whole.entries);
    expect(paused.diagnostics).toEqual(whole.diagnostics);
  });

  /** Skills of a few words each, with what a test puts beside each of them. */
  const skillsWith = (count: number, beside: (directory: string) => Record<string, string>) =>
    Object.fromEntries(
      Array.from({ length: count }, (_, at) => `s${String(at).padStart(3, "0")}`).flatMap(
        (name) => [
          [`skills/${name}/SKILL.md`, `---\nname: ${name}\ndescription: Does a thing.\n---\n`],
          ...Object.entries(beside(`skills/${name}`)),
        ],
      ),
    );

  it.each([
    {
      what: "the license files of skills",
      files: skillsWith(24, (directory) => ({
        [`${directory}/LICENSE`]: `The terms of ${directory}.\n${"Do not copy it. ".repeat(3000)}`,
      })),
      // Each license file is read once, and two of them are more than a turn holds.
      turns: 24 / 2,
    },
    {
      what: "the documents skills are served as, with the rules above them",
      files: {
        "SKILLCDN.md": manifest("Keep to the rule of the office. ".repeat(1500)),
        ...skillsWith(24, () => ({})),
      },
      // Each document carries the rules, two of them more than a turn holds, and is made and
      // then listed.
      turns: 24,
    },
    {
      what: "the paths of a tree of many skills",
      files: skillsWith(400, () => ({})),
      // Every path is looked at for every skill, for its license file and for its files.
      turns: Math.floor((2 * 400 * 400) / TEXT_PER_TURN),
    },
  ])("gives the process back through $what, and makes the same index", async ({ files, turns }) => {
    let pauses = 0;
    const paused = await index(files, {
      pause: async () => {
        pauses += 1;
      },
    });
    expect(pauses).toBeGreaterThanOrEqual(turns);
    const whole = await index(files);
    expect(paused.entries).toEqual(whole.entries);
    expect(paused.diagnostics).toEqual(whole.diagnostics);
  });

  it("stops where it gave the process back, when it is told to", async () => {
    const stopping = new AbortController();
    let pauses = 0;
    await expect(
      index(documents, {
        signal: stopping.signal,
        pause: async () => {
          pauses += 1;
          stopping.abort(new Error("stopping"));
        },
      }),
    ).rejects.toThrow("stopping");
    expect(pauses).toBe(1);
  });

  it("lets a timer run while it reads, with nothing passed", async () => {
    let built = false;
    let timerRanFirst: boolean | undefined;
    const timer = new Promise<void>((resolve) => {
      setTimeout(() => {
        timerRanFirst = !built;
        resolve();
      }, 1);
    });
    await index(documents).then(() => {
      built = true;
    });
    await timer;
    expect(timerRanFirst).toBe(true);
  });
});
