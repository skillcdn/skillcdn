import { splitFrontMatter } from "./front-matter.js";
import { parentDirectory } from "./repo-layout.js";
import { MAX_REPO_PATH_LENGTH, type RepoPath, resolveRepoPath } from "./repo-path.js";
import { parseSkillUri, SKILL_URI_SCHEME, skillUriPrefix } from "./skill-uri.js";

/**
 * Work bounds for untrusted Markdown; these are independent of the repository size. A file of a
 * skill names at most this many Markdown files, pictures and other files each: its references are
 * counted by the files they name, so that an index whose every row links another section of the
 * same chapter counts that chapter once (ADR-0082). A document is not bounded by the files it
 * names (ADR-0186).
 */
export const MAX_MARKDOWN_REFERENCES = 200;
/**
 * How many links to Markdown files one source file records, whatever number of files they name;
 * for a document, how many pictures and how many other files as well.
 */
export const MAX_MARKDOWN_LINKS = 2000;
/** How many characters of a source file are read for its links: a longer one has none inspected. */
export const MAX_LINK_MARKDOWN_LENGTH = 262_144;
/**
 * How much reading the destinations and the titles of one source file's links are given, in
 * multiples of the file's length. A destination is read from where it opens and a title from
 * where the destination ends, whatever was read for the link before: links that close where they
 * stand are read once, and links that open inside one another have the same characters read for
 * each of them, which without a bound is work that grows with their number and not with the
 * text. The links behind the bound are not inspected.
 */
export const MAX_LINK_READING = 4;
/** How many links to files of other packs one source file records. */
export const MAX_PACK_LINKS = 50;

/** What a source file is, for the bounds its links are held to. */
export interface MarkdownLinkOptions {
  /**
   * True for a document: its links are bounded by their number alone, {@link MAX_MARKDOWN_LINKS}
   * of each kind, since a document is served whether or not a link names it and naming another
   * file costs nothing more (ADR-0186). Left out, the file is held to the bounds of a skill, which
   * count the files named as well, {@link MAX_MARKDOWN_REFERENCES} of each kind.
   */
  readonly document?: boolean;
}

/**
 * A bound that kept links of a source file from being inspected, with the number it stands at:
 * the `length` of the file in characters, past which none of its links are inspected; the
 * `reading` its destinations and titles are given, in multiples of its length, past which the
 * links that follow are not inspected ({@link MAX_LINK_READING}); the `links` to Markdown files;
 * the Markdown `files` those links name, for a file that is no document; the `images`; and the
 * `others`, the links to files that are neither.
 */
export interface MarkdownLinkLimit {
  readonly kind: "length" | "reading" | "links" | "files" | "images" | "others";
  readonly maximum: number;
}

export interface MarkdownReference {
  /** The author's destination, including any fragment. */
  readonly href: string;
  /** The resolved path from the repository root, with no fragment. */
  readonly path: RepoPath;
  /** The fragment of the destination, decoded: the section of the file the link names (ADR-0082). */
  readonly fragment?: string;
}

export interface MarkdownReferenceInspection {
  readonly references: readonly MarkdownReference[];
  /** True when input or reference limits prevented inspecting every local link. */
  readonly truncated: boolean;
}

/** One local link of a document that is not a reference: a picture, or a file that is not Markdown. */
export interface MarkdownLink {
  /** The author's destination, including any fragment. */
  readonly href: string;
  /** The resolved path from the repository root, with no fragment. */
  readonly path: RepoPath;
  /** For a picture: its alternative text, trimmed; empty when it has none. */
  readonly alt?: string;
}

/**
 * A link to a file of another pack (ADR-0120): its destination is a skill URI,
 * `skill://gh/<owner>/<repo>/<path>`, which names the pack and the file in it. The index of a
 * repository does not look into another, so the link is kept as written and followed by whoever
 * reads it, at the pack it names.
 */
export interface PackLink {
  /** The author's destination, including any fragment. */
  readonly href: string;
  /**
   * The pack as an address without a ref, `gh/<owner>/<repo>`, and the path of the file in it;
   * both `undefined` for a destination under the scheme that is not a skill URI.
   */
  readonly pack: string | undefined;
  readonly path: RepoPath | undefined;
}

