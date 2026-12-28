import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import {
  type AddressHost,
  AUTH_META_NAME,
  FEATURE_META_NAMES,
  LEGAL_PAGE_PATHS,
  type LegalDocumentKind,
  type RestErrorCode,
  type SocialCard,
} from "@skillcdn/core";
import * as z from "zod";
import { asksConsent, type ConsentRegions, DEFAULT_CONSENT_REGIONS } from "./consent-regions.js";

// Serves a build of the web UI (ADR-0009). The server knows nothing about the UI: the build
// brings a manifest that says which file answers which URL in which language, and everything
// else in the directory is a static file. A deployment without a web build simply has no UI.
// A build may also bring a module that renders the view of an address with its data, which the
// server calls per request (ADR-0011); without it, addresses get the shell.

const relativeFile = z
  .string()
  .min(1)
  .max(512)
  .refine(
    (file) =>
      !file.startsWith("/") &&
      !file.includes("\\") &&
      !file.includes(":") &&
      !file.split("/").some((segment) => segment === "" || segment === "." || segment === ".."),
    "must be a relative path inside the web root",
  );

const language = z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/);
const routePath = z.string().regex(/^\/[A-Za-z0-9._~/-]*$/);
const filesByLanguage = z.record(language, relativeFile);

const manifestSchema = z.object({
  version: z.literal(1),
  defaultLanguage: language,
  languages: z.array(language).min(1).max(64),
  /** The query parameter that selects the language. Paths are the same in every language. */
  languageParam: z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/),
  /** What stands in for the public origin in the pages. */
  originPlaceholder: z.url({ protocol: /^https?$/ }),
  routes: z
    .array(
      z.object({
        path: routePath,
        files: filesByLanguage,
        /** Listed in the sitemap. */
        indexable: z.boolean(),
        /**
         * The languages the page is written in, which the sitemap lists it in; left out, every
         * language it has a file for. A page whose text is in one language has a file per
         * language for the frame around it, and is one page to find.
         */
        alternates: z.array(language).min(1).max(64).optional(),
        contentType: z.string().max(100).optional(),
        /**
         * The path of the route that serves the text of this page as Markdown: a request for
         * the page that prefers Markdown is answered with that one, and the page says where it
         * is (ADR-0189).
         */
        markdown: routePath.optional(),
        /**
         * The path of the route this one is another form of, which is the one a search engine
         * lists: the response names it as its canonical URL.
         */
        canonical: routePath.optional(),
      }),
    )
    .max(1000),
  /** The frame for pages that render in the browser. */
  shell: filesByLanguage,
  notFound: filesByLanguage,
  /** A module that renders the view of an address, and the document it renders into. */
  render: relativeFile.optional(),
  template: relativeFile.optional(),
});

const MANIFEST_FILE = "routes.json";
const MAX_STATIC_FILES = 5000;
const HTML = "text/html; charset=utf-8";

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".pdf": "application/pdf",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
};

/** Where a build keeps the faces the server draws social previews with (ADR-0032). */
const FONTS_DIRECTORY = "fonts/";

/** What the render module answers for the social preview of an address, checked before it is drawn. */
const socialCardSchema = z.object({
  kicker: z.string(),
  title: z.string(),
  subtitle: z.string(),
  description: z.string(),
  badges: z.array(z.string()),
  verified: z.boolean(),
  avatar: z.string(),
  siteName: z.string(),
});

/**
 * Tags an operator adds to every page: a search console's proof of ownership, analytics, and
 * the deployment's legal surface (ADR-0026): where its terms and privacy pages are, and whom
 * to write to about content. The pages show each of these only when it is set.
 */
export interface PageTags {
  readonly googleSiteVerification?: string | undefined;
  readonly googleAnalyticsId?: string | undefined;
  /** Where analytics ask before they run (ADR-0051); the default regions when left out. */
  readonly analyticsConsentRegions?: ConsentRegions | undefined;
  readonly termsUrl?: string | undefined;
  readonly privacyUrl?: string | undefined;
  readonly contactEmail?: string | undefined;
  /**
   * The git host people sign in through, or `local` where they sign in as accounts of the
   * installation, when they can sign in on this deployment (specs/permissions.md). The pages
   * offer signing in only when they are told so.
   */
  readonly signIn?: AddressHost | undefined;
  /**
   * The sections the front page shows after its first screen (ADR-0075), in order; left out,
   * every section. Written into the head of every page, where the pages read it.
   */
  readonly landingSections?: readonly string[] | undefined;
  /** Whether the search across packs is there; left out, it is. The pages hide the box without it. */
  readonly search?: boolean | undefined;
  /** Where the console of this deployment's builders is, when there is one; the front page links it. */
  readonly consoleUrl?: string | undefined;
  /**
   * Whether the deployment has a git host (ADR-0168); left out, it has. Without one the pages
   * leave out what only a git host gives: the box that opens a repository, and the links to it.
   */
  readonly gitHost?: boolean | undefined;
  /**
   * Who reads the packs of the deployment's own directory, where it has one (ADR-0168); left
   * out, it has none. The browse page lists them, or says how they are read.
   */
  readonly packs?: "public" | "token" | undefined;
  /**
   * The line that installs the `skillcdn` command, where it is not the public registry's
   * (ADR-0191); left out, that one. The pages say it where they tell an agent to install the
   * command.
   */
  readonly cliInstall?: string | undefined;
}

/** What the pages are told of the deployment, as the render module takes it with every page. */
export interface RenderFeatures {
  readonly landingSections?: readonly string[] | undefined;
  readonly search?: boolean | undefined;
  readonly consoleUrl?: string | undefined;
  readonly gitHost?: boolean | undefined;
  readonly packs?: "public" | "token" | undefined;
  readonly cliInstall?: string | undefined;
}

/** How the legal surface travels into a page: standard link types, and one meta for the contact. */
export const LEGAL_TAGS = {
  terms: "terms-of-service",
  privacy: "privacy-policy",
  contact: "skillcdn-contact",
} as const;

/**
 * The meta the server writes into a page per request, before the analytics bootstrap, saying
 * what the page does about analytics for this visitor: `ask` before running them, or `run`,
 * with the footer offering to stop them (ADR-0051).
 */
export const ANALYTICS_META_NAME = "skillcdn-analytics";

/** Where the analytics script comes from and talks to, as its documentation lists them. */
const ANALYTICS_SOURCES = {
  script: ["https://*.googletagmanager.com"],
  connections: [
    "https://*.google-analytics.com",
    "https://*.analytics.google.com",
    "https://*.googletagmanager.com",
  ],
} as const;

const escapeAttribute = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

