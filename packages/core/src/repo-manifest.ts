import type { FormatFields } from "./format-keys.js";
import { parseFrontMatter, splitFrontMatter } from "./front-matter.js";
import { isImageUrl } from "./image-source.js";
import {
  commentedValueWarnings,
  MAX_OPTIONAL_FIELD_LENGTH,
  optionalLanguage,
  optionalText,
  readMetadata,
  readTranslations,
  requiredLine,
  requiredText,
} from "./manifest-fields.js";
import { DEFAULT_DOCUMENT_DIRECTORIES } from "./repo-layout.js";
import { parseRepoPath, type RepoPath, ROOT_PATH } from "./repo-path.js";
import { err, ok, type Result } from "./result.js";

// The repository manifest, SKILLCDN.md: what a client is told about a repository, which
// directories hold the documents it serves, and the rules that hold for every skill in it. See
// docs/specs/skill-repo.md, "The repository manifest".

export const MAX_REPO_MANIFEST_LENGTH = 262_144;
export const MAX_REPO_NAME_LENGTH = 100;
export const MAX_REPO_DESCRIPTION_LENGTH = 1024;
export const MAX_DOCUMENT_DIRECTORIES = 20;
export const MAX_EXCLUDED_PATHS = 100;
/** How many addresses a manifest may name as where its pack is listed (ADR-0209). */
export const MAX_LISTINGS = 10;
/**
 * The longest address of a listing: several times what the page of a listing takes, a host and
 * a name under it, and little enough that every answer about the pack can carry all of them.
 */
export const MAX_LISTING_URL_LENGTH = 512;

/** What people see in one language instead of the name and the description. */
export interface RepoTranslation {
  readonly name: string | undefined;
  readonly description: string | undefined;
}

/**
 * The picture a manifest declares for its folder (ADR-0031): a file of the repository, relative
 * to the manifest, or an `https` URL. Any picture, of any size and shape; the pages show it from
 * where it is and never store it.
 */
export type RepoImage =
  | { readonly kind: "path"; readonly path: RepoPath }
  | { readonly kind: "url"; readonly url: string };

/**
 * How the documents the manifest governs are searched (ADR-0064): by their words always, and by
 * their meaning unless the manifest turns it off, which keeps their text from being sent to the
 * embedding model a deployment runs.
 */
export interface RepoSearch {
  readonly meaning: boolean;
  /**
   * Whether the repository is found by a search across every pack the deployment serves
   * (ADR-0070); `false` keeps it to searches of its own address. Read from the root manifest.
   */
  readonly hub: boolean;
}

export interface RepoManifest {
  /** Absent: the repository is named as its git host names it. */
  readonly name: string | undefined;
  readonly description: string;
  /** The picture that stands for the folder, when the manifest declares one. */
  readonly image: RepoImage | undefined;
  /**
   * The page an agent reads before it does anything with the pack (ADR-0119), relative to the
   * manifest: where the pack says how it is used, how the skill for a task is found. A client
   * is told of it on connect.
   */
  readonly start: RepoPath | undefined;
  /**
   * Directories whose files are served, relative to the manifest's own directory; the root path
   * stands for that directory itself. The default directories when the field is absent, none
   * when it is an empty sequence. Nothing else outside the skills is served.
   */
  readonly documents: readonly RepoPath[];
  /** Files or subtrees never served, relative to this manifest; the root means its whole scope. */
  readonly exclude: readonly RepoPath[];
  readonly license: string | undefined;
  readonly metadata: Readonly<Record<string, string>>;
  /** The tag of the language the repository is written in, when it says. */
  readonly language: string | undefined;
  /** The name and the description in other languages, by language tag. */
  readonly translations: Readonly<Record<string, RepoTranslation>>;
  /** How the documents are searched: by meaning too, unless turned off. */
  readonly search: RepoSearch;
  /**
   * Where the pack says it is listed (ADR-0209): `https` URLs as written, each once, in the
   * manifest's order. They say nothing of whose a listing is, and nothing here looks: a reader
   * that knows the host of one decides what to do with it. Read from the root manifest.
   */
  readonly listings: readonly string[];
  /** The Markdown after the front-matter: the rules that hold for every skill. */
  readonly body: string;
}

