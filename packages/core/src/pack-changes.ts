import { REPO_MANIFEST_FILE, SKILL_MANIFEST_FILE } from "./repo-layout.js";
import {
  PUBLISH_CHANGES_NAMED,
  PUBLISH_OTHERS_NAMED,
  PUBLISH_SCRIPT_EXTENSIONS,
  type RestPackChangeList,
  type RestPackChanges,
} from "./rest/packs.js";

// What a publication changes for the agents that read the pack (ADR-0173): the files an agent
// takes as instructions, told apart from everything else by their paths alone. A rule file is a
// `SKILLCDN.md` anywhere in the tree; a skill is the folder of a `SKILL.md`, and changed when any
// file under it is; a script is a file under a skill's folder that a skill could have an agent
// run, by its extension. The other files are named too, fewer of them and counted across their
// three lists, so that a publisher sees what it sent arrive (ADR-0174). Nothing is read: two trees
// are compared by path and digest.

/** A file of a tree: its path from the root, and a digest of its bytes. */
export interface TreeFile {
  readonly path: string;
  readonly sha256: string;
}

const lastSegment = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const byPath = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The folders that hold a skill, the root as the empty string. */
function skillFoldersOf(files: readonly TreeFile[]): Set<string> {
  return new Set(
    files
      .filter((file) => lastSegment(file.path) === SKILL_MANIFEST_FILE)
      .map((file) => folderOf(file.path)),
  );
}

/** The folders of `folders` a path lies under, the folder of a skill at the root holding every path. */
function foldersHolding(path: string, folders: ReadonlySet<string>): string[] {
  const holding: string[] = folders.has("") ? [""] : [];
  for (let slash = path.indexOf("/"); slash !== -1; slash = path.indexOf("/", slash + 1)) {
    const folder = path.slice(0, slash);
    if (folders.has(folder)) {
      holding.push(folder);
    }
  }
  return holding;
}

function isScript(path: string): boolean {
  const name = lastSegment(path).toLowerCase();
  return PUBLISH_SCRIPT_EXTENSIONS.some((extension) => name.endsWith(extension));
}

function listOf(added: string[], changed: string[], removed: string[]): RestPackChangeList {
  const named = (paths: string[]): string[] => paths.sort(byPath).slice(0, PUBLISH_CHANGES_NAMED);
  return {
    total: added.length + changed.length + removed.length,
    added: named(added),
    changed: named(changed),
    removed: named(removed),
  };
}

/**
 * The other files added, changed and removed: the first {@link PUBLISH_OTHERS_NAMED} of them in
 * path order are named, whichever list each is in, and all are counted.
 */
function othersOf(added: string[], changed: string[], removed: string[]): RestPackChangeList {
  const named = new Set(
    [...added, ...changed, ...removed].sort(byPath).slice(0, PUBLISH_OTHERS_NAMED),
  );
  const kept = (paths: string[]): string[] => paths.filter((path) => named.has(path)).sort(byPath);
  return {
    total: added.length + changed.length + removed.length,
    added: kept(added),
    changed: kept(changed),
    removed: kept(removed),
  };
}

/**
 * What a tree changes compared with the one before it; `before` left out, nothing was in place,
 * so that everything is added and `first` is true. A skill is named by its folder, the one at the
 * root by `.`.
 */
export function packChanges(
  before: readonly TreeFile[] | undefined,
  after: readonly TreeFile[],
): RestPackChanges {
  const was = new Map((before ?? []).map((file) => [file.path, file.sha256]));
  const is = new Map(after.map((file) => [file.path, file.sha256]));
  const added = [...is.keys()].filter((path) => !was.has(path));
  const removed = [...was.keys()].filter((path) => !is.has(path));
  const changed = [...is.keys()].filter((path) => was.has(path) && was.get(path) !== is.get(path));
  const touched = [...added, ...changed, ...removed];

  const isRule = (path: string): boolean => lastSegment(path) === REPO_MANIFEST_FILE;
  const rules = listOf(added.filter(isRule), changed.filter(isRule), removed.filter(isRule));

  const skillsBefore = skillFoldersOf(before ?? []);
  const skillsAfter = skillFoldersOf(after);
  const everySkill = new Set([...skillsBefore, ...skillsAfter]);
  const touchedSkills = new Set(touched.flatMap((path) => foldersHolding(path, everySkill)));
  const nameOf = (folder: string): string => (folder === "" ? "." : folder);
  const skills = listOf(
    [...skillsAfter].filter((folder) => !skillsBefore.has(folder)).map(nameOf),
    [...skillsAfter]
      .filter((folder) => skillsBefore.has(folder) && touchedSkills.has(folder))
      .map(nameOf),
    [...skillsBefore].filter((folder) => !skillsAfter.has(folder)).map(nameOf),
  );

  const scripts = [...added, ...changed]
    .filter((path) => isScript(path) && foldersHolding(path, skillsAfter).length > 0)
    .sort(byPath);

  const isOther = (path: string): boolean =>
    !isRule(path) && foldersHolding(path, everySkill).length === 0;
  const others = othersOf(added.filter(isOther), changed.filter(isOther), removed.filter(isOther));

  return {
    first: before === undefined,
    rules,
    skills,
    scripts: { items: scripts.slice(0, PUBLISH_CHANGES_NAMED), total: scripts.length },
    others,
  };
}
