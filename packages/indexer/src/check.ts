import { stat } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import type { IndexEntry } from "@skillcdn/core";
import {
  BROWSE_DEFAULT_LIMIT,
  browseCatalogFiles,
  type CatalogFile,
  CONTEXT_BLOCK_REACH,
  catalogGroups,
  classifyRepoFile,
  contextPageCuts,
  countContextPages,
  describeLicense,
  FIND_LIST_SKILLS_MAX,
  fitInstructions,
  fitKinds,
  fitSkillListing,
  folderOverview,
  INSTRUCTIONS_MAX_LENGTH,
  type IndexDiagnostic,
  type IndexLimits,
  isBinaryPath,
  isImagePath,
  isWithinRepoPath,
  KINDS_MAX_LENGTH,
  kindsOf,
  LOCAL_HOST_KEY,
  MCP_RESULT_MAX_BYTES,
  type MountCatalog,
  outlineMarkdown,
  parentDirectory,
  parseRepoPath,
  READ_FILE_DEFAULT_LIMIT,
  type RepoPath,
  ROOT_PATH,
  SKILL_LISTING_MAX_LENGTH,
  SKILL_PAGE_BYTES,
  type SkillListingFit,
  sectionsOf,
  skillUriPrefix,
  splitFrontMatter,
} from "@skillcdn/core";
import { INDEX_VERSION, type UnservedReason } from "./build-index.js";
import { readDirectory } from "./read-directory.js";

// The `check` role: a working tree read by the same indexer that reads a commit, and a report
// of what an agent would get. For repository authors, before they push; it needs no database
// and no git host, and it executes nothing from the directory.

export interface CheckOptions {
  readonly directory: string;
  readonly limits: IndexLimits;
  /** Where the report goes. */
  readonly write: (text: string) => void;
  /**
   * What ran the check, with its version, as `skillcdn 0.6.0`: the first line of the report
   * names it beside the version of the reading rules, so that a report says what wrote it.
   */
  readonly command?: string | undefined;
  /**
   * The line that says where the rest of what a pack is made of is said, for a caller that has
   * such a place: the command's `skillcdn help pack says the rest.` A directory that holds no
   * pack is told what makes one, then this line (ADR-0174).
   */
  readonly packHelp?: string | undefined;
  /**
   * Asks whether the files of other packs the directory links to are there (ADR-0120), for a
   * caller that can reach a deployment: an answer per reference, in the order given, `found`
   * left out where it could not be learned, with why in `detail`. Left out, the report lists
   * the references and asks nothing. A file that is not there fails the check.
   */
  readonly verifyPackReferences?:
    | ((references: readonly PackReferenceAsked[]) => Promise<readonly PackReferenceVerdict[]>)
    | undefined;
}

export interface PackReferenceAsked {
  /** The pack, as an address without a ref: `gh/<owner>/<repo>`. */
  readonly pack: string;
  readonly path: string;
}

export interface PackReferenceVerdict {
  readonly found?: boolean | undefined;
  readonly detail?: string | undefined;
}

/** Something an author may want to know of a pack and nothing is wrong with: it never fails a check. */
export interface CheckNote {
  /** What the note is of: `skills`, `documents`, the manifest's path, or a document's. */
  readonly subject: string;
  /**
   * `skill_large`, `served_large`, `page_cut`, `manifest_only`, `no_headings`, `no_title` or
   * `section_large`.
   */
  readonly code: string;
  readonly message: string;
}

/** A warning the reading rules give of a manifest's or a skill's front matter. */
export interface CheckWarning {
  readonly path: string;
  readonly message: string;
}

/**
 * What a check finds in a directory, as data: what `checkDirectory` prints as its diagnostics,
 * its notes and its warnings, for a caller that answers with them (ADR-0173).
 */
export interface DirectoryReview {
  /** What fails a check, as the report names it: path, code and message. */
  readonly diagnostics: readonly IndexDiagnostic[];
  readonly notes: readonly CheckNote[];
  readonly warnings: readonly CheckWarning[];
  /**
   * Whether the directory holds a pack: a manifest at its root, a skill or a document. One
   * that holds none fails a check and is not published (ADR-0174); {@link NO_PACK} says so.
   */
  readonly pack: boolean;
  /** Whether the directory has a manifest at its root. */
  readonly manifest: boolean;
  readonly skills: number;
  /** The documents outside the skills. */
  readonly documents: number;
  readonly fileCount: number;
  /** Whether the directory is over the indexing limits, so that its index is partial. */
  readonly truncated: boolean;
}

/** How many not-served paths the report names. */
const NAMED_NOT_SERVED = 12;
/** How many notes the report lists in full. */
const NAMED_NOTES = 12;
/** How many of the files a large skill includes the report names, the largest first. */
const NAMED_INCLUDES = 8;
/** How many documents a note of several names. */
const NAMED_IN_NOTE = 5;

const counted = (count: number, one: string, many = `${one}s`): string =>
  `${count} ${count === 1 ? one : many}`;

/** The first `named` of `paths`, and how many more there are. */
const firstOf = (paths: readonly string[], named: number): string =>
  `${paths.slice(0, named).join(", ")}${paths.length > named ? `, and ${paths.length - named} more` : ""}`;

