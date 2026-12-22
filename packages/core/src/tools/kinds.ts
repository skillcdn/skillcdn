import type { MountCatalog } from "./catalog.js";
import { MCP_TOOL_WORDS, plural, type ToolWords } from "./render.js";
import { compactSummary } from "./response-budget.js";

// The kinds of work a pack has skills for, as one read says them (ADR-0137): what the pack says
// of its folders of skills, a line each, made from the one answer that introduces a mount. A
// search is no way to this: it answers with what is nearest and no measure of whether it fits,
// so an agent that reads the kinds once knows without a search whether a job has a skill here.

/**
 * The most the lines of the kinds come to, in characters: the lines themselves, each with its
 * line end. What is said around them, the first line and how a job goes on, stands beside it.
 */
export const KINDS_MAX_LENGTH = 1500;
/** Where the lines do not fit at this many characters of jobs each, the last kinds are counted and not said. */
const KIND_JOBS_FLOOR = 40;

/**
 * The first sentence of a description, on one line, with the mark it ends on: what the format
 * asks to say what a skill, or a folder of skills, does. One rule for every reader of it, the
 * table of a README (ADR-0121) and the kinds of work alike.
 */
export function firstSentence(text: string): string {
  const flat = text.replaceAll(/\s+/g, " ").trim();
  // A sentence ends at a mark followed by a space and what begins the next one: a capital, a
  // digit, a quote, a parenthesis, or a letter of a script that has no capitals (Hangul, kana,
  // Han, Arabic, Thai); at a full-width mark, which no space follows; or at the end. A mark
  // inside a name, `v1.2` or `e.g. this`, does not end one.
  const end = /[.!?](?=\s+["'(\p{Lu}\p{N}\p{Lo}]|\s*$)|[。！？]/u.exec(flat);
  return end === null ? flat : flat.slice(0, end.index + 1);
}

/** One kind of work a pack has skills for. */
export interface PackKind {
  /** As a read takes it: a folder with its closing slash, or the `SKILL.md` of a skill no such folder holds. */
  readonly path: string;
  /** The jobs, in the pack's words: the first sentence of the description, without its full stop. */
  readonly jobs: string;
  /** How many skills are behind the line. */
  readonly skills: number;
}

/** The kinds of a mount, and what the answer they were made from does not put behind a line. */
export interface PackKinds {
  readonly kinds: readonly PackKind[];
  /** Every skill of the mount. */
  readonly skillCount: number;
  /**
   * The skills behind none of the lines: the answer names a mount's first folders and skills,
   * so a pack with more of either has skills it counts and does not introduce.
   */
  readonly beyond: number;
}

const jobsOf = (description: string): string => firstSentence(description).replace(/[.。]$/, "");

/**
 * The kinds of work a mount has skills for: every folder of it that holds skills and says what
 * it is for, by the first sentence of its description, which a pack in the format writes as the
 * jobs its skills do, in path order; then every skill no such folder holds, one at the mounted
 * folder itself or in a folder that says nothing of itself, by its own first sentence, so that
 * every skill the catalog names is behind some line. A job of none of the kinds is then one the
 * pack has no skill for.
 */
export function kindsOf(catalog: MountCatalog): PackKinds {
  const folders = (catalog.groups ?? [])
    .filter(
      (entry) =>
        entry.kind === "directory" &&
        entry.path.length > 0 &&
        entry.skillCount > 0 &&
        (entry.description ?? "").trim() !== "",
    )
    .toSorted((one, other) => (one.path < other.path ? -1 : one.path > other.path ? 1 : 0));
  const alone = catalog.skills.filter(
    (skill) =>
      !folders.some(
        (entry) => skill.directory === entry.path || skill.directory.startsWith(`${entry.path}/`),
      ),
  );
  const kinds: PackKind[] = [
    ...folders.map((entry) => ({
      path: `${entry.path}/`,
      jobs: jobsOf(entry.description ?? ""),
      skills: entry.skillCount,
    })),
    ...alone.map((skill) => ({
      path: `${skill.directory.length === 0 ? "" : `${skill.directory}/`}SKILL.md`,
      jobs: jobsOf(skill.description),
      skills: 1,
    })),
  ];
  const behind = kinds.reduce((sum, kind) => sum + kind.skills, 0);
  return {
    kinds,
    skillCount: catalog.skillCount,
    beyond: Math.max(0, catalog.skillCount - behind),
  };
}

/**
 * The kinds as lines within `most` characters, a line a kind: where they do not fit whole,
 * every one is cut to one length, the greatest that fits, so that none is said at another's
 * cost; where they do not fit at forty characters each, as many as do, and a last line that
 * counts the rest and names the read that lists every folder.
 */
function kindLines(
  kinds: readonly PackKind[],
  words: ToolWords,
  most: number,
): { readonly lines: readonly string[]; readonly left: number; readonly shortened: boolean } {
  const line = (kind: PackKind, room: number): string =>
    `${kind.path}: ${compactSummary(kind.jobs, room)}`;
  let shown = kinds;
  let rest: string | undefined;
  const lengthAt = (room: number): number =>
    shown.reduce((sum, kind) => sum + line(kind, room).length + 1, 0) +
    (rest === undefined ? 0 : rest.length + 1);
  while (shown.length > 0 && lengthAt(KIND_JOBS_FLOOR) > most) {
    shown = shown.slice(0, -1);
    const left = kinds.length - shown.length;
    rest = `and ${left} more ${left === 1 ? "kind" : "kinds"}: ${words.browse} lists every folder`;
  }
  // The greatest room that fits, else the floor. A line is no shorter for more room, so the room
  // is found by halving what is left to try, not by lowering it a character at a time through
  // a first sentence of thousands.
  let room = KIND_JOBS_FLOOR;
  let over = Math.max(KIND_JOBS_FLOOR, ...shown.map((kind) => kind.jobs.length)) + 1;
  while (over - room > 1) {
    const middle = room + Math.floor((over - room) / 2);
    if (lengthAt(middle) > most) over = middle;
    else room = middle;
  }
  return {
    lines: [...shown.map((kind) => line(kind, room)), ...(rest === undefined ? [] : [rest])],
    left: kinds.length - shown.length,
    shortened: shown.some((kind) => kind.jobs.length > room),
  };
}

/** The read of the kinds, and what the bound cost its lines: `skillcdn check` says it. */
export interface KindsFit {
  readonly text: string;
  /** What the lines of the kinds come to, each with its line end: within the bound. */
  readonly length: number;
  /** Whether a line says less than the first sentence it was made from. */
  readonly shortened: boolean;
  /** How many kinds are counted in a last line and not said. */
  readonly left: number;
}

/**
 * How a job of one of the kinds goes on, and that a job of none needs no search where every
 * skill is behind a line that was said (`covered`). A reader that calls tools is named the
 * search and the load in one sentence: the schema of the search says how it is kept to a
 * folder. A reader that runs a line has no schema, so where its words carry the line that
 * searches a kind's folder (`searchKind`) the search and the load are each a line to type,
 * which ends its own line of the text and is followed by no full stop.
 */
function goingOn(words: ToolWords, covered: boolean): readonly string[] {
  if (words.searchKind === undefined) {
    return [
      `A job of one of these kinds begins with its skill: ${words.search} finds it by two or three nouns of the job, kept to the kind's folder, and ${words.load} loads it by the path of its SKILL.md.${covered ? " A job of none of them needs no search." : ""}`,
    ];
  }
  return [
    `A job of one of these kinds begins with its skill. Find it by two or three nouns of the job, kept to the kind's folder: ${words.searchKind}`,
    `Load it by the path of its SKILL.md: ${words.loadFound ?? `${words.load} <its path>`}`,
    ...(covered ? ["A job of none of these kinds needs no search."] : []),
  ];
}

/**
 * What the read of the kinds says: that these are the kinds and hold for a conversation, a
 * line a kind within `most` characters, then how a job of one of them goes on, with the reads
 * named as the reader calls them, or by the lines it runs where its words carry them. That a
 * job of none of them needs no search is said only where every skill is behind a line that was
 * said. The instructions of a connection say the same lines after a first line of their own
 * (`intro`), in the room the rest of them leaves.
 */
export function fitKinds(
  found: PackKinds,
  words: ToolWords = MCP_TOOL_WORDS,
  most: number = KINDS_MAX_LENGTH,
  intro?: string,
): KindsFit {
  if (found.kinds.length === 0 && found.beyond === 0) {
    return {
      text: "The pack has no skill: a job is done without one.",
      length: 0,
      shortened: false,
      left: 0,
    };
  }
  const { lines, left, shortened } = kindLines(found.kinds, words, most);
  const text = [
    intro ??
      `The pack has skills for these kinds of work (${plural(found.skillCount, "skill")}); read once, the kinds hold for the conversation:`,
    ...lines,
    ...(found.beyond === 0
      ? []
      : [
          `${found.beyond} more ${found.beyond === 1 ? "skill is" : "skills are"} behind none of these lines: ${words.browse} lists every folder.`,
        ]),
    ...goingOn(words, left === 0 && found.beyond === 0),
  ].join("\n");
  return {
    text,
    length: lines.reduce((sum, line) => sum + line.length + 1, 0),
    shortened,
    left,
  };
}

/** {@link fitKinds}, the text alone. */
export function renderKinds(
  found: PackKinds,
  words: ToolWords = MCP_TOOL_WORDS,
  most: number = KINDS_MAX_LENGTH,
): string {
  return fitKinds(found, words, most).text;
}
