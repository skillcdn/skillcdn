import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DOCS_PAGE_PATH, summarizeMarkdown } from "@skillcdn/core";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import type { Plugin } from "vite";
import { createSlugger, headingText } from "../src/docs/slug.js";
import type {
  DocsCatalog,
  DocsContent,
  DocsHeading,
  DocsPage,
  DocsSection,
  DocsSources,
  DocsText,
} from "../src/docs/types.js";
import { ORIGIN_PLACEHOLDER, REPOSITORY_URL } from "../src/site-constants.js";

// The documentation of the repository, rendered into pages of the site (ADR-0049). docs/nav.json
// says which Markdown files are published, in which sections and under which slugs; this reads
// them when the pages are built, resolves every link, and hands the pages to the app as three
// virtual modules: the catalog (what there is), small enough for any page to import, the
// content (the text of each page), which only the documentation page loads, and the sources (the
// Markdown served for agents), which only the server's side reads. A link that leads
// nowhere fails the build of a checkout: the pages are made from the repository, so a dead link
// is a mistake in the repository, and the build is where it is caught; a copy that has only what
// it publishes (the image's build context) resolves what it cannot see to the host, and the
// tests of a checkout keep the check.
//
// A page the navigation marks `split` is published as several (ADR-0188): each of its
// second-level sections is a page of its own under the page's path, and the page itself keeps
// what comes before them, their outline and the sections too short to stand alone. The file
// stays one file; a link written for it, with a fragment or without, is resolved to where its
// heading is now.

export const CATALOG_MODULE = "virtual:skillcdn-docs-catalog";
export const CONTENT_MODULE = "virtual:skillcdn-docs-content";
export const SOURCES_MODULE = "virtual:skillcdn-docs-sources";

/**
 * How long a second-level section of a split page has to be, in characters, to be a page of its
 * own. A shorter one, "Open questions: none" say, stays on the page it is a section of: a page
 * of two lines is nothing to find and nothing to read.
 */
export const MIN_PART_LENGTH = 1000;

/** The list of what is published, from the repository root. */
export const NAV_FILE = "docs/nav.json";

/** The root of this repository, which the pages document, where they are built in a checkout of it. */
export const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

/**
 * The copy of the published documentation the package carries (ADR-0101): docs/nav.json and the
 * files it names, at their paths from the repository root.
 */
export const PACKAGED_DOCUMENTATION = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../documentation",
);

/**
 * Where the pages read the documentation from: the checkout this workspace is part of, or, where
 * the published package builds them in an installation's own directory, the copy it carries.
 */
export function documentationRoot(): string {
  return existsSync(join(REPOSITORY_ROOT, "apps", "web", "dev", "docs.ts"))
    ? REPOSITORY_ROOT
    : PACKAGED_DOCUMENTATION;
}

/** The default branch of the repository, which the pages of a checkout lead to. */
const BRANCH = "main";

/**
 * The ref a file that is not a page is read at, at the git host: the default branch for the pages
 * of a checkout, and for the pages the published package builds from the copy it carries, the tag
 * of that package's release, so that an installation's pages lead to the files of the version
 * they were built from (ADR-0190). `scripts/pack-files.mjs` writes the links of the copy the
 * same way.
 */
export function documentationRef(root: string = documentationRoot()): string {
  if (root !== PACKAGED_DOCUMENTATION) return BRANCH;
  const manifest: unknown = JSON.parse(
    readFileSync(resolve(PACKAGED_DOCUMENTATION, "..", "package.json"), "utf8"),
  );
  if (
    !isRecord(manifest) ||
    typeof manifest.name !== "string" ||
    typeof manifest.version !== "string"
  ) {
    throw new Error("the package that carries the documentation has no name or no version");
  }
  return `${manifest.name}@${manifest.version}`;
}

/** Where a file that is not a page is read at a ref: the file, a directory, and its bytes. */
function hostAt(ref: string): {
  readonly file: string;
  readonly directory: string;
  readonly raw: string;
} {
  return {
    file: `${REPOSITORY_URL}/blob/${ref}/`,
    directory: `${REPOSITORY_URL}/tree/${ref}/`,
    raw: `${REPOSITORY_URL.replace("https://github.com/", "https://raw.githubusercontent.com/")}/${ref}/`,
  };
}

const SECTION_ID = /^[a-z][a-z0-9-]*$/;
const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

interface NavPage {
  readonly file: string;
  readonly slug?: string;
  readonly title?: string;
  readonly description?: string;
  /** Whether each second-level section of the file is published as a page of its own. */
  readonly split?: boolean;
}

interface NavSection {
  readonly id: string;
  readonly pages: readonly NavPage[];
}

