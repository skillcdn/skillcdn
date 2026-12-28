import { createPrivateKey } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  type EmbedLimits,
  GIT_HOST_KEYS,
  type GitHostKey,
  hasForbiddenCodePoint,
  type IndexLimits,
  LANDING_SECTIONS,
  type LandingSection,
  normalizeSearchTerm,
  parseLandingSections,
} from "@skillcdn/core";
import type { KeepBounds } from "@skillcdn/db";
import { readIndexLimits } from "@skillcdn/indexer";
import * as z from "zod";
import {
  browserRulesOf,
  type CorsOrigins,
  parseCorsOrigins,
  parseHostNames,
} from "../http/browser-rules.js";
import { type Cidr, parseCidr } from "../http/client-address.js";
import {
  type ConsentRegions,
  DEFAULT_CONSENT_REGIONS,
  parseConsentRegions,
} from "../http/consent-regions.js";
import {
  MAX_SECURITY_CONTACTS,
  parseSecurityContacts,
  parseSecurityPolicy,
  type SecurityContact,
} from "../http/security-txt.js";
import { parseRateLimits, type RateLimits } from "../limits/limits.js";
import { UNRELEASED_VERSION, VERSION_PATTERN } from "../version.js";

// The only module that reads the environment. Contract: .env.example and deploy/README.md.
// The names it reads are recorded in `surface/environment.txt`, from `environmentSchema`,
// `SECRET_NAMES`, `VERSION_FILE_VARIABLE` and the indexer's `INDEX_LIMIT_VARIABLES`.

/** The variables that may be given as a file instead: `NAME_FILE` names it. */
export const SECRET_NAMES = [
  "DATABASE_URL",
  "GITHUB_TOKEN",
  "ADMIN_TOKEN",
  "USAGE_HASH_SECRET",
  "GITHUB_APP_PRIVATE_KEY",
  "GITHUB_APP_CLIENT_SECRET",
  "GITHUB_APP_WEBHOOK_SECRET",
  "AUTH_SECRET",
  "EMBEDDINGS_KEY",
  "RERANKER_KEY",
] as const;
/** What signing in needs, all of it or none of it. */
const SIGN_IN_NAMES = [
  "GITHUB_APP_ID",
  "GITHUB_APP_PRIVATE_KEY",
  "GITHUB_APP_CLIENT_ID",
  "GITHUB_APP_CLIENT_SECRET",
  "AUTH_SECRET",
] as const;
/** The variable that names the file an image's build wrote its version to (ADR-0134). */
export const VERSION_FILE_VARIABLE = "SERVER_VERSION_FILE";
/** Shorter than this, a token or a secret is guessable enough to be a mistake. */
const MIN_SECRET_LENGTH = 32;
/** How long the line that installs the command may be: a line a person reads and passes on (ADR-0191). */
const MAX_CLI_INSTALL_LENGTH = 200;

const integer = (fallback: number, min: number, max: number) =>
  z.coerce.number().int().min(min).max(max).default(fallback);

const flag = (fallback: boolean) =>
  z
    .enum(["true", "false"])
    .default(fallback ? "true" : "false")
    .transform((value) => value === "true");

/** A number a deployment may leave out, written with digits: an empty value is not zero. */
const decimal = (min: number, max: number) =>
  z
    .string()
    .regex(/^-?\d{1,9}(?:\.\d{1,9})?$/, "must be a number")
    .transform(Number)
    .refine((value) => value >= min && value <= max, `must be between ${min} and ${max}`)
    .optional();

const headerName = (fallback: string) =>
  z
    .string()
    .regex(/^[A-Za-z0-9-]{1,64}$/, "must be a header name")
    .default(fallback)
    .transform((value) => value.toLowerCase());

/** A header name a deployment may leave out. */
const optionalHeaderName = z
  .string()
  .regex(/^[A-Za-z0-9-]{1,64}$/, "must be a header name")
  .optional()
  .transform((value) => value?.toLowerCase());

/** Where analytics ask before they run: `*`, `none` or regions; left out, the default regions. */
const consentRegions = z
  .string()
  .default("")
  .transform((value, context): ConsentRegions => {
    if (value.trim() === "") {
      return DEFAULT_CONSENT_REGIONS;
    }
    const parsed = parseConsentRegions(value);
    if (parsed === undefined) {
      context.addIssue({
        code: "custom",
        message: "must be *, none, or a list of regions such as DE,FR or US-CA",
      });
      return z.NEVER;
    }
    return parsed;
  });

/** A comma-separated list of networks in CIDR notation; a bare address means just that address. */
const cidrList = z
  .string()
  .default("")
  .transform((value, context) => {
    const networks: Cidr[] = [];
    for (const entry of value.split(",").filter((part) => part.trim().length > 0)) {
      const parsed = parseCidr(entry);
      if (parsed === undefined) {
        context.addIssue({
          code: "custom",
          message: "must be a list of addresses or CIDR networks",
        });
        return z.NEVER;
      }
      networks.push(parsed);
    }
    return networks;
  });

/** Which pages of other origins may read the deployment (ADR-0177): `*`, `none` or origins. */
const corsOrigins = z
  .string()
  .optional()
  .transform((value, context): CorsOrigins | undefined => {
    const parsed = value === undefined ? undefined : parseCorsOrigins(value);
    if (value !== undefined && parsed === undefined) {
      context.addIssue({
        code: "custom",
        message:
          "must be *, none, or a list of origins such as https://app.example: a scheme, a host and perhaps a port",
      });
      return z.NEVER;
    }
    return parsed;
  });

/** The host names the deployment answers under beside that of its public URL (ADR-0177). */
const hostNames = z
  .string()
  .optional()
  .transform((value, context): readonly string[] | undefined => {
    const parsed = value === undefined ? undefined : parseHostNames(value);
    if (value !== undefined && parsed === undefined) {
      context.addIssue({
        code: "custom",
        message:
          "must be a list of host names such as packs.example: letters, digits, hyphens and dots, with no scheme and no port",
      });
      return z.NEVER;
    }
    return parsed;
  });

/**
 * What one client may ask in a time (ADR-0165): unset, the defaults; `off`, nothing is limited;
 * else entries of `bucket=count/seconds` or `bucket=off`, each replacing that bucket's default.
 */
const rateLimits = z
  .string()
  .default("")
  .transform((value, context): RateLimits => {
    const parsed = parseRateLimits(value);
    if (!parsed.ok) {
      context.addIssue({ code: "custom", message: parsed.error });
      return z.NEVER;
    }
    return parsed.value;
  });

/** Where a security report goes (RFC 9116): links over TLS or addresses to write to, the preferred first. */
const securityContacts = z
  .string()
  .optional()
  .transform((value, context): readonly string[] | undefined => {
    const parsed = value === undefined ? undefined : parseSecurityContacts(value);
    if (value !== undefined && parsed === undefined) {
      context.addIssue({
        code: "custom",
        message: `must be at most ${MAX_SECURITY_CONTACTS} URIs separated by commas, each beginning with mailto: or https://, such as mailto:security@example.com,https://example.com/security`,
      });
      return z.NEVER;
    }
    return parsed;
  });

