// The documentation of the repository as the pages receive it (ADR-0049): what the build read
// from docs/nav.json and the Markdown files it names. The build tooling (dev/docs.ts) writes
// these; the pages read them from the virtual modules declared in virtual.d.ts.

/** A heading of a page, for the table of contents; its id is what a fragment of a link names. */
export interface DocsHeading {
  readonly level: 2 | 3;
  readonly text: string;
  readonly id: string;
}

export interface DocsPage {
  /**
   * What follows `/docs/` in the page's URL: one segment for a page, and for a part of a
   * page that is split the page's slug, a slash and the part's own (`rest-api/endpoints`).
   */
  readonly slug: string;
  /** The Markdown file the page is rendered from, as a path from the repository root. */
  readonly file: string;
  readonly title: string;
  /** What the page is about, in a sentence or two: the description search engines show. */
  readonly description: string;
  /** The id of the section of docs/nav.json the page is listed under. */
  readonly section: string;
  readonly headings: readonly DocsHeading[];
  /** The slug of the page a part is a part of. Only a part has one. */
  readonly parent?: string;
  /**
   * The parts of a page that is split (ADR-0188), in the order of the file: each second-level
   * section long enough to stand alone, as a page of its own. Only a split page has them, and
   * its own text is then what comes before them, their outline, and its short sections.
   */
  readonly parts?: readonly DocsPage[];
}

export interface DocsSection {
  readonly id: string;
  /** The pages listed under the section; the parts of a split page hang under it. */
  readonly pages: readonly DocsPage[];
}

/** Every published page, in the order the navigation lists them. */
export interface DocsCatalog {
  readonly sections: readonly DocsSection[];
}

/** The text of one page or part, as the page renders it. */
export interface DocsText {
  /**
   * The Markdown the page renders: without the title heading, which the page sets itself, and
   * with every link resolved, to a path of the site for a published page and to the source at
   * the git host for anything else.
   */
  readonly body: string;
  /**
   * On a split page, where each heading that left it went: the id the heading had on the whole
   * page, and the part it is on now, as what follows the page's path (`endpoints`,
   * `endpoints#paging`), or `#<id>` for a heading that stayed under another id. A link
   * written for the whole page is led on by it.
   */
  readonly anchors?: Readonly<Record<string, string>>;
}

export type DocsContent = Readonly<Record<string, DocsText>>;

/**
 * The Markdown served beside the pages for agents, with every link resolved to an absolute URL:
 * the Markdown of a published page, or the source at the git host. Read by the server's side
 * alone, so that a browser does not download every page twice.
 */
export interface DocsSources {
  /** What `/docs/<slug>.md` answers, for every page and part. */
  readonly pages: Readonly<Record<string, string>>;
  /** A split page whole, as its file has it; any other page's is its own Markdown. */
  readonly whole: Readonly<Record<string, string>>;
}
