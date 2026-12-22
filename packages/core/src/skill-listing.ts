import { baseName, isHiddenPath } from "./repo-layout.js";
import type { RepoPath } from "./repo-path.js";

/**
 * Which skills the MCP skills extension lists (ADR-0025, ADR-0033): a host holds a skill as a
 * whole, so the skill has to be one a host can hold. A file over the read limit is left out of
 * the skill and named in its document with where to fetch it; the skill is listed without it.
 * The skills that cannot be listed stay available through the tools, and the reason is reported.
 * A skill that can be is served by its URI, and `skills/list` names the ones of a mount while
 * they are few enough to say in every request (`fitSkillListing`, ADR-0196).
 */

/** The extension's own bounds for one skill. */
export const SKILL_LISTING_MAX_FILES = 512;
export const SKILL_LISTING_MAX_BYTES = 16 * 1024 * 1024;

export type SkillListingProblem =
  /** The directory is not named after the skill, which the extension's URI rule requires. */
  | "name_directory_mismatch"
  | "too_many_files"
  | "too_large"
  /** A file of the skill within the read limit was not stored, so it cannot be served whole. */
  | "file_unavailable"
  /** Identical to a skill listed at another path. */
  | "duplicate"
  /** Under a hidden directory while the repository has visible skills. */
  | "hidden"
  /** A root skill whose name is also a directory of the repository, so its URI would be ambiguous. */
  | "uri_collision";

export interface SkillListingFile {
  readonly size: number;
}

export interface SkillListingInput {
  readonly directory: RepoPath;
  readonly name: string;
  /** Every served file of the skill within the read limit, its own manifest included. */
  readonly files: readonly SkillListingFile[];
}

/**
 * Why a skill cannot be listed on its own, before its files are fetched and before duplicates
 * and hidden copies are considered.
 */
export function skillListingProblem(input: SkillListingInput): SkillListingProblem | undefined {
  if (input.directory.length > 0 && baseName(input.directory) !== input.name) {
    return "name_directory_mismatch";
  }
  if (input.files.length > SKILL_LISTING_MAX_FILES) return "too_many_files";
  if (input.files.reduce((total, file) => total + file.size, 0) > SKILL_LISTING_MAX_BYTES) {
    return "too_large";
  }
  return undefined;
}

/**
 * The warning a skill carries for each file the read limit keeps out of it: the author learns
 * that the skill is served without the file, and that the served document says where it is.
 */
export function describeOmittedFile(file: {
  readonly path: string;
  readonly size: number;
  readonly limit: number;
}): string {
  return `${file.path} is over the read limit (${file.size} bytes; the limit is ${file.limit}) and is left out of the skill; the served SKILL.md names it with where to fetch it.`;
}

/**
 * The most the names and descriptions of the skills the extension serves inside a mount come to
 * together, in characters, for `skills/list` to name them (ADR-0196). A host that implements the
 * extension gives its model a name and a description for every skill a listing names, in every
 * request, so a listing is kept to what every request can carry. The same at every deployment
 * and from the command: a pack lists the same skills wherever it is served.
 */
export const SKILL_LISTING_MAX_LENGTH = 4000;

/** What `skills/list` names of a mount, and the two numbers that decide it. */
export interface SkillListingFit {
  /** How many skills the extension serves inside the mount. */
  readonly skills: number;
  /** What their names and descriptions come to together, in characters. */
  readonly length: number;
  /** Whether `skills/list` names them: every one, or none. */
  readonly listed: boolean;
}

/**
 * Whether `skills/list` names the skills the extension serves inside a mount, given each by the
 * name and the description the index holds of it: all of them while those come to at most
 * `SKILL_LISTING_MAX_LENGTH` characters together, and none over it, since the first skills of a
 * list read as the whole of it. A skill the listing does not name is served by its URI all the
 * same, and a folder of the mount is judged by its own skills when it is mounted by itself.
 */
export function fitSkillListing(
  skills: readonly {
    readonly name?: string | undefined;
    readonly description?: string | undefined;
  }[],
): SkillListingFit {
  const length = skills.reduce(
    (total, skill) => total + (skill.name?.length ?? 0) + (skill.description?.length ?? 0),
    0,
  );
  return { skills: skills.length, length, listed: length <= SKILL_LISTING_MAX_LENGTH };
}

/** A skill under a hidden directory is one a person did not mean to publish as such. */
export function isHiddenSkill(directory: RepoPath): boolean {
  return directory.length > 0 && isHiddenPath(directory);
}

export function describeListingProblem(problem: SkillListingProblem, detail?: string): string {
  switch (problem) {
    case "name_directory_mismatch":
      return "Not listed through the skills extension: the directory must be named after the skill.";
    case "too_many_files":
      return `Not listed through the skills extension: a skill may have at most ${SKILL_LISTING_MAX_FILES} files.`;
    case "too_large":
      return `Not listed through the skills extension: a skill may total at most ${SKILL_LISTING_MAX_BYTES} bytes.`;
    case "file_unavailable":
      return `Not listed through the skills extension: a file of the skill could not be served whole${detail === undefined ? "" : ` (${detail})`}.`;
    case "duplicate":
      return `Listed once through the skills extension${detail === undefined ? "" : `, as ${detail}`}: this copy is identical.`;
    case "hidden":
      return "Not listed or searched: a skill under a hidden directory is discoverable only when the repository has no visible skill.";
    case "uri_collision":
      return `Not listed through the skills extension: the repository has a directory named after the root skill${detail === undefined ? "" : ` (${detail})`}.`;
  }
}