/**
 * What is said of a directory that holds no pack, after its name (ADR-0174): by the report of a
 * check, by the command where it does not publish one, and by a deployment that refuses one.
 */
export const NO_PACK = "holds no pack: no SKILLCDN.md at its root, no skill and no document.";

/**
 * What makes a directory a pack, a sentence a line, said after {@link NO_PACK} by the report of
 * a check and by the command; the command's `help pack` begins with the same lines.
 */
export const WHAT_MAKES_A_PACK: readonly string[] = [
  "A skill is a folder with a SKILL.md, whose front matter gives its name and description.",
  'A document is Markdown or JSON under docs/, or under what "documents" in a SKILLCDN.md names.',
];

/**
 * Why the files that are not served are not, a line a reason (ADR-0174): what their writer can
 * act on first, then what was withheld on purpose. Together the lines name as many paths as
 * the one line they replaced did.
 */
function notServedLines(reasons: ReadonlyMap<string, UnservedReason>): string[] {
  const documents: string[] = [];
  const otherKinds: string[] = [];
  const excluded: string[] = [];
  const closed: string[] = [];
  const hidden: string[] = [];
  // The scopes the files outside stand in, by their manifests: what each reads documents from.
  const scopes = new Map<string, Extract<UnservedReason, { kind: "outside" }>>();
  for (const [path, reason] of [...reasons].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (reason.kind === "outside") {
      scopes.set(reason.manifest ?? "", reason);
      (classifyRepoFile(pathOf(path)) === "other" ? otherKinds : documents).push(path);
    } else {
      ({ excluded, closed, hidden })[reason.kind].push(path);
    }
  }
  const [scope, ...others] = [...scopes.values()];
  const directories = (scope?.documents ?? [])
    .map((directory) => (directory === "" ? "./" : `${directory}/`))
    .join(", ");
  const where =
    scope === undefined || others.length > 0
      ? 'docs/ beside the SKILLCDN.md nearest above each file, or what its "documents" names'
      : scope.manifest === undefined
        ? `${directories || "none"} here: no SKILLCDN.md above them names others in "documents"`
        : `${directories || "none"} here, from "documents" in ${scope.manifest}, docs/ where it is left out`;
  const groups = [
    [`Markdown or JSON outside the directories documents are read from (${where})`, documents],
    [
      documents.length > 0
        ? "of other kinds and outside them too (under one, listed and read, never searched)"
        : `of other kinds and outside the directories documents are read from (${where}; under one, listed and read, never searched)`,
      otherKinds,
    ],
    ['excluded by "exclude" in a SKILLCDN.md', excluded],
    ["under a SKILLCDN.md that could not be read, which closes its directory", closed],
    ["hidden: a name on the path begins with a dot, and nothing declares it", hidden],
  ] as const;
  const said = groups.filter(([, paths]) => paths.length > 0);
  const named = Math.max(1, Math.floor(NAMED_NOT_SERVED / said.length));
  return said.map(
    ([why, paths]) => `- ${why}: ${counted(paths.length, "file")} (${firstOf(paths, named)})\n`,
  );
}

function pathOf(text: string): RepoPath {
  const parsed = parseRepoPath(text);
  return parsed.ok ? parsed.value : ROOT_PATH;
}

/** The most folders the line of the folders that fit names: the rest are counted. */
const FITTING_FOLDERS_SHOWN = 8;

/**
 * The folders of a pack whose skills `skills/list` names where the folder is connected by its
 * own address (ADR-0196), for a pack that is over the bound at its root: the highest ones that
 * fit, each holding more than one of the skills, in path order. A folder over the bound is gone
 * into, so that none is named whose address would list nothing; a folder of one skill is that
 * skill's own and says nothing an author can use.
 */
function foldersThatFit(
  listed: readonly IndexEntry[],
): readonly { readonly folder: string; readonly fit: SkillListingFit }[] {
  const found: { folder: string; fit: SkillListingFit }[] = [];
  const within = (folder: string, skills: readonly IndexEntry[]): void => {
    const children = new Map<string, IndexEntry[]>();
    for (const skill of skills) {
      const directory = skill.skillDir ?? "";
      const below = folder === "" ? directory : directory.slice(folder.length + 1);
      const segment = below.split("/")[0] ?? "";
      // The skill whose folder this is stands in it, not under it.
      if (segment === "") continue;
      const child = folder === "" ? segment : `${folder}/${segment}`;
      const held = children.get(child);
      if (held === undefined) children.set(child, [skill]);
      else held.push(skill);
    }
    for (const [child, held] of children) {
      if (held.length < 2) continue;
      const fit = fitSkillListing(held);
      if (fit.listed) found.push({ folder: child, fit });
      else within(child, held);
    }
  };
  within("", listed);
  return found;
}

function warningsLine(entry: IndexEntry, indent: string): string {
  const warnings = entry.frontMatter?.warnings ?? [];
  return warnings.length === 0
    ? `${indent}warnings: none\n`
    : `${indent}warnings:\n${warnings.map((warning) => `${indent}- ${warning}\n`).join("")}`;
}

