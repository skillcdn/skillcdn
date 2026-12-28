import { DOCS_MARKDOWN } from "virtual:skillcdn-docs-sources";
import type {
  RestLegalDocument,
  RestMount,
  RestOwner,
  RestPacks,
  RestSearch,
  RestShowcase,
  RestSkill,
  SocialCard,
} from "@skillcdn/core";
import { showcaseCut } from "@skillcdn/core";
import { StrictMode } from "react";
import { renderToString } from "react-dom/server";
import { type InitialData, type InitialResource, renderInitialData } from "./api/initial-data.js";
import { resourceKeys } from "./api/keys.js";
import { App } from "./app.js";
import {
  DOCS_PAGES,
  DOCS_SECTIONS,
  docsPage,
  docsParent,
  docsSectionLabel,
} from "./docs/catalog.js";
import type { DocsPage as DocsEntry } from "./docs/types.js";
import { type FeaturesInput, featuresOf, hasLanding } from "./features.js";
import { messagesFor } from "./i18n/index.js";
import {
  DEFAULT_LANGUAGE,
  isLanguage,
  LANGUAGE_INFO,
  LANGUAGE_PARAM,
  LANGUAGES,
  type Language,
  withLanguage,
} from "./i18n/languages.js";
import type { Messages } from "./i18n/messages/en.js";
import { AccountPage } from "./pages/account.js";
import { ConnectPage } from "./pages/connect.js";
import { ConsentPage } from "./pages/consent.js";
import { DocsPage } from "./pages/docs.js";
import { LegalPage } from "./pages/legal.js";
import { MountPage } from "./pages/mount.js";
import { OwnerPage } from "./pages/owner.js";
import { SearchPage } from "./pages/search.js";
import { docsHref, docsMarkdownHref, matchRoute, PATHS, searchHref, startHref } from "./router.js";
import { buildHead, type PageData, renderHead } from "./seo/head.js";
import { showcaseEntries, showcaseTexts } from "./showcase.js";
import { CONSOLE_PACK_ADDRESS, DOCS_PACK_ADDRESS, LINKS, ORIGIN_PLACEHOLDER } from "./site.js";
import { SITE_PAGES } from "./site-config.js";
import { sitePageHref } from "./site-pages.js";
import { socialCard } from "./social.js";

// Rendering to HTML, without a browser. scripts/prerender.mjs imports the bundle made from this
// file at build time and writes one file per static page and language; the server imports the
// same bundle from the build and calls renderAddressPage for the view of an address, with the
// answers the page needs (ADR-0009, ADR-0011), and renderLandingPage for the front page with the
// operator's showcase (ADR-0028).

/** The words of the social preview of an address, for the server to draw (ADR-0032). */
export { DEFAULT_LANGUAGE, LANGUAGE_PARAM, LANGUAGES, ORIGIN_PLACEHOLDER, socialCard };

/** Pages that do not depend on data and are therefore prerendered completely. */
export const STATIC_PAGES = [
  { name: "landing", path: PATHS.landing, file: "index", indexable: true },
  // Where a newcomer starts (ADR-0129).
  { name: "start", path: PATHS.start, file: "start/index", indexable: true },
  { name: "explore", path: PATHS.explore, file: "explore/index", indexable: true },
  // The page of the search box alone (ADR-0075); the page of a term is rendered per request.
  { name: "search", path: PATHS.search, file: "search/index", indexable: true },
] as const;

/**
 * The pages of the documentation (ADR-0049), prerendered like the static pages, with the frame
 * in every language around a text that is written in one: the index, then every page in the
 * order the navigation lists them, each with its parts where it is split (ADR-0188).
 * `alternates` names the languages the sitemap lists a page in, and `markdown` the path its
 * text is served at as Markdown, which a request that prefers Markdown is answered with at the
 * page's own address (ADR-0189).
 */