/**
 * Pages render repository content, which is untrusted. Nothing inline runs, nothing loads from
 * elsewhere, and nobody frames the page. The one exception is pictures: repository Markdown shows
 * its images, from any https origin (ADR-0030). With analytics configured, the one inline script
 * that starts it is allowed by its hash, and its sources by name.
 */
function pageHeaders(tags: PageTags, inlineScripts: readonly string[]): Record<string, string> {
  const analytics = tags.googleAnalyticsId !== undefined;
  const hashes = inlineScripts.map(
    (script) => `'sha256-${createHash("sha256").update(script).digest("base64")}'`,
  );
  const sources = (own: string, more: readonly string[]) =>
    analytics ? [own, ...more].join(" ") : own;
  return {
    "content-security-policy": [
      "default-src 'self'",
      `script-src ${sources("'self'", [...ANALYTICS_SOURCES.script, ...hashes])}`,
      "style-src 'self'",
      "img-src 'self' data: https:",
      "font-src 'self'",
      `connect-src ${sources("'self'", ANALYTICS_SOURCES.connections)}`,
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join("; "),
    "referrer-policy": "strict-origin-when-cross-origin",
    "x-frame-options": "DENY",
    "cross-origin-opener-policy": "same-origin",
  };
}

/** The elements the tags become, and the inline scripts among them, for the policy. */
function headTags(tags: PageTags): { readonly html: string; readonly inlineScripts: string[] } {
  const elements: string[] = [];
  const inlineScripts: string[] = [];
  if (tags.googleSiteVerification !== undefined) {
    elements.push(
      `<meta name="google-site-verification" content="${escapeAttribute(tags.googleSiteVerification)}">`,
    );
  }
  if (tags.contactEmail !== undefined) {
    elements.push(
      `<meta name="${LEGAL_TAGS.contact}" content="${escapeAttribute(tags.contactEmail)}">`,
    );
  }
  if (tags.signIn !== undefined) {
    elements.push(`<meta name="${AUTH_META_NAME}" content="${escapeAttribute(tags.signIn)}">`);
  }
  if (tags.landingSections !== undefined) {
    elements.push(
      `<meta name="${FEATURE_META_NAMES.landingSections}" content="${escapeAttribute(tags.landingSections.join(","))}">`,
    );
  }
  if (tags.search === false) {
    elements.push(`<meta name="${FEATURE_META_NAMES.search}" content="off">`);
  }
  if (tags.consoleUrl !== undefined) {
    elements.push(
      `<meta name="${FEATURE_META_NAMES.console}" content="${escapeAttribute(tags.consoleUrl)}">`,
    );
  }
  if (tags.gitHost === false) {
    elements.push(`<meta name="${FEATURE_META_NAMES.gitHosts}" content="none">`);
  }
  if (tags.packs !== undefined) {
    elements.push(`<meta name="${FEATURE_META_NAMES.packs}" content="${tags.packs}">`);
  }
  if (tags.cliInstall !== undefined) {
    elements.push(
      `<meta name="${FEATURE_META_NAMES.cliInstall}" content="${escapeAttribute(tags.cliInstall)}">`,
    );
  }
  if (tags.googleAnalyticsId !== undefined) {
    // Consent mode first (ADR-0051): analytics storage is denied by default in the regions that
    // ask for consent, which the service applies by where it sees the visitor, and granted
    // elsewhere; advertising is denied everywhere. Then the meta the server writes per request
    // says whether this visitor is to be asked: asked, nothing is loaded until they agree in the
    // banner the pages show; not asked, the script runs at once and the footer offers to stop
    // it. An answer the visitor gave holds either way, and a browser that signals Global Privacy
    // Control is never asked and never loads it. The script sends no page view of its own: the
    // pages send theirs, with only what is public (ADR-0050), once `active` says they may, which
    // the event announces to a page already open. Until they do, the script is told of a page
    // that names nothing (`/-`, titled `-`, as `UNNAMED_PAGE` of the web UI's `analytics.ts`)
    // with a referrer of this origin named the same way, since it would otherwise send the
    // document's own URL, title and referrer with whatever it sends; each view the pages send
    // replaces that. One line, so that its hash in the policy is stable; the banner and the
    // footer talk to `skillcdnAnalytics`.
    const regions = tags.analyticsConsentRegions ?? DEFAULT_CONSENT_REGIONS;
    const denied = 'ad_storage:"denied",ad_user_data:"denied",ad_personalization:"denied"';
    const defaults =
      regions === "*"
        ? [`gtag("consent","default",{${denied},analytics_storage:"denied"});`]
        : [
            ...(regions.length === 0
              ? []
              : [
                  `gtag("consent","default",{${denied},analytics_storage:"denied",region:${JSON.stringify(regions)}});`,
                ]),
            `gtag("consent","default",{${denied},analytics_storage:"granted"});`,
          ];
    const bootstrap = [
      "window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}window.gtag=gtag;",
      ...defaults,
      `(function(){var id=${JSON.stringify(tags.googleAnalyticsId)};var key="skillcdn-consent";`,
      `var meta=document.querySelector('meta[name="${ANALYTICS_META_NAME}"]');var asks=!(meta&&meta.content==="run");`,
      "var refused=navigator.globalPrivacyControl===true;",
      "var stored=null;try{stored=localStorage.getItem(key)}catch(e){}",
      "var loaded=false;",
      "var state={ask:!refused&&asks&&stored===null,active:false,refused:refused,decide:decide};",
      'function start(){if(!loaded){loaded=true;var s=document.createElement("script");s.async=true;s.src="https://www.googletagmanager.com/gtag/js?id="+encodeURIComponent(id);document.head.appendChild(s);var o=location.origin,r=document.referrer;if(r===o||r.indexOf(o+"/")===0){r=o+"/-"}gtag("set",{page_location:o+"/-",page_title:"-",page_referrer:r});gtag("js",new Date());gtag("config",id,{send_page_view:false})}state.active=true;state.ask=false;window.dispatchEvent(new Event("skillcdn:analytics"))}',
      'function decide(granted){try{localStorage.setItem(key,granted?"granted":"denied")}catch(e){}if(granted){if(refused){return}gtag("consent","update",{analytics_storage:"granted"});start()}else{gtag("consent","update",{analytics_storage:"denied"});state.active=false;state.ask=false}}',
      "window.skillcdnAnalytics=state;",
      'if(refused){return}if(stored==="granted"){gtag("consent","update",{analytics_storage:"granted"});start()}else if(stored===null&&!asks){start()}})()',
    ].join("");
    inlineScripts.push(bootstrap);
    elements.push(`<script>${bootstrap}</script>`);
  }
  return { html: elements.join("\n"), inlineScripts };
}

const HEAD_OPEN = /<head(\s[^>]*)?>/i;

/** `elements` at the start of the head, before what is written there; a document without one is returned as it is. */
function afterHeadOpen(html: string, elements: string): string {
  const opened = HEAD_OPEN.exec(html);
  if (opened === null || elements === "") {
    return html;
  }
  const at = opened.index + opened[0].length;
  return `${html.slice(0, at)}\n${elements}${html.slice(at)}`;
}

/**
 * The terms and the privacy policy as standard link types, decided per request: a page written
 * into the deployment (ADR-0029) comes before a configured URL (ADR-0026), and what has neither
 * links to nothing.
 */
function legalTags(termsUrl: string | undefined, privacyUrl: string | undefined): string {
  const elements: string[] = [];
  if (termsUrl !== undefined) {
    elements.push(`<link rel="${LEGAL_TAGS.terms}" href="${escapeAttribute(termsUrl)}">`);
  }
  if (privacyUrl !== undefined) {
    elements.push(`<link rel="${LEGAL_TAGS.privacy}" href="${escapeAttribute(privacyUrl)}">`);
  }
  return elements.join("\n");
}

const HEAD_CLOSE = /<\/head>/i;

/** `elements` at the end of the head; a document without one is returned as it is. */
function beforeHeadClose(html: string, elements: string): string {
  const closed = HEAD_CLOSE.exec(html);
  if (closed === null || elements === "") {
    return html;
  }
  return `${html.slice(0, closed.index)}${elements}\n${html.slice(closed.index)}`;
}

export class WebBundleError extends Error {
  constructor(message: string, options?: { readonly cause?: unknown }) {
    super(message, options);
    this.name = "WebBundleError";
  }
}

interface StaticFile {
  readonly file: string;
  readonly size: number;
  readonly etag: string;
  readonly contentType: string;
  readonly cacheControl: string;
}

export interface WebRequest {
  readonly method: string;
  readonly url: URL;
  readonly headers: Headers;
  /**
   * The deployment's own pages that have been written (ADR-0029): what a page links to as the
   * terms and the privacy policy, on this origin, before the configured URLs. Left out, those stand.
   */
  readonly legal?: readonly LegalDocumentKind[];
  /** The visitor's region as a trusted proxy named it (`DE`, `US-CA`). Left out: not known. */
  readonly country?: string | undefined;
}

/** An answer the page would otherwise ask the REST API for, given to it up front. */
export type PageAnswer =
  | { readonly ready: unknown }
  | {
      readonly error: {
        readonly status: number;
        readonly code: RestErrorCode;
        readonly message: string;
        readonly directories?: readonly string[];
      };
    };

/** What the server knows about an address when a browser asks for its page. */
export interface AddressData {
  readonly browse?: PageAnswer;
  readonly find?: PageAnswer;
  /** What the address serves, or why it does not. Left out for a path that is not an address. */
  readonly mount?: PageAnswer;
  /** The skill the URL asks for, when it asks for one. */
  readonly skill?: PageAnswer;
  /** For the page of an account: its first page, or why there is none. */
  readonly owner?: PageAnswer;
  /** For the browse page: the featured list, as the REST API answers it. */
  readonly featured?: PageAnswer;
  /**
   * For the browse page and the page of an owner of the deployment's own packs (ADR-0168): the
   * first page of the listing, as the REST API answers this request.
   */
  readonly packs?: PageAnswer;
}

/** What every render of a page is given: where it is, in which language, and what the deployment has. */
interface RenderInput {
  readonly language: string;
  readonly origin: string;
  readonly pathname: string;
  readonly search: string;
  readonly features: RenderFeatures;
}

/** The contract of the render module in a build, as the UI defines it. */
interface RenderModule {
  renderAddressPage(
    template: string,
    input: RenderInput & { readonly data: AddressData },
  ): { readonly html: string; readonly indexable: boolean };
  /** The front page with the operator's showcase (ADR-0028). An older build has no such thing. */
  renderLandingPage?(
    template: string,
    input: RenderInput & { readonly data: { readonly showcase?: PageAnswer | undefined } },
  ): { readonly html: string; readonly indexable: boolean };
  /**
   * The page of a search across the packs (ADR-0075), with its results, or without a term.
   * An older build has no such thing.
   */
  renderSearchPage?(
    template: string,
    input: RenderInput & { readonly data: { readonly results?: PageAnswer | undefined } },
  ): { readonly html: string; readonly indexable: boolean };
  /**
   * A page of the build that depends on nothing but what the deployment has: rendered per
   * request where the deployment differs from what the build prerendered. An older build has
   * no such thing.
   */
  renderSitePage?(
    template: string,
    input: RenderInput,
  ): { readonly html: string; readonly indexable: boolean };
  /** `features` is what the deployment has, which a build older than it does not read. */
  renderLlmsTxt?(language: string, showcase: unknown, features?: RenderFeatures): string;
  /**
   * The words of the social preview of the site itself, for a deployment without a landing
   * (ADR-0168), whose pages do not unfurl with the landing's picture. An older build has none.
   */
  siteSocialCard?(language: string, origin: string): unknown;
  /** The words of the social preview of an address (ADR-0032). An older build has no such thing. */
  socialCard?(
    language: string,
    origin: string,
    data: { readonly mount: unknown; readonly skill?: unknown },
  ): unknown;
  /**
   * The words of the social preview of a page of the documentation (ADR-0049): the index for an
   * empty slug. `undefined` for a slug that is no page. An older build has no such thing.
   */
  docsSocialCard?(language: string, origin: string, slug: string): unknown;
  /** A page of the deployment's own with its document, or with why there is none (ADR-0029). */
  renderLegalPage?(
    template: string,
    input: RenderInput & { readonly data: { readonly legal: PageAnswer } },
  ): { readonly html: string; readonly indexable: boolean };
}

export interface WebBundle {
  /** A page or a file of the build, or robots.txt. `undefined`: not ours to answer. */
  respond(request: WebRequest): Response | undefined;
  /**
   * The view of an address, rendered with what the server knows about it when the build can
   * render, else the frame in which the browser renders it. The page of an account, one segment
   * short of an address, is rendered the same way. A page rendered `forOne` person, with what
   * only they may see, is theirs alone: nothing between the server and them keeps it.
   */
  address(
    request: WebRequest,
    data: AddressData,
    status?: number,
    options?: { readonly forOne?: boolean },
  ): Response;
  /**
   * A page the browser completes by asking the REST API itself: the pages of whoever is signed
   * in. Rendered as far as the build can without data, with the head of that page; the same
   * for everyone who asks.
   */
  view(request: WebRequest): Response;
  /**
   * The front page rendered with the operator's showcase, or without one, or `undefined` when
   * the build cannot render it: the prerendered page, with the build's own showcase, answers then.
   */
  landing(request: WebRequest, showcase: PageAnswer | undefined): Response | undefined;
  /**
   * The front page of a deployment without a landing (ADR-0168): the browse page, rendered with
   * the lists it shows when the build can render, else the frame. A page rendered `forOne`
   * person, with what only they may read, is theirs alone.
   */
  front(
    request: WebRequest,
    data: Pick<AddressData, "featured" | "packs">,
    options?: { readonly forOne?: boolean },
  ): Response;
  /**
   * The page of a search across the packs (ADR-0075): with its results, or with nothing for
   * the page of the box alone, as the build renders it; the frame when it cannot. `extra`
   * headers say how long the page may be kept.
   */
  search(
    request: WebRequest,
    data: { readonly results?: PageAnswer | undefined },
    status?: number,
    extra?: Record<string, string>,
  ): Response;
  /** llms.txt written with the operator's showcase, or `undefined` when the build cannot. */
  llmsTxt(request: WebRequest, showcase: unknown): Response | undefined;
  /**
   * A page of the deployment's own (ADR-0029), rendered with its document, or with the absence
   * of one, when the build can render; else the frame in which the browser renders it.
   */
  legal(request: WebRequest, kind: string, data: PageAnswer, status?: number): Response;
  /**
   * The sitemap: the indexable pages of the build, these addresses, and these pages of the
   * deployment's own, in every language; `without` names pages of the build the deployment
   * does not have.
   */
  sitemap(
    request: WebRequest,
    addresses: readonly string[],
    pages?: readonly string[],
    options?: { readonly without?: readonly string[] },
  ): Response;
  /** The page for a URL that is nothing, with status 404. */
  notFound(request: WebRequest): Response;
  /**
   * The words of the social preview of an address (ADR-0032), in the language the request asks
   * for, as the build writes them for the page; `undefined` when the build cannot say.
   */
  social(
    request: WebRequest,
    data: { readonly mount: unknown; readonly skill?: unknown },
  ): { readonly card: SocialCard; readonly language: string; readonly forced: boolean } | undefined;
  /**
   * The words of the social preview of a page of the documentation (ADR-0049), the index for an
   * empty slug, in the language the request asks for; `undefined` when there is no such page,
   * or the build cannot say.
   */
  docsSocial(
    request: WebRequest,
    slug: string,
  ): { readonly card: SocialCard; readonly language: string; readonly forced: boolean } | undefined;
  /**
   * The words of the social preview of the site itself in a language of the build (ADR-0168);
   * `undefined` for a language it does not have, or when the build cannot say.
   */
  siteSocial(
    request: WebRequest,
    language: string,
  ): { readonly card: SocialCard; readonly language: string; readonly forced: boolean } | undefined;
  /** The languages the build has pages in. */
  readonly languages: readonly string[];
  /** The font files the build ships for drawing (ADR-0032); none in an older build. */
  readonly fonts: readonly string[];
}

/**
 * True when the request asks for a page rather than for the protocol. A GET or HEAD gets the page
 * unless it names what MCP speaks, JSON or an event stream: a browser asks for HTML, and the
 * crawler that draws a link's preview asks for anything at all or for nothing, and it needs the
 * page and its metadata as much as the browser does. An MCP client always names its media types,
 * so it is never mistaken for either.
 */
export function wantsHtml(request: Pick<WebRequest, "method" | "headers">): boolean {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return false;
  }
  const accept = (request.headers.get("accept") ?? "").toLowerCase();
  return !accept.includes("text/event-stream") && !accept.includes("application/json");
}