/** Where the deployment's policy on security reports is read: one link over TLS. */
const securityPolicy = z
  .string()
  .optional()
  .transform((value, context): string | undefined => {
    const parsed = value === undefined ? undefined : parseSecurityPolicy(value);
    if (value !== undefined && parsed === undefined) {
      context.addIssue({
        code: "custom",
        message: "must be one URI beginning with https://, such as https://example.com/security",
      });
      return z.NEVER;
    }
    return parsed;
  });

/** How long one indexing may take with nothing configured (ADR-0159). */
export const INDEX_TIMEOUT_MS = 600_000;

/**
 * How much text is embedded with nothing configured, of what the operator does not list
 * (ADR-0203), in bytes. Both follow from what an index admits by default (`INDEX_LIMIT_DEFAULTS`
 * of the indexer). Of one repository, a quarter of the bytes an index admits, which is as many
 * files as it admits at four kibibytes each: a pack of documents stays far under it, and a
 * repository that merely holds much text is not embedded whole because one search asked. Of the
 * repositories of one account in a day, the bytes one index admits, four repositories at their
 * bound: an account's packs are embedded on the day they are first read, and no one account has
 * the embedding server for more than that.
 */
export const EMBED_BOUND_DEFAULTS: EmbedLimits = {
  maxBytesPerRepository: 8 * 1024 ** 2,
  maxBytesPerAccountPerDay: 32 * 1024 ** 2,
};
/** The most a bound on what is embedded may be set to: more is no bound, which `0` says. */
const MAX_EMBED_BOUND = 1024 ** 4;

/**
 * How many indexes no ref holds are kept of a repository and of an account with nothing
 * configured (ADR-0199): room for the pinned commits a repository is read at side by side, and
 * few enough that the largest indexes the limits admit leave one repository a tenth, and one
 * account half, of {@link INDEX_CAPACITY_BYTES}.
 */
export const INDEX_KEEP_DEFAULTS: KeepBounds = { perRepository: 10, perAccount: 50 };

/**
 * How much index an installation holds with nothing configured (ADR-0199), in bytes as the
 * indexes count themselves: 4 GiB, some hundred indexes of the largest repositories the limits
 * admit, or thousands of packs. On disk that is about 10 GiB of skills and documents, and some
 * 16 of documents alone, without what is embedded: within a small host's disk.
 */
export const INDEX_CAPACITY_BYTES = 4 * 1024 ** 3;

/** How many social previews one process draws at once with nothing configured (ADR-0157). */
export const SOCIAL_CARD_CONCURRENCY = 2;

/**
 * The search across packs as it runs with nothing configured: on, bounded in time, its answers
 * kept five minutes, eight searches at once per process, and no results page in the sitemap.
 */
export const HUB_DEFAULTS: HubConfig = {
  enabled: true,
  timeoutMs: 2000,
  candidates: 50,
  parts: 200,
  cacheMs: 300_000,
  cacheEntries: 1000,
  concurrency: 8,
  sitemapTerms: [],
};

/** Terms, comma-separated, each written as the search page writes it; the empty ones dropped. */
const searchTerms = z
  .string()
  .default("")
  .transform((value) =>
    [...new Set(value.split(",").map(normalizeSearchTerm))].filter((term) => term !== ""),
  );

/** The sections of the landing, named; unset, every section; `none` for no landing (ADR-0168). */
const landingSections = z
  .string()
  .optional()
  .transform((value, context): readonly LandingSection[] | undefined => {
    if (value === undefined) {
      return undefined;
    }
    const parsed = value.trim() === "none" ? [] : parseLandingSections(value);
    if (parsed === undefined) {
      context.addIssue({
        code: "custom",
        message: `must be none or a list of sections: ${LANDING_SECTIONS.join(", ")}`,
      });
      return z.NEVER;
    }
    return parsed;
  });

const releaseVersion = z
  .string()
  .regex(VERSION_PATTERN, "must be a version such as 1.2.3")
  .default(UNRELEASED_VERSION);

