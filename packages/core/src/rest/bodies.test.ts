import { describe, expect, it } from "vitest";
import { mount as acme } from "../testing/mounts.js";
import { address, path } from "../testing/parsed.js";
import { renderInstructions } from "../tools/catalog.js";
import type { MountOverview } from "../tools/reads.js";
import type {
  BrowseResult,
  DirectoryResult,
  FileResult,
  FindResult,
  MountSummary,
  SkillResult,
} from "../tools/results.js";
import {
  browseBody,
  directoryBody,
  fileBody,
  findBody,
  listedBody,
  listingBody,
  mountBody,
  rowsCsv,
  skillOutcome,
} from "./bodies.js";
import {
  type RestMount,
  restBrowseSchema,
  restFileSchema,
  restFindSchema,
  restListedSchema,
  restListingSchema,
  restMountSchema,
  restSkillSchema,
} from "./contracts.js";
import {
  addressOfMount,
  browseResultOf,
  catalogStateOf,
  directoryResultOf,
  fileResultOf,
  findResultOf,
  mountSummaryOf,
  skillResultOf,
} from "./results.js";

// Every body the API answers with reads back as the result it was built from, so that a
// program on the REST API renders what an MCP client's model is given. The bodies are also
// parsed with the schemas, as a client parses them.

/** The body of a browse, once it has parsed as itself and read back as its result. */
function browseThereAndBack(result: BrowseResult) {
  const body = browseBody({ status: "ready", result });
  expect(restBrowseSchema.parse(body)).toEqual(body);
  if (body.status !== "ready") throw new Error("not ready");
  expect(browseResultOf(body, mount)).toEqual(result);
  return body;
}

/** The body of a search or a listing, once it has parsed as itself and read back as its result. */
function findThereAndBack(result: FindResult) {
  const body = findBody({ status: "ready", result });
  expect(restFindSchema.parse(body)).toEqual(body);
  if (body.status !== "ready") throw new Error("not ready");
  expect(findResultOf(body, mount)).toEqual(result);
  return body;
}

/** A body as another server could send it: with `to` wherever it says `from`. */
const swapped = <T>(body: T, from: string, to: string): T =>
  JSON.parse(JSON.stringify(body).replaceAll(from, to)) as T;

const COMMIT = acme.commit;

const mount: MountSummary = {
  ...acme,
  repository: "Acme/Skills",
  host: "gh",
  verified: false,
};

const overview: MountOverview = {
  overview: { path: path("README.md"), title: "Skills", description: "What we do." },
  groups: [
    {
      kind: "directory",
      path: path("marketing"),
      name: "Marketing",
      description: null,
      skillCount: 1,
      documentCount: 0,
      size: null,
      manifestPath: null,
      language: null,
      browsePath: path("marketing"),
    },
  ],
  groupCount: 61,
  mount,
  manifest: {
    path: path("SKILLCDN.md"),
    name: "Acme skills",
    description: "The skills of Acme.",
    language: "en",
    image: undefined,
    translations: { ko: { name: "에이크미 스킬", description: undefined } },
    rules: "Be brief.",
  },
  license: { kind: "permissive", name: "MIT", source: path("LICENSE") },
  skillCount: 1,
  documentCount: 1,
  skills: [
    {
      name: "ads",
      directory: path("marketing/ads"),
      description: "Writes ads.",
      warnings: [],
      translations: { ko: { title: "광고", description: "광고를 씁니다." } },
    },
  ],
  documents: [
    {
      kind: "document",
      path: path("docs/guide.md"),
      title: "Guide",
      summary: undefined,
      skillDirectory: undefined,
    },
  ],
  diagnostics: [{ path: path("broken/SKILL.md"), code: "invalid_front_matter", message: "x" }],
};

const restMount = mountBody(
  {
    address: address("/gh/Acme/Skills@main"),
    repository: {
      host: "gh",
      owner: "Acme",
      name: "Skills",
      defaultBranch: "main",
      description: "Acme's skills",
      avatar: "https://avatars.example/acme",
      visibility: "public",
    },
    commit: COMMIT,
    verified: false,
    image: (manifest) => (manifest === undefined ? null : "https://pictures.example/acme"),
  },
  { status: "ready", overview },
);