/** Where the manifest says the pack is listed (ADR-0209), a line an address: one may hold a comma. */
function listingsLine(entry: IndexEntry, indent: string): string {
  const listings = entry.frontMatter?.listings ?? [];
  return listings.length === 0
    ? `${indent}listings: (none)\n`
    : `${indent}listings:\n${listings.map((listing) => `${indent}- ${listing}\n`).join("")}`;
}

function translationsLine(entry: IndexEntry, indent: string): string {
  const tags = Object.keys(entry.frontMatter?.translations ?? {});
  return tags.length === 0 ? "" : `${indent}translations: ${tags.join(", ")}\n`;
}

/**
 * Reads `directory` as the indexer would read a commit and reports what an agent would get.
 * Returns the exit code: 0 for a pack without index diagnostics, 1 when there are some or the
 * directory holds no pack, 2 when the directory cannot be read at all.
 */
export async function checkDirectory(options: CheckOptions): Promise<number> {
  const root = resolve(options.directory);
  const info = await stat(root).catch(() => undefined);
  if (info === undefined || !info.isDirectory()) {
    options.write(`${options.directory}: not a directory that can be read\n`);
    return 2;
  }
  return (await report(options, root)).exit;
}

/**
 * Reads `directory` as {@link checkDirectory} does and gives what it finds as data, writing
 * nothing; `undefined` when the directory cannot be read at all.
 */
export async function reviewDirectory(
  options: Pick<CheckOptions, "directory" | "limits">,
): Promise<DirectoryReview | undefined> {
  const root = resolve(options.directory);
  const info = await stat(root).catch(() => undefined);
  if (info === undefined || !info.isDirectory()) {
    return undefined;
  }
  return (await report({ ...options, write: () => undefined }, root)).review;
}