export interface LoadedDocs {
  readonly catalog: DocsCatalog;
  readonly content: DocsContent;
  readonly sources: DocsSources;
  /** Every file the pages were made from, as absolute paths, for whoever watches them. */
  readonly files: readonly string[];
}

/** A node of the Markdown syntax tree, as far as this file reads it. */
interface Node {
  readonly type: string;
  readonly depth?: number;
  readonly url?: string;
  readonly children?: readonly Node[];
  readonly position?: {
    readonly start: { readonly offset?: number; readonly line: number };
    readonly end: { readonly offset?: number };
  };
}

/**
 * A span of the source text whose outputs differ from it: what the page renders, what is served
 * as its Markdown, and what the file whole says there, which is the Markdown's unless given.
 */
interface Replacement {
  readonly from: number;
  readonly to: number;
  readonly body: string;
  readonly source: string;
  readonly whole?: string;
}

type Form = "body" | "source" | "whole";

class DocsError extends Error {
  constructor(problems: readonly string[]) {
    super(`the documentation cannot be built:\n- ${problems.join("\n- ")}`);
    this.name = "DocsError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown, what: string, problems: string[]): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.trim() === "") {
    problems.push(`${what} must be a nonempty string`);
    return undefined;
  }
  return value;
}

/** The navigation, checked field by field: it is ours, and a mistake in it should say where. */
function readNav(root: string, problems: string[]): readonly NavSection[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(join(root, NAV_FILE), "utf8"));
  } catch (error) {
    problems.push(`${NAV_FILE} cannot be read: ${error instanceof Error ? error.message : error}`);
    return [];
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.sections)) {
    problems.push(`${NAV_FILE} must be an object with a "sections" array`);
    return [];
  }
  const sections: NavSection[] = [];
  const ids = new Set<string>();
  parsed.sections.forEach((section: unknown, index: number) => {
    const where = `${NAV_FILE}: section ${index + 1}`;
    if (!isRecord(section) || typeof section.id !== "string" || !SECTION_ID.test(section.id)) {
      problems.push(`${where} needs an "id" of lowercase letters, digits and hyphens`);
      return;
    }
    if (ids.has(section.id)) {
      problems.push(`${where}: the id "${section.id}" is used twice`);
      return;
    }
    ids.add(section.id);
    if (!Array.isArray(section.pages) || section.pages.length === 0) {
      problems.push(`${where} ("${section.id}") needs a "pages" array with at least one page`);
      return;
    }
    const pages: NavPage[] = [];
    section.pages.forEach((page: unknown, position: number) => {
      const at = `${where} ("${section.id}"), page ${position + 1}`;
      if (!isRecord(page) || typeof page.file !== "string") {
        problems.push(`${at} needs a "file"`);
        return;
      }
      const file = page.file;
      if (
        !file.endsWith(".md") ||
        file.startsWith("/") ||
        file.includes("\\") ||
        file.split("/").some((segment) => segment === "" || segment === "." || segment === "..")
      ) {
        problems.push(`${at}: "${file}" is not a Markdown file path from the repository root`);
        return;
      }
      const slug = optionalString(page.slug, `${at}: "slug"`, problems);
      if (slug !== undefined && !SLUG.test(slug)) {
        problems.push(`${at}: the slug "${slug}" must be lowercase letters, digits and hyphens`);
        return;
      }
      if (page.split !== undefined && typeof page.split !== "boolean") {
        problems.push(`${at}: "split" must be true or false`);
        return;
      }
      pages.push({
        file,
        ...(page.split === true ? { split: true } : {}),
        ...(slug === undefined ? {} : { slug }),
        ...(page.title === undefined
          ? {}
          : { title: optionalString(page.title, `${at}: "title"`, problems) }),
        ...(page.description === undefined
          ? {}
          : { description: optionalString(page.description, `${at}: "description"`, problems) }),
      });
    });
    sections.push({ id: section.id, pages });
  });
  return sections;
}

/** `docs/guide/use-skills.md` is `use-skills`; a README is named after its directory. */
function defaultSlug(file: string): string {
  const base = posix.basename(file, ".md");
  return base.toLowerCase() === "readme"
    ? posix.basename(posix.dirname(file)).toLowerCase()
    : base.toLowerCase();
}

function walk(node: Node, visit: (node: Node) => void): void {
  visit(node);
  for (const child of node.children ?? []) {
    walk(child, visit);
  }
}

const offsetsOf = (node: Node): readonly [number, number] | undefined =>
  node.position?.start.offset === undefined || node.position.end.offset === undefined
    ? undefined
    : [node.position.start.offset, node.position.end.offset];

/**
 * Where the destination of a link, an image or a definition sits in the source: after the last
 * `](` of a link or an image, after the `]:` of a definition, in angle brackets or up to the
 * first space, whatever title follows it.
 */