export const DOCS_ROUTES: readonly {
  readonly path: string;
  readonly file: string;
  readonly indexable: boolean;
  readonly alternates: readonly Language[];
  readonly markdown?: string;
}[] = [
  { path: PATHS.docs, file: "docs/index", indexable: true, alternates: [DEFAULT_LANGUAGE] },
  ...DOCS_PAGES.map((page) => ({
    path: docsHref(page.slug),
    file: `docs/${page.slug}/index`,
    indexable: true,
    alternates: [DEFAULT_LANGUAGE],
    markdown: docsMarkdownHref(page.slug),
  })),
];

/**
 * The pages of the installation's own (ADR-0099), by their addresses: each is answered with the
 * frame, in every language, and draws itself in the browser. None is one for a search engine.
 */
export const SITE_ROUTES: readonly { readonly path: string }[] = SITE_PAGES.map((page) => ({
  path: sitePageHref(page.key),
}));

/**
 * The Markdown of each page of the documentation, served beside the page for agents. `canonical`
 * is the page it is the text of: the one a search engine lists (ADR-0189).
 */
export const DOCS_SOURCES: readonly {
  readonly path: string;
  readonly file: string;
  readonly text: string;
  readonly canonical: string;
}[] = DOCS_PAGES.map((page) => ({
  path: docsMarkdownHref(page.slug),
  file: `docs/${page.slug}.md`,
  text: DOCS_MARKDOWN.pages[page.slug] ?? "",
  canonical: docsHref(page.slug),
}));

/** The pages of the navigation's `guides` section: what llms-guides.txt holds. */
const GUIDES_SECTION = "guides";

/** A page whole as Markdown: its file where it is split, else what its own address serves. */
const wholeOf = (page: DocsEntry): string =>
  (DOCS_MARKDOWN.whole[page.slug] ?? DOCS_MARKDOWN.pages[page.slug] ?? "").trimEnd();

export interface RenderedPage {
  readonly htmlLang: string;
  readonly head: string;
  readonly body: string;
  /** What the page was rendered as. The client hydrates only when it agrees. */
  readonly routeName: string;
  /** Answers the page was rendered with, for the browser to continue from. */
  readonly initialData?: InitialData;
}

/**
 * The pages the browser loads only when someone opens them, here at once: what the server
 * renders has to be there when it renders.
 */
const SERVER_PAGES = {
  mount: MountPage,
  search: SearchPage,
  legal: LegalPage,
  docs: DocsPage,
  owner: OwnerPage,
  account: AccountPage,
  consent: ConsentPage,
  connect: ConnectPage,
};

/** The markers in index.html that a rendered page fills. */
export const TEMPLATE_MARKERS = {
  htmlLang: '<html lang="en">',
  head: "<!--app-head-->",
  root: '<div id="root"><!--app-html--></div>',
} as const;

function render(path: string, language: Language, shell: boolean): RenderedPage {
  const search = withLanguage(path, language).slice(path.length);
  const route = matchRoute(path, search);
  const head = buildHead(shell ? { name: "not-found" } : route, language, ORIGIN_PLACEHOLDER);
  return {
    htmlLang: LANGUAGE_INFO[language].htmlLang,
    // The shell stands in for pages it knows nothing about yet; the browser fills in the rest.
    head: renderHead(shell ? { ...head, title: messagesFor(language).meta.siteName } : head),
    body: renderToString(
      <StrictMode>
        <App
          initialLocation={{ pathname: path, search }}
          origin={ORIGIN_PLACEHOLDER}
          shell={shell}
          pages={SERVER_PAGES}
        />
      </StrictMode>,
    ),
    routeName: shell ? "shell" : route.name,
  };
}

export function renderPage(path: string, language: Language): RenderedPage {
  return render(path, language, false);
}

/**
 * The frame without a page: served for routes that are rendered in the browser. It is rendered
 * at the front page's location so that the links in the frame are real ones.
 */
export function renderShell(language: Language): RenderedPage {
  return render(PATHS.landing, language, true);
}

export function renderNotFound(language: Language): RenderedPage {
  return render("/this-page-does-not-exist", language, false);
}

/**
 * A rendered page in the document template (index.html as the client build wrote it). The root
 * says which page and which language it holds, where no script before the app touches it: the
 * browser hydrates only what matches (entry-client.tsx), whichever URL the server served it at.
 */
