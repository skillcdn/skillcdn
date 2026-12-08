import { describe, expect, it } from "vitest";
import { parseRepoPath, type RepoPath } from "../repo-path.js";
import type { MountCatalog } from "./catalog.js";
import { firstSentence, KINDS_MAX_LENGTH, kindsOf, renderKinds } from "./kinds.js";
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
const folder = (value: string, description: string | null, skillCount: number): BrowseEntry => ({
  kind: "directory",
  path: path(value),
  name: null,
  description,
  skillCount,
  documentCount: 0,
  size: null,
  manifestPath: null,
  language: null,
});
const skill = (directory: string, description: string) => ({
  name: directory.split("/").at(-1) ?? "root",
  directory: path(directory),
  description,
});
const WORDS = { browse: "pack browse", search: "pack find", load: "pack skill", read: "pack file" };

describe("the first sentence of a description", () => {
  it("ends before a capital, a digit, a quote or a parenthesis, and not inside a name", () => {
    expect(firstSentence("Writes ad copy. Use when a launch is due.")).toBe("Writes ad copy.");
    expect(firstSentence("Reads v1.2 files, e.g. these.\nUse it often.")).toBe(
      "Reads v1.2 files, e.g. these.",
    );
    expect(firstSentence("Is it done? Ask.")).toBe("Is it done?");
    expect(firstSentence("Plans a launch. 3 steps follow.")).toBe("Plans a launch.");
    expect(firstSentence('Plans a launch. "Launch" means a release.')).toBe("Plans a launch.");
    expect(firstSentence("Plans a launch. (Use it early.)")).toBe("Plans a launch.");
    expect(firstSentence("No end mark")).toBe("No end mark");
  });

  it("ends before a letter of a script that has no capitals", () => {
    expect(
      firstSentence("회의록을 정리하고 보고서를 씁니다. 회의가 끝났을 때 쓰세요. 길어도 됩니다."),
    ).toBe("회의록을 정리하고 보고서를 씁니다.");
    expect(firstSentence("v1.2 형식의 계약서를 검토합니다. 서명 전에 쓰세요.")).toBe(
      "v1.2 형식의 계약서를 검토합니다.",
    );
    expect(firstSentence("Reviews a contract. 서명 전에 쓰세요.")).toBe("Reviews a contract.");
  });

  it("ends at a full-width mark, which no space follows", () => {
    expect(firstSentence("議事録をまとめます。会議のあとに使います。")).toBe(
      "議事録をまとめます。",
    );
    expect(firstSentence("这个技能写发布说明！发布前使用。")).toBe("这个技能写发布说明！");
  });
});