export type RepoManifestErrorCode =
  | "too_large"
  | "missing_front_matter"
  | "unterminated_front_matter"
  | "invalid_front_matter"
  | "invalid_description"
  | "invalid_exclude";

/** Why a manifest could not be read. Its descendants remain closed until the policy is valid. */
export interface RepoManifestError {
  readonly code: RepoManifestErrorCode;
  readonly message: string;
}

export type RepoManifestWarningCode = "ignored_field" | "ignored_directory" | "commented_value";

export interface RepoManifestWarning {
  readonly code: RepoManifestWarningCode;
  readonly message: string;
}

export interface ParsedRepoManifest {
  readonly manifest: RepoManifest;
  readonly warnings: readonly RepoManifestWarning[];
}

function fail(
  code: RepoManifestErrorCode,
  message: string,
): Result<ParsedRepoManifest, RepoManifestError> {
  return err({ code, message });
}

function pickRepoTranslation(
  fields: FormatFields<"manifest.translations.*">,
): RepoTranslation | undefined {
  const name = requiredLine(fields.get("name"), MAX_REPO_NAME_LENGTH);
  const description = requiredText(fields.get("description"), MAX_REPO_DESCRIPTION_LENGTH);
  return name === undefined && description === undefined ? undefined : { name, description };
}

/**
 * Parses a `SKILLCDN.md`. Total: every input yields a manifest with warnings, or the reason it
 * cannot be read. Unknown front-matter fields are ignored so the format can grow.
 */
export function parseRepoManifest(text: string): Result<ParsedRepoManifest, RepoManifestError> {
  if (text.length > MAX_REPO_MANIFEST_LENGTH) {
    return fail("too_large", `SKILLCDN.md is longer than ${MAX_REPO_MANIFEST_LENGTH} characters`);
  }
  const split = splitFrontMatter(text);
  if (split.kind === "none") {
    return fail("missing_front_matter", "SKILLCDN.md must start with YAML front-matter");
  }
  if (split.kind === "unterminated") {
    return fail("unterminated_front_matter", 'the front-matter has no closing "---" line');
  }
  const frontMatter = parseFrontMatter(split.source);
  if (!frontMatter.ok) {
    return fail("invalid_front_matter", frontMatter.error.message);
  }
  const fields: FormatFields<"manifest"> = frontMatter.value;

  const description = requiredText(fields.get("description"), MAX_REPO_DESCRIPTION_LENGTH);
  if (description === undefined) {
    return fail(
      "invalid_description",
      `"description" must be 1 to ${MAX_REPO_DESCRIPTION_LENGTH} characters of text`,
    );
  }
  const exclude = readExclude(fields.get("exclude"), fields.has("exclude"));
  if (!exclude.ok) return exclude;

  const warnings: RepoManifestWarning[] = [];
  const ignored = (message: string): void => {
    warnings.push({ code: "ignored_field", message });
  };
  let name = optionalText(fields, "name", MAX_REPO_NAME_LENGTH, ignored);
  if (name !== undefined && /[\n\r\t]/.test(name)) {
    ignored('"name" is ignored: expected one line of text');
    name = undefined;
  }
  for (const message of commentedValueWarnings(split.source, ["name", "description"])) {
    warnings.push({ code: "commented_value", message });
  }

  return ok({
    manifest: {
      name,
      description,
      image: readImage(fields.get("image"), ignored),
      start: readStart(fields.get("start"), ignored),
      documents: readDocuments(fields.get("documents"), warnings),
      exclude: exclude.value,
      license: optionalText(fields, "license", MAX_OPTIONAL_FIELD_LENGTH, ignored),
      metadata: readMetadata(fields.get("metadata"), ignored),
      language: optionalLanguage(fields, ignored),
      translations: readTranslations(fields.get("translations"), pickRepoTranslation, ignored),
      search: readSearch(fields.get("search"), ignored),
      listings: readListings(fields.get("listings"), ignored),
      body: split.body,
    },
    warnings,
  });
}

const SEARCH_ALL: RepoSearch = { meaning: true, hub: true };

