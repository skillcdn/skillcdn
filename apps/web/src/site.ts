import { AUTH_META_NAME, LOCAL_HOST_KEY, REFERENCE_REPOSITORY_ADDRESS } from "@skillcdn/core";
import type { Language } from "./i18n/languages.js";
import { ORIGIN_META_NAME, ORIGIN_PLACEHOLDER, REPOSITORY_URL } from "./site-constants.js";

// Facts about the site that are not copy: where things link to, and how the public origin
// travels from the server into the page. The constants the build tooling reads as well live in
// site-constants.ts and are passed through here.

export { ORIGIN_META_NAME, ORIGIN_PLACEHOLDER, REPOSITORY_URL };

/**
 * The reference console (ADR-0047): a pack of its own, which an agent connected to it follows to
 * set a console up and run one. The start page gives its address to connect, and the front page
 * links its page.
 */
export const CONSOLE_PACK_ADDRESS = "/gh/skillcdn/console";

/**
 * The documentation as a pack: this repository, which its own manifest makes one. An agent that
 * connects it searches the documentation by section and reads the section it needs. A
 * deployment serves it from the git host, as it serves any repository, so the pages name it
 * only where there is one.
 */
export const DOCS_PACK_ADDRESS = "/gh/skillcdn/skillcdn";

/**
 * Where the front page and the start page send whoever asks to be a builder: the community's
 * chat, which opens on the channel of the beta's waitlist. The pages take nothing down
 * themselves; what an applicant writes is written there.
 */
export const BUILDERS_URL = "https://discord.gg/uJ5BQ89pqD";

/** The chats whose mark and colour a link into them carries, by the hosts their links have. */
const CHATS = { "discord.gg": "discord", "discord.com": "discord" } as const;

/** The chat an address leads into, where it is one the pages have the mark of. */
export function chatAt(address: string): (typeof CHATS)[keyof typeof CHATS] | undefined {
  const { protocol, hostname } = new URL(address);
  return protocol === "https:" && Object.hasOwn(CHATS, hostname)
    ? CHATS[hostname as keyof typeof CHATS]
    : undefined;
}

/** The project's organization on the git host, and the one where builders work in the open. */
export const ORGANIZATION_URL = "https://github.com/skillcdn";
export const BUILDERS_ORGANIZATION_URL = "https://github.com/skillcdn-builders";

export const LINKS = {
  repository: REPOSITORY_URL,
  license: `${REPOSITORY_URL}/blob/main/LICENSE`,
  support: `${REPOSITORY_URL}/blob/main/SUPPORT.md`,
  builders: BUILDERS_URL,
  organization: ORGANIZATION_URL,
  buildersOrganization: BUILDERS_ORGANIZATION_URL,
} as const;

/** A file of the build's own showcase: one for every language, or one cut per language. */
export type LocalizedPath = string | Readonly<Record<Language, string>>;

/** The path of such a file in a language. */
export function localizedPath(path: LocalizedPath, language: Language): string {
  return typeof path === "string" ? path : path[language];
}

/**
 * The media of the build's own showcase (ADR-0028), which the front page leads with until the
 * operator writes a showcase of its own through the admin API. Each is a real result of a skill
 * of the reference pack, made by an agent from one sentence and bundled with the site: a poster
 * of it, the result itself to open and what it is, a clip where the result is one with the same
 * clip as an animated image for a browser that will not play it, and the address of the skill
 * it came from, with the pixel size of the poster and the clip. A result with words in it may be
 * cut per language, and the page then shows the cut of its own. Only results about fictional
 * subjects are bundled, since the repository and the image are public; a result that shows a
 * real company's product or pictures is an entry the operator writes. The words are in the
 * language packs (`showcase.ts` puts the two together).
 */
export const DEFAULT_SHOWCASE_MEDIA = {
  entries: {
    ad: {
      width: 720,
      height: 1280,
      poster: "/showcase/fruitpop-ad.webp",
      clip: "/showcase/fruitpop-ad.mp4",
      animation: "/showcase/fruitpop-ad-animated.avif",
      link: "/showcase/fruitpop-ad.mp4",
      linkType: "video/mp4",
      durationMs: 15_000,
      published: "2026-10-29",
      address: `${REFERENCE_REPOSITORY_ADDRESS}/marketing/skills/higgsfield-shorts-ad`,
    },
    deck: {
      width: 1440,
      height: 810,
      poster: "/showcase/pitch-deck.webp",
      clip: "/showcase/pitch-deck.mp4",
      animation: "/showcase/pitch-deck-animated.avif",
      link: "/showcase/pitch-deck.pdf",
      linkType: "application/pdf",
      durationMs: 17_700,
      published: "2026-10-29",
      address: `${REFERENCE_REPOSITORY_ADDRESS}/design/skills/html-deck-from-outline`,
    },
    site: {
      width: 1440,
      height: 900,
      poster: "/showcase/bakery-site.webp",
      clip: "/showcase/bakery-site.mp4",
      animation: "/showcase/bakery-site-animated.avif",
      link: "/showcase/bakery-site-page.webp",
      linkType: "image/webp",
      durationMs: 13_000,
      published: "2026-10-29",
      address: `${REFERENCE_REPOSITORY_ADDRESS}/engineering/skills/cloudflare-new-app`,
    },
  },
} as const;

