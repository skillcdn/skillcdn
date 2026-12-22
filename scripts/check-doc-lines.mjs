// Fails when a line of prose in the documentation is longer than PROSE_BOUND, or a row of a table
// longer than TABLE_BOUND. The documentation is written one sentence per line: a line break
// inside a paragraph is rendered as a space, so a page reads as it did, while a search answers
// with a sentence and not with a paragraph, a read of fifty lines is fifty sentences, an edit
// quotes one sentence, and a diff shows the sentence that changed.
//
//   node scripts/check-doc-lines.mjs [path or glob ...]           check
//   node scripts/check-doc-lines.mjs --write [path or glob ...]   break the paragraphs in place
//
// Without a path, every Markdown file of the repository that is documentation (see `leftOut`).
// `--write` breaks a paragraph after each sentence, and a sentence that is still longer than the
// bound after a colon or a semicolon, else after a comma. It only ever turns the space between
// two words into a line break: a line that is there stays, so a file that was written by the rule
// comes out as it went in, and a second run changes nothing. Code, tables, headings, HTML, front
// matter and link definitions are not touched, and neither is a line that ends in a hard break.
//
// What a line is, prose or a row or neither, is read with the parser the pages of the site are
// made with (apps/web/dev/docs.ts), taken from that workspace: a line is a paragraph's here where
// it is one there. A file is written only when it parses, with the same parser, to the tree it
// parsed to before, a line break in a text counting as a space; one that would not is left as it
// was and reported, since that is a mistake of this script and never of the file.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

/** The longest a line of prose may be, in characters, with what it is indented by. */
export const PROSE_BOUND = 400;
/**
 * The longest a row of a table may be. A row cannot be broken, so it has a bound of its own,
 * which is the longest row there is today: it comes down as the tables whose cells are
 * paragraphs become lists.
 */
export const TABLE_BOUND = 4300;
/** A long sentence is not broken where a piece shorter than this would be left on a line. */
const MIN_PIECE = 40;

/**
 * The decisions are left out for now, while their folder is given another structure. A path that
 * names the folder, or a file of it, is read all the same.
 */
const ADR_FOLDER_LEFT_OUT = "docs/adr";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Files an agent is handed, and the index held to the same number of lines. */
const LINE_COUNTED = new Set(["AGENTS.md", "AGENTS.override.md", "CLAUDE.md"]);
const LINE_COUNTED_PATHS = new Set(["docs/architecture.md"]);

/** Why a Markdown file is no documentation this script reads; `undefined` when it is. */
export function leftOut(file) {
  const name = file.slice(file.lastIndexOf("/") + 1);
  if (name === "CHANGELOG.md") return "written by changesets";
  if (file.startsWith(".changeset/") && name !== "README.md") {
    return "a changeset, which becomes an entry of a changelog line by line";
  }
  if (LINE_COUNTED.has(name) || file.startsWith(".claude/") || LINE_COUNTED_PATHS.has(file)) {
    return "held to a number of lines by scripts/check-agent-files.mjs";
  }
  if (name === "LICENSE.md") return "a license text";
  if (`/${file}`.includes("/fixtures/")) return "a fixture, whose bytes are part of a test";
  if (file.startsWith(".github/")) {
    return "a template of the git host, which shows a line break in a description as one";
  }
  return undefined;
}

const inAdrFolder = (path) =>
  path === ADR_FOLDER_LEFT_OUT || path.startsWith(`${ADR_FOLDER_LEFT_OUT}/`);

/** A glob over a path with `/` separators: `**` crosses directories, `*` and `?` do not. */
function globRegex(pattern) {
  let source = "";
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern.charAt(i);
    if (char === "*" && pattern.charAt(i + 1) === "*") {
      i += pattern.charAt(i + 2) === "/" ? 2 : 1;
      source += i + 1 >= pattern.length ? ".*" : "(.*/)?";
    } else if (char === "*") source += "[^/]*";
    else if (char === "?") source += "[^/]";
    else source += char.replace(/[.+()|{}^$\\[\]]/, "\\$&");
  }
  return new RegExp(`^${source}$`);
}