/** What is known of a mount beside its index, where a test is about the index. */
const facts = {
  address: address("/gh/acme/skills"),
  repository: restMount.repository,
  commit: COMMIT,
  verified: true,
  image: () => null,
};

describe("the mounts body", () => {
  it("parses with the schema and reads back as the summary and the catalog of the address", () => {
    expect(restMountSchema.parse(restMount)).toEqual(restMount);
    expect(restMount.image).toBe("https://pictures.example/acme");
    expect(mountSummaryOf(restMount)).toEqual({ ...mount, visibility: "public" });
    const state = catalogStateOf(restMount);
    expect(state.status).toBe("ready");
    if (state.status !== "ready") return;
    expect(state.catalog.manifest).toEqual({
      name: "Acme skills",
      description: "The skills of Acme.",
      path: path("SKILLCDN.md"),
      language: "en",
    });
    expect(state.catalog.skills).toEqual([
      { name: "ads", directory: path("marketing/ads"), description: "Writes ads." },
    ]);
    expect(state.catalog.groups).toEqual(overview.groups);
    // The count of the folders travels with the first of them, for the line that says how many
    // the instructions do not list (ADR-0112).
    expect(state.catalog.groupCount).toBe(61);
    expect(renderInstructions(state)).toContain("\n60 more folders are not listed here.\n");
    expect(state.catalog.diagnostics).toEqual(overview.diagnostics);
    expect(renderInstructions(state)).toContain("Acme skills: The skills of Acme.");
  });

  it("drops what names no path, and takes the address from the repository where it is none", () => {
    const readBack = (body: RestMount) => {
      const state = catalogStateOf(body);
      if (state.status !== "ready") throw new Error("not ready");
      return state.catalog;
    };
    expect(readBack(swapped(restMount, "marketing/ads", "../ads")).skills).toEqual([]);
    expect(readBack(swapped(restMount, '"marketing"', '"/marketing"')).groups).toEqual([]);
    expect(readBack(swapped(restMount, "broken/SKILL.md", "../SKILL.md")).diagnostics).toEqual([]);
    const nameless = readBack(swapped(restMount, "SKILLCDN.md", "../SKILLCDN.md")).manifest;
    expect(nameless).toMatchObject({ name: "Acme skills", path: undefined });
    const builtFor = (host: "gh" | "local") =>
      addressOfMount({
        ...restMount,
        repository: { ...restMount.repository, host, owner: "Acme", name: "Skills" },
        address: "nowhere",
      });
    // Spelled as an address of the host is: a directory is found by its name as written.
    expect(builtFor("local")).toMatchObject({ host: "local", owner: "Acme", repo: "Skills" });
    expect(builtFor("gh")).toMatchObject({
      host: "gh",
      owner: "acme",
      repo: "skills",
      ref: { kind: "name", name: "main" },
      path: "",
    });
  });

  it("carries where the manifest says the pack is listed, as written, and none of it into a catalog (ADR-0209)", () => {
    const manifest = overview.manifest;
    if (manifest === undefined) throw new Error("the overview has a manifest");
    const listings = ["https://directory.example/connectors/acme", "https://apps.example/a?b=1"];
    const bodyOf = (named: readonly string[] | undefined) =>
      mountBody(facts, {
        status: "ready",
        overview: { ...overview, manifest: { ...manifest, listings: named } },
      });
    const manifestOf = (body: RestMount) =>
      body.index.status === "ready" ? body.index.manifest : undefined;
    const listed = bodyOf(listings);
    expect(restMountSchema.parse(listed)).toEqual(listed);
    expect(manifestOf(listed)?.listings).toEqual(listings);
    // A manifest that names none says nothing, as one that names no page to start at.
    for (const none of [undefined, []]) {
      expect(manifestOf(bodyOf(none))).not.toHaveProperty("listings");
    }
    // What a client is told on connect is made from the same answer, and is the same without.
    expect(catalogStateOf(listed)).toEqual(catalogStateOf(bodyOf(undefined)));
  });

  it("says that the index is not ready, and reads that back", () => {
    const indexing = mountBody(facts, { status: "indexing" });
    expect(indexing.index).toEqual({ status: "indexing" });
    expect(indexing.image).toBeNull();
    expect(mountSummaryOf(indexing)).toMatchObject({
      truncated: false,
      verified: true,
      ref: undefined,
    });
    expect(catalogStateOf(indexing)).toEqual({
      status: "indexing",
      mount: mountSummaryOf(indexing),
      description: "Acme's skills",
    });
  });

  it("names the commit the index was read from, with the newest beside it when that is another (ADR-0068)", () => {
    const served = "fedcba9876543210fedcba9876543210fedcba98";
    const failed = mountBody(facts, {
      status: "ready",
      overview: {
        ...overview,
        mount: {
          ...mount,
          commit: served,
          newest: { commit: COMMIT, status: "failed", errorCode: "indexer.failed" },
        },
      },
    });
    expect(restMountSchema.parse(failed)).toEqual(failed);
    expect(failed.commit).toBe(served);
    expect(failed.newest).toEqual({
      commit: COMMIT,
      status: "failed",
      errorCode: "indexer.failed",
    });
    expect(mountSummaryOf(failed)).toMatchObject({
      commit: served,
      newest: { commit: COMMIT, status: "failed", errorCode: "indexer.failed" },
    });
    expect(renderInstructions(catalogStateOf(failed))).toContain(
      `(commit ${served.slice(0, 7)}; newest ${COMMIT.slice(0, 7)} failed (indexer.failed))`,
    );
    // Being indexed, there is no error code: the API says null, the summary leaves it out.
    const indexing = mountBody(facts, {
      status: "ready",
      overview: {
        ...overview,
        mount: { ...mount, commit: served, newest: { commit: COMMIT, status: "indexing" } },
      },
    });
    expect(indexing.newest).toEqual({ commit: COMMIT, status: "indexing", errorCode: null });
    expect(mountSummaryOf(indexing).newest).toEqual({ commit: COMMIT, status: "indexing" });
    expect(restMount.newest).toBeNull();
  });

  it("says how the mount is searched: by words alone unless the overview says otherwise", () => {
    const searchOf = (body: RestMount) =>
      body.index.status === "ready" ? body.index.search : undefined;
    const readBack = (body: RestMount) => {
      const state = catalogStateOf(body);
      return state.status === "ready" ? state.catalog.search : undefined;
    };
    expect(searchOf(restMount)).toEqual({ meaning: false, embedding: null });
    // Read back, the words answer alone: a catalog made from the body says so too.
    expect(readBack(restMount)).toEqual({ meaning: false, embedding: undefined });

    const search: MountOverview["search"] = {
      meaning: true,
      embedding: { status: "in_progress", embedded: 3, total: 12 },
    };
    const embedding = mountBody(facts, { status: "ready", overview: { ...overview, search } });
    expect(restMountSchema.parse(embedding)).toEqual(embedding);
    expect(searchOf(embedding)).toEqual(search);
    expect(readBack(embedding)).toEqual(search);
    expect(renderInstructions(catalogStateOf(embedding))).toContain("matches words and meaning");
    // Nothing counted: the vectors are there, and that is all that is known.
    const uncounted = mountBody(facts, {
      status: "ready",
      overview: { ...overview, search: { meaning: true, embedding: undefined } },
    });
    expect(searchOf(uncounted)).toEqual({ meaning: true, embedding: null });
    expect(readBack(uncounted)).toEqual({ meaning: true, embedding: undefined });
  });
});