export function renderDocument(template: string, page: RenderedPage): string {
  const data = page.initialData === undefined ? "" : renderInitialData(page.initialData);
  // The page holds repository text, and a replacement string would read `$&` and its kin in it
  // as instructions; a replacement function inserts the text as it is.
  return template
    .replace(TEMPLATE_MARKERS.htmlLang, () => `<html lang="${page.htmlLang}">`)
    .replace(TEMPLATE_MARKERS.head, () => page.head)
    .replace(
      TEMPLATE_MARKERS.root,
      () =>
        `<div id="root" data-prerendered="${page.routeName}" data-lang="${page.htmlLang}">${page.body}</div>${data}`,
    );
}

/** The route of a path on a deployment with these features: with a landing, or without one. */
function routeFor(pathname: string, search: string, features: FeaturesInput | undefined) {
  return matchRoute(pathname, search, false, SITE_PAGES, hasLanding(featuresOf(features)));
}

/** What the server knows when it renders the view of an address. */
export interface AddressPageInput {
  /**
   * The language the server chose: the URL's, else the one the request asked for (ADR-0021).
   * One we do not have falls back to the default language.
   */
  readonly language: string;
  /** The public origin of this deployment. */
  readonly origin: string;
  /** The path of the address, as requested. */
  readonly pathname: string;
  /** The query string, `?` included, or empty. */
  readonly search: string;
  /** What the deployment has (ADR-0075); left out, everything. */
  readonly features?: FeaturesInput | undefined;
  /**
   * The answers the page would ask the REST API for: what the address serves and one skill;
   * for the page of an account, its first page; for the browse page, the featured list and the
   * first page of the deployment's own packs, and for the page of an owner of such packs, the
   * first page of the owner's (ADR-0168).
   */
  readonly data: {
    readonly mount?: InitialResource | undefined;
    readonly skill?: InitialResource | undefined;
    readonly browse?: InitialResource | undefined;
    readonly find?: InitialResource | undefined;
    readonly owner?: InitialResource | undefined;
    readonly featured?: InitialResource | undefined;
    readonly packs?: InitialResource | undefined;
  };
}

export interface AddressPageOutput {
  readonly html: string;
  /** Whether the page told search engines they may index it. */
  readonly indexable: boolean;
}

/**
 * The explorer view of an address, rendered with its data so that a crawler reads the page as a
 * person would see it, and the browser takes over where the server left off. The page of an
 * account is rendered the same way, with what the git host shows everyone (ADR-0037). The server
 * asks for the pages the browser fills in by itself the same way, without data: the pages of
 * whoever is signed in and the consent page come back as their frame and their head.
 */
