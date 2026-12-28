import {
  assembleSkillDocument,
  BROWSE_DEFAULT_LIMIT,
  type BrowseEntry,
  type BrowseResult,
  browseCatalogFiles,
  type CatalogFile,
  type CatalogState,
  COMMITLESS_DOCUMENT_INDEX_VERSION,
  type CodeResult,
  catalogGroups,
  classifyRepoFile,
  countContextPages,
  DATA_CODE_DEFAULT_LIMIT,
  DATA_PAGE_MAX_CHARS,
  DATA_PAGE_MAX_FILES,
  DATA_ROWS_DEFAULT_LIMIT,
  type DataCodeBlock,
  type DataTable,
  type DocumentImage,
  type DocumentSource,
  dataOfMarkdown,
  decodeText,
  documentSources,
  type Embedder,
  embeddable,
  embeddingTextOf,
  FIND_DEFAULT_LIMIT,
  FIND_LIST_SKILLS_MAX,
  FIND_MAX_SKILL_FILES,
  type FileLookup,
  type FileOutline,
  type FileOutlineHeading,
  type FileReference,
  type FileResult,
  type FindFile,
  type FindItem,
  type FindRanking,
  type FindResult,
  type FolderOverview,
  folderOverview,
  formatSkillUri,
  frontMatterObject,
  fuseRanks,
  headingPaths,
  holdsSomething,
  type IncludedFile,
  type IndexDiagnostic,
  type IndexEntry,
  type IndexedFile,
  type IndexLimits,
  type IndexNotReady,
  type IndexOutcome,
  inspectMarkdownLinks,
  isBinaryPath,
  isHeadedBy,
  isReadmePath,
  isWithinRepoPath,
  joinRepoPath,
  type LicensedEntry,
  type LicenseFact,
  licenseOfPath,
  MAX_LFS_POINTER_LENGTH,
  MAX_MATCHED_SECTIONS,
  type MatchedSection,
  type MatchScales,
  type MeaningMatch,
  type MountCatalog,
  type MountManifest,
  type MountOverview,
  type MountSearch,
  type MountSummary,
  matchOf,
  meaningSearchOf,
  NO_LICENSE,
  type OutlineHeading,
  outlineMarkdown,
  type PackReference,
  pageOfContext,
  pageOfText,
  parentDirectory,
  parseFrontMatter,
  parseLfsPointer,
  parseRepoPath,
  parseSkillUri,
  queryIdentifiers,
  queryLexemes,
  queryWeights,
  READ_FILE_DEFAULT_LIMIT,
  type ReadableIndex,
  type RepoPath,
  type RepoTranslation,
  type Reranker,
  type Resource,
  type ResourceEntry,
  ROOT_PATH,
  type RowsResult,
  repoManifestPath,
  resolveDocumentSource,
  SKILL_PAGE_BYTES,
  SKILL_RANK_BOOST,
  type SkillEntry,
  type SkillLookup,
  type SkillResult,
  type SkillRules,
  type SkillServing,
  type SkillsPage,
  type SkillTranslation,
  type StoredTranslation,
  saidLexemes,
  saidShare,
  sectionExcerpt,
  sectionsMatching,
  sectionsNamedFor,
  servesInFull,
  skillDocumentInput,
  skillLicenseOfPath,
  skillUriPrefix,
  splitFrontMatter,
  translationSearch,
  WORDS_CLOSE,
  writtenIn,
} from "@skillcdn/core";
import {
  continuationKey,
  continuationOffset,
  nextContinuation,
  ReaderInputError,
} from "./continuation.js";
import { type MountContext, servedInFull } from "./mount.js";
import { compareByteOrder } from "./order.js";
import {
  countEntries,
  type DirectoryListing,
  findSkills,
  getEntry,
  getManifest,
  getSkillsAt,
  listDirectory,
  listEntries,
  listListedSkills,
  listSkillFiles,
  listSkillResources,
} from "./queries.js";

// The reads of a mount (ADR-0054): what the MCP tools, the REST API and the command answer
// from, over an index wherever it is kept. The index comes from the caller, who knows where it
// is and whether it is ready; the reader knows the reading rules of a result and nothing of
// databases, git hosts or files.

export interface ReaderDependencies<M extends MountContext> {
  readonly limits: IndexLimits;
  /**
   * The index of the mount's commit, waiting up to `waitMs` for one that is being built, or why
   * there is none to read yet.
   */
  readonly index: (mount: M, waitMs: number) => Promise<IndexOutcome>;
  /**
   * The bytes of a body the index names but its store does not hold, when something can fetch
   * them (a deployment asks the git host); left out, such a body is unavailable.
   */
  readonly fetchBody?: (
    mount: M,
    hash: string,
    maxBytes: number,
  ) => Promise<Uint8Array | undefined>;
  /**
   * The search by meaning (ADR-0064, ADR-0065), where a deployment or a person has it: left out,
   * the words answer alone, as they do over an index that keeps no vectors.
   */
  readonly meaning?: ReaderMeaning | undefined;
}

/** What a search by meaning is made with. */
export interface ReaderMeaning {
  /**
   * Embeds the query as the vectors of the index were made. A call that fails, or does not answer
   * in time, leaves the words to answer alone, and the result says so.
   */
  readonly embedder: Pick<Embedder, "embed">;
  /**
   * Scores the first results against the query before the page is cut; left out, or when it does
   * not answer, the fused order stands.
   */
  readonly reranker?: Reranker | undefined;
  /** How many of the first results the reranker scores. Default {@link RERANK_CANDIDATES}. */
  readonly rerankCandidates?: number | undefined;
  /** How many sections the index is asked for by meaning. Default {@link MEANING_SECTION_CANDIDATES}. */
  readonly sectionCandidates?: number | undefined;
  /**
   * What the numbers of these models mean (ADR-0138): from which similarity a section is near a
   * query and under which a result is far from it, from which score the reranker finds a result
   * relevant and under which irrelevant. The scale is the model's own, so a bound left out is a
   * judgement the search does not make.
   */
  readonly scales?: MatchScales | undefined;
}

/** A body the index names is at hand nowhere: not stored, and nothing can fetch it. */
export class BodyUnavailableError extends Error {
  readonly code = "body.unavailable";

  constructor(path: string) {
    super(`The body of ${path} is not available.`);
    this.name = "BodyUnavailableError";
  }
}

// The types of the skills extension's answers are core's, which the REST bodies are made from;
// they stay on this entry point for whoever imports them from here.
export type { Resource, ResourceEntry, SkillEntry, SkillsPage } from "@skillcdn/core";

/** Skills per page of `skills/list`; a page is a whole number of entries. */
const SKILLS_PAGE_SIZE = 20;

const MIME_TYPES: ReadonlyMap<string, string> = new Map([
  ["md", "text/markdown"],
  ["markdown", "text/markdown"],
  ["mdx", "text/markdown"],
  ["json", "application/json"],
  ["yaml", "application/yaml"],
  ["yml", "application/yaml"],
  ["txt", "text/plain"],
  ["csv", "text/csv"],
  ["html", "text/html"],
  ["xml", "application/xml"],
  ["js", "text/javascript"],
  ["mjs", "text/javascript"],
  ["ts", "text/x-typescript"],
  ["py", "text/x-python"],
  ["sh", "application/x-sh"],
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["svg", "image/svg+xml"],
  ["webp", "image/webp"],
  ["pdf", "application/pdf"],
]);

/** A media type from the extension, else by whether the bytes are text. */
function mimeTypeOf(path: RepoPath, isText: boolean): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  const extension = dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
  return MIME_TYPES.get(extension) ?? (isText ? "text/plain" : "application/octet-stream");
}

const MAX_LISTED_SKILL_FILES = 50;
const MAX_SUGGESTED_SKILLS = 20;
const MAX_CACHED_TREES = 8;
const MAX_CACHED_CATALOGS = 64;
const MAX_CACHED_MANIFESTS = 64;
const MAX_DIRECTORY_ENTRIES = 200;
/** How many bodies the reader remembers as not text, so that none is fetched twice to learn it. */
const MAX_REMEMBERED_NOT_TEXT = 4096;
/** How many of a document's pictures an outline names. */
const MAX_OUTLINE_IMAGES = 50;

/** Keeps a bounded number of promises by key; the oldest goes first. */
function remember<T>(
  cache: Map<string, Promise<T>>,
  key: string,
  limit: number,
  loading: Promise<T>,
) {
  loading.catch(() => {
    cache.delete(key);
  });
  cache.set(key, loading);
  if (cache.size > limit) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) {
      cache.delete(oldest);
    }
  }
}

/** Fit a complete prefix and advance by what was returned, never by the requested limit. */
/** How many of the first results the reranker scores unless told otherwise: a few seconds on a CPU. */
export const RERANK_CANDIDATES = 10;
/** How many sections a search by meaning asks the index for: enough documents to fuse with the words'. */
export const MEANING_SECTION_CANDIDATES = 40;
/** How many of a document's sections the words rank before the meaning's are fused in. */
const SECTION_CANDIDATES = 5;
/** What a reranker is given of a result: the heading path and the start of the best section. */
const RERANK_CANDIDATE_CHARS = 1200;
/** How many of the words' first results are read for a heading that names the identifier the query begins with. */
export const HEADED_CANDIDATES = 10;

/**
 * A result with the sections of its page computed, the text the reranker scores it by, and, for
 * a document whose text was read, the share of the query's words its best section holds.
 */
interface Detailed {
  readonly item: FindItem;
  readonly candidate: string;
  readonly words?: number | undefined;
  /** Set for a document this mount describes without serving: nothing is said of its text. */
  readonly withheld?: true;
}

/** The first `max` characters, never cut through a surrogate pair. */
function cutChars(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  const cut = text.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

/**
 * The entries the words found and the entries whose sections the meaning found, in one order
 * (ADR-0063, point 5): by reciprocal rank fusion of the two lists, an entry's rank by meaning
 * being that of its nearest section, and ties broken by path, so that the order is the same on
 * every machine. This is where a skill is boosted over a document, once (ADR-0095): the words
 * rank the two alike, so the words answering alone are put in order here as well, as the one
 * list there is. An entry of `waiting`, which the embedding of the index has still to reach,
 * could not have been found by meaning: where the meaning leaves it out, its place among the
 * words counts for both lists, so that it is not put behind everything both found (ADR-0126).
 * The skills a query in another language found by their translations (`translated`, ADR-0146)
 * are a list of their own, fused with the others.
 */
function fuseEntries(
  entries: readonly IndexEntry[],
  words: readonly IndexEntry[],
  nearest: readonly MeaningMatch[] | undefined,
  waiting: ReadonlySet<string>,
  translated: readonly IndexEntry[],
): IndexEntry[] {
  const byPath = new Map<string, IndexEntry>(words.map((row) => [row.path, row]));
  const byMeaning: string[] = [];
  for (const match of nearest ?? []) {
    if (byMeaning.includes(match.path)) {
      continue;
    }
    if (!byPath.has(match.path)) {
      const entry = getEntry(entries, match.path);
      if (entry === undefined || !entry.searchable) {
        continue;
      }
      byPath.set(match.path, entry);
    }
    byMeaning.push(match.path);
  }
  for (const row of translated) {
    if (!byPath.has(row.path)) {
      byPath.set(row.path, row);
    }
  }
  const lists = [words.map((row) => row.path)];
  // The list the embedding of an index is waited for: the meaning's, where it answered.
  const meaningList = nearest === undefined ? -1 : lists.push(byMeaning) - 1;
  if (translated.length > 0) {
    lists.push(translated.map((row) => row.path));
  }
  const fused = fuseRanks(lists, {
    boost: (path) => (byPath.get(path)?.kind === "skill" ? SKILL_RANK_BOOST : 1),
    compare: compareByteOrder,
    unplaced: (path, list) => list === meaningList && waiting.has(path),
  });
  return fused.flatMap((path) => {
    const row = byPath.get(path);
    return row === undefined ? [] : [row];
  });
}

/**
 * Reorders the first `count` of `detailed` by the reranker's scores, in place, highest first and
 * the fused order among equals, and answers what it scored each: a result is judged by its score
 * as well as placed by it (ADR-0138). Nothing, and nothing moved, when the reranker did not
 * answer.
 */
async function rerankFirst(
  reranker: Reranker,
  query: string,
  detailed: Detailed[],
  count: number,
): Promise<ReadonlyMap<Detailed, number> | undefined> {
  const first = detailed.slice(0, Math.min(count, reranker.maxCandidates));
  if (first.length < 2) {
    return undefined;
  }
  let scores: readonly number[];
  try {
    scores = await reranker.rerank(
      query,
      first.map((entry) => entry.candidate),
    );
  } catch {
    // The reranker is a layer a search does without: the fused order stands.
    return undefined;
  }
  if (scores.length !== first.length) {
    return undefined;
  }
  const scored = new Map<Detailed, number>();
  first
    .map((entry, at) => ({ entry, score: scores[at] ?? 0, at }))
    .sort((a, b) => b.score - a.score || a.at - b.at)
    .forEach((ranked, at) => {
      detailed[at] = ranked.entry;
      scored.set(ranked.entry, ranked.score);
    });
  return scored;
}

/**
 * The heading whose section holds a character offset: the last heading at or before it, by its
 * place in the outline; `-1` for the text before the first heading.
 */
function sectionAt(headings: readonly OutlineHeading[], offset: number): number {
  let low = 0;
  let high = headings.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if ((headings[middle]?.offset ?? 0) <= offset) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

/** The words of a heading or of a filter: what stands between blanks, without the marks around it, in lower case. */
const wordsOf = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/\s+/u)
    .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter((word) => word.length > 0);

/**
 * Whether a heading path holds every word a data read was asked to keep to, as a word of its
 * own and whatever the case: `c-2` keeps `TABLE C-2: codes` and not `TABLE C-20`. Every path
 * does when nothing was asked.
 */
function headingFilter(wanted: string | undefined): (heading: readonly string[]) => boolean {
  const words = wordsOf(wanted ?? "");
  if (words.length === 0) {
    return () => true;
  }
  return (heading) => {
    const have = new Set(wordsOf(heading.join(" ")));
    return words.every((word) => have.has(word));
  };
}

function boundedPage<T>(
  maximum: number,
  make: (count: number) => T,
  fits?: (page: T) => boolean,
): T {
  const full = make(maximum);
  if (fits === undefined || fits(full)) return full;
  let low = 0;
  let high = maximum - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(make(middle))) low = middle;
    else high = middle - 1;
  }
  const result = make(low);
  if ((maximum > 0 && low === 0) || !fits(result)) {
    throw new ReaderInputError(
      "This result cannot fit a context page. Use a narrower folder or an exact file path.",
    );
  }
  return result;
}