describe("the browse body", () => {
  it("round-trips, with the licensing of a skill entry", () => {
    const body = browseThereAndBack({
      mount,
      path: path("marketing"),
      overview: { path: path("marketing/README.md"), title: "Marketing", description: undefined },
      entries: [
        {
          kind: "skill",
          path: path("marketing/ads/SKILL.md"),
          browsePath: path("marketing/ads"),
          overviewPath: path("marketing/ads/README.md"),
          name: "ads",
          description: "Writes ads.",
          skillCount: 1,
          documentCount: 0,
          size: null,
          manifestPath: "marketing/ads/SKILL.md",
          language: null,
          license: { kind: "restrictive", name: "CC-BY-NC-4.0", source: undefined },
          describedOnly: true,
        },
      ],
      nextCursor: "next",
      diagnostics: [],
    });
    expect(body.commit).toBe(COMMIT);
  });

  it("round-trips the manifest of a folder, the pictures of its entries, and what an outline says of originals and pictures", () => {
    browseThereAndBack({
      mount,
      path: path("docs"),
      manifestPath: path("docs/SKILLCDN.md"),
      entries: [
        {
          kind: "directory",
          path: path("docs/manual"),
          name: null,
          description: null,
          skillCount: 0,
          documentCount: 3,
          imageCount: 2,
          size: null,
          manifestPath: null,
          language: null,
        },
      ],
      nextCursor: undefined,
      diagnostics: [],
    });
    const outlined: BrowseResult = {
      mount,
      path: path("docs/manual/ch3.md"),
      entries: [],
      nextCursor: undefined,
      diagnostics: [],
      outline: {
        path: path("docs/manual/ch3.md"),
        size: 10,
        totalLength: 10,
        headings: [],
        truncated: false,
        sources: [
          {
            text: "sources/a.pdf",
            path: path("docs/manual/sources/a.pdf"),
            url: "https://x/a.pdf",
          },
          { text: "A title" },
        ],
        images: [{ path: path("docs/manual/images/a.png"), alt: "A figure" }],
      },
    };
    browseThereAndBack(outlined);
    browseThereAndBack({
      ...outlined,
      outline: {
        path: path("docs/manual/ch3.md"),
        size: 10,
        totalLength: undefined,
        headings: [],
        truncated: false,
        unavailable: "not_text",
        sourceUrl: "https://x/raw",
        lfs: { size: 12_345 },
      },
    });
  });

  it("round-trips the outline of a file, with the reason there is none (ADR-0063)", () => {
    const result: BrowseResult = {
      mount,
      path: path("docs/billing.md"),
      entries: [],
      nextCursor: "more",
      diagnostics: [],
      outline: {
        path: path("docs/billing.md"),
        size: 2048,
        totalLength: 1990,
        headings: [
          { level: 1, text: "Billing", offset: 0, length: 120 },
          { level: 2, text: "", offset: 120, length: 1870, rows: 12 },
        ],
        truncated: true,
        tables: { count: 1, rows: 12 },
        codeBlocks: 2,
        data: { rows: "https://packs.example/rows", code: "https://packs.example/code" },
      },
    };
    expect(browseThereAndBack(result).outline?.totalLength).toBe(1990);
    const refused = browseThereAndBack({
      ...result,
      nextCursor: undefined,
      outline: {
        path: path("docs/billing.md"),
        size: 2048,
        totalLength: undefined,
        headings: [],
        truncated: false,
        unavailable: "described_only",
        license: { kind: "restrictive", name: "CC-BY-NC-4.0", source: path("LICENSE") },
        sourceUrl: "https://example.test/billing.md",
      },
    });
    expect(refused.outline?.totalLength).toBeNull();
  });

  it("drops an entry whose path is not one, and a folder whose path is not one", () => {
    const hostile = restBrowseSchema.parse({
      status: "ready",
      commit: COMMIT,
      path: "",
      entries: [
        {
          kind: "file",
          path: "../x",
          name: null,
          description: null,
          skillCount: 0,
          documentCount: 0,
          size: 1,
          manifestPath: null,
          language: null,
        },
      ],
      nextCursor: null,
    });
    if (hostile.status !== "ready") throw new Error("not ready");
    expect(browseResultOf(hostile, mount)?.entries).toEqual([]);
    expect(browseResultOf({ ...hostile, path: "/abs" }, mount)).toBeUndefined();
  });

  it("drops an outline whose path is not one", () => {
    const hostile = restBrowseSchema.parse({
      status: "ready",
      commit: COMMIT,
      path: "docs",
      entries: [],
      outline: { path: "../x", size: 1, totalLength: 1, headings: [], truncated: false },
      nextCursor: null,
    });
    if (hostile.status !== "ready") throw new Error("not ready");
    expect(browseResultOf(hostile, mount)?.outline).toBeUndefined();
  });
});