export type DefaultShowcaseId = keyof typeof DEFAULT_SHOWCASE_MEDIA.entries;

/**
 * The organizations the front page names beside the showcase until the operator writes a list
 * of their own (ADR-0028): the operator of the reference deployment, whose mark ships with
 * the site with a margin around it, so that it stands the size of the others in a strip.
 */
export const DEFAULT_ORGANIZATIONS = [
  {
    id: "kdxlabs",
    name: "KDX Labs",
    url: "https://kdxlabs.com",
    logo: "/organizations/kdxlabs.png",
  },
] as const;

/**
 * Addresses to try under the field: the reference repository of this project, written in the
 * SkillCDN Format (docs/specs/skill-repo.md) and kept working.
 */
export const EXAMPLE_ADDRESSES = [REFERENCE_REPOSITORY_ADDRESS.replace(/^\/gh\//, "")] as const;

/**
 * The origin to show in URLs a visitor copies. In the browser it comes from the meta tag the
 * server filled in, else from the location. While prerendering it is the placeholder.
 */
export function readOrigin(): string {
  if (typeof document === "undefined") {
    return ORIGIN_PLACEHOLDER;
  }
  const declared = document
    .querySelector(`meta[name="${ORIGIN_META_NAME}"]`)
    ?.getAttribute("content");
  return declared === undefined ||
    declared === null ||
    declared === "" ||
    declared === ORIGIN_PLACEHOLDER
    ? window.location.origin
    : declared;
}

/**
 * The deployment's legal surface, as the server wrote it into the head: its terms and privacy
 * pages as standard link types, and whom to write to about content as one meta. Prerendered
 * pages carry none of it, so it is read after mount and shown only where it is set.
 */
export const LEGAL_TAGS = {
  terms: "terms-of-service",
  privacy: "privacy-policy",
  contact: "skillcdn-contact",
} as const;

export interface LegalLinks {
  readonly termsUrl?: string;
  readonly privacyUrl?: string;
  readonly contactEmail?: string;
}

export function readLegalLinks(): LegalLinks {
  if (typeof document === "undefined") {
    return {};
  }
  const href = (rel: string): string | undefined => {
    const value = document.querySelector(`link[rel="${rel}"]`)?.getAttribute("href");
    return value === null || value === undefined || value === "" ? undefined : value;
  };
  const contact = document
    .querySelector(`meta[name="${LEGAL_TAGS.contact}"]`)
    ?.getAttribute("content");
  return {
    termsUrl: href(LEGAL_TAGS.terms),
    privacyUrl: href(LEGAL_TAGS.privacy),
    contactEmail: contact === null || contact === undefined || contact === "" ? undefined : contact,
  };
}

/** `https://host/path` without the scheme, the way an address is usually written down. */
export function hostOf(origin: string): string {
  return origin.replace(/^https?:\/\//, "");
}

/**
 * How people sign in on this deployment: at a git host, or with an email and a password as the
 * accounts the installation keeps (ADR-0171).
 */
export type SignInWay = "host" | "local";

/**
 * How people sign in on this deployment, as the server wrote it into the head: a meta tag naming
 * the git host they sign in through, or `local`; `undefined` where nobody signs in. Prerendered
 * pages carry none, so it is read after mount. A development server has no server behind its
 * pages to say so, and asks the API instead, as at a git host unless the head says otherwise.
 */
export function readSignIn(): SignInWay | undefined {
  if (typeof document === "undefined") {
    return undefined;
  }
  const declared = document
    .querySelector(`meta[name="${AUTH_META_NAME}"]`)
    ?.getAttribute("content");
  if (declared === null || declared === undefined || declared === "") {
    return import.meta.env.DEV ? "host" : undefined;
  }
  return declared === LOCAL_HOST_KEY ? "local" : "host";
}