function destinationOf(
  text: string,
  node: Node,
): { readonly from: number; readonly to: number } | undefined {
  const span = offsetsOf(node);
  if (span === undefined) return undefined;
  const [start, end] = span;
  const slice = text.slice(start, end);
  const opener = node.type === "definition" ? slice.indexOf("]:") : slice.lastIndexOf("](");
  if (opener < 0) return undefined;
  let from = start + opener + 2;
  while (from < end && /\s/.test(text[from] ?? "")) from += 1;
  if (text[from] === "<") {
    const close = text.indexOf(">", from);
    return close < 0 || close >= end ? undefined : { from, to: close + 1 };
  }
  let to = from;
  while (to < end && !/[\s)]/.test(text[to] ?? "")) to += 1;
  return { from, to };
}

interface Target {
  readonly path: string;
  readonly fragment: string;
}

/**
 * The repository path a link's destination names, from the directory of the file it is written
 * in; a leading slash starts at the repository root. `undefined` when it leaves the repository.
 */
function targetOf(fromFile: string, destination: string): Target | undefined {
  const hash = destination.indexOf("#");
  const path = hash < 0 ? destination : destination.slice(0, hash);
  const fragment = hash < 0 ? "" : destination.slice(hash);
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return undefined;
  }
  const joined = decoded.startsWith("/")
    ? posix.normalize(decoded.slice(1))
    : posix.normalize(posix.join(posix.dirname(fromFile), decoded));
  const normalized = joined === "." ? "" : joined.replace(/\/+$/, "");
  if (normalized === ".." || normalized.startsWith("../")) {
    return undefined;
  }
  return { path: normalized, fragment };
}

/** A heading after the title: where it is written, and the id it has on the file whole. */
interface Heading {
  readonly depth: number;
  readonly text: string;
  readonly id: string;
  readonly from: number;
  readonly to: number;
}

interface Parsed {
  readonly title: string | undefined;
  readonly titleSpan: readonly [number, number] | undefined;
  /**
   * The HTML a file opens with: the header a README shows at the git host and the registry, a
   * mark, a title and badges, which is not text of the page.
   */
  readonly headerSpan: readonly [number, number] | undefined;
  /** Every heading after the title, in order. */
  readonly headings: readonly Heading[];
  /** Their ids: what a fragment of a link to the file names. */
  readonly ids: ReadonlySet<string>;
  readonly links: readonly { readonly node: Node; readonly url: string }[];
}

function parse(text: string): Parsed {
  const tree = unified().use(remarkParse).use(remarkGfm).parse(text) as unknown as Node;
  const slugger = createSlugger();
  let title: string | undefined;
  let titleSpan: readonly [number, number] | undefined;
  const headings: Heading[] = [];
  const links: { node: Node; url: string }[] = [];
  walk(tree, (node) => {
    if (node.type === "heading" && typeof node.depth === "number") {
      if (node.depth === 1 && title === undefined) {
        title = headingText(node);
        titleSpan = offsetsOf(node);
        return;
      }
      const words = headingText(node);
      const [from, to] = offsetsOf(node) ?? [0, 0];
      headings.push({ depth: node.depth, text: words, id: slugger(words), from, to });
    }
    if (
      (node.type === "link" || node.type === "image" || node.type === "definition") &&
      typeof node.url === "string"
    ) {
      links.push({ node, url: node.url });
    }
  });
  const opening = tree.children?.[0];
  return {
    title,
    titleSpan,
    headerSpan: opening?.type === "html" ? offsetsOf(opening) : undefined,
    headings,
    ids: new Set(headings.map((heading) => heading.id)),
    links,
  };
}

/** A part of a split page: one second-level section of its file. */
interface Part {
  /** Its own segment of the path, which is the id its heading has on the file whole. */
  readonly slug: string;
  readonly title: string;
  readonly heading: Heading;
  /** Where its text starts, after the heading and the empty lines under it. */
  readonly bodyFrom: number;
  readonly to: number;
}

/** Where a heading is now: on which page, and under which id there; none for a part's own title. */
interface Place {
  readonly slug: string;
  readonly id: string;
}

/** How a split page is laid out over its file. */
interface Layout {
  /** Where the text before the first second-level section ends. */
  readonly introEnd: number;
  /** Every second-level section in order: a part, or a section that stays on the page. */
  readonly sections: readonly (
    | { readonly part: Part }
    | { readonly kept: Heading; readonly to: number }
  )[];
  readonly parts: readonly Part[];
  /** The place of every heading, by the id it has on the file whole. */
  readonly places: ReadonlyMap<string, Place>;
  /** The headings that stay on the page, and those of each part by its slug, with their ids there. */
  readonly headingsOf: ReadonlyMap<
    string,
    readonly { readonly heading: Heading; readonly id: string }[]
  >;
}