describe("the find body", () => {
  it("round-trips a listing and a search", () => {
    findThereAndBack({
      mount,
      query: undefined,
      path: path(""),
      items: [
        {
          kind: "skill",
          path: path("marketing/ads/SKILL.md"),
          name: "ads",
          directory: path("marketing/ads"),
          description: "Writes ads.",
          files: [],
          moreFiles: 0,
          translations: {},
        },
        {
          kind: "document",
          path: path("docs/guide.md"),
          title: "Guide",
          summary: "How to.",
          skillDirectory: undefined,
        },
      ],
      totals: { skills: 1, documents: 1 },
      diagnostics: [],
      nextCursor: undefined,
    });
    findThereAndBack({
      mount,
      query: "ads",
      path: path("marketing"),
      items: [
        {
          kind: "skill",
          path: path("marketing/ads/SKILL.md"),
          name: "ads",
          directory: path("marketing/ads"),
          description: "Writes ads.",
          files: [{ path: path("marketing/ads/guide.md"), title: "Guide", summary: undefined }],
          moreFiles: 2,
          translations: { ko: { title: "광고", description: undefined } },
          license: { kind: "permissive", name: "MIT", source: path("LICENSE") },
          describedOnly: true,
          match: { strength: "close", by: ["words"], words: 1 },
        },
      ],
      totals: undefined,
      diagnostics: [],
      nextCursor: "more",
      ranking: { meaning: true, reranked: false, embedding: { embedded: 3, total: 12 } },
    });
  });

  it("drops a result whose path is not one, and keeps the others", () => {
    const body = findBody({
      status: "ready",
      result: {
        mount,
        query: "ads",
        path: path("folder"),
        items: [
          {
            kind: "skill",
            path: path("marketing/ads/SKILL.md"),
            name: "ads",
            directory: path("marketing/ads"),
            description: "Writes ads.",
            files: [{ path: path("notes/ads.md"), title: "Notes", summary: undefined }],
            moreFiles: 0,
            translations: {},
          },
          {
            kind: "document",
            path: path("docs/guide.md"),
            title: "Guide",
            summary: undefined,
            skillDirectory: undefined,
          },
        ],
        totals: undefined,
        diagnostics: [],
        nextCursor: undefined,
      },
    });
    if (body.status !== "ready") throw new Error("not ready");
    const readBack = (from: string, to: string) => findResultOf(swapped(body, from, to), mount);
    const kinds = (result: FindResult) => result.items.map((item) => item.kind);
    expect(kinds(readBack("docs/", "../docs/"))).toEqual(["skill"]);
    expect(kinds(readBack("marketing/", "/marketing/"))).toEqual(["document"]);
    expect(readBack("notes/", "../notes/").items[0]).toMatchObject({ name: "ads", files: [] });
    expect(readBack("folder", "../folder")).not.toHaveProperty("path");
  });

  it("round-trips the sections of a document result (ADR-0063)", () => {
    const body = findThereAndBack({
      mount,
      query: "discount",
      path: path(""),
      items: [
        {
          kind: "document",
          path: path("docs/billing.md"),
          title: "Billing",
          summary: "How a workspace is charged.",
          skillDirectory: undefined,
          sections: [
            {
              heading: ["Billing", "Discounts"],
              offset: 620,
              length: 1370,
              excerpt: "Volume discounts apply from ten seats.",
            },
            { heading: [], offset: 0, length: 40, excerpt: undefined },
          ],
        },
      ],
      totals: undefined,
      diagnostics: [],
      nextCursor: undefined,
    });
    const item = body.items[0];
    if (item?.kind !== "document") throw new Error("not a document");
    expect(item.sections?.[1]?.excerpt).toBeNull();
  });

  it("leaves a result without sections as it was", () => {
    const earlier = restFindSchema.parse({
      status: "ready",
      query: "x",
      items: [
        { kind: "document", path: "docs/a.md", title: null, summary: null, skillDirectory: null },
      ],
      totals: null,
    });
    if (earlier.status !== "ready") throw new Error("not ready");
    const read = findResultOf(earlier, mount);
    const [item] = read.items;
    expect(item?.kind === "document" && "sections" in item).toBe(false);
    // It names no commit either: it is of the commit the address was read at.
    expect(read.mount).toEqual(mount);
  });

  it("round-trips the marks of a map of a folder and of a document made from others", () => {
    findThereAndBack({
      mount,
      query: "items",
      path: path(""),
      items: [
        {
          kind: "document",
          path: path("docs/README.md"),
          title: "The manual",
          summary: undefined,
          skillDirectory: undefined,
          overview: true,
        },
        {
          kind: "document",
          path: path("docs/summary.md"),
          title: "The manual in short",
          summary: undefined,
          skillDirectory: undefined,
          derived: true,
        },
      ],
      nextCursor: undefined,
      totals: undefined,
      diagnostics: [],
    });
  });
});