export function renderAddressPage(template: string, input: AddressPageInput): AddressPageOutput {
  const language = isLanguage(input.language) ? input.language : DEFAULT_LANGUAGE;
  const features = featuresOf(input.features);
  const route = routeFor(input.pathname, input.search, input.features);
  const initialData: Record<string, InitialResource> = {};
  const pageData: {
    mount?: RestMount;
    skill?: RestSkill;
    owner?: RestOwner["owner"];
    localOwner?: boolean;
  } = {};
  if (route.name === "explore") {
    if (input.data.featured !== undefined) {
      initialData[resourceKeys.featured()] = input.data.featured;
    }
    if (input.data.packs !== undefined) {
      initialData[resourceKeys.packs()] = input.data.packs;
    }
  }
  if (route.name === "local-owner" && input.data.packs !== undefined) {
    initialData[resourceKeys.packs(route.owner)] = input.data.packs;
    // A page to find where it lists packs, all of them ones everyone reads: one that shows a
    // private pack is its reader's (ADR-0180).
    const listed = input.data.packs.ready as RestPacks | undefined;
    pageData.localOwner =
      listed !== undefined &&
      listed.items.length > 0 &&
      listed.items.every((item) => item.repository.visibility !== "private");
  }
  if (route.name === "owner" && input.data.owner !== undefined) {
    initialData[resourceKeys.owner(route.owner)] = input.data.owner;
    if (input.data.owner.ready !== undefined) {
      pageData.owner = (input.data.owner.ready as RestOwner).owner;
    }
  }
  if (route.name === "mount") {
    const { address, view } = route;
    if (input.data.mount !== undefined) {
      initialData[resourceKeys.mount(address)] = input.data.mount;
      if (input.data.mount.ready !== undefined) {
        pageData.mount = input.data.mount.ready as RestMount;
      }
    }
    if (view.kind === "skill" && input.data.skill !== undefined) {
      initialData[resourceKeys.skill(address, view.path)] = input.data.skill;
      if (input.data.skill.ready !== undefined) {
        pageData.skill = input.data.skill.ready as RestSkill;
      }
    }
    if (view.kind === "overview") {
      if (input.data.browse !== undefined) {
        initialData[resourceKeys.browse(address, view.path)] = input.data.browse;
      }
      if (view.query !== undefined && input.data.find !== undefined) {
        initialData[resourceKeys.find(address, view.query, view.path)] = input.data.find;
      }
    }
  }
  const head = buildHead(route, language, input.origin, pageData satisfies PageData);
  // A URL without a language is rendered in the one the server chose, as the browser shows it in
  // the one its visitor prefers.
  const body = renderToString(
    <StrictMode>
      <App
        initialLocation={{ pathname: input.pathname, search: input.search }}
        origin={input.origin}
        initialData={initialData}
        pages={SERVER_PAGES}
        preferredLanguage={language}
        features={features}
      />
    </StrictMode>,
  );
  const html = renderDocument(template, {
    htmlLang: LANGUAGE_INFO[language].htmlLang,
    head: renderHead(head),
    body,
    routeName: route.name,
    initialData,
  });
  return { html, indexable: head.indexable };
}

/** What the server knows when it renders the front page. */
export interface LandingPageInput {
  readonly language: string;
  readonly origin: string;
  readonly pathname: string;
  readonly search: string;
  readonly features?: FeaturesInput | undefined;
  /** The operator's showcase, as the REST API would answer; left out, the browser asks. */
  readonly data: {
    readonly showcase?: InitialResource | undefined;
  };
}

/**
 * The front page with the operator's showcase (ADR-0028), rendered so that a crawler reads what
 * a person sees, and the browser takes over where the server left off. Without a showcase the
 * prerendered page, which shows the build's own, is the same page.
 */
export function renderLandingPage(template: string, input: LandingPageInput): AddressPageOutput {
  // A deployment without a landing has the browse page here (ADR-0168), rendered as it is
  // anywhere else: the lists it shows are the browser's to ask for.
  if (!hasLanding(featuresOf(input.features))) {
    return renderAddressPage(template, { ...input, data: {} });
  }
  const language = isLanguage(input.language) ? input.language : DEFAULT_LANGUAGE;
  const initialData: Record<string, InitialResource> = {};
  const pageData: { showcase?: RestShowcase; builders: boolean } = {
    builders: featuresOf(input.features).landingSections.includes("builders"),
  };
  if (input.data.showcase !== undefined) {
    initialData[resourceKeys.showcase()] = input.data.showcase;
    if (input.data.showcase.ready !== undefined) {
      pageData.showcase = input.data.showcase.ready as RestShowcase;
    }
  }
  const route = { name: "landing" } as const;
  const head = buildHead(route, language, input.origin, pageData satisfies PageData);
  const body = renderToString(
    <StrictMode>
      <App
        initialLocation={{ pathname: PATHS.landing, search: input.search }}
        origin={input.origin}
        initialData={initialData}
        preferredLanguage={language}
        features={featuresOf(input.features)}
      />
    </StrictMode>,
  );
  const html = renderDocument(template, {
    htmlLang: LANGUAGE_INFO[language].htmlLang,
    head: renderHead(head),
    body,
    routeName: route.name,
    initialData,
  });
  return { html, indexable: head.indexable };
}

