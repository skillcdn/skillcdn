import {
  BLANK,
  consumeBlockLine,
  EMPTY_HEADING,
  HEADING,
  MAX_HEADING_LINE_LENGTH,
  openBlocks,
  plainText,
} from "../markdown-blocks.js";
import { cutWhole, hasForbiddenCodePoint } from "../text-safety.js";
import { searchLexemes } from "./lexemes.js";
import { heldShare } from "./match.js";
import {
  headingPaths,
  type MarkdownOutline,
  outlineMarkdown,
  SETEXT_ONE,
  SETEXT_TWO,
} from "./outline.js";
import { queryWeights, rankSearchVector, searchVectorOf } from "./vector.js";

// The sections of a document that a search matched, named so that one `read_repo_file` call
// reads the passage (ADR-0063): the heading path, the character offset and length of the
// section, and a short excerpt around the first matching words. The same rules run in a
// deployment and in the command, over the same text, so both name the same sections.

/** A section of a document: what heads it, and the characters that read it. */
export interface DocumentSection {
  /** The heading path, outermost first; empty for the text before the first heading. */
  readonly heading: readonly string[];
  /** Where the section starts, in characters from the start of the file. */
  readonly offset: number;
  /** The characters of the section, to the next heading or the end of the file. */
  readonly length: number;
}

/** A section of a document that matched a search. */
export interface MatchedSection extends DocumentSection {
  /** A glimpse of the passage that matched, as plain text; `undefined` when the section has no prose. */
  readonly excerpt: string | undefined;
}

/**
 * The version of the rules that cut a document into sections. What is computed from a section
 * and kept, such as the vector of its meaning, is keyed by it (ADR-0064), so a change to these
 * rules is a new version here and a backfill, never a mismatch between a stored section and
 * the text it names.
 */
export const SECTIONING_VERSION = 1;

/** How many sections of one document a search result names. */
export const MAX_MATCHED_SECTIONS = 2;
/** An excerpt is a glimpse, not the passage. */
export const MAX_EXCERPT_LENGTH = 200;

/**
 * Every section of `text`, in document order: the text before the first heading when it holds
 * anything but blank lines, then the section under each heading of the outline, to the next
 * heading of any level or the end of the file. A document without headings is one section, and
 * one whose body is blank has none. Front-matter belongs to no section. The outline is computed
 * when the caller has none.
 */
export function sectionsOf(text: string, outline?: MarkdownOutline): DocumentSection[] {
  const headings = outline ?? outlineMarkdown(text);
  const sections: DocumentSection[] = [];
  const firstHeading = headings.headings[0];
  const preambleEnd = firstHeading?.offset ?? text.length;
  if (
    preambleEnd > headings.bodyOffset &&
    !BLANK.test(text.slice(headings.bodyOffset, preambleEnd))
  ) {
    sections.push({
      heading: [],
      offset: headings.bodyOffset,
      length: preambleEnd - headings.bodyOffset,
    });
  }
  const paths = headingPaths(headings.headings);
  headings.headings.forEach((heading, index) => {
    sections.push({ heading: paths[index] ?? [], offset: heading.offset, length: heading.length });
  });
  return sections;
}

/**
 * Whether the section a heading opens holds nothing but the heading (ADR-0194): the heading's
 * own lines, one for `## Title` and the paragraph with the line under it for an underlined
 * heading, and nothing but blank lines after them. `section` is the text of the section, from
 * the start of the heading's line. The heading is told as the outline tells it, so a line right
 * under the marks of a heading without text is text.
 */
function holdsHeadingAlone(section: string): boolean {
  const firstBreak = section.indexOf("\n");
  if (firstBreak < 0) {
    return true;
  }
  const first = section.slice(0, firstBreak).trimEnd();
  let rest = firstBreak + 1;
  if (
    first.length > MAX_HEADING_LINE_LENGTH ||
    !(HEADING.test(first) || EMPTY_HEADING.test(first))
  ) {
    // An underlined heading: its paragraph runs to the first line that underlines it.
    let underlined = false;
    while (!underlined && rest < section.length) {
      const lineBreak = section.indexOf("\n", rest);
      const end = lineBreak < 0 ? section.length : lineBreak;
      const line = cutWhole(section.slice(rest, end).trimEnd(), MAX_HEADING_LINE_LENGTH);
      underlined = SETEXT_ONE.test(line) || SETEXT_TWO.test(line);
      rest = end + 1;
    }
    if (!underlined) {
      // Not a heading this reads: nothing is known of what it holds, and it is left as it is.
      return false;
    }
  }
  return section.slice(rest).trim().length === 0;
}