describe("the skills body", () => {
  const skill: SkillResult = {
    mount,
    path: path("marketing/ads/SKILL.md"),
    ruleChain: [{ path: path("SKILLCDN.md"), body: "Be brief.", truncated: false }],
    references: [
      {
        source: "marketing/ads/SKILL.md",
        href: "./guide.md",
        path: "marketing/ads/guide.md",
        status: "available",
      },
    ],
    packReferences: [{ href: "/gh/acme/tone/tone.md", pack: "/gh/acme/tone", path: "tone.md" }],
    tableHead: "| Size | Price |\n|---|---|",
    pagesLeft: 1,
    complete: false,
    nextCursor: "page2",
    name: "ads",
    directory: path("marketing/ads"),
    description: "Writes ads.",
    license: "MIT",
    compatibility: undefined,
    allowedTools: "Bash",
    metadata: { author: "acme" },
    body: "# Ads\n",
    files: [path("marketing/ads/guide.md")],
    filesTruncated: false,
    oversized: [{ path: "marketing/ads/big.pdf", size: 9_000_000, sourceUrl: "https://x/big.pdf" }],
    included: [{ path: path("marketing/ads/guide.md"), content: "Guide", truncated: true }],
    warnings: ["w"],
    rules: { path: path("SKILLCDN.md"), body: "Be brief.", truncated: false },
    translations: { ko: { title: "광고", description: "광고를 씁니다." } },
    serving: {
      license: { kind: "permissive", name: "MIT", source: path("LICENSE") },
      full: true,
      sourceUrl: "https://github.com/acme/skills/blob/x/marketing/ads/SKILL.md",
    },
  };

  it("round-trips a found skill, naming its commit", () => {
    const outcome = skillOutcome({ status: "ready", lookup: { kind: "found", skill } });
    if (!("body" in outcome)) throw new Error("not a body");
    expect(restSkillSchema.parse(outcome.body)).toEqual(outcome.body);
    if (outcome.body.status !== "ready") throw new Error("not ready");
    expect(outcome.body.commit).toBe(COMMIT);
    expect(skillResultOf(outcome.body, mount)).toEqual(skill);
  });

  it("drops the files whose path is not one, and a skill whose folder is not one", () => {
    const outcome = skillOutcome({ status: "ready", lookup: { kind: "found", skill } });
    if (!("body" in outcome) || outcome.body.status !== "ready") throw new Error("not ready");
    const { body } = outcome;
    const readBack = (from: string, to: string) => skillResultOf(swapped(body, from, to), mount);
    expect(readBack("marketing/ads/guide.md", "../guide.md")).toMatchObject({
      files: [],
      included: [],
    });
    // The rules stand; where they are from is not known.
    expect(readBack("SKILLCDN.md", "/SKILLCDN.md")?.rules).toEqual({
      path: undefined,
      body: "Be brief.",
      truncated: false,
    });
    expect(readBack('"marketing/ads"', '"../ads"')).toBeUndefined();
  });

  it("names the commit a result was read at, when it differs from the summary's", () => {
    const outcome = skillOutcome({ status: "ready", lookup: { kind: "found", skill } });
    if (!("body" in outcome) || outcome.body.status !== "ready") throw new Error("not ready");
    const later = { ...mount, commit: "f".repeat(40) };
    expect(skillResultOf(outcome.body, later)?.mount.commit).toBe(COMMIT);
  });

  it("answers a failure with its status for what was not found", () => {
    expect(
      skillOutcome({
        status: "ready",
        lookup: { kind: "ambiguous", directories: ["a", "b"] },
      }),
    ).toEqual({
      failure: {
        status: 409,
        code: "skill.ambiguous",
        message: "Several skills share that name. Ask for a directory.",
        directories: ["a", "b"],
      },
    });
    // A skill that is there and cannot be read now is no missing one: asked again, it may be had.
    expect(skillOutcome({ status: "ready", lookup: { kind: "unavailable" } })).toMatchObject({
      failure: { status: 503, code: "skill.unavailable" },
    });
    expect(
      skillOutcome({
        status: "ready",
        lookup: { kind: "not_found", available: ["ads"], diagnostics: [] },
      }),
    ).toEqual({
      failure: {
        status: 404,
        code: "skill.not_found",
        message: "No skill at that SKILL.md path in this mount.",
      },
    });
    expect(skillOutcome({ status: "failed", errorCode: "boom" })).toEqual({
      body: { status: "failed", errorCode: "boom" },
    });
  });
});