/** How much of an Accept header is read: plenty for any real one. */
const MAX_ACCEPT = 1024;
const MAX_MEDIA_RANGES = 32;

/**
 * True when a request would rather have Markdown than a page (ADR-0189): its Accept header names
 * `text/markdown`, and gives HTML no greater weight where it names that too. No browser names
 * Markdown, so naming it is the sign of a program that reads text, and one that lists both without
 * weights is taken at its word for the first. A wildcard asks for nothing in particular, and a
 * weight of 0 or one that is no number asks for nothing.
 */
export function prefersMarkdown(header: string | null): boolean {
  if (header === null) {
    return false;
  }
  let markdown = 0;
  let html = 0;
  for (const part of header.slice(0, MAX_ACCEPT).split(",").slice(0, MAX_MEDIA_RANGES)) {
    const [type = "", ...parameters] = part.split(";").map((piece) => piece.trim().toLowerCase());
    const q = parameters.find((parameter) => parameter.startsWith("q="));
    const weight = q === undefined ? 1 : Number(q.slice(2));
    if (!Number.isFinite(weight) || weight <= 0 || weight > 1) {
      continue;
    }
    if (type === "text/markdown") {
      markdown = Math.max(markdown, weight);
    } else if (type === "text/html" || type === "application/xhtml+xml") {
      html = Math.max(html, weight);
    }
  }
  return markdown > 0 && markdown >= html;
}

