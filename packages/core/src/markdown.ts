import type { FormatFields } from "./format-keys.js";
import { parseFrontMatter, splitFrontMatter } from "./front-matter.js";
import {
  BLANK,
  consumeBlockLine,
  HEADING,
  MAX_HEADING_LINE_LENGTH,
  openBlocks,
  plainText,
} from "./markdown-blocks.js";
import { parentDirectory } from "./repo-layout.js";
import { type RepoPath, resolveRepoPath } from "./repo-path.js";
import { cutWhole, hasForbiddenCodePoint } from "./text-safety.js";

const MAX_TITLE_LENGTH = 200;
const MAX_SUMMARY_LENGTH = 500;
/** A summary taken from the body is a glimpse, not the document. */
const MAX_SNIPPET_LENGTH = 200;
/**
 * How much of a paragraph the glimpse is taken from. Stripping markup can shorten text, so more
 * than the snippet is read, but not the whole paragraph, which can be as long as the lines the
 * scan reads.
 */
const MAX_SNIPPET_SOURCE_LENGTH = 4096;
/** A title and an introduction are near the top or they are not that; this also bounds the scan. */
const MAX_LINES_SCANNED = 200;

export interface MarkdownSummary {
  /** Front-matter `title`, else the first level-one heading. */
  readonly title: string | undefined;
  /**
   * Front-matter `description`, else the first paragraph after the title (or the first paragraph
   * of the document when it has no title), shortened.
   */
  readonly description: string | undefined;
  /** The document without its front-matter. */
  readonly body: string;
}

function shortText(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const text = value.replaceAll(/\s+/g, " ").trim();
  if (text.length === 0 || hasForbiddenCodePoint(text)) {
    return undefined;
  }
  return cutWhole(text, maxLength);
}

/** Lines that are markup rather than prose: they end a paragraph and never start one. */
const NOT_PROSE =
  /^ {0,3}(?:[>|!]|[-*+][ \t]|\d{1,9}[.)][ \t]|\[!\[|\[[^\]]+\]:|(?:[-*_][ \t]*){3,}$)/;

/** The line that opens a list item: its indentation, its marker, and the space before its text. */
const LIST_ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])([ \t]+)/;
/** A line that draws a rule. It ends a list, where a line that opens an item goes on with one. */
const RULE = /^ {0,3}(?:[-*_][ \t]*){3,}$/;
const QUOTE = /^ {0,3}>/;
/** The marks of the quotes and the list items a line opens or goes on, before what it says. */
const MARKS = /^(?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t])))*[ \t]*/;
/**
 * What stands behind those marks and is no text that the next line could carry on: nothing, a
 * rule or an item with no text, a heading, a fence, HTML.
 */