/** What the server knows when it renders the page of a search (ADR-0075). */
export interface SearchPageInput {
  readonly language: string;
  readonly origin: string;
  /** `/search`, or `/search/<term>` as the server made it canonical. */
  readonly pathname: string;
  readonly search: string;
  readonly features?: FeaturesInput | undefined;
  /** What the search found, as the REST API would answer; nothing for the page of the box alone. */
  readonly data: {
    readonly results?: InitialResource | undefined;
  };
}

/**
 * The page of a search across the packs, rendered with its results so that a crawler reads
 * what a person sees, and indexable once it has enough to show (`SEARCH_INDEX_MIN_RESULTS`);
 * the browser takes over where the server left off. Without a term it is the page of the box.
 */
export function renderSearchPage(template: string, input: SearchPageInput): AddressPageOutput {
  const language = isLanguage(input.language) ? input.language : DEFAULT_LANGUAGE;
  const route = routeFor(input.pathname, input.search, input.features);
  const initialData: Record<string, InitialResource> = {};
  const pageData: { search?: RestSearch } = {};
  if (route.name === "search" && route.term !== undefined && input.data.results !== undefined) {
    initialData[resourceKeys.search(route.term)] = input.data.results;
    if (input.data.results.ready !== undefined) {
      pageData.search = input.data.results.ready as RestSearch;
    }
  }
  const head = buildHead(route, language, input.origin, pageData satisfies PageData);
  const body = renderToString(
    <StrictMode>
      <App
        initialLocation={{ pathname: input.pathname, search: input.search }}
        origin={input.origin}
        initialData={initialData}
        pages={SERVER_PAGES}
        preferredLanguage={language}
        features={featuresOf(input.features)}
      />
    </StrictMode>,
  );
  const html = renderDocument(template, {
    htmlLang: LANGUAGE_INFO[language].htmlLang,
    head: renderHead(head),
    body,
    routeName: route.name,
    initialData,
  });
  return { html, indexable: head.indexable };
}

/** What the server knows when it renders a page of the build that depends only on the deployment. */
export interface SitePageInput {
  readonly language: string;
  readonly origin: string;
  readonly pathname: string;
  readonly search: string;
  readonly features?: FeaturesInput | undefined;
}

/**
 * A page of the build rendered per request with what the deployment has (ADR-0075), where that
 * differs from what the build prerendered: the explorer without a search box, say.
 */
export function renderSitePage(template: string, input: SitePageInput): AddressPageOutput {
  const language = isLanguage(input.language) ? input.language : DEFAULT_LANGUAGE;
  const route = routeFor(input.pathname, input.search, input.features);
  const head = buildHead(route, language, input.origin);
  const body = renderToString(
    <StrictMode>
      <App
        initialLocation={{ pathname: input.pathname, search: input.search }}
        origin={input.origin}
        pages={SERVER_PAGES}
        preferredLanguage={language}
        features={featuresOf(input.features)}
      />
    </StrictMode>,
  );
  const html = renderDocument(template, {
    htmlLang: LANGUAGE_INFO[language].htmlLang,
    head: renderHead(head),
    body,
    routeName: route.name,
  });
  return { html, indexable: head.indexable };
}

/** What the server knows when it renders a page of the deployment's own. */
export interface LegalPageInput {
  readonly language: string;
  readonly origin: string;
  /** `/terms` or `/privacy`. */
  readonly pathname: string;
  readonly search: string;
  readonly features?: FeaturesInput | undefined;
  /** The document, or why there is none, as the REST API would answer. */
  readonly data: {
    readonly legal?: InitialResource | undefined;
  };
}

/**
 * A page of the deployment's own (ADR-0029), rendered with its document so that a crawler reads
 * what a person sees; without one it is the page that says so, and is not indexed.
 */