/**
 * The `search` field: a mapping whose `meaning` is `false` turns the search by meaning off for the
 * documents this manifest governs, and whose `hub` is `false` keeps the repository out of the
 * search across every pack (ADR-0070). Anything else is reported and leaves the search as it is.
 */
function readSearch(value: unknown, ignored: (message: string) => void): RepoSearch {
  if (value === undefined || value === null) {
    return SEARCH_ALL;
  }
  if (!(value instanceof Map)) {
    ignored('"search" is ignored: expected a mapping such as "meaning: false"');
    return SEARCH_ALL;
  }
  const flags: FormatFields<"manifest.search"> = value;
  return {
    meaning: readSearchFlag(flags.get("meaning"), "meaning", ignored),
    hub: readSearchFlag(flags.get("hub"), "hub", ignored),
  };
}

/** One flag of the `search` mapping: on unless written `false`; anything else is reported and on. */
function readSearchFlag(value: unknown, name: string, ignored: (message: string) => void): boolean {
  if (value === undefined || value === null || value === true || value === "true") {
    return true;
  }
  if (value === false || value === "false") {
    return false;
  }
  ignored(`"search.${name}" is ignored: expected true or false`);
  return true;
}

/**
 * The `image` field: a path relative to the manifest, written as `documents` entries are, or an
 * `https` URL. Whether the file exists is checked against the tree when the repository is
 * indexed; here only the form is. Anything else is reported and ignored.
 */
function readImage(value: unknown, ignored: (message: string) => void): RepoImage | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const text = typeof value === "string" ? value.trim() : "";
  if (isImageUrl(text)) {
    return { kind: "url", url: text };
  }
  // `./banner.png` is how people write a relative path; the prefix says nothing the path does not.
  const relative = text.replace(/^\.\//, "");
  const parsed =
    relative.length === 0 || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(relative)
      ? undefined
      : parseRepoPath(relative);
  if (parsed === undefined || !parsed.ok) {
    ignored(
      '"image" is ignored: expected the path of a file of the repository, relative to the manifest, or an https URL',
    );
    return undefined;
  }
  return { kind: "path", path: parsed.value };
}

/**
 * The `start` field: the path of a Markdown file relative to the manifest, written as an `image`
 * path is. Whether the file is there, and is a document, is checked against the tree when the
 * repository is indexed; here only the form is. Anything else is reported and ignored.
 */
function readStart(value: unknown, ignored: (message: string) => void): RepoPath | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const relative = typeof value === "string" ? value.trim().replace(/^\.\//, "") : "";
  const parsed =
    relative.length === 0 || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(relative)
      ? undefined
      : parseRepoPath(relative);
  if (parsed === undefined || !parsed.ok || parsed.value === ROOT_PATH) {
    ignored(
      '"start" is ignored: expected the path of a Markdown document of the repository, relative to the manifest',
    );
    return undefined;
  }
  return parsed.value;
}

/**
 * An address of a listing as it is written: `https://`, a host name in ASCII letters, digits,
 * hyphens and dots, a port if any, then a path, a query or a fragment in printable ASCII
 * without a backslash. No user information, no other script, nothing a browser would rewrite
 * into another host than the one a person reads: an address in another script is written
 * percent-encoded, and a host in its `xn--` form.
 */