/** Where a section stands in its document, and whether a search may name it. */
interface SectionStanding {
  /** The level of its heading, 1 to 6; 0 for the text before the first heading. */
  readonly level: number;
  /** Whether it holds nothing but its heading. */
  readonly alone: boolean;
}

/**
 * The standing of each of the sections `sectionsOf` lists of a text, in the same order: the
 * text before the first heading, where it is a section, then one for each heading of the outline.
 */
function standingsOf(
  text: string,
  outline: MarkdownOutline,
  sections: readonly DocumentSection[],
): SectionStanding[] {
  const before = sections.length - outline.headings.length;
  return sections.map((section, at): SectionStanding => {
    const heading = outline.headings[at - before];
    return heading === undefined
      ? { level: 0, alone: false }
      : {
          level: heading.level,
          alone: holdsHeadingAlone(text.slice(section.offset, section.offset + section.length)),
        };
  });
}

/**
 * The first section under the section at `at` that holds more than its heading, by its place:
 * the sections that follow, as far as the next heading of its level or above. `undefined` when
 * none does, as under a heading at the end of a file.
 */
function firstSayingUnder(standings: readonly SectionStanding[], at: number): number | undefined {
  const level = standings[at]?.level ?? 0;
  for (let next = at + 1; next < standings.length; next += 1) {
    const standing = standings[next];
    if (standing === undefined || standing.level <= level) {
      return undefined;
    }
    if (!standing.alone) {
      return next;
    }
  }
  return undefined;
}

/**
 * The sections a search result names for the sections a search found (ADR-0194), in the order
 * given and each once. A section that holds text is named as it was found. A section that holds
 * nothing but its heading, a chapter's heading right above a section's or the version of a
 * changelog, is never named, since reading it returns the heading alone: the first section under
 * it that holds text is named in its place, and nothing where there is none. A section that is
 * none of this text's is named as it was given. The outline is computed when the caller has
 * none.
 *
 * This is for the sections found by other means than their words, such as their meaning
 * (ADR-0064): {@link sectionsMatching} leaves such a section out by itself, and the sections
 * under it match by its heading, which is in their path.
 */
export function sectionsNamedFor(
  text: string,
  found: readonly DocumentSection[],
  outline?: MarkdownOutline,
): DocumentSection[] {
  if (found.length === 0) {
    return [];
  }
  const headings = outline ?? outlineMarkdown(text);
  const sections = sectionsOf(text, headings);
  const standings = standingsOf(text, headings, sections);
  const places = new Map(sections.map((section, at) => [section.offset, at]));
  const named: DocumentSection[] = [];
  const offsets = new Set<number>();
  for (const section of found) {
    const at = places.get(section.offset);
    let name: DocumentSection | undefined = section;
    if (
      at !== undefined &&
      sections[at]?.length === section.length &&
      standings[at]?.alone === true
    ) {
      const under = firstSayingUnder(standings, at);
      name = under === undefined ? undefined : sections[under];
    }
    if (name !== undefined && !offsets.has(name.offset)) {
      offsets.add(name.offset);
      named.push(name);
    }
  }
  return named;
}

/** A line as an excerpt shows it: plain, on one line, and safe to display. */
function flatten(line: string): string {
  const text = plainText(line).replaceAll(/\s+/g, " ").trim();
  return hasForbiddenCodePoint(text) ? "" : text;
}

const cut = (text: string, length: number): string =>
  text.length <= length ? text : `${cutWhole(text, length - 1).trimEnd()}…`;

/**
 * An excerpt of one line: the line when it is short, else the window of its words that holds
 * the most of the words searched for, the earliest among equals, marked at the ends it was cut.
 */