export function renderLegalPage(template: string, input: LegalPageInput): AddressPageOutput {
  const language = isLanguage(input.language) ? input.language : DEFAULT_LANGUAGE;
  const route = routeFor(input.pathname, input.search, input.features);
  const initialData: Record<string, InitialResource> = {};
  const pageData: { legal?: RestLegalDocument } = {};
  if (route.name === "legal" && input.data.legal !== undefined) {
    initialData[resourceKeys.legal(route.kind)] = input.data.legal;
    if (input.data.legal.ready !== undefined) {
      pageData.legal = input.data.legal.ready as RestLegalDocument;
    }
  }
  const head = buildHead(route, language, input.origin, pageData satisfies PageData);
  const body = renderToString(
    <StrictMode>
      <App
        initialLocation={{ pathname: input.pathname, search: input.search }}
        origin={input.origin}
        initialData={initialData}
        pages={SERVER_PAGES}
        preferredLanguage={language}
        features={featuresOf(input.features)}
      />
    </StrictMode>,
  );
  const html = renderDocument(template, {
    htmlLang: LANGUAGE_INFO[language].htmlLang,
    head: renderHead(head),
    body,
    routeName: route.name,
    initialData,
  });
  return { html, indexable: head.indexable };
}

/**
 * The words of the social preview of a page of the documentation (ADR-0049), drawn by the server
 * as the card of an address is: the index for an empty slug, else the page, in the language the
 * frame is shown in. `undefined` for a slug that is no page.
 */