export const environmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("production"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  SERVER_VERSION: releaseVersion,

  HOST: z.string().min(1).default("0.0.0.0"),
  PORT: integer(11188, 1, 65_535),
  SHUTDOWN_GRACE_SECONDS: integer(20, 1, 600),
  HTTP_KEEP_ALIVE_SECONDS: integer(65, 1, 3600),
  HTTP_REQUEST_TIMEOUT_SECONDS: integer(60, 1, 3600),
  ACCESS_LOG: flag(true),

  TRUSTED_PROXIES: cidrList,
  CLIENT_IP_HEADER: headerName("x-forwarded-for"),
  REQUEST_ID_HEADER: headerName("x-request-id"),
  CLIENT_COUNTRY_HEADER: optionalHeaderName,
  CLIENT_REGION_HEADER: optionalHeaderName,
  CLIENT_CITY_HEADER: optionalHeaderName,
  RATE_LIMITS: rateLimits,
  CORS_ORIGINS: corsOrigins,
  ALLOWED_HOSTS: hostNames,

  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, "must be a postgres:// connection string"),
  DATABASE_POOL_MAX: integer(10, 1, 200),

  GIT_HOSTS: z.enum([...GIT_HOST_KEYS, "none"]).default("gh"),
  GITHUB_API_URL: z.url({ protocol: /^https?$/ }).default("https://api.github.com"),
  GITHUB_TOKEN: z.string().min(1).optional(),
  GITHUB_WEB_URL: z
    .url({ protocol: /^https?$/ })
    .transform((value) => new URL(value).origin)
    .optional(),
  GITHUB_APP_ID: z
    .string()
    .regex(/^[A-Za-z0-9._-]{1,64}$/, "must be the app's id or client id")
    .optional(),
  GITHUB_APP_PRIVATE_KEY: z.string().min(1).optional(),
  GITHUB_APP_CLIENT_ID: z
    .string()
    .regex(/^[A-Za-z0-9._-]{1,64}$/, "must be the app's client id")
    .optional(),
  GITHUB_APP_CLIENT_SECRET: z.string().min(1).optional(),
  GITHUB_APP_WEBHOOK_SECRET: z
    .string()
    .min(MIN_SECRET_LENGTH, `must be at least ${MIN_SECRET_LENGTH} characters`)
    .optional(),
  AUTH_SECRET: z
    .string()
    .min(MIN_SECRET_LENGTH, `must be at least ${MIN_SECRET_LENGTH} characters`)
    .optional(),
  LOCAL_ACCOUNTS: flag(false),
  SESSION_TTL_DAYS: integer(30, 1, 365),
  SESSION_HISTORY_DAYS: integer(90, 0, 3650),
  ACCESS_TOKEN_TTL_SECONDS: integer(3600, 60, 86_400),
  REFRESH_TOKEN_TTL_DAYS: integer(30, 1, 365),
  PERMISSION_TTL_SECONDS: integer(60, 0, 3600),

  ADMIN_TOKEN: z
    .string()
    .min(MIN_SECRET_LENGTH, `must be at least ${MIN_SECRET_LENGTH} characters`)
    .optional(),
  ADMIN_PORT: z.coerce.number().int().min(1).max(65_535).optional(),
  AUDIT_RETENTION_DAYS: integer(365, 0, 3650),
  WEB_ROOT: z.string().min(1).optional(),
  SOCIAL_CARD_CONCURRENCY: integer(SOCIAL_CARD_CONCURRENCY, 1, 64),
  PACKS_DIR: z.string().min(1).optional(),
  PACKS_ACCESS: z.enum(["public", "token"]).default("public"),
  PACKS_PUBLISH: z.enum(["off", "on"]).default("off"),
  PACKS_PUBLISH_MAX_BYTES: integer(1024 ** 3, 1024 ** 2, 64 * 1024 ** 3),
  PACKS_PUBLISH_MAX_FILE_BYTES: integer(256 * 1024 ** 2, 1024, 64 * 1024 ** 3),
  PACKS_PUBLISH_MAX_FILES: integer(20_000, 1, 1_000_000),
  PACKS_PUBLISH_KEEP: integer(3, 0, 100),
  PACKS_PUBLISH_TIMEOUT_SECONDS: integer(900, 60, 86_400),
  PACKS_PUBLISH_RECORD_DAYS: integer(365, 0, 3650),
  PUBLIC_URL: z
    .url({ protocol: /^https?$/ })
    .refine((value) => {
      // Checks run even when an earlier one failed. What is not a URL was reported already.
      if (!URL.canParse(value)) {
        return true;
      }
      const url = new URL(value);
      const credentials = url.username !== "" || url.password !== "";
      return url.pathname === "/" && url.search === "" && url.hash === "" && !credentials;
    }, "must be an origin such as https://skills.example.com, without a path")
    .transform((value) => new URL(value).origin)
    .optional(),
  // Answered as it stands, so one line of visible ASCII and no longer than a token is.
  OPENAI_APPS_CHALLENGE: z
    .string()
    .regex(/^[\x21-\x7e]{1,512}$/, "must be the token alone: one line, no spaces")
    .optional(),
  SECURITY_CONTACT: securityContacts,
  SECURITY_POLICY: securityPolicy,
  GOOGLE_SITE_VERIFICATION: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,100}$/, "must be the content of the verification meta tag")
    .optional(),
  GOOGLE_ANALYTICS_ID: z
    .string()
    .regex(/^G-[A-Z0-9]{4,20}$/, "must be a measurement id such as G-XXXXXXXXXX")
    .optional(),
  ANALYTICS_CONSENT_REGIONS: consentRegions,
  TERMS_URL: z.url({ protocol: /^https?$/ }).optional(),
  PRIVACY_URL: z.url({ protocol: /^https?$/ }).optional(),
  CONSOLE_URL: z.url({ protocol: /^https?$/ }).optional(),
  CLI_INSTALL: z
    .string()
    .refine(
      (line) =>
        line.length > 0 &&
        line.length <= MAX_CLI_INSTALL_LENGTH &&
        line === line.trim() &&
        !hasForbiddenCodePoint(line),
      `must be the one line that installs the command: at most ${MAX_CLI_INSTALL_LENGTH} characters, none of them a control character`,
    )
    .optional(),
  CONTACT_EMAIL: z
    .string()
    .regex(/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/, "must be an email address")
    .optional(),

  USAGE_STATS: flag(true),
  USAGE_STATS_FLUSH_SECONDS: integer(15, 1, 3600),
  USAGE_HASH_SECRET: z
    .string()
    .min(MIN_SECRET_LENGTH, `must be at least ${MIN_SECRET_LENGTH} characters`)
    .optional(),

  REPO_TTL_SECONDS: integer(60, 0, 86_400),
  REF_TTL_SECONDS: integer(60, 0, 86_400),

  INDEX_WAIT_MS: integer(20_000, 0, 120_000),
  // 0: this process indexes nothing and serves only what another process has indexed.
  INDEX_CONCURRENCY: integer(2, 0, 64),
  INDEX_LEASE_SECONDS: integer(120, 10, 3600),
  INDEX_TIMEOUT_SECONDS: integer(INDEX_TIMEOUT_MS / 1000, 10, 86_400),
  INDEX_AHEAD: z.enum(["none", "listed", "packs"]).default("listed"),
  INDEX_AHEAD_MINUTES: integer(15, 1, 1440),
  INDEX_AHEAD_LIMIT: integer(50, 1, 1000),
  INDEX_RETENTION_DAYS: integer(30, 0, 3650),
  // How much index is kept (ADR-0199); 0 is no bound.
  INDEX_KEEP_PER_REPOSITORY: integer(INDEX_KEEP_DEFAULTS.perRepository, 0, 100_000),
  INDEX_KEEP_PER_ACCOUNT: integer(INDEX_KEEP_DEFAULTS.perAccount, 0, 1_000_000),
  INDEX_CAPACITY_BYTES: integer(INDEX_CAPACITY_BYTES, 0, 1024 ** 5),

  // The search by meaning (ADR-0064, ADR-0065): the inference servers, each read with its URL.
  EMBEDDINGS_URL: z.url({ protocol: /^https?$/ }).optional(),
  EMBEDDINGS_MODEL: z.string().min(1).max(200).optional(),
  EMBEDDINGS_SCOPE: z.enum(["none", "public", "all"]).optional(),
  // 0: no bound of the deployment's (ADR-0203).
  EMBEDDINGS_MAX_REPOSITORY_BYTES: integer(
    EMBED_BOUND_DEFAULTS.maxBytesPerRepository,
    0,
    MAX_EMBED_BOUND,
  ),
  EMBEDDINGS_MAX_ACCOUNT_DAY_BYTES: integer(
    EMBED_BOUND_DEFAULTS.maxBytesPerAccountPerDay,
    0,
    MAX_EMBED_BOUND,
  ),
  EMBEDDINGS_DIMENSIONS: integer(1024, 32, 4096),
  EMBEDDINGS_QUERY_INSTRUCTION: z
    .string()
    .regex(/^[^\n\r]{1,500}$/, "must be one line of at most 500 characters")
    .optional(),
  EMBEDDINGS_KEY: z.string().min(1).optional(),
  EMBEDDINGS_TIMEOUT_MS: integer(60_000, 1000, 600_000),
  EMBEDDINGS_QUERY_TIMEOUT_MS: integer(5000, 100, 60_000),
  EMBEDDINGS_CONCURRENCY: integer(2, 1, 64),
  EMBEDDINGS_BATCH_TEXTS: integer(16, 1, 256),
  EMBEDDINGS_BATCH_CHARS: integer(32_000, 1000, 1_000_000),
  EMBEDDINGS_TEXT_CHARS: integer(8000, 100, 100_000),
  EMBEDDINGS_TEXT_TOKENS: integer(4096, 64, 100_000),
  EMBEDDINGS_QUERY_TOKENS: integer(128, 16, 100_000),
  // What the model's numbers mean (ADR-0138): no default, since the scale is the model's own.
  EMBEDDINGS_NEAR: decimal(-1, 1),
  EMBEDDINGS_FAR: decimal(-1, 1),
  RERANKER_URL: z.url({ protocol: /^https?$/ }).optional(),
  RERANKER_MODEL: z.string().min(1).max(200).optional(),
  RERANKER_KEY: z.string().min(1).optional(),
  RERANKER_TIMEOUT_MS: integer(5000, 100, 60_000),
  RERANKER_CONCURRENCY: integer(2, 1, 64),
  RERANKER_CANDIDATES: integer(10, 1, 32),
  RERANKER_RELEVANT: decimal(-1000, 1000),
  RERANKER_IRRELEVANT: decimal(-1000, 1000),
  HUB_SEARCH: flag(HUB_DEFAULTS.enabled),
  HUB_SEARCH_TIMEOUT_MS: integer(HUB_DEFAULTS.timeoutMs, 100, 60_000),
  HUB_SEARCH_CANDIDATES: integer(HUB_DEFAULTS.candidates, 5, 200),
  HUB_SEARCH_PARTS: integer(HUB_DEFAULTS.parts, 0, 10_000),
  SEARCH_CACHE_SECONDS: integer(HUB_DEFAULTS.cacheMs / 1000, 0, 86_400),
  SEARCH_CACHE_ENTRIES: integer(HUB_DEFAULTS.cacheEntries, 0, 100_000),
  SEARCH_CONCURRENCY: integer(HUB_DEFAULTS.concurrency, 1, 1000),
  SEARCH_SITEMAP_TERMS: searchTerms,
  LANDING_SECTIONS: landingSections,
});