const sha1 = (text: string): string => createHash("sha1").update(text).digest("hex").slice(0, 16);

/** How much of an Accept-Language header is read: plenty for any real one. */
const MAX_ACCEPT_LANGUAGE = 1024;
const MAX_LANGUAGE_RANGES = 32;

/**
 * The language of `available` that an Accept-Language header asks for first: by weight, then in
 * the order written, a tag matching exactly or by its primary subtag (`ko-KR` is `ko`). A range
 * of weight 0, a wildcard and a malformed weight ask for nothing. `undefined` when none of them
 * is available (ADR-0021).
 */
export function negotiateLanguage(
  header: string | null,
  available: readonly string[],
): string | undefined {
  if (header === null) {
    return undefined;
  }
  const ranges = header
    .slice(0, MAX_ACCEPT_LANGUAGE)
    .split(",")
    .slice(0, MAX_LANGUAGE_RANGES)
    .map((part, index) => {
      const [tag = "", ...parameters] = part.split(";").map((piece) => piece.trim());
      const q = parameters.find((parameter) => /^q=/i.test(parameter));
      const weight = q === undefined ? 1 : Number(q.slice(2));
      return { tag: tag.toLowerCase(), weight, index };
    })
    .filter(
      (range) =>
        /^[a-z]{1,8}(-[a-z0-9]{1,8})*$/.test(range.tag) &&
        Number.isFinite(range.weight) &&
        range.weight > 0 &&
        range.weight <= 1,
    )
    .sort((a, b) => b.weight - a.weight || a.index - b.index);
  for (const { tag } of ranges) {
    const primary = tag.split("-")[0];
    const found =
      available.find((code) => code.toLowerCase() === tag) ??
      available.find((code) => code.toLowerCase() === primary);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

interface ByteRange {
  readonly start: number;
  readonly end: number;
}

/**
 * The one range of bytes a request asks for, out of `size`. `undefined` for a header we do not
 * read (several ranges, or something else), which is answered with the whole file as the
 * standard allows; `null` for a range that is well formed but not in the file.
 */
function byteRange(header: string, size: number): ByteRange | null | undefined {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (match === null) {
    return undefined;
  }
  const from = match[1] ?? "";
  const to = match[2] ?? "";
  if (from === "" && to === "") {
    return undefined;
  }
  if (from === "") {
    // The last so many bytes.
    const count = Number(to);
    return count === 0 || size === 0 ? null : { start: Math.max(size - count, 0), end: size - 1 };
  }
  const start = Number(from);
  const end = to === "" ? size - 1 : Math.min(Number(to), size - 1);
  return start >= size || start > end ? null : { start, end };
}

const isNotModified = (request: WebRequest, etag: string): boolean =>
  (request.headers.get("if-none-match") ?? "")
    .split(",")
    .some((candidate) => candidate.trim() === etag);

/**
 * Bytes held in memory, answered like a file: conditional on the ETag, in byte ranges (a phone
 * plays a video by asking for pieces of it), and without a body for HEAD.
 */
export function bytesResponse(
  request: WebRequest,
  body: {
    readonly bytes: Uint8Array;
    readonly contentType: string;
    readonly etag: string;
    readonly cacheControl: string;
  },
): Response {
  const size = body.bytes.byteLength;
  const headers: Record<string, string> = {
    "content-type": body.contentType,
    "cache-control": body.cacheControl,
    etag: body.etag,
    "accept-ranges": "bytes",
    "x-content-type-options": "nosniff",
  };
  if (isNotModified(request, body.etag)) {
    return new Response(null, { status: 304, headers });
  }
  const asked = request.headers.get("range");
  const ifRange = request.headers.get("if-range");
  const range =
    asked === null || (ifRange !== null && ifRange.trim() !== body.etag)
      ? undefined
      : byteRange(asked, size);
  if (range === null) {
    return new Response(null, {
      status: 416,
      headers: { ...headers, "content-range": `bytes */${size}` },
    });
  }
  const start = range?.start ?? 0;
  const end = range?.end ?? size - 1;
  const status = range === undefined ? 200 : 206;
  headers["content-length"] = String(size === 0 ? 0 : end - start + 1);
  if (range !== undefined) {
    headers["content-range"] = `bytes ${start}-${end}/${size}`;
  }
  if (request.method === "HEAD" || size === 0) {
    return new Response(null, { status, headers });
  }
  // A copy: the response owns what it sends, whatever buffer the bytes came out of.
  return new Response(new Uint8Array(body.bytes.subarray(start, end + 1)), { status, headers });
}

const escapeXml = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

async function listFiles(root: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (directory: string, prefix: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        await walk(join(directory, entry.name), relative);
      } else if (entry.isFile()) {
        // Links are not followed: what is served is what is in the directory.
        found.push(relative);
        if (found.length > MAX_STATIC_FILES) {
          throw new WebBundleError(`more than ${MAX_STATIC_FILES} files in the web root`);
        }
      }
    }
  };
  await walk(root, "");
  return found;
}