export function docsSocialCard(
  language: string,
  origin: string,
  slug: string,
): SocialCard | undefined {
  const t = messagesFor(isLanguage(language) ? language : DEFAULT_LANGUAGE);
  const host = origin.replace(/^https?:\/\//, "");
  const common = { verified: false, avatar: "", siteName: t.meta.siteName };
  if (slug === "") {
    return {
      ...common,
      kicker: t.meta.siteName,
      title: t.docs.title,
      subtitle: `${host}${PATHS.docs}`,
      description: t.docs.lead,
      badges: [],
    };
  }
  const page = docsPage(slug);
  if (page === undefined) {
    return undefined;
  }
  // A part is shown under the page it is a part of.
  const parent = docsParent(page);
  return {
    ...common,
    kicker: parent === undefined ? t.docs.title : `${t.docs.title} · ${parent.title}`,
    title: page.title,
    subtitle: `${host}${docsHref(page.slug)}`,
    description: page.description,
    badges: [docsSectionLabel(t, page.section)],
  };
}

/**
 * The words of the social preview of the site itself where it has no landing (ADR-0168): what
 * the front page says, on a card the server draws as it draws the card of an address, in place
 * of the build's picture, which is the landing's.
 */
export function siteSocialCard(language: string, origin: string): SocialCard {
  const t = messagesFor(isLanguage(language) ? language : DEFAULT_LANGUAGE);
  return {
    kicker: t.meta.siteName,
    title: t.browse.title,
    subtitle: origin.replace(/^https?:\/\//, ""),
    description: t.browse.lead,
    badges: [],
    verified: false,
    avatar: "",
    siteName: t.meta.siteName,
  };
}

/**
 * The pages of the documentation as a list for a language model: each page with what it is
 * about, and under a page that is split (ADR-0188) its parts by name, all as Markdown.
 */
function docsList(origin: string): string[] {
  return DOCS_SECTIONS.flatMap((section) => section.pages).flatMap((page) => [
    `- [${page.title}](${origin}${docsMarkdownHref(page.slug)}): ${page.description}`,
    ...(page.parts ?? []).map(
      (part) => `  - [${part.title}](${origin}${docsMarkdownHref(part.slug)})`,
    ),
  ]);
}

/**
 * Where an agent connects for the documentation as a pack (the repository's own manifest): the
 * address at this deployment, which serves it from the git host. Nothing where the deployment
 * has no git host, since it then serves no such address.
 */
function docsPackLine(t: Messages, origin: string, gitHost: boolean): string[] {
  return gitHost ? [`${t.docs.pack.llms} ${origin}${DOCS_PACK_ADDRESS}`, ""] : [];
}

/** How long a file is in whole kilobytes, as it is served but for the origin's own length. */
function kilobytesOf(text: string): number {
  return Math.round(new TextEncoder().encode(text).length / 1024);
}

/** The lengths of the two files of many pages, reckoned once: they are the build's. */
let inOneKilobytes: { readonly guides: number; readonly full: number } | undefined;

/**
 * The files that hold many pages at once, each with what it is good for and how long it is, so
 * that a reader can tell before fetching whether its tool will hand it the file whole.
 */
function optionalFiles(t: Messages, origin: string): string[] {
  inOneKilobytes ??= {
    guides: kilobytesOf(renderLlmsGuidesTxt()),
    full: kilobytesOf(renderLlmsFullTxt()),
  };
  return [
    "## Optional",
    "",
    `- [${t.docs.guidesInOne}](${origin}/llms-guides.txt): ${t.docs.guidesInOneNote} ${t.docs.inOneSize(inOneKilobytes.guides)}`,
    `- [${t.docs.allInOne}](${origin}/llms-full.txt): ${t.docs.allInOneNote} ${t.docs.inOneSize(inOneKilobytes.full)}`,
    "",
  ];
}

/** Pages one after another in one plain-text file: each under where its Markdown is served. */
function pagesInOne(origin: string, pages: readonly DocsEntry[]): string[] {
  return pages.flatMap((page) => [
    "---",
    "",
    `Source: ${origin}${docsMarkdownHref(page.slug)}`,
    "",
    wholeOf(page),
    "",
  ]);
}

/**
 * Every page of the documentation in one plain-text file, after the llms-full.txt convention:
 * what the site is, the list of pages, then the Markdown of each with where it is served. A
 * page that is split is here whole, as its file has it.
 */
export function renderLlmsFullTxt(): string {
  const t = messagesFor(DEFAULT_LANGUAGE);
  const origin = ORIGIN_PLACEHOLDER;
  const pages = DOCS_SECTIONS.flatMap((section) => section.pages);
  return [
    `# ${t.meta.siteName}: ${t.docs.title}`,
    "",
    `> ${t.docs.metaDescription}`,
    "",
    t.meta.landing.about,
    "",
    ...pages.map(
      (page) => `- [${page.title}](${origin}${docsMarkdownHref(page.slug)}): ${page.description}`,
    ),
    "",
    ...pagesInOne(origin, pages),
  ].join("\n");
}

/**
 * The guides alone in one plain-text file (ADR-0189): a tenth of every page together. The
 * specifications are not in it; each is read at its own address, a part at a time.
 */
export function renderLlmsGuidesTxt(): string {
  const t = messagesFor(DEFAULT_LANGUAGE);
  const origin = ORIGIN_PLACEHOLDER;
  const guides = DOCS_SECTIONS.find((section) => section.id === GUIDES_SECTION)?.pages ?? [];
  return [
    `# ${t.meta.siteName}: ${docsSectionLabel(t, GUIDES_SECTION)}`,
    "",
    `> ${t.docs.guidesInOneNote}`,
    "",
    t.meta.landing.about,
    "",
    ...guides.map(
      (page) => `- [${page.title}](${origin}${docsMarkdownHref(page.slug)}): ${page.description}`,
    ),
    "",
    ...pagesInOne(origin, guides),
  ].join("\n");
}

/**
 * A plain-text description of the site for language models, after the llms.txt convention: what
 * it is in one sentence, what there is to make (the operator's showcase, else the build's own),
 * how it goes, where the pages are, and the documentation as Markdown. A deployment without a
 * landing (ADR-0168) says what it is and where its packs are found, and no more.
 */
export function renderLlmsTxt(
  language: Language,
  showcase?: RestShowcase,
  features?: FeaturesInput,
): string {
  const t = messagesFor(language);
  const origin = ORIGIN_PLACEHOLDER;
  const has = featuresOf(features);
  if (!hasLanding(has)) {
    return [
      `# ${t.meta.siteName}`,
      "",
      `> ${t.browse.metaDescription}`,
      "",
      t.meta.landing.about,
      "",
      ...docsPackLine(t, origin, has.gitHost),
      `## ${t.browse.title}`,
      "",
      `- [${t.browse.title}](${origin}${withLanguage(PATHS.landing, language)}): ${t.browse.lead}`,
      ...(has.search
        ? [
            `- [${t.nav.search}](${origin}${withLanguage(searchHref(), language)}): ${t.search.plain.lead}`,
          ]
        : []),
      ...(has.gitHost ? [`- \`${origin}/gh/owner/repo\`: ${t.address.hint}`] : []),
      `- ${t.connect.copyTitle}: ${t.connect.copyHint}`,
      "",
      `## ${t.docs.title}`,
      "",
      `- [${t.docs.title}](${origin}${withLanguage(PATHS.docs, language)}): ${t.docs.lead}`,
      ...docsList(origin),
      "",
      ...optionalFiles(t, origin),
    ].join("\n");
  }
  const lines = [
    `# ${t.meta.siteName}`,
    "",
    `> ${t.meta.landing.description}`,
    "",
    t.meta.landing.about,
    "",
    ...docsPackLine(t, origin, has.gitHost),
    `## ${t.landing.showcase.title}`,
    "",
    t.landing.showcase.lead,
    "",
    ...showcaseEntries(showcase, language).map((entry) => {
      const words = showcaseTexts(entry, language);
      // A requirement is a sentence of its own: its own full stop where it has one.
      const requirement =
        words.requirement === null
          ? ""
          : ` ${words.requirement}${/[.!?。]$/.test(words.requirement) ? "" : "."}`;
      const link = showcaseCut(entry, language).link;
      const result =
        link === null
          ? ""
          : ` [${words.action}](${link.startsWith("/") ? `${origin}${link}` : link})`;
      return `- [${words.title}](${origin}${entry.address}): ${words.body}${requirement}${result}`;
    }),
    "",
    `## ${t.landing.console.title}`,
    "",
    t.landing.console.lead,
    "",
    ...t.landing.console.points.map((point) => `- **${point.title}** ${point.body}`),
    "",
    `${t.landing.console.pack.lead} [${t.landing.console.pack.open}](${origin}${CONSOLE_PACK_ADDRESS})`,
    "",
    `## ${t.landing.steps.title}`,
    "",
    ...t.landing.steps.items.map((step, index) => `${index + 1}. **${step.title}** ${step.body}`),
    "",
    `[${t.landing.steps.more}](${origin}${withLanguage(PATHS.start, language)})`,
    "",
    ...(has.landingSections.includes("builders")
      ? [
          `## ${t.landing.builders.title}`,
          "",
          t.landing.builders.lead,
          "",
          ...t.landing.builders.features.map((feature) => `- **${feature.title}** ${feature.body}`),
          "",
          `[${t.landing.builders.join}](${LINKS.builders}): ${t.landing.builders.joinNote}`,
          "",
          `${t.landing.builders.path.title}:`,
          "",
          ...t.landing.builders.path.steps.map(
            (step, index) => `${index + 1}. **${step.title}** ${step.body}`,
          ),
          "",
          `${t.landing.builders.own.before}[${t.landing.builders.own.link}](${origin}${withLanguage(startHref("board"), language)})${t.landing.builders.own.after}`,
          "",
        ]
      : []),
    `## ${t.search.bare.title}`,
    "",
    `- [${t.nav.search}](${origin}${withLanguage(searchHref(), language)}): ${t.search.bare.lead}`,
    "",
    `## ${t.address.label}`,
    "",
    `- \`${origin}/gh/owner/repo\`: ${t.address.hint}`,
    `- ${t.connect.copyTitle}: ${t.connect.copyHint}`,
    "",
    `## ${t.landing.faq.title}`,
    "",
    ...t.landing.faq.items.flatMap((item) => [`### ${item.question}`, "", item.answer, ""]),
    `## ${t.docs.title}`,
    "",
    `- [${t.docs.title}](${origin}${withLanguage(PATHS.docs, language)}): ${t.docs.lead}`,
    ...docsList(origin),
    `- [${t.explore.title}](${origin}${withLanguage(PATHS.explore, language)}): ${t.explore.lead}`,
    `- [${t.footer.source}](${LINKS.repository})`,
    `- [${t.footer.license}](${LINKS.license})`,
    "",
    ...optionalFiles(t, origin),
  ];
  return lines.join("\n");
}