export interface WebTags {
  /** The content of a `google-site-verification` meta tag. */
  readonly googleSiteVerification: string | undefined;
  /** A Google Analytics measurement id (`G-...`). Set, the pages load the analytics script. */
  readonly googleAnalyticsId: string | undefined;
  /**
   * Where the pages ask the visitor before analytics run (ADR-0051): `*` for everywhere, else
   * regions, an empty list for nowhere. Elsewhere analytics run, and the footer offers to stop them.
   */
  readonly analyticsConsentRegions: ConsentRegions;
  /** Where the deployment's terms of service are; shown only when set (ADR-0026). */
  readonly termsUrl: string | undefined;
  /** Where the deployment's privacy policy is; shown only when set. */
  readonly privacyUrl: string | undefined;
  /** Whom to write to about content, takedown requests included; shown only when set. */
  readonly contactEmail: string | undefined;
  /**
   * The sections the landing shows after its first screen (ADR-0075), in the page's order;
   * unset, every section; none, and there is no landing: the browse page is the front page
   * (ADR-0168). The pages read it from the head of every page.
   */
  readonly landingSections: readonly LandingSection[] | undefined;
  /**
   * Where the console this deployment's builders work on is, when there is one (ADR-0047): the
   * front page links it for the people who have a seat there. Unset, no link.
   */
  readonly consoleUrl: string | undefined;
  /**
   * The line that installs the `skillcdn` command from where this deployment's people can reach
   * (ADR-0191): the pages say it wherever they tell an agent to install the command. Unset, the
   * line that installs it from the public registry.
   */
  readonly cliInstall: string | undefined;
}

export interface AuthConfig {
  /** The app the operator registered at the git host. */
  readonly github: {
    /** The app's id or client id: what the host calls the issuer of the app's tokens. */
    readonly appId: string;
    /** PEM. */
    readonly privateKey: string;
    readonly clientId: string;
    readonly clientSecret: string;
    /** Where people use the host in a browser. Unset: derived from the API URL. */
    readonly webUrl: string | undefined;
    /**
     * What the host signs its deliveries to the app's webhook with. Unset: the deployment
     * receives no events, and what it remembers ends when its time is up.
     */
    readonly webhookSecret: string | undefined;
  };
  /** What stored credentials are encrypted with, and what travels through a browser is sealed with. */
  readonly secret: string;
  /** How long a browser stays signed in without being used. */
  readonly sessionTtlMs: number;
  /** How long a session that ended stays listed as a past sign-in. 0: none is kept. */
  readonly sessionHistoryMs: number;
  readonly accessTokenTtlMs: number;
  /** How long a client can renew its access without the person, counted from its last renewal. */
  readonly refreshTokenTtlMs: number;
  /** How long the git host's answer about what a person can see is believed. */
  readonly permissionTtlMs: number;
}

/** The accounts of the installation (`LOCAL_ACCOUNTS`, ADR-0171), which sign in with an email and a password. */
export interface LocalAccountsConfig {
  /** What the passwords are hashed under, beside their salts. */
  readonly secret: string;
  /** How long a browser stays signed in without being used. */
  readonly sessionTtlMs: number;
  /** How long a session that ended stays listed as a past sign-in. 0: none is kept. */
  readonly sessionHistoryMs: number;
}

/**
 * Which repositories are embedded (ADR-0064, point 4): none, the public ones, or every one the
 * deployment indexes, private ones included, whose text then goes to the embedding server too.
 */
export type EmbeddingScope = "none" | "public" | "all";

/** The embeddings server of the search by meaning (ADR-0064, ADR-0065). */
export interface EmbeddingsConfig {
  /** The endpoint itself, of the common embeddings shape. */
  readonly url: string;
  /** What the request names, and what the vectors are keyed by. */
  readonly model: string;
  /** Which repositories are embedded. `none` embeds nothing, and searches by what was embedded before. */
  readonly scope: EmbeddingScope;
  /**
   * How much text is embedded of a repository the operator does not list, and of the
   * repositories of one account in a day (ADR-0203); a bound left out, as `0` says, is none.
   */
  readonly bounds: Partial<EmbedLimits>;
  /** How many numbers every vector has; a longer vector the model answers is cut to them. */
  readonly dimensions: number;
  /** The one-line task told to the model in front of a query, never of a document. Unset: none. */
  readonly queryInstruction: string | undefined;
  /** Sent as a bearer token when the server wants one. */
  readonly key: string | undefined;
  /** How long a call embedding documents may take once its turn has come, and one embedding a query, its turn included. */
  readonly timeoutMs: number;
  readonly queryTimeoutMs: number;
  /** Calls one process has in flight at once; the rest wait their turn within their timeout. */
  readonly concurrency: number;
  /** How sections are packed into one call: the most texts, and the most characters over them. */
  readonly batchTexts: number;
  readonly batchChars: number;
  /** What a text is cut to before it is embedded. */
  readonly textChars: number;
  /** What a text cut to its characters is cut to again, in estimated tokens (ADR-0105). */
  readonly textTokens: number;
  /** What a query is cut to before it is embedded, in estimated tokens (ADR-0109). */
  readonly queryTokens: number;
  /**
   * The similarity from which a section is near a query, and the one under which a result is far
   * from it, as this model measures (ADR-0138). Unset, the meaning judges neither.
   */
  readonly near: number | undefined;
  readonly far: number | undefined;
}

/** The reranking server of the search by meaning (ADR-0065). */
export interface RerankerConfig {
  /** The endpoint itself, of the common reranking shape. */
  readonly url: string;
  readonly model: string;
  readonly key: string | undefined;
  /** How long a call may take, its turn included: a search waits for it. */
  readonly timeoutMs: number;
  readonly concurrency: number;
  /** How many of the first results of a search are reranked: what one call scores on a CPU in time. */
  readonly candidates: number;
  /**
   * The score from which this reranker finds a result relevant, and the one under which
   * irrelevant, in the scale its server answers in (ADR-0138). Unset, the reranker only orders.
   */
  readonly relevant: number | undefined;
  readonly irrelevant: number | undefined;
}

