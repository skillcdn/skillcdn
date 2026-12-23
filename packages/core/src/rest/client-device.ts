import type { SessionDevice } from "./account.js";

// What a browser says it is (ADR-0166), read for the list of a person's sessions: its
// low-entropy client hints where it sends them, else its user agent. Every fact is the
// browser's own word and is shown only to the person the session belongs to; a fact the browser
// does not state, or states in a form known to be frozen, is left out. Nothing here decides
// anything. It is read here, and not in the server, so that a deployment and a program built on
// the published packages read it alike (ADR-0187); the main entry point alone exports it.

/** How many characters of a `user-agent` header are kept. */
export const MAX_USER_AGENT_LENGTH = 512;
/** And of a `sec-ch-ua` and a `sec-ch-ua-platform` header. */
const MAX_BRANDS_LENGTH = 512;
const MAX_PLATFORM_LENGTH = 64;

/** What a browser sent about itself, as it sent it, cut. */
export interface BrowserSaid {
  readonly userAgent: string | undefined;
  /** `sec-ch-ua`: the brands it goes by, each with its major version. */
  readonly brands: string | undefined;
  /** `sec-ch-ua-mobile`. */
  readonly mobile: boolean | undefined;
  /** `sec-ch-ua-platform`. */
  readonly platform: string | undefined;
}

/** What the list of sessions says of a browser; `null` for what it did not state. */
export interface DeviceFacts {
  readonly device: SessionDevice | null;
  readonly browser: string | null;
  readonly browserVersion: string | null;
  readonly platform: string | null;
  readonly platformVersion: string | null;
  readonly model: string | null;
}

const cut = (value: string | undefined, length: number): string | undefined => {
  const text = value?.slice(0, length);
  return text === undefined || text === "" ? undefined : text;
};

/**
 * The part of the web's `Headers` that is read: a header by its name, in lower case here, or
 * `null`. Typed here so that no platform library is needed.
 */
interface RequestHeaders {
  get(name: string): string | null;
}

/**
 * What a request's headers say of the browser, to keep with a session: the web's `Headers` of
 * the request, or anything that answers for a header as it does. The hints are the ones a
 * browser sends unasked; the server asks for no others.
 */
export function browserSaidOf(headers: RequestHeaders): BrowserSaid {
  const mobile = headers.get("sec-ch-ua-mobile")?.trim();
  return {
    userAgent: cut(headers.get("user-agent") ?? undefined, MAX_USER_AGENT_LENGTH),
    brands: cut(headers.get("sec-ch-ua") ?? undefined, MAX_BRANDS_LENGTH),
    mobile: mobile === "?1" ? true : mobile === "?0" ? false : undefined,
    platform: cut(headers.get("sec-ch-ua-platform") ?? undefined, MAX_PLATFORM_LENGTH),
  };
}

/**
 * The brands of `sec-ch-ua` a browser family is known by, in lower case. `HeadlessChrome` is the
 * brand of a Chrome built to run without a window, which is Chrome here as in a user agent.
 */
const BRAND_FAMILIES: ReadonlyMap<string, string> = new Map([
  ["google chrome", "Chrome"],
  ["headlesschrome", "Chrome"],
  ["microsoft edge", "Edge"],
  ["opera", "Opera"],
  ["opera gx", "Opera"],
  ["brave", "Brave"],
  ["samsung internet", "Samsung Internet"],
  ["vivaldi", "Vivaldi"],
  ["whale", "Whale"],
  ["yabrowser", "Yandex Browser"],
  ["chromium", "Chromium"],
]);

/** The platforms `sec-ch-ua-platform` names, in lower case. */
const HINT_PLATFORMS: ReadonlyMap<string, string> = new Map([
  ["windows", "Windows"],
  ["macos", "macOS"],
  ["linux", "Linux"],
  ["android", "Android"],
  ["ios", "iOS"],
  ["chrome os", "ChromeOS"],
  ["chromium os", "ChromeOS"],
]);