describe("the files body", () => {
  it("round-trips a page of a file and a folder", () => {
    const file: FileResult = {
      mount,
      path: path("docs/guide.md"),
      content: "# Guide",
      offset: 0,
      nextOffset: 7,
      totalLength: 100,
      references: [{ href: "./a.md", path: "docs/a.md", status: "missing" }],
      packReferences: [{ href: "/gh/acme/tone/a.md", pack: "/gh/acme/tone", path: "a.md" }],
      sources: [
        { text: "sources/guide.pdf", path: path("docs/sources/guide.pdf"), url: "https://x/g.pdf" },
        { text: "The guide, third edition" },
      ],
    };
    const page = fileBody(file);
    expect(restFileSchema.parse(page)).toEqual(page);
    if (page.kind !== "file") throw new Error("not a file");
    expect(page.commit).toBe(COMMIT);
    expect(fileResultOf(page, mount)).toEqual(file);
    // A source whose path is not one keeps its words; a file whose path is not one is none.
    const [source] = fileResultOf(swapped(page, "docs/sources/", "../"), mount)?.sources ?? [];
    expect(source).toEqual({ text: "sources/guide.pdf", url: "https://x/g.pdf" });
    expect(fileResultOf({ ...page, path: "../guide.md" }, mount)).toBeUndefined();

    const directory: DirectoryResult = {
      mount,
      path: path("docs"),
      entries: [
        { path: path("docs/sub"), kind: "directory", size: undefined },
        { path: path("docs/guide.md"), kind: "file", size: 100 },
      ],
      truncated: false,
    };
    const listing = directoryBody(directory);
    expect(restFileSchema.parse(listing)).toEqual(listing);
    if (listing.kind !== "directory") throw new Error("not a directory");
    expect(directoryResultOf(listing, mount)).toEqual(directory);
    expect(directoryResultOf(swapped(listing, "docs/sub", "../sub"), mount)?.entries).toEqual([
      directory.entries[1],
    ]);
    expect(directoryResultOf({ ...listing, path: "/docs" }, mount)).toBeUndefined();
  });
});

