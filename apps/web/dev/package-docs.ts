import { posix } from "node:path";
import { DOCS_PAGE_PATH } from "@skillcdn/core";
import type { DocsPage } from "../src/docs/types.js";
import { ORIGIN_PLACEHOLDER } from "../src/site-constants.js";
import type { LoadedDocs } from "./docs.js";

// The pages of the documentation a published package carries (ADR-0192): the Markdown the site
// serves beside each page, written into the package's docs/ while it is packed, so that an agent
// working in a project that installed the package reads the contract of the version it has from
// node_modules, where it reads everything else of the package. A page that is split (ADR-0188)
// is carried as it is published: the page, which is the map of its sections, and a file for each
// section under a directory of the page's name. A link between two carried pages leads to the
// file; any other link of the documentation leads to the site.

/** A page a README names as carried: `docs/<slug>.md`, in a code span. */
const NAMED = /`docs\/([a-z0-9][a-z0-9-]*)\.md`/g;

/** A link of the served Markdown to the Markdown of a page or of a part, with its fragment. */
const PAGE_LINK = new RegExp(
  `${ORIGIN_PLACEHOLDER.replace(/[.\\/]/g, "\\$&")}${DOCS_PAGE_PATH}/([a-z0-9][a-z0-9-]*(?:/[a-z0-9][a-z0-9-]*)?)\\.md`,
  "g",
);

/** The slugs of the pages a README says its package carries, in the order it names them. */
export function pagesNamedIn(readme: string): string[] {
  return [...new Set([...readme.matchAll(NAMED)].map((match) => match[1] ?? ""))];
}

export interface PackageDocsOptions {
  /** The package, as its manifest names it. */
  readonly name: string;
  /** The version the package is packed as. */
  readonly version: string;
  /** The pages it carries, by slug: whole pages of the navigation, never a part alone. */
  readonly pages: readonly string[];
  /** The origin of the site, where a link to a page the package does not carry leads. */
  readonly origin: string;
  /** The address of the documentation pack, pinned to the release of this package. */
  readonly pack: string;
}

/**
 * The files of a package's docs/, by their path under it. Throws where a page that is named is
 * no page of the documentation, since the README that named it would point at nothing.
 */
export function packageDocs(loaded: LoadedDocs, options: PackageDocsOptions): Map<string, string> {
  const published = new Map<string, DocsPage>(
    loaded.catalog.sections.flatMap((section) => section.pages.map((page) => [page.slug, page])),
  );
  const carried: DocsPage[] = [];
  const unknown: string[] = [];
  for (const slug of options.pages) {
    const page = published.get(slug);
    if (page === undefined) unknown.push(slug);
    else carried.push(page);
  }
  if (unknown.length > 0) {
    throw new Error(
      `${options.name} names ${unknown.map((slug) => `docs/${slug}.md`).join(", ")}, and the documentation has no such page: a page is a slug of docs/nav.json`,
    );
  }

  const sources = new Map<string, string>();
  for (const page of carried) {
    for (const each of [page, ...(page.parts ?? [])]) {
      const text = loaded.sources.pages[each.slug];
      if (text === undefined) {
        throw new Error(`${each.slug} is a page of the documentation with no Markdown of its own`);
      }
      sources.set(`${each.slug}.md`, text);
    }
  }

  const files = new Map<string, string>();
  for (const [file, text] of sources) {
    const from = posix.dirname(file);
    files.set(
      file,
      text
        .replace(PAGE_LINK, (_link, path: string) =>
          sources.has(`${path}.md`)
            ? posix.relative(from, `${path}.md`)
            : `${options.origin}${DOCS_PAGE_PATH}/${path}.md`,
        )
        .replaceAll(ORIGIN_PLACEHOLDER, options.origin),
    );
  }
  files.set("README.md", index(carried, files, options));
  return files;
}

const kilobytes = (text: string): number =>
  Math.max(1, Math.round(new TextEncoder().encode(text).length / 1024));

/** The page an agent opens first: what is here, how long each file is, and where the rest is. */
function index(
  carried: readonly DocsPage[],
  files: ReadonlyMap<string, string>,
  options: PackageDocsOptions,
): string {
  const lines = [
    `# The documentation of ${options.name} ${options.version}`,
    "",
    "The pages of the SkillCDN documentation that this package implements, as they were when this version was made. A link between them leads to a file of this directory; any other link leads to the site or to the repository, which describe the newest version.",
    "",
  ];
  for (const page of carried) {
    const own = files.get(`${page.slug}.md`) ?? "";
    const parts = page.parts ?? [];
    lines.push(`- [${page.title}](${page.slug}.md): ${page.description}`);
    if (parts.length === 0) {
      lines.push(`  One file, ${kilobytes(own)} KB.`);
      continue;
    }
    const all = parts.reduce(
      (sum, part) => sum + kilobytes(files.get(`${part.slug}.md`) ?? ""),
      kilobytes(own),
    );
    lines.push(
      `  A map of ${kilobytes(own)} KB: read it first, then the one section the work needs. Its ${parts.length} sections are files under \`${page.slug}/\`, ${all} KB in all:`,
      ...parts.map(
        (part) =>
          `  - [${part.title}](${part.slug}.md), ${kilobytes(files.get(`${part.slug}.md`) ?? "")} KB`,
      ),
    );
  }
  lines.push(
    "",
    `What changed in each version is in \`CHANGELOG.md\`, beside the package's README. The rest of the documentation of this version (the guides, the other specifications, every decision) is a pack at \`${options.pack}\`: connect it as an MCP server, or search it from a shell with \`npx @skillcdn/cli@latest find ${options.pack.replace(/^https?:\/\/[^/]+\//, "")} <words>\`.`,
    "",
  );
  return lines.join("\n");
}