function excerptOfLine(line: string, matched: (text: string) => number): string {
  const flat = flatten(line);
  if (flat.length <= MAX_EXCERPT_LENGTH) {
    return flat;
  }
  const words = flat.split(" ");
  let best: { readonly text: string; readonly count: number } | undefined;
  let start = 0;
  while (start < words.length) {
    let end = start;
    let length = 0;
    while (end < words.length && length + (words[end]?.length ?? 0) + 1 <= MAX_EXCERPT_LENGTH - 2) {
      length += (words[end]?.length ?? 0) + 1;
      end += 1;
    }
    if (end === start) {
      end = start + 1;
    }
    const window = words.slice(start, end).join(" ");
    const count = matched(window);
    if (count > 0 && (best === undefined || count > best.count)) {
      best = {
        text: `${start > 0 ? "…" : ""}${cut(window, MAX_EXCERPT_LENGTH - 2)}${end < words.length ? "…" : ""}`,
        count,
      };
    }
    // Half a window on, so that a match split between two windows is still met.
    start = Math.max(start + 1, Math.floor((start + end) / 2));
  }
  return best?.text ?? cut(flat, MAX_EXCERPT_LENGTH);
}

/**
 * The excerpt of a section: the line of prose that holds the most of the words searched for,
 * the earliest among equals, else the first line of prose, else nothing. Code, HTML blocks and
 * headings are not prose.
 */
function excerptOf(section: string, matched: (text: string) => number): string | undefined {
  const blocks = openBlocks();
  let first: string | undefined;
  let best: { readonly line: string; readonly count: number } | undefined;
  let lineStart = 0;
  while (lineStart <= section.length) {
    const lineBreak = section.indexOf("\n", lineStart);
    const line = section.slice(lineStart, lineBreak < 0 ? section.length : lineBreak).trimEnd();
    lineStart = lineBreak < 0 ? section.length + 1 : lineBreak + 1;
    const head = line.slice(0, 1000);
    if (consumeBlockLine(blocks, head) || BLANK.test(head) || HEADING.test(head)) {
      continue;
    }
    const count = matched(line);
    if (count > 0 && (best === undefined || count > best.count)) {
      best = { line, count };
    }
    if (first === undefined) {
      const flat = flatten(line);
      if (flat.length > 0) {
        first = cut(flat, MAX_EXCERPT_LENGTH);
      }
    }
  }
  return best === undefined ? first : excerptOfLine(best.line, matched);
}

/** How many of the words searched for a text holds, each counted once. */
function matcherOf(
  lexemes: readonly string[],
  language: string | undefined,
): (candidate: string) => number {
  const wanted = new Set(lexemes);
  return (candidate) =>
    new Set(
      searchLexemes(candidate, language)
        .map((lexeme) => lexeme.lexeme)
        .filter((lexeme) => wanted.has(lexeme)),
    ).size;
}

/**
 * The excerpt of a section a search found by other means than its words, such as its meaning
 * (ADR-0064): the line of its prose that holds the most of the words searched for, else its first
 * line of prose, else nothing, as `matchSections` excerpts the sections the words matched.
 */
export function sectionExcerpt(
  text: string,
  section: DocumentSection,
  lexemes: readonly string[],
  language?: string | undefined,
): string | undefined {
  return excerptOf(sectionBody(text, section), matcherOf(lexemes, language));
}

/**
 * The sections of `text` that the lexemes of a query match, best first, at most `limit` of
 * them: each heading's section is ranked by its heading path and its own text, with the word
 * rules of `language`, as the documents themselves are ranked. The text before the first
 * heading is a section of its own when it holds prose; a document without headings is one
 * section. Empty when nothing matches.
 *
 * A section that holds nothing but its heading is never among them (ADR-0194): reading it
 * returns the heading alone, and the sections under it match by its heading, which is in their
 * path. Its words still count where the words of the document are weighed and judged.
 *
 * Each word counts by its rarity among the sections of this document (ADR-0100), as a word
 * counts by its rarity among the documents of a mount where the documents are ranked
 * (ADR-0069): the word every section of a long table holds says nothing of which section is
 * meant, and the word one section holds says it. How rare a word is in the mount tells the
 * documents apart and not the sections of one, so `weights` is no longer read.
 */