/**
 * The files a run reads, and what was asked for and is not read, each with why. A file not yet
 * committed is read too, so that a new page is measured before its first commit.
 */
export function documentFiles(paths = [], cwd = ROOT) {
  const tracked = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  )
    .split("\0")
    .filter((file) => file.endsWith(".md") && existsSync(join(ROOT, file)))
    .sort();
  if (paths.length === 0) {
    return {
      files: tracked.filter((file) => leftOut(file) === undefined && !inAdrFolder(file)),
      refused: [],
    };
  }
  const files = new Set();
  const refused = [];
  for (const given of paths) {
    const path = relative(ROOT, resolve(cwd, given)).replaceAll("\\", "/");
    const glob = /[*?]/.test(path) ? globRegex(path) : undefined;
    const named = tracked.filter((file) =>
      glob === undefined
        ? path === "" || file === path || file.startsWith(`${path}/`)
        : glob.test(file),
    );
    if (named.length === 0) {
      refused.push(`${given}: no Markdown file of the repository`);
      continue;
    }
    const read = named.filter(
      (file) => leftOut(file) === undefined && (!inAdrFolder(file) || inAdrFolder(path)),
    );
    for (const file of read) files.add(file);
    if (read.length > 0) continue;
    const why = leftOut(named[0]) ?? `${ADR_FOLDER_LEFT_OUT}/ is read only when it is named`;
    refused.push(`${given}: left out (${why})`);
  }
  return { files: [...files].sort(), refused };
}

/**
 * The parser of the site's pages (apps/web/dev/docs.ts), from the workspace that has it: this
 * script adds no dependency, and reads Markdown as the pages do.
 */
export async function loadParser() {
  const web = createRequire(join(ROOT, "apps", "web", "package.json"));
  const load = async (name) => {
    try {
      return await import(pathToFileURL(web.resolve(name)).href);
    } catch (error) {
      throw new Error(
        `check-doc-lines: ${name} is not installed for apps/web (run pnpm install): ${error instanceof Error ? error.message : error}`,
      );
    }
  };
  const [{ unified }, { default: remarkParse }, { default: remarkGfm }] = await Promise.all([
    load("unified"),
    load("remark-parse"),
    load("remark-gfm"),
  ]);
  const processor = unified().use(remarkParse).use(remarkGfm);
  return (text) => processor.parse(text);
}

/** The number of characters of a line, as an editor counts them. */
function width(text) {
  let count = 0;
  for (const _ of text) count += 1;
  return count;
}

/**
 * Where the front matter of a file ends, 0 where it has none: it starts on the very first line
 * with `---` and ends at the next line that is `---` or `...`, as the format reads it.
 */
function frontMatterEnd(text) {
  const first = text.indexOf("\n");
  if (first < 0 || text.slice(0, first).trimEnd() !== "---") return 0;
  let at = first + 1;
  while (at <= text.length) {
    const next = text.indexOf("\n", at);
    const line = text.slice(at, next < 0 ? text.length : next).trimEnd();
    if (line === "---" || line === "...") return next < 0 ? text.length : next + 1;
    if (next < 0) break;
    at = next + 1;
  }
  // Front matter that is never closed runs to the end: nothing of such a file is Markdown.
  return text.length;
}

/** The tree of a file's body: its front matter is no Markdown, and is read as empty lines. */
function treeOf(text, parse) {
  const end = frontMatterEnd(text);
  return parse(end === 0 ? text : text.slice(0, end).replace(/[^\r\n]/g, " ") + text.slice(end));
}

/** What a paragraph may be inside of and still be broken: a list, a quote, or nothing. */
const CONTAINERS = new Set(["root", "list", "listItem", "blockquote"]);

