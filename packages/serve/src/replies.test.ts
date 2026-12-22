import { MCP_RESULT_MAX_BYTES, type RepoPath, type SkillResult } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { fitsReply, problem, skillReply } from "./replies.js";

const skill = (patch: Partial<SkillResult> = {}): SkillResult => ({
  path: "skills/write/SKILL.md" as RepoPath,
  mount: {
    repository: "acme/skills",
    ref: undefined,
    commit: "abc",
    path: "" as RepoPath,
    verified: true,
    truncated: false,
    skillUri: "skill://gh/acme/skills",
  },
  name: "write",
  directory: "skills/write" as RepoPath,
  description: "Write a result.",
  license: undefined,
  compatibility: undefined,
  allowedTools: undefined,
  metadata: {},
  body: "Required instructions.",
  files: [],
  filesTruncated: false,
  included: [],
  warnings: [],
  rules: undefined,
  translations: {},
  complete: true,
  ...patch,
});

/** What load_skill writes of the skill: its first page, or one that continues it. */
const written = (patch: Partial<SkillResult> = {}, continued = false): string =>
  skillReply(skill(patch), continued).content[0]?.text ?? "";

describe("MCP context projections", () => {
  it("carries one representation, the text, and no structured copy", () => {
    const result = skillReply(skill());
    expect(Object.keys(result)).toEqual(["content"]);
    expect(result.content).toEqual([
      { type: "text", text: expect.stringContaining("Skill: write") },
    ]);
  });

  it("names every supporting file of a large skill on the first page, within a byte bound", () => {
    const files = Array.from(
      { length: 50 },
      (_, index) => `skills/write/reference/topic-${String(index).padStart(2, "0")}.md` as RepoPath,
    );
    const listed = written({ files });
    for (const file of files) expect(listed).toContain(`- ${file}\n`);
    expect(listed).not.toContain("for all supporting files");
    const long = Array.from(
      { length: 50 },
      (_, index) => `skills/write/${"deep/".repeat(20)}file-${index}.md` as RepoPath,
    );
    const cut = written({ files: long });
    expect(cut).toContain("- skills/write/deep/");
    expect(cut).toContain('(browse_repo {"path":"skills/write"} for all supporting files)');
  });

  it("bounds errors after JSON escaping as well as their source text", () => {
    const result = problem(String.fromCodePoint(1).repeat(30_000));
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(MCP_RESULT_MAX_BYTES);
    expect(fitsReply(result)).toBe(true);
    expect(result.isError).toBe(true);
  });

  it("keeps missing required context ahead of optional author warnings", () => {
    const warning = "Required file unavailable in this snapshot: skills/write/rules.md.";
    const text = written({
      warnings: [
        "Optional field one ignored.",
        "Optional field two ignored.",
        "Optional field three ignored.",
        warning,
      ],
      complete: false,
    });
    expect(text).toContain(warning);
    expect(text).toContain("incomplete");
  });

  it("names what the first page shortened, and the linked files it did not resolve", () => {
    const references = Array.from({ length: 9 }, (_, index) => ({
      path: `skills/write/references/page-${index}.md`,
      href: `references/page-${index}.md`,
      status: "available" as const,
    }));
    const text = written({
      description: "Long discovery description. ".repeat(80),
      warnings: ["One.", "Two.", "Three.", "Four.", "Five."],
      references,
    });
    expect(text).toContain(
      "Abbreviated above: the description, the warnings (3 of 5). The instructions below are whole; read_repo_file skills/write/SKILL.md has the source.",
    );
    // Five are resolved; the other four are named by the file each points to.
    expect(text).toContain(
      "4 more linked files, not resolved above: skills/write/references/page-5.md, skills/write/references/page-6.md, skills/write/references/page-7.md, skills/write/references/page-8.md. Each is linked where the text names it",
    );
    // A description that is only written on several lines is whole on one, and nothing is
    // said of it; nor of references that are all resolved.
    const whole = written({
      description: "Writes\n  a result.",
      references: references.slice(0, 5),
    });
    expect(whole).toContain("Description: Writes a result.");
    expect(whole).not.toContain("Abbreviated");
    expect(whole).not.toContain("more linked file");
    // More paths than the line has room for are counted.
    const many = Array.from({ length: 80 }, (_, index) => ({
      path: `skills/write/references/a-long-name-of-a-page-${index}.md`,
      href: `references/a-long-name-of-a-page-${index}.md`,
      status: "available" as const,
    }));
    const counted = written({ references: many });
    expect(counted).toMatch(/75 more linked files, not resolved above: .*, and \d+ more\. Each/);
  });

  it("does not repeat optional discovery metadata on continuation pages", () => {
    const text = written(
      {
        description: "Long discovery description. ".repeat(80),
        metadata: { audience: "people" },
        files: ["skills/write/guide.md" as RepoPath],
        references: [{ path: "skills/write/guide.md", href: "guide.md", status: "available" }],
      },
      true,
    );
    expect(text).toContain("Required instructions.");
    expect(text).not.toContain("Long discovery description");
    expect(text).not.toContain("Abbreviated");
    expect(text).not.toContain("Supporting files");
  });

  it("says the license of a skill on its first page, and no second time on a later one", () => {
    const license = { kind: "permissive", name: "MIT", source: "LICENSE" as RepoPath } as const;
    const sourceUrl = "https://git.example/acme/skills/blob/abc/skills/write/SKILL.md";
    const served = { license: "MIT", serving: { license, full: true, sourceUrl } };
    expect(written(served)).toContain("\nLicense: MIT (LICENSE)\n");
    const later = written(served, true);
    expect(later).toContain("Skill: write\nSource: ");
    expect(later).toContain("Required instructions.");
    expect(later).not.toContain("License:");
    // A skill that is only described says why whatever was asked: the license is the reason.
    const described = written(
      {
        body: "",
        serving: {
          license: { kind: "restrictive", name: "FSL-1.1-ALv2", source: "LICENSE" as RepoPath },
          full: false,
          sourceUrl,
        },
      },
      true,
    );
    expect(described).toContain("License: FSL-1.1-ALv2 (LICENSE)");
    expect(described).toContain("Described only:");
  });
});