export function matchSections(
  text: string,
  lexemes: readonly string[],
  options: {
    readonly language?: string | undefined;
    /** No longer read: the words are weighed by the document's own sections. */
    readonly weights?: readonly number[] | undefined;
    readonly limit?: number | undefined;
    readonly outline?: MarkdownOutline | undefined;
  } = {},
): MatchedSection[] {
  return sectionsMatching(text, lexemes, options).sections;
}

/**
 * What {@link matchSections} answers, with how much of the query one section holds at most
 * (ADR-0138): the share of the query's weight, each word counting what `weights` says of it in
 * the mount (ADR-0069) and the same where nothing was counted, that the section holding the
 * most of it holds, from 0 to 1. A question is answered by a passage, so a document is judged
 * by the one section that holds the most of its words and not by the words scattered over it.
 * The sections are still ranked by the rarity of the words among the document's own sections.
 */
export function sectionsMatching(
  text: string,
  lexemes: readonly string[],
  options: {
    readonly language?: string | undefined;
    /** One per lexeme, as the mount weighs the query: what the share is counted in. */
    readonly weights?: readonly number[] | undefined;
    readonly limit?: number | undefined;
    readonly outline?: MarkdownOutline | undefined;
  } = {},
): { readonly sections: MatchedSection[]; readonly share: number } {
  if (lexemes.length === 0) {
    return { sections: [], share: 0 };
  }
  const outline = options.outline ?? outlineMarkdown(text);
  const sections = sectionsOf(text, outline);
  const standings = standingsOf(text, outline, sections);
  const matched = matcherOf(lexemes, options.language);
  // A section is ranked like a document: its own heading as the name, the headings above it as
  // the words of a path, and its text as the body, so that a section does not outrank its parent
  // on the parent's heading alone.
  const read = sections.map((section, at) => {
    const body = text.slice(section.offset, section.offset + section.length);
    const vector = searchVectorOf(
      [
        { weight: "A", text: section.heading[section.heading.length - 1] ?? "", names: true },
        { weight: "C", text: section.heading.slice(0, -1).join(" "), names: true },
        { weight: "D", text: body },
      ],
      options.language,
    );
    return { section, body, vector, alone: standings[at]?.alone === true };
  });
  const weights = queryWeights(
    read.length,
    lexemes.map((lexeme) => read.filter((item) => item.vector.has(lexeme)).length),
  );
  // A section that holds nothing but its heading is not a passage to name (ADR-0194): the
  // sections under it carry its heading in their path, and are ranked in its place.
  const ranked = read
    .filter((item) => !item.alone)
    .map(({ section, body, vector }) => ({
      section,
      body,
      rank: rankSearchVector(vector, lexemes, weights),
    }))
    .filter((item) => item.rank > 0)
    .sort((a, b) => b.rank - a.rank || a.section.offset - b.section.offset)
    .slice(0, options.limit ?? MAX_MATCHED_SECTIONS);
  let share = 0;
  for (const { vector } of read) {
    share = Math.max(
      share,
      heldShare(lexemes, options.weights, (lexeme) => vector.has(lexeme)),
    );
  }
  return {
    sections: ranked.map(({ section, body }) => ({
      heading: section.heading,
      offset: section.offset,
      length: section.length,
      // The heading's own line is the section's name, not its prose: a setext heading takes two.
      excerpt: excerptOf(body.slice(headingLineLength(body, section.heading.length > 0)), matched),
    })),
    share,
  };
}

/**
 * The text of a section without its heading line: what the section says, under the heading path
 * that names it. The text before the first heading has no heading line and is given whole.
 */
export function sectionBody(text: string, section: DocumentSection): string {
  const body = text.slice(section.offset, section.offset + section.length);
  return body.slice(headingLineLength(body, section.heading.length > 0));
}

/**
 * A section as it is embedded for the search by meaning (ADR-0064): the document's title and the
 * heading path, then the body, so that the vector carries where the passage stands as well as what
 * it says. A title that is the first heading, as a document's title usually is, is not said
 * twice. The same text is embedded wherever the vectors are made, in a deployment and by the
 * command, so that both find the same sections by the same query.
 */