function skillTranslationsOf(
  stored: Readonly<Record<string, StoredTranslation>> | undefined,
): Readonly<Record<string, SkillTranslation>> {
  const translations: Record<string, SkillTranslation> = Object.create(null);
  for (const [tag, entry] of Object.entries(stored ?? {})) {
    translations[tag] = { title: entry.title, description: entry.description };
  }
  return translations;
}

function repoTranslationsOf(
  stored: Readonly<Record<string, StoredTranslation>> | undefined,
): Readonly<Record<string, RepoTranslation>> {
  const translations: Record<string, RepoTranslation> = Object.create(null);
  for (const [tag, entry] of Object.entries(stored ?? {})) {
    translations[tag] = { name: entry.name, description: entry.description };
  }
  return translations;
}

/** What the index says about an entry that was read. */
function indexedOf(entry: IndexEntry): IndexedFile {
  return { path: entry.path, kind: entry.kind, skillDir: entry.skillDir ?? null };
}

/**
 * A path a caller gave where a folder may be named, without the slash a folder is written with.
 * A pack is introduced with its folders written `design/`, by the instructions of a connection,
 * the kinds of work, the first line of a search and the listing a file read makes of a folder,
 * so a read that takes a folder takes it as it was named (ADR-0148). The one slash and no
 * other: `design//` and `/` are no paths, and are refused as they were. The path of an address
 * is not read here, and keeps its one spelling.
 */
function asFolderNamed(path: string): string {
  return path.replace(/(?<=[^/])\/$/, "");
}

/** A path stored by the indexer, relative to the mounted root. */
function belowMount(mount: MountContext, stored: string | undefined): RepoPath | undefined {
  const parsed = stored === undefined ? undefined : parseRepoPath(stored);
  return parsed?.ok === true && isWithinRepoPath(mount.address.path, parsed.value)
    ? parsed.value
    : undefined;
}

function toFindItem(mount: MountContext, row: IndexEntry): FindItem | undefined {
  if (row.kind === "skill") {
    const directory = belowMount(mount, row.skillDir);
    return directory === undefined || row.name === undefined
      ? undefined
      : {
          kind: "skill",
          path: row.path as RepoPath,
          name: row.name,
          directory,
          description: row.description ?? "",
          files: [],
          moreFiles: 0,
          translations: skillTranslationsOf(row.frontMatter?.translations),
          ...(row.frontMatter?.licenseFact === undefined
            ? {}
            : {
                license: row.frontMatter.licenseFact,
                ...(servesInFull(row.frontMatter.licenseFact, servedInFull(mount))
                  ? {}
                  : { describedOnly: true }),
              }),
        };
  }
  const path = belowMount(mount, row.path);
  return path === undefined
    ? undefined
    : {
        kind: "document",
        path,
        title: row.title ?? undefined,
        summary: row.description ?? undefined,
        skillDirectory: belowMount(mount, row.skillDir),
        // The README of a folder is its map, which says a little of everything in it: a result
        // says so, and a model goes on to the documents the map names.
        ...(isReadmePath(path) ? { overview: true } : {}),
        ...(row.frontMatter?.derived === undefined ? {} : { derived: true }),
      };
}

/**
 * Answers questions about one resolved mount as data. The MCP tools render these answers as text
 * for a model and the REST API returns them as JSON, so both always say the same thing.
 */
export class Reader<M extends MountContext = MountContext> {
  readonly #dependencies: ReaderDependencies<M>;
  readonly #entries = new Map<string, Promise<readonly IndexEntry[]>>();
  /** What the entries of an index say about licenses, for as long as those entries are kept. */
  readonly #licensed = new WeakMap<readonly IndexEntry[], readonly LicensedEntry[]>();
  /**
   * The bodies fetched and found not to be text, by hash: their bytes are not kept (ADR-0077),
   * so this is what keeps the next read of one from fetching it again.
   */
  readonly #notText = new Set<string>();
  /**
   * What each mount holds, by index and mounted path, for every connection to read. An index
   * never changes, so neither does this; the map is small and only saves reads.
   */
  readonly #catalogs = new Map<string, Promise<Omit<MountCatalog, "mount">>>();
  /** The manifest of each mount, by index and mounted path. Read once, kept while wanted. */
  readonly #manifests = new Map<string, Promise<MountManifest | undefined>>();
  /**
   * The lexemes of the translations of an index's skills (ADR-0146), by index and by the
   * language whose word rules read them, each under its skill's path and its language tag: read
   * when a query first asks for one, and kept, so that a query costs a pack its skills' count
   * in lookups and not in texts read.
   */
  readonly #translations = new Map<string, Promise<Map<string, ReadonlySet<string>>>>();

  constructor(dependencies: ReaderDependencies<M>) {
    this.#dependencies = dependencies;
  }

  #entriesOf(index: ReadableIndex): Promise<readonly IndexEntry[]> {
    const key = `${index.id} ${index.version}`;
    let loading = this.#entries.get(key);
    if (loading === undefined) {
      loading = index.store.entries();
      remember(this.#entries, key, MAX_CACHED_TREES, loading);
    }
    return loading;
  }