const LISTING_URL =
  /^https:\/\/((?:[A-Za-z0-9-]+\.)*[A-Za-z0-9-]+)(?::(\d{1,5}))?(?:[/?#][!-[\]-~]*)?$/;
const LAST_PORT = 65_535;
/**
 * A host whose last label is a number, which a browser reads as an IPv4 address however it is
 * spelled: `127.1`, `2130706433` and `0x7f000001` are all `127.0.0.1`. None is a host name.
 */
const HOST_IN_NUMBERS = /(?:^|\.)(?:\d+|0x[\da-f]*)$/i;

function isListingUrl(value: string): boolean {
  if (value.length > MAX_LISTING_URL_LENGTH) {
    return false;
  }
  const [, host, port] = LISTING_URL.exec(value) ?? [];
  if (host === undefined || HOST_IN_NUMBERS.test(host)) {
    return false;
  }
  return port === undefined || Number(port) <= LAST_PORT;
}

/**
 * The `listings` sequence (ADR-0209): the addresses where the pack says it is listed. Each is
 * kept as written, once, and nothing is made of it: no case folded, no port or dot segment
 * taken out, so that the author reads in a report what they wrote, and whoever opens one parses
 * it for themselves. An entry that is no such address is dropped alone and counted, as is every
 * address past the bound; no entry is repeated in the report, since it is text nobody vouches for.
 */
function readListings(value: unknown, ignored: (message: string) => void): readonly string[] {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    ignored('"listings" is ignored: expected a sequence of https URLs');
    return [];
  }
  const listings: string[] = [];
  let dropped = 0;
  for (const item of value) {
    if (typeof item !== "string" || !isListingUrl(item)) {
      dropped += 1;
    } else if (!listings.includes(item)) {
      if (listings.length < MAX_LISTINGS) {
        listings.push(item);
      } else {
        dropped += 1;
      }
    }
  }
  if (dropped > 0) {
    ignored(
      `${dropped} "listings" entries are ignored: expected at most ${MAX_LISTINGS} https URLs of at most ${MAX_LISTING_URL_LENGTH} characters, each written in ASCII with a host name and without a user or a password`,
    );
  }
  return listings;
}

/** Exclusions are policy: silently dropping a typo could publish content the author withheld. */
function readExclude(
  value: unknown,
  present: boolean,
): Result<readonly RepoPath[], RepoManifestError> {
  if (!present) return ok([]);
  const invalid = (): Result<readonly RepoPath[], RepoManifestError> =>
    err({
      code: "invalid_exclude",
      message: `"exclude" must be a sequence of at most ${MAX_EXCLUDED_PATHS} relative file or directory paths, or ".", without globs, negation or traversal`,
    });
  if (!Array.isArray(value) || value.length > MAX_EXCLUDED_PATHS) return invalid();
  const paths = new Set<RepoPath>();
  for (const item of value) {
    if (typeof item !== "string") return invalid();
    const text = item.trim().replace(/\/$/, "");
    if (text.length === 0 || /[*?[\]{}]/.test(text) || /^(?:!|[A-Za-z]:)/.test(text)) {
      return invalid();
    }
    const parsed = text === "." ? ok(ROOT_PATH) : parseRepoPath(text);
    if (!parsed.ok) return invalid();
    paths.add(parsed.value);
  }
  return ok([...paths]);
}

/**
 * The `documents` sequence: relative directories, `.` for the manifest's own directory; the
 * default directories when the field is absent. An entry that is not a plain relative path is
 * dropped and reported, never guessed at, so that a typo cannot serve more than the author meant.
 */
function readDocuments(value: unknown, warnings: RepoManifestWarning[]): readonly RepoPath[] {
  if (value === undefined) {
    return DEFAULT_DOCUMENT_DIRECTORIES;
  }
  if (value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    warnings.push({
      code: "ignored_field",
      message: '"documents" is ignored: expected a sequence of directories',
    });
    return [];
  }
  const directories: RepoPath[] = [];
  let dropped = 0;
  for (const item of value) {
    if (directories.length >= MAX_DOCUMENT_DIRECTORIES) {
      dropped += 1;
      continue;
    }
    // `docs/` is how people write a directory; the slash says nothing the path does not.
    const text = typeof item === "string" ? item.trim().replace(/\/+$/, "") : undefined;
    const parsed =
      text === undefined
        ? undefined
        : text === "."
          ? { ok: true as const, value: ROOT_PATH }
          : parseRepoPath(text);
    if (parsed === undefined || !parsed.ok) {
      dropped += 1;
      continue;
    }
    if (!directories.includes(parsed.value)) {
      directories.push(parsed.value);
    }
  }
  if (dropped > 0) {
    warnings.push({
      code: "ignored_directory",
      message: `${dropped} "documents" entries are ignored: expected at most ${MAX_DOCUMENT_DIRECTORIES} relative directories without "." or ".." segments`,
    });
  }
  return directories;
}
