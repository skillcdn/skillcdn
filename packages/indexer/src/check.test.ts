import { symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { INDEX_VERSION } from "./build-index.js";
import { checkDirectory, NO_PACK, reviewDirectory, WHAT_MAKES_A_PACK } from "./check.js";
import { INDEX_LIMIT_DEFAULTS } from "./limits.js";
import { directoryOf } from "./testing/pack.js";

const skill = (name: string, description: string, body = ""): string =>
  `---\nname: ${name}\ndescription: ${description}\n---\n${body}`;
/** Lines of forty-two bytes each. */
const lines = (count: number): string =>
  "A line of forty characters, with its end.\n".repeat(count);
/** What the report says a client is told on connect, and what follows it. */
const connectionOf = (report: string): string =>
  report.split("What a client is told on connect")[1] ?? "";

async function check(directory: string, limits = INDEX_LIMIT_DEFAULTS) {
  let report = "";
  const code = await checkDirectory({
    directory,
    limits,
    write: (text) => {
      report += text;
    },
  });
  return { code, report };
}

// The fixture repositories are read in the server's test of its `check` role; what a working
// tree has and a git tree does not is covered here, in directories made for the purpose.
describe("checking a working tree", () => {
  it("reads hidden skill declarations while skipping .git and node_modules", async () => {
    const root = await directoryOf({
      "skills/hello/SKILL.md": skill("hello", "Says hello.", "# Hello\n"),
      ".git/HEAD": "ref: refs/heads/main\n",
      ".agents/skills/hidden/SKILL.md": skill("hidden", "Hidden skill root.", "# Hidden\n"),
      "node_modules/pkg/SKILL.md": "not a skill\n",
    });
    const { code, report } = await check(root);
    expect(code).toBe(0);
    expect(report).toContain(
      `as SkillCDN would index it (reading rules version ${INDEX_VERSION}): 2 files; 2 .git entries, symbolic links or node_modules skipped`,
    );
    expect(report).toContain("- hello (skills/hello)");
    expect(report).toContain("- hidden (.agents/skills/hidden)");
    expect(report).not.toContain("node_modules/pkg");
  });

  it("names the shared pages a skill carries, apart from its own files", async () => {
    const root = await directoryOf({
      "SKILLCDN.md": "---\ndescription: Shared pages.\ndocuments: [docs]\n---\n# Rules\n",
      "docs/tool/models.md": "# Models\n\nWhat the tool's models do.\n",
      "marketing/skills/ad/SKILL.md":
        "---\nname: ad\ndescription: Makes an ad.\nskillcdn:\n  include:\n    - /docs/tool/models.md\n    - references/own.md\n    - /media/docs/cast.md\n---\n# Ad\n",
      "marketing/skills/ad/references/own.md": "# Own\n",
      "media/SKILLCDN.md": "---\ndescription: Media.\n---\n",
      "media/docs/cast.md": "# Cast\n",
    });
    const { code, report } = await check(root);
    expect(code).toBe(0);
    expect(report).toContain(
      "- ad (marketing/skills/ad)\n  Makes an ad.\n  files: 1 (1 returned with the skill)\n  shared pages returned with the skill, outside its directory: docs/tool/models.md\n",
    );
    expect(report).toContain(
      '- "skillcdn.include" entry ignored: media/docs/cast.md is outside the skill directory',
    );
    expect(report).toContain(
      "Documents outside the skills: 2\n- docs/tool/models.md - Models (1 section)\n",
    );
  });

  it("says in how many pages a skill is read, and what a large one is made of", async () => {
    const root = await directoryOf({
      "SKILLCDN.md": "---\ndescription: Pages.\n---\n# Rules\n\nAsk first.\n",
      "skills/small/SKILL.md": skill("small", "A small skill.", "# Small\n"),
      "skills/large/SKILL.md":
        "---\nname: large\ndescription: A large skill.\nskillcdn:\n  include:\n    - references/long.md\n    - references/short.md\n---\n# Large\n\nRead both.\n",
      // A thousand lines are a little under three pages of 16 KiB.
      "skills/large/references/long.md": lines(1_000),
      "skills/large/references/short.md": lines(10),
    });
    const { code, report } = await check(root);
    // A large skill is a note, never a failure.
    expect(code).toBe(0);
    expect(report).toContain(
      "  context: 27 bytes, read in 1 page (rules 19, instructions 8, included 0)\n",
    );
    expect(report).toContain(
      "  context: 42459 bytes, read in 3 pages (rules 19, instructions 20, included 42420)\n" +
        "  over the 16384 bytes of instructions and included files a skill aims at; included: skills/large/references/long.md 42000, skills/large/references/short.md 420\n",
    );
    expect(report.split("over the 16384 bytes").length).toBe(2);
    // The same skill is one document of some 42 KB to a host of the extension: a second note.
    expect(report).toContain(
      "Notes: 2\n- skills (skill_large): 1 of 2 hold more than 16384 bytes of instructions and included files",
    );
    expect(report).toContain(
      "- skills (served_large): 1 of 2 listed through the skills extension is served as a document of more than 24576 bytes",
    );
  });

  it("says when the document a skill is served as is more than a tool result holds (ADR-0125)", async () => {
    const root = await directoryOf({
      "SKILLCDN.md": "---\ndescription: Served.\n---\n# Rules\n\nAsk first.\n",
      "skills/small/SKILL.md": skill("small", "A small skill.", "# Small\n"),
      // 21 KB: two pages of the tools, and a document a tool result would still hold.
      "skills/paged/SKILL.md": skill("paged", "A skill of two pages.", `# Paged\n\n${lines(500)}`),
      // 29 KB of instructions.
      "skills/long/SKILL.md": skill("long", "A long skill.", `# Long\n\n${lines(700)}`),
      // 26 KB of rules above a skill of a few bytes: the document carries them too.
      "area/SKILLCDN.md": `---\ndescription: An area with long rules.\n---\n# Area rules\n\n${lines(620)}`,
      "area/skills/brief/SKILL.md": skill("brief", "A brief skill.", "# Brief\n"),
      // As long as the long one, and not served through the extension at all.
      "skills/misnamed/SKILL.md": skill(
        "another",
        "A misnamed skill.",
        `# Misnamed\n\n${lines(700)}`,
      ),
    });
    const { code, report } = await check(root);
    // A long document is a note, never a failure.
    expect(code).toBe(0);
    const over = ", in one piece: over the 24576 bytes a tool result is kept within\n";
    const block = (name: string) => report.split(`- ${name} (`)[1]?.split("\n- ")[0] ?? "";
    expect(block("small")).toMatch(/\n {2}extension: listed, \d+ bytes as served\n/);
    // Over what a skill aims at, read in two pages, and no more than a tool result as a document.
    expect(block("paged")).toMatch(
      /\n {2}extension: listed, \d+ bytes as served\n {2}context: \d+ bytes, read in 2 pages /,
    );
    expect(block("paged")).toContain("  over the 16384 bytes of instructions and included files");
    expect(block("long")).toMatch(
      new RegExp(`\\n {2}extension: listed, \\d+ bytes as served${over} {2}context: `),
    );
    // Rules are no part of what a skill aims at, and are part of the document it is served as.
    expect(block("brief")).toMatch(
      new RegExp(`\\n {2}extension: listed, \\d+ bytes as served${over} {2}context: `),
    );
    expect(block("brief")).not.toContain("over the 16384 bytes");
    expect(block("another")).toContain("  extension: not listed (name_directory_mismatch)\n");
    expect(report.split(over).length).toBe(3);
    expect(report).toContain(
      "- skills (skill_large): 3 of 5 hold more than 16384 bytes of instructions and included files",
    );
    expect(report).toContain(
      "- skills (served_large): 2 of 4 listed through the skills extension are served as a document of more than 24576 bytes, what a tool result is kept within; each says so under its name. A host is handed that document in one piece, and its model gets it cut where that is more than the host gives it of one read, where load_skill gives the same text in pages.",
    );
  });

  it("says where a page of a skill ends inside a code block, a table or a line (ADR-0123)", async () => {
    const numbered = (count: number, line: (number: string) => string) =>
      Array.from({ length: count }, (_, at) => line(String(at + 1).padStart(4, "0"))).join("");
    const files: Record<string, string> = {
      // Nineteen bytes of rules come before every skill, so a page has 16,365 left for its body.
      "SKILLCDN.md": "---\ndescription: Cuts.\n---\n# Rules\n\nAsk first.\n",
      // Thirteen bytes above lines of fifteen: 1,090 of them fit, and line 1091 begins page 2.
      "skills/code/SKILL.md": skill(
        "code",
        "A skill of code.",
        `# Cut\n\n\`\`\`sh\n${numbered(2_000, (n) => `echo line ${n}\n`)}\`\`\`\n`,
      ),
      // Twenty-eight bytes above rows of twenty: 816 of them fit, and row 817 begins page 2.
      "skills/table/SKILL.md": skill(
        "table",
        "A skill of a table.",
        `# Wide\n\n| a | b |\n|---|---|\n${numbered(1_500, (n) => `| row ${n} | cell |\n`)}`,
      ),
      // A line of 20,000 bytes, which no page holds.
      "skills/line/SKILL.md": skill(
        "line",
        "A skill of one line.",
        `# Long\n\n${"word ".repeat(4_000).trim()}\n`,
      ),
      "skills/whole/SKILL.md": skill(
        "whole",
        "A skill of paragraphs.",
        `# Whole\n\n${"A paragraph of a skill that is read whole.\n\n".repeat(600)}`,
      ),
    };
    const root = await directoryOf(files);
    const { code, report } = await check(root);
    // Where a page ends is a note, never a failure.
    expect(code).toBe(0);
    expect(report).toContain(
      "  page 1 ends inside a code block: page 2 begins at skills/code/SKILL.md line 1098\n",
    );
    expect(files["skills/code/SKILL.md"]?.split("\n")[1097]).toBe("echo line 1091");
    expect(report).toContain(
      "  page 1 ends inside a table: page 2 begins at skills/table/SKILL.md line 825, under the table's head said again\n",
    );
    expect(files["skills/table/SKILL.md"]?.split("\n")[824]).toBe("| row 0817 | cell |");
    expect(report).toContain(
      "  page 1 ends inside a line longer than a page: skills/line/SKILL.md line 7\n",
    );
    // A skill whose pages end between its paragraphs says nothing of them.
    expect(report.split(" ends inside ").length).toBe(4);
    // The table says its head again on the next page, so it is not among what the note counts.
    expect(report).toContain(
      "- skills (page_cut): 2 pages of 2 skills end inside a code block or a line; each says where under its name. A page ends before a code block of no more than 4096 bytes, the line that announces it counted, and before a line of no more than 16384",
    );
  });

  it("says when the directory cannot be read", async () => {
    const { code, report } = await check(join(await directoryOf(), "does-not-exist"));
    expect(code).toBe(2);
    expect(report).toContain("not a directory that can be read");
  });

  it("keeps a symlink policy closed without reading or walking its target", async () => {
    const root = await directoryOf({
      "team/write/SKILL.md": skill("write", "A skill behind an unreadable policy.", "Write.\n"),
    });
    const target = await directoryOf({ "target.md": "This target must never be read.\n" });
    // Junctions need no symlink privilege on Windows; neither kind may become a policy.
    await symlink(target, join(root, "team", "SKILLCDN.md"), "junction");
    const { code, report } = await check(root);
    expect(code).toBe(1);
    expect(report).toContain("Skills: 0");
    expect(report).toContain("Index diagnostics: 1");
    expect(report).toContain("team/SKILLCDN.md (unsupported_type)");
    expect(report).not.toContain("target.md");
    expect(report).not.toContain("This target must never be read.");
  });

  it("uses README introductions without adding searchable documents", async () => {
    const root = await directoryOf({
      "README.md":
        "# Writing library\n\nFind the right writing skill.\n\nDetailed setup stays optional.\n",
      "team/README.md": "# Editors\n\nTeam writing workflows.\n",
      "team/write/SKILL.md": skill("write", "Write a draft.", "Draft the message.\n"),
    });
    const { code, report } = await check(root);
    expect(code).toBe(0);
    expect(report).toContain("Skills: 1");
    expect(report).toContain("Documents outside the skills: 0");
    expect(report).toContain("Optional overview files: 2");
    const connection = connectionOf(report);
    // What the pack is comes first, and a folder of skills that describes itself is a kind of
    // work, said by its first sentence.
    expect(connection).toContain(
      "\n  Writing library: Find the right writing skill. Skills and documents from ",
    );
    expect(connection).toContain(
      "\n  It has skills for these kinds of work:\n  team/: Team writing workflows\n",
    );
    expect(connection).toContain("Optional overview: read_repo_file README.md");
    expect(connection).not.toContain("Detailed setup stays optional");
    expect(connection).not.toContain("team/README.md:");
    // The kinds of work are said before it, each folder by its first sentence (ADR-0137).
    expect(report).toContain(
      "The kinds of work it has skills for, a folder's by the first sentence of its description (30 of 1500 characters):\n  team/: Team writing workflows\n\n",
    );
  });

  it("names no address of the skills extension in what a client is told on connect", async () => {
    // A host that implements the extension has the addresses from it, and no model can use one.
    const root = await directoryOf({
      "harbour/handbook/tides/SKILL.md": skill("tides", "Reads the tides.", "# Tides\n"),
    });
    const { code, report } = await check(join(root, "harbour", "handbook"));
    expect(code).toBe(0);
    const connection = connectionOf(report);
    expect(connection).toContain("Skills and documents from handbook (commit 0000000).");
    expect(connection).toContain("\n  tides/SKILL.md: tides. Reads the tides. 1 skill\n");
    expect(connection).not.toContain("skills extension");
    expect(report).not.toContain("skill://");
  });

  it("shows where the manifest says the pack is listed, and tells a client nothing of it (ADR-0209)", async () => {
    const listed = [
      "https://directory.example/connectors/harbour-handbook",
      "https://apps.example/harbour?tab=about",
    ];
    // The same pack under the same name, with the key and without it.
    const checked = async (extra: string) => {
      const root = await directoryOf({
        "harbour/handbook/SKILLCDN.md": `---\ndescription: The harbour's handbook.\n${extra}---\nKeep to the tide table.\n`,
        "harbour/handbook/tides/SKILL.md": skill("tides", "Reads the tides.", "# Tides\n"),
        "harbour/handbook/docs/berths.md": "# Berths\n\nWhere a ship lies.\n",
      });
      return check(join(root, "harbour", "handbook"));
    };
    const named = await checked(
      `listings:\n  - ${listed[0]}\n  - ftp://directory.example/harbour\n  - ${listed[1]}\n`,
    );
    expect(named.code).toBe(0);
    // In the manifest's block, beside the picture and the page to start at, a line an address.
    expect(named.report).toContain(
      `  image: (none)\n  start: (none: a client is told of the README, where there is one)\n  listings:\n  - ${listed[0]}\n  - ${listed[1]}\n  documents: docs\n`,
    );
    expect(named.report).toContain('  warnings:\n  - 1 "listings" entries are ignored: expected');
    const plain = await checked("");
    expect(plain.report).toContain("  listings: (none)\n  documents: docs\n");
    // An agent is connected already when it reads this: what it is told is the same either way.
    expect(connectionOf(named.report)).toBe(connectionOf(plain.report));
    expect(connectionOf(named.report)).not.toContain("directory.example");
  });

  // Longer than a line of the instructions has room for, where there are many lines.
  const ON_CALL = "Releases, incidents and the reviews after them, for whoever is on call. ";

  it("says what the bound of the instructions cost the folders (ADR-0112)", async () => {
    // Skills that no folder describes are rows, and a row says less where they do not fit whole.
    const names = Array.from({ length: 20 }, (_, at) => `act-${String(at).padStart(2, "0")}`);
    const root = await directoryOf(
      Object.fromEntries(
        names.map((name) => [`${name}/SKILL.md`, skill(name, ON_CALL.repeat(2), "Act.\n")]),
      ),
    );
    const { code, report } = await check(root);
    expect(code).toBe(0);
    expect(report).toMatch(
      /What a client is told on connect \(\d+ of 2000 characters; the folder lines say less, to fit\):/,
    );
    const connection = connectionOf(report);
    expect(connection).toContain("act-19/SKILL.md: act-19. Releases, incidents");
    expect(connection).not.toContain("not listed here");
  });

  it("says what the bound of the instructions cost the kinds of work, where those are said", async () => {
    const told = async (areas: number): Promise<string> => {
      const files: Record<string, string> = {};
      for (let at = 0; at < areas; at += 1) {
        const area = `area-${String(at).padStart(2, "0")}`;
        files[`${area}/README.md`] = `# Area ${at}\n\n${ON_CALL.repeat(2)}\n`;
        files[`${area}/act/SKILL.md`] = skill(`act-${at}`, `Acts for area ${at}.`, "Act.\n");
      }
      const root = await directoryOf(files);
      const { code, report } = await check(root);
      expect(code).toBe(0);
      return report;
    };
    // Every folder keeps its line while the lines fit by saying less, each cut to one length.
    const less = await told(20);
    expect(less).toMatch(
      /What a client is told on connect \(\d+ of 2000 characters; the lines of the kinds say less, to fit\):/,
    );
    const connection = connectionOf(less);
    expect(connection).toContain("\n  area-19/: Releases, incidents and the reviews");
    expect(connection).not.toContain("more kinds");
    // Past that the last kinds are counted, and the report says how many.
    const counted = await told(28);
    const cost = /; (\d+) of 28 kinds are counted and not said, for want of room\):/.exec(counted);
    expect(cost).not.toBeNull();
    expect(connectionOf(counted)).toContain(
      `\n  and ${cost?.[1]} more kinds: browse_repo lists every folder\n`,
    );
    // Two packs of some fifty files each are read: more than the default time under a full check.
  }, 30_000);

  it("shows folder metadata on connect and distinguishes published support from linked references", async () => {
    const root = await directoryOf({
      "team/SKILLCDN.md": "---\nname: Editors\ndescription: Team workflows.\nlanguage: ko\n---\n",
      "team/review/SKILL.md": skill("review", "Review a draft.", "[Shared](/shared.md)\n"),
      "team/review/reference.md": "# Local support\n",
      "team/review/.unpublished.md": "# Not published\n",
      "team/review/child/SKILL.md": skill("child", "Review a specific section."),
      "docs/guide.md": "# Repository guide\n",
      "shared.md": "# Shared reference\n",
    });
    const { code, report } = await check(root);
    expect(code).toBe(0);
    expect(report).toContain("Skills: 2");
    expect(report).toContain("- review (team/review)\n  Review a draft.\n  files: 1\n");
    expect(report).toContain("Documents outside the skills: 1\n- docs/guide.md");
    expect(report).toContain("Linked reference files: 1");
    const connection = connectionOf(report);
    expect(connection).toContain("\n  team/: Team workflows\n");
    expect(connection).toContain("\n  Documents: docs/ (1).\n");
    expect(connection).not.toContain("shared.md");
    expect(connection).not.toContain("team/review/SKILL.md");
  });

  it("reports reference limits as index issues instead of unreadable manifests", async () => {
    const links = Array.from({ length: 201 }, (_, i) => `[Reference](/shared/${i}.md)`);
    const root = await directoryOf({
      "skills/pilot/SKILL.md": skill("pilot", "Brings a ship in.", `${links.join("\n")}\n`),
    });
    const { code, report } = await check(root);
    expect(code).toBe(1);
    // A skill is bounded by the files it names, and what it could have made readable is cut.
    expect(report).toContain("1 files; over the indexing limits, so the index is partial.");
    // The dead links are one issue, however many: the limit is the other.
    expect(report).toContain("Index diagnostics: 2");
    expect(report).toContain(
      "skills/pilot/SKILL.md (reference_limit): links to more than 200 Markdown files: the rest were not inspected",
    );
    expect(report).toContain(
      "skills/pilot/SKILL.md (link_missing): 200 links name no file of the repository (/shared/0.md, /shared/1.md, /shared/2.md, ...)",
    );
    expect(report).toContain("2 index issue(s) found");
    expect(report).not.toContain("1 manifest(s) could not be read");
  });

  it("notes a section longer than one read carries, and fails nothing for it (ADR-0081)", async () => {
    // A table of 1,400 rows under one heading: one section, read whole for one row.
    const root = await directoryOf({
      "docs/codes.md": [
        "# Codes\n",
        "A short introduction.\n",
        "## TABLE C-2 Modifier codes\n",
        "| Code | Meaning |",
        "|---|---|",
        ...Array.from({ length: 1400 }, () => "| AA | a code and what it means |"),
        "\n## Notes\n",
        "Short.\n",
      ].join("\n"),
      "docs/guide.md": "# Guide\n\nShort throughout.\n",
    });
    const { code, report } = await check(root);
    expect(code).toBe(0);
    expect(report).toContain("Notes: 1");
    expect(report).toContain(
      '- docs/codes.md (section_large): the section "TABLE C-2 Modifier codes" is ',
    );
    expect(report).toContain(" characters, more than one read carries (40000)");
    expect(report).toContain("ok: no index diagnostics");
    // A pack whose sections are all read at once has no notes to show.
    await writeFile(join(root, "docs", "codes.md"), "# Codes\n\nShort.\n");
    expect((await check(root)).report).not.toContain("Notes:");
  });

  it("says whether skills/list names the pack's skills, with the two numbers, and fails nothing for it (ADR-0196)", async () => {
    // Few skills, shortly described: the extension names them, and the line says how much of
    // the bound they take. A skill the extension does not serve is not counted.
    const few = await directoryOf({
      "skills/hello/SKILL.md": skill("hello", "Says hello."),
      "skills/bye/SKILL.md": skill("bye", "Says goodbye."),
      "skills/other/SKILL.md": skill("mismatched", "Is named after no directory."),
    });
    const named = await check(few);
    expect(named.code).toBe(0);
    expect(named.report).toContain(
      "Skills: 3 (2 listed through the MCP skills extension)\nSkills extension: skills/list names the 2 listed skills (32 of 4000 characters of names and descriptions).\n",
    );

    // More than a listing holds: none is named, and the author is told what that changes and
    // what is theirs to do, the address of a folder. Nothing is wrong: no diagnostic, no note,
    // no other exit code.
    const long = `${"Draws a look of a page to a brief. ".repeat(28)}Use it when one is due.`;
    const many = await directoryOf(
      Object.fromEntries(
        Array.from({ length: 5 }, (_, index) => [
          `skills/look-${index}/SKILL.md`,
          skill(`look-${index}`, long),
        ]),
      ),
    );
    const unnamed = await check(many);
    expect(unnamed.code).toBe(0);
    const length = 5 * ("look-0".length + long.length);
    expect(length).toBeGreaterThan(4000);
    expect(unnamed.report).toContain(
      `Skills: 5 (5 listed through the MCP skills extension)\nSkills extension: skills/list names none of the 5 listed skills where the pack is connected at its root: their names and descriptions come to ${length} characters, over the 4000 a listing holds. Each is found and loaded through the tools all the same, and a folder connected by its own address is named when its skills fit.\n`,
    );
    expect(unnamed.report).toContain("ok: no index diagnostics\n");
    const review = await reviewDirectory({ directory: many, limits: INDEX_LIMIT_DEFAULTS });
    expect(review?.diagnostics).toEqual([]);
    expect(review?.notes.map((note) => note.message).join("\n")).not.toContain("skills/list");
    // It names no host and no host's limit (ADR-0143).
    expect(unnamed.report).not.toMatch(/Claude|Codex|budget/);
    // The skills stand beside one another in one folder, so no folder of more than one fits,
    // and the line under it says so instead of leaving the author to try.
    expect(unnamed.report).toContain(
      "a folder connected by its own address is named when its skills fit.\n  No folder of the pack holds more than one of them and fits.\n",
    );

    // A pack laid out in folders: the line names the highest folders whose skills fit, each
    // with the two numbers of its own, and goes into a folder that is over the bound itself.
    const foldered = await directoryOf({
      "marketing/brief/SKILL.md": skill("brief", "Writes a brief."),
      "marketing/slogan/SKILL.md": skill("slogan", "Finds a slogan."),
      ...Object.fromEntries(
        Array.from({ length: 5 }, (_, index) => [
          `product/look-${index}/SKILL.md`,
          skill(`look-${index}`, long),
        ]),
      ),
      "product/small/tag/SKILL.md": skill("tag", "Names a tag."),
      "product/small/note/SKILL.md": skill("note", "Writes a note."),
      "alone/one/SKILL.md": skill("one", "Stands alone."),
    });
    const told = await check(foldered);
    expect(told.code).toBe(0);
    const marketing = "brief".length + "Writes a brief.".length + "slogan".length + 15;
    const small = "tag".length + "Names a tag.".length + "note".length + 14;
    expect(told.report).toContain(
      `a folder connected by its own address is named when its skills fit.\n  Folders whose skills fit: marketing (2 skills, ${marketing} characters), product/small (2 skills, ${small} characters).\n`,
    );
    // A pack under the bound is told of no folders.
    expect(named.report).not.toContain("Folders whose skills fit");
    expect(named.report).not.toContain("No folder of the pack");

    // Where the extension serves no skill there is nothing to say of its list.
    const none = await directoryOf({
      "skills/other/SKILL.md": skill("mismatched", "Is named after no directory."),
    });
    expect((await check(none)).report).not.toContain("Skills extension:");
  });

  it("gives what the report says as data, in the report's own words (ADR-0173)", async () => {
    const root = await directoryOf({
      "SKILLCDN.md": "---\ndescription: A pack.\ndocuments: [docs]\n---\n",
      "skills/hello/SKILL.md": skill("hello", "Says hello.", "# Hello\n"),
      "docs/long.md": `# Long\n\n${"| AA | a code and what it means |\n".repeat(1400)}`,
      // More links than a document has inspected, each to a file that is not there, in a section
      // short enough to be read at once.
      "docs/links.md": Array.from({ length: 2001 }, (_, i) => `[r](/s/${i}.md)`).join("\n"),
    });
    const { code, report } = await check(root);
    const review = await reviewDirectory({ directory: root, limits: INDEX_LIMIT_DEFAULTS });
    if (review === undefined) throw new Error("the directory was not read");
    expect(code).toBe(1);
    // A document past the limit of links leaves no file out, so nothing says the index is partial.
    expect(report).toContain(`reading rules version ${INDEX_VERSION}): 4 files.\n`);
    expect(report).toContain("Index diagnostics: 2\n");
    expect(report).toContain("2 index issue(s) found");
    expect(review).toMatchObject({
      pack: true,
      manifest: true,
      skills: 1,
      documents: 2,
      truncated: false,
    });
    expect(review.diagnostics.map((diagnostic) => diagnostic.code).sort()).toEqual([
      "link_missing",
      "reference_limit",
    ]);
    // Every diagnostic and every note is a line of the report, spelled as the report spells it.
    for (const { path, code: name, message } of review.diagnostics) {
      expect(report).toContain(`- ${path} (${name}): ${message}\n`);
    }
    expect(review.notes.map((note) => [note.subject, note.code])).toEqual([
      ["documents", "no_headings"],
      ["documents", "no_title"],
      ["docs/long.md", "section_large"],
    ]);
    for (const note of review.notes) {
      expect(report).toContain(`- ${note.subject} (${note.code}): ${note.message}\n`);
    }
    expect(
      await reviewDirectory({ directory: join(root, "nowhere"), limits: INDEX_LIMIT_DEFAULTS }),
    ).toBe(undefined);
  });
});