/** The report of a directory that can be read: written, and what it found as data. */
async function report(
  options: CheckOptions,
  root: string,
): Promise<{ readonly exit: number; readonly review: DirectoryReview }> {
  const { limits, write } = options;
  const read = await readDirectory({ directory: root, limits });
  const { index, blobs, fileCount, skipped, commit, unserved } = read;

  const byPath = (a: IndexEntry, b: IndexEntry): number => (a.path < b.path ? -1 : 1);
  const manifest = index.entries.find(
    (entry) => entry.visible && entry.kind === "manifest" && entry.path === "SKILLCDN.md",
  );
  const skills = index.entries
    .filter((entry) => entry.visible && entry.kind === "skill")
    .sort(byPath);
  const documents = index.entries
    .filter(
      (entry) =>
        entry.visible &&
        entry.searchable &&
        (entry.kind === "markdown" || entry.kind === "json") &&
        entry.skillDir === undefined,
    )
    .sort(byPath);
  const diagnostics: IndexDiagnostic[] = index.diagnostics.map((diagnostic) => ({
    path: pathOf(diagnostic.path),
    code: diagnostic.code,
    message: diagnostic.message,
  }));
  // How many lines of a file stand above the text of it that is read, its front matter: what a
  // line counted in the text is counted from in the file.
  const linesAbove = (source: string | undefined, text: string): number => {
    const at = source === undefined ? -1 : source.indexOf(text);
    return source === undefined || at <= 0 ? 0 : source.slice(0, at).split("\n").length - 1;
  };
  const ruleOf = async (entry: IndexEntry): Promise<{ text: string; above: number }> => {
    const source = await blobs.read(entry.blobSha);
    const split = source === undefined ? undefined : splitFrontMatter(source);
    const text = split?.kind === "found" ? split.body.trim() : "";
    return { text, above: linesAbove(source, text) };
  };
  const rulesOf = async (entry: IndexEntry): Promise<string> => (await ruleOf(entry)).text;
  const rules = manifest === undefined ? "" : await rulesOf(manifest);
  const catalogFiles: CatalogFile[] = index.entries
    .filter((entry) => entry.visible)
    .map((entry) => ({
      path: pathOf(entry.path),
      kind: entry.kind,
      name: entry.name,
      title: entry.title,
      description: entry.description,
      skillDir: entry.skillDir === undefined ? undefined : pathOf(entry.skillDir),
      searchable: entry.searchable,
      size: entry.size,
      linkedOnly: entry.frontMatter?.linkedOnly,
      overviewOnly: entry.frontMatter?.overviewOnly,
      language: entry.frontMatter?.language,
    }));
  const overview = folderOverview(catalogFiles, ROOT_PATH);

  write(
    `Read ${root} as SkillCDN would index it (${options.command === undefined ? "" : `${options.command}, `}reading rules version ${INDEX_VERSION}): ${fileCount} files` +
      `${skipped === 0 ? "" : `; ${skipped} .git entries, symbolic links or node_modules skipped`}` +
      `${index.truncated ? "; over the indexing limits, so the index is partial" : ""}.\n\n`,
  );

  if (manifest === undefined) {
    write(
      "Repository manifest: none. Skills, docs/ and optional folder READMEs are served. " +
        "A SKILLCDN.md can declare metadata, document directories, exclusions and shared rules.\n\n",
    );
  } else {
    write(
      `Repository manifest: ${manifest.path}\n` +
        `  name: ${manifest.name ?? "(the repository's name on the git host)"}\n` +
        `  description: ${manifest.description ?? ""}\n` +
        `  language: ${manifest.frontMatter?.language ?? "(not declared)"}\n` +
        `  image: ${manifest.frontMatter?.image ?? "(none)"}\n` +
        `  start: ${manifest.frontMatter?.start ?? "(none: a client is told of the README, where there is one)"}\n` +
        listingsLine(manifest, "  ") +
        (manifest.frontMatter?.manifestError === undefined
          ? ""
          : `  unavailable: ${manifest.frontMatter.manifestError}\n`) +
        translationsLine(manifest, "  ") +
        `  documents: ${(manifest.frontMatter?.documents ?? []).map((directory) => (directory === "" ? "." : directory)).join(", ") || "(none)"}\n` +
        (manifest.frontMatter?.search?.meaning === false
          ? "  search: by words alone; the search by meaning is turned off for these documents\n"
          : "") +
        `  rules: ${rules.length === 0 ? "none" : `${rules.length} characters`}\n` +
        warningsLine(manifest, "  ") +
        "\n",
    );
  }

  // The license decides what a deployment may pass on (ADR-0026); the author sees it as read.
  // A directory is served in full by whoever chose it (ADR-0053, ADR-0071): what the license
  // changes is how a deployment serves the same pack as a repository.
  write(
    `License: ${describeLicense(index.license)}${index.license.kind === "none" ? " (a directory is served in full; a deployment serves a repository without a license with a provenance notice and never features it)" : index.license.kind === "restrictive" ? " (a directory is served in full; a deployment describes a repository under this license only, unless the repository is verified)" : ""}\n\n`,
  );

  const listed = skills.filter((skill) => skill.listed === true);
  // A hidden copy of a visible skill, or a copy that repeats one, is loadable by its exact path
  // and nothing else (ADR-0024): the author sees how many of the skills found are such copies.
  const discoverable = skills.filter((skill) => skill.searchable);
  const copies = skills.length - discoverable.length;
  write(
    `Skills: ${skills.length}${skills.length === 0 ? "" : ` (${listed.length} listed through the MCP skills extension${copies === 0 ? "" : `; ${copies} hidden or duplicate copies, loadable by exact path only`})`}\n`,
  );
  // Whether `skills/list` names the skills of the pack connected at its root, with the two
  // numbers the rule goes by (ADR-0196). Nothing is wrong either way, so it is a line of the
  // report and no note, warning or diagnostic; over the bound it says what stays as it was
  // and what is the author's to do. It names no host and no host's limit (ADR-0143).
  if (listed.length > 0) {
    const fit = fitSkillListing(listed);
    const them = `the ${fit.skills} listed skill${fit.skills === 1 ? "" : "s"}`;
    write(
      fit.listed
        ? `Skills extension: skills/list names ${them} (${fit.length} of ${SKILL_LISTING_MAX_LENGTH} characters of names and descriptions).\n`
        : `Skills extension: skills/list names none of ${them} where the pack is connected at its root: their names and descriptions come to ${fit.length} characters, over the ${SKILL_LISTING_MAX_LENGTH} a listing holds. Each is found and loaded through the tools all the same, and a folder connected by its own address is named when its skills fit.\n`,
    );
    // Which folders those are, so that the author need not connect each to find out: the
    // commands serve a directory at its root alone, and a folder given as a directory of its
    // own is read without what it links to outside itself.
    if (!fit.listed) {
      const folders = foldersThatFit(listed);
      const shown = folders
        .slice(0, FITTING_FOLDERS_SHOWN)
        .map(
          ({ folder, fit: its }) => `${folder} (${its.skills} skills, ${its.length} characters)`,
        );
      const more = folders.length - shown.length;
      write(
        folders.length === 0
          ? "  No folder of the pack holds more than one of them and fits.\n"
          : `  Folders whose skills fit: ${shown.join(", ")}${more === 0 ? "" : `, and ${more} more`}.\n`,
      );
    }
  }
  // What an author may want to know and nothing is wrong with: a note never fails the check.
  const notes: CheckNote[] = [];
  const warnings: CheckWarning[] = (manifest?.frontMatter?.warnings ?? []).map((message) => ({
    path: manifest?.path ?? "",
    message,
  }));
  const bytesOf = (text: string): number => Buffer.byteLength(text, "utf8");
  let large = 0;
  // The skills the extension serves as a document that is more than a tool result holds
  // (ADR-0125): that document is handed over in one piece, where the tools give pages.
  let servedLarge = 0;
  // The pages that end inside a code block or a line, which nothing said on the next page
  // mends, and the skills that have one.
  let cutPages = 0;
  let cutSkills = 0;
  for (const skill of skills) {
    const directory = skill.skillDir ?? "";
    // What an agent reads before it starts (docs/specs/tools.md): the rules above the skill, its
    // body and the files it includes, cut into pages by the function the reader cuts them with.
    const source = await blobs.read(skill.blobSha);
    const split = source === undefined ? undefined : splitFrontMatter(source);
    const body = split?.kind === "found" ? split.body : (source ?? "");
    const above = index.entries
      .filter(
        (entry) =>
          entry.kind === "manifest" &&
          entry.frontMatter?.manifestError === undefined &&
          isWithinRepoPath(parentDirectory(pathOf(entry.path)), pathOf(directory)),
      )
      .sort((a, b) => a.path.length - b.path.length);
    const rulesAbove = (
      await Promise.all(
        above.map(async (entry) => ({ path: entry.path, ...(await ruleOf(entry)) })),
      )
    ).filter((rule) => rule.text.length > 0);
    const ruleTexts = rulesAbove.map((rule) => rule.text);
    const includedTexts = await Promise.all(
      (skill.frontMatter?.include ?? []).map(async (path) => {
        const entry = index.entries.find((candidate) => candidate.path === path);
        const text =
          entry?.kind === "markdown" || entry?.kind === "json"
            ? await blobs.read(entry.blobSha)
            : undefined;
        return { path, bytes: text === undefined ? 0 : bytesOf(text), text: text ?? "" };
      }),
    );
    const ruleBytes = ruleTexts.reduce((sum, text) => sum + bytesOf(text), 0);
    const includedBytes = includedTexts.reduce((sum, file) => sum + file.bytes, 0);
    // The texts in the order they are read, each with the file it is of and the lines of that
    // file above it.
    const read = [
      ...rulesAbove,
      { path: skill.path, text: body, above: linesAbove(source, body) },
      ...includedTexts.map((file) => ({ path: file.path, text: file.text, above: 0 })),
    ];
    const texts = read.map((part) => part.text);
    const pages = countContextPages(texts, SKILL_PAGE_BYTES);
    // Where a page ends elsewhere than between two blocks, the author sees it before a reader
    // does (ADR-0123): what moves a page end is everything above it, the rules of the pack too.
    const cuts = contextPageCuts(texts, SKILL_PAGE_BYTES);
    const unmended = cuts.filter((cut) => cut.inside === "code" || cut.inside === "line").length;
    cutPages += unmended;
    if (unmended > 0) cutSkills += 1;
    const ends = cuts
      .map((cut) => {
        const part = read[cut.text];
        const at = `${part?.path ?? "?"} line ${cut.line + (part?.above ?? 0)}`;
        const next = `page ${cut.page + 1} begins at ${at}`;
        return cut.inside === "line"
          ? `  page ${cut.page} ends inside a line longer than a page: ${at}\n`
          : cut.inside === "code"
            ? `  page ${cut.page} ends inside a code block: ${next}\n`
            : cut.inside === "table"
              ? `  page ${cut.page} ends inside a table: ${next}, under the table's head said again\n`
              : `  page ${cut.page} ends right after a heading or a line that opens what follows: ${next}\n`;
      })
      .join("");
    // The authoring target is the body and what it includes, before the rules above it
    // (docs/specs/skill-repo.md): past it, the author sees what the skill is made of.
    const carried = bytesOf(body) + includedBytes;
    if (carried > SKILL_PAGE_BYTES) large += 1;
    const largest = [...includedTexts].sort((a, b) => b.bytes - a.bytes).slice(0, NAMED_INCLUDES);
    const made =
      largest.length === 0
        ? ""
        : `; included: ${largest.map((file) => `${file.path} ${file.bytes}`).join(", ")}${includedTexts.length > largest.length ? `, and ${includedTexts.length - largest.length} smaller` : ""}`;
    const context =
      `  context: ${ruleBytes + carried} bytes, read in ${pages} ${pages === 1 ? "page" : "pages"} (rules ${ruleBytes}, instructions ${bytesOf(body)}, included ${includedBytes})\n` +
      (carried <= SKILL_PAGE_BYTES
        ? ""
        : `  over the ${SKILL_PAGE_BYTES} bytes of instructions and included files a skill aims at${made}\n`) +
      ends;
    const owned = index.entries.filter(
      (entry) => entry.visible && entry.skillDir === directory && entry.kind !== "skill",
    );
    const included = skill.frontMatter?.include ?? [];
    // A shared page travels with the skill wherever SkillCDN serves it, and nowhere else: a
    // copy taken from the git host has its path and must fetch it (ADR-0044).
    const shared = included.filter((path) => !isWithinRepoPath(pathOf(directory), pathOf(path)));
    const own = included.length - shared.length;
    const omitted = skill.frontMatter?.omitted ?? [];
    const license = skill.frontMatter?.licenseFact;
    // The bound is this server's own, the one it keeps every tool result within: what a client
    // gives its model of one read is the client's to say, and differs with its version and its
    // model, so none of theirs is compared with here (docs/specs/tools.md names those measured).
    const servedOver = skill.listed === true && (skill.servedSize ?? 0) > MCP_RESULT_MAX_BYTES;
    if (servedOver) servedLarge += 1;
    for (const message of skill.frontMatter?.warnings ?? []) {
      warnings.push({ path: skill.path, message });
    }
    write(
      `- ${skill.name ?? "?"} (${directory === "" ? "." : directory})\n` +
        `  ${skill.description ?? ""}\n` +
        `  files: ${owned.length}${own === 0 ? "" : ` (${own} returned with the skill)`}\n` +
        (shared.length === 0
          ? ""
          : `  shared pages returned with the skill, outside its directory: ${shared.join(", ")}\n`) +
        (omitted.length === 0
          ? ""
          : `  over the read limit, named in the served document with their source: ${omitted.map((file) => `${file.path} (${file.size} bytes)`).join(", ")}\n`) +
        `  extension: ${skill.listed === true ? `listed, ${skill.servedSize ?? 0} bytes as served${servedOver ? `, in one piece: over the ${MCP_RESULT_MAX_BYTES} bytes a tool result is kept within` : ""}` : `not listed (${skill.frontMatter?.unlisted ?? "unknown"})`}\n` +
        context +
        (license === undefined
          ? ""
          : `  license: ${describeLicense(license)}${license.kind === "restrictive" ? " (described only, unless the repository is verified)" : ""}\n`) +
        translationsLine(skill, "  ") +
        warningsLine(skill, "  "),
    );
  }
  write("\n");

  // A document's sections are what a search names and what `browse_repo` outlines (ADR-0063):
  // the author sees how many a document has.
  write(`Documents outside the skills: ${documents.length}\n`);
  if (large > 0) {
    notes.push({
      subject: "skills",
      code: "skill_large",
      message: `${large} of ${skills.length} hold more than ${SKILL_PAGE_BYTES} bytes of instructions and included files, what a skill is read in at once; each says under its name what it is made of. An agent reads every page before it starts: what not every run needs is linked from the step that needs it, not included`,
    });
  }
  if (servedLarge > 0) {
    notes.push({
      subject: "skills",
      code: "served_large",
      message: `${servedLarge} of ${listed.length} listed through the skills extension ${servedLarge === 1 ? "is" : "are"} served as a document of more than ${MCP_RESULT_MAX_BYTES} bytes, what a tool result is kept within; each says so under its name. A host is handed that document in one piece, and its model gets it cut where that is more than the host gives it of one read, where load_skill gives the same text in pages. The document holds the rules above the skill, its instructions and the files it includes, as the context line of each weighs them: what not every run needs is linked from the step that needs it, not included`,
    });
  }
  if (cutPages > 0) {
    notes.push({
      subject: "skills",
      code: "page_cut",
      message: `${cutPages} ${cutPages === 1 ? "page" : "pages"} of ${cutSkills} ${cutSkills === 1 ? "skill ends" : "skills end"} inside a code block or a line; each says where under its name. A page ends before a code block of no more than ${CONTEXT_BLOCK_REACH} bytes, the line that announces it counted, and before a line of no more than ${SKILL_PAGE_BYTES}: a longer one is read in two pieces wherever a page ends in it, and where that is moves with everything above it`,
    });
  }
  // What a Markdown document is found by (ADR-0174): its title where it is listed, its headings
  // where it is searched and read. One without them is served all the same, and said.
  const untitled: string[] = [];
  const unheaded: string[] = [];
  let markdown = 0;
  const sectionNotes: CheckNote[] = [];
  for (const document of documents) {
    const text = document.kind === "markdown" ? await blobs.read(document.blobSha) : undefined;
    const outline = text === undefined ? undefined : outlineMarkdown(text);
    const sections = outline?.headings.length ?? 0;
    const said: string[] = [];
    if (text !== undefined) {
      markdown += 1;
      if (document.title === undefined) {
        untitled.push(document.path);
        said.push("no title");
      }
      if (sections === 0) {
        unheaded.push(document.path);
        said.push("no heading");
      }
    }
    if (sections > 0) {
      said.push(counted(sections, "section"));
    }
    write(
      `- ${document.path}${document.title === undefined ? "" : ` - ${document.title}`}${said.length === 0 ? "" : ` (${said.join("; ")})`}\n`,
    );
    // A section is what an agent reads at once: one longer than a read carries is read in
    // several calls, and a search that names it names more than was asked for.
    for (const section of text === undefined ? [] : sectionsOf(text, outline)) {
      if (section.length > READ_FILE_DEFAULT_LIMIT) {
        const heading = section.heading.at(-1);
        sectionNotes.push({
          subject: document.path,
          code: "section_large",
          message: `${heading === undefined ? "the text before the first heading" : `the section ${JSON.stringify(heading)}`} is ${section.length} characters, more than one read carries (${READ_FILE_DEFAULT_LIMIT}); a long table stands in sections of a few dozen rows, a long text under more headings, a long code block in blocks of a few hundred lines under headings that name what each holds`,
        });
      }
    }
  }
  if (unheaded.length > 0) {
    notes.push({
      subject: "documents",
      code: "no_headings",
      message: `${unheaded.length} of ${markdown} Markdown documents ${unheaded.length === 1 ? "has" : "have"} no heading (${firstOf(unheaded, NAMED_IN_NOTE)}): such a document is one section, so a search answers with all of it and its outline is empty. Headings that name its parts make the sections a search answers with and a read takes`,
    });
  }
  if (untitled.length > 0) {
    notes.push({
      subject: "documents",
      code: "no_title",
      message: `${untitled.length} of ${markdown} Markdown documents ${untitled.length === 1 ? "has" : "have"} no title (${firstOf(untitled, NAMED_IN_NOTE)}): such a document is listed by its path alone, and no title weighs in a search for it. A title is title in the front matter, or the first level-one heading`,
    });
  }
  notes.push(...sectionNotes);
  // A manifest makes a pack on its own (ADR-0174), since it is what a client is told; the
  // author of one that has nothing beside it learns so, and is published all the same.
  if (manifest !== undefined && skills.length === 0 && documents.length === 0) {
    notes.push({
      subject: manifest.path,
      code: "manifest_only",
      message: `the pack is its manifest alone, with no skill and no document: a client is told its name, its description and its rules, and finds nothing to load or search${unserved.size > 0 ? ". Not served, below, says what was left out and why" : ""}`,
    });
  }
  write("\n");
  if (notes.length > 0) {
    write(`Notes: ${notes.length}\n`);
    for (const note of notes.slice(0, NAMED_NOTES)) {
      write(`- ${note.subject} (${note.code}): ${note.message}\n`);
    }
    if (notes.length > NAMED_NOTES) {
      write(`- ... (${notes.length - NAMED_NOTES} more)\n`);
    }
    write("\n");
  }

  // Markdown and JSON over the per-file indexing limit are listed and read, never searched or
  // summarized; the author learns which, since nothing else says so.
  const unsearched = index.entries
    .filter(
      (entry) =>
        entry.visible &&
        entry.kind === "other" &&
        entry.size > limits.maxIndexedFileBytes &&
        entry.size <= limits.maxReadableFileBytes &&
        ["markdown", "json"].includes(classifyRepoFile(pathOf(entry.path))),
    )
    .sort(byPath);
  // A file of another kind under a document directory is served and never searched: a writer
  // who meant a document learns it here. Pictures and originals are such files on purpose.
  const otherKinds = index.entries
    .filter(
      (entry) =>
        entry.visible &&
        entry.skillDir === undefined &&
        entry.kind === "other" &&
        entry.size <= limits.maxReadableFileBytes &&
        classifyRepoFile(pathOf(entry.path)) === "other" &&
        !isBinaryPath(pathOf(entry.path)) &&
        !isImagePath(pathOf(entry.path)),
    )
    .sort(byPath);
  if (otherKinds.length > 0) {
    write(
      `Neither Markdown nor JSON, so listed and read, never searched: ${counted(otherKinds.length, "file")} (${firstOf(
        otherKinds.map((entry) => entry.path),
        NAMED_NOT_SERVED,
      )})\n\n`,
    );
  }
  if (unsearched.length > 0) {
    const named = unsearched
      .slice(0, NAMED_NOT_SERVED)
      .map((entry) => `${entry.path} (${entry.size} bytes)`);
    const rest =
      unsearched.length > NAMED_NOT_SERVED
        ? `, and ${unsearched.length - NAMED_NOT_SERVED} more`
        : "";
    write(
      `Too large to search or summarize (over ${limits.maxIndexedFileBytes} bytes), still listed and readable: ${unsearched.length} files (${named.join(", ")}${rest})\n\n`,
    );
  }

  // A file over the read limit is listed and never read: a read names it with where its bytes
  // are. A skill says its own under its name; a picture or an original is a link at any size.
  const unread = index.entries
    .filter(
      (entry) =>
        entry.visible &&
        entry.skillDir === undefined &&
        entry.size > limits.maxReadableFileBytes &&
        !isBinaryPath(pathOf(entry.path)),
    )
    .sort(byPath);
  if (unread.length > 0) {
    write(
      `Over the read limit (${limits.maxReadableFileBytes} bytes), listed and named with where the bytes are, never read: ${counted(unread.length, "file")} (${firstOf(
        unread.map((entry) => `${entry.path} (${entry.size} bytes)`),
        NAMED_NOT_SERVED,
      )})\n\n`,
    );
  }

  if (unserved.size > 0) {
    write(`Not served: ${counted(unserved.size, "file")}\n${notServedLines(unserved).join("")}\n`);
  }

  const linked = index.entries.filter(
    (entry) => entry.visible && entry.frontMatter?.linkedOnly === true,
  );
  const overviews = index.entries.filter(
    (entry) => entry.visible && entry.frontMatter?.overviewOnly === true,
  );
  write(
    `Optional overview files: ${overviews.length}${overviews.length === 0 ? "" : ` (${overviews.map((entry) => entry.path).join(", ")})`}\n\n`,
  );
  write(`Linked reference files: ${linked.length}\n\n`);

  // The files of other packs the pack links to by their skill URIs (ADR-0120). This check reads
  // one directory: whether each is there is asked of a deployment, when the caller can ask.
  const elsewhere = new Map<string, { pack: string; path: string; from: string }>();
  for (const entry of index.entries.filter((candidate) => candidate.visible).sort(byPath)) {
    for (const reference of entry.frontMatter?.packReferences ?? []) {
      const key = `${reference.pack} ${reference.path}`;
      if (!elsewhere.has(key)) {
        elsewhere.set(key, { pack: reference.pack, path: reference.path, from: entry.path });
      }
    }
  }
  const references = [...elsewhere.values()];
  const verdicts =
    options.verifyPackReferences === undefined || references.length === 0
      ? undefined
      : await options.verifyPackReferences(references.map(({ pack, path }) => ({ pack, path })));
  const packs = new Set(references.map((reference) => reference.pack)).size;
  write(
    `References to other packs: ${references.length}${references.length === 0 ? "" : ` (${packs} ${packs === 1 ? "pack" : "packs"}${verdicts === undefined ? "; not asked whether each is there: --references asks a deployment" : ""})`}\n`,
  );
  let absent = 0;
  references.forEach((reference, at) => {
    const verdict = verdicts?.[at];
    if (verdict?.found === false) absent += 1;
    // What is not there is always named; the rest as far as the report names such things.
    if (at >= NAMED_NOTES && verdict?.found !== false) return;
    const said =
      verdict === undefined
        ? ""
        : verdict.found === true
          ? ": there"
          : verdict.found === false
            ? ": NOT THERE"
            : `: not known (${verdict.detail ?? "no answer"})`;
    write(`- ${reference.pack} ${reference.path} (from ${reference.from})${said}\n`);
  });
  if (references.length > NAMED_NOTES) {
    write(`- ... (${references.length} in all)\n`);
  }
  write("\n");
  write(`Index diagnostics: ${diagnostics.length}\n`);
  for (const diagnostic of diagnostics) {
    write(`- ${diagnostic.path} (${diagnostic.code}): ${diagnostic.message}\n`);
  }
  write("\n");

  const catalog: MountCatalog = {
    overview,
    ...catalogGroups(browseCatalogFiles(catalogFiles, ROOT_PATH), BROWSE_DEFAULT_LIMIT),
    mount: {
      repository: basename(root),
      ref: undefined,
      commit,
      path: ROOT_PATH,
      verified: true,
      truncated: index.truncated,
      // As a deployment serves a pack of its directory, <root>/<owner>/<name> (ADR-0071).
      skillUri: skillUriPrefix({
        host: LOCAL_HOST_KEY,
        owner: encodeURIComponent(basename(dirname(root))),
        repo: encodeURIComponent(basename(root)),
      }),
    },
    manifest:
      manifest?.description === undefined
        ? undefined
        : {
            name: manifest.name,
            description: manifest.description ?? "",
            path: pathOf(manifest.path),
            hasRules: rules.length > 0,
            language: manifest.frontMatter?.language,
            start:
              manifest.frontMatter?.start === undefined
                ? undefined
                : pathOf(manifest.frontMatter.start),
          },
    skills: skills.slice(0, FIND_LIST_SKILLS_MAX).map((skill) => ({
      name: skill.name ?? "",
      directory: pathOf(skill.skillDir ?? ""),
      description: skill.description ?? "",
    })),
    skillCount: discoverable.length,
    documentCount: documents.length,
    diagnostics,
  };
  // The kinds of work as `skillcdn skills --kinds` says them (ADR-0137): an author sees here
  // which sentence of a folder's description an agent chooses by, and what the bound cost it.
  const kinds = fitKinds(kindsOf(catalog));
  const kindLines = kinds.text.split("\n").slice(1, -1);
  if (kindLines.length > 0) {
    const kindsCost =
      kinds.left > 0
        ? `; ${kinds.left} are counted and not said, for want of room`
        : kinds.shortened
          ? "; the lines say less, to fit"
          : "";
    write(
      `The kinds of work it has skills for, a folder's by the first sentence of its description (${kinds.length} of ${KINDS_MAX_LENGTH} characters${kindsCost}):\n` +
        `${kindLines.map((line) => `  ${line}`).join("\n")}\n\n`,
    );
  }
  const told = fitInstructions({ status: "ready", catalog });
  const instructions = told.text;
  // What the bound cost the folders, or the kinds of work where those are said in their place
  // (ADR-0112): an author sees it here before a client does.
  const cost =
    told.listed < told.rows
      ? told.kinds
        ? `; ${told.rows - told.listed} of ${told.rows} kinds are counted and not said, for want of room`
        : `; ${told.rows - told.listed} of ${told.rows} folder lines are left out, for want of room`
      : told.shortened
        ? told.kinds
          ? "; the lines of the kinds say less, to fit"
          : "; the folder lines say less, to fit"
        : "";
  write(
    `What a client is told on connect (${instructions.length} of ${INSTRUCTIONS_MAX_LENGTH} characters${cost}):\n` +
      `${instructions
        .split("\n")
        .map((line) => `  ${line}`)
        .join("\n")}\n\n`,
  );

  // The one judgement of what is a pack (ADR-0174): what fails a check here is what a publish
  // refuses, by the command and by a deployment, which read `pack` of the review.
  const pack = manifest !== undefined || skills.length > 0 || documents.length > 0;
  if (!pack) {
    write(
      `${root} ${NO_PACK}\n${WHAT_MAKES_A_PACK.join("\n")}\n${options.packHelp === undefined ? "" : `${options.packHelp}\n`}`,
    );
  }
  if (absent > 0) {
    write(`${absent} reference(s) to other packs name a file that is not there\n`);
  }
  write(
    diagnostics.length > 0
      ? `${diagnostics.length} index issue(s) found\n`
      : pack
        ? "ok: no index diagnostics\n"
        : "no pack: nothing would be served\n",
  );
  return {
    exit: diagnostics.length === 0 && absent === 0 && pack ? 0 : 1,
    review: {
      diagnostics,
      notes,
      warnings,
      pack,
      manifest: manifest !== undefined,
      skills: skills.length,
      documents: documents.length,
      fileCount,
      truncated: index.truncated,
    },
  };
}