  /** The folder, or the file, a read is kept to: the one the caller named, else the mount. */
  #scopePath(mount: M, wanted: string | undefined): RepoPath {
    const parsed = parseRepoPath(wanted === undefined ? mount.address.path : asFolderNamed(wanted));
    if (!parsed.ok || !isWithinRepoPath(mount.address.path, parsed.value)) {
      throw new ReaderInputError("Use a repository-root path inside the mounted folder.");
    }
    return parsed.value;
  }

  #pageKey(mount: M, index: ReadableIndex, operation: string, path: string, query = ""): string {
    return continuationKey([index.id, index.version, mount.address.path, operation, path, query]);
  }

  async #references(
    mount: M,
    index: ReadableIndex,
    references: readonly {
      readonly href: string;
      readonly path: string;
      readonly source?: string;
      readonly section?: { readonly offset: number; readonly length: number };
    }[],
  ): Promise<FileReference[]> {
    const entries = await this.#entriesOf(index);
    const available = new Set(entries.map((entry) => entry.path));
    return references.map(({ section, ...reference }) => {
      const path = parseRepoPath(reference.path);
      const status: FileReference["status"] = !path.ok
        ? "blocked"
        : !isWithinRepoPath(mount.address.path, path.value)
          ? "outside_mount"
          : available.has(reference.path)
            ? "available"
            : "missing";
      // The section a link names is said for a file that can be read here, and no other.
      return {
        ...reference,
        status,
        ...(section === undefined || status !== "available" ? {} : { section }),
      };
    });
  }

  async #catalogFiles(index: ReadableIndex): Promise<CatalogFile[]> {
    const rows = await this.#entriesOf(index);
    return rows.map((row) => ({
      path: row.path as RepoPath,
      kind: row.kind,
      name: row.name,
      title: row.title,
      description: row.description,
      skillDir: row.skillDir === undefined ? undefined : (row.skillDir as RepoPath),
      searchable: row.searchable,
      size: row.size,
      linkedOnly: row.frontMatter?.linkedOnly,
      overviewOnly: row.frontMatter?.overviewOnly,
      language: row.frontMatter?.language,
      license: row.frontMatter?.licenseFact,
    }));
  }

  async #browseEntries(index: ReadableIndex, path: RepoPath): Promise<BrowseEntry[]> {
    return browseCatalogFiles(await this.#catalogFiles(index), path);
  }

  /**
   * What the entries of an index say about licenses, as the rule of `core` reads them: its
   * skills and its manifests. Gathered once for the entries, since a search asks for the
   * license of every document it names and of those it looks into.
   */
  async #licensedEntries(index: ReadableIndex): Promise<readonly LicensedEntry[]> {
    const entries = await this.#entriesOf(index);
    let licensed = this.#licensed.get(entries);
    if (licensed === undefined) {
      licensed = entries
        .filter((row) => row.kind === "skill" || row.kind === "manifest")
        .map((row) => ({
          path: row.path,
          kind: row.kind,
          license: row.frontMatter?.license,
          skillDir: row.skillDir,
          licenseFact: row.frontMatter?.licenseFact,
        }));
      this.#licensed.set(entries, licensed);
    }
    return licensed;
  }

  /** The license of the skill that owns a path, when one does. */
  async #skillLicenseAt(index: ReadableIndex, path: RepoPath): Promise<LicenseFact | undefined> {
    return skillLicenseOfPath(await this.#licensedEntries(index), path);
  }

  /**
   * The license of the place a path stands in (ADR-0026), by the one rule a search across the
   * packs of a deployment decides by as well.
   */
  async #licenseAt(index: ReadableIndex, path: RepoPath): Promise<LicenseFact> {
    return licenseOfPath(await this.#licensedEntries(index), path, index.license ?? NO_LICENSE);
  }

  async #overviewOf(index: ReadableIndex, path: RepoPath): Promise<FolderOverview | undefined> {
    const files = await this.#catalogFiles(index);
    const overview = folderOverview(files, path);
    if (overview === undefined) return undefined;
    const manifest = files.find(
      (file) => file.kind === "manifest" && parentDirectory(file.path) === path,
    );
    return {
      ...overview,
      title: manifest?.name ?? overview.title,
      description: manifest?.description ?? overview.description,
    };
  }

  async browse(
    asked: M,
    input: {
      readonly path?: string | undefined;
      readonly cursor?: string | undefined;
      readonly limit?: number | undefined;
      /** The most headings on a page of an outline, when the path names a file; `limit` when absent. */
      readonly headings?: number | undefined;
    },
    waitMs: number,
    fits?: (result: BrowseResult) => boolean,
  ): Promise<IndexNotReady | { readonly status: "ready"; readonly result: BrowseResult }> {
    const path = this.#scopePath(asked, input.path);
    const outcome = await this.#index(asked, waitMs);
    if (outcome.status !== "ready") return outcome;
    const { index, mount } = outcome;
    // A path that names a file is answered with the file's outline (ADR-0063).
    const file = path.length === 0 ? undefined : getEntry(await this.#entriesOf(index), path);
    if (file !== undefined && file.frontMatter?.manifestError !== "unsupported_type") {
      return this.#outline(mount, index, file, input, fits);
    }
    const key = this.#pageKey(mount, index, "browse", path);
    const offset = continuationOffset(input.cursor, key);
    const entries = (await this.#browseEntries(index, path)).map((entry) =>
      entry.license !== undefined && !servesInFull(entry.license, servedInFull(mount))
        ? { ...entry, describedOnly: true }
        : entry,
    );
    const limit = input.limit ?? BROWSE_DEFAULT_LIMIT;
    const overview = await this.#overviewOf(index, path);
    const diagnostics = await this.#diagnosticsOf(mount, index);
    // The manifest of the folder is no entry of it: the result names it, so that a model told
    // to read the pack's metadata knows where it is.
    const manifest = getEntry(await this.#entriesOf(index), repoManifestPath(path));
    const manifestPath =
      manifest?.kind === "manifest" && manifest.visible
        ? belowMount(mount, manifest.path)
        : undefined;
    const make = (count: number): BrowseResult => ({
      mount: this.summary(mount, index),
      path,
      overview,
      ...(manifestPath === undefined ? {} : { manifestPath }),
      entries: entries.slice(offset, offset + count),
      nextCursor:
        offset + count < entries.length ? nextContinuation(key, offset + count) : undefined,
      diagnostics,
    });
    return {
      status: "ready",
      result: boundedPage(Math.min(limit, Math.max(0, entries.length - offset)), make, fits),
    };
  }

  /**
   * The text of a file the index names: from the store, else fetched from the source, when
   * something can fetch it. `undefined` for a file that is not UTF-8 text (ADR-0077): one whose
   * name says so is never fetched, unless it is small enough to be a Git LFS pointer, which is
   * text; one the store holds the bytes of is not fetched again; and one fetched and found not
   * to be text is remembered, since its bytes are not kept.
   */
  async #textOf(
    mount: M,
    index: ReadableIndex,
    entry: IndexEntry,
    limits: IndexLimits,
  ): Promise<string | undefined> {
    if (
      (isBinaryPath(entry.path as RepoPath) && entry.size > MAX_LFS_POINTER_LENGTH) ||
      this.#notText.has(entry.blobSha)
    ) {
      return undefined;
    }
    const text = await index.blobs.read(entry.blobSha);
    if (text !== undefined) {
      return text;
    }
    // The store holds the bytes of a listed skill's files whatever they are: a body it holds
    // and does not read as text is not text, and there is nothing to fetch.
    if ((await index.blobs.readBytes(entry.blobSha)) !== undefined) {
      return undefined;
    }
    const bytes = await this.#dependencies.fetchBody?.(
      mount,
      entry.blobSha,
      limits.maxReadableFileBytes,
    );
    if (bytes === undefined) {
      // A small picture nobody can fetch is still a picture: the reader is sent to the source.
      if (isBinaryPath(entry.path as RepoPath)) {
        return undefined;
      }
      throw new BodyUnavailableError(entry.path);
    }
    const decoded = decodeText(bytes);
    if (decoded === undefined) {
      if (this.#notText.size >= MAX_REMEMBERED_NOT_TEXT) {
        this.#notText.clear();
      }
      this.#notText.add(entry.blobSha);
    }
    return decoded;
  }

  /**
   * What a Markdown document says of itself for whoever reads it (ADR-0076): the originals it
   * names, each with where its bytes are when it is a file of the mount, and the pictures it
   * links to with their words.
   */
  async #documentFacts(
    mount: M,
    index: ReadableIndex,
    path: RepoPath,
    text: string,
  ): Promise<{ readonly sources: DocumentSource[]; readonly images: DocumentImage[] }> {
    const entries = await this.#entriesOf(index);
    const sources = documentSources(text).map((source): DocumentSource => {
      const resolved = resolveDocumentSource(path, source);
      const entry = resolved === undefined ? undefined : getEntry(entries, resolved);
      const below = entry?.visible === true ? belowMount(mount, entry.path) : undefined;
      return below === undefined
        ? { text: source }
        : { text: source, path: below, url: mount.rawUrl(below) };
    });
    const images = inspectMarkdownLinks(path, text)
      .images.slice(0, MAX_OUTLINE_IMAGES)
      .map((image): DocumentImage => ({ path: image.path, alt: image.alt ?? "" }));
    return { sources, images };
  }

  /**
   * What a read answers for a file whose text is not what the reader wants (ADR-0077): not text,
   * with where the bytes are; or, where the mount's host serves the files kept in Git LFS, a
   * pointer to one, with where the host serves it. Where nothing serves them, a pointer is the
   * text it is, and the reader sees for itself.
   */
  #notReadable(
    mount: M,
    path: RepoPath,
    text: string | undefined,
  ): { readonly sourceUrl: string; readonly lfs?: { readonly size: number } } | undefined {
    if (text === undefined) {
      return { sourceUrl: mount.rawUrl(path) };
    }
    if (mount.lfsUrl === undefined) {
      return undefined;
    }
    const pointer = parseLfsPointer(text);
    return pointer === undefined
      ? undefined
      : { sourceUrl: mount.lfsUrl(path), lfs: { size: pointer.size } };
  }

  /**
   * The outline of a file `browse_repo` was given the path of (ADR-0063): its headings with the
   * offset and the length that read each section, in pages; or why there are none to list. What
   * a license keeps at the source is not outlined: its headings are its content.
   */
  async #outline(
    mount: M,
    index: ReadableIndex,
    entry: IndexEntry,
    input: {
      readonly cursor?: string | undefined;
      readonly limit?: number | undefined;
      readonly headings?: number | undefined;
    },
    fits?: (result: BrowseResult) => boolean,
  ): Promise<{ readonly status: "ready"; readonly result: BrowseResult }> {
    const path = entry.path as RepoPath;
    const limits = { ...this.#dependencies.limits, ...mount.limits };
    const key = this.#pageKey(mount, index, "outline", path);
    const offset = continuationOffset(input.cursor, key);
    const limit = input.headings ?? input.limit ?? BROWSE_DEFAULT_LIMIT;
    const none: FileOutline = {
      path,
      size: entry.size,
      totalLength: undefined,
      headings: [],
      truncated: false,
    };
    let outline = none;
    let headings: readonly FileOutlineHeading[] = [];
    const license = await this.#licenseAt(index, path);
    if (!servesInFull(license, servedInFull(mount))) {
      outline = {
        ...none,
        unavailable: "described_only",
        license,
        sourceUrl: mount.sourceUrl(path),
      };
    } else if (
      entry.kind !== "skill" &&
      entry.kind !== "manifest" &&
      classifyRepoFile(path) !== "markdown"
    ) {
      outline = { ...none, unavailable: "not_markdown" };
    } else if (entry.size > limits.maxReadableFileBytes) {
      outline = { ...none, unavailable: "too_large", sourceUrl: mount.rawUrl(path) };
    } else {
      const text = await this.#textOf(mount, index, entry, limits);
      const unreadable = this.#notReadable(mount, path, text);
      if (text === undefined || unreadable !== undefined) {
        outline = { ...none, unavailable: "not_text", ...unreadable };
      } else {
        const whole = outlineMarkdown(text);
        // A heading says how many rows the tables of its section hold (ADR-0080): a table is
        // had as data from where it stands, and a model is told that it is there.
        const data = dataOfMarkdown(text);
        const rowsOf = new Map<number, number>();
        for (const table of data.tables) {
          const at = sectionAt(whole.headings, table.offset);
          if (at >= 0) {
            rowsOf.set(at, (rowsOf.get(at) ?? 0) + table.rows.length);
          }
        }
        headings = whole.headings.map((heading, at) => {
          const rows = rowsOf.get(at);
          return rows === undefined ? heading : { ...heading, rows };
        });
        // What the document says of itself goes on the first page, with the start of the outline.
        const facts =
          offset === 0 ? await this.#documentFacts(mount, index, path, text) : undefined;
        const tableRows = data.tables.reduce((sum, table) => sum + table.rows.length, 0);
        const where = {
          ...(data.tables.length === 0 || mount.dataUrl === undefined
            ? {}
            : { rows: mount.dataUrl("rows", path) }),
          ...(data.code.length === 0 || mount.dataUrl === undefined
            ? {}
            : { code: mount.dataUrl("code", path) }),
        };
        outline = {
          ...none,
          totalLength: whole.totalLength,
          truncated: whole.truncated,
          ...(facts === undefined || facts.sources.length === 0 ? {} : { sources: facts.sources }),
          ...(facts === undefined ? {} : { images: facts.images }),
          ...(offset !== 0 || data.tables.length === 0
            ? {}
            : { tables: { count: data.tables.length, rows: tableRows } }),
          ...(offset !== 0 || data.code.length === 0 ? {} : { codeBlocks: data.code.length }),
          ...(offset !== 0 || Object.keys(where).length === 0 ? {} : { data: where }),
        };
      }
    }
    const make = (count: number): BrowseResult => ({
      mount: this.summary(mount, index),
      path,
      outline: { ...outline, headings: headings.slice(offset, offset + count) },
      entries: [],
      nextCursor:
        offset + count < headings.length ? nextContinuation(key, offset + count) : undefined,
    });
    return {
      status: "ready",
      result: boundedPage(Math.min(limit, Math.max(0, headings.length - offset)), make, fits),
    };
  }

  /**
   * The language that governs a path, as `language` inherits: the nearest manifest at or above
   * it that declares one. It chooses the word rules a query is read with, as it chose the rules
   * the vectors were built with.
   */
  #languageAt(entries: readonly IndexEntry[], path: RepoPath): string | undefined {
    let directory = path;
    while (true) {
      const manifest = getEntry(entries, repoManifestPath(directory));
      const language = manifest?.kind === "manifest" ? manifest.frontMatter?.language : undefined;
      if (language !== undefined) {
        return language;
      }
      if (directory.length === 0) {
        return undefined;
      }
      directory = parentDirectory(directory);
    }
  }

  /**
   * The sections of a mount nearest in meaning to a query (ADR-0064), where the index keeps the
   * vectors of its sections and an embedder is at hand: `attempted` says whether it was asked,
   * and `nearest` is undefined when the embedder, or the store, did not answer, which is the
   * words' moment to answer alone. `vector` is the query as the embedder read it, where the
   * index answered: what a skill the sections say nothing of is asked for by (`#nearestUnder`).
   * Nothing here throws: the layer is one a search does without.
   */
  async #meaningOf(
    index: ReadableIndex,
    path: RepoPath,
    query: string,
  ): Promise<{
    readonly attempted: boolean;
    readonly nearest: readonly MeaningMatch[] | undefined;
    readonly vector?: Float32Array | undefined;
  }> {
    const meaning = this.#dependencies.meaning;
    const search = index.store.searchByMeaning;
    if (meaning === undefined || search === undefined) {
      return { attempted: false, nearest: undefined };
    }
    try {
      const { vectors } = await meaning.embedder.embed([query], "query");
      const vector = vectors[0];
      if (vector === undefined) {
        return { attempted: true, nearest: undefined };
      }
      const nearest = await search.call(
        index.store,
        path,
        vector,
        meaning.sectionCandidates ?? MEANING_SECTION_CANDIDATES,
      );
      return { attempted: true, nearest, vector };
    } catch {
      return { attempted: true, nearest: undefined };
    }
  }

  /**
   * The sections under one skill's folder nearest in meaning to a query already embedded
   * (ADR-0147): what the meaning says of a skill that stands on a page and is not among the
   * sections the index answered for the mount, which are the nearest of everything in it.
   * None where the store does not answer: the skill is then judged without the meaning, as it
   * was.
   */
  async #nearestUnder(
    index: ReadableIndex,
    directory: RepoPath,
    vector: Float32Array,
  ): Promise<readonly MeaningMatch[]> {
    try {
      return (
        (await index.store.searchByMeaning?.(
          directory,
          vector,
          this.#dependencies.meaning?.sectionCandidates ?? MEANING_SECTION_CANDIDATES,
        )) ?? []
      );
    } catch {
      return [];
    }
  }

  /**
   * The entries among those the words found that the embedding of the index has still to reach
   * (ADR-0126), by path: the ones it is to embed, as the worker of a deployment and the command
   * decide it, whose bodies have no vector yet, or only some of theirs. None where the store
   * does not say.
   */
  async #waitingOf(
    index: ReadableIndex,
    entries: readonly IndexEntry[],
    words: readonly IndexEntry[],
  ): Promise<ReadonlySet<string>> {
    const unembedded = index.store.unembedded;
    if (unembedded === undefined) {
      return new Set();
    }
    const allowed = meaningSearchOf(entries);
    const covered = words.filter((row) => embeddable(row) && allowed(row.path));
    if (covered.length === 0) {
      return new Set();
    }
    const left = await unembedded.call(index.store, [
      ...new Set(covered.map((row) => row.blobSha)),
    ]);
    return new Set(covered.filter((row) => left.has(row.blobSha)).map((row) => row.path));
  }

  /** Whether a search of this index could be answered by meaning as well as by words. */
  #meaningAtHand(index: ReadableIndex): boolean {
    return this.#dependencies.meaning !== undefined && index.store.searchByMeaning !== undefined;
  }

  /**
   * The skills under a path that a query in another language than the folder's finds by their
   * translations (ADR-0146), the one whose translation holds the most of the query first and
   * path order among equals: the findable skills, as the words find them. None for a query the
   * words of the index could have been written for.
   */
  async #translatedFor(
    index: ReadableIndex,
    entries: readonly IndexEntry[],
    path: RepoPath,
    lexemes: readonly string[],
    weights: readonly number[] | undefined,
    language: string | undefined,
  ): Promise<IndexEntry[]> {
    const shareOf = translationSearch(lexemes, weights, language);
    if (shareOf === undefined) {
      return [];
    }
    const key = `${index.id} ${index.version} ${language ?? ""}`;
    let reading = this.#translations.get(key);
    if (reading === undefined) {
      reading = Promise.resolve(new Map<string, ReadonlySet<string>>());
      remember(this.#translations, key, MAX_CACHED_TREES, reading);
    }
    const read = await reading;
    const found: { readonly row: IndexEntry; readonly share: number }[] = [];
    for (const row of entries) {
      const translations = row.frontMatter?.translations;
      if (
        row.kind !== "skill" ||
        !row.searchable ||
        translations === undefined ||
        !isWithinRepoPath(path, row.path as RepoPath)
      ) {
        continue;
      }
      const share = shareOf(
        Object.entries(translations).map(([tag, text]) => ({
          language: tag,
          lexemes: () => {
            const at = `${row.path}\n${tag}`;
            let held = read.get(at);
            if (held === undefined) {
              held = saidLexemes({ name: text.title, description: text.description }, language);
              read.set(at, held);
            }
            return held;
          },
        })),
      );
      if (share > 0) {
        found.push({ row, share });
      }
    }
    return found
      .sort((a, b) => b.share - a.share || compareByteOrder(a.row.path, b.row.path))
      .map((held) => held.row);
  }

  /**
   * The documents among the words' first results one of whose headings names the
   * identifier a query begins with (ADR-0079), in the words' order: the section a number or a
   * name heads is where it is defined, and every other document only mentions it. A document
   * this mount describes without serving is not read for it.
   */
  async #headedBy(
    mount: M,
    index: ReadableIndex,
    words: readonly IndexEntry[],
    leading: string,
  ): Promise<IndexEntry[]> {
    const candidates = words.filter((row) => row.kind === "markdown").slice(0, HEADED_CANDIDATES);
    const headed = await Promise.all(
      candidates.map(async (row) => {
        const license = await this.#licenseAt(index, row.path as RepoPath);
        if (!servesInFull(license, servedInFull(mount))) {
          return false;
        }
        const text = await index.blobs.read(row.blobSha);
        return text !== undefined && isHeadedBy(text, leading);
      }),
    );
    return candidates.filter((_, at) => headed[at] === true);
  }

  /**
   * A result with the sections that matched (ADR-0063), from the document's text: the sections
   * the words rank and the sections the meaning found, fused into one order, the first two of
   * them named; and the text the reranker scores the result by, its best section. A section that
   * holds nothing but its heading is never one of them (ADR-0194): the words leave it to the
   * sections under it, and where the meaning found it, the first of those that holds text is
   * named in its place. A document that is not Markdown, one this mount describes without
   * serving, since its offsets could not be read here, and one whose body is not at hand name no
   * sections and are scored by what the result says of them.
   */
  async #sectionsOf(
    mount: M,
    index: ReadableIndex,
    entries: readonly IndexEntry[],
    item: FindItem,
    context: {
      readonly lexemes: readonly string[];
      readonly weights: readonly number[] | undefined;
      readonly language: string | undefined;
      readonly meaning: { readonly nearest: readonly MeaningMatch[] | undefined };
      /** The paths the words found. */
      readonly found: ReadonlySet<string>;
    },
  ): Promise<Detailed> {
    if (item.kind !== "document") {
      return {
        item,
        candidate: `${item.name}: ${item.description}`,
        words: await this.#skillWords(mount, index, entries, item, context),
      };
    }
    const summarized = [item.title, item.summary].filter((part) => part !== undefined).join(": ");
    const plain: Detailed = { item, candidate: summarized.length > 0 ? summarized : item.path };
    const entry = getEntry(entries, item.path);
    if (entry?.kind !== "markdown") {
      return plain;
    }
    if (!servesInFull(await this.#licenseAt(index, item.path), servedInFull(mount))) {
      return { ...plain, withheld: true };
    }
    const text = await index.blobs.read(entry.blobSha);
    if (text === undefined) {
      return plain;
    }
    const outline = outlineMarkdown(text);
    const { sections: byWords, share: words } = sectionsMatching(text, context.lexemes, {
      language: context.language,
      weights: context.weights,
      limit: SECTION_CANDIDATES,
      outline,
    });
    const byMeaning = sectionsNamedFor(
      text,
      (context.meaning.nearest ?? []).filter((match) => match.path === item.path),
      outline,
    );
    const offsets = fuseRanks(
      [byWords.map((section) => section.offset), byMeaning.map((match) => match.offset)],
      { compare: (a, b) => a - b },
    );
    const sections = offsets.slice(0, MAX_MATCHED_SECTIONS).flatMap((offset): MatchedSection[] => {
      const matched = byWords.find((section) => section.offset === offset);
      if (matched !== undefined) {
        return [matched];
      }
      const near = byMeaning.find((match) => match.offset === offset);
      return near === undefined
        ? []
        : [
            {
              heading: near.heading,
              offset: near.offset,
              length: near.length,
              excerpt: sectionExcerpt(text, near, context.lexemes, context.language),
            },
          ];
    });
    const best = sections[0];
    const candidate =
      best === undefined
        ? `${item.title ?? item.path}: ${item.summary ?? cutChars(text, RERANK_CANDIDATE_CHARS)}`
        : cutChars(embeddingTextOf(item.title, best, text), RERANK_CANDIDATE_CHARS);
    return { item: { ...item, sections }, candidate, words };
  }

  /**
   * The share of a query's words a skill is judged by (ADR-0138): the one its name and
   * description hold, in the original or in one translation, since that is what a skill is
   * chosen by and what counts against it when it holds next to nothing; or, where a section of
   * its own instructions, or of the first of its files the words found, holds enough of the
   * query to vouch, that section's, since a skill found through a passage that says the query
   * is not held against a description that does not. A passage that holds less changes
   * nothing: one word of three stands in some section of every long skill. The texts are read
   * only while nothing vouches yet, and never of a skill this mount describes without serving.
   */
  async #skillWords(
    mount: M,
    index: ReadableIndex,
    entries: readonly IndexEntry[],
    item: Extract<FindItem, { kind: "skill" }>,
    context: {
      readonly lexemes: readonly string[];
      readonly weights: readonly number[] | undefined;
      readonly language: string | undefined;
      readonly found: ReadonlySet<string>;
    },
  ): Promise<number | undefined> {
    if (context.lexemes.length === 0) {
      return undefined;
    }
    const said = saidShare(
      context.lexemes,
      context.weights,
      [
        { name: item.name, description: item.description },
        ...Object.values(item.translations).map((text) => ({
          name: text.title,
          description: text.description,
        })),
      ],
      context.language,
    );
    if (said >= WORDS_CLOSE || item.describedOnly === true) {
      return said;
    }
    const own = item.path ?? joinRepoPath(item.directory, "SKILL.md" as RepoPath);
    const file = item.files.find((candidate) => context.found.has(candidate.path))?.path;
    for (const path of [context.found.has(own) ? own : undefined, file]) {
      const entry = path === undefined ? undefined : getEntry(entries, path);
      if (entry === undefined || (entry.kind !== "markdown" && entry.kind !== "skill")) {
        continue;
      }
      if (
        !servesInFull(await this.#licenseAt(index, entry.path as RepoPath), servedInFull(mount))
      ) {
        continue;
      }
      const text = await index.blobs.read(entry.blobSha);
      if (text !== undefined) {
        const { share } = sectionsMatching(text, context.lexemes, {
          language: context.language,
          weights: context.weights,
          limit: 0,
        });
        if (share >= WORDS_CLOSE) {
          return share;
        }
      }
    }
    return said;
  }

  /**
   * How a result matches the query, from what the search has of it (ADR-0138). A skill is judged
   * by its words where it holds the most of them (`#skillWords`), and holding next to nothing of
   * the query anywhere counts against it where the query could have been written in a language
   * the skill is described in; a query of identifiers alone is not held against one, and neither
   * is a query the words alone searched in another language than the folder's. A document is
   * judged by the section that holds the most of the query, and its words never count against
   * it: a question is asked in other words than the document's. The nearest section and the
   * reranker's score are the evidence of the other two layers, where the search has them; of a
   * document this mount describes without serving neither its words nor its nearest section is
   * said, and the reranker scored what the result says of it.
   */
  #matchOf(
    detailed: Detailed,
    context: {
      readonly entries: readonly IndexEntry[];
      readonly lexemes: readonly string[];
      readonly weights: readonly number[] | undefined;
      readonly language: string | undefined;
      /** Whether the words of this query may count against a skill at all. */
      readonly wordsCount: boolean;
      readonly nearest: ReadonlyMap<string, number>;
      readonly relevance: ReadonlyMap<Detailed, number> | undefined;
    },
  ): FindItem {
    const { item } = detailed;
    const relevance = context.relevance?.get(detailed);
    const scales = this.#dependencies.meaning?.scales;
    if (item.kind === "document") {
      const similarity = detailed.withheld ? undefined : context.nearest.get(item.path);
      const match = matchOf({ words: detailed.words, similarity, relevance }, scales);
      return match === undefined ? item : { ...item, match };
    }
    const match = matchOf(
      {
        words: detailed.words,
        wordsCount:
          context.wordsCount &&
          writtenIn(context.lexemes, context.weights, [
            this.#languageAt(context.entries, item.directory),
            ...Object.keys(item.translations),
          ]),
        similarity: context.nearest.get(item.directory),
        relevance,
      },
      scales,
    );
    return match === undefined ? item : { ...item, match };
  }

  /**
   * The repository manifest that governs a mount: the one in the mounted directory, else the
   * nearest above it. Its rules come from the bodies, so that `get` can hand them over.
   */
  #manifestOf(mount: M, index: ReadableIndex): Promise<MountManifest | undefined> {
    const key = `${index.id} ${index.version} ${mount.address.path}`;
    const cached = this.#manifests.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const loading = this.#entriesOf(index).then(async (entries) => {
      const row = getManifest(entries, mount.address.path);
      if (row === undefined || row.description === undefined) {
        return undefined;
      }
      const text = await index.blobs.read(row.blobSha);
      const split = text === undefined ? undefined : splitFrontMatter(text);
      const ancestors = entries
        .filter(
          (entry) =>
            entry.kind === "manifest" &&
            isWithinRepoPath(parentDirectory(entry.path as RepoPath), mount.address.path),
        )
        .sort((a, b) => b.path.length - a.path.length);
      return {
        path: parseRepoPath(row.path).ok ? (row.path as RepoPath) : undefined,
        name: row.name,
        description: row.description,
        language: ancestors.find((entry) => entry.frontMatter?.language !== undefined)?.frontMatter
          ?.language,
        image: ancestors.find((entry) => entry.frontMatter?.image !== undefined)?.frontMatter
          ?.image,
        // The nearest page a manifest names that this mount can read: one outside the mount
        // is not told to its client.
        start: ancestors
          .flatMap((entry) => {
            const start = parseRepoPath(entry.frontMatter?.start ?? "");
            return start.ok && start.value !== ROOT_PATH ? [start.value] : [];
          })
          .find((start) => isWithinRepoPath(mount.address.path, start)),
        // A listing is of the repository's own address (ADR-0209): the mount of its root is
        // told what the manifest there names, and the mount of a folder nothing.
        listings: mount.address.path === ROOT_PATH ? row.frontMatter?.listings : undefined,
        translations: repoTranslationsOf(row.frontMatter?.translations),
        rules: split?.kind === "found" ? split.body.trim() : "",
      };
    });
    remember(this.#manifests, key, MAX_CACHED_MANIFESTS, loading);
    return loading;
  }

  /** The manifests inside the mount that could not be read. Findings above the mount are not ours. */
  async #diagnosticsOf(mount: M, index: ReadableIndex): Promise<IndexDiagnostic[]> {
    const all = await index.store.diagnostics();
    return all.flatMap((diagnostic) => {
      const below = belowMount(mount, diagnostic.path);
      return below === undefined
        ? []
        : [{ path: below, code: diagnostic.code, message: diagnostic.message }];
    });
  }

  /**
   * What a client is told when it connects: the skills of the mount and how much else there is.
   * Never waits for the index; a commit that is not indexed yet says so instead.
   */
  async catalog(asked: M): Promise<CatalogState> {
    const outcome = await this.#index(asked, 0);
    if (outcome.status !== "ready") {
      return {
        status: outcome.status,
        mount: this.summary(asked, undefined),
        description: asked.description,
      };
    }
    const { index, mount } = outcome;
    const path = mount.address.path;
    const key = `${index.id} ${index.version} ${path}`;
    let loading = this.#catalogs.get(key);
    if (loading === undefined) {
      loading = this.#entriesOf(index).then(async (entries) => {
        const [manifest, diagnostics] = await Promise.all([
          this.#manifestOf(mount, index),
          this.#diagnosticsOf(mount, index),
        ]);
        const skills = listEntries(entries, path, FIND_LIST_SKILLS_MAX, "skills");
        const counts = countEntries(entries, path);
        return {
          overview: await this.#overviewOf(index, path),
          description: mount.description,
          ...catalogGroups(await this.#browseEntries(index, path), BROWSE_DEFAULT_LIMIT),
          manifest:
            manifest === undefined
              ? undefined
              : {
                  name: manifest.name,
                  description: manifest.description,
                  path: manifest.path,
                  hasRules: manifest.rules.length > 0,
                  language: manifest.language,
                  start: manifest.start,
                },
          skills: skills.flatMap((row) => {
            const directory = belowMount(mount, row.skillDir);
            return directory === undefined || row.name === undefined
              ? []
              : [{ name: row.name, directory, description: row.description ?? "" }];
          }),
          skillCount: counts.skills,
          documentCount: counts.documents,
          diagnostics,
        };
      });
      remember(this.#catalogs, key, MAX_CACHED_CATALOGS, loading);
    }
    // How the mount is searched changes as its embedding comes along, so it is not kept with the rest.
    const search = await this.#searchOf(index);
    return {
      status: "ready",
      catalog: {
        mount: this.summary(mount, index),
        ...(await loading),
        ...(search === undefined ? {} : { search }),
      },
    };
  }

  /**
   * How the mount is searched right now (ADR-0064): nothing to say where the words answer alone;
   * else whether the vectors of the index take part, which they do once any exist, and how far
   * the embedding has come where the store counts it.
   */
  async #searchOf(index: ReadableIndex): Promise<MountSearch | undefined> {
    const { store } = index;
    if (this.#dependencies.meaning === undefined || store.searchByMeaning === undefined) {
      return undefined;
    }
    if (store.embeddingProgress === undefined) {
      return { meaning: true, embedding: undefined };
    }
    const embedding = await store.embeddingProgress();
    return {
      meaning:
        embedding !== undefined && (embedding.status === "complete" || embedding.embedded > 0),
      embedding,
    };
  }

  summary(mount: M, index: ReadableIndex | undefined): MountSummary {
    return {
      repository: mount.repository,
      host: mount.address.host,
      ref:
        mount.address.ref === undefined
          ? undefined
          : mount.address.ref.kind === "commit"
            ? mount.address.ref.hash
            : mount.address.ref.name,
      commit: mount.commit,
      ...(mount.newest === undefined ? {} : { newest: mount.newest }),
      path: mount.address.path,
      verified: mount.verified,
      ...(mount.visibility === undefined ? {} : { visibility: mount.visibility }),
      truncated: index?.truncated ?? false,
      skillUri: skillUriPrefix(mount.address),
    };
  }

  /**
   * How much each word of a query counts: by its rarity among the findable entries under the
   * path (ADR-0069), where the store counts them; every word the same where it does not.
   */
  async #weightsOf(
    index: ReadableIndex,
    path: RepoPath,
    lexemes: readonly string[],
  ): Promise<readonly number[] | undefined> {
    const count = index.store.frequencies;
    if (count === undefined || lexemes.length === 0) {
      return undefined;
    }
    const { total, counts } = await count.call(index.store, path, lexemes);
    return queryWeights(total, counts);
  }

  /**
   * The index of the mount's commit, with the mount a result names: the one asked for, or, when
   * the caller hands over an index served in place of that commit's (ADR-0068), the same mount at
   * the commit that index was built from, with the newest commit beside it. Everything read from
   * the index is named after the commit it was built from, and nothing after the one asked for.
   */
  async #index(
    asked: M,
    waitMs: number,
  ): Promise<
    IndexNotReady | { readonly status: "ready"; readonly index: ReadableIndex; readonly mount: M }
  > {
    const outcome = await this.#dependencies.index(asked, waitMs);
    if (outcome.status !== "ready") return outcome;
    const { substitute } = outcome;
    const mount: M =
      substitute === undefined
        ? asked
        : { ...asked, commit: substitute.commit, newest: substitute.newest };
    return { status: "ready", index: outcome.index, mount };
  }

  // The MCP skills extension (ADR-0024): the same index, served as skills and resources.

  /**
   * The repository-root path a skill URI names inside this mount, or `undefined` when the URI
   * is not one of this repository's. A root skill's files carry its name as a directory segment
   * the repository does not have; a real path of that spelling comes first.
   */
  async #pathOfUri(mount: M, index: ReadableIndex, uri: string): Promise<RepoPath | undefined> {
    const parsed = parseSkillUri(uri);
    if (
      parsed === undefined ||
      parsed.address.host !== mount.address.host ||
      parsed.address.owner !== mount.address.owner ||
      parsed.address.repo !== mount.address.repo
    ) {
      return undefined;
    }
    const root = await this.#rootSkill(index);
    if (root !== undefined && (parsed.path === root || parsed.path.startsWith(`${root}/`))) {
      const real = getEntry(await this.#entriesOf(index), parsed.path);
      if (real === undefined) {
        const below = parsed.path === root ? ROOT_PATH : parsed.path.slice(root.length + 1);
        const path = parseRepoPath(below);
        return path.ok ? path.value : undefined;
      }
    }
    return parsed.path;
  }

  /** The name of the skill at the repository root, when there is one. */
  async #rootSkill(index: ReadableIndex): Promise<string | undefined> {
    const root = getEntry(await this.#entriesOf(index), "SKILL.md");
    return root?.kind === "skill" && root.name !== undefined ? root.name : undefined;
  }

  /** The URI of a repository-root path, with a root skill's name segment in front. */
  #uriOf(mount: M, root: string | undefined, path: RepoPath): string {
    const named = root === undefined ? path : joinRepoPath(root as RepoPath, path);
    return formatSkillUri(mount.address, named);
  }

  /** What the listing says about one listed skill: its URI, its front matter and its files. */
  async #skillEntry(
    mount: M,
    index: ReadableIndex,
    root: string | undefined,
    skill: IndexEntry,
  ): Promise<SkillEntry | undefined> {
    const text = await index.blobs.read(skill.blobSha);
    const split = text === undefined ? undefined : splitFrontMatter(text);
    const fields = split?.kind === "found" ? parseFrontMatter(split.source) : undefined;
    if (fields === undefined || !fields.ok) return undefined;
    const files = listSkillResources(await this.#entriesOf(index), skill.skillDir ?? "");
    return {
      uri: this.#uriOf(mount, root, skill.path as RepoPath),
      frontmatter: frontMatterObject(fields.value),
      resources: files.flatMap((file) =>
        file.digest === undefined || file.servedSize === undefined
          ? []
          : [
              {
                uri: this.#uriOf(mount, root, file.path as RepoPath),
                digest: `sha256:${file.digest}`,
                size: file.servedSize,
              },
            ],
      ),
    };
  }

  /**
   * A page of the skills the extension serves inside the mount. Asked as `skills/list` names
   * them (`bounded`), the page holds every such skill while the names and descriptions of the
   * mount's skills fit the bound of `fitSkillListing`, and none over it, whatever the cursor
   * (ADR-0196); asked without, it holds them all, as a program that installs skills reads them.
   */
  async listSkills(
    asked: M,
    input: {
      readonly cursor?: string | undefined;
      readonly limit?: number | undefined;
      readonly bounded?: boolean | undefined;
    },
    waitMs: number,
  ): Promise<IndexNotReady | { readonly status: "ready"; readonly result: SkillsPage }> {
    const outcome = await this.#index(asked, waitMs);
    if (outcome.status !== "ready") return outcome;
    const { index, mount } = outcome;
    const key = this.#pageKey(mount, index, "skills/list", mount.address.path);
    const offset = continuationOffset(input.cursor, key);
    const limit = input.limit ?? SKILLS_PAGE_SIZE;
    const entries = await this.#entriesOf(index);
    const root = await this.#rootSkill(index);
    const page = listListedSkills(entries, mount.address.path, offset, limit, {
      includeRestricted: servedInFull(mount),
    });
    // All of them or none: the first skills of a list would read as the whole of it.
    const none = input.bounded === true && !page.listing.listed;
    const named = none ? [] : page.skills;
    const skills = (
      await Promise.all(named.map((skill) => this.#skillEntry(mount, index, root, skill)))
    ).filter((entry) => entry !== undefined);
    return {
      status: "ready",
      result: {
        skills,
        nextCursor:
          !none && offset + named.length < page.total
            ? nextContinuation(key, offset + named.length)
            : undefined,
        total: page.total,
        mount: this.summary(mount, index),
      },
    };
  }

  /**
   * One listed skill by URI, with the directory it lives in; `undefined` when the URI names no
   * listed skill of this mount.
   */
  async getSkill(
    asked: M,
    uri: string,
    waitMs: number,
  ): Promise<
    | IndexNotReady
    | {
        readonly status: "ready";
        readonly skill: SkillEntry | undefined;
        readonly directory: string | undefined;
        /** Where the answer was read from, as every result names it. */
        readonly mount: MountSummary;
      }
  > {
    const outcome = await this.#index(asked, waitMs);
    if (outcome.status !== "ready") return outcome;
    const { index, mount } = outcome;
    const path = await this.#pathOfUri(mount, index, uri);
    const entry =
      path === undefined || !isWithinRepoPath(mount.address.path, path)
        ? undefined
        : getEntry(await this.#entriesOf(index), path);
    if (entry?.kind !== "skill" || entry.listed !== true) {
      return {
        status: "ready",
        skill: undefined,
        directory: undefined,
        mount: this.summary(mount, index),
      };
    }
    // A described skill is not listed here, so its URI names nothing (ADR-0026).
    if (!servesInFull(entry.frontMatter?.licenseFact ?? NO_LICENSE, servedInFull(mount))) {
      return {
        status: "ready",
        skill: undefined,
        directory: undefined,
        mount: this.summary(mount, index),
      };
    }
    return {
      status: "ready",
      skill: await this.#skillEntry(mount, index, await this.#rootSkill(index), entry),
      directory: entry.skillDir ?? ROOT_PATH,
      mount: this.summary(mount, index),
    };
  }

  /**
   * The bytes a URI names, as the listing digested them, with what the index says about the
   * file; `undefined` when the URI names nothing served.
   */
  async readResource(
    asked: M,
    uri: string,
    waitMs: number,
  ): Promise<
    | IndexNotReady
    | {
        readonly status: "ready";
        readonly resource: Resource | undefined;
        readonly indexed: IndexedFile | undefined;
        /** Where the answer was read from, as every result names it. */
        readonly mount: MountSummary;
      }
  > {
    const outcome = await this.#index(asked, waitMs);
    if (outcome.status !== "ready") return outcome;
    const { index, mount } = outcome;
    const path = await this.#pathOfUri(mount, index, uri);
    const entry =
      path === undefined || !isWithinRepoPath(mount.address.path, path)
        ? undefined
        : getEntry(await this.#entriesOf(index), path);
    if (entry === undefined || entry.digest === undefined)
      return {
        status: "ready",
        resource: undefined,
        indexed: undefined,
        mount: this.summary(mount, index),
      };
    const license = await this.#licenseAt(index, entry.path as RepoPath);
    if (!servesInFull(license, servedInFull(mount))) {
      return {
        status: "ready",
        resource: undefined,
        indexed: undefined,
        mount: this.summary(mount, index),
      };
    }
    const indexed = indexedOf(entry);
    if (entry.kind === "skill") {
      const document = await this.#assembledDocument(mount, index, entry);
      return {
        status: "ready",
        mount: this.summary(mount, index),
        resource:
          document === undefined
            ? undefined
            : { uri, mimeType: "text/markdown", text: document, digest: `sha256:${entry.digest}` },
        indexed: document === undefined ? undefined : indexed,
      };
    }
    const bytes = await index.blobs.readBytes(entry.blobSha);
    if (bytes === undefined)
      return {
        status: "ready",
        resource: undefined,
        indexed: undefined,
        mount: this.summary(mount, index),
      };
    const text = decodeText(bytes);
    return {
      status: "ready",
      mount: this.summary(mount, index),
      resource: {
        uri,
        mimeType: mimeTypeOf(entry.path as RepoPath, text !== undefined),
        ...(text === undefined ? { blob: Buffer.from(bytes).toString("base64") } : { text }),
        digest: `sha256:${entry.digest}`,
      },
      indexed,
    };
  }

  /** The direct children of a directory URI, or `undefined` when it names no directory served here. */
  async readDirectory(
    asked: M,
    uri: string,
    waitMs: number,
  ): Promise<
    | IndexNotReady
    | {
        readonly status: "ready";
        readonly entries: readonly ResourceEntry[] | undefined;
        /** Where the answer was read from, as every result names it. */
        readonly mount: MountSummary;
      }
  > {
    const outcome = await this.#index(asked, waitMs);
    if (outcome.status !== "ready") return outcome;
    const { index, mount } = outcome;
    const root = await this.#rootSkill(index);
    const path = await this.#pathOfUri(mount, index, uri);
    if (path === undefined || !isWithinRepoPath(mount.address.path, path)) {
      return { status: "ready", entries: undefined, mount: this.summary(mount, index) };
    }
    const owned = await this.#skillLicenseAt(index, path);
    if (owned !== undefined && !servesInFull(owned, servedInFull(mount))) {
      return { status: "ready", entries: undefined, mount: this.summary(mount, index) };
    }
    // What a directory holds here is what the extension serves: a file over the read limit is
    // named in the skill's document instead (ADR-0033).
    const children = listDirectory(await this.#entriesOf(index), path, MAX_DIRECTORY_ENTRIES, {
      servedOnly: true,
    });
    if (children.length === 0)
      return { status: "ready", entries: undefined, mount: this.summary(mount, index) };
    return {
      status: "ready",
      mount: this.summary(mount, index),
      entries: children.map((child) => ({
        uri: this.#uriOf(mount, root, child.path as RepoPath),
        name: child.path.slice(child.path.lastIndexOf("/") + 1),
        mimeType:
          child.kind === "directory" ? "inode/directory" : mimeTypeOf(child.path as RepoPath, true),
      })),
    };
  }

  /** The document a listed skill's `SKILL.md` is served as, assembled as it was digested. */
  async #assembledDocument(
    mount: M,
    index: ReadableIndex,
    skill: IndexEntry,
  ): Promise<string | undefined> {
    const text = await index.blobs.read(skill.blobSha);
    if (text === undefined || skill.skillDir === undefined) return undefined;
    const directory = skill.skillDir as RepoPath;
    const entries = await this.#entriesOf(index);
    const manifests = entries
      .filter(
        (row) =>
          row.kind === "manifest" &&
          row.frontMatter?.manifestError === undefined &&
          isWithinRepoPath(parentDirectory(row.path as RepoPath), directory),
      )
      .sort((a, b) => a.path.length - b.path.length);
    const rules = await Promise.all(
      manifests.map(async (row) => ({
        path: row.path as RepoPath,
        text: await index.blobs.read(row.blobSha),
      })),
    );
    // Included paths are repository-root paths: a file of the skill, or a shared page outside
    // it that the index admitted (ADR-0044); either way the index holds it.
    const included = await Promise.all(
      (skill.frontMatter?.include ?? []).map(async (include) => {
        const parsed = parseRepoPath(include);
        const entry = parsed.ok ? getEntry(entries, parsed.value) : undefined;
        return {
          path: parsed.ok ? parsed.value : directory,
          text: entry === undefined ? undefined : await index.blobs.read(entry.blobSha),
        };
      }),
    );
    if (
      rules.some((rule) => rule.text === undefined) ||
      included.some((file) => file.text === undefined)
    ) {
      return undefined;
    }
    const input = skillDocumentInput({
      // An index written while the document named its commit digested that line (ADR-0117).
      ...(index.version < COMMITLESS_DOCUMENT_INDEX_VERSION ? { commit: mount.commit } : {}),
      skill: { path: skill.path as RepoPath, text },
      manifests: rules.map((rule) => ({ path: rule.path, text: rule.text ?? "" })),
      included: included.map((file) => ({ path: file.path, text: file.text ?? "" })),
      // As the index recorded them, so that the document is the one the index digested.
      omitted: skill.frontMatter?.omitted,
    });
    return input === undefined ? undefined : assembleSkillDocument(input);
  }

  async find(
    asked: M,
    input: {
      readonly query?: string | undefined;
      readonly limit?: number | undefined;
      readonly path?: string | undefined;
      readonly cursor?: string | undefined;
    },
    waitMs: number,
    fits?: (result: FindResult) => boolean,
  ): Promise<IndexNotReady | { readonly status: "ready"; readonly result: FindResult }> {
    const outcome = await this.#index(asked, waitMs);
    if (outcome.status !== "ready") {
      return outcome;
    }
    const { index, mount } = outcome;
    const trimmed = input.query?.trim();
    const query = trimmed === undefined || trimmed.length === 0 ? undefined : trimmed;
    const limit = input.limit ?? FIND_DEFAULT_LIMIT;
    const path = this.#scopePath(mount, input.path);
    const key = this.#pageKey(mount, index, "search", path, query ?? "");
    const offset = continuationOffset(input.cursor, key);
    const entries = await this.#entriesOf(index);
    let items: FindItem[];
    let totals: FindResult["totals"];
    let ranking: FindRanking | undefined;
    if (query === undefined) {
      // A listing names every skill: a skill's own files are reached through the skill.
      const skills = listEntries(entries, path, Number.MAX_SAFE_INTEGER, "skills");
      const documents = listEntries(
        entries,
        path,
        Number.MAX_SAFE_INTEGER,
        "documents_outside_skills",
      );
      items = [...skills, ...documents]
        .map((row) => toFindItem(mount, row))
        .filter((item) => item !== undefined);
      totals = countEntries(entries, path);
    } else {
      // The words of the query, read with the rules of the language that governs the searched
      // folder, as the vectors were built (ADR-0063).
      const language = this.#languageAt(entries, path);
      const lexemes = queryLexemes(query, language);
      // Each word weighs by its rarity among the entries searched (ADR-0069), where the store counts.
      const weights = await this.#weightsOf(index, path, lexemes);
      const words = await index.store.search(path, lexemes, weights);
      // A query that is identifiers alone, a number or a name, is ranked by its words (ADR-0079):
      // meaning has nothing to say of it and, fused in, buries the document the words name. It
      // is asked only when the words found nothing.
      const identifiers = queryIdentifiers(query);
      const wordsAlone = identifiers.only && words.length > 0;
      // And the sections nearest in meaning, where the index keeps vectors and an embedder is at
      // hand (ADR-0064): fused with the words' results, or left out when the embedder did not
      // answer, which the result says.
      const meaning = wordsAlone
        ? { attempted: false, nearest: undefined }
        : await this.#meaningOf(index, path, query);
      // While the embedding of the index goes on, the result says how far it is, and an entry
      // it has not reached keeps the place the words gave it (ADR-0126).
      const progress =
        meaning.nearest === undefined ? undefined : await index.store.embeddingProgress?.();
      const waiting =
        progress?.status === "in_progress"
          ? await this.#waitingOf(index, entries, words)
          : new Set<string>();
      // A query in another language than the folder's finds a skill by its translations as
      // well (ADR-0146): the words of the index are not that query's. A query of identifiers
      // alone stays the words' (ADR-0079).
      const translated = wordsAlone
        ? []
        : await this.#translatedFor(index, entries, path, lexemes, weights, language);
      const fused = fuseEntries(entries, words, meaning.nearest, waiting, translated);
      // The documents one of whose headings names the identifier the query begins with
      // stand first, in the words' order, whatever else was found.
      const headed =
        identifiers.leading === undefined
          ? []
          : await this.#headedBy(mount, index, words, identifiers.leading);
      const headedPaths = new Set<string>(headed.map((row) => row.path));
      const rows =
        headed.length === 0
          ? fused
          : [...headed, ...fused.filter((row) => !headedPaths.has(row.path))];
      items = this.#fold({ ...mount, address: { ...mount.address, path } }, entries, rows);
      totals = undefined;
      // How many results stand first for their heading: the documents themselves, or the skill a
      // headed file was folded under.
      const standsFirst = (item: FindItem): boolean =>
        item.kind === "document"
          ? headedPaths.has(item.path)
          : item.files.some((file) => headedPaths.has(file.path));
      let fixed = 0;
      for (const item of items) {
        if (!standsFirst(item)) break;
        fixed += 1;
      }
      // The sections that matched, for the documents of this page and for the first results the
      // reranker scores: their texts are read for it. An index that keeps no vectors is ranked
      // by its words and asks no model, the reranker included: its result says nothing of a
      // ranking, and whoever hands the reader such an index means the words alone (ADR-0144).
      const reranker =
        wordsAlone || !this.#meaningAtHand(index)
          ? undefined
          : this.#dependencies.meaning?.reranker;
      const candidates =
        reranker === undefined
          ? 0
          : (this.#dependencies.meaning?.rerankCandidates ?? RERANK_CANDIDATES);
      const found = new Set(words.map((row) => row.path));
      const detailed = await Promise.all(
        items.slice(0, Math.max(offset + limit, fixed + candidates)).map((item) =>
          this.#sectionsOf(mount, index, entries, item, {
            lexemes,
            weights,
            language,
            meaning,
            found,
          }),
        ),
      );
      // The reranker orders what follows the results that stand first for their heading.
      const rest = detailed.slice(fixed);
      const relevance =
        reranker === undefined ? undefined : await rerankFirst(reranker, query, rest, candidates);
      const reranked = relevance !== undefined;
      detailed.splice(fixed, rest.length, ...rest);
      // How each of them matches the query (ADR-0138): by the similarity of the nearest section
      // of a document, or of a skill and its files, beside its words and the reranker's score.
      const nearest = new Map<string, number>();
      const near = (matches: readonly MeaningMatch[]): void => {
        for (const match of matches) {
          const owner = getEntry(entries, match.path)?.skillDir;
          for (const key of owner === undefined ? [match.path] : [match.path, owner]) {
            nearest.set(key, Math.max(nearest.get(key) ?? match.similarity, match.similarity));
          }
        }
      };
      near(meaning.nearest ?? []);
      // A skill of the page that is not among those sections is asked for under its own folder
      // (ADR-0147): the sections the index answered are the nearest of the whole mount, and a
      // skill the words or a translation found beside them would stand on the page with nothing
      // said of how near it is, which keeps the page from saying that no skill matches. Asked
      // only where the meaning can judge, a bound of the model's scale being said, and not
      // while the index is still being embedded, when a skill may have only some of its vectors.
      const scales = this.#dependencies.meaning?.scales;
      const vector = meaning.vector;
      if (
        vector !== undefined &&
        (scales?.near !== undefined || scales?.far !== undefined) &&
        progress?.status !== "in_progress"
      ) {
        const unsaid = new Set<RepoPath>();
        for (const { item } of detailed.slice(offset, offset + limit)) {
          if (item.kind === "skill" && !nearest.has(item.directory)) {
            unsaid.add(item.directory);
          }
        }
        for (const matches of await Promise.all(
          [...unsaid].map((directory) => this.#nearestUnder(index, directory, vector)),
        )) {
          near(matches);
        }
      }
      // Where the words alone searched, a query that could not have been written in the
      // language of the searched folder found what holds a fragment of it, and what fits it may
      // not be among that: such a search holds its words against nothing.
      const wordsCould = meaning.nearest !== undefined || writtenIn(lexemes, weights, [language]);
      const judged = detailed.map((entry) =>
        this.#matchOf(entry, {
          entries,
          lexemes,
          weights,
          language,
          wordsCount: !identifiers.only && wordsCould,
          nearest,
          relevance,
        }),
      );
      items = [...judged, ...items.slice(detailed.length)];
      ranking = meaning.attempted
        ? {
            meaning: meaning.nearest !== undefined,
            reranked,
            ...(progress?.status === "in_progress"
              ? { embedding: { embedded: progress.embedded, total: progress.total } }
              : {}),
          }
        : wordsAlone && this.#meaningAtHand(index)
          ? { meaning: false, reranked: false, identifiers: true }
          : undefined;
    }
    const diagnostics = await this.#diagnosticsOf(mount, index);
    const make = (count: number): FindResult => ({
      mount: this.summary(mount, index),
      query,
      items: items.slice(offset, offset + count),
      path,
      nextCursor: offset + count < items.length ? nextContinuation(key, offset + count) : undefined,
      totals,
      diagnostics,
      ...(ranking === undefined ? {} : { ranking }),
    });
    return {
      status: "ready",
      result: boundedPage(Math.min(limit, Math.max(0, items.length - offset)), make, fits),
    };
  }

  /**
   * Search results in rank order, with the files of a skill folded under the skill: the skill
   * takes the place of its best-ranked member, so that a model loads the skill rather than a
   * fragment of it. A skill whose files matched, but that did not match itself, is looked up.
   */
  #fold(
    mount: MountContext,
    entries: readonly IndexEntry[],
    rows: readonly IndexEntry[],
  ): FindItem[] {
    interface Group {
      skill: IndexEntry | undefined;
      readonly files: IndexEntry[];
    }
    const groups = new Map<string, Group>();
    const order: ({ readonly group: string } | { readonly row: IndexEntry })[] = [];
    for (const row of rows) {
      const owner = row.skillDir;
      if (owner === undefined || belowMount(mount, owner) === undefined) {
        order.push({ row });
        continue;
      }
      let group = groups.get(owner);
      if (group === undefined) {
        group = { skill: undefined, files: [] };
        groups.set(owner, group);
        order.push({ group: owner });
      }
      if (row.kind === "skill") {
        group.skill = row;
      } else {
        group.files.push(row);
      }
    }
    const unmatched = [...groups]
      .filter(([, group]) => group.skill === undefined)
      .map(([directory]) => directory);
    for (const row of getSkillsAt(entries, unmatched)) {
      const group = row.skillDir === undefined ? undefined : groups.get(row.skillDir);
      if (group !== undefined) {
        group.skill = row;
      }
    }

    const items: FindItem[] = [];
    const push = (row: IndexEntry): void => {
      const item = toFindItem(mount, row);
      if (item !== undefined) {
        items.push(item);
      }
    };
    for (const entry of order) {
      if ("row" in entry) {
        push(entry.row);
        continue;
      }
      const group = groups.get(entry.group);
      const skill = group?.skill === undefined ? undefined : toFindItem(mount, group.skill);
      if (group === undefined || skill === undefined || skill.kind !== "skill") {
        // The skill itself is out of reach: its files stand on their own and say whose they are.
        for (const row of group?.files ?? []) {
          push(row);
        }
        continue;
      }
      const files = group.files.flatMap((row): FindFile[] => {
        const path = belowMount(mount, row.path);
        return path === undefined
          ? []
          : [{ path, title: row.title ?? undefined, summary: row.description ?? undefined }];
      });
      items.push({
        ...skill,
        files: files.slice(0, FIND_MAX_SKILL_FILES),
        moreFiles: Math.max(0, files.length - FIND_MAX_SKILL_FILES),
      });
    }
    return items;
  }

  async skill(
    asked: M,
    wanted: string,
    waitMs: number,
    cursor?: string,
    exactPath = false,
    fits?: (result: SkillResult) => boolean,
  ): Promise<IndexNotReady | { readonly status: "ready"; readonly lookup: SkillLookup }> {
    const outcome = await this.#index(asked, waitMs);
    if (outcome.status !== "ready") {
      return outcome;
    }
    const { index, mount } = outcome;
    const entries = await this.#entriesOf(index);
    const name = exactPath ? wanted : wanted.trim();
    const asDirectory = parseRepoPath(name);
    const directory =
      asDirectory.ok && isWithinRepoPath(mount.address.path, asDirectory.value)
        ? asDirectory.value
        : undefined;
    const byPath = directory === undefined ? undefined : getEntry(entries, directory);
    const found =
      byPath?.kind === "skill"
        ? [byPath]
        : exactPath
          ? []
          : findSkills(entries, mount.address.path, { name, directory }, 10);
    const exact = found.filter((row) => row.name === name || row.skillDir === directory);
    const matches = exact.length > 0 ? exact : found;

    if (matches.length === 0) {
      const listed = listEntries(entries, mount.address.path, MAX_SUGGESTED_SKILLS, "skills");
      const diagnostics = await this.#diagnosticsOf(mount, index);
      const available = listed.flatMap((row) => (row.name === undefined ? [] : [row.path]));
      return { status: "ready", lookup: { kind: "not_found", available, diagnostics } };
    }
    const [skill, ...others] = matches;
    if (skill === undefined || others.length > 0) {
      return {
        status: "ready",
        lookup: {
          kind: "ambiguous",
          directories: matches.map((row) => belowMount(mount, row.skillDir) ?? "."),
        },
      };
    }

    const skillDirectory = belowMount(mount, skill.skillDir);
    if (skillDirectory === undefined || skill.name === undefined) {
      return { status: "ready", lookup: { kind: "unavailable" } };
    }
    const skillName = skill.name;
    const license = skill.frontMatter?.licenseFact ?? NO_LICENSE;
    const serving: SkillServing = {
      license,
      full: servesInFull(license, servedInFull(mount)),
      sourceUrl: mount.sourceUrl(skill.path as RepoPath),
    };
    if (!serving.full) {
      // The license lets the reader know that the skill exists and where; the rest stays at the
      // source (ADR-0026).
      return {
        status: "ready",
        lookup: {
          kind: "found",
          skill: {
            mount: this.summary(mount, index),
            path: skill.path as RepoPath,
            ruleChain: [],
            references: [],
            complete: true,
            nextCursor: undefined,
            name: skillName,
            directory: skillDirectory,
            description: skill.description ?? "",
            license: skill.frontMatter?.license,
            compatibility: skill.frontMatter?.compatibility,
            allowedTools: skill.frontMatter?.allowedTools,
            metadata: skill.frontMatter?.metadata ?? {},
            body: "",
            files: [],
            filesTruncated: false,
            included: [],
            warnings: [...(skill.frontMatter?.warnings ?? [])],
            rules: undefined,
            translations: skillTranslationsOf(skill.frontMatter?.translations),
            serving,
          },
        },
      };
    }
    const text = await index.blobs.read(skill.blobSha);
    if (text === undefined) {
      return { status: "ready", lookup: { kind: "unavailable" } };
    }
    const split = splitFrontMatter(text);
    const files = listSkillFiles(entries, skill.skillDir ?? "", MAX_LISTED_SKILL_FILES + 1);
    const included = await this.#includedFiles(index, skill.frontMatter?.include ?? []);
    const ancestors = entries
      .filter(
        (row) =>
          row.kind === "manifest" &&
          isWithinRepoPath(parentDirectory(row.path as RepoPath), skillDirectory),
      )
      .sort((a, b) => a.path.length - b.path.length);
    const ruleChain: SkillRules[] = [];
    const warnings = [...(skill.frontMatter?.warnings ?? [])];
    let rulesComplete = true;
    for (const ancestor of ancestors) {
      const body =
        ancestor.frontMatter?.manifestError === undefined
          ? await index.blobs.read(ancestor.blobSha)
          : undefined;
      if (body === undefined) {
        rulesComplete = false;
        warnings.push(
          `Applicable rules unavailable: ${ancestor.path}. Read or repair this manifest before using the skill.`,
        );
        continue;
      }
      const parsed = splitFrontMatter(body);
      if (parsed.kind === "found" && parsed.body.trim().length > 0)
        ruleChain.push({
          path: ancestor.path as RepoPath,
          body: parsed.body.trim(),
          truncated: false,
        });
    }
    const contextAvailable = rulesComplete && included.every((file) => file.content !== undefined);
    for (const file of included) {
      if (file.content === undefined) {
        warnings.push(
          `Required file unavailable in this snapshot: ${file.path}. It must be indexed and readable before using the skill.`,
        );
      }
    }
    const key = this.#pageKey(mount, index, "get_skill", skill.path);
    const start = continuationOffset(cursor, key);
    const referenceSources = [
      skill,
      ...ancestors,
      ...entries.filter((entry) => included.some((file) => file.path === entry.path)),
    ];
    const references = await this.#references(
      mount,
      index,
      referenceSources.flatMap((entry) =>
        (entry.frontMatter?.references ?? []).map((reference) => ({
          ...reference,
          source: entry.path,
        })),
      ),
    );
    // What the skill, its rules and its included files link to in other packs (ADR-0120): each
    // file once, with the first file of the skill that names it.
    const packReferences: PackReference[] = [];
    for (const entry of referenceSources) {
      for (const reference of entry.frontMatter?.packReferences ?? []) {
        if (
          !packReferences.some(
            (known) => known.pack === reference.pack && known.path === reference.path,
          )
        ) {
          packReferences.push({ ...reference, source: entry.path });
        }
      }
    }
    // The rules, the body and the included files are one context, read in that order.
    const context = [
      ...ruleChain.map((rule) => rule.body),
      split.kind === "found" ? split.body : text,
      ...included.map((file) => file.content ?? ""),
    ];
    const make = (pageBytes: number): SkillResult => {
      // The page is cut from the context by the function `check` counts a skill's pages with.
      const { parts, consumed, total, tableHead } = pageOfContext(context, start, pageBytes);
      const partAt = (at: number): { content: string; truncated: boolean } =>
        parts[at] ?? { content: "", truncated: false };
      const pagedRules = ruleChain.flatMap((rule, at) => {
        const part = partAt(at);
        return part.content.length === 0
          ? []
          : [{ ...rule, body: part.content, truncated: part.truncated }];
      });
      const body = partAt(ruleChain.length).content;
      const pagedIncluded = included.map((file, at) => {
        if (file.content === undefined) return file;
        const part = partAt(ruleChain.length + 1 + at);
        return { ...file, content: part.content, truncated: part.truncated };
      });
      const nextCursor =
        contextAvailable && start + consumed < total
          ? nextContinuation(key, start + consumed)
          : undefined;
      return {
        mount: this.summary(mount, index),
        path: skill.path as RepoPath,
        ruleChain: pagedRules,
        references,
        ...(packReferences.length === 0 ? {} : { packReferences }),
        complete: contextAvailable && nextCursor === undefined,
        nextCursor,
        name: skillName,
        directory: skillDirectory,
        description: skill.description ?? "",
        license: skill.frontMatter?.license,
        compatibility: skill.frontMatter?.compatibility,
        allowedTools: skill.frontMatter?.allowedTools,
        metadata: skill.frontMatter?.metadata ?? {},
        body,
        ...(tableHead === undefined ? {} : { tableHead }),
        // How much is left, for a skill read in more than one page: the pages a reader that
        // goes on will be given, counted as they will be cut (ADR-0123).
        ...(nextCursor !== undefined
          ? { pagesLeft: countContextPages(context, SKILL_PAGE_BYTES, start + consumed) }
          : contextAvailable && start > 0
            ? { pagesLeft: 0 }
            : {}),
        files: files
          .slice(0, MAX_LISTED_SKILL_FILES)
          .map((file) => belowMount(mount, file))
          .filter((file) => file !== undefined),
        filesTruncated: files.length > MAX_LISTED_SKILL_FILES,
        // In the commit read, where a plain request has the bytes: the address the document
        // carries is the one that stays across commits, and asks for a header (ADR-0117).
        ...(skill.frontMatter?.omitted === undefined
          ? {}
          : {
              oversized: skill.frontMatter.omitted.map((file) => ({
                path: file.path,
                size: file.size,
                sourceUrl: mount.rawUrl(file.path as RepoPath),
              })),
            }),
        included: pagedIncluded,
        warnings,
        rules: pagedRules[0],
        translations: skillTranslationsOf(skill.frontMatter?.translations),
        serving,
      };
    };
    const result = boundedPage(SKILL_PAGE_BYTES, make, fits);
    if (result.nextCursor === nextContinuation(key, start)) {
      throw new ReaderInputError("This context page cannot advance. Read the exact source file.");
    }
    return { status: "ready", lookup: { kind: "found", skill: result } };
  }

  /**
   * Indexed bodies of required files, in declaration order. skill() pages these together with
   * the skill and its rules. Unindexed files stay unavailable even if another read warms a blob.
   * The paths are repository-root paths; a shared page outside the skill directory arrives with
   * the skill even on a mount that does not contain it, as the ancestor rules do (ADR-0044),
   * though `read_repo_file` still cannot read it there by its path.
   */
  async #includedFiles(index: ReadableIndex, include: readonly string[]): Promise<IncludedFile[]> {
    const entries = await this.#entriesOf(index);
    const read = await Promise.all(
      include.map(async (include) => {
        const parsed = parseRepoPath(include);
        if (!parsed.ok) {
          return undefined;
        }
        const entry = getEntry(entries, parsed.value);
        const text =
          entry?.kind === "markdown" || entry?.kind === "json"
            ? await index.blobs.read(entry.blobSha)
            : undefined;
        return { path: parsed.value, text };
      }),
    );
    const included: IncludedFile[] = [];
    for (const file of read) {
      if (file === undefined) {
        continue;
      }
      if (file.text === undefined) {
        included.push({ path: file.path, content: undefined, truncated: false });
        continue;
      }
      included.push({ path: file.path, content: file.text, truncated: false });
    }
    return included;
  }

  /**
   * Reads a page of a text file, or lists a directory. Never waits for the index: the commit's
   * tree answers meanwhile.
   */
  async file(
    asked: M,
    input: {
      readonly path: string;
      readonly offset?: number | undefined;
      readonly limit?: number | undefined;
    },
    fits?: (result: FileResult) => boolean,
  ): Promise<FileLookup> {
    const limits = { ...this.#dependencies.limits, ...asked.limits };
    // The read lists a folder too, so a folder is taken as it is written.
    const wanted = asFolderNamed(input.path);
    let below: RepoPath;
    if (wanted === "." || wanted === "/") {
      // Nothing else can name the mounted root, since an empty path is not a path.
      below = ROOT_PATH;
    } else {
      const parsed = parseRepoPath(wanted);
      if (!parsed.ok || parsed.value.length === 0) {
        return {
          kind: "invalid_path",
          reason: parsed.ok ? "the path is empty" : parsed.error.message,
        };
      }
      below = parsed.value;
    }
    const path = below;
    if (!isWithinRepoPath(asked.address.path, path)) return { kind: "not_found", path };

    const outcome = await this.#index(asked, 0);
    // Publication policy may exclude any path, including declarations. Never guess before it
    // has been validated; a body at hand is not permission to serve a file.
    if (outcome.status !== "ready") return { kind: "not_ready", outcome };
    const { index, mount } = outcome;
    const entries = await this.#entriesOf(index);
    let children: readonly DirectoryListing[] = [];
    const entry = below.length === 0 ? undefined : getEntry(entries, path);
    if (entry?.frontMatter?.manifestError === "unsupported_type")
      return { kind: "not_found", path };
    if (entry === undefined) {
      children = listDirectory(entries, path, MAX_DIRECTORY_ENTRIES + 1);
    }
    if (entry === undefined) {
      const listed = children.flatMap((child) => {
        const childPath = belowMount(mount, child.path);
        return childPath === undefined
          ? []
          : [{ path: childPath, kind: child.kind, size: child.size }];
      });
      if (listed.length === 0) {
        const suggestions = entries
          .filter(
            (entry) =>
              belowMount(mount, entry.path) !== undefined && entry.path.endsWith(`/${below}`),
          )
          .slice(0, 5)
          .map((entry) => entry.path);
        return { kind: "not_found", path: below, suggestions };
      }
      return {
        kind: "directory",
        directory: {
          mount: this.summary(mount, index),
          path: below,
          entries: listed.slice(0, MAX_DIRECTORY_ENTRIES),
          truncated: listed.length > MAX_DIRECTORY_ENTRIES,
        },
      };
    }
    const file = { size: entry.size, hash: entry.blobSha };
    const license = await this.#licenseAt(index, path);
    if (!servesInFull(license, servedInFull(mount))) {
      return { kind: "not_served", path: below, license, sourceUrl: mount.sourceUrl(path) };
    }
    if (file.size > limits.maxReadableFileBytes) {
      return {
        kind: "too_large",
        path: below,
        size: file.size,
        limit: limits.maxReadableFileBytes,
        sourceUrl: mount.rawUrl(path),
      };
    }

    const text = await this.#textOf(mount, index, entry, limits);
    const unreadable = this.#notReadable(mount, path, text);
    if (text === undefined || unreadable !== undefined) {
      return {
        kind: "not_text",
        path: below,
        ...(unreadable ?? { sourceUrl: mount.rawUrl(path) }),
      };
    }
    const references = await this.#references(mount, index, entry.frontMatter?.references ?? []);
    const packReferences = entry.frontMatter?.packReferences ?? [];
    // The originals a document was made from are named on its first page (ADR-0076).
    const sources =
      (input.offset ?? 0) === 0 && entry.kind === "markdown"
        ? (await this.#documentFacts(mount, index, path, text)).sources
        : [];
    const make = (length: number): FileResult => {
      // A page the reader cuts, where no length was asked or the one asked did not fit, ends at
      // the end of a line; a length that was asked for and fits is given as measured, since it
      // is how a section is read.
      const page = pageOfText(text, input.offset ?? 0, length, {
        atLineEnd: input.limit === undefined || length < input.limit,
      });
      const linked =
        page.content.length === text.length
          ? packReferences
          : packReferences.filter((reference) => page.content.includes(reference.href));
      return {
        // A page lists the links within it: a section read is not told of the rest of the file's.
        references:
          page.content.length === text.length
            ? references
            : references.filter((reference) => page.content.includes(reference.href)),
        ...(linked.length === 0 ? {} : { packReferences: linked }),
        ...(sources.length === 0 ? {} : { sources }),
        mount: this.summary(mount, index),
        path: below,
        ...page,
        requestedLength: input.limit,
      };
    };
    const page = boundedPage(input.limit ?? READ_FILE_DEFAULT_LIMIT, make, fits);
    if (page.nextOffset !== undefined && page.content.length === 0) {
      throw new ReaderInputError("This file page cannot advance. Use a larger page limit.");
    }
    return { kind: "found", file: page, indexed: indexedOf(entry) };
  }

  /**
   * The Markdown files a data read looks at (ADR-0080): the file the path names, or every
   * document and skill under the folder it names, in path order, which is the order a set is
   * read in; with the page of them a cursor begins at. `undefined` when the path names neither.
   */
  async #dataFiles(
    mount: M,
    index: ReadableIndex,
    path: RepoPath,
  ): Promise<readonly IndexEntry[] | undefined> {
    const entries = await this.#entriesOf(index);
    const readable = (entry: IndexEntry): boolean =>
      entry.visible &&
      (entry.kind === "markdown" || entry.kind === "skill") &&
      belowMount(mount, entry.path) !== undefined;
    const file = path.length === 0 ? undefined : getEntry(entries, path);
    if (file !== undefined) {
      return readable(file) ? [file] : undefined;
    }
    const under = entries.filter(
      (entry) => readable(entry) && isWithinRepoPath(path, entry.path as RepoPath),
    );
    return under.length === 0
      ? undefined
      : [...under].sort((a, b) => compareByteOrder(a.path, b.path));
  }

  /**
   * A page of what the Markdown files under a path hold as data (ADR-0080), by whole files: the
   * files from the cursor on are read until `full` says the page holds enough, or as many files
   * were read as a page reads. A file this mount describes without serving, one over the read
   * limit and one whose text is not at hand are passed over: what cannot be read here has no
   * data to give here.
   */
  async #dataPage<T>(
    asked: M,
    input: { readonly path?: string | undefined; readonly cursor?: string | undefined },
    operation: string,
    filter: string,
    collect: (file: RepoPath, text: string) => readonly T[],
    full: (collected: readonly T[]) => boolean,
  ): Promise<
    | { readonly kind: "not_ready"; readonly outcome: IndexNotReady }
    | { readonly kind: "not_found"; readonly path: RepoPath }
    | {
        readonly kind: "found";
        readonly mount: MountSummary;
        readonly path: RepoPath;
        readonly items: readonly T[];
        readonly nextCursor: string | undefined;
      }
  > {
    const path = this.#scopePath(asked, input.path);
    const outcome = await this.#index(asked, 0);
    if (outcome.status !== "ready") return { kind: "not_ready", outcome };
    const { index, mount } = outcome;
    const files = await this.#dataFiles(mount, index, path);
    if (files === undefined) return { kind: "not_found", path };
    const limits = { ...this.#dependencies.limits, ...mount.limits };
    const key = this.#pageKey(mount, index, operation, path, filter);
    const start = continuationOffset(input.cursor, key);
    const items: T[] = [];
    let at = start;
    while (at < files.length && at - start < DATA_PAGE_MAX_FILES && !full(items)) {
      const entry = files[at] as IndexEntry;
      at += 1;
      const file = entry.path as RepoPath;
      if (entry.size > limits.maxReadableFileBytes) continue;
      if (!servesInFull(await this.#licenseAt(index, file), servedInFull(mount))) continue;
      const text = await this.#textOf(mount, index, entry, limits).catch((error: unknown) => {
        if (error instanceof BodyUnavailableError) return undefined;
        throw error;
      });
      if (text === undefined) continue;
      for (const item of collect(file, text)) {
        items.push(item);
      }
    }
    return {
      kind: "found",
      mount: this.summary(mount, index),
      path,
      items,
      nextCursor: at < files.length ? nextContinuation(key, at) : undefined,
    };
  }

  /**
   * The tables of a document, or of every document under a folder, as data (ADR-0080): each
   * with the file and the section it stands in, the names of its columns and its rows, in
   * reading order, a page at a time by whole files. `heading` keeps the tables whose heading
   * path holds every word of it. Never waits for the index.
   */
  async rows(
    asked: M,
    input: {
      readonly path?: string | undefined;
      readonly heading?: string | undefined;
      readonly cursor?: string | undefined;
      readonly limit?: number | undefined;
    },
  ): Promise<
    | { readonly kind: "not_ready"; readonly outcome: IndexNotReady }
    | { readonly kind: "not_found"; readonly path: RepoPath }
    | { readonly kind: "found"; readonly result: RowsResult }
  > {
    const limit = input.limit ?? DATA_ROWS_DEFAULT_LIMIT;
    const wanted = headingFilter(input.heading);
    let rows = 0;
    let chars = 0;
    const page = await this.#dataPage<DataTable>(
      asked,
      input,
      "rows",
      input.heading ?? "",
      (file, text) => {
        const headings = outlineMarkdown(text).headings;
        const paths = headingPaths(headings);
        return dataOfMarkdown(text).tables.flatMap((table): DataTable[] => {
          const heading = paths[sectionAt(headings, table.offset)] ?? [];
          if (!wanted(heading)) return [];
          rows += table.rows.length;
          for (const row of table.rows) {
            for (const cell of row) chars += cell.length;
          }
          return [{ path: file, heading, columns: table.columns, rows: table.rows }];
        });
      },
      () => rows >= limit || chars >= DATA_PAGE_MAX_CHARS,
    );
    if (page.kind !== "found") return page;
    return {
      kind: "found",
      result: {
        mount: page.mount,
        path: page.path,
        tables: page.items,
        rowCount: rows,
        nextCursor: page.nextCursor,
      },
    };
  }

  /**
   * The fenced code blocks of a document, or of every document under a folder, as data
   * (ADR-0080), as {@link Reader.rows} answers the tables.
   */
  async code(
    asked: M,
    input: {
      readonly path?: string | undefined;
      readonly heading?: string | undefined;
      readonly cursor?: string | undefined;
      readonly limit?: number | undefined;
    },
  ): Promise<
    | { readonly kind: "not_ready"; readonly outcome: IndexNotReady }
    | { readonly kind: "not_found"; readonly path: RepoPath }
    | { readonly kind: "found"; readonly result: CodeResult }
  > {
    const limit = input.limit ?? DATA_CODE_DEFAULT_LIMIT;
    const wanted = headingFilter(input.heading);
    let blocks = 0;
    let chars = 0;
    const page = await this.#dataPage<DataCodeBlock>(
      asked,
      input,
      "code",
      input.heading ?? "",
      (file, text) => {
        const headings = outlineMarkdown(text).headings;
        const paths = headingPaths(headings);
        return dataOfMarkdown(text).code.flatMap((block): DataCodeBlock[] => {
          const heading = paths[sectionAt(headings, block.offset)] ?? [];
          if (!wanted(heading)) return [];
          blocks += 1;
          chars += block.text.length;
          return [{ path: file, heading, language: block.language, text: block.text }];
        });
      },
      () => blocks >= limit || chars >= DATA_PAGE_MAX_CHARS,
    );
    if (page.kind !== "found") return page;
    return {
      kind: "found",
      result: {
        mount: page.mount,
        path: page.path,
        blocks: page.items,
        nextCursor: page.nextCursor,
      },
    };
  }

  /**
   * Whether a file of the mount is served, for whoever sends its bytes as they are (ADR-0077):
   * the file the index lists at `path`, visible and served in full under its license, or why
   * not. Never waits for the index, and reads no body.
   */
  async rawFile(
    asked: M,
    wanted: string,
  ): Promise<
    | { readonly kind: "served"; readonly path: RepoPath; readonly size: number }
    | { readonly kind: "not_ready"; readonly outcome: IndexNotReady }
    | { readonly kind: "invalid_path"; readonly reason: string }
    | { readonly kind: "not_found"; readonly path: string }
    | { readonly kind: "not_served"; readonly path: RepoPath; readonly license: LicenseFact }
  > {
    const parsed = parseRepoPath(wanted);
    if (!parsed.ok || parsed.value.length === 0) {
      return {
        kind: "invalid_path",
        reason: parsed.ok ? "the path is empty" : parsed.error.message,
      };
    }
    const path = parsed.value;
    if (!isWithinRepoPath(asked.address.path, path)) return { kind: "not_found", path };
    const outcome = await this.#index(asked, 0);
    if (outcome.status !== "ready") return { kind: "not_ready", outcome };
    const { index, mount } = outcome;
    const entry = getEntry(await this.#entriesOf(index), path);
    if (entry === undefined || !entry.visible || entry.frontMatter?.manifestError !== undefined) {
      return { kind: "not_found", path };
    }
    const license = await this.#licenseAt(index, path);
    if (!servesInFull(license, servedInFull(mount))) {
      return { kind: "not_served", path, license };
    }
    return { kind: "served", path, size: entry.size };
  }

  /** Everything the mount offers, up to `listLimit` skills and as many documents. Never waits. */
  async overview(
    asked: M,
    listLimit: number,
  ): Promise<IndexNotReady | { readonly status: "ready"; readonly overview: MountOverview }> {
    const outcome = await this.#index(asked, 0);
    if (outcome.status !== "ready") {
      return outcome;
    }
    const { index, mount } = outcome;
    const path = mount.address.path;
    const entries = await this.#entriesOf(index);
    const [diagnostics, manifest, groups] = await Promise.all([
      this.#diagnosticsOf(mount, index),
      this.#manifestOf(mount, index),
      this.#browseEntries(index, path),
    ]);
    const counts = countEntries(entries, path);
    const folders = groups.filter((entry) => entry.kind === "directory");
    const skills = listEntries(entries, path, listLimit, "skills");
    const documents = listEntries(entries, path, listLimit, "documents_outside_skills");
    const search = await this.#searchOf(index);
    return {
      status: "ready",
      overview: {
        overview: await this.#overviewOf(index, path),
        ...(search === undefined ? {} : { search }),
        mount: this.summary(mount, index),
        groups: folders.slice(0, BROWSE_DEFAULT_LIMIT),
        groupCount: folders.filter(holdsSomething).length,
        manifest,
        license: await this.#licenseAt(index, path),
        skillCount: counts.skills,
        documentCount: counts.documents,
        skills: skills.flatMap((row) => {
          const directory = belowMount(mount, row.skillDir);
          return directory === undefined || row.name === undefined
            ? []
            : [
                {
                  name: row.name,
                  directory,
                  description: row.description ?? "",
                  warnings: row.frontMatter?.warnings ?? [],
                  translations: skillTranslationsOf(row.frontMatter?.translations),
                },
              ];
        }),
        documents: documents.flatMap((row) => {
          const item = toFindItem(mount, row);
          return item?.kind === "document" ? [item] : [];
        }),
        diagnostics,
      },
    };
  }
}