async function loadRenderModule(root: string, file: string): Promise<RenderModule> {
  let loaded: unknown;
  try {
    loaded = await import(pathToFileURL(join(root, ...file.split("/"))).href);
  } catch (error) {
    throw new WebBundleError(
      `the manifest names ${file} as the render module, which cannot be loaded`,
      {
        cause: error,
      },
    );
  }
  if (
    typeof loaded !== "object" ||
    loaded === null ||
    !("renderAddressPage" in loaded) ||
    typeof loaded.renderAddressPage !== "function"
  ) {
    throw new WebBundleError(`${file} does not export renderAddressPage`);
  }
  return loaded as RenderModule;
}

/**
 * Reads a web build from disk, once. Pages are kept in memory because the public origin is
 * written into them per request; files are streamed from disk. Throws when the directory is
 * not a web build. The web root is code as much as content: the render module in it runs in
 * this process, so only ever point the server at a build you made.
 */
export async function loadWebBundle(
  root: string,
  options: { readonly publicUrl: string | undefined; readonly tags?: PageTags },
): Promise<WebBundle> {
  const tags = headTags(options.tags ?? {});
  const PAGE_HEADERS = pageHeaders(options.tags ?? {}, tags.inlineScripts);
  const analytics = options.tags?.googleAnalyticsId !== undefined;
  const consentRegions = options.tags?.analyticsConsentRegions ?? DEFAULT_CONSENT_REGIONS;
  // What the pages are told of the deployment (ADR-0075); where that differs from what the
  // build assumed, every page that depends on it is rendered rather than served prerendered.
  const features: RenderFeatures = {
    landingSections: options.tags?.landingSections,
    search: options.tags?.search,
    consoleUrl: options.tags?.consoleUrl,
    gitHost: options.tags?.gitHost,
    packs: options.tags?.packs,
    cliInstall: options.tags?.cliInstall,
  };
  const customized =
    features.landingSections !== undefined ||
    features.search === false ||
    features.consoleUrl !== undefined ||
    features.gitHost === false ||
    features.packs !== undefined ||
    features.cliInstall !== undefined;
  let manifest: z.infer<typeof manifestSchema>;
  try {
    manifest = manifestSchema.parse(JSON.parse(await readFile(join(root, MANIFEST_FILE), "utf8")));
  } catch (error) {
    throw new WebBundleError(`${MANIFEST_FILE} in the web root is missing or not a manifest`, {
      cause: error,
    });
  }
  const { defaultLanguage, languages, languageParam, originPlaceholder } = manifest;
  const hostPlaceholder = originPlaceholder.replace(/^https?:\/\//, "");
  for (const files of [manifest.shell, manifest.notFound, ...manifest.routes.map((r) => r.files)]) {
    if (files[defaultLanguage] === undefined) {
      throw new WebBundleError("a page in the manifest has no file for the default language");
    }
  }
  const paths = new Set(manifest.routes.map((route) => route.path));
  for (const route of manifest.routes) {
    if (route.alternates?.some((code) => route.files[code] === undefined) === true) {
      throw new WebBundleError(`${route.path} is listed in a language it has no file for`);
    }
    for (const named of [route.markdown, route.canonical]) {
      if (named !== undefined && !paths.has(named)) {
        throw new WebBundleError(`${route.path} names ${named}, which is no route of the manifest`);
      }
    }
  }

  /** Page files of the manifest, as text with placeholders, and with the operator's tags. */
  const pages = new Map<string, string>();
  const pageOf = async (file: string): Promise<string> => {
    let found = pages.get(file);
    if (found === undefined) {
      try {
        found = await readFile(join(root, ...file.split("/")), "utf8");
      } catch (error) {
        throw new WebBundleError(`the manifest names ${file}, which cannot be read`, {
          cause: error,
        });
      }
      if (tags.html !== "" && file.endsWith(".html")) {
        const opened = HEAD_OPEN.exec(found);
        if (opened === null) {
          throw new WebBundleError(`${file} has no head element to put the tags in`);
        }
        const at = opened.index + opened[0].length;
        found = `${found.slice(0, at)}\n${tags.html}${found.slice(at)}`;
      }
      pages.set(file, found);
    }
    return found;
  };
  for (const files of [manifest.shell, manifest.notFound, ...manifest.routes.map((r) => r.files)]) {
    for (const file of Object.values(files)) {
      await pageOf(file);
    }
  }

  let renderer: { readonly module: RenderModule; readonly template: string } | undefined;
  if (manifest.render !== undefined && manifest.template !== undefined) {
    renderer = {
      module: await loadRenderModule(root, manifest.render),
      template: await pageOf(manifest.template),
    };
  } else if (manifest.render !== undefined || manifest.template !== undefined) {
    throw new WebBundleError(
      "the manifest names a render module without a template, or the reverse",
    );
  }
  const renderDirectory = manifest.render?.split("/").slice(0, -1).join("/");

  // Everything else in the directory is a static file, except what only the manifest may serve:
  // a page under its file name would be a second URL for the same content, and the render
  // module is for this process, not for browsers.
  const statics = new Map<string, StaticFile>();
  for (const relative of await listFiles(root)) {
    if (
      relative === MANIFEST_FILE ||
      pages.has(relative) ||
      relative.endsWith(".html") ||
      (renderDirectory !== undefined &&
        renderDirectory !== "" &&
        relative.startsWith(`${renderDirectory}/`))
    ) {
      continue;
    }
    const file = join(root, ...relative.split("/"));
    const info = await stat(file);
    statics.set(`/${relative}`, {
      file,
      size: info.size,
      etag: `W/"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`,
      contentType: CONTENT_TYPES[extname(relative).toLowerCase()] ?? "application/octet-stream",
      // Bundler output carries a content hash in its name and never changes.
      cacheControl: relative.startsWith("assets/")
        ? "public, max-age=31536000, immutable"
        : "public, max-age=3600",
    });
  }

  const routes = new Map(manifest.routes.map((route) => [route.path, route]));
  const fonts = [...statics.entries()]
    .filter(([path]) => path.startsWith(`/${FONTS_DIRECTORY}`) && /\.(?:ttf|otf)$/i.test(path))
    .map(([, found]) => found.file);
  const originOf = (request: WebRequest): string => options.publicUrl ?? request.url.origin;
  /**
   * The language of a page: the one the parameter names, when the build has it; else the one the
   * request asks for; else the default (ADR-0021). Only the first is the same for every request.
   */
  const languageOf = (
    request: WebRequest,
  ): { readonly language: string; readonly forced: boolean } => {
    const asked = request.url.searchParams.get(languageParam);
    if (asked !== null && languages.includes(asked)) {
      return { language: asked, forced: true };
    }
    return {
      language:
        negotiateLanguage(request.headers.get("accept-language"), languages) ?? defaultLanguage,
      forced: false,
    };
  };
  /** A response that depends on Accept-Language says so, next to whatever else it varies on. */
  const varyOn = (forced: boolean, also: string | undefined): Record<string, string> => {
    const on = [...(also === undefined ? [] : [also]), ...(forced ? [] : ["accept-language"])];
    return on.length === 0 ? {} : { vary: on.join(", ") };
  };
  const notModified = isNotModified;
  const withOrigin = (text: string, origin: string): string =>
    text
      .replaceAll(originPlaceholder, origin)
      .replaceAll(hostPlaceholder, origin.replace(/^https?:\/\//, ""));

  const text = (
    request: WebRequest,
    body: string,
    headers: Record<string, string>,
    status = 200,
  ): Response => {
    const etag = `W/"${sha1(body)}"`;
    const all = { ...headers, etag, "x-content-type-options": "nosniff" };
    if (status === 200 && notModified(request, etag)) {
      return new Response(null, { status: 304, headers: all });
    }
    return new Response(request.method === "HEAD" ? null : body, { status, headers: all });
  };

  const html = (
    request: WebRequest,
    body: string,
    language: string,
    status: number,
    extra: Record<string, string> = {},
  ): Response => {
    // The links to the terms and the privacy policy follow what exists right now: a page written
    // into the deployment, on this origin, else the configured URL.
    const written = (kind: LegalDocumentKind): string | undefined =>
      request.legal?.includes(kind) === true
        ? `${originOf(request)}${LEGAL_PAGE_PATHS[kind]}`
        : undefined;
    // What the page does about analytics for this visitor, written before the bootstrap that
    // reads it: asks where the visitor's region wants consent first, and where the visitor
    // could not be placed; runs elsewhere (ADR-0051).
    const consent = analytics
      ? `<meta name="${ANALYTICS_META_NAME}" content="${asksConsent(consentRegions, request.country) ? "ask" : "run"}">`
      : "";
    return text(
      request,
      beforeHeadClose(
        afterHeadOpen(body, consent),
        legalTags(
          written("terms") ?? options.tags?.termsUrl,
          written("privacy") ?? options.tags?.privacyUrl,
        ),
      ),
      {
        "content-type": HTML,
        "content-language": language,
        // One URL, one representation: a cache may keep it, but has to ask whether it changed.
        "cache-control": "public, max-age=0, must-revalidate",
        ...PAGE_HEADERS,
        ...extra,
      },
      status,
    );
  };

  const page = (
    request: WebRequest,
    files: Record<string, string>,
    contentType: string,
    status = 200,
    extra: Record<string, string> = {},
  ): Response => {
    const { language: chosen, forced } = languageOf(request);
    const found = pages.get(files[chosen] ?? files[defaultLanguage] ?? "");
    if (found === undefined) {
      throw new WebBundleError("a page of the manifest was not loaded");
    }
    const body = withOrigin(found, originOf(request));
    const language = files[chosen] === undefined ? defaultLanguage : chosen;
    const vary = varyOn(forced, extra.vary);
    if (contentType === HTML) {
      return html(request, body, language, status, { ...extra, ...vary });
    }
    return text(
      request,
      body,
      {
        "content-type": contentType,
        "content-language": language,
        "cache-control": "public, max-age=0, must-revalidate",
        ...extra,
        ...vary,
      },
      status,
    );
  };

  const urlIn = (origin: string, path: string, code: string): string =>
    code === defaultLanguage
      ? `${origin}${path}`
      : `${origin}${path}?${languageParam}=${encodeURIComponent(code)}`;

  const sitemapEntry = (origin: string, path: string, available: readonly string[]): string[] => {
    const alternates = [
      ...available.map((code) => [code, urlIn(origin, path, code)] as const),
      ["x-default", urlIn(origin, path, defaultLanguage)] as const,
    ]
      .map(
        ([code, href]) =>
          `    <xhtml:link rel="alternate" hreflang="${escapeXml(code)}" href="${escapeXml(href)}"/>`,
      )
      .join("\n");
    return available.map(
      (code) =>
        `  <url>\n    <loc>${escapeXml(urlIn(origin, path, code))}</loc>\n${alternates}\n  </url>`,
    );
  };

  const sitemap = (
    request: WebRequest,
    addresses: readonly string[],
    pages: readonly string[] = [],
    options: { readonly without?: readonly string[] } = {},
  ): Response => {
    const origin = originOf(request);
    const without = options.without ?? [];
    const entries = [
      ...manifest.routes
        .filter((route) => route.indexable && !without.includes(route.path))
        .flatMap((route) =>
          sitemapEntry(
            origin,
            route.path,
            route.alternates ?? languages.filter((code) => route.files[code] !== undefined),
          ),
        ),
      ...pages.flatMap((path) => sitemapEntry(origin, path, languages)),
      ...addresses.flatMap((address) => sitemapEntry(origin, address, languages)),
    ];
    return text(
      request,
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${entries.join("\n")}\n</urlset>\n`,
      { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=3600" },
    );
  };

  const robots = (request: WebRequest): Response =>
    text(
      request,
      `User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${originOf(request)}/sitemap.xml\n`,
      { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" },
    );

  // Files answer byte ranges: a phone plays a video by asking for pieces of it, and some will
  // not play at all from a server that only ever sends the whole file.
  const file = (request: WebRequest, found: StaticFile): Response => {
    const headers: Record<string, string> = {
      "content-type": found.contentType,
      "cache-control": found.cacheControl,
      etag: found.etag,
      "accept-ranges": "bytes",
      "x-content-type-options": "nosniff",
    };
    if (notModified(request, found.etag)) {
      return new Response(null, { status: 304, headers });
    }
    // A range is only honored for the file the client has a piece of; else it gets the whole.
    const asked = request.headers.get("range");
    const ifRange = request.headers.get("if-range");
    const range =
      asked === null || (ifRange !== null && ifRange.trim() !== found.etag)
        ? undefined
        : byteRange(asked, found.size);
    if (range === null) {
      return new Response(null, {
        status: 416,
        headers: { ...headers, "content-range": `bytes */${found.size}` },
      });
    }
    const start = range?.start ?? 0;
    const end = range?.end ?? found.size - 1;
    const status = range === undefined ? 200 : 206;
    headers["content-length"] = String(found.size === 0 ? 0 : end - start + 1);
    if (range !== undefined) {
      headers["content-range"] = `bytes ${start}-${end}/${found.size}`;
    }
    if (request.method === "HEAD") {
      return new Response(null, { status, headers });
    }
    const stream = Readable.toWeb(
      createReadStream(found.file, range === undefined ? {} : { start, end }),
    ) as ReadableStream<Uint8Array>;
    return new Response(stream, { status, headers });
  };

  // On an address the response depends on the Accept header: a page here, MCP otherwise.
  const ADDRESS_HEADERS = { vary: "accept" };

  /**
   * A page the render module renders by its path, with the data the server has for it: the view
   * of an address, the page of an owner, the browse page. `pathname` is the request's unless
   * the page stands for another.
   */
  const renderedPage = (
    request: WebRequest,
    data: AddressData,
    pathname = request.url.pathname,
  ): { readonly body: string; readonly language: string; readonly forced: boolean } | undefined => {
    if (renderer === undefined) {
      return undefined;
    }
    const origin = originOf(request);
    const { language, forced } = languageOf(request);
    const rendered = renderer.module.renderAddressPage(renderer.template, {
      language,
      origin,
      pathname,
      search: request.url.search,
      features,
      data,
    });
    if (typeof rendered !== "object" || rendered === null || typeof rendered.html !== "string") {
      throw new WebBundleError("the render module did not return a page");
    }
    return { body: withOrigin(rendered.html, origin), language, forced };
  };
  /** What a page is rendered at when the URL is nothing: a path no build has a page for. */
  const NOT_FOUND_PATH = "/this-page-does-not-exist";

  return {
    fonts,
    languages,
    siteSocial(request, language) {
      const render = renderer?.module.siteSocialCard;
      if (renderer === undefined || render === undefined || !languages.includes(language)) {
        return undefined;
      }
      const parsed = socialCardSchema.safeParse(
        render.call(renderer.module, language, originOf(request)),
      );
      if (!parsed.success) {
        throw new WebBundleError("the render module did not return a social card");
      }
      return { card: parsed.data, language, forced: true };
    },
    front(request, data, options = {}) {
      // Rendered with what one person may read: private to them, and kept by nobody.
      const keep: Record<string, string> =
        options.forOne === true ? { "cache-control": "private, no-store" } : {};
      const rendered = renderedPage(request, data);
      if (rendered === undefined) {
        return page(request, manifest.shell, HTML, 200, keep);
      }
      return html(request, rendered.body, rendered.language, 200, {
        ...varyOn(rendered.forced, undefined),
        ...keep,
      });
    },
    social(request, data) {
      const render = renderer?.module.socialCard;
      if (renderer === undefined || render === undefined) {
        return undefined;
      }
      const { language, forced } = languageOf(request);
      const parsed = socialCardSchema.safeParse(
        render.call(renderer.module, language, originOf(request), data),
      );
      if (!parsed.success) {
        throw new WebBundleError("the render module did not return a social card");
      }
      return { card: parsed.data, language, forced };
    },
    docsSocial(request, slug) {
      const render = renderer?.module.docsSocialCard;
      if (renderer === undefined || render === undefined) {
        return undefined;
      }
      const { language, forced } = languageOf(request);
      const card = render.call(renderer.module, language, originOf(request), slug);
      if (card === undefined) {
        return undefined;
      }
      const parsed = socialCardSchema.safeParse(card);
      if (!parsed.success) {
        throw new WebBundleError("the render module did not return a social card");
      }
      return { card: parsed.data, language, forced };
    },
    respond(request) {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return undefined;
      }
      const path = request.url.pathname;
      const route = routes.get(path);
      if (route !== undefined) {
        // A page whose text is also served as Markdown answers with that where the request
        // prefers it (ADR-0189), and says either way that the answer depends on what was
        // asked for: the two have different validators, so a cache that asks whether its copy
        // is still good is never told yes for the other form.
        const markdown = route.markdown === undefined ? undefined : routes.get(route.markdown);
        if (markdown !== undefined && prefersMarkdown(request.headers.get("accept"))) {
          return page(request, markdown.files, markdown.contentType ?? HTML, 200, {
            vary: "accept",
          });
        }
        const also: Record<string, string> = {
          ...(markdown === undefined
            ? {}
            : {
                vary: "accept",
                link: `<${originOf(request)}${markdown.path}>; rel="alternate"; type="text/markdown"`,
              }),
          ...(route.canonical === undefined
            ? {}
            : { link: `<${originOf(request)}${route.canonical}>; rel="canonical"` }),
        };
        const render = renderer?.module.renderSitePage;
        if (
          customized &&
          renderer !== undefined &&
          render !== undefined &&
          (route.contentType ?? HTML) === HTML
        ) {
          const origin = originOf(request);
          const { language, forced } = languageOf(request);
          const rendered = render.call(renderer.module, renderer.template, {
            language,
            origin,
            pathname: path,
            search: request.url.search,
            features,
          });
          if (
            typeof rendered !== "object" ||
            rendered === null ||
            typeof rendered.html !== "string"
          ) {
            throw new WebBundleError("the render module did not return a page");
          }
          return html(request, withOrigin(rendered.html, origin), language, 200, {
            ...also,
            ...varyOn(forced, also.vary),
          });
        }
        return page(request, route.files, route.contentType ?? HTML, 200, also);
      }
      // The lookup is by exact URL path in a list made at startup: no path is ever built from
      // what a request says, so there is nothing to traverse.
      const found = statics.get(path);
      if (found !== undefined) {
        return file(request, found);
      }
      return path === "/robots.txt" ? robots(request) : undefined;
    },
    address(request, data, status = 200, options = {}) {
      // Rendered with what one person may see: private to them, and kept by nobody.
      const keep: Record<string, string> =
        options.forOne === true ? { "cache-control": "private, no-store" } : {};
      const rendered = renderedPage(request, data);
      if (rendered === undefined) {
        return page(request, manifest.shell, HTML, status, { ...ADDRESS_HEADERS, ...keep });
      }
      return html(request, rendered.body, rendered.language, status, {
        ...varyOn(rendered.forced, ADDRESS_HEADERS.vary),
        ...keep,
      });
    },
    view(request) {
      // The module renders whatever page the path names; without data it is the page's frame,
      // its head, and the place the browser fills in.
      const rendered = renderedPage(request, {});
      if (rendered === undefined) {
        return page(request, manifest.shell, HTML);
      }
      return html(
        request,
        rendered.body,
        rendered.language,
        200,
        varyOn(rendered.forced, undefined),
      );
    },
    landing(request, showcase) {
      const render = renderer?.module.renderLandingPage;
      if (renderer === undefined || render === undefined) {
        return undefined;
      }
      const origin = originOf(request);
      const { language, forced } = languageOf(request);
      const rendered = render.call(renderer.module, renderer.template, {
        language,
        origin,
        pathname: request.url.pathname,
        search: request.url.search,
        features,
        data: showcase === undefined ? {} : { showcase },
      });
      if (typeof rendered !== "object" || rendered === null || typeof rendered.html !== "string") {
        throw new WebBundleError("the render module did not return a front page");
      }
      return html(
        request,
        withOrigin(rendered.html, origin),
        language,
        200,
        varyOn(forced, undefined),
      );
    },
    search(request, data, status = 200, extra = {}) {
      const render = renderer?.module.renderSearchPage;
      if (renderer === undefined || render === undefined) {
        return page(request, manifest.shell, HTML, status, extra);
      }
      const origin = originOf(request);
      const { language, forced } = languageOf(request);
      const rendered = render.call(renderer.module, renderer.template, {
        language,
        origin,
        pathname: request.url.pathname,
        search: request.url.search,
        features,
        data,
      });
      if (typeof rendered !== "object" || rendered === null || typeof rendered.html !== "string") {
        throw new WebBundleError("the render module did not return a search page");
      }
      return html(request, withOrigin(rendered.html, origin), language, status, {
        ...varyOn(forced, undefined),
        ...extra,
      });
    },
    legal(request, kind, data, status = 200) {
      const render = renderer?.module.renderLegalPage;
      if (renderer === undefined || render === undefined) {
        return page(request, manifest.shell, HTML, status);
      }
      const origin = originOf(request);
      const { language, forced } = languageOf(request);
      const rendered = render.call(renderer.module, renderer.template, {
        language,
        origin,
        pathname: request.url.pathname,
        search: request.url.search,
        features,
        data: { legal: data },
      });
      if (typeof rendered !== "object" || rendered === null || typeof rendered.html !== "string") {
        throw new WebBundleError(`the render module did not return the ${kind} page`);
      }
      return html(
        request,
        withOrigin(rendered.html, origin),
        language,
        status,
        varyOn(forced, undefined),
      );
    },
    llmsTxt(request, showcase) {
      const render = renderer?.module.renderLlmsTxt;
      if (renderer === undefined || render === undefined) {
        return undefined;
      }
      const origin = originOf(request);
      const { language, forced } = languageOf(request);
      const rendered = render.call(renderer.module, language, showcase, features);
      if (typeof rendered !== "string") {
        throw new WebBundleError("the render module did not return llms.txt");
      }
      return text(request, withOrigin(rendered, origin), {
        "content-type": "text/plain; charset=utf-8",
        "content-language": language,
        "cache-control": "public, max-age=0, must-revalidate",
        ...varyOn(forced, undefined),
      });
    },
    sitemap,
    notFound(request) {
      // The prerendered page is the build's own: where the deployment differs from what the
      // build assumed, the frame around "nothing here" is rendered as every other page's is.
      const rendered = customized ? renderedPage(request, {}, NOT_FOUND_PATH) : undefined;
      if (rendered === undefined) {
        return page(request, manifest.notFound, HTML, 404);
      }
      return html(
        request,
        rendered.body,
        rendered.language,
        404,
        varyOn(rendered.forced, undefined),
      );
    },
  };
}