/**
 * Lays a split page out: its second-level sections long enough to stand alone become parts, and
 * every heading gets the id it will have where it is rendered, since each page numbers the
 * headings of one name by itself.
 */
function layOut(slug: string, text: string, parsed: Parsed): Layout {
  const seconds = parsed.headings.filter((heading) => heading.depth === 2);
  const introEnd = seconds[0]?.from ?? text.length;
  const sections: ({ readonly part: Part } | { readonly kept: Heading; readonly to: number })[] =
    [];
  const parts: Part[] = [];
  seconds.forEach((heading, index) => {
    const to = seconds[index + 1]?.from ?? text.length;
    if (to - heading.from < MIN_PART_LENGTH) {
      sections.push({ kept: heading, to });
      return;
    }
    let bodyFrom = heading.to;
    while (bodyFrom < to && (text[bodyFrom] === "\n" || text[bodyFrom] === "\r")) bodyFrom += 1;
    const part = { slug: heading.id, title: heading.text, heading, bodyFrom, to };
    parts.push(part);
    sections.push({ part });
  });
  const places = new Map<string, Place>();
  const headingsOf = new Map<string, { heading: Heading; id: string }[]>();
  const partAt = (offset: number): Part | undefined =>
    parts.find((part) => offset >= part.heading.from && offset < part.to);
  const sluggers = new Map<string, (text: string) => string>();
  for (const heading of parsed.headings) {
    const part = partAt(heading.from);
    const page = part === undefined ? slug : `${slug}/${part.slug}`;
    if (part !== undefined && heading === part.heading) {
      places.set(heading.id, { slug: page, id: "" });
      continue;
    }
    let slugger = sluggers.get(page);
    if (slugger === undefined) {
      slugger = createSlugger();
      sluggers.set(page, slugger);
    }
    const id = slugger(heading.text);
    places.set(heading.id, { slug: page, id });
    headingsOf.set(page, [...(headingsOf.get(page) ?? []), { heading, id }]);
  }
  return { introEnd, sections, parts, places, headingsOf };
}

/** A description cut after a sentence keeps at least this many characters, else it ends on a word. */
const DESCRIPTION_MIN_SENTENCE = 100;

/**
 * A parenthesis that holds nothing but links: an aside that leads elsewhere, and says nothing
 * once its links are plain text.
 */
const LINK_ASIDE = /\s*\((?:\[[^\]\n]*\]\([^)\n]*\)(?:,\s*|\s+(?:and|or)\s+)?)+\)/g;