export interface Config {
  readonly environment: "development" | "test" | "production";
  readonly logLevel: string;
  /**
   * What the deployment was built as, which the server says to whoever asks (ADR-0133): the
   * version the deployment names, else what the build of its image wrote (ADR-0134), else `0.0.0`.
   */
  readonly version: string;
  readonly http: {
    readonly host: string;
    readonly port: number;
    readonly shutdownGraceMs: number;
    /** How long an idle connection is kept open. Must outlast the idle timeout of a proxy in front. */
    readonly keepAliveMs: number;
    /** How long a client may take to send one complete request. */
    readonly requestTimeoutMs: number;
    readonly accessLog: boolean;
    /** Peers whose forwarding headers are believed. Empty: nobody's are. */
    readonly trustedProxies: readonly Cidr[];
    /** Lowercase name of the header in which a trusted proxy passes the client address. */
    readonly clientIpHeader: string;
    /** Lowercase name of the header in which a trusted proxy passes its request id. */
    readonly requestIdHeader: string;
    /**
     * Lowercase name of the header in which a trusted proxy names the visitor's country (ISO
     * 3166-1 alpha-2, or a subdivision as `US-CA`). Unset: no visitor's region is known.
     */
    readonly clientCountryHeader: string | undefined;
    /**
     * Lowercase names of the headers in which a trusted proxy names the visitor's region and
     * city, as text. Unset: neither is known, and a session says the country at most.
     */
    readonly clientRegionHeader: string | undefined;
    readonly clientCityHeader: string | undefined;
    /**
     * Which pages of other origins may read the deployment through a browser (ADR-0177): any,
     * or those of the origins listed, which may be none. Unset, any where there is a git host
     * and none where there is not.
     */
    readonly corsOrigins: CorsOrigins;
    /**
     * The host names the server answers under beside `localhost` and an IP address (ADR-0177):
     * that of the public URL and those of `ALLOWED_HOSTS`. `undefined`, every name is answered:
     * a deployment with a git host that names none.
     */
    readonly hostNames: readonly string[] | undefined;
  };
  /**
   * What each bucket takes from one client in a time (ADR-0165), per process; a bucket that is
   * off is `undefined`.
   */
  readonly rateLimits: RateLimits;
  readonly database: {
    readonly url: string;
    readonly poolMax: number;
  };
  /**
   * The git hosts the deployment reads repositories from (ADR-0168): the one there is, or none,
   * for an installation whose packs are all in a directory of its own. With none, nothing is
   * ever asked of a git host, nobody signs in at one, and `github` below is read by nothing.
   */
  readonly gitHosts: readonly GitHostKey[];
  readonly github: {
    readonly apiUrl: string;
    readonly token: string | undefined;
  };
  /**
   * Signing in through the git host's app, which is what private repositories are served on
   * (docs/specs/permissions.md). Unset: nobody signs in, and only public repositories exist.
   */
  readonly auth: AuthConfig | undefined;
  /**
   * The accounts the installation keeps itself (ADR-0171). Unset: it keeps none. Never together
   * with `auth`: people sign in at a git host or as accounts of the installation, not both.
   */
  readonly accounts: LocalAccountsConfig | undefined;
  readonly web: {
    /** Directory of a web UI build to serve. Left out, there is no UI. */
    readonly root: string | undefined;
    /** The origin visitors use. Unset: the origin of each request. */
    readonly publicUrl: string | undefined;
    /** Tags written into the head of every page, for search consoles and analytics. */
    readonly tags: WebTags;
    /** How many social previews one process draws at once; past that one is refused for now. */
    readonly socialConcurrency: number;
  };
  readonly admin: {
    /** The bearer token of the admin API. Unset, the admin API does not exist. */
    readonly token: string | undefined;
    /**
     * The port of a listener of the admin API's own (ADR-0169), on the host of the other: set,
     * the admin API answers there and the listener everyone reaches holds nothing of it. Unset,
     * it answers on that one listener.
     */
    readonly port: number | undefined;
  };
  /** The audit record (ADR-0170): how long an event is kept; 0 keeps every event. */
  readonly audit: { readonly retentionMs: number };
  /**
   * The token an app directory gave the operator to prove the deployment's hostname with, which
   * the server answers at `/.well-known/openai-apps-challenge` (deploy/README.md, "Listing an
   * address in an app directory"). Unset: nothing is there.
   */
  readonly openaiAppsChallenge: string | undefined;
  /**
   * Where a security report goes, which the server says at `/.well-known/security.txt`
   * (RFC 9116; deploy/README.md, "Operating a public deployment"). Unset: nothing is there.
   */
  readonly securityContact: SecurityContact | undefined;
  readonly stats: {
    /** Count connections, tool calls and skill loads per public repository and day. */
    readonly enabled: boolean;
    /** How often a process writes what it counted. */
    readonly flushMs: number;
    /** What client hashes are keyed from (ADR-0027); unset, each process makes its own. */
    readonly hashSecret: string | undefined;
  };
  readonly mounts: {
    /** How long what the host said about a repository name is trusted. */
    readonly repoTtlMs: number;
    /** How long a moving ref is trusted. */
    readonly refTtlMs: number;
  };
  readonly indexing: {
    /** How long a tool call waits for an index before answering "still indexing". */
    readonly waitMs: number;
    readonly concurrency: number;
    readonly leaseMs: number;
    /**
     * How long one indexing may take before it fails as `indexer.timeout` and is tried again
     * later (ADR-0159); {@link INDEX_TIMEOUT_MS} when left out.
     */
    readonly timeoutMs?: number | undefined;
    readonly limits: IndexLimits;
    /**
     * What the worker indexes ahead of requests (ADR-0085): which repositories it looks at when
     * their time is up, how long that time is, and how many repositories one pass queues.
     */
    readonly ahead: {
      readonly scope: "none" | "listed" | "packs";
      readonly intervalMs: number;
      readonly limit: number;
    };
    /**
     * How long the index of a commit that no ref points at is kept after it was last read
     * (ADR-0086); 0 keeps every index.
     */
    readonly retentionMs: number;
    /**
     * How many indexes no ref holds are kept of one repository and of one account's
     * repositories together, the last read first (ADR-0199); 0 is no bound.
     */
    readonly keep: KeepBounds;
    /**
     * How much index the installation holds before the indexes nobody read for the longest make
     * room for others (ADR-0199), in bytes as the indexes count themselves; 0 is no bound.
     */
    readonly capacityBytes: number;
    /**
     * The lowest version of the reading rules served while a commit's index is rebuilt
     * (ADR-0068): the indexer's floor unless a test says otherwise; no variable sets it.
     */
    readonly minServableIndexVersion?: number | undefined;
  };
  /**
   * The search by meaning, where a deployment turns it on (ADR-0064, ADR-0065): the servers that
   * embed and rerank. Unset, the search is by words alone.
   */
  readonly meaning: {
    readonly embeddings: EmbeddingsConfig | undefined;
    readonly reranker: RerankerConfig | undefined;
  };
  /** The search across every pack the deployment serves (ADR-0070). */
  readonly hub: HubConfig;
  /**
   * The packs the deployment serves from its own filesystem, at `local` addresses (ADR-0071):
   * every directory `<owner>/<name>` under `root`. Unset, such an address is a name that is nothing.
   */
  readonly packs:
    | {
        readonly root: string;
        /**
         * Who reads the packs of the directory (ADR-0088): everyone the deployment serves, or
         * only a request that presents a token the operator made for the pack.
         */
        readonly access: "public" | "token";
        /**
         * Taking packs published to the directory (ADR-0173). Left out, nothing is published
         * here and the routes are not there.
         */
        readonly publish?: PublishConfig | undefined;
      }
    | undefined;
}

