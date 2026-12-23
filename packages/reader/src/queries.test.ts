import type { IndexEntry } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import {
  countEntries,
  findSkills,
  getEntry,
  getManifest,
  listDirectory,
  listEntries,
  listSkillFiles,
} from "./queries.js";
import { entryOf } from "./testing/pack.js";

const at = (path: string, patch: Partial<IndexEntry> = {}) =>
  entryOf({ path, blobSha: path, ...patch });
const skill = (directory: string, name: string) =>
  at(`${directory}/SKILL.md`, { kind: "skill", skillDir: directory, name });

// Two skills, one with files of its own, and documents outside them; not in path order, which no
// store promises.
const entries = [
  at("docs_extra/notes.md"),
  at("docs/releasing.md"),
  skill("skills/release-notes", "release-notes"),
  skill("skills/incident-review", "Incident-Review"),
  at("skills/release-notes/scripts/collect.sh", {
    kind: "other",
    skillDir: "skills/release-notes",
    searchable: false,
  }),
  at("skills/release-notes/references/style.md", { skillDir: "skills/release-notes" }),
  at("packages/a/SKILLCDN.md", { kind: "manifest", searchable: false }),
  at("SKILLCDN.md", { kind: "manifest", searchable: false }),
  at("README.md", { visible: false }),
];
const pathsOf = (listed: readonly { readonly path: string }[]) => listed.map(({ path }) => path);

describe("what a mount offers", () => {
  it("is its skills, and the documents that come with none of them, in path order", () => {
    expect(pathsOf(listEntries(entries, "", 10, "skills"))).toEqual([
      "skills/incident-review/SKILL.md",
      "skills/release-notes/SKILL.md",
    ]);
    expect(pathsOf(listEntries(entries, "", 10, "documents_outside_skills"))).toEqual([
      "docs/releasing.md",
      "docs_extra/notes.md",
    ]);
    expect(pathsOf(listEntries(entries, "", 1, "skills"))).toEqual([
      "skills/incident-review/SKILL.md",
    ]);
    expect(countEntries(entries, "")).toEqual({ skills: 2, documents: 2 });
  });

  it("is what is under the mounted path, a skill's own files coming with it there too", () => {
    expect(pathsOf(listEntries(entries, "docs", 10, "documents_outside_skills"))).toEqual([
      "docs/releasing.md",
    ]);
    const inSkill = "skills/release-notes";
    expect(listEntries(entries, inSkill, 10, "documents_outside_skills")).toEqual([]);
    expect(countEntries(entries, inSkill)).toEqual({ skills: 1, documents: 0 });
    // Mounted below the skill, its files are documents like any other.
    const below = `${inSkill}/references`;
    expect(countEntries(entries, below)).toEqual({ skills: 0, documents: 1 });
    expect(countEntries(entries, "nowhere")).toEqual({ skills: 0, documents: 0 });
  });
});

describe("a skill that is asked for", () => {
  it("answers to its name, to its name in another case, and to its directory", () => {
    const found = (name: string, directory?: string, mountPath = "") =>
      findSkills(entries, mountPath, { name, directory }, 5).map((entry) => entry.name);
    expect(found("release-notes")).toEqual(["release-notes"]);
    expect(found("incident-review")).toEqual(["Incident-Review"]);
    expect(found("skills/incident-review", "skills/incident-review")).toEqual(["Incident-Review"]);
    expect(found("release-notes", undefined, "docs")).toEqual([]);
  });

  it("is the one of exactly that name before one that differs in case", () => {
    const both = [skill("a", "Tides"), skill("b", "tides")];
    expect(findSkills(both, "", { name: "tides", directory: undefined }, 5)).toEqual([
      both[1],
      both[0],
    ]);
  });

  it("has its files listed without its manifest", () => {
    const files = [
      "skills/release-notes/references/style.md",
      "skills/release-notes/scripts/collect.sh",
    ];
    expect(listSkillFiles(entries, "skills/release-notes", 10)).toEqual(files);
    expect(listSkillFiles(entries, "skills/release-notes", 1)).toEqual(files.slice(0, 1));
  });
});

describe("a directory", () => {
  it("lists its subdirectories, then its files with their sizes, and nothing left out", () => {
    const directory = (path: string) => ({ path, kind: "directory", size: undefined });
    expect(listDirectory(entries, "", 10)).toEqual([
      directory("docs"),
      directory("docs_extra"),
      directory("packages"),
      directory("skills"),
      { path: "SKILLCDN.md", kind: "file", size: 10 },
    ]);
    expect(listDirectory(entries, "skills/release-notes", 10)).toEqual([
      directory("skills/release-notes/references"),
      directory("skills/release-notes/scripts"),
      { path: "skills/release-notes/SKILL.md", kind: "file", size: 10 },
    ]);
    expect(listDirectory(entries, "skills/release-notes", 2)).toHaveLength(2);
    expect(listDirectory(entries, "nowhere", 10)).toEqual([]);
    expect(listDirectory(entries, "docs/releasing.md", 10)).toEqual([]);
    expect(getEntry(entries, "README.md")).toBeUndefined();
  });
});

describe("the manifest that governs a mount", () => {
  it("is the one of the mounted directory, or the nearest above it", () => {
    const over = (mountPath: string) => getManifest(entries, mountPath)?.path;
    expect(over("")).toBe("SKILLCDN.md");
    expect(over("skills")).toBe("SKILLCDN.md");
    expect(over("packages/b")).toBe("SKILLCDN.md");
    expect(over("packages/a")).toBe("packages/a/SKILLCDN.md");
    expect(over("packages/a/deep/er")).toBe("packages/a/SKILLCDN.md");
    expect(getManifest([at("docs/a.md")], "docs")).toBeUndefined();
  });
});
