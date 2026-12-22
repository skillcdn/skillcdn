import { describe, expect, it } from "vitest";
import { parseRepoPath, type RepoPath } from "./repo-path.js";
import {
  describeListingProblem,
  describeOmittedFile,
  fitSkillListing,
  isHiddenSkill,
  SKILL_LISTING_MAX_BYTES,
  SKILL_LISTING_MAX_FILES,
  SKILL_LISTING_MAX_LENGTH,
  skillListingProblem,
} from "./skill-listing.js";

function path(value: string): RepoPath {
  const parsed = parseRepoPath(value);
  if (!parsed.ok) throw new Error(value);
  return parsed.value;
}

const file = (size = 10) => ({ size });

describe("what the skills extension lists", () => {
  it("lists a skill whose directory is named after it and whose files can all be served", () => {
    expect(
      skillListingProblem({ directory: path("skills/ads"), name: "ads", files: [file(), file()] }),
    ).toBeUndefined();
    expect(skillListingProblem({ directory: path(""), name: "anything", files: [file()] })).toBe(
      undefined,
    );
  });

  it("names the first reason a skill cannot be listed", () => {
    expect(
      skillListingProblem({ directory: path("skills/ads"), name: "ad-copy", files: [file()] }),
    ).toBe("name_directory_mismatch");
    expect(
      skillListingProblem({
        directory: path("skills/ads"),
        name: "ads",
        files: Array.from({ length: SKILL_LISTING_MAX_FILES + 1 }, () => file()),
      }),
    ).toBe("too_many_files");
    expect(
      skillListingProblem({
        directory: path("skills/ads"),
        name: "ads",
        files: [file(SKILL_LISTING_MAX_BYTES), file(1)],
      }),
    ).toBe("too_large");
  });

  it("tells the author which file the read limit keeps out of a skill, and that it is named", () => {
    const warning = describeOmittedFile({
      path: "skills/ads/data/fonts.json",
      size: 3_000_000,
      limit: 2_097_152,
    });
    expect(warning).toContain("skills/ads/data/fonts.json is over the read limit (3000000 bytes");
    expect(warning).toContain("the limit is 2097152");
    expect(warning).toContain("where to fetch it");
  });

  it("tells hidden skills from visible ones by their directory", () => {
    expect(isHiddenSkill(path(".claude/skills/ads"))).toBe(true);
    expect(isHiddenSkill(path("skills/.ads"))).toBe(true);
    expect(isHiddenSkill(path("skills/ads"))).toBe(false);
    expect(isHiddenSkill(path(""))).toBe(false);
  });

  it("explains every problem to the author", () => {
    for (const problem of [
      "name_directory_mismatch",
      "too_many_files",
      "too_large",
      "file_unavailable",
      "duplicate",
      "hidden",
      "uri_collision",
    ] as const) {
      expect(describeListingProblem(problem).length).toBeGreaterThan(20);
    }
    expect(describeListingProblem("duplicate", "skills/ads")).toContain("as skills/ads");
  });
});

describe("what skills/list names of a mount (ADR-0196)", () => {
  /** A skill whose name and description come to `length` characters together. */
  const skill = (name: string, length: number) => ({
    name,
    description: "d".repeat(length - name.length),
  });

  it("names the skills while their names and descriptions fit the bound, to the character", () => {
    const under = [skill("ads", 1000), skill("decks", 1000)];
    expect(fitSkillListing(under)).toEqual({ skills: 2, length: 2000, listed: true });
    const at = [skill("ads", 2000), skill("decks", SKILL_LISTING_MAX_LENGTH - 2000)];
    expect(fitSkillListing(at)).toEqual({
      skills: 2,
      length: SKILL_LISTING_MAX_LENGTH,
      listed: true,
    });
    const over = [skill("ads", 2000), skill("decks", SKILL_LISTING_MAX_LENGTH - 1999)];
    expect(fitSkillListing(over)).toEqual({
      skills: 2,
      length: SKILL_LISTING_MAX_LENGTH + 1,
      listed: false,
    });
  });

  it("names every skill or none: one more skill takes the whole list, not its last entries", () => {
    const skills = Array.from({ length: 5 }, (_, index) => skill(`skill-${index}`, 1000));
    expect(fitSkillListing(skills.slice(0, 4)).listed).toBe(true);
    expect(fitSkillListing(skills)).toEqual({ skills: 5, length: 5000, listed: false });
  });

  it("judges a mount by its own skills, so a folder of a pack that is over the bound may fit", () => {
    const pack = [
      ...Array.from({ length: 3 }, (_, index) => skill(`marketing-${index}`, 900)),
      ...Array.from({ length: 6 }, (_, index) => skill(`design-${index}`, 900)),
    ];
    expect(fitSkillListing(pack).listed).toBe(false);
    const folder = pack.filter((entry) => entry.name.startsWith("marketing-"));
    expect(fitSkillListing(folder)).toEqual({ skills: 3, length: 2700, listed: true });
  });

  it("counts what the index holds of a skill, and a mount without a skill is within the bound", () => {
    expect(fitSkillListing([])).toEqual({ skills: 0, length: 0, listed: true });
    expect(
      fitSkillListing([
        { name: undefined, description: undefined },
        { name: "ads", description: undefined },
      ]),
    ).toEqual({ skills: 2, length: 3, listed: true });
    // Characters as a string counts them, in every script.
    expect(fitSkillListing([{ name: "회의록", description: "회의록을 정리합니다." }]).length).toBe(
      14,
    );
  });
});