/** What a deployment that takes published packs allows of one (ADR-0173). */
export interface PublishConfig {
  /** The most an upload may unpack to, one file of it, and how many files it may hold. */
  readonly maxBytes: number;
  readonly maxFileBytes: number;
  readonly maxFiles: number;
  /** How many trees a pack had before the one in place are kept to go back to. */
  readonly keep: number;
  /** How long an upload may take to arrive. */
  readonly timeoutMs: number;
  /** How long a row of the record is kept; `undefined` keeps every row. */
  readonly recordMs: number | undefined;
}

export interface HubConfig {
  /** Whether the root of the deployment searches across every public pack; off, the route and the server are not there. */
  readonly enabled: boolean;
  /** How long each statement over every pack may take before the database cancels it. */
  readonly timeoutMs: number;
  /** How many entries the words, and the meaning, each bring to the fusion of a search. */
  readonly candidates: number;
  /**
   * How many parts of the packs' documents the search by meaning picks by the vector of each
   * part before it compares their sections (ADR-0092); 0 compares every section of every pack.
   */
  readonly parts: number;
  /**
   * How long the answer to a search is kept (ADR-0075): in this process, and as what the pages
   * and the REST route tell a cache in front of the deployment. 0 keeps nothing.
   */
  readonly cacheMs: number;
  /** How many answers this process keeps at most. */
  readonly cacheEntries: number;
  /** How many searches this process runs at once; past that, one is refused with a retry. */
  readonly concurrency: number;
  /** The terms whose results pages the sitemap lists. */
  readonly sitemapTerms: readonly string[];
}