describe("the rows of tables as one CSV (ADR-0080)", () => {
  it("puts each cell under the name of its own table's column, whatever columns the others have", () => {
    const csv = rowsCsv([
      { path: "a.md", heading: ["Fees", "Late"], columns: ["Code", "Fee"], rows: [["A", "1"]] },
      { path: "b.md", heading: [], columns: ["Fee", "Note"], rows: [["2", "x, y"], ["3"]] },
      // A name a table has twice keeps its first cell.
      { path: "c.md", heading: [], columns: ["Code", "Code"], rows: [["C", "D"]] },
    ]);
    expect(csv.split("\r\n")).toEqual([
      "path,heading,Code,Fee,Note",
      "a.md,Fees > Late,A,1,",
      'b.md,,,2,"x, y"',
      "b.md,,,3,",
      "c.md,,C,,",
      "",
    ]);
  });
});

describe("the listing body", () => {
  const SKILL_URI = "skill://gh/acme/skills/marketing/ads/SKILL.md";
  const NOTE_URI = "skill://gh/acme/skills/marketing/ads/references/tone.md";
  const digestOf = (letter: string) => `sha256:${letter.repeat(64)}`;
  const entry = {
    uri: SKILL_URI,
    frontmatter: { name: "ads", description: "Writes ad copy.", metadata: { version: "2" } },
    resources: [
      { uri: SKILL_URI, digest: digestOf("a"), size: 120 },
      { uri: NOTE_URI, digest: digestOf("b"), size: 40 },
    ],
  };

  it("parses a page of listed skills with the schema, and names the commit it was read from", () => {
    const page = listingBody({
      status: "ready",
      result: { skills: [entry], nextCursor: "next", total: 7, mount },
    });
    expect(restListingSchema.parse(page)).toEqual(page);
    expect(page).toMatchObject({ status: "ready", commit: COMMIT, nextCursor: "next", total: 7 });
    expect(listingBody({ status: "indexing" })).toEqual({ status: "indexing" });
  });

  it("answers a skill with its document, a file with its text or bytes, and a directory with its entries", () => {
    const skill = listedBody(COMMIT, {
      kind: "skill",
      skill: entry,
      document: "---\nname: ads\n---\n# Ads\n",
      digest: digestOf("a"),
    });
    expect(restListedSchema.parse(skill)).toEqual(skill);
    expect(skill).toMatchObject({ status: "ready", commit: COMMIT, item: { kind: "skill" } });

    const file = listedBody(COMMIT, {
      kind: "file",
      resource: {
        uri: NOTE_URI,
        mimeType: "text/markdown",
        text: "# Tone\n",
        digest: digestOf("b"),
      },
    });
    expect(restListedSchema.parse(file)).toEqual(file);
    if (file.status !== "ready" || file.item.kind !== "file") throw new Error("not a file");
    expect(file.item.blob).toBeNull();
    expect(file.item.text).toBe("# Tone\n");

    const picture = listedBody(COMMIT, {
      kind: "file",
      resource: {
        uri: "skill://gh/acme/skills/marketing/ads/a.png",
        mimeType: "image/png",
        blob: "iVBORw0KGgo=",
        digest: digestOf("c"),
      },
    });
    expect(restListedSchema.parse(picture)).toEqual(picture);
    if (picture.status !== "ready" || picture.item.kind !== "file") throw new Error("not a file");
    expect(picture.item.text).toBeNull();

    const directory = listedBody(COMMIT, {
      kind: "directory",
      uri: "skill://gh/acme/skills/marketing/ads",
      entries: [{ uri: SKILL_URI, name: "SKILL.md", mimeType: "text/markdown" }],
    });
    expect(restListedSchema.parse(directory)).toEqual(directory);
    if (directory.status !== "ready" || directory.item.kind !== "directory") {
      throw new Error("not a directory");
    }
    expect(directory.item.resources).toHaveLength(1);
  });
});