describe("the kinds of work a pack has skills for (ADR-0137)", () => {
  const catalog: MountCatalog = {
    ...base,
    skillCount: 6,
    groups: [
      folder("marketing", "Ad copy, launch plans and newsletters. Use when a campaign starts.", 3),
      folder("engineering", "Release notes and code review. Use before a merge.", 1),
      folder("drafts", null, 1),
      folder("docs", "The guides of the pack. Read them first.", 0),
    ],
    skills: [
      skill("", "Says how the pack is used. Read it first."),
      skill("drafts/pitch", "Writes a pitch for an investor. Use before a round."),
      skill("engineering/release-notes", "Writes release notes."),
      skill("marketing/ads", "Writes ad copy."),
      skill("marketing/launch", "Plans a launch."),
      skill("marketing/newsletter", "Writes a newsletter."),
    ],
  };

  it("says a folder that holds skills by its first sentence, and any other skill by its own", () => {
    expect(kindsOf(catalog)).toEqual({
      kinds: [
        { path: "engineering/", jobs: "Release notes and code review", skills: 1 },
        { path: "marketing/", jobs: "Ad copy, launch plans and newsletters", skills: 3 },
        { path: "SKILL.md", jobs: "Says how the pack is used", skills: 1 },
        { path: "drafts/pitch/SKILL.md", jobs: "Writes a pitch for an investor", skills: 1 },
      ],
      skillCount: 6,
      beyond: 0,
    });
  });

  it("counts the skills that the answer it was read from names behind no line", () => {
    // A mount lists its first skills and its first folders: what is beyond them is counted.
    const found = kindsOf({ ...catalog, skillCount: 9 });
    expect(found.beyond).toBe(3);
    expect(renderKinds(found, WORDS)).toContain(
      "3 more skills are behind none of these lines: pack browse lists every folder.",
    );
  });

  it("prints a line a kind, with how a job of one goes on and that a job of none needs no search", () => {
    expect(renderKinds(kindsOf(catalog), WORDS)).toBe(
      [
        "The pack has skills for these kinds of work (6 skills); read once, the kinds hold for the conversation:",
        "engineering/: Release notes and code review",
        "marketing/: Ad copy, launch plans and newsletters",
        "SKILL.md: Says how the pack is used",
        "drafts/pitch/SKILL.md: Writes a pitch for an investor",
        "A job of one of these kinds begins with its skill: pack find finds it by two or three nouns of the job, kept to the kind's folder, and pack skill loads it by the path of its SKILL.md. A job of none of them needs no search.",
      ].join("\n"),
    );
    expect(renderKinds(kindsOf(base), WORDS)).toBe(
      "The pack has no skill: a job is done without one.",
    );
  });

  it("says how a job goes on by the lines to run, where its reader runs a line", () => {
    // Whoever reads the kinds from a command was told by no schema how a search is kept to a
    // folder: the search of a kind's folder is the line to type, and the load beside it.
    const lines = {
      ...WORDS,
      searchKind: "pack find ./acme <words> --in <the kind's folder>",
      loadFound: "pack skill ./acme <its path>",
    };
    expect(renderKinds(kindsOf(catalog), lines).split("\n").slice(5)).toEqual([
      "A job of one of these kinds begins with its skill. Find it by two or three nouns of the job, kept to the kind's folder: pack find ./acme <words> --in <the kind's folder>",
      "Load it by the path of its SKILL.md: pack skill ./acme <its path>",
      "A job of none of these kinds needs no search.",
    ]);
    // Without a line of its own for the load, the word for it and where the path goes.
    expect(
      renderKinds(kindsOf(catalog), { ...WORDS, searchKind: lines.searchKind })
        .split("\n")
        .at(-2),
    ).toBe("Load it by the path of its SKILL.md: pack skill <its path>");
    // That a job of none of the kinds needs no search is said only where every skill is
    // behind a line, as without the lines.
    const beyond = renderKinds(kindsOf({ ...catalog, skillCount: 9 }), lines).split("\n");
    expect(beyond.at(-1)).toBe("Load it by the path of its SKILL.md: pack skill ./acme <its path>");
    // The line that loads a skill a search found changes nothing where no search is a line.
    expect(renderKinds(kindsOf(catalog), { ...WORDS, loadFound: lines.loadFound })).toBe(
      renderKinds(kindsOf(catalog), WORDS),
    );
  });

  it("says every kind of a pack written in a script without capitals by its first sentence", () => {
    const sentence = "계약서와 약관을 검토하고 위험한 조항을 찾습니다.";
    const groups = Array.from({ length: 8 }, (_, at) =>
      folder(`area-${at}`, `${sentence} ${"서명하기 전에 쓰세요. ".repeat(20)}`, 2),
    );
    const lines = renderKinds(kindsOf({ ...base, skillCount: 16, groups }), WORDS).split("\n");
    expect(lines.slice(1, -1)).toEqual(
      groups.map((group) => `${group.path}/: ${sentence.slice(0, -1)}`),
    );
  });

  it("cuts every line to one length where they do not fit, so that none is said at another's cost", () => {
    const groups = Array.from({ length: 12 }, (_, at) =>
      folder(`area-${at}`, `${`job ${at} `.repeat(60)}end. Use it.`, 2),
    );
    const lines = renderKinds(kindsOf({ ...base, skillCount: 24, groups }), WORDS)
      .split("\n")
      .slice(1, -1);
    expect(lines).toHaveLength(12);
    expect(lines.join("\n").length + 1).toBeLessThanOrEqual(KINDS_MAX_LENGTH);
    expect(lines.every((line) => line.endsWith("…"))).toBe(true);
    const said = lines.map((line) => line.slice(line.indexOf(": ") + 2).length);
    expect(new Set(said).size).toBe(1);
    expect(said[0]).toBeGreaterThan(100);
  });

  it("names as many kinds as fit at forty characters each, and counts the rest", () => {
    const groups = Array.from({ length: 60 }, (_, at) =>
      folder(`area-${String(at).padStart(2, "0")}`, `${"job ".repeat(40)}end. Use it.`, 1),
    );
    const text = renderKinds(kindsOf({ ...base, skillCount: 60, groups }), WORDS);
    const lines = text.split("\n").slice(1, -1);
    expect(lines.join("\n").length + 1).toBeLessThanOrEqual(KINDS_MAX_LENGTH);
    const rest = lines.at(-1) ?? "";
    expect(rest).toMatch(/^and \d+ more kinds: pack browse lists every folder$/);
    expect(lines.length - 1 + Number(/\d+/.exec(rest)?.[0])).toBe(60);
    expect(lines[0]).toBe(`area-00/: ${"job ".repeat(10).slice(0, 39)}…`);
  });

  it("finds the length to cut long lines to in time that does not grow with their length", () => {
    const groups = Array.from({ length: 10 }, (_, at) =>
      folder(`area-${at}`, `${"job ".repeat(4_096)}end`, 1),
    );
    const started = Date.now();
    const text = renderKinds(kindsOf({ ...base, skillCount: 10, groups }), WORDS);
    expect(Date.now() - started).toBeLessThan(2_000);
    const lines = text.split("\n").slice(1, -1);
    expect(lines).toHaveLength(10);
    const length = lines.join("\n").length + 1;
    expect(length).toBeLessThanOrEqual(KINDS_MAX_LENGTH);
    // The greatest length that fits: a character more on each line would not.
    expect(length + lines.length).toBeGreaterThan(KINDS_MAX_LENGTH);
  });
});