/**
 * The lines of a file by what they are, `prose`, `table` or `other`, from 0, its paragraphs
 * with what a line added to one has to start with, and the lines of its stray rows from 1.
 */
function read(text, parse) {
  const starts = [0];
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) starts.push(at + 1);
  /** The line an offset is on, from 0. */
  const lineOf = (offset) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle] <= offset) low = middle;
      else high = middle - 1;
    }
    return low;
  };
  const kinds = new Array(starts.length).fill("other");
  const paragraphs = [];
  const strayRows = [];
  const mark = (first, last, kind) => kinds.fill(kind, first, last + 1);
  const visit = (node, ancestors) => {
    const from = node.position?.start.offset;
    const to = node.position?.end.offset;
    if ((node.type === "table" || node.type === "paragraph") && from !== undefined) {
      const first = lineOf(from);
      const last = lineOf(Math.max(from, to - 1));
      if (node.type === "table") {
        mark(first, last, "table");
        return;
      }
      let rows = text[from] === "|";
      for (let line = first + 1; line <= last && !rows; line += 1) {
        let at = starts[line];
        while (text[at] === " " || text[at] === "\t" || text[at] === ">") at += 1;
        rows = text[at] === "|";
      }
      if (rows) {
        // Rows that a blank line cut off their table, or that never had a header: a paragraph
        // to a parser, a table to whoever wrote it. They are measured as rows and left alone.
        mark(first, last, "table");
        strayRows.push(first + 1);
        return;
      }
      mark(first, last, "prose");
      const parent = ancestors.at(-1);
      paragraphs.push({
        node,
        breakable: ancestors.every((ancestor) => CONTAINERS.has(ancestor.type)),
        quotes: ancestors.filter((ancestor) => ancestor.type === "blockquote").length,
        task:
          parent?.type === "listItem" &&
          typeof parent.checked === "boolean" &&
          parent.children[0] === node,
      });
      return;
    }
    for (const child of node.children ?? []) visit(child, [...ancestors, node]);
  };
  visit(treeOf(text, parse), []);
  return { kinds, paragraphs, strayRows };
}

/** What closes a quotation, a parenthesis or an emphasis after the mark that ends a sentence. */
const CLOSERS = new Set([")", "]", '"', "'", "\u201d", "\u2019", "*", "_", "~"]);
/** Abbreviations a period belongs to, whatever follows. */
const ABBREVIATIONS = new Set(["e.g", "i.e", "cf", "vs", "viz", "approx", "incl", "esp"]);
/** Abbreviations a period belongs to when a number follows. */
const BEFORE_A_NUMBER = new Set(["no", "nos", "fig", "sec", "pp", "vol"]);
/**
 * What a line must not start with, since a line of a paragraph that starts so is something
 * else: an item of a list, a heading, a quote, a row, a fence, HTML, the underline of a heading
 * or a thematic break, a definition.
 */
