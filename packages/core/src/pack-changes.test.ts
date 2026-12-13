import { describe, expect, it } from "vitest";
import { packChanges, type TreeFile } from "./pack-changes.js";
import {
  PUBLISH_CHANGES_NAMED,
  PUBLISH_OTHERS_NAMED,
  packArchivePath,
  packPath,
  restPackChangesSchema,
} from "./rest/packs.js";

const tree = (files: Record<string, string>): TreeFile[] =>
  Object.entries(files).map(([path, sha256]) => ({ path, sha256 }));

const NOTHING = {
  first: false,
  rules: { added: [], changed: [], removed: [], total: 0 },
  skills: { added: [], changed: [], removed: [], total: 0 },
  scripts: { items: [], total: 0 },
  others: { added: [], changed: [], removed: [], total: 0 },
};

describe("what a publication changes for the agents that read the pack", () => {
  it("says nothing changed of two equal trees", () => {
    const files = tree({ "SKILLCDN.md": "a", "skills/review/SKILL.md": "b", "docs/a.md": "c" });
    expect(packChanges(files, files)).toEqual(NOTHING);
  });

  it("names everything of a pack that was not there as added", () => {
    const changes = packChanges(
      undefined,
      tree({
        "SKILLCDN.md": "a",
        "team/SKILLCDN.md": "b",
        "skills/review/SKILL.md": "c",
        "skills/review/scripts/run.sh": "d",
        "skills/review/notes.md": "e",
        "docs/guide.md": "f",
        "docs/tool.py": "g",
      }),
    );
    expect(changes).toEqual({
      // Nothing was in place before it.
      first: true,
      rules: { added: ["SKILLCDN.md", "team/SKILLCDN.md"], changed: [], removed: [], total: 2 },
      skills: { added: ["skills/review"], changed: [], removed: [], total: 1 },
      // A script is a file under a skill's folder: the one beside the documents is a file.
      scripts: { items: ["skills/review/scripts/run.sh"], total: 1 },
      others: { added: ["docs/guide.md", "docs/tool.py"], changed: [], removed: [], total: 2 },
    });
    expect(restPackChangesSchema.safeParse(changes).success).toBe(true);
  });

  it("tells rule files, skills and scripts apart from the other files that changed", () => {
    const before = tree({
      "SKILLCDN.md": "a",
      "old/SKILLCDN.md": "a",
      "skills/review/SKILL.md": "b",
      "skills/review/check.PY": "c",
      "skills/gone/SKILL.md": "d",
      "skills/same/SKILL.md": "e",
      "skills/same/run.sh": "f",
      "docs/a.md": "g",
      "docs/b.md": "h",
      "docs/c.md": "i",
    });
    const after = tree({
      "SKILLCDN.md": "A",
      "new/SKILLCDN.md": "a",
      "skills/review/SKILL.md": "b",
      "skills/review/check.PY": "C",
      "skills/review/added.ps1": "j",
      "skills/new/SKILL.md": "k",
      "skills/same/SKILL.md": "e",
      "skills/same/run.sh": "f",
      "docs/a.md": "G",
      "docs/b.md": "h",
      "docs/d.md": "l",
    });
    expect(packChanges(before, after)).toEqual({
      first: false,
      rules: {
        added: ["new/SKILLCDN.md"],
        changed: ["SKILLCDN.md"],
        removed: ["old/SKILLCDN.md"],
        total: 3,
      },
      skills: {
        added: ["skills/new"],
        // Changed by a file under it, its `SKILL.md` being as it was.
        changed: ["skills/review"],
        removed: ["skills/gone"],
        total: 3,
      },
      // By extension, whatever its case; an unchanged script is not named.
      scripts: { items: ["skills/review/added.ps1", "skills/review/check.PY"], total: 2 },
      others: { added: ["docs/d.md"], changed: ["docs/a.md"], removed: ["docs/c.md"], total: 3 },
    });
  });

  it("takes a skill at the root for the folder of every file, and a skill within a skill for both", () => {
    const before = tree({ "SKILL.md": "a", "inner/SKILL.md": "b", "inner/run.js": "c" });
    const after = tree({ "SKILL.md": "a", "inner/SKILL.md": "b", "inner/run.js": "C" });
    expect(packChanges(before, after)).toEqual({
      ...NOTHING,
      skills: { added: [], changed: [".", "inner"], removed: [], total: 2 },
      scripts: { items: ["inner/run.js"], total: 1 },
    });
  });

  it("names the first of a long list and counts the rest", () => {
    const many = Object.fromEntries(
      Array.from({ length: PUBLISH_CHANGES_NAMED + 7 }, (_, index) => [
        `skills/s${String(index).padStart(3, "0")}/SKILL.md`,
        "a",
      ]),
    );
    const changes = packChanges(undefined, tree(many));
    expect(changes.skills.added).toHaveLength(PUBLISH_CHANGES_NAMED);
    expect(changes.skills.added[0]).toBe("skills/s000");
    expect(changes.skills.total).toBe(PUBLISH_CHANGES_NAMED + 7);
  });

  it("names the first of the other files in path order across their lists, and counts them all", () => {
    const page = (index: number): string => `docs/p${String(index).padStart(3, "0")}.md`;
    const count = PUBLISH_OTHERS_NAMED + 5;
    // The even pages were there and change, the odd ones are new, and one page before them went.
    const before = tree({
      "docs/a.md": "a",
      ...Object.fromEntries(
        Array.from({ length: count }, (_, index) => [page(index), "a"]).filter(
          (_, index) => index % 2 === 0,
        ),
      ),
    });
    const after = tree(
      Object.fromEntries(Array.from({ length: count }, (_, index) => [page(index), "b"])),
    );
    const { others } = packChanges(before, after);
    expect(others.total).toBe(count + 1);
    expect(others.removed).toEqual(["docs/a.md"]);
    const named = [...others.added, ...others.changed, ...others.removed].sort();
    expect(named).toHaveLength(PUBLISH_OTHERS_NAMED);
    expect(named).toEqual([
      "docs/a.md",
      ...Array.from({ length: PUBLISH_OTHERS_NAMED - 1 }, (_, index) => page(index)),
    ]);
    expect(others.changed[0]).toBe(page(0));
    expect(others.added[0]).toBe(page(1));
  });
});

describe("the paths of a pack published to the directory", () => {
  it("are the REST API's, under the kind packs", () => {
    const pack = { owner: "acme", name: "handbook" };
    expect(packPath(pack)).toBe("/api/v1/packs/local/acme/handbook");
    expect(packArchivePath(pack)).toBe("/api/v1/packs/local/acme/handbook/archive");
  });
});