const NO_TEXT = /^(?:[-*+_ \t]*$|#{1,6}(?:[ \t]|$)|`{3}|~{3}|<)/;

/** The column the text of a line starts at, a tab reaching to the next multiple of four. */
function indentOf(head: string): number {
  let column = 0;
  for (const character of head) {
    if (character === " ") {
      column += 1;
    } else if (character === "\t") {
      column += 4 - (column % 4);
    } else {
      break;
    }
  }
  return column;
}

/** Whether a line of a list item or of a quote ends in text, which the line after it may carry on. */
function leavesText(head: string): boolean {
  return !NO_TEXT.test(head.slice(MARKS.exec(head)?.[0].length ?? 0));
}

/**
 * Whether a line begins as a numbered item does, at a number other than 1: right under text such
 * a line opens no list.
 */
function numberedPastOne(head: string): boolean {
  const marker = LIST_ITEM.exec(head)?.[2] ?? "";
  return /^\d/.test(marker) && Number.parseInt(marker, 10) !== 1;
}

/** What the top of a document says about itself: its title and its first paragraph of prose. */
function scanTop(body: string): { readonly title?: string; readonly paragraph?: string } {
  const blocks = openBlocks();
  let title: string | undefined;
  let beforeTitle: string | undefined;
  let afterTitle: string | undefined;
  let lines: string[] = [];
  // A list item and a quote are more than the line that opens them, and none of it is the
  // introduction. `item` is the column at which the text of the open list item starts: a line
  // indented that far is the item's, its next line, its next paragraph or an item under it, also
  // below a blank line. `carried` says that the line before left text of an item or of a quote
  // open, which the next line carries on though it has neither that indentation nor the quote's
  // mark.
  let item: number | undefined;
  let carried = false;
  const endParagraph = (): void => {
    if (lines.length > 0) {
      const text = lines.join(" ");
      if (title === undefined) {
        beforeTitle ??= text;
      } else {
        afterTitle ??= text;
      }
      lines = [];
    }
  };

  let lineStart = 0;
  for (let scanned = 0; scanned < MAX_LINES_SCANNED && lineStart <= body.length; scanned += 1) {
    const lineBreak = body.indexOf("\n", lineStart);
    const line = body.slice(lineStart, lineBreak < 0 ? body.length : lineBreak).trimEnd();
    lineStart = lineBreak < 0 ? body.length + 1 : lineBreak + 1;
    if (afterTitle !== undefined) {
      break;
    }
    // Patterns only ever see the head of a line; the rest of a long line is prose or nothing.
    const head = cutWhole(line, MAX_HEADING_LINE_LENGTH);
    const blank = BLANK.test(head);
    const indent = indentOf(head);
    // The item goes on under a blank line and with a line indented to its text; a block or a
    // heading that is neither ends it.
    const within = blank || (item !== undefined && indent >= item) ? item : undefined;
    // A fence or an HTML block opened in a list item ends with the item, whether or not its own
    // end was written: the line that leaves the item is read for what it is. While such a block
    // is open, `item` is set only when the block was opened in it.
    if (item !== undefined && within === undefined) {
      blocks.fence = undefined;
      blocks.htmlEnd = undefined;
    }

    // A fence, an HTML block and what is inside them are markup: a paragraph ends there, and a
    // picture or a paragraph inside a centred `<div>` is not the introduction.
    if (consumeBlockLine(blocks, head)) {
      endParagraph();
      carried = false;
      item = within;
      continue;
    }
    const heading = line.length <= MAX_HEADING_LINE_LENGTH ? HEADING.exec(line) : null;
    if (heading !== null) {
      endParagraph();
      carried = false;
      item = within;
      if (title === undefined && heading[1] === "#") {
        title = shortText(heading[2]?.replace(/[ \t]+#+$/, ""), MAX_TITLE_LENGTH);
        if (title === undefined) {
          // An unusable level-one heading is still where the introduction starts.
          title = "";
        }
      }
      continue;
    }
    if (blank) {
      // A blank line ends a quote and what a line could carry on; a list item goes on below it.
      endParagraph();
      carried = false;
      continue;
    }
    if (within !== undefined) {
      // Four columns behind the item's text and under no text, the line is code, which no line
      // carries on.
      carried = (carried || indent < within + 4) && leavesText(head);
      continue;
    }
    // Right under text, a numbered line opens a list only at 1, as a renderer has it: at any
    // other number it is the next line of the paragraph, or of what an item or a quote left open.
    const goesOn = (lines.length > 0 || carried) && numberedPastOne(head);
    if (!goesOn && NOT_PROSE.test(head)) {
      endParagraph();
      const opened = RULE.test(head) ? null : LIST_ITEM.exec(head);
      if (opened !== null) {
        // The text starts behind the marker and its spaces; behind five or more, or a tab, it is
        // taken to start one column behind the marker, which is the least it can be.
        const [, indentation = "", marker = "", space = ""] = opened;
        item = indentation.length + marker.length + (/^ {1,4}$/.test(space) ? space.length : 1);
        carried = leavesText(head);
      } else if (QUOTE.test(head)) {
        item = undefined;
        carried = leavesText(head);
      } else if (!carried || RULE.test(head)) {
        item = undefined;
        carried = false;
      }
      // Any other markup right under such text, a picture or a row, carries it on as words would.
      continue;
    }
    if (carried) {
      continue;
    }
    item = undefined;
    // Four columns in and under no paragraph, a line is code, which needs no fence; under a
    // paragraph it is the paragraph's next line.
    if (lines.length > 0 || indent < 4) {
      lines.push(head);
    }
  }
  endParagraph();
  return {
    ...(title === undefined || title.length === 0 ? {} : { title }),
    ...((title === undefined ? beforeTitle : afterTitle) === undefined
      ? {}
      : { paragraph: title === undefined ? beforeTitle : afterTitle }),
  };
}

function snippet(paragraph: string | undefined): string | undefined {
  const text = shortText(
    paragraph === undefined ? undefined : plainText(cutWhole(paragraph, MAX_SNIPPET_SOURCE_LENGTH)),
    Infinity,
  );
  if (text === undefined) {
    return undefined;
  }
  return text.length <= MAX_SNIPPET_LENGTH
    ? text
    : `${cutWhole(text, MAX_SNIPPET_LENGTH - 1).trimEnd()}…`;
}

/** What the index shows for a plain Markdown document. Malformed front-matter is simply not used. */
export function summarizeMarkdown(text: string): MarkdownSummary {
  const split = splitFrontMatter(text);
  if (split.kind !== "found") {
    const body = split.kind === "none" ? split.body : text;
    const top = scanTop(body);
    return { title: top.title, description: snippet(top.paragraph), body };
  }
  const frontMatter = parseFrontMatter(split.source);
  const fields: FormatFields<"document"> | undefined = frontMatter.ok
    ? frontMatter.value
    : undefined;
  const top = scanTop(split.body);
  return {
    title: shortText(fields?.get("title"), MAX_TITLE_LENGTH) ?? top.title,
    description:
      shortText(fields?.get("description"), MAX_SUMMARY_LENGTH) ?? snippet(top.paragraph),
    body: split.body,
  };
}

/** How many originals a document names in its front-matter `source`, and how long each may be. */
const MAX_DOCUMENT_SOURCES = 8;
const MAX_SOURCE_LENGTH = 300;

/**
 * What a document says it was made from (ADR-0076): the front-matter `source`, one value or a
 * list of them. A value is the path of the original in the repository, written as a link is,
 * relative to the document or from the root, or any other text, such as a title or a URL, which
 * is kept as written. Malformed front-matter, and any other key, names nothing.
 */
export function documentSources(text: string): string[] {
  const split = splitFrontMatter(text);
  if (split.kind !== "found") {
    return [];
  }
  const parsed = parseFrontMatter(split.source);
  if (!parsed.ok) {
    return [];
  }
  const fields: FormatFields<"document"> = parsed.value;
  const value = fields.get("source");
  const values: unknown[] = Array.isArray(value) ? value : [value];
  return values
    .flatMap((item) => {
      const source = shortText(item, MAX_SOURCE_LENGTH);
      return source === undefined ? [] : [source];
    })
    .slice(0, MAX_DOCUMENT_SOURCES);
}

/**
 * The file of the repository a `source` names, when it names one: a path as a link destination
 * is written, resolved from the document; `undefined` for a URL, an anchor or a path that leaves
 * the repository, which stay text.
 */
export function resolveDocumentSource(document: RepoPath, source: string): RepoPath | undefined {
  if (source.startsWith("#") || source.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(source)) {
    return undefined;
  }
  return resolveRepoPath(parentDirectory(document), source);
}