/** One brand of the list, `"Name";v="1"`: the name and the version, each a quoted string. */
const BRAND = /"((?:[^"\\]|\\.){0,64})"\s*;\s*v\s*=\s*"((?:[^"\\]|\\.){0,32})"/g;
/**
 * The brand a browser makes up so that nobody reads the list by position: `Not A;Brand`,
 * `Not?A_Brand` and the like.
 */
const MADE_UP_BRAND = /^[^a-z0-9]*not[^a-z0-9]*a[^a-z0-9]*brand[^a-z0-9]*$/i;
/** A brand nobody listed here, shown under its own name when the name is plain. */
const PLAIN_BRAND = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,31}$/;
const MAJOR = /^\d{1,4}/;

const unquoted = (text: string): string => text.replace(/\\(.)/g, "$1");

interface Named {
  readonly name: string;
  readonly version: string | null;
}

/** The browser a list of brands names: the first that is neither made up nor the engine. */
function browserOfBrands(brands: string | undefined): Named | undefined {
  if (brands === undefined) {
    return undefined;
  }
  let engine: Named | undefined;
  for (const match of brands.matchAll(BRAND)) {
    const name = unquoted(match[1] ?? "").trim();
    if (name === "" || MADE_UP_BRAND.test(name)) {
      continue;
    }
    const version = MAJOR.exec(unquoted(match[2] ?? ""))?.[0] ?? null;
    const family = BRAND_FAMILIES.get(name.toLowerCase());
    if (family === "Chromium") {
      engine ??= { name: family, version };
      continue;
    }
    if (family !== undefined) {
      return { name: family, version };
    }
    if (PLAIN_BRAND.test(name)) {
      return { name, version };
    }
  }
  return engine;
}

/**
 * The tokens of a user agent a browser family is known by, the more specific first. A Chrome
 * that runs without a window says `HeadlessChrome` where the others say `Chrome`, and is Chrome
 * all the same: the list of sessions says what browser it is, not how it is run.
 */
const AGENT_BROWSERS: readonly (readonly [RegExp, string])[] = [
  [/\b(?:Edg|EdgA|EdgiOS)\/(\d{1,4})/, "Edge"],
  [/\b(?:OPR|OPT)\/(\d{1,4})/, "Opera"],
  [/\bSamsungBrowser\/(\d{1,4})/, "Samsung Internet"],
  [/\b(?:Firefox|FxiOS)\/(\d{1,4})/, "Firefox"],
  [/\b(?:Chrome|HeadlessChrome|CriOS)\/(\d{1,4})/, "Chrome"],
];
/** Safari names its version apart from the token every WebKit browser carries. */
const SAFARI = /\bVersion\/(\d{1,4})[\d.]* (?:Mobile\/\S+ )?Safari\//;

function browserOfAgent(agent: string): Named | undefined {
  for (const [pattern, name] of AGENT_BROWSERS) {
    const match = pattern.exec(agent);
    if (match !== null) {
      return { name, version: match[1] ?? null };
    }
  }
  const safari = SAFARI.exec(agent);
  return safari === null ? undefined : { name: "Safari", version: safari[1] ?? null };
}

/** The versions of Windows a user agent still tells apart: later ones all say `10.0`. */
const WINDOWS_VERSIONS: Readonly<Record<string, string>> = {
  "6.1": "7",
  "6.2": "8",
  "6.3": "8.1",
};

interface AgentPlatform {
  readonly name: string;
  readonly version: string | null;
  readonly device: SessionDevice;
  readonly model: string | null;
}

/** What follows the Android version in a user agent and is no model. */
const NOT_A_MODEL = /^(?:K|wv|Mobile|Tablet|[a-z]{2}(?:[-_][A-Za-z]{2})?|rv:.*)$/;
const PLAIN_MODEL = /^[A-Za-z0-9][A-Za-z0-9 ._()+/-]{0,39}$/;

/** The model an Android browser names after its version, where it names one. */
function androidModel(comment: string): string | null {
  const parts = comment.split(";").map((part) => part.trim());
  const at = parts.findIndex((part) => /^Android\b/.test(part));
  const candidate = at < 0 ? undefined : parts[at + 1]?.replace(/ Build\/.*$/, "").trim();
  return candidate === undefined || NOT_A_MODEL.test(candidate) || !PLAIN_MODEL.test(candidate)
    ? null
    : candidate;
}

function platformOfAgent(agent: string): AgentPlatform | undefined {
  // The first comment of a user agent is where a browser says what it runs on.
  const comment = /\(([^)]*)\)/.exec(agent)?.[1] ?? "";
  const apple = /\b(iPhone|iPad|iPod)\b/.exec(comment)?.[1];
  if (apple !== undefined) {
    const version = /\bOS (\d{1,3})_(\d{1,3})/.exec(comment);
    const [major, minor] = [Number(version?.[1]), Number(version?.[2])];
    // From 18.6 on the browser says 18.6 whatever the system is: no version is read from there.
    const stated = version !== null && (major < 18 || (major === 18 && minor < 6));
    return {
      name: "iOS",
      version: stated ? `${major}.${minor}` : null,
      device: apple === "iPad" ? "tablet" : "phone",
      model: null,
    };
  }
  const android = /\bAndroid(?: (\d{1,3}(?:\.\d{1,3}){0,2}))?/.exec(comment);
  if (android !== null) {
    // A browser that says less of itself says `Android 10; K` on every device.
    const reduced = /\bAndroid 10; K$/.test(comment.trim());
    return {
      name: "Android",
      version: reduced ? null : (android[1] ?? null),
      device: /\bMobile\b/.test(agent) ? "phone" : "tablet",
      model: reduced ? null : androidModel(comment),
    };
  }
  const windows = /\bWindows NT (\d{1,2}\.\d)/.exec(comment);
  if (windows !== null || /\bWindows\b/.test(comment)) {
    return {
      name: "Windows",
      version: WINDOWS_VERSIONS[windows?.[1] ?? ""] ?? null,
      device: "desktop",
      model: null,
    };
  }
  // Every Mac says the same version, and a system from the others says none worth a line.
  const name = /\bCrOS\b/.test(comment)
    ? "ChromeOS"
    : /\bMac(?:intosh| OS X)\b/.test(comment)
      ? "macOS"
      : /\b(?:Linux|X11)\b/.test(comment)
        ? "Linux"
        : undefined;
  return name === undefined ? undefined : { name, version: null, device: "desktop", model: null };
}

const DESKTOP_PLATFORMS = new Set(["Windows", "macOS", "Linux", "ChromeOS"]);

/**
 * What a browser is, from what it said of itself: the hints first, since a browser that sends
 * them says less in its user agent, and the user agent for what they leave out. The version of
 * the system and the model of the device are stated by the user agent alone, and are taken only
 * when it names the system the hints name. What `browserSaidOf` kept is cut already; a text from
 * elsewhere is read no further than it would have been kept.
 */
export function deviceFactsOf(said: BrowserSaid): DeviceFacts {
  const agent = said.userAgent?.slice(0, MAX_USER_AGENT_LENGTH) ?? "";
  const browser =
    browserOfBrands(said.brands?.slice(0, MAX_BRANDS_LENGTH)) ?? browserOfAgent(agent);
  const fromAgent = platformOfAgent(agent);
  const stated = said.platform?.slice(0, MAX_PLATFORM_LENGTH);
  const hinted =
    stated === undefined
      ? undefined
      : HINT_PLATFORMS.get(stated.trim().replace(/^"|"$/g, "").toLowerCase());
  const platform = hinted ?? fromAgent?.name ?? null;
  const agrees = fromAgent !== undefined && fromAgent.name === platform;
  // A system of desks is a desktop; elsewhere a browser that asks for the mobile pages is on a
  // phone, and the user agent tells a tablet from one. Past that, nothing says.
  const device: SessionDevice | null =
    platform !== null && DESKTOP_PLATFORMS.has(platform)
      ? "desktop"
      : said.mobile === true
        ? "phone"
        : agrees
          ? fromAgent.device
          : null;
  return {
    device,
    browser: browser?.name ?? null,
    browserVersion: browser?.version ?? null,
    platform,
    platformVersion: agrees ? fromAgent.version : null,
    model: agrees ? fromAgent.model : null,
  };
}