// What a pack is, judged once for a check and a publish, and what its author is told of what is
// not served or found badly (ADR-0174).
describe("what a check says a pack is", () => {
  it("fails a directory that holds no pack, and says what makes one", async () => {
    const root = await directoryOf({
      "kiln log.md": "# Kiln log\n\nFired at cone six.\n",
      "glazes.txt": "Celadon, tenmoku.\n",
    });
    let report = "";
    const code = await checkDirectory({
      directory: root,
      limits: INDEX_LIMIT_DEFAULTS,
      write: (text) => {
        report += text;
      },
      packHelp: "Where the rest is said.",
    });
    expect(code).toBe(1);
    expect(report).toContain(
      `${root} ${NO_PACK}\n${WHAT_MAKES_A_PACK.join("\n")}\nWhere the rest is said.\nno pack: nothing would be served\n`,
    );
    expect(report).not.toContain("ok: no index diagnostics");
    const review = await reviewDirectory({ directory: root, limits: INDEX_LIMIT_DEFAULTS });
    expect(review).toMatchObject({ pack: false, manifest: false, skills: 0, documents: 0 });
    // Without a line of the caller's, the report says what makes a pack and no more.
    const plain = await check(root);
    expect(plain.code).toBe(1);
    expect(plain.report).toContain(
      `${WHAT_MAKES_A_PACK.at(-1)}\nno pack: nothing would be served\n`,
    );
  });

  it("takes a manifest alone for a pack, and notes that it serves nothing else", async () => {
    const root = await directoryOf({
      "SKILLCDN.md": "---\ndescription: The studio's notes.\ndocuments: [notes]\n---\n# Rules\n",
      "docs/clay.md": "# Clay\n\nStoneware.\n",
    });
    const { code, report } = await check(root);
    expect(code).toBe(0);
    expect(report).toContain(
      "- SKILLCDN.md (manifest_only): the pack is its manifest alone, with no skill and no document: a client is told its name, its description and its rules, and finds nothing to load or search. Not served, below, says what was left out and why\n",
    );
    expect(report).toContain(
      '- Markdown or JSON outside the directories documents are read from (notes/ here, from "documents" in SKILLCDN.md, docs/ where it is left out): 1 file (docs/clay.md)\n',
    );
    expect(report).toContain("ok: no index diagnostics\n");
    const review = await reviewDirectory({ directory: root, limits: INDEX_LIMIT_DEFAULTS });
    expect(review).toMatchObject({ pack: true, manifest: true, skills: 0, documents: 0 });
  });

  it("notes a document without a heading or a title, and fails nothing for it", async () => {
    const root = await directoryOf({
      "docs/clay.md": "# Clay\n\nStoneware fires hot.\n\n## Bodies\n\nThree.\n",
      "docs/glazes.md": "Celadon and tenmoku, mixed by weight.\n",
      "docs/kiln.md": "---\ntitle: Kiln\n---\nFired at cone six.\n",
      "docs/firing.md": "## Bisque\n\nSlow.\n",
      "docs/cones.json": '{"six": 1222}',
    });
    const { code, report } = await check(root);
    expect(code).toBe(0);
    expect(report).toContain(
      "Documents outside the skills: 5\n- docs/clay.md - Clay (2 sections)\n- docs/cones.json\n- docs/firing.md (no title; 1 section)\n- docs/glazes.md (no title; no heading)\n- docs/kiln.md - Kiln (no heading)\n",
    );
    expect(report).toContain(
      "- documents (no_headings): 2 of 4 Markdown documents have no heading (docs/glazes.md, docs/kiln.md): such a document is one section",
    );
    expect(report).toContain(
      "- documents (no_title): 2 of 4 Markdown documents have no title (docs/firing.md, docs/glazes.md): such a document is listed by its path alone",
    );
    expect(report).toContain("ok: no index diagnostics\n");
  });

  it("says why each file that is not served is not, a line a reason", async () => {
    const root = await directoryOf({
      "SKILLCDN.md":
        "---\ndescription: The studio.\ndocuments: [docs]\nexclude: [docs/drafts]\n---\n",
      "docs/clay.md": "# Clay\n\nStoneware.\n",
      "docs/drafts/kiln.md": "# Kiln\n\nA draft.\n",
      "docs/.cache/old.md": "# Old\n",
      "kiln log.md": "# Kiln log\n",
      "glazes.txt": "Celadon.\n",
      "team/SKILLCDN.md": "---\nname: Team\n---\n",
      "team/docs/rota.md": "# Rota\n",
    });
    const { code, report } = await check(root);
    // The manifest of team/ has no description: a diagnostic, which closes its directory.
    expect(code).toBe(1);
    expect(report).toContain(
      "Not served: 5 files\n" +
        '- Markdown or JSON outside the directories documents are read from (docs/ here, from "documents" in SKILLCDN.md, docs/ where it is left out): 1 file (kiln log.md)\n' +
        "- of other kinds and outside them too (under one, listed and read, never searched): 1 file (glazes.txt)\n" +
        '- excluded by "exclude" in a SKILLCDN.md: 1 file (docs/drafts/kiln.md)\n' +
        "- under a SKILLCDN.md that could not be read, which closes its directory: 1 file (team/docs/rota.md)\n" +
        "- hidden: a name on the path begins with a dot, and nothing declares it: 1 file (docs/.cache/old.md)\n\n",
    );
  });

  it("says which directories documents are read from where no manifest governs, or several do", async () => {
    const alone = await directoryOf({ "docs/clay.md": "# Clay\n", "notes/kiln.md": "# Kiln\n" });
    expect((await check(alone)).report).toContain(
      '- Markdown or JSON outside the directories documents are read from (docs/ here: no SKILLCDN.md above them names others in "documents"): 1 file (notes/kiln.md)\n',
    );
    const several = await directoryOf({
      "SKILLCDN.md": "---\ndescription: The studio.\n---\n",
      "kiln.md": "# Kiln\n",
      "team/SKILLCDN.md": "---\ndescription: The team.\ndocuments: [rota]\n---\n",
      "team/notes.md": "# Notes\n",
      "team/rota/week.md": "# Week\n",
    });
    expect((await check(several)).report).toContain(
      '- Markdown or JSON outside the directories documents are read from (docs/ beside the SKILLCDN.md nearest above each file, or what its "documents" names): 2 files (kiln.md, team/notes.md)\n',
    );
    // The paths named stay within what the one line named before: twelve in all.
    const many = await directoryOf(
      Object.fromEntries([
        ["docs/clay.md", "# Clay\n"],
        ...Array.from({ length: 20 }, (_, at) => [`note-${at}.md`, "# Note\n"]),
        ...Array.from({ length: 20 }, (_, at) => [`glaze-${at}.txt`, "Glaze.\n"]),
      ]),
    );
    const lines = (await check(many)).report.split("Not served: 40 files\n")[1]?.split("\n\n")[0];
    expect(lines?.split("\n").map((line) => line.slice(line.lastIndexOf(": ") + 2))).toEqual([
      expect.stringMatching(/^20 files \((note-\d+\.md, ){5}note-\d+\.md, and 14 more\)$/),
      expect.stringMatching(/^20 files \((glaze-\d+\.txt, ){5}glaze-\d+\.txt, and 14 more\)$/),
    ]);
  });

  it("names the files served and never searched, and those over the read limit", async () => {
    const limits = {
      ...INDEX_LIMIT_DEFAULTS,
      maxIndexedFileBytes: 1024,
      maxReadableFileBytes: 2048,
    };
    const root = await directoryOf({
      "docs/clay.md": "# Clay\n\nStoneware.\n",
      "docs/log.txt": "Fired.\n",
      "docs/images/kiln.svg": "<svg/>",
      "docs/sources/kiln.pdf": "%PDF-1.7 pretend",
      "docs/long.md": `# Long\n\n${"word ".repeat(300)}\n`,
      "docs/huge.md": `# Huge\n\n${"word ".repeat(600)}\n`,
    });
    const { code, report } = await check(root, limits);
    expect(code).toBe(0);
    // A picture and an original are such files on purpose, and not named.
    expect(report).toContain(
      "Neither Markdown nor JSON, so listed and read, never searched: 1 file (docs/log.txt)\n",
    );
    expect(report).toMatch(
      /Too large to search or summarize \(over 1024 bytes\), still listed and readable: 1 files \(docs\/long\.md \(\d+ bytes\)\)\n/,
    );
    expect(report).toMatch(
      /Over the read limit \(2048 bytes\), listed and named with where the bytes are, never read: 1 file \(docs\/huge\.md \(\d+ bytes\)\)\n/,
    );
  });
});