const LIST_ITEM = /^\s{0,3}(?:[-*+]|\d{1,9}[.)])\s+/;
/** A heading, a table, a code block or HTML: nothing a description is made from. */
const NO_LEAD = /^\s{0,3}(?:#{1,6}\s|\||```|~~~|<)/;
const TABLE_ROW = /^\s{0,3}\|/;
const FENCE = /^\s{0,3}(```|~~~)/;

/**
 * What a section opens with, as one paragraph of Markdown: its first paragraph; where that ends
 * with a colon, the items of the list it introduces as well; where the section opens with a
 * list, its items. A table or a code block it opens with is passed over: what follows one is
 * still the section's own. Nothing where a heading comes first, since a paragraph under a
 * heading describes that heading's part.
 */
export function leadOf(markdown: string): string | undefined {
  const lines = markdown.replaceAll("\r\n", "\n").split("\n");
  let at = 0;
  const skipBlank = (): void => {
    while (at < lines.length && (lines[at] ?? "").trim() === "") at += 1;
  };
  const paragraph = (): string => {
    const taken: string[] = [];
    for (; at < lines.length; at += 1) {
      const line = lines[at] ?? "";
      if (line.trim() === "" || LIST_ITEM.test(line) || NO_LEAD.test(line)) break;
      taken.push(line.trim());
    }
    return taken.join(" ");
  };
  const items = (): string[] => {
    const taken: string[] = [];
    for (; at < lines.length; at += 1) {
      const line = lines[at] ?? "";
      if (LIST_ITEM.test(line)) {
        taken.push(line.replace(LIST_ITEM, "").trim());
      } else if (line.trim() === "" && LIST_ITEM.test(lines[at + 1] ?? "")) {
        // A list with a blank line between its items.
      } else if (line.trim() !== "" && /^\s/.test(line) && taken.length > 0) {
        taken[taken.length - 1] = `${taken.at(-1)} ${line.trim()}`;
      } else {
        break;
      }
    }
    return taken.map((item) => (/[.!?:;]$/.test(item) ? item : `${item}.`));
  };
  /** Passes over the tables and code blocks at the start; false where a code block never closes. */
  const skipOpening = (): boolean => {
    for (;;) {
      skipBlank();
      const line = lines[at] ?? "";
      const fence = FENCE.exec(line)?.[1];
      if (fence !== undefined) {
        at += 1;
        while (at < lines.length && !(lines[at] ?? "").trimStart().startsWith(fence)) at += 1;
        if (at >= lines.length) return false;
        at += 1;
      } else if (TABLE_ROW.test(line)) {
        while (at < lines.length && (lines[at] ?? "").trim() !== "") at += 1;
      } else {
        return true;
      }
    }
  };
  if (!skipOpening()) return undefined;
  const first = lines[at] ?? "";
  if (at >= lines.length || NO_LEAD.test(first)) return undefined;
  if (LIST_ITEM.test(first)) return items().join(" ");
  const opening = paragraph();
  if (!opening.endsWith(":")) return opening;
  skipBlank();
  return LIST_ITEM.test(lines[at] ?? "") ? [opening, ...items()].join(" ") : opening;
}

/**
 * What describes a page, from the Markdown it opens with: in plain text, without the asides
 * that only link elsewhere, and where it was cut, ended after its last whole sentence, or after
 * its last whole word with an ellipsis. A search result, a card and `llms.txt` all show it.
 */
export function descriptionOf(markdown: string): string | undefined {
  const cut = summarizeMarkdown(markdown.replace(LINK_ASIDE, "")).description;
  if (cut === undefined || !cut.endsWith("…")) return cut;
  const text = cut.slice(0, -1);
  const sentence = [...text.matchAll(/[.!?](?=\s|$)/g)].at(-1)?.index;
  if (sentence !== undefined && sentence + 1 >= DESCRIPTION_MIN_SENTENCE) {
    return text.slice(0, sentence + 1);
  }
  const space = text.lastIndexOf(" ");
  return `${(space > 0 ? text.slice(0, space) : text).replace(/[\s,;:([{-]+$/, "")}…`;
}

/** A part that opens with no text is described by what it is a part of and what it holds. */
function describeByHeadings(title: string, part: string, headings: readonly string[]): string {
  const said = `${title}: ${part}.`;
  const names: string[] = [];
  let length = said.length;
  for (const heading of headings) {
    // Room for the comma and space before a name, and for the ellipsis that ends a cut list.
    if (length + heading.length + 4 > 200) break;
    names.push(heading);
    length += heading.length + 2;
  }
  if (names.length === 0) return said;
  return `${said} ${names.join(", ")}${names.length < headings.length ? ", …" : "."}`;
}

/** Text as Markdown shows it literally: every character Markdown would read as markup, escaped. */
function literal(text: string): string {
  return text.replace(/[\\`*_[\]<>&|~#]/g, (character) => `\\${character}`);
}

/**
 * The output of a span of a source text with what lies in it replaced, each replacement by one
 * of its forms.
 */
function apply(
  text: string,
  replacements: readonly Replacement[],
  form: Form,
  from = 0,
  to = text.length,
): string {
  let out = text.slice(from, to);
  for (const replacement of [...replacements].sort((a, b) => b.from - a.from)) {
    if (replacement.from < from || replacement.to > to) continue;
    const put = form === "whole" ? (replacement.whole ?? replacement.source) : replacement[form];
    out = `${out.slice(0, replacement.from - from)}${put}${out.slice(replacement.to - from)}`;
  }
  return out;
}

export interface LoadDocsOptions {
  /**
   * Whether `root` holds the whole repository. Then a link to a file that is not there is a dead
   * link, and the build fails on it. A copy that carries only what is published, such as the
   * image's build context, resolves such a link to the git host without looking: the check is
   * made where the repository is whole, in the tests of a checkout. Default: whether `root` is
   * a checkout, which has `.git`.
   */
  readonly complete?: boolean;
  /**
   * The ref of the git host a link to a file that is not a page leads to. Default: what
   * `documentationRef` says of `root`.
   */
  readonly ref?: string;
}

/**
 * Reads the published documentation from a copy of the repository. Throws with every problem it
 * found when the navigation, a file or a link is wrong.
 */
export function loadDocs(
  root: string = documentationRoot(),
  options: LoadDocsOptions = {},
): LoadedDocs {
  const complete = options.complete ?? existsSync(join(root, ".git"));
  const host = hostAt(options.ref ?? documentationRef(root));
  const problems: string[] = [];
  const nav = readNav(root, problems);

  // Every page first, so that a link to another page knows its slug, its headings, and where
  // each of them is once the page is split.
  interface Draft {
    readonly nav: NavPage;
    readonly section: string;
    readonly slug: string;
    readonly text: string;
    readonly parsed: Parsed;
    readonly layout: Layout | undefined;
  }
  const drafts: Draft[] = [];
  const slugs = new Map<string, string>();
  const byFile = new Map<string, Draft>();
  for (const section of nav) {
    for (const page of section.pages) {
      const slug = page.slug ?? defaultSlug(page.file);
      const taken = slugs.get(slug);
      if (taken !== undefined) {
        problems.push(`${page.file}: the slug "${slug}" is also the slug of ${taken}`);
        continue;
      }
      if (byFile.has(page.file)) {
        problems.push(`${page.file} is listed twice`);
        continue;
      }
      let text: string;
      try {
        text = readFileSync(join(root, ...page.file.split("/")), "utf8");
      } catch {
        problems.push(`${page.file} is listed in ${NAV_FILE} and is not a file of the repository`);
        continue;
      }
      if (text.startsWith("---\n") || text.startsWith("---\r\n")) {
        problems.push(`${page.file} starts with front matter, which a page cannot carry`);
        continue;
      }
      const parsed = parse(text);
      if (page.title === undefined && parsed.title === undefined) {
        problems.push(`${page.file} has no level-one heading and ${NAV_FILE} gives it no title`);
        continue;
      }
      let layout: Layout | undefined;
      if (page.split === true) {
        layout = layOut(slug, text, parsed);
        if (layout.parts.length === 0) {
          problems.push(
            `${page.file} is marked "split" and has no second-level section of ${MIN_PART_LENGTH} characters or more`,
          );
          continue;
        }
        const unfit = layout.parts.find((part) => !SLUG.test(part.slug));
        if (unfit !== undefined) {
          // A part is found at its heading's id, which a path must be able to carry.
          problems.push(
            `${page.file}: the heading "${unfit.title}" of a split page makes the path "${unfit.slug}", which must be lowercase letters, digits and hyphens`,
          );
          continue;
        }
      }
      const draft = { nav: page, section: section.id, slug, text, parsed, layout };
      drafts.push(draft);
      slugs.set(slug, page.file);
      byFile.set(page.file, draft);
    }
  }

  /** Where a heading of a page is: on the page under its id, or on the part it went to. */
  const placeOf = (draft: Draft, id: string): Place =>
    draft.layout?.places.get(id) ?? { slug: draft.slug, id };
  const fragmentOf = (place: Place): string => (place.id === "" ? "" : `#${place.id}`);
  /** The page a place of the text is rendered on: the part it lies in, else the page. */
  const pageAt = (draft: Draft, offset: number): string => {
    const part = draft.layout?.parts.find(
      (candidate) => offset >= candidate.heading.from && offset < candidate.to,
    );
    return part === undefined ? draft.slug : `${draft.slug}/${part.slug}`;
  };

  const content: Record<string, DocsText> = {};
  const sourcePages: Record<string, string> = {};
  const whole: Record<string, string> = {};
  const pages = new Map<string, DocsPage>();
  for (const draft of drafts) {
    const { nav: page, text, parsed, layout } = draft;
    const replacements: Replacement[] = [];
    for (const { node, url } of parsed.links) {
      const line = node.position?.start.line ?? 0;
      const at = `${page.file}:${line}`;
      if (url === "") {
        problems.push(`${at}: a link with no destination`);
        continue;
      }
      if (url.startsWith("#")) {
        if (!parsed.ids.has(url.slice(1))) {
          problems.push(`${at}: "${url}" names no heading of the page`);
          continue;
        }
        if (layout === undefined) {
          continue;
        }
        // On a split page the heading may be on another page now, or under another id.
        const where = destinationOf(text, node);
        if (where === undefined) {
          problems.push(`${at}: "${url}" cannot be read as a destination`);
          continue;
        }
        const place = placeOf(draft, url.slice(1));
        const here = place.slug === pageAt(draft, where.from) && place.id !== "";
        replacements.push({
          ...where,
          body: here ? `#${place.id}` : `${DOCS_PAGE_PATH}/${place.slug}${fragmentOf(place)}`,
          source: here
            ? `#${place.id}`
            : `${ORIGIN_PLACEHOLDER}${DOCS_PAGE_PATH}/${place.slug}.md${fragmentOf(place)}`,
          whole: url,
        });
        continue;
      }
      if (HAS_SCHEME.test(url) || url.startsWith("//")) {
        continue;
      }
      const target = targetOf(page.file, url);
      const where = destinationOf(text, node);
      if (target === undefined || where === undefined) {
        problems.push(`${at}: "${url}" leaves the repository or cannot be read as a destination`);
        continue;
      }
      const published = byFile.get(target.path);
      if (node.type !== "image" && published !== undefined) {
        const fragment = target.fragment.slice(1);
        if (fragment !== "" && !published.parsed.ids.has(fragment)) {
          problems.push(`${at}: "${url}" names no heading of ${published.nav.file}`);
          continue;
        }
        const place =
          fragment === "" ? { slug: published.slug, id: "" } : placeOf(published, fragment);
        replacements.push({
          ...where,
          body: `${DOCS_PAGE_PATH}/${place.slug}${fragmentOf(place)}`,
          source: `${ORIGIN_PLACEHOLDER}${DOCS_PAGE_PATH}/${place.slug}.md${fragmentOf(place)}`,
        });
        continue;
      }
      const onDisk = join(root, ...target.path.split("/"));
      const present = target.path === "" || existsSync(onDisk);
      if (!present && complete) {
        problems.push(`${at}: "${url}" leads to nothing (${target.path})`);
        continue;
      }
      // What a copy does not have is read as written: a trailing slash names a directory. The
      // host redirects a file named as a directory, and the reverse, so a wrong guess still lands.
      const directory =
        target.path === "" || (present ? statSync(onDisk).isDirectory() : /\/(?:#.*)?$/.test(url));
      const resolved =
        node.type === "image"
          ? `${host.raw}${target.path}`
          : `${directory ? host.directory : host.file}${target.path}${target.fragment}`;
      replacements.push({ ...where, body: resolved, source: resolved });
    }
    if (parsed.titleSpan !== undefined) {
      // The page sets the title itself; the Markdown served for agents keeps it.
      const [from, end] = parsed.titleSpan;
      let to = end;
      while (to < text.length && (text[to] === "\n" || text[to] === "\r")) to += 1;
      replacements.push({ from, to, body: "", source: text.slice(from, to) });
    }
    const title = page.title ?? parsed.title ?? "";
    if (parsed.headerSpan !== undefined) {
      // Markdown's HTML is shown as text here, never rendered: the page has its own title, and
      // the Markdown served for agents gets one in the header's place.
      const [from, end] = parsed.headerSpan;
      let to = end;
      while (to < text.length && (text[to] === "\n" || text[to] === "\r")) to += 1;
      const heading = parsed.titleSpan === undefined ? `# ${literal(title)}\n\n` : "";
      replacements.push({ from, to, body: "", source: heading });
    }
    const description = page.description ?? descriptionOf(text) ?? "";
    if (description === "") {
      problems.push(`${page.file} has no paragraph to describe it by; give it a description`);
    }
    if (layout === undefined) {
      pages.set(draft.slug, {
        slug: draft.slug,
        file: page.file,
        title,
        description,
        section: draft.section,
        headings: parsed.headings.flatMap((heading) =>
          heading.depth === 2 || heading.depth === 3
            ? [{ level: heading.depth, text: heading.text, id: heading.id }]
            : [],
        ),
      });
      content[draft.slug] = { body: apply(text, replacements, "body") };
      sourcePages[draft.slug] = apply(text, replacements, "source");
      continue;
    }

    // A split page: its parts first, then the page that keeps what is left and their outline.
    const tocOf = (slug: string): DocsHeading[] => {
      const own = layout.headingsOf.get(slug) ?? [];
      // A part's headings start a level down; the outline shows the two levels under its title.
      const top = slug === draft.slug ? 2 : Math.min(6, ...own.map((item) => item.heading.depth));
      return own.flatMap(({ heading, id }) => {
        const level = heading.depth - top + 2;
        return level === 2 || level === 3 ? [{ level, text: heading.text, id }] : [];
      });
    };
    const parts: DocsPage[] = [];
    const outline: Record<"body" | "source", string[]> = { body: [], source: [] };
    for (const section of layout.sections) {
      if ("kept" in section) {
        const id = placeOf(draft, section.kept.id).id;
        for (const form of ["body", "source"] as const) {
          outline[form].push(`- [${literal(section.kept.text)}](#${id})`);
        }
        continue;
      }
      const { part } = section;
      const slug = `${draft.slug}/${part.slug}`;
      const headings = tocOf(slug);
      const lead = leadOf(text.slice(part.bodyFrom, part.to));
      const said =
        (lead === undefined ? undefined : descriptionOf(lead)) ??
        describeByHeadings(
          title,
          part.title,
          headings.filter((heading) => heading.level === 2).map((heading) => heading.text),
        );
      parts.push({
        slug,
        file: page.file,
        title: part.title,
        description: said,
        section: draft.section,
        headings,
        parent: draft.slug,
      });
      content[slug] = {
        body: `${apply(text, replacements, "body", part.bodyFrom, part.to).trimEnd()}\n`,
      };
      sourcePages[slug] = [
        `# ${literal(title)}: ${literal(part.title)}`,
        "",
        `Part of [${literal(title)}](${ORIGIN_PLACEHOLDER}${DOCS_PAGE_PATH}/${draft.slug}.md).`,
        "",
        `${apply(text, replacements, "source", part.bodyFrom, part.to).trimEnd()}\n`,
      ].join("\n");
      const hrefs = {
        body: `${DOCS_PAGE_PATH}/${slug}`,
        source: `${ORIGIN_PLACEHOLDER}${DOCS_PAGE_PATH}/${slug}.md`,
      };
      for (const form of ["body", "source"] as const) {
        outline[form].push(
          `- [${literal(part.title)}](${hrefs[form]}): ${literal(said)}`,
          ...headings
            .filter((heading) => heading.level === 2)
            .map((heading) => `  - [${literal(heading.text)}](${hrefs[form]}#${heading.id})`),
        );
      }
    }
    const kept = layout.sections.flatMap((section) =>
      "kept" in section ? [[section.kept.from, section.to] as const] : [],
    );
    const left = (form: "body" | "source"): string =>
      [
        apply(text, replacements, form, 0, layout.introEnd).trim(),
        outline[form].join("\n"),
        ...kept.map(([from, to]) => apply(text, replacements, form, from, to).trim()),
      ]
        .filter((piece) => piece !== "")
        .join("\n\n")
        .concat("\n");
    const anchors: Record<string, string> = {};
    for (const heading of parsed.headings) {
      const place = placeOf(draft, heading.id);
      if (place.slug !== draft.slug) {
        anchors[heading.id] = `${place.slug.slice(draft.slug.length + 1)}${fragmentOf(place)}`;
      } else if (place.id !== heading.id) {
        anchors[heading.id] = `#${place.id}`;
      }
    }
    pages.set(draft.slug, {
      slug: draft.slug,
      file: page.file,
      title,
      description,
      section: draft.section,
      headings: tocOf(draft.slug),
      parts,
    });
    content[draft.slug] = { body: left("body"), anchors };
    sourcePages[draft.slug] = left("source");
    whole[draft.slug] = apply(text, replacements, "whole");
  }

  if (problems.length > 0) {
    throw new DocsError(problems);
  }
  const sections: DocsSection[] = nav.map((section) => ({
    id: section.id,
    pages: section.pages.flatMap((page) => {
      const found = pages.get(page.slug ?? defaultSlug(page.file));
      return found === undefined ? [] : [found];
    }),
  }));
  return {
    catalog: { sections },
    content,
    sources: { pages: sourcePages, whole },
    files: [
      join(root, NAV_FILE),
      ...drafts.map((draft) => join(root, ...draft.nav.file.split("/"))),
    ],
  };
}

/** Serves the documentation to the pages as virtual modules, and rebuilds them when a file changes. */
export function docsPages(): Plugin {
  let loaded: LoadedDocs | undefined;
  const docs = (): LoadedDocs => {
    loaded ??= loadDocs();
    return loaded;
  };
  const ids = new Map([
    [CATALOG_MODULE, `\0${CATALOG_MODULE}`],
    [CONTENT_MODULE, `\0${CONTENT_MODULE}`],
    [SOURCES_MODULE, `\0${SOURCES_MODULE}`],
  ]);
  return {
    name: "skillcdn-docs-pages",
    resolveId(id) {
      return ids.get(id);
    },
    load(id) {
      if (id === ids.get(CATALOG_MODULE)) {
        for (const file of docs().files) this.addWatchFile(file);
        return `export const DOCS_CATALOG = ${JSON.stringify(docs().catalog)};\n`;
      }
      if (id === ids.get(CONTENT_MODULE)) {
        for (const file of docs().files) this.addWatchFile(file);
        return `export const DOCS_CONTENT = ${JSON.stringify(docs().content)};\n`;
      }
      if (id === ids.get(SOURCES_MODULE)) {
        for (const file of docs().files) this.addWatchFile(file);
        return `export const DOCS_MARKDOWN = ${JSON.stringify(docs().sources)};\n`;
      }
      return undefined;
    },
    configureServer(server) {
      // The files are outside the app, where the development server does not look by itself.
      server.watcher.add([...docs().files]);
    },
    handleHotUpdate({ file, server }) {
      if (loaded === undefined || !loaded.files.includes(resolve(file))) {
        return undefined;
      }
      loaded = undefined;
      for (const id of ids.values()) {
        const module = server.moduleGraph.getModuleById(id);
        if (module !== undefined) server.moduleGraph.invalidateModule(module);
      }
      server.ws.send({ type: "full-reload" });
      return [];
    },
  };
}