export class ConfigError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`invalid configuration:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
    this.name = "ConfigError";
    this.problems = problems;
  }
}

type Environment = Readonly<Record<string, string | undefined>>;

/** Resolves `NAME_FILE` into `NAME` so that container secret mounts work. */
function withSecretFiles(
  environment: Environment,
  readFile: (path: string) => string,
  problems: string[],
): Environment {
  const resolved: Record<string, string | undefined> = { ...environment };
  for (const name of SECRET_NAMES) {
    const file = environment[`${name}_FILE`];
    if (file === undefined || file.length === 0) {
      continue;
    }
    if (environment[name] !== undefined && environment[name] !== "") {
      problems.push(`${name} and ${name}_FILE are both set; use one`);
      continue;
    }
    try {
      resolved[name] = readFile(file).trim();
    } catch {
      // The path is operator input and safe to echo; the content never is.
      problems.push(`${name}_FILE: cannot read ${file}`);
    }
  }
  return resolved;
}

/**
 * Takes what the image was built as from the file its build wrote, which the image names in
 * `SERVER_VERSION_FILE` (ADR-0134). A version the deployment names itself is said instead, so
 * the two together are no mistake, unlike a secret and its file.
 */
function withBuiltVersion(
  environment: Environment,
  readFile: (path: string) => string,
  problems: string[],
): Environment {
  const file = environment[VERSION_FILE_VARIABLE];
  const named = environment.SERVER_VERSION;
  if (file === undefined || file === "" || (named !== undefined && named !== "")) {
    return environment;
  }
  try {
    return { ...environment, SERVER_VERSION: readFile(file).trim() };
  } catch {
    problems.push(`${VERSION_FILE_VARIABLE}: cannot read ${file}`);
    return environment;
  }
}

/**
 * What a deployment without a git host (`GIT_HOSTS=none`, ADR-0168) cannot be configured with:
 * its packs are those of its directory, so it needs one; people sign in at a git host and its
 * events come from one, so the app's settings mean nothing; and the landing presents packs read
 * from a git host, so it shows no section of it. The secret is the exception where the
 * installation keeps accounts of its own, whose passwords are hashed under it.
 */
function withoutGitHost(env: z.infer<typeof environmentSchema>, problems: string[]): void {
  if (env.PACKS_DIR === undefined) {
    problems.push(
      "PACKS_DIR: required when GIT_HOSTS is none: without a git host, the packs of a directory are all the deployment serves",
    );
  }
  const app = ([...SIGN_IN_NAMES, "GITHUB_APP_WEBHOOK_SECRET"] as const).filter(
    (name) => env[name] !== undefined && !(name === "AUTH_SECRET" && env.LOCAL_ACCOUNTS),
  );
  if (app.length > 0) {
    problems.push(
      `${app.join(", ")}: cannot be set when GIT_HOSTS is none: people sign in at a git host, and its events come from one`,
    );
  }
  if (env.LANDING_SECTIONS !== undefined && env.LANDING_SECTIONS.length > 0) {
    problems.push(
      "LANDING_SECTIONS: must be none or unset when GIT_HOSTS is none: the landing presents the reference packs, which are read from a git host",
    );
  }
}

/**
 * What the accounts of the installation are configured with (`LOCAL_ACCOUNTS=true`, ADR-0171):
 * the secret their passwords are hashed under, and an origin that does not change with the
 * request, which a sign-in is held to. People then sign in here and not at a git host, so the
 * app's settings mean nothing beside it.
 */
function accountsOf(
  env: z.infer<typeof environmentSchema>,
  gitHost: boolean,
  problems: string[],
): LocalAccountsConfig | undefined {
  if (env.AUTH_SECRET === undefined) {
    problems.push(
      "AUTH_SECRET: required when LOCAL_ACCOUNTS is true: the passwords of the accounts are hashed under it",
    );
  }
  if (env.PUBLIC_URL === undefined) {
    problems.push(
      "PUBLIC_URL: required when LOCAL_ACCOUNTS is true: signing in needs one origin, which does not change with the request",
    );
  }
  // Without a git host the app's settings were refused already, for that reason.
  const app = gitHost
    ? ([...SIGN_IN_NAMES, "GITHUB_APP_WEBHOOK_SECRET"] as const).filter(
        (name) => name !== "AUTH_SECRET" && env[name] !== undefined,
      )
    : [];
  if (app.length > 0) {
    problems.push(
      `LOCAL_ACCOUNTS: cannot be true together with ${app.join(", ")}: people sign in at a git host or as accounts of the installation, not both`,
    );
  }
  return env.AUTH_SECRET === undefined
    ? undefined
    : {
        secret: env.AUTH_SECRET,
        sessionTtlMs: env.SESSION_TTL_DAYS * 86_400_000,
        sessionHistoryMs: env.SESSION_HISTORY_DAYS * 86_400_000,
      };
}

/**
 * What signing in is configured with, or `undefined` when it is not. It takes all of the app's
 * credentials and the secret, and an origin that does not change with the request: the git host
 * sends people back to it, and clients are issued tokens in its name.
 */
function authOf(
  env: z.infer<typeof environmentSchema>,
  problems: string[],
): AuthConfig | undefined {
  const {
    GITHUB_APP_ID: appId,
    GITHUB_APP_PRIVATE_KEY: key,
    GITHUB_APP_CLIENT_ID: clientId,
    GITHUB_APP_CLIENT_SECRET: clientSecret,
    AUTH_SECRET: secret,
  } = env;
  const given = { appId, key, clientId, clientSecret, secret };
  if (Object.values(given).every((value) => value === undefined)) {
    if (env.GITHUB_APP_WEBHOOK_SECRET !== undefined) {
      problems.push(
        `GITHUB_APP_WEBHOOK_SECRET: belongs to the app, and is read only with ${SIGN_IN_NAMES.join(", ")}`,
      );
    }
    return undefined;
  }
  if (
    appId === undefined ||
    key === undefined ||
    clientId === undefined ||
    clientSecret === undefined ||
    secret === undefined
  ) {
    const missing = SIGN_IN_NAMES.filter((name) => env[name] === undefined);
    problems.push(`${missing.join(", ")}: required once any of ${SIGN_IN_NAMES.join(", ")} is set`);
    return undefined;
  }
  if (env.PUBLIC_URL === undefined) {
    problems.push("PUBLIC_URL: required for signing in, which needs one origin to come back to");
  }
  // A key in a variable is often written on one line, with the line breaks spelled out.
  const privateKey = key.replaceAll("\\n", "\n");
  try {
    createPrivateKey(privateKey);
  } catch {
    problems.push("GITHUB_APP_PRIVATE_KEY: must be a private key in PEM format");
  }
  return {
    github: {
      appId,
      privateKey,
      clientId,
      clientSecret,
      webUrl: env.GITHUB_WEB_URL,
      webhookSecret: env.GITHUB_APP_WEBHOOK_SECRET,
    },
    secret,
    sessionTtlMs: env.SESSION_TTL_DAYS * 86_400_000,
    sessionHistoryMs: env.SESSION_HISTORY_DAYS * 86_400_000,
    accessTokenTtlMs: env.ACCESS_TOKEN_TTL_SECONDS * 1000,
    refreshTokenTtlMs: env.REFRESH_TOKEN_TTL_DAYS * 86_400_000,
    permissionTtlMs: env.PERMISSION_TTL_SECONDS * 1000,
  };
}

/**
 * The inference servers, each read only when its URL is: a server without a model named for it is
 * a mistake, and so is a model or a credential named for no server.
 */
function meaningOf(env: z.infer<typeof environmentSchema>, problems: string[]): Config["meaning"] {
  let embeddings: EmbeddingsConfig | undefined;
  if (env.EMBEDDINGS_URL === undefined) {
    for (const name of [
      "EMBEDDINGS_MODEL",
      "EMBEDDINGS_SCOPE",
      "EMBEDDINGS_QUERY_INSTRUCTION",
      "EMBEDDINGS_KEY",
      "EMBEDDINGS_NEAR",
      "EMBEDDINGS_FAR",
    ] as const) {
      if (env[name] !== undefined) {
        problems.push(`${name}: read only with EMBEDDINGS_URL`);
      }
    }
  } else if (env.EMBEDDINGS_MODEL === undefined) {
    problems.push("EMBEDDINGS_MODEL: required with EMBEDDINGS_URL");
  } else if (
    env.EMBEDDINGS_NEAR !== undefined &&
    env.EMBEDDINGS_FAR !== undefined &&
    env.EMBEDDINGS_FAR > env.EMBEDDINGS_NEAR
  ) {
    problems.push("EMBEDDINGS_FAR: must not be over EMBEDDINGS_NEAR");
  } else {
    embeddings = {
      url: env.EMBEDDINGS_URL,
      model: env.EMBEDDINGS_MODEL,
      scope: env.EMBEDDINGS_SCOPE ?? "none",
      bounds: {
        ...(env.EMBEDDINGS_MAX_REPOSITORY_BYTES === 0
          ? {}
          : { maxBytesPerRepository: env.EMBEDDINGS_MAX_REPOSITORY_BYTES }),
        ...(env.EMBEDDINGS_MAX_ACCOUNT_DAY_BYTES === 0
          ? {}
          : { maxBytesPerAccountPerDay: env.EMBEDDINGS_MAX_ACCOUNT_DAY_BYTES }),
      },
      dimensions: env.EMBEDDINGS_DIMENSIONS,
      queryInstruction: env.EMBEDDINGS_QUERY_INSTRUCTION,
      key: env.EMBEDDINGS_KEY,
      timeoutMs: env.EMBEDDINGS_TIMEOUT_MS,
      queryTimeoutMs: env.EMBEDDINGS_QUERY_TIMEOUT_MS,
      concurrency: env.EMBEDDINGS_CONCURRENCY,
      batchTexts: env.EMBEDDINGS_BATCH_TEXTS,
      batchChars: env.EMBEDDINGS_BATCH_CHARS,
      textChars: env.EMBEDDINGS_TEXT_CHARS,
      textTokens: env.EMBEDDINGS_TEXT_TOKENS,
      queryTokens: env.EMBEDDINGS_QUERY_TOKENS,
      near: env.EMBEDDINGS_NEAR,
      far: env.EMBEDDINGS_FAR,
    };
  }
  let reranker: RerankerConfig | undefined;
  if (env.RERANKER_URL === undefined) {
    for (const name of [
      "RERANKER_MODEL",
      "RERANKER_KEY",
      "RERANKER_RELEVANT",
      "RERANKER_IRRELEVANT",
    ] as const) {
      if (env[name] !== undefined) {
        problems.push(`${name}: read only with RERANKER_URL`);
      }
    }
  } else if (env.RERANKER_MODEL === undefined) {
    problems.push("RERANKER_MODEL: required with RERANKER_URL");
  } else if (
    env.RERANKER_RELEVANT !== undefined &&
    env.RERANKER_IRRELEVANT !== undefined &&
    env.RERANKER_IRRELEVANT > env.RERANKER_RELEVANT
  ) {
    problems.push("RERANKER_IRRELEVANT: must not be over RERANKER_RELEVANT");
  } else {
    reranker = {
      url: env.RERANKER_URL,
      model: env.RERANKER_MODEL,
      key: env.RERANKER_KEY,
      timeoutMs: env.RERANKER_TIMEOUT_MS,
      concurrency: env.RERANKER_CONCURRENCY,
      candidates: env.RERANKER_CANDIDATES,
      relevant: env.RERANKER_RELEVANT,
      irrelevant: env.RERANKER_IRRELEVANT,
    };
  }
  return { embeddings, reranker };
}

/**
 * Parses and validates the environment once, at boot. Problems name the variable and the rule,
 * never the value: a connection string or a token must not end up in a log.
 */
export function loadConfig(
  environment: Environment = process.env,
  readFile: (path: string) => string = (path) => readFileSync(path, "utf8"),
): Config {
  const problems: string[] = [];
  const resolved = withBuiltVersion(
    withSecretFiles(environment, readFile, problems),
    readFile,
    problems,
  );
  // An empty variable means "not set": compose files and shells produce those easily.
  const present = Object.fromEntries(
    Object.entries(resolved).filter(([, value]) => value !== undefined && value !== ""),
  );
  const parsed = environmentSchema.safeParse(present);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const name = issue.path.join(".");
      problems.push(
        issue.code === "invalid_type" ? `${name}: required` : `${name}: ${issue.message}`,
      );
    }
  }
  const limits = readIndexLimits(present);
  if (!limits.ok) {
    for (const problem of limits.error) {
      problems.push(`${problem.variable}: ${problem.rule}`);
    }
  }
  if (!parsed.success || !limits.ok || problems.length > 0) {
    throw new ConfigError(problems);
  }

  const env = parsed.data;
  const gitHosts: readonly GitHostKey[] = env.GIT_HOSTS === "none" ? [] : [env.GIT_HOSTS];
  if (gitHosts.length === 0) {
    withoutGitHost(env, problems);
  }
  // People sign in at a git host or as accounts of the installation, never both.
  const auth = gitHosts.length === 0 || env.LOCAL_ACCOUNTS ? undefined : authOf(env, problems);
  const accounts = env.LOCAL_ACCOUNTS ? accountsOf(env, gitHosts.length > 0, problems) : undefined;
  const meaning = meaningOf(env, problems);
  if (env.ADMIN_PORT === env.PORT) {
    problems.push("ADMIN_PORT: must be another port than PORT");
  }
  // Publishing writes the directory, and its tokens are made through the admin API (ADR-0173).
  if (env.PACKS_PUBLISH === "on") {
    if (env.PACKS_DIR === undefined) {
      problems.push("PACKS_PUBLISH: needs PACKS_DIR, the directory packs are published to");
    }
    if (env.ADMIN_TOKEN === undefined) {
      problems.push("PACKS_PUBLISH: needs ADMIN_TOKEN, which makes the tokens that publish");
    }
  }
  // The file that would say the policy is there only with a contact (RFC 9116).
  if (env.SECURITY_POLICY !== undefined && env.SECURITY_CONTACT === undefined) {
    problems.push("SECURITY_POLICY: read only with SECURITY_CONTACT");
  }
  if (problems.length > 0) {
    throw new ConfigError(problems);
  }
  return {
    environment: env.NODE_ENV,
    logLevel: env.LOG_LEVEL,
    version: env.SERVER_VERSION,
    http: {
      host: env.HOST,
      port: env.PORT,
      shutdownGraceMs: env.SHUTDOWN_GRACE_SECONDS * 1000,
      keepAliveMs: env.HTTP_KEEP_ALIVE_SECONDS * 1000,
      requestTimeoutMs: env.HTTP_REQUEST_TIMEOUT_SECONDS * 1000,
      accessLog: env.ACCESS_LOG,
      trustedProxies: env.TRUSTED_PROXIES,
      clientIpHeader: env.CLIENT_IP_HEADER,
      requestIdHeader: env.REQUEST_ID_HEADER,
      clientCountryHeader: env.CLIENT_COUNTRY_HEADER,
      clientRegionHeader: env.CLIENT_REGION_HEADER,
      clientCityHeader: env.CLIENT_CITY_HEADER,
      ...browserRulesOf({
        gitHost: gitHosts.length > 0,
        corsOrigins: env.CORS_ORIGINS,
        allowedHosts: env.ALLOWED_HOSTS,
        publicUrl: env.PUBLIC_URL,
      }),
    },
    rateLimits: env.RATE_LIMITS,
    database: { url: env.DATABASE_URL, poolMax: env.DATABASE_POOL_MAX },
    gitHosts,
    github: { apiUrl: env.GITHUB_API_URL, token: env.GITHUB_TOKEN },
    auth,
    accounts,
    web: {
      root: env.WEB_ROOT,
      // Unset, pages are written for whatever origin the request came in on. No default names
      // another deployment: an installation is its own.
      publicUrl: env.PUBLIC_URL,
      tags: {
        googleSiteVerification: env.GOOGLE_SITE_VERIFICATION,
        googleAnalyticsId: env.GOOGLE_ANALYTICS_ID,
        analyticsConsentRegions: env.ANALYTICS_CONSENT_REGIONS,
        termsUrl: env.TERMS_URL,
        privacyUrl: env.PRIVACY_URL,
        contactEmail: env.CONTACT_EMAIL,
        // Without a git host there is no landing, whatever else (ADR-0168).
        landingSections: gitHosts.length === 0 ? [] : env.LANDING_SECTIONS,
        consoleUrl: env.CONSOLE_URL,
        cliInstall: env.CLI_INSTALL,
      },
      socialConcurrency: env.SOCIAL_CARD_CONCURRENCY,
    },
    admin: { token: env.ADMIN_TOKEN, port: env.ADMIN_PORT },
    audit: { retentionMs: env.AUDIT_RETENTION_DAYS * 86_400_000 },
    openaiAppsChallenge: env.OPENAI_APPS_CHALLENGE,
    securityContact:
      env.SECURITY_CONTACT === undefined
        ? undefined
        : { contacts: env.SECURITY_CONTACT, policy: env.SECURITY_POLICY },
    stats: {
      enabled: env.USAGE_STATS,
      flushMs: env.USAGE_STATS_FLUSH_SECONDS * 1000,
      hashSecret: env.USAGE_HASH_SECRET,
    },
    mounts: {
      repoTtlMs: env.REPO_TTL_SECONDS * 1000,
      refTtlMs: env.REF_TTL_SECONDS * 1000,
    },
    indexing: {
      waitMs: env.INDEX_WAIT_MS,
      concurrency: env.INDEX_CONCURRENCY,
      leaseMs: env.INDEX_LEASE_SECONDS * 1000,
      timeoutMs: env.INDEX_TIMEOUT_SECONDS * 1000,
      limits: limits.value,
      ahead: {
        scope: env.INDEX_AHEAD,
        intervalMs: env.INDEX_AHEAD_MINUTES * 60_000,
        limit: env.INDEX_AHEAD_LIMIT,
      },
      retentionMs: env.INDEX_RETENTION_DAYS * 86_400_000,
      keep: {
        perRepository: env.INDEX_KEEP_PER_REPOSITORY,
        perAccount: env.INDEX_KEEP_PER_ACCOUNT,
      },
      capacityBytes: env.INDEX_CAPACITY_BYTES,
    },
    meaning,
    hub: {
      enabled: env.HUB_SEARCH,
      timeoutMs: env.HUB_SEARCH_TIMEOUT_MS,
      candidates: env.HUB_SEARCH_CANDIDATES,
      parts: env.HUB_SEARCH_PARTS,
      cacheMs: env.SEARCH_CACHE_SECONDS * 1000,
      cacheEntries: env.SEARCH_CACHE_ENTRIES,
      concurrency: env.SEARCH_CONCURRENCY,
      sitemapTerms: env.SEARCH_SITEMAP_TERMS,
    },
    packs:
      env.PACKS_DIR === undefined
        ? undefined
        : {
            root: env.PACKS_DIR,
            access: env.PACKS_ACCESS,
            ...(env.PACKS_PUBLISH === "on"
              ? {
                  publish: {
                    maxBytes: env.PACKS_PUBLISH_MAX_BYTES,
                    maxFileBytes: env.PACKS_PUBLISH_MAX_FILE_BYTES,
                    maxFiles: env.PACKS_PUBLISH_MAX_FILES,
                    keep: env.PACKS_PUBLISH_KEEP,
                    timeoutMs: env.PACKS_PUBLISH_TIMEOUT_SECONDS * 1000,
                    recordMs:
                      env.PACKS_PUBLISH_RECORD_DAYS === 0
                        ? undefined
                        : env.PACKS_PUBLISH_RECORD_DAYS * 86_400_000,
                  },
                }
              : {}),
          },
  };
}

/**
 * Only the indexing limits, for the `check` role, which reads a directory and needs neither a
 * database nor a git host: the rest of the environment is not looked at.
 */
export function loadIndexLimits(environment: Environment = process.env): IndexLimits {
  const limits = readIndexLimits(environment);
  if (!limits.ok) {
    throw new ConfigError(limits.error.map((problem) => `${problem.variable}: ${problem.rule}`));
  }
  return limits.value;
}