const STARTS_A_BLOCK =
  /^(?:[-+=#>|<]|[*_](?:[ \t]|$)|([*_])[ \t]*\1[ \t]*\1|`{3}|~{3}|\d{1,9}[.)](?:[ \t]|$)|\[[^\]]*\]:)/;
/** A line that could be the row under the header of a table. */
const DELIMITER_ROW = /^[|:\- \t]*-[|:\- \t]*$/;
const HARD_BREAK = /(?:\\| {2,})$/;

/**
 * What the space at `at` of a line follows, when a line may end there: the end of a `sentence`,
 * a `clause` (a colon or a semicolon) or a `comma`. `next` is where the next word starts.
 */
function endingAt(line, at, next) {
  let k = at - 1;
  while (k >= 0 && CLOSERS.has(line[k])) k -= 1;
  if (k < 0) return undefined;
  const mark = line[k];
  if (mark === ",") return "comma";
  if (mark === ":" || mark === ";") return "clause";
  if (mark !== "." && mark !== "?" && mark !== "!") return undefined;
  const following = line[next] ?? "";
  // A sentence starts with a capital, a number or markup: "etc. and so on" goes on.
  if (/\p{Ll}/u.test(following)) return undefined;
  if (mark !== ".") return "sentence";
  const before = line.slice(0, k);
  const numberFollows = /\d/.test(following);
  // A version that goes on, "0.7. 1", is no end.
  if (numberFollows && /\d$/.test(before)) return undefined;
  // The word the period follows, without what opens a quotation or an emphasis before it.
  const word = /\S+$/
    .exec(before)?.[0]
    .replace(/^[(["'\u201c\u2018*_~]+/, "")
    .toLowerCase();
  if (word === undefined) return "sentence";
  // An initial, "J. Doe", and letters with periods between them, "p.m.".
  if (/^(?:\p{L}\.)*\p{L}$/u.test(word)) return undefined;
  if (ABBREVIATIONS.has(word)) return undefined;
  if (numberFollows && BEFORE_A_NUMBER.has(word)) return undefined;
  return "sentence";
}

/** The spans of a paragraph's source that are plain text: where a space is a space. */
function textSpans(paragraph) {
  const spans = [];
  const collect = (node) => {
    for (const child of node.children ?? []) {
      const from = child.position?.start.offset;
      const to = child.position?.end.offset;
      if (child.type === "text" && from !== undefined && to !== undefined) spans.push([from, to]);
      else if (child.type === "emphasis" || child.type === "strong" || child.type === "delete") {
        collect(child);
      }
    }
  };
  collect(paragraph);
  return spans;
}

/**
 * What a line added to a paragraph starts with, from what its first line has before its text:
 * the marks of the quotes it is in, and spaces as wide as everything else, so that the line is
 * in the item its paragraph is in under every parser.
 */
function continuationOf(lead, quotes, task) {
  let left = quotes;
  const kept = task ? lead.replace(/\[[ \txX]\][ \t]+$/, "") : lead;
  return kept.replace(/[^ \t]/g, (character) => {
    if (character === ">" && left > 0) {
      left -= 1;
      return ">";
    }
    return " ";
  });
}

/** The places where a paragraph is broken: each a run of spaces, and what is put for it. */
function breaksOf(text, { node, breakable, quotes, task }, eol, bound) {
  const start = node.position.start.offset;
  const end = node.position.end.offset;
  if (!breakable || start === undefined || end === undefined) return [];
  const spans = textSpans(node);
  const inText = (from, to) => spans.some(([low, high]) => low <= from && to <= high);
  const firstLineStart = text.lastIndexOf("\n", start - 1) + 1;
  const continuation = continuationOf(text.slice(firstLineStart, start), quotes, task);
  const prefix = new RegExp(`^(?:[ \\t]*>){0,${quotes}}[ \\t]*`);

  const lines = [];
  for (let lineStart = firstLineStart; lineStart < end; ) {
    const lineBreak = text.indexOf("\n", lineStart);
    const next = lineBreak < 0 ? text.length : lineBreak;
    const lineEnd = next > lineStart && text[next - 1] === "\r" ? next - 1 : next;
    const whole = text.slice(lineStart, lineEnd);
    const contentStart =
      lineStart === firstLineStart ? start : lineStart + (prefix.exec(whole)?.[0].length ?? 0);
    lines.push({ lineStart, contentStart, lineEnd, whole });
    lineStart = next + 1;
  }
  // A line that could be the second row of a table is left alone with all of its paragraph:
  // the line above it must not become a header of as many cells.
  if (lines.some((line) => DELIMITER_ROW.test(text.slice(line.contentStart, line.lineEnd)))) {
    return [];
  }

  const breaks = [];
  for (const { lineStart, contentStart, lineEnd, whole } of lines) {
    if (HARD_BREAK.test(whole)) continue;
    const limit = Math.min(lineEnd, end);
    const content = text.slice(contentStart, limit);
    const candidates = [];
    for (const match of content.matchAll(/[ \t]+/g)) {
      const from = contentStart + match.index;
      const to = from + match[0].length;
      if (match.index === 0 || to >= limit || !inText(from, to)) continue;
      const kind = endingAt(content, match.index, to - contentStart);
      if (kind === undefined || STARTS_A_BLOCK.test(content.slice(to - contentStart))) continue;
      candidates.push({ from, to, kind });
    }
    const taken = candidates.filter((candidate) => candidate.kind === "sentence");
    const others = candidates.filter((candidate) => candidate.kind !== "sentence");

    // Each sentence that is still too long for a line, with what the line starts with.
    const sentences = [contentStart, ...taken.map((candidate) => candidate.to)].map(
      (from, index) => ({
        from,
        to: taken[index]?.from ?? lineEnd,
        lead: index === 0 ? width(text.slice(lineStart, contentStart)) : width(continuation),
      }),
    );
    for (const sentence of sentences) {
      let { from, lead } = sentence;
      for (;;) {
        const length = lead + width(text.slice(from, sentence.to));
        if (length <= bound) break;
        const open = others.filter(
          (candidate) =>
            candidate.from > from &&
            candidate.to < sentence.to &&
            width(text.slice(from, candidate.from)) >= MIN_PIECE &&
            width(text.slice(candidate.to, sentence.to)) >= MIN_PIECE,
        );
        if (open.length === 0) break;
        const head = (candidate) => lead + width(text.slice(from, candidate.from));
        const fits = open.filter((candidate) => head(candidate) <= bound);
        // The clause nearest the middle that leaves a line within the bound, else the comma;
        // where nothing fits, the first place there is.
        const clauses = fits.filter((candidate) => candidate.kind === "clause");
        const pool = clauses.length > 0 ? clauses : fits;
        let pick = open[0];
        let distance = Number.POSITIVE_INFINITY;
        for (const candidate of pool) {
          const off = Math.abs(head(candidate) - length / 2);
          if (off < distance) {
            pick = candidate;
            distance = off;
          }
        }
        taken.push(pick);
        from = pick.to;
        lead = width(continuation);
      }
    }
    for (const { from, to } of taken) breaks.push({ from, to, put: `${eol}${continuation}` });
  }
  return breaks;
}

/**
 * A file with each paragraph broken after its sentences, and a sentence longer than `bound`
 * where a clause of it ends.
 */
export function reflow(text, parse, bound = PROSE_BOUND) {
  const eol = /\r\n/.test(text) ? "\r\n" : "\n";
  const breaks = read(text, parse)
    .paragraphs.flatMap((paragraph) => breaksOf(text, paragraph, eol, bound))
    .sort((a, b) => b.from - a.from);
  let out = text;
  for (const { from, to, put } of breaks) out = `${out.slice(0, from)}${put}${out.slice(to)}`;
  return out;
}

/** A tree as it is rendered: without positions, and with a line break in a text as a space. */
function rendered(node) {
  const { position: _position, children, ...rest } = node;
  if (rest.type === "text") rest.value = rest.value.replace(/[ \t\r\n]+/g, " ");
  return children === undefined ? rest : { ...rest, children: children.map(rendered) };
}

/** Whether two texts of a file are rendered the same. */
export function rendersTheSame(before, after, parse) {
  return (
    JSON.stringify(rendered(treeOf(before, parse))) ===
    JSON.stringify(rendered(treeOf(after, parse)))
  );
}

/**
 * The lines of a file that are too long, each with what it is, its longest of each kind, and
 * where its stray rows are.
 */
export function measure(text, parse) {
  const { kinds, strayRows } = read(text, parse);
  const lines = text.split("\n");
  const long = [];
  const longest = { prose: 0, table: 0 };
  lines.forEach((raw, index) => {
    const kind = kinds[index];
    if (kind === "other") return;
    const characters = width(raw.endsWith("\r") ? raw.slice(0, -1) : raw);
    longest[kind] = Math.max(longest[kind], characters);
    if (characters > (kind === "prose" ? PROSE_BOUND : TABLE_BOUND)) {
      long.push({ line: index + 1, kind, characters });
    }
  });
  return { long, longest, kinds, strayRows };
}

async function main(argv) {
  const write = argv.includes("--write");
  const unknown = argv.find((argument) => argument.startsWith("--") && argument !== "--write");
  if (unknown !== undefined) {
    process.stderr.write(
      `check-doc-lines: unknown option ${unknown}\nusage: node scripts/check-doc-lines.mjs [--write] [path or glob ...]\n`,
    );
    process.exit(64);
  }
  const { files, refused } = documentFiles(
    argv.filter((argument) => !argument.startsWith("--")),
    process.cwd(),
  );
  if (refused.length > 0) {
    process.stderr.write(`doc lines: not read:\n  ${refused.join("\n  ")}\n`);
    process.exit(64);
  }
  const parser = await loadParser();

  const long = [];
  const unsafe = [];
  const stray = [];
  const longest = { prose: 0, table: 0 };
  let written = 0;
  let mended = 0;
  for (const file of files) {
    // A text is parsed once, however often it is asked about.
    const trees = new Map();
    const parse = (text) => {
      if (!trees.has(text)) trees.set(text, parser(text));
      return trees.get(text);
    };
    const path = join(ROOT, file);
    const text = readFileSync(path, "utf8");
    let now = measure(text, parse);
    // A check breaks nothing, and asks what breaking would mend only where a line is too long.
    const broken = write || now.long.length > 0 ? reflow(text, parse) : text;
    if (broken !== text && !rendersTheSame(text, broken, parse)) {
      unsafe.push(file);
    } else if (broken !== text) {
      const after = measure(broken, parse);
      if (write) {
        writeFileSync(path, broken);
        written += 1;
        now = after;
      } else {
        mended += now.long.length - after.long.length;
      }
    }
    for (const kind of ["prose", "table"]) {
      longest[kind] = Math.max(longest[kind], now.longest[kind]);
    }
    for (const line of now.strayRows) stray.push(`${file}:${line}`);
    for (const { line, kind, characters } of now.long) {
      long.push(
        kind === "prose"
          ? `${file}:${line}: ${characters} characters of prose, over the ${PROSE_BOUND} allowed`
          : `${file}:${line}: a table row of ${characters} characters, over the ${TABLE_BOUND} allowed`,
      );
    }
  }

  if (write) process.stdout.write(`doc lines: ${written} of ${files.length} files rewritten\n`);
  if (stray.length > 0) {
    process.stderr.write(
      `doc lines: rows of a table that are a paragraph, since no header stands right above them (a blank line cut them off?); they are measured as rows:\n  ${stray.join("\n  ")}\n`,
    );
  }
  if (unsafe.length > 0) {
    process.stderr.write(
      `doc lines: breaking these would change what they are rendered as, so they are left as they were; that is a mistake of scripts/check-doc-lines.mjs, to mend there:\n  ${unsafe.join("\n  ")}\n`,
    );
  }
  if (long.length > 0) {
    const how = write
      ? "there is no place to break these at: break a sentence by hand where a clause of it ends, and shorten the cells of a row or make its table a list"
      : `the documentation is written one sentence per line: \`node scripts/check-doc-lines.mjs --write <path>\` breaks the paragraphs after their sentences, which mends ${mended} of these ${long.length}; what it leaves is broken by hand where a clause ends, and a row is mended by shortening its cells or making its table a list`;
    process.stderr.write(`doc lines: too long; ${how}:\n  ${long.join("\n  ")}\n`);
  }
  if (unsafe.length > 0 || long.length > 0) {
    process.exitCode = 1;
    return;
  }
  process.stdout.write(
    `doc lines: ${files.length} files, prose within ${PROSE_BOUND} characters a line (the longest has ${longest.prose}) and table rows within ${TABLE_BOUND} (${longest.table})\n`,
  );
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2));
}