/** Every local link of a document, by what it names. */
export interface MarkdownLinkInspection extends MarkdownReferenceInspection {
  /** The links to files of other packs, at most {@link MAX_PACK_LINKS}. */
  readonly packs: readonly PackLink[];
  /** The pictures, `![alt](...)`, with their alternative text. */
  readonly images: readonly MarkdownLink[];
  /** The links to files that are neither Markdown nor pictures: originals, data, scripts. */
  readonly files: readonly MarkdownLink[];
  /**
   * The bounds that kept a link from being inspected, each once, in the order they were met;
   * empty unless `truncated`.
   */
  readonly limits: readonly MarkdownLinkLimit[];
}

/**
 * Resolve one local destination to a file of the repository, whatever the file is, decoding it
 * once and never escaping the repository; `undefined` for a URL, an anchor or a path that leaves.
 */
export function resolveLocalLink(source: RepoPath, href: string): RepoPath | undefined {
  if (href.length === 0 || href.length > MAX_REPO_PATH_LENGTH || href.startsWith("#")) {
    return undefined;
  }
  let destination: string;
  try {
    destination = decodeURIComponent(href.split(/[?#]/, 1)[0] ?? "");
  } catch {
    return undefined;
  }
  if (
    destination.length === 0 ||
    destination.startsWith("//") ||
    /^[a-z][a-z0-9+.-]*:/i.test(destination)
  ) {
    return undefined;
  }
  return resolveRepoPath(parentDirectory(source), destination);
}

/**
 * The fragment of a link destination, decoded once: what follows its first `#`, or nothing when
 * it has none or an empty one. A fragment that does not decode is taken as written.
 */
export function fragmentOf(href: string): string | undefined {
  const hash = href.indexOf("#");
  if (hash < 0 || hash === href.length - 1) {
    return undefined;
  }
  const raw = href.slice(hash + 1);
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** Resolve one local Markdown destination, decoding it once and never escaping the repository. */
export function resolveMarkdownReference(source: RepoPath, href: string): RepoPath | undefined {
  const path = resolveLocalLink(source, href);
  return path?.toLowerCase().endsWith(".md") ? path : undefined;
}

/** Remove code and front-matter before interpreting link syntax. */
function prose(markdown: string): string {
  const split = splitFrontMatter(markdown);
  const body = split.kind === "found" ? split.body : markdown;
  let fence: { marker: string; length: number } | undefined;
  const lines = body.split("\n").map((line) => {
    const opening = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence !== undefined) {
      if (
        opening?.[1]?.[0] === fence.marker &&
        opening[1].length >= fence.length &&
        line.slice(opening[0].length).trim().length === 0
      ) {
        fence = undefined;
      }
      return "";
    }
    if (opening?.[1] !== undefined) {
      fence = { marker: opening[1][0] ?? "`", length: opening[1].length };
      return "";
    }
    return /^( {4}|\t)/.test(line) ? "" : line;
  });
  return withoutCodeSpans(
    lines.join("\n").replace(/<!--[\s\S]*?(?:-->|$)/g, (comment) => " ".repeat(comment.length)),
  );
}

/** Match whole delimiter runs, with linear work even when no delimiter has a closing run. */
function withoutCodeSpans(text: string): string {
  const runs = Array.from(text.matchAll(/`+/g), (match) => ({
    start: match.index,
    end: match.index + match[0].length,
    next: undefined as number | undefined,
    escapedNext: undefined as number | undefined,
  }));
  const nextByLength = new Map<number, number>();
  for (let index = runs.length - 1; index >= 0; index -= 1) {
    const run = runs[index];
    if (run === undefined) continue;
    const length = run.end - run.start;
    run.next = nextByLength.get(length);
    // Outside a span, an escape consumes only the first backtick of an opening run.
    run.escapedNext = nextByLength.get(length - 1);
    nextByLength.set(length, index);
  }
  const parts: string[] = [];
  let copiedThrough = 0;
  for (let index = 0; index < runs.length; index += 1) {
    const run = runs[index];
    if (run === undefined) continue;
    const openingEscaped = escaped(text, run.start);
    const closingIndex = openingEscaped ? run.escapedNext : run.next;
    const closing = closingIndex === undefined ? undefined : runs[closingIndex];
    if (closing === undefined || closingIndex === undefined) continue;
    const start = run.start + Number(openingEscaped);
    parts.push(text.slice(copiedThrough, start), " ".repeat(closing.end - start));
    copiedThrough = closing.end;
    index = closingIndex;
  }
  parts.push(text.slice(copiedThrough));
  return parts.join("");
}

function escaped(text: string, at: number): boolean {
  let slashes = 0;
  while (at > 0 && text[at - 1] === "\\") {
    slashes += 1;
    at -= 1;
  }
  return slashes % 2 === 1;
}

/**
 * How many characters have been read for the destinations and the titles of one file's links.
 * The readers below count every character they look at, so that the count is the work done.
 */
interface Reading {
  read: number;
}

/** A bounded destination reader, including balanced parentheses and angle destinations. */
function destinationAt(
  text: string,
  start: number,
  reading: Reading,
): { href: string; end: number } | undefined {
  let at = start;
  while (at < text.length && /\s/.test(text[at] ?? "")) {
    reading.read += 1;
    at += 1;
  }
  const angle = text[at] === "<";
  if (angle) at += 1;
  const from = at;
  let depth = 0;
  for (; at < text.length && at - from <= MAX_REPO_PATH_LENGTH; at += 1) {
    reading.read += 1;
    const char = text[at];
    if (char === "\\" && /[!"#$%&'()*+,\-./:;<=>?@[\]\\^_`{|}~]/.test(text[at + 1] ?? "")) {
      reading.read += 1;
      at += 1;
      continue;
    }
    if (angle ? char === ">" : /\s/.test(char ?? "") || (char === ")" && depth === 0)) {
      const href = text.slice(from, at).replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\]\\^_`{|}~])/g, "$1");
      return href.length === 0 ? undefined : { href, end: angle ? at + 1 : at };
    }
    if (!angle && char === "(") depth += 1;
    if (!angle && char === ")") depth -= 1;
    if (angle && (char === "\n" || char === "<")) return undefined;
  }
  return !angle && depth === 0 && at === text.length && at > from
    ? { href: text.slice(from, at), end: at }
    : undefined;
}

/** How far behind a destination its title and the parenthesis that closes the link are looked for. */
const MAX_TITLE_REACH = 2048;

/**
 * Whether a link closes behind its destination: spaces, a title in quotes or in parentheses that
 * ends on the line it began on, spaces, and the closing parenthesis, all within
 * {@link MAX_TITLE_REACH} characters of `start`. It is what the pattern
 * `^\s*(?:"[^"\n]*"|'[^'\n]*'|\([^\n]*\))?\s*\)` finds there, with every character read once.
 * The pattern reads a run of spaces again for each space of it, and a title in parentheses again
 * for each parenthesis that could end it, which is work that no count of characters measures.
 */
function closesBehind(text: string, start: number, reading: Reading): boolean {
  const end = Math.min(text.length, start + MAX_TITLE_REACH);
  let at = start;
  const spaces = (): void => {
    while (at < end && /\s/.test(text[at] ?? "")) {
      reading.read += 1;
      at += 1;
    }
  };
  spaces();
  const opener = at < end ? text[at] : undefined;
  if (opener === '"' || opener === "'") {
    at += 1;
    while (at < end && text[at] !== opener && text[at] !== "\n") {
      reading.read += 1;
      at += 1;
    }
    // A quote left open on its line is no title, and no parenthesis either.
    if (at >= end || text[at] !== opener) return false;
    at += 1;
    spaces();
  } else if (opener === "(") {
    // The title ends at a parenthesis of its line that nothing but spaces parts from the one that
    // closes the link: `closed` says that the last character that is no space was such a one.
    let closed = false;
    let sameLine = true;
    for (at += 1; at < end; at += 1) {
      reading.read += 1;
      const char = text[at] ?? "";
      if (char === ")" && closed) return true;
      if (char === "\n") sameLine = false;
      if (!/\s/.test(char)) closed = char === ")" && sameLine;
      if (!sameLine && !closed) return false;
    }
    return false;
  }
  return at < end && text[at] === ")";
}

const labelKey = (label: string): string => label.trim().replace(/\s+/g, " ").toLowerCase();

const MAX_LABEL_LENGTH = 999;

/**
 * Every `[label]` whose label has up to {@link MAX_LABEL_LENGTH} characters and no closing
 * bracket or line break inside, left to right and without overlap: what the pattern
 * `\[([^\]\n]{1,999})\]` finds, in linear time. The pattern itself rescans up to the length bound
 * from every opening bracket, which a text of brackets that never close turns into a quadratic
 * cost; here the next closing bracket and line break are found once and reused.
 */
function* bracketedLabels(
  text: string,
): Generator<{ readonly index: number; readonly end: number; readonly label: string }> {
  // The end of the text stands for "none", so that a search that found nothing is not repeated.
  const nextOrEnd = (needle: string, from: number): number => {
    const found = text.indexOf(needle, from);
    return found < 0 ? text.length : found;
  };
  let closing = -1;
  let lineBreak = -1;
  let at = text.indexOf("[");
  while (at >= 0) {
    if (closing < at) closing = nextOrEnd("]", at + 1);
    if (closing === text.length) return;
    if (lineBreak < at) lineBreak = nextOrEnd("\n", at + 1);
    const length = closing - at - 1;
    // An empty label is a link with no text, or a picture with no words: the latter is reported.
    if (length <= MAX_LABEL_LENGTH && lineBreak > closing) {
      yield { index: at, end: closing + 1, label: text.slice(at + 1, closing) };
      at = text.indexOf("[", closing + 1);
    } else {
      at = text.indexOf("[", at + 1);
    }
  }
}

/**
 * Local .md links in prose: inline, full/collapsed reference, and shortcut reference links.
 * Images, code, external URLs, malformed encodings and paths outside the repository are ignored.
 * This intentionally does not interpret HTML or bare filenames as publication declarations.
 */
export function extractMarkdownReferences(
  source: RepoPath,
  markdown: string,
): readonly MarkdownReference[] {
  return inspectMarkdownReferences(source, markdown).references;
}

/** Inspect references without silently presenting a bounded result as complete. */
export function inspectMarkdownReferences(
  source: RepoPath,
  markdown: string,
): MarkdownReferenceInspection {
  const { references, truncated } = inspectMarkdownLinks(source, markdown);
  return { references, truncated };
}

const SKILL_URI = `${SKILL_URI_SCHEME}://`;
const isSkillUri = (href: string): boolean =>
  href.slice(0, SKILL_URI.length).toLowerCase() === SKILL_URI;

/**
 * Every local link in prose, by what it names: the Markdown files, which are the references
 * that extend what is readable; the pictures, with their alternative text; and the other files.
 * Inline, full, collapsed and shortcut forms, for links and pictures alike. Code, external URLs,
 * malformed encodings and paths outside the repository are ignored. The pictures and the other
 * files stop at {@link MAX_MARKDOWN_REFERENCES} each; the references stop at that many files
 * named and at {@link MAX_MARKDOWN_LINKS} links to them. A document (`options.document`) is held
 * to the number of its links alone, {@link MAX_MARKDOWN_LINKS} of each kind (ADR-0186). The
 * destinations and the titles are read within {@link MAX_LINK_READING} times the length of the
 * file, and the links behind that are not inspected. `truncated` says that a bound was passed,
 * and `limits` which.
 */
export function inspectMarkdownLinks(
  source: RepoPath,
  markdown: string,
  options: MarkdownLinkOptions = {},
): MarkdownLinkInspection {
  return inspectLinksCounted(source, markdown, options).inspection;
}

/**
 * What {@link inspectMarkdownLinks} answers, with the characters it read for destinations and
 * titles on the way. The package does not export it: it is for the tests that hold that reading
 * to {@link MAX_LINK_READING} by its count, where a clock would only say that a machine was fast.
 */
export function inspectLinksCounted(
  source: RepoPath,
  markdown: string,
  options: MarkdownLinkOptions = {},
): { readonly inspection: MarkdownLinkInspection; readonly read: number } {
  if (markdown.length > MAX_LINK_MARKDOWN_LENGTH) {
    return {
      inspection: {
        references: [],
        images: [],
        files: [],
        packs: [],
        truncated: true,
        limits: [{ kind: "length", maximum: MAX_LINK_MARKDOWN_LENGTH }],
      },
      read: 0,
    };
  }
  const reading: Reading = { read: 0 };
  const document = options.document === true;
  /** How many pictures, and how many other files, the source file may name. */
  const perKind = document ? MAX_MARKDOWN_LINKS : MAX_MARKDOWN_REFERENCES;
  const text = prose(markdown);
  const definitions = new Map<string, string>();
  const withoutDefinitions = text.replace(
    /^ {0,3}\[([^\]\n]{1,999})\]:([^\n]*)$/gm,
    (line: string, label: string, rest: string) => {
      const found = destinationAt(rest, 0, reading);
      const key = labelKey(label);
      if (found !== undefined && !definitions.has(key)) definitions.set(key, found.href);
      return " ".repeat(line.length);
    },
  );
  const references: MarkdownReference[] = [];
  const images: MarkdownLink[] = [];
  const files: MarkdownLink[] = [];
  const packs: PackLink[] = [];
  const seen = new Set<string>();
  /** The Markdown files the references name: what their limit counts. */
  const referenced = new Set<string>();
  const limits: MarkdownLinkLimit[] = [];
  for (const match of bracketedLabels(withoutDefinitions)) {
    // The reading is held to a multiple of the file's length before each link, so that it ends
    // at most one link's destination and title past it, whatever the text opens and never closes.
    if (reading.read > MAX_LINK_READING * markdown.length) {
      limits.push({ kind: "reading", maximum: MAX_LINK_READING });
      break;
    }
    const at = match.index;
    // The second bracket of a full reference link is the label of the first, not a link.
    if (escaped(withoutDefinitions, at) || withoutDefinitions[at - 1] === "]") continue;
    const image = withoutDefinitions[at - 1] === "!" && !escaped(withoutDefinitions, at - 1);
    const after = match.end;
    let href: string | undefined;
    if (withoutDefinitions[after] === "(") {
      const found = destinationAt(withoutDefinitions, after + 1, reading);
      if (found !== undefined && closesBehind(withoutDefinitions, found.end, reading)) {
        href = found.href;
      }
    } else if (withoutDefinitions[after] === "[") {
      const reference = /^\[([^\]\n]{0,999})\]/.exec(withoutDefinitions.slice(after, after + 1001));
      if (reference !== null) href = definitions.get(labelKey(reference[1] || match.label));
    } else {
      href = definitions.get(labelKey(match.label));
    }
    if (href === undefined) continue;
    const key = `${image ? "!" : ""}${href}`;
    if (seen.has(key)) continue;
    const path = resolveLocalLink(source, href);
    if (path === undefined) {
      // A skill URI names a file of another pack; any other URL is no reference at all.
      if (!image && isSkillUri(href) && packs.length < MAX_PACK_LINKS) {
        seen.add(key);
        const named = parseSkillUri(href.split(/[?#]/, 1)[0] ?? "");
        packs.push({
          href,
          pack:
            named === undefined ? undefined : skillUriPrefix(named.address).slice(SKILL_URI.length),
          path: named?.path,
        });
      }
      continue;
    }
    const list = image ? images : path.toLowerCase().endsWith(".md") ? references : files;
    /** The bound this link would pass, were it recorded. */
    let passed: MarkdownLinkLimit | undefined;
    if (list !== references) {
      if (list.length >= perKind) passed = { kind: image ? "images" : "others", maximum: perKind };
    } else if (references.length >= MAX_MARKDOWN_LINKS) {
      passed = { kind: "links", maximum: MAX_MARKDOWN_LINKS };
    } else if (!document && !referenced.has(path) && referenced.size >= MAX_MARKDOWN_REFERENCES) {
      passed = { kind: "files", maximum: MAX_MARKDOWN_REFERENCES };
    }
    if (passed !== undefined) {
      const { kind } = passed;
      if (!limits.some((limit) => limit.kind === kind)) limits.push(passed);
      continue;
    }
    seen.add(key);
    if (image) {
      images.push({ href, path, alt: match.label.trim().replace(/\s+/g, " ") });
    } else if (list === references) {
      const fragment = fragmentOf(href);
      referenced.add(path);
      references.push({ href, path, ...(fragment === undefined ? {} : { fragment }) });
    } else {
      files.push({ href, path });
    }
  }
  return {
    inspection: { references, images, files, packs, truncated: limits.length > 0, limits },
    read: reading.read,
  };
}
