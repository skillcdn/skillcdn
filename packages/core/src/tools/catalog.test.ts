import { describe, expect, it } from "vitest";
import { parseRepoPath, type RepoPath } from "../repo-path.js";
import {
  catalogGroups,
  describeFindTool,
  FIND_DESCRIPTION_MAX_LENGTH,
  fitInstructions,
  INSTRUCTIONS_MAX_LENGTH,
  type MountCatalog,
  renderInstructions,
} from "./catalog.js";
import { MCP_TOOL_WORDS } from "./render.js";
import type { BrowseEntry, MountSummary } from "./results.js";

function path(value: string): RepoPath {
  const parsed = parseRepoPath(value);
  if (!parsed.ok) throw new Error(value);
  return parsed.value;
}
const mount: MountSummary = {
  repository: "acme/skills",
  ref: "main",
  commit: "0123456789abcdef0123456789abcdef01234567",
  path: path(""),
  verified: true,
  truncated: false,
  skillUri: "skill://gh/acme/skills",
};
const base: MountCatalog = {
  mount,
  manifest: undefined,
  skills: [],
  skillCount: 0,
  documentCount: 0,
  diagnostics: [],
};
const folder = (value: string): BrowseEntry => ({
  kind: "directory",
  path: path(value),
  name: "Team skills",
  description: "Use for releases and incidents.",
  skillCount: 128,
  documentCount: 2,
  size: null,
  manifestPath: `${value}/SKILLCDN.md`,
  language: "en",
});
/** A folder of skills that says nothing of itself: a row of the overview, and no kind of work. */
const silent = (value: string): BrowseEntry => ({ ...folder(value), description: null });
/** A folder of documents: a row of the overview whatever it says of itself. */
const pages = (value: string): BrowseEntry => ({ ...folder(value), skillCount: 0 });
/** How a long skill is read to its end, as a page of it says: no field of a result is named. */
const LONG_SKILL =
  "a long skill comes in pages: continue as each page says until one says the skill is complete, before applying it";
const LONG_SKILL_IN_PARTS =
  "a long skill comes in parts, each ending with the command that prints the next: read every part before applying it";