export function embeddingTextOf(
  title: string | undefined,
  section: DocumentSection,
  text: string,
): string {
  const flat = (part: string): string => part.replaceAll(/\s+/g, " ").trim();
  const first = section.heading[0];
  const titled =
    title === undefined ||
    (first !== undefined && flat(first).toLowerCase() === flat(title).toLowerCase())
      ? []
      : [title];
  const head = [...titled, ...section.heading].map(flat).filter((part) => part.length > 0);
  const body = sectionBody(text, section).trim();
  if (head.length === 0) {
    return body;
  }
  return body.length === 0 ? head.join(" > ") : `${head.join(" > ")}: ${body}`;
}

/**
 * The number a skill's head is kept under among the vectors of its body, before every section
 * (ADR-0094). A section's number is its place in the order `sectionsOf` lists them, from 0; the
 * head is none of them, since the front-matter it is made of belongs to no section.
 */
export const HEAD_SECTION = -1;

/** What a body is embedded from: what kind of entry it is, and how the index names it. */
export interface EmbeddedEntry {
  readonly kind: string;
  readonly name?: string | null | undefined;
  readonly title?: string | null | undefined;
  readonly description?: string | null | undefined;
}

/** One text a body is embedded as: where it stands in the body, and what the model is given. */
export interface EmbeddedText extends DocumentSection {
  /** The section's place in the order `sectionsOf` lists them, from 0; `HEAD_SECTION` for a skill's head. */
  readonly section: number;
  readonly text: string;
}

/**
 * A skill's head as it is embedded (ADR-0094): its name and its description, the two things a
 * skill is chosen by, as one text, `name: description`. The sections of its body say how the
 * work is done, and a question about what a skill is for is nearer to this than to any of them.
 * `undefined` for an entry that is no skill, and for a skill without a name.
 */
export function headTextOf(entry: EmbeddedEntry): string | undefined {
  if (entry.kind !== "skill") {
    return undefined;
  }
  const flat = (part: string | null | undefined): string =>
    (part ?? "").replaceAll(/\s+/g, " ").trim();
  const name = flat(entry.name);
  const description = flat(entry.description);
  if (name.length === 0) {
    return undefined;
  }
  return description.length === 0 ? name : `${name}: ${description}`;
}

/**
 * Every text a body is embedded as, for the search by meaning (ADR-0064): a skill's head first
 * ({@link headTextOf}), which names no passage, then each section of the body as
 * {@link embeddingTextOf} writes it under the entry's title, a skill's name where it has none.
 * The one rule wherever the vectors are made, in a deployment and by the command, so that both
 * find the same things by the same query.
 */
export function embeddedTextsOf(entry: EmbeddedEntry, text: string): EmbeddedText[] {
  const title = entry.title ?? entry.name ?? undefined;
  const head = headTextOf(entry);
  const sections = sectionsOf(text).map((section, at) => ({
    ...section,
    section: at,
    text: embeddingTextOf(title, section, text),
  }));
  return head === undefined
    ? sections
    : [{ heading: [], offset: 0, length: 0, section: HEAD_SECTION, text: head }, ...sections];
}

/** The marks of an ATX heading and the blank after them, the start of what `HEADING` matches. */
const HEADING_START = /^ {0,3}#{1,6}[ \t]/;
/** A text that `.` matches to its end: no line terminator in it. */
const ONE_LINE = /^.*$/;

/**
 * Whether `HEADING` matches a line, answered in linear time: the pattern itself, on a long line
 * that holds a terminator other than a line feed (a carriage return, a line separator), tries
 * every share of the blanks after the marks between the two parts of it that can take them. The
 * first line of a setext heading can be of any length.
 */
const isHeadingLine = (line: string): boolean => HEADING_START.test(line) && ONE_LINE.test(line);

/** The characters of the heading at the start of a section: one line, two for a setext heading, none for a preamble. */
function headingLineLength(body: string, headed: boolean): number {
  if (!headed) {
    return 0;
  }
  const firstBreak = body.indexOf("\n");
  const firstLine = firstBreak < 0 ? body : body.slice(0, firstBreak);
  if (isHeadingLine(firstLine) || firstBreak < 0) {
    return firstBreak < 0 ? body.length : firstBreak + 1;
  }
  const secondBreak = body.indexOf("\n", firstBreak + 1);
  return secondBreak < 0 ? body.length : secondBreak + 1;
}
