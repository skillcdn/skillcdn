// The pages of a deployment that the server and the web build agree on: where a search across
// the packs is answered as a page (ADR-0075), and which sections of the front page an operator
// may leave out. The words of every page stay in the web build; this is only what is shared.

import { cutWhole } from "../text-safety.js";

/**
 * Where the pages answer a search across the packs of the deployment: `/search` is the page
 * with the box alone, and `/search/<term>` the results of one term, the term as its one segment.
 * `/search?q=<text>` is answered by a redirect to the page of the term.
 */
export const SEARCH_PAGE_PATH = "/search";

/**
 * The pages a deployment has beside its landing: where a person starts, and where the packs are
 * browsed. A deployment without a landing has neither: its front page is the browse page, and
 * both lead there (ADR-0168).
 */
export const START_PAGE_PATH = "/start";
export const EXPLORE_PAGE_PATH = "/explore";

/** The query parameter a search box submits, which the server turns into the page of the term. */
export const SEARCH_QUERY_PARAM = "q";

/**
 * The longest term a results page is made for, in UTF-16 code units; what is longer is cut to
 * it, or a unit shorter where the limit would part the two halves of a character.
 */
export const MAX_SEARCH_TERM_LENGTH = 120;

/**
 * A term as every spelling of it is written: trimmed, its runs of whitespace one space, control
 * characters out, cut to the limit between two whole characters, so that its path can always be
 * written. Empty for nothing to search. Case is kept: the search reads words without it, and the
 * page shows the term as it was typed.
 */
export function normalizeSearchTerm(text: string): string {
  const flat = text
    .replace(/\p{Cc}/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cutWhole(flat, MAX_SEARCH_TERM_LENGTH).trim();
}

/** The path of the results page of a term, `/search/<term>`; the page of the box alone for none. */
export function searchPagePath(term: string): string {
  const normalized = normalizeSearchTerm(term);
  return normalized === ""
    ? SEARCH_PAGE_PATH
    : `${SEARCH_PAGE_PATH}/${encodeURIComponent(normalized)}`;
}

/**
 * The term a path names: the decoded segment of `/search/<term>`, `""` for `/search`, and
 * `undefined` for a path that is neither, or a segment that is not percent-encoded text. What
 * it answers is as written, not normalized: the server compares the two to decide on a redirect.
 */
export function searchTermOfPath(pathname: string): string | undefined {
  if (pathname === SEARCH_PAGE_PATH) {
    return "";
  }
  if (!pathname.startsWith(`${SEARCH_PAGE_PATH}/`)) {
    return undefined;
  }
  const segment = pathname.slice(SEARCH_PAGE_PATH.length + 1);
  if (segment === "" || segment.includes("/")) {
    return undefined;
  }
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
}

/**
 * The sections of the front page after its first screen, in the order the page shows them
 * (ADR-0129): what the skills make and the board they are worked on, then the packs, where the
 * search box stands, then the ways to start. An operator lists the ones a deployment shows
 * (`LANDING_SECTIONS` in the environment); the first screen, with what the page promises and the
 * way to start, is there wherever one of them is, and a deployment that shows none has no
 * landing (ADR-0168).
 */
export const LANDING_SECTIONS = [
  "agents",
  "organizations",
  "showcase",
  "console",
  "packs",
  "steps",
  "builders",
  "faq",
  "cta",
] as const;
export type LandingSection = (typeof LANDING_SECTIONS)[number];

export function isLandingSection(value: string): value is LandingSection {
  return (LANDING_SECTIONS as readonly string[]).includes(value);
}

/**
 * The sections a comma-separated list names, in the page's own order, each once; `undefined`
 * when the list names something that is no section. An empty list is a deployment without a
 * landing, whose front page is the browse page (ADR-0168).
 */
export function parseLandingSections(text: string): readonly LandingSection[] | undefined {
  const named = text
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "");
  if (!named.every(isLandingSection)) {
    return undefined;
  }
  return LANDING_SECTIONS.filter((section) => named.includes(section));
}

/**
 * How the server tells the pages what this deployment has, in the head of every page: the
 * sections of the front page, as a comma-separated list, whether the search across packs is
 * there, where the console its builders work on is, when there is one (ADR-0047), that it has
 * no git host (`none`), who reads the packs of its own directory, when it has one
 * (`public` or `token`, ADR-0168), and the line that installs the `skillcdn` command there,
 * where it is not the registry's (ADR-0191). The pages take the defaults where a tag is missing:
 * every section, the search, no console, a git host, no directory of packs, and the line that
 * installs the command from the public registry.
 */
export const FEATURE_META_NAMES = {
  landingSections: "skillcdn-landing",
  search: "skillcdn-search",
  console: "skillcdn-console",
  gitHosts: "skillcdn-git-hosts",
  packs: "skillcdn-packs",
  cliInstall: "skillcdn-cli-install",
} as const;