describe("repository instructions", () => {
  it("introduces repositories without a manifest using README metadata and an optional read", () => {
    const text = renderInstructions({
      status: "ready",
      catalog: {
        ...base,
        description: "Host fallback.",
        overview: {
          path: path("README.md"),
          title: "Cloud skills",
          description: "Automate cloud workloads.",
        },
      },
    });
    expect(text).toContain("Cloud skills: Automate cloud workloads.");
    expect(text).toContain("Optional overview: read_repo_file README.md.");
    expect(text).not.toContain("Host fallback");
    expect(text).not.toContain("applicable rules");
    expect(text.length).toBeLessThanOrEqual(INSTRUCTIONS_MAX_LENGTH);
    expect(
      describeFindTool({ status: "ready", catalog: { ...base, description: "Host fallback." } }),
    ).toContain("Host fallback.");
  });

  it("prefers explicit manifest metadata while keeping README readable", () => {
    const catalog: MountCatalog = {
      ...base,
      description: "Host fallback.",
      overview: { path: path("README.md"), title: "README title", description: "README summary." },
      manifest: {
        name: "Author title",
        description: "Author description.",
        path: path("SKILLCDN.md"),
        language: undefined,
        hasRules: true,
      },
    };
    const text = renderInstructions({ status: "ready", catalog });
    expect(text).toContain("Author title: Author description.");
    expect(text).toContain("read_repo_file README.md");
    // The manifest is in no folder listing: the model is told where the pack's metadata is.
    expect(text).toContain(
      "Manifest: read_repo_file SKILLCDN.md for the pack's metadata and rules.",
    );
    expect(text).not.toContain("README summary");
    expect(describeFindTool({ status: "ready", catalog })).toContain("Author description.");
  });

  it("tells a client of the page the pack starts at, in the place of the README (ADR-0119)", () => {
    const catalog: MountCatalog = {
      ...base,
      overview: { path: path("README.md"), title: "README title", description: "README summary." },
      manifest: {
        name: "Author title",
        description: "Author description.",
        path: path("SKILLCDN.md"),
        language: undefined,
        hasRules: true,
        start: path("docs/pack/finding-a-skill.md"),
      },
    };
    const text = renderInstructions({ status: "ready", catalog });
    expect(text).toContain(
      "Start here, before a task: read_repo_file docs/pack/finding-a-skill.md.\nManifest: read_repo_file SKILLCDN.md",
    );
    // The README is for the people who open the repository: one line names where to begin.
    expect(text).not.toContain("Optional overview");
    // Without the field, the instructions are what they were.
    const plain: MountCatalog = {
      ...catalog,
      manifest: {
        name: "Author title",
        description: "Author description.",
        path: path("SKILLCDN.md"),
        language: undefined,
      },
    };
    expect(renderInstructions({ status: "ready", catalog: plain })).toContain(
      "Optional overview: read_repo_file README.md.\nManifest: read_repo_file SKILLCDN.md",
    );
    // A client is told of a long skill what a page of it shows, the call it ends with and the
    // page that says the skill is complete, and of no field a text result does not have; a
    // reader of a command of its parts and the command each ends with.
    expect(renderInstructions({ status: "ready", catalog: plain })).toContain(
      `load_skill loads an exact SKILL.md path; ${LONG_SKILL}.`,
    );
    expect(renderInstructions({ status: "ready", catalog: plain })).not.toContain("nextCursor");
    const command = renderInstructions(
      { status: "ready", catalog: plain },
      {
        browse: "skillcdn browse",
        search: "skillcdn find",
        load: "skillcdn skill",
        read: "skillcdn file",
        piece: "part",
      },
    );
    expect(command).toContain(
      `skillcdn skill loads an exact SKILL.md path; ${LONG_SKILL_IN_PARTS}.`,
    );
    expect(command).not.toContain("nextCursor");
  });

  it("names no prefix of the skills extension: a host that implements it has the URIs from it", () => {
    const catalog: MountCatalog = {
      ...base,
      groups: [silent("engineering"), pages("docs")],
      skillCount: 128,
      documentCount: 4,
    };
    const text = renderInstructions({ status: "ready", catalog });
    expect(text).not.toContain("skill://");
    expect(text).not.toContain("skills extension");
    // The last line is how the reads are used.
    expect(text.split("\n").at(-1)).toBe(
      `browse_repo explores folders and outlines a file by its headings; search_repo matches original words (usually English) and names the sections that matched. load_skill loads an exact SKILL.md path; ${LONG_SKILL}. read_repo_file reads optional references, or one section by its offset and limit. Paths start at the repository root and stay inside the mount.`,
    );
    for (const status of ["indexing", "failed"] as const) {
      const waiting = renderInstructions({ status, mount });
      expect(waiting).not.toContain("skill://");
      expect(waiting).not.toContain("nextCursor");
      expect(waiting).toContain(`load_skill loads an exact SKILL.md path; ${LONG_SKILL}.`);
    }
  });

  it("names the page to start from, the overview and the manifest by the line that reads each, where the words make one", () => {
    // A reader that runs lines runs what it is told as it stands: the caller makes the line,
    // whole, with its pack, and no full stop follows a line that ends a sentence.
    const words = {
      ...MCP_TOOL_WORDS,
      read: "skillcdn file",
      readFile: (file: string) => `skillcdn file ./pack ${file}`,
    };
    const manifest = {
      name: "Author title",
      description: "Author description.",
      path: path("SKILLCDN.md"),
      language: undefined,
    };
    const overview = { path: path("README.md"), title: "README title", description: "Summary." };
    const started = renderInstructions(
      {
        status: "ready",
        catalog: {
          ...base,
          overview,
          manifest: { ...manifest, hasRules: true, start: path("docs/pack/finding-a-skill.md") },
        },
      },
      words,
    );
    expect(started).toContain(
      "\nStart here, before a task: skillcdn file ./pack docs/pack/finding-a-skill.md\nManifest: skillcdn file ./pack SKILLCDN.md for the pack's metadata and rules.\n",
    );
    const plain = renderInstructions(
      { status: "ready", catalog: { ...base, overview, manifest } },
      words,
    );
    expect(plain).toContain(
      "\nOptional overview: skillcdn file ./pack README.md\nManifest: skillcdn file ./pack SKILLCDN.md for the pack's metadata and rules.\n",
    );
  });

  it("says once, on connect, that another commit's index is served and why (ADR-0068)", () => {
    const newest = "fedcba9876543210fedcba9876543210fedcba98";
    const indexing = renderInstructions({
      status: "ready",
      catalog: { ...base, mount: { ...mount, newest: { commit: newest, status: "indexing" } } },
    });
    expect(indexing).toContain("(commit 0123456; newest fedcba9 indexing)");
    expect(indexing).toContain(
      "The newest commit of this ref, fedcba9, is being indexed; until it is ready, what is served is the last indexed commit, 0123456.",
    );
    const failed = renderInstructions({
      status: "ready",
      catalog: {
        ...base,
        mount: {
          ...mount,
          newest: { commit: newest, status: "failed", errorCode: "indexer.failed" },
        },
      },
    });
    expect(failed).toContain("(commit 0123456; newest fedcba9 failed (indexer.failed))");
    expect(failed).toContain("could not be indexed (indexer.failed) and is retried");
    const rebuilt = renderInstructions({
      status: "ready",
      catalog: {
        ...base,
        mount: { ...mount, newest: { commit: mount.commit, status: "indexing" } },
      },
    });
    expect(rebuilt).toContain("(commit 0123456; being reindexed)");
    expect(rebuilt).toContain("is being rebuilt under newer reading rules");
    expect(renderInstructions({ status: "ready", catalog: base })).not.toContain("newest");
  });

  it("introduces real folders without loading their skills or rules", () => {
    const text = renderInstructions({
      status: "ready",
      catalog: {
        ...base,
        // A folder of skills that says nothing of itself and a folder of pages: rows, since no
        // folder says what its skills are for.
        groups: [silent("engineering"), pages("handbook")],
        skillCount: 128,
        manifest: {
          name: "Company skills",
          description: "Shared expertise.",
          path: path("SKILLCDN.md"),
          hasRules: true,
          language: "en",
        },
      },
    });
    expect(text).toContain(
      "Company skills: Shared expertise. Skills and documents from acme/skills@main (commit 0123456). 128 skills, 0 documents.",
    );
    expect(text).toContain("\nengineering/: Team skills. 128 skills, 2 documents\n");
    expect(text).toContain(
      "\nhandbook/: Team skills. Use for releases and incidents. 2 documents\n",
    );
    expect(text).toContain("Manifest: read_repo_file SKILLCDN.md");
    expect(text).toContain("load_skill");
    expect(text).toContain("until one says the skill is complete");
    expect(text).toContain("repository root");
  });

  it("introduces only the folders with something discoverable, and says what that is", () => {
    const text = renderInstructions({
      status: "ready",
      catalog: {
        ...base,
        groups: [
          { ...folder(".claude"), name: null, description: null, skillCount: 0, documentCount: 0 },
          { ...folder("docs"), name: null, description: null, skillCount: 0, documentCount: 20 },
          { ...folder("plugin"), name: null, description: null, skillCount: 1, documentCount: 0 },
        ],
        skillCount: 1,
        documentCount: 20,
      },
    });
    expect(text).not.toContain(".claude/");
    expect(text).toContain("docs/: 20 documents\n");
    expect(text).toContain("plugin/: 1 skill\n");
  });
  it("introduces a skill at the mounted directory itself, with or without folders beside it", () => {
    const root = { name: "release", directory: path(""), description: "Cut a release." };
    const alone = renderInstructions({
      status: "ready",
      catalog: { ...base, groups: [], skills: [root], skillCount: 1 },
    });
    expect(alone).toContain("SKILL.md: Cut a release.");

    const beside = renderInstructions({
      status: "ready",
      catalog: {
        ...base,
        groups: [silent("extras")],
        skills: [root, { name: "more", directory: path("extras/more"), description: "More." }],
        skillCount: 2,
      },
    });
    expect(beside).toContain("SKILL.md: Cut a release.");
    expect(beside).toContain("extras/: Team skills.");
    expect(beside).not.toContain("extras/more/SKILL.md");
  });

  it("always preserves discovery instructions within the budget, even for long paths", () => {
    const text = renderInstructions({
      status: "ready",
      catalog: {
        ...base,
        groups: Array.from({ length: 300 }, (_, index) =>
          silent(`skills/${index}/${"x".repeat(900)}`),
        ),
        skillCount: 30000,
        manifest: {
          name: "x".repeat(100),
          description: "x".repeat(1024),
          path: path("SKILLCDN.md"),
          hasRules: true,
          language: "ko",
        },
        diagnostics: Array.from({ length: 50 }, (_, index) => ({
          path: path(`skills/${index}/${"x".repeat(900)}/SKILL.md`),
          code: "unavailable",
          message: "Missing body",
        })),
      },
    });
    expect(text.length).toBeLessThanOrEqual(INSTRUCTIONS_MAX_LENGTH);
    expect(text).toContain("browse_repo returns the full folder contents");
    expect(text).toContain("until one says the skill is complete");
    expect(text).toContain("Written in ko");
    // Not one path fits: the text says so instead of reading as a pack without folders.
    expect(text).toContain("\n300 folders are not listed here.\n");
  });

  describe("folders that do not fit whole (ADR-0112)", () => {
    const areas = (count: number, description: string | null): BrowseEntry[] =>
      // Folders of pages: a folder of skills that describes itself is a kind of work, and a
      // mount that has one says its kinds in the place of these rows.
      Array.from({ length: count }, (_, index) => ({
        ...pages(`area-${String(index).padStart(3, "0")}`),
        description,
      }));
    const told = (groups: BrowseEntry[]) =>
      fitInstructions({ status: "ready", catalog: { ...base, groups, skillCount: 128 } });
    const long = `${"Releases, incidents and the reviews after them. ".repeat(3)}End.`;

    it("says them whole while there is room, and says so", () => {
      const fit = told(areas(6, long));
      expect(fit).toMatchObject({ rows: 6, listed: 6, shortened: false });
      expect(fit.text).toContain(`area-005/: Team skills. ${long.slice(0, 99)}… 2 documents`);
    });

    it("cuts the descriptions alike, so that every folder keeps its line", () => {
      const groups = [...areas(12, long), { ...pages("brief"), description: "Short and whole." }];
      const fit = told(groups);
      expect(fit).toMatchObject({ rows: 13, listed: 13, shortened: true });
      expect(fit.text.length).toBeLessThanOrEqual(INSTRUCTIONS_MAX_LENGTH);
      const lines = fit.text.split("\n").filter((line) => line.startsWith("area-"));
      expect(lines).toHaveLength(12);
      // One length for all of them, shorter than a description is with room, and the counts stay.
      expect(new Set(lines.map((line) => line.length)).size).toBe(1);
      expect(lines[0]).toMatch(/^area-000\/: Team skills\. Releases, .+… 2 documents$/);
      expect(lines[0]?.length).toBeLessThan(`area-000/: Team skills. ${long}`.length);
      expect(fit.text).toContain("brief/: Team skills. Short and whole. 2 documents\n");
      expect(fit.text).not.toContain("not listed here");
    });

    it("leaves the descriptions out, then the names, before it leaves a folder out", () => {
      const named = told(areas(24, long));
      expect(named).toMatchObject({ rows: 24, listed: 24, shortened: true });
      expect(named.text).toContain("area-023/: Team skills. 2 documents\n");
      expect(named.text).not.toContain("Releases");

      const bare = told(areas(48, long));
      expect(bare).toMatchObject({ rows: 48, listed: 48, shortened: true });
      expect(bare.text).toContain("area-047/: 2 documents\n");
      expect(bare.text).not.toContain("Team skills");
      expect(bare.text.length).toBeLessThanOrEqual(INSTRUCTIONS_MAX_LENGTH);
    });

    it("says how many folders it could not name, when not even their paths fit", () => {
      const fit = told(areas(120, long));
      expect(fit.rows).toBe(120);
      expect(fit.listed).toBeGreaterThan(20);
      expect(fit.listed).toBeLessThan(120);
      expect(fit.text.length).toBeLessThanOrEqual(INSTRUCTIONS_MAX_LENGTH);
      expect(fit.text.split("\n").filter((line) => line.startsWith("area-"))).toHaveLength(
        fit.listed,
      );
      expect(fit.text).toContain(
        `\n${120 - fit.listed} more folders are not listed here.\nbrowse_repo returns the full folder contents`,
      );
    });

    it("counts skills where skills are the rows", () => {
      const skills = Array.from({ length: 200 }, (_, index) => ({
        name: `skill-${index}`,
        directory: path(`skills/skill-${index}`),
        description: "Does one thing.",
      }));
      const fit = fitInstructions({
        status: "ready",
        catalog: { ...base, skills, skillCount: 200 },
      });
      expect(fit.listed).toBeLessThan(200);
      expect(fit.text).toContain(`\n${200 - fit.listed} more skills are not listed here.\n`);
      expect(fit.text).toContain("skills/skill-0/SKILL.md\n");
      expect(fit.text.length).toBeLessThanOrEqual(INSTRUCTIONS_MAX_LENGTH);
    });

    it("counts the folders the catalog was not given, where it was given the first of them", () => {
      const fit = fitInstructions({
        status: "ready",
        catalog: {
          ...base,
          ...catalogGroups(
            [
              { ...folder(".hidden"), skillCount: 0, documentCount: 0 },
              ...areas(70, null).map((area) => ({
                ...area,
                name: null,
                skillCount: 1,
                documentCount: 0,
              })),
            ],
            50,
          ),
          skillCount: 70,
        },
      });
      // Fifty paths with their counts fit; the twenty the catalog only counts are said.
      expect(fit).toMatchObject({ rows: 70, listed: 50 });
      expect(fit.text).toContain("area-049/: 1 skill\n20 more folders are not listed here.\n");
      expect(fit.text).not.toContain(".hidden");
      expect(fit.text.length).toBeLessThanOrEqual(INSTRUCTIONS_MAX_LENGTH);

      // A catalog made from an older answer has no count: what it was given is all it knows of.
      const uncounted = told(areas(6, null));
      expect(uncounted).toMatchObject({ rows: 6, listed: 6 });
      expect(uncounted.text).not.toContain("not listed here");
    });

    it("has nothing to say of rows before the commit is read", () => {
      expect(fitInstructions({ status: "indexing", mount })).toMatchObject({
        rows: 0,
        listed: 0,
        shortened: false,
      });
    });
  });
  describe("a mount with folders of skills that say what they are for", () => {
    const kind = (value: string, description: string, documentCount = 0): BrowseEntry => ({
      kind: "directory",
      path: path(value),
      name: null,
      description,
      skillCount: 2,
      documentCount,
      size: null,
      manifestPath: `${value}/SKILLCDN.md`,
      language: null,
    });
    const manifest = {
      name: "Studio",
      description: "Ads, decks and landing pages, made to a brief. Use it when a launch is due.",
      path: path("SKILLCDN.md"),
      hasRules: true,
      language: "en",
      start: path("docs/pack/finding-a-skill.md"),
    };
    /** The folders alone: nothing describes the pack. */
    const bare: MountCatalog = {
      ...base,
      groups: [
        kind("design", "Decks and landing pages. Use when a page or a deck is asked for.", 3),
        { ...pages("docs"), description: "The guides of the pack.", documentCount: 54 },
        kind("marketing", "Ad copy and launch plans. Use when a campaign starts."),
      ],
      skillCount: 4,
      documentCount: 57,
    };
    const studio: MountCatalog = {
      ...bare,
      overview: { path: path("README.md"), title: "README title", description: "README summary." },
      manifest,
    };
    const FROM = "Skills and documents from acme/skills@main (commit 0123456).";
    const WRITTEN = "Written in en; child folders may declare another language.";
    const START = "Start here, before a task: read_repo_file docs/pack/finding-a-skill.md.";
    const KINDS = "It has skills for these kinds of work:";
    const GOING_ON =
      "A job of one of these kinds begins with its skill: search_repo finds it by two or three nouns of the job, kept to the kind's folder, and load_skill loads it by the path of its SKILL.md.";
    const HOW = `search_repo matches original words (usually English), and names the sections that matched. With load_skill, ${LONG_SKILL}. browse_repo lists a folder or outlines a file; read_repo_file reads a file, or one section by its offset and limit. Paths start at the repository root.`;

    it("says what the pack is first, then its kinds of work, how a job goes on, where the documents are and how the reads are used", () => {
      const fit = fitInstructions({ status: "ready", catalog: studio });
      expect(fit.text).toBe(
        [
          `Studio: ${manifest.description} ${FROM} 4 skills, 57 documents. ${WRITTEN}`,
          START,
          KINDS,
          "design/: Decks and landing pages",
          "marketing/: Ad copy and launch plans",
          `${GOING_ON} A job of none of them needs no search.`,
          "Documents: design/ (3), docs/ (54).",
          HOW,
        ].join("\n"),
      );
      expect(fit).toMatchObject({ kinds: true, rows: 2, listed: 2, shortened: false });
      // The rules of a manifest are inside the document a skill is served as, no model can use
      // the prefix of the extension, and a text result has no field to follow.
      expect(fit.text).not.toContain("Manifest:");
      expect(fit.text).not.toContain("skill://");
      expect(fit.text).not.toContain("nextCursor");
    });

    it("names the README where the pack names no page to start at, and says a search by meaning", () => {
      const lines = renderInstructions({
        status: "ready",
        catalog: {
          ...bare,
          overview: { path: path("README.md"), title: "README title", description: "Summary." },
          search: { meaning: true, embedding: { status: "complete" } },
        },
      }).split("\n");
      expect(lines.slice(0, 3)).toEqual([
        `README title: Summary. ${FROM} 4 skills, 57 documents.`,
        "Optional overview: read_repo_file README.md.",
        KINDS,
      ]);
      expect(lines.at(-1)).toBe(
        HOW.replace(
          "matches original words (usually English)",
          "matches words and meaning, so ask in your own words",
        ),
      );
    });

    it("keeps 240 characters of the pack's description, and begins with it as the rows' layout does", () => {
      const description = `${"Makes what a launch needs. ".repeat(12)}End.`;
      const cut = `${description.slice(0, 239)}…`;
      const said = (catalog: MountCatalog) =>
        renderInstructions({
          status: "ready",
          catalog: { ...catalog, manifest: { ...manifest, description } },
        }).split("\n")[0];
      expect(said(studio)).toBe(`Studio: ${cut} ${FROM} 4 skills, 57 documents. ${WRITTEN}`);
      expect(said({ ...studio, groups: [pages("docs")] })).toBe(said(studio));
    });

    it("ends a description that does not end a sentence, and begins as the rows' layout does where nothing describes the pack", () => {
      const open = renderInstructions({
        status: "ready",
        catalog: { ...studio, manifest: { ...manifest, description: "Ads and decks" } },
      });
      expect(open.split("\n")[0]).toBe(
        `Studio: Ads and decks. ${FROM} 4 skills, 57 documents. ${WRITTEN}`,
      );
      // The git host's description stands under the repository's name, as in the rows' layout.
      const hosted = renderInstructions({
        status: "ready",
        catalog: { ...bare, description: "Skills of a studio!" },
      });
      expect(hosted.split("\n")[0]).toBe(
        `acme/skills: Skills of a studio! ${FROM} 4 skills, 57 documents.`,
      );
      expect(
        renderInstructions({ status: "ready", catalog: bare }).split("\n").slice(0, 2),
      ).toEqual([`${FROM} 4 skills, 57 documents.`, KINDS]);
    });

    it("says on the first line which commit is served, and the index issues, as the rows' layout does", () => {
      const text = renderInstructions({
        status: "ready",
        catalog: {
          ...studio,
          mount: {
            ...mount,
            newest: { commit: "fedcba9876543210fedcba9876543210fedcba98", status: "indexing" },
          },
          diagnostics: [
            { path: path("team/SKILLCDN.md"), code: "unavailable", message: "Cannot read" },
          ],
        },
      });
      expect(text.split("\n")[0]).toBe(
        `Studio: ${manifest.description} Skills and documents from acme/skills@main (commit 0123456; newest fedcba9 indexing). The newest commit of this ref, fedcba9, is being indexed; until it is ready, what is served is the last indexed commit, 0123456. 4 skills, 57 documents. ${WRITTEN} 1 index issues reported (team/SKILLCDN.md); browse_repo reports diagnostics.`,
      );
    });

    it("says a skill no such folder holds by a line of its own, and counts the skills behind none", () => {
      const beside = renderInstructions({
        status: "ready",
        catalog: {
          ...studio,
          skills: [
            { name: "release", directory: path(""), description: "Cuts a release. Use it." },
            { name: "ads", directory: path("marketing/ads"), description: "Writes ad copy." },
          ],
          skillCount: 5,
        },
      });
      expect(beside).toContain(
        `\nmarketing/: Ad copy and launch plans\nSKILL.md: Cuts a release\n${GOING_ON} A job of none of them needs no search.\n`,
      );
      expect(beside).not.toContain("marketing/ads/SKILL.md");
      // A mount names its first folders and skills: what is beyond them is counted, and a job
      // of none of the lines may then have a skill all the same.
      const beyond = renderInstructions({
        status: "ready",
        catalog: { ...studio, skillCount: 9 },
      });
      expect(beyond).toContain(
        `\n5 more skills are behind none of these lines: browse_repo lists every folder.\n${GOING_ON}\nDocuments:`,
      );
    });

    it("keeps the rows where no folder of skills says what it is for, whatever its skills say", () => {
      const fit = fitInstructions({
        status: "ready",
        catalog: {
          ...studio,
          groups: [silent("marketing"), pages("docs")],
          skills: [
            { name: "ads", directory: path("marketing/ads"), description: "Writes ad copy." },
          ],
          skillCount: 1,
        },
      });
      expect(fit.kinds).toBe(false);
      expect(fit.text).toContain(
        `Studio: ${manifest.description} ${FROM} 1 skill, 57 documents. ${WRITTEN}\n${START}\nManifest: read_repo_file SKILLCDN.md for the pack's metadata and rules.\nmarketing/: Team skills. 128 skills, 2 documents\n`,
      );
      expect(fit.text).not.toContain(KINDS);
    });

    it("says how a job goes on by the lines to run, and a long skill by its parts, where its reader runs a line", () => {
      const words = {
        browse: "skillcdn browse",
        search: "skillcdn find",
        load: "skillcdn skill",
        read: "skillcdn file",
        piece: "part",
        readFile: (file: string) => `skillcdn file ./pack ${file}`,
        searchKind: "skillcdn find ./pack <words> --path <the kind's folder>",
        loadFound: "skillcdn skill ./pack <its path>",
      };
      const lines = renderInstructions({ status: "ready", catalog: studio }, words).split("\n");
      expect(lines.slice(1)).toEqual([
        "Start here, before a task: skillcdn file ./pack docs/pack/finding-a-skill.md",
        KINDS,
        "design/: Decks and landing pages",
        "marketing/: Ad copy and launch plans",
        "A job of one of these kinds begins with its skill. Find it by two or three nouns of the job, kept to the kind's folder: skillcdn find ./pack <words> --path <the kind's folder>",
        "Load it by the path of its SKILL.md: skillcdn skill ./pack <its path>",
        "A job of none of these kinds needs no search.",
        "Documents: design/ (3), docs/ (54).",
        `skillcdn find matches original words (usually English), and names the sections that matched. With skillcdn skill, ${LONG_SKILL_IN_PARTS}. skillcdn browse lists a folder or outlines a file; skillcdn file reads a file, or one section by its offset and limit. Paths start at the repository root.`,
      ]);
    });

    describe("where it does not fit whole", () => {
      const sentence = `${"Briefs, drafts and the reviews after them, ".repeat(3)}made to order. Use it.`;
      const DOCUMENTS = "Documents: handbook/ (12), notes/ (12), policies/ (12), reference/ (12).";
      const many = (count: number): MountCatalog => ({
        ...studio,
        groups: [
          ...Array.from({ length: count }, (_, index) =>
            kind(`area-${String(index).padStart(2, "0")}`, sentence),
          ),
          ...["handbook", "notes", "policies", "reference"].map((name) => ({
            ...pages(name),
            documentCount: 12,
          })),
        ],
        skillCount: count * 2,
        documentCount: 48,
      });
      const first = (count: number): string =>
        `Studio: ${manifest.description} ${FROM} ${count * 2} skills, 48 documents. ${WRITTEN}`;
      const areaLines = (text: string): string[] =>
        text.split("\n").filter((line) => line.startsWith("area-"));

      it("cuts the kinds to one length first, then leaves the line of the documents out, then counts the last kinds", () => {
        // What the bound costs as a mount has more kinds, in the order it is paid: 0 nothing,
        // 1 every kind says less, 2 the line of the documents is left out, 3 kinds are counted.
        const stages = Array.from({ length: 60 }, (_, index) => {
          const count = index + 1;
          const fit = fitInstructions({ status: "ready", catalog: many(count) });
          const lines = fit.text.split("\n");
          expect(fit.text.length).toBeLessThanOrEqual(INSTRUCTIONS_MAX_LENGTH);
          expect(fit).toMatchObject({ kinds: true, rows: count });
          // The first line, the page to start at and how the reads are used are whole throughout.
          expect(lines.slice(0, 3)).toEqual([first(count), START, KINDS]);
          expect(lines.at(-1)).toBe(HOW);
          expect(areaLines(fit.text)).toHaveLength(fit.listed);
          const documents = lines.includes(DOCUMENTS);
          if (fit.listed < count) {
            expect(documents).toBe(false);
            return 3;
          }
          if (!documents) return 2;
          return fit.shortened ? 1 : 0;
        });
        expect(stages).toEqual(stages.toSorted((one, other) => one - other));
        expect(new Set(stages)).toEqual(new Set([0, 1, 2, 3]));
      });

      it("cuts every kind to the greatest length that fits, the same for all", () => {
        const fit = fitInstructions({ status: "ready", catalog: many(12) });
        expect(fit).toMatchObject({ kinds: true, rows: 12, listed: 12, shortened: true });
        const lines = areaLines(fit.text);
        expect(lines).toHaveLength(12);
        expect(new Set(lines.map((line) => line.length)).size).toBe(1);
        expect(lines.every((line) => line.endsWith("…"))).toBe(true);
        expect(lines[0]?.length).toBeGreaterThan("area-00/: ".length + 40);
        expect(fit.text).toContain(`\n${DOCUMENTS}\n`);
        // A character more on each line would not fit.
        expect(fit.text.length + 12).toBeGreaterThan(INSTRUCTIONS_MAX_LENGTH);
      });

      it("counts the kinds it does not say in a last line, and says no more that a job of none needs no search", () => {
        const fit = fitInstructions({ status: "ready", catalog: many(60) });
        expect(fit.listed).toBeGreaterThan(10);
        expect(fit.listed).toBeLessThan(60);
        const lines = areaLines(fit.text);
        // Forty characters each, or the few more that the room of the last kind left out gives.
        expect(lines[0]?.startsWith(`area-00/: ${sentence.slice(0, 39)}`)).toBe(true);
        expect(lines[0]?.endsWith("…")).toBe(true);
        expect(lines[0]?.length).toBeLessThan("area-00/: ".length + 46);
        expect(fit.text).toContain(
          `\n${lines.at(-1)}\nand ${60 - fit.listed} more kinds: browse_repo lists every folder\n${GOING_ON}\n${HOW}`,
        );
        expect(fit.text).not.toContain("needs no search");
        expect(fit.text).toContain(`\n${START}\n`);
      });

      it("leaves the page to start at out, and then cuts the first line at its end, before it says less of the reads", () => {
        // A first line of some seven hundred characters, since a path is a thousand at most.
        const long = {
          ...manifest,
          name: "Studio ".repeat(20),
          description: `${"Makes what a launch needs. ".repeat(12)}End.`,
        };
        const newest = {
          commit: "fedcba9876543210fedcba9876543210fedcba98",
          status: "indexing",
        } as const;
        const far = renderInstructions({
          status: "ready",
          catalog: {
            ...many(3),
            mount: { ...mount, newest },
            manifest: { ...long, start: path(`docs/${"x/".repeat(480)}page.md`) },
          },
        }).split("\n");
        expect(far.join("\n").length).toBeLessThanOrEqual(INSTRUCTIONS_MAX_LENGTH);
        expect(far[0]?.endsWith(` 6 skills, 48 documents. ${WRITTEN}`)).toBe(true);
        expect(far.slice(1, 3)).toEqual([KINDS, `area-00/: ${sentence.slice(0, -9)}`]);
        expect(far.join("\n")).not.toContain("Start here");
        expect(far.at(-1)).toBe(HOW);

        const deep = renderInstructions({
          status: "ready",
          catalog: {
            ...many(3),
            mount: { ...mount, newest, path: path(`teams/${"x/".repeat(500)}pack`) },
            manifest: long,
          },
        }).split("\n");
        expect(deep.join("\n").length).toBeLessThanOrEqual(INSTRUCTIONS_MAX_LENGTH);
        expect(deep[0]).toMatch(/^Studio Studio .+ under teams\/(x\/)+x?…$/);
        expect(deep.slice(1)).toEqual([
          KINDS,
          "and 3 more kinds: browse_repo lists every folder",
          GOING_ON,
          HOW,
        ]);
      });
    });
  });

  it("uses exact entrypoint paths to distinguish duplicate names", () => {
    const text = renderInstructions({
      status: "ready",
      catalog: {
        ...base,
        skills: [
          { name: "review", directory: path("engineering/review"), description: "Review code" },
          { name: "review", directory: path("marketing/review"), description: "Review copy" },
        ],
        skillCount: 2,
      },
    });
    expect(text).toContain("engineering/review/SKILL.md");
    expect(text).toContain("marketing/review/SKILL.md");
  });
  it("reports diagnostics, document-only catalogs and index states", () => {
    const text = renderInstructions({
      status: "ready",
      catalog: {
        ...base,
        documentCount: 7,
        diagnostics: [
          { path: path("team/SKILLCDN.md"), code: "unavailable", message: "Cannot read" },
        ],
      },
    });
    expect(text).toContain("0 skills, 7 documents");
    expect(text).toContain("team/SKILLCDN.md");
    expect(text).toContain("browse_repo reports diagnostics");
    expect(renderInstructions({ status: "indexing", mount })).toContain("being indexed");
    expect(renderInstructions({ status: "failed", mount })).toContain("could not be indexed");
  });
  it("begins with what the pack is before its commit is read too, where its host describes it", () => {
    const from = "Skills and documents from acme/skills@main (commit 0123456).";
    const described = renderInstructions({
      status: "indexing",
      mount,
      description: "Ads and decks",
    });
    expect(
      described.startsWith(`acme/skills: Ads and decks. ${from} The commit is being indexed; `),
    ).toBe(true);
    const bare = renderInstructions({ status: "failed", mount });
    expect(bare.startsWith(`${from} The commit could not be indexed; `)).toBe(true);
  });
  it("keeps the search description bounded without enumerating every skill", () => {
    const text = describeFindTool({
      status: "ready",
      catalog: {
        ...base,
        manifest: {
          name: "A",
          description: "x".repeat(1024),
          path: path("SKILLCDN.md"),
          hasRules: false,
          language: "ko",
        },
      },
    });
    expect(text.length).toBeLessThanOrEqual(FIND_DESCRIPTION_MAX_LENGTH);
    expect(text).toContain("Written in ko");
    expect(text).toContain("nextCursor");
  });
  it("says in one line what the search matches: words, or words and meaning", () => {
    const words = renderInstructions({ status: "ready", catalog: base });
    expect(words).toContain(
      "search_repo matches original words (usually English) and names the sections that matched.",
    );
    expect(words).not.toContain("meaning");
    const notYet = renderInstructions({
      status: "ready",
      catalog: {
        ...base,
        search: { meaning: false, embedding: { status: "in_progress", embedded: 0, total: 12 } },
      },
    });
    expect(notYet).toContain("matches original words");
    const meaning = renderInstructions({
      status: "ready",
      catalog: { ...base, search: { meaning: true, embedding: { status: "complete" } } },
    });
    expect(meaning).toContain(
      "search_repo matches words and meaning, so ask in your own words; it names the sections that matched.",
    );
    expect(meaning).not.toContain("original words");
    expect(meaning.length).toBeLessThanOrEqual(INSTRUCTIONS_MAX_LENGTH);
    // While the commit is not ready there are no vectors to speak of.
    expect(renderInstructions({ status: "indexing", mount })).toContain("matches original words");
  });
});
