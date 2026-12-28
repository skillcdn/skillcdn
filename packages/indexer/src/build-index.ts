import { setImmediate } from "node:timers/promises";
import type {
  IndexEntry,
  SnapshotDiagnostic,
  SnapshotIndex,
  StoredTranslation,
} from "@skillcdn/core";
import {
  type AddressHost,
  assembleSkillDocument,
  type BlobStore,
  baseName,
  blobFileUrl,
  classifyLicenseFile,
  classifyRepoFile,
  DEFAULT_DOCUMENT_DIRECTORIES,
  DomainError,
  decodeText,
  describeLicense,
  describeListingProblem,
  describeOmittedFile,
  documentDerivation,
  documentSources,
  fragmentOf,
  fragmentResolver,
  type GitHost,
  GitHostError,
  type IndexLimits,
  inspectMarkdownLinks,
  isBinaryPath,
  isExcludedPath,
  isHiddenPath,
  isHiddenSkill,
  isLicenseFileName,
  isReadmePath,
  isServedPath,
  isSharedIncludePath,
  isWithinRepoPath,
  joinRepoPath,
  type LicenseFact,
  MAX_LICENSE_TEXT_LENGTH,
  type MarkdownLinkLimit,
  nearestDirectoryAtOrAbove,
  type OmittedFile,
  outlineMarkdown,
  owningSkillDirectory,
  parentDirectory,
  parseRepoManifest,
  parseSkillManifest,
  preferredLicenseFile,
  quotationStandsIn,
  quotationsOf,
  type RepoCoordinates,
  type RepoFileKind,
  type RepoPath,
  ROOT_PATH,
  relativeRepoPath,
  repoManifestPath,
  resolveDocumentSource,
  resolveLicense,
  resolveLocalLink,
  type SectionRange,
  type ServedScope,
  type SkillListingProblem,
  searchFieldsOf,
  searchVectorOf,
  selectReadmePaths,
  serializeSearchVector,
  skillDocumentInput,
  skillListingProblem,
  splitFrontMatter,
  summarizeMarkdown,
  type TreeEntry,
} from "@skillcdn/core";
import { gitBlobHash, sha256Hex } from "./git-hash.js";

/**
 * The version of the reading rules: what is served, what is searched, how a document is
 * summarized. Bump it when a change would make the index of a commit come out differently. The
 * snapshot row keeps the version it was written with, and a commit indexed under an older one
 * is rebuilt when it is next asked for (`ensureSnapshot` in @skillcdn/db); without the bump, a
 * deployment keeps serving what the old rules produced until the repository moves on.
 *
 * 11: the search vector is built here, with the word rules of the pack's language (ADR-0063).
 * 12: a hyphenated code with a digit part, or across scripts, is a word of the vector beside its
 *     parts (ADR-0069).
 * 13: the headings of a document weigh with the words of its path, above its body (ADR-0069); a
 *     dead local link, a picture without words, a picture or an original that is not there, and a
 *     skill's reference to a file that is not text are diagnostics (ADR-0076).
 * 14: a token joined by slashes or dots is a word of the vector beside the words it joins
 *     (ADR-0078).
 * 15: a link's fragment names a section of the file it points to, kept with the reference as
 *     the offset and the length that read it; a fragment that names no section is a diagnostic;
 *     the references of a file are bounded by the files they name (ADR-0082).
 * 16: a document that says it is derived from other documents is marked, and each of its block
 *     quotes is held against the section its last line links to (ADR-0083).
 *
 * 17 was on `main` alone, for a declaration that was taken out again (ADR-0089), and is not used
 * again, so that an index written under that 17 is rebuilt.
 * 18: a name written with underscores is a word of the vector beside its parts (ADR-0100).
 * 19: a name joined by capitals, in a name, a title, a path or a heading, is a word of the vector
 *     beside the words it is joined of (ADR-0114).
 * 20: the document a skill is served as names no commit, and a file left out of it by what the
 *     file holds, so that its digest changes with the skill and not with the repository
 *     (ADR-0117).
 * 21: a manifest names the page an agent reads first, `start`, which is served as a document
 *     wherever it stands; a path that names no served Markdown document is a diagnostic
 *     (ADR-0119).
 * 22: a link whose destination is a skill URI names a file of another pack, kept with the file
 *     that holds it; one under the scheme that is no skill URI is a diagnostic (ADR-0120).
 * 23: the links of a document are bounded by their number alone, whatever number of files they
 *     name; a file whose links were not all inspected is told which bound it passed, and leaves
 *     the index whole unless it is a skill's links to Markdown files that were cut (ADR-0186).
 * 24: no line of a list item or of a quote is the first paragraph a document is described by:
 *     the line that carries an item on and an item's second paragraph are skipped with it.
 * 25: a license text that reserves its content is restrictive whatever license it names for a
 *     part, and a permissive one goes by the license it names first.
 * 26: a license text that says of a part that all rights in it are reserved, or that forbids
 *     passing the content on without a verb such as `may not`, is restrictive, and so is a
 *     `license` field that points elsewhere and keeps the content in its own words. What such
 *     words are said of decides, in a sentence, a label, a table or under a heading: the content
 *     is kept, a logo or a vendored package keeps nothing of it. A `license` field is read for
 *     the names of licenses in words, the addresses of their pages, and a name beside the file
 *     that holds its text (`MIT, see LICENSE`). The
 *     manifest at the root says where the pack is listed, `listings`, kept with it as written
 *     (ADR-0209). The destinations and the titles of a file's links are read within a
 *     multiple of its length, and a file is told when the links behind that bound were not
 *     inspected.
 *     The first paragraph a document is described by is the one a renderer shows: code indented
 *     under no paragraph is none, a block opened in a list item ends with the item, and a
 *     numbered line right under a paragraph opens a list only at 1.
 */
export const INDEX_VERSION = 26;

/**
 * The lowest version of the reading rules whose index is still served while the commit is
 * rebuilt under `INDEX_VERSION` (ADR-0068). Raised along with `INDEX_VERSION` only when a version
 * changes the entries in a way the reader of the new one cannot read; left where it is otherwise,
 * so that a change of the rules takes no pack down while its commits are rebuilt.
 */
export const MIN_SERVABLE_INDEX_VERSION = 11;

const MAX_DIAGNOSTICS = 50;
const FETCH_CONCURRENCY = 8;
/** Under this many bodies to fetch, one request per file is cheaper than an archive. */
const ARCHIVE_THRESHOLD = 4;
/**
 * What one request per file costs, counted in bytes of archive, when the two ways of fetching
 * the bodies are weighed against each other (ADR-0077): a call spends the host's rate limit and
 * a round trip, an archive the download of every file of the commit, the originals that are
 * never read included. The archive is taken when it is not larger than the bodies needed plus
 * this much per body.
 */
const PER_FILE_FETCH_COST_BYTES = 1_048_576;
/** Follow local Markdown references this many edges beyond an already served file. */
const MAX_REFERENCE_DEPTH = 8;

/** What passed a bound of the link inspection, as a diagnostic names it. */
function passedBound({ kind, maximum }: MarkdownLinkLimit): string {
  switch (kind) {
    case "length":
      return `more than ${maximum} characters`;
    case "reading":
      return `links that take more than ${maximum} times its length to read`;
    case "links":
      return `more than ${maximum} links to Markdown files`;
    case "files":
      return `links to more than ${maximum} Markdown files`;
    case "images":
      return `more than ${maximum} pictures`;
    case "others":
      return `more than ${maximum} links to files that are not Markdown`;
  }
}

/**
 * Whether a bound cut links to Markdown files: the only links that make a file readable, so the
 * only ones whose loss can leave a file out of what is served.
 */
const cutsReferences = (limit: MarkdownLinkLimit): boolean =>
  limit.kind !== "images" && limit.kind !== "others";

/**
 * What a file is told whose links were not all inspected (ADR-0186): the bounds it passed, what
 * that leaves undone, and what mends it. A document is told that the files of a document
 * directory are indexed all the same, which they are whether or not a link names them; a skill
 * is told what its links may have left unread, when the ones cut were links to Markdown files.
 * Links that took too much reading are mended where they stand, the other bounds by fewer links.
 */
function referenceLimitMessage(limits: readonly MarkdownLinkLimit[], skill: boolean): string {
  const passed = limits.map(passedBound).join(" and ");
  const whole = limits.some((limit) => limit.kind === "length");
  const found = whole
    ? `${passed}, so its links were not inspected: a dead link among them is not reported`
    : `${passed}: the rest were not inspected, so a dead link among them is not reported`;
  // Only links that open inside one another are read more than once.
  const closed = limits.some((limit) => limit.kind === "reading")
    ? "close each link before the next one opens"
    : undefined;
  if (skill) {
    const unread = limits.some(cutsReferences)
      ? " and a file outside the skill's folder that only they name is not served"
      : "";
    const mend = whole
      ? "split the file into smaller files"
      : (closed ?? "split the list over several files of the skill, or name fewer files");
    return `${found}${unread}; ${mend}`;
  }
  const mend =
    closed ??
    (limits.some((limit) => limit.kind === "links")
      ? "split the map into smaller maps"
      : "split the file into smaller files");
  return `${found}; every file under a document directory is still indexed; ${mend} to have every link inspected`;
}

export interface BuildIndexOptions {
  /** Only the reading side of the port: a tree, and bodies by hash. */
  readonly gitHost: Pick<GitHost, "getTree" | "readBlob" | "readArchive">;
  readonly blobStore: BlobStore;
  readonly coordinates: RepoCoordinates;
  /**
   * The repository as its host spells it, for the URLs the index records (ADR-0033); left out,
   * the coordinates stand in, which an address spells as the caller typed it.
   */
  readonly repository?: {
    readonly host: AddressHost;
    readonly owner: string;
    readonly name: string;
  };
  /**
   * Where the bytes of a file are at the source, for the files the index names with their
   * source (ADR-0033); left out, the host's address of the file by what it holds, which no
   * push moves (ADR-0117). A directory read as a working tree names its files on disk.
   */
  readonly rawUrl?: (path: RepoPath) => string;
  readonly commit: string;
  readonly limits: IndexLimits;
  readonly signal: AbortSignal;
  /**
   * How the build gives the process back while it reads the bodies, every {@link TEXT_PER_TURN}
   * characters (ADR-0106); left out, the next turn of the event loop, so that a server indexing
   * in the process that answers its requests goes on answering them.
   */
  readonly pause?: (() => Promise<void>) | undefined;
  /**
   * Told of every file the tree has and the index does not serve, with why (ADR-0174): for
   * whoever reports a working tree to its author. The index is the same with or without it.
   */
  readonly unserved?: ((path: RepoPath, reason: UnservedReason) => void) | undefined;
}

/**
 * Why a file the tree has is not served, decided by the scope the index was built with, the
 * first of these that holds:
 * - `excluded`: a manifest's `exclude` names it or a directory above it, or its own manifest
 *   was excluded;
 * - `closed`: a manifest above it could not be read, which closes what that manifest governs;
 * - `hidden`: a name on its path begins with a dot, and nothing declares it;
 * - `outside`: it is in no skill and under none of the directories documents are read from
 *   where it stands, which are `documents`, as paths from the root: those the manifest at
 *   `manifest` declares, or the default where no manifest governs the file.
 */
export type UnservedReason =
  | { readonly kind: "excluded" | "closed" | "hidden" }
  | {
      readonly kind: "outside";
      readonly manifest: RepoPath | undefined;
      readonly documents: readonly RepoPath[];
    };

/**
 * How much text the build reads, parses and makes a search vector of between two turns of the
 * event loop (ADR-0106): a few tens of milliseconds of the work, far below what a request waits
 * for without noticing, and the turns themselves cost nothing to speak of.
 */
export const TEXT_PER_TURN = 64 * 1024;

interface Candidate {
  readonly entry: TreeEntry;
  readonly kind: RepoFileKind;
}

/** The kinds whose bodies are fetched and searched. */
const DOCUMENT_KINDS: readonly RepoFileKind[] = ["markdown", "json"];

const byPath = (a: Candidate, b: Candidate): number => (a.entry.path < b.entry.path ? -1 : 1);

/** Raw front-matter can contain translations meant only for the human-facing page. */
function summarizeSearchableMarkdown(text: string) {
  const split = splitFrontMatter(text);
  return summarizeMarkdown(split.kind === "unterminated" ? "" : text);
}

/** Translations as the index stores them: only the fields that are there. */
function storedTranslations(
  translations: Readonly<
    Record<
      string,
      {
        readonly title?: string | undefined;
        readonly name?: string | undefined;
        readonly description?: string | undefined;
      }
    >
  >,
): Readonly<Record<string, StoredTranslation>> | undefined {
  const stored: Record<string, StoredTranslation> = {};
  for (const [tag, entry] of Object.entries(translations)) {
    stored[tag] = {
      ...(entry.title === undefined ? {} : { title: entry.title }),
      ...(entry.name === undefined ? {} : { name: entry.name }),
      ...(entry.description === undefined ? {} : { description: entry.description }),
    };
  }
  return Object.keys(stored).length === 0 ? undefined : stored;
}

/** Runs `work` over `items` with a bounded number in flight. Stops at the first failure. */
async function forEachConcurrently<T>(
  items: readonly T[],
  concurrency: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      if (item !== undefined) {
        await work(item);
      }
    }
  });
  await Promise.all(runners);
}

/**
 * Reads one commit into an index: lists the tree, fetches the bodies of the files that are
 * searched, and parses them with the parser of the format. Repository content is data throughout:
 * nothing is executed, symlinks and submodules are not followed, and every limit turns "too
 * much" into a partial index that says so, or into a diagnostic where no file is left out
 * (ADR-0186), never into a failure.
 *
 * The bodies come in three rounds. The manifests (SKILLCDN.md) and the skills (SKILL.md) first,
 * because they decide which other files are served at all, and because when a repository is
 * over the limits they are what must survive; then the documents that are served; then every
 * other file of the skills the skills extension may list, so that each has a digest.
 */
export async function buildSnapshotIndex(options: BuildIndexOptions): Promise<SnapshotIndex> {
  const { gitHost, blobStore, coordinates, commit, limits, signal } = options;
  const pause = options.pause ?? (() => setImmediate());
  // What has been read since the process was last given back; the awaits between the reads do not
  // give it back when the bodies are in hand, since they resolve before any request is looked at.
  let readSinceTurn = 0;
  const breathe = async (characters: number): Promise<void> => {
    readSinceTurn += characters;
    if (readSinceTurn >= TEXT_PER_TURN) {
      readSinceTurn = 0;
      await pause();
      signal.throwIfAborted();
    }
  };
  const tree = await gitHost.getTree(coordinates, commit);
  signal.throwIfAborted();
  // A listing that may be missing a manifest cannot be published: a manifest that was never seen
  // would not withhold what it governs, and the defaults would publish in its place.
  if (tree.truncated) {
    throw new DomainError("indexer.tree_truncated", "the tree listing is incomplete");
  }

  let truncated = false;
  // Declarations survive tree admission before support files. Their presence is a boundary even
  // if their bodies exceed a later limit. An exact SKILL.md also declares a hidden skill root.
  const declarationRank = (path: RepoPath): number => {
    const kind = classifyRepoFile(path);
    return kind === "manifest" ? 0 : kind === "skill" ? 1 : 2;
  };
  const depth = (path: RepoPath): number => path.split("/").length;
  const files = tree.entries
    .filter((entry) => entry.type === "file" || classifyRepoFile(entry.path) === "manifest")
    .sort(
      (a, b) =>
        declarationRank(a.path) - declarationRank(b.path) ||
        (classifyRepoFile(a.path) === "manifest" ? depth(a.path) - depth(b.path) : 0) ||
        (a.path < b.path ? -1 : 1),
    );
  if (files.length > limits.maxTreeEntries) {
    // Manifests sort first, so the first entry over the limit says whether one would be lost.
    const first = files[limits.maxTreeEntries];
    if (first !== undefined && classifyRepoFile(first.path) === "manifest") {
      throw new DomainError(
        "indexer.tree_truncated",
        "the tree holds more manifests than the tree limit admits",
      );
    }
    files.length = limits.maxTreeEntries;
    truncated = true;
  }
  const candidates: Candidate[] = files.map((entry) => ({
    entry,
    kind: classifyRepoFile(entry.path),
  }));
  // Every file of the commit, whether or not it is indexed: a manifest may point at one as its
  // picture (ADR-0031), and a picture is a file the tree has, or nothing.
  const treeFiles = new Set(
    tree.entries.filter((entry) => entry.type === "file").map((entry) => entry.path),
  );

  // What the index holds, admitted in the order of the rounds and within the limits. A file over
  // the per-file limit is not fetched, but it is not lost either: the tree knows it, so it is
  // listed, and read when the read limit allows; the index is partial when entries are left out.
  const admitted = new Map<RepoPath, Candidate>();
  let indexedBytes = 0;
  const admit = (candidate: Candidate, maxFileBytes = limits.maxIndexedFileBytes): boolean => {
    if (admitted.has(candidate.entry.path)) return true;
    const { size } = candidate.entry;
    if (size > maxFileBytes) return false;
    if (
      admitted.size >= limits.maxIndexedFiles ||
      indexedBytes + size > limits.maxIndexedTotalBytes
    ) {
      truncated = true;
      return false;
    }
    admitted.set(candidate.entry.path, candidate);
    indexedBytes += size;
    return true;
  };

  // Bodies are content-addressed: whatever an earlier commit or another repository already
  // stored is not fetched again. Every body that is at hand has a digest, which is what the
  // skills extension declares for it (ADR-0025).
  const texts = new Map<string, string | undefined>();
  const digests = new Map<string, { readonly digest: string; readonly size: number }>();
  const remember = (hash: string, bytes: Uint8Array): void => {
    texts.set(hash, decodeText(bytes));
    digests.set(hash, { digest: sha256Hex(bytes), size: bytes.byteLength });
  };
  const fetchBodies = async (wanted: readonly Candidate[], maxFileBytes: number): Promise<void> => {
    const missing = await blobStore.missing(wanted.map(({ entry }) => entry.hash));
    await forEachConcurrently(wanted, FETCH_CONCURRENCY, async ({ entry }) => {
      signal.throwIfAborted();
      if (texts.has(entry.hash)) {
        return;
      }
      // Reserve the hash so that a second file with the same content does not fetch it again.
      texts.set(entry.hash, undefined);
      if (!missing.has(entry.hash)) {
        const stored = await blobStore.readBytes(entry.hash);
        if (stored !== undefined) {
          remember(entry.hash, stored);
          return;
        }
        // The last index that named it went since the store was asked: as if it was never there.
      }
      let bytes: Uint8Array;
      try {
        bytes = await gitHost.readBlob(coordinates, entry.hash, maxFileBytes);
      } catch (error) {
        // One unreadable file does not fail the repository. Anything else does, and is retried.
        if (
          error instanceof GitHostError &&
          (error.kind === "invalid" || error.kind === "not_found")
        ) {
          return;
        }
        throw error;
      }
      await blobStore.write(entry.hash, bytes);
      remember(entry.hash, bytes);
    });
    signal.throwIfAborted();
  };

  // The bodies the rounds below may ask for, as far as the tree tells: the declarations, the
  // documents and the licenses, and every file of a directory that holds a SKILL.md, up to the
  // limit each is read under. One archive fetches the ones the store lacks, before the rounds,
  // when it is not much larger than fetching them one by one (ADR-0077): a pack that carries its
  // originals is read without downloading them, and a pack of many small files in one request.
  const declaredSkillDirectories = new Set(
    candidates
      .filter(({ kind }) => kind === "skill")
      .map(({ entry }) => parentDirectory(entry.path)),
  );
  const fetchLimitOf = ({ entry, kind }: Candidate): number | undefined => {
    if (owningSkillDirectory(entry.path, declaredSkillDirectories) !== undefined) {
      return Math.max(limits.maxIndexedFileBytes, limits.maxReadableFileBytes);
    }
    if (kind !== "other") {
      return limits.maxIndexedFileBytes;
    }
    return isLicenseFileName(baseName(entry.path)) ? MAX_LICENSE_TEXT_LENGTH : undefined;
  };
  const fetchArchive = async (): Promise<void> => {
    if (gitHost.readArchive === undefined) {
      return;
    }
    const wanted = candidates.filter(
      (candidate) =>
        candidate.entry.type === "file" && candidate.entry.size <= (fetchLimitOf(candidate) ?? -1),
    );
    const missing = await blobStore.missing(wanted.map(({ entry }) => entry.hash));
    const needed = wanted.filter(({ entry }) => missing.has(entry.hash));
    const neededBytes = needed.reduce((sum, { entry }) => sum + entry.size, 0);
    const treeBytes = tree.entries
      .filter((entry) => entry.type === "file")
      .reduce((sum, entry) => sum + entry.size, 0);
    if (
      needed.length < ARCHIVE_THRESHOLD ||
      treeBytes > limits.maxArchiveBytes ||
      treeBytes > neededBytes + needed.length * PER_FILE_FETCH_COST_BYTES
    ) {
      return;
    }
    // The archive is a transport, not a source of truth: it may convert line endings, expand
    // keywords or leave files out. A body counts only when it hashes to what the tree says;
    // everything else is fetched file by file when its round comes.
    const awaited = new Map(needed.map((candidate) => [candidate.entry.path, candidate]));
    try {
      const archive = gitHost.readArchive(coordinates, commit, {
        wants: (path, size) => {
          const candidate = awaited.get(path);
          return candidate !== undefined && size <= (fetchLimitOf(candidate) ?? -1);
        },
        maxArchiveBytes: limits.maxArchiveBytes,
      });
      for await (const file of archive) {
        signal.throwIfAborted();
        const entry = awaited.get(file.path)?.entry;
        if (entry === undefined || gitBlobHash(file.bytes) !== entry.hash) {
          continue;
        }
        await blobStore.write(entry.hash, file.bytes);
        remember(entry.hash, file.bytes);
      }
    } catch (error) {
      // Without the archive the work is the same, only slower. A rate limit is different:
      // asking again file by file would make it worse.
      const recoverable = error instanceof GitHostError && error.kind !== "rate_limited";
      if (signal.aborted || !recoverable) {
        throw error;
      }
    }
  };
  await fetchArchive();

  const diagnostics: SnapshotDiagnostic[] = [];
  const report = (path: RepoPath, code: string, message: string): void => {
    if (diagnostics.length < MAX_DIAGNOSTICS) {
      diagnostics.push({ path, code, message });
    }
  };
  // One diagnostic per file and kind, naming the first few: a document of many dead links
  // would otherwise crowd out everything else the author is told.
  const named = (hrefs: readonly string[]): string =>
    `${hrefs.slice(0, 3).join(", ")}${hrefs.length > 3 ? ", ..." : ""}`;
  /**
   * The local links of a Markdown file, inspected for the author (ADR-0076): the references,
   * which extend what is readable, are returned; a link to a file the repository does not have, a
   * picture without words, and a skill's reference to a file that is not text are reported. A
   * document links to its originals and its pictures by right: only a skill, which works from
   * text, is told of a reference an agent can only fetch. A document is bounded by the number of
   * its links alone, a file of a skill by the files they name as well, and a file that passes a
   * bound is told which (ADR-0186).
   */
  /** The links to files of other packs, by the file that holds them, as `referencesOf` finds them. */
  const packLinks = new Map<RepoPath, { href: string; pack: string; path: string }[]>();
  const referencesOf = (path: RepoPath, text: string, options: { readonly skill: boolean }) => {
    const inspected = inspectMarkdownLinks(path, text, { document: !options.skill });
    if (inspected.limits.length > 0) {
      // The files of a document directory are indexed whether or not a link names them, so links
      // that were not inspected make no index partial. A skill's links to Markdown files are what
      // it may read beyond its folder: where those were cut, the index lacks what they would
      // have made readable, and says so.
      if (options.skill && inspected.limits.some(cutsReferences)) {
        truncated = true;
      }
      report(path, "reference_limit", referenceLimitMessage(inspected.limits, options.skill));
    }
    const dead: string[] = [];
    const binary: string[] = [];
    for (const link of [...inspected.references, ...inspected.files]) {
      if (!treeFiles.has(link.path)) {
        dead.push(link.href);
      } else if (options.skill && isBinaryPath(link.path)) {
        binary.push(link.href);
      }
    }
    const missingImages: string[] = [];
    const wordless: string[] = [];
    for (const image of inspected.images) {
      if (!treeFiles.has(image.path)) {
        missingImages.push(image.href);
      } else if (image.alt === undefined || image.alt.length === 0) {
        wordless.push(image.href);
      }
    }
    if (dead.length > 0) {
      report(
        path,
        "link_missing",
        `${dead.length === 1 ? "a link names" : `${dead.length} links name`} no file of the repository (${named(dead)})`,
      );
    }
    if (binary.length > 0) {
      report(
        path,
        "reference_not_text",
        `${binary.length === 1 ? "a reference is" : `${binary.length} references are`} not to a text file (${named(binary)}): a skill works from Markdown and small JSON, and an agent can only fetch such a file from its source`,
      );
    }
    if (missingImages.length > 0) {
      report(
        path,
        "image_missing",
        `${missingImages.length === 1 ? "an image names" : `${missingImages.length} images name`} no file of the repository (${named(missingImages)})`,
      );
    }
    if (wordless.length > 0) {
      report(
        path,
        "image_without_alt",
        `${wordless.length === 1 ? "an image has" : `${wordless.length} images have`} no alternative text (${named(wordless)}): an agent reads a picture by the words the document gives it`,
      );
    }
    // A link to a file of another pack is kept as written (ADR-0120): this index looks into
    // no other repository. One that is under the scheme and is no skill URI names nothing.
    const packs = inspected.packs.flatMap(({ href, pack, path: named }) =>
      pack === undefined || named === undefined ? [] : [{ href, pack, path: named }],
    );
    const malformed = inspected.packs.filter((link) => link.pack === undefined);
    if (malformed.length > 0) {
      report(
        path,
        "pack_link_invalid",
        `${malformed.length === 1 ? "a link names" : `${malformed.length} links name`} no file of another pack (${named(malformed.map((link) => link.href))}): a skill URI is skill://gh/<owner>/<repo>/<path>, without a ref`,
      );
    }
    if (packs.length > 0) packLinks.set(path, packs);
    return inspected.references;
  };
  /** The links of a file to files of other packs, for its entry; nothing where it has none. */
  const packReferencesOf = (
    path: RepoPath,
  ): { packReferences?: { href: string; pack: string; path: string }[] } => {
    const found = packLinks.get(path);
    return found === undefined ? {} : { packReferences: found };
  };
  /**
   * The originals a document names that the repository does not have, for the author. A value
   * that is written like a path, with a directory or an extension, is meant as one; a title is
   * text and is left alone.
   */
  const checkSources = (path: RepoPath, text: string): void => {
    for (const source of documentSources(text)) {
      const resolved = resolveDocumentSource(path, source);
      const written = source.includes("/") || /\.[a-z0-9]{1,8}$/i.test(source);
      if (resolved !== undefined && written && !treeFiles.has(resolved)) {
        report(
          path,
          "source_missing",
          `source names ${source}, which is not a file of the repository`,
        );
      }
    }
  };

  // Resolve policies from ancestors downward before fetching their descendants. A rejected
  // scope cannot spend the remaining budget or produce diagnostics for its private fixtures.
  const declaring = candidates
    .filter(({ kind }) => kind === "manifest" || kind === "skill")
    .sort(
      (a, b) =>
        Number(b.kind === "manifest") - Number(a.kind === "manifest") ||
        (a.kind === "manifest" ? depth(a.entry.path) - depth(b.entry.path) : 0) ||
        byPath(a, b),
    );

  const manifests = new Map<RepoPath, IndexEntry>();
  /** The pages the manifests tell an agent to read first: documents, wherever they stand. */
  const startPages = new Set<RepoPath>();
  const skills = new Map<RepoPath, IndexEntry>();
  const documents = new Map<RepoPath, IndexEntry>();
  /** The manifests that govern a directory, its own and those above it, nearest first. */
  const manifestsOver = (directory: RepoPath): IndexEntry[] => {
    const over: IndexEntry[] = [];
    for (let current = directory; ; current = parentDirectory(current)) {
      const manifest = manifests.get(repoManifestPath(current));
      if (manifest !== undefined) over.push(manifest);
      if (current.length === 0) return over;
    }
  };
  /** The language the nearest manifest at or above a directory declares, as `language` inherits. */
  const languageOf = (directory: RepoPath): string | undefined =>
    manifestsOver(directory).find((manifest) => manifest.frontMatter?.language !== undefined)
      ?.frontMatter?.language;
  /**
   * The search vector of an entry, built here once for every store (ADR-0063): the name and the
   * title, the description, the words of the path and the body, read with the word rules of
   * the language that governs the entry's directory. Every manifest is read before any skill or
   * document, so the language is known when a vector is built.
   */
  const searchOf = (
    entry: {
      readonly path: RepoPath;
      readonly name?: string | undefined;
      readonly title?: string | undefined;
      readonly description?: string | undefined;
    },
    body: string | undefined,
    /** For Markdown: its headings, which weigh above the body (reading rules version 13). */
    headings: readonly string[] = [],
  ): string =>
    serializeSearchVector(
      searchVectorOf(
        searchFieldsOf(entry, body, headings),
        languageOf(parentDirectory(entry.path)),
      ),
    );
  /** The headings of a Markdown body, as the search weighs them. */
  const headingsOf = (body: string): string[] =>
    outlineMarkdown(body)
      .headings.map((heading) => heading.text)
      .filter((text) => text.length > 0);
  /** Skill manifests that could not be read as skills. */
  const unreadSkills = new Set<RepoPath>();
  /** Per manifest directory, the document directories it declares. A broken one declares none. */
  const documentDirectories = new Map<RepoPath, readonly RepoPath[]>();
  const brokenManifestDirectories = new Set<RepoPath>();
  const excludedPaths = new Set<RepoPath>();
  const policy = { excludedPaths, brokenManifestDirectories };
  const rounds: Candidate[][] = [];
  for (const candidate of declaring) {
    const previous = rounds.at(-1);
    const first = previous?.[0];
    if (
      first === undefined ||
      candidate.kind !== first.kind ||
      (candidate.kind === "manifest" && depth(candidate.entry.path) !== depth(first.entry.path))
    ) {
      rounds.push([candidate]);
    } else {
      previous?.push(candidate);
    }
  }

  // A policy cannot be taken away from the files it governs: an excluded manifest withholds its
  // whole directory. Excluding the directory says the same thing on purpose; excluding the
  // manifest alone is reported, as the author probably meant something else.
  const withholdExcludedManifest = (path: RepoPath): void => {
    const directory = parentDirectory(path);
    if (isExcludedPath(directory, policy)) return;
    excludedPaths.add(directory);
    report(
      path,
      "excluded_policy",
      "the manifest is excluded while its directory is not; a policy cannot be removed from what it governs, so the whole directory is withheld",
    );
  };

  for (const round of rounds) {
    for (const { entry, kind } of round) {
      if (kind === "manifest" && isExcludedPath(entry.path, policy)) {
        withholdExcludedManifest(entry.path);
      }
    }
    const permitted = round.filter(({ entry }) => !isExcludedPath(entry.path, policy));
    await fetchBodies(
      permitted
        .filter(({ entry }) => entry.type === "file")
        .filter((candidate) => admit(candidate)),
      limits.maxIndexedFileBytes,
    );
    for (const { entry, kind } of permitted) {
      const directory = parentDirectory(entry.path);
      const text = admitted.has(entry.path) ? texts.get(entry.hash) : undefined;
      await breathe(text?.length ?? 0);
      const base = {
        path: entry.path,
        size: entry.size,
        blobSha: entry.hash,
        skillDir: undefined,
        visible: true,
      };
      if (kind === "manifest") {
        // A manifest that cannot be read still governs its directory: fail closed, and say why.
        documentDirectories.set(directory, []);
        const broken = (code: string, message: string): void => {
          brokenManifestDirectories.add(directory);
          report(entry.path, code, message);
          manifests.set(entry.path, {
            ...base,
            kind: "manifest",
            name: undefined,
            title: undefined,
            description: undefined,
            frontMatter: { metadata: {}, warnings: [], manifestError: code },
            searchable: false,
          });
        };
        if (entry.type !== "file") {
          broken(
            "unsupported_type",
            "the manifest must be a regular file; symlinks and submodules are not followed",
          );
          continue;
        }
        if (text === undefined) {
          // A declaration the limits keep out is content the index lacks, unlike a data file.
          if (!admitted.has(entry.path)) truncated = true;
          broken(
            admitted.has(entry.path) ? "unavailable" : "index_limit",
            admitted.has(entry.path)
              ? "the manifest could not be read"
              : "the manifest exceeds the indexing limits",
          );
          continue;
        }
        const parsed = parseRepoManifest(text);
        if (!parsed.ok) {
          broken(parsed.error.code, parsed.error.message);
          continue;
        }
        const { manifest, warnings } = parsed.value;
        for (const excluded of manifest.exclude) {
          excludedPaths.add(joinRepoPath(directory, excluded));
        }
        documentDirectories.set(
          directory,
          manifest.documents.map((declared) => joinRepoPath(directory, declared)),
        );
        if (isExcludedPath(entry.path, policy)) {
          withholdExcludedManifest(entry.path);
          continue;
        }
        // The picture is kept as the page loads it: a URL as written, a path from the repository
        // root, and only when the tree has the file; a picture that is not there is reported.
        const messages = warnings.map((warning) => warning.message);
        let image: string | undefined;
        if (manifest.image?.kind === "url") {
          image = manifest.image.url;
        } else if (manifest.image?.kind === "path") {
          const pictured = joinRepoPath(directory, manifest.image.path);
          if (treeFiles.has(pictured)) {
            image = pictured;
          } else {
            messages.push(`"image" is ignored: ${pictured} is not a file of the repository`);
          }
        }
        // The page an agent is told to read first (ADR-0119) is served as a document wherever
        // it stands, as a file a document links to is. A path that names no Markdown file is a
        // finding: the manifest promises a client a page that is not there.
        let start: RepoPath | undefined;
        if (manifest.start !== undefined) {
          const named = joinRepoPath(directory, manifest.start);
          if (treeFiles.has(named) && classifyRepoFile(named) === "markdown") {
            start = named;
            startPages.add(named);
          } else {
            report(
              entry.path,
              "start_missing",
              `"start" names ${named}, which is not a Markdown document of the repository`,
            );
          }
        }
        // Where the pack is listed is said of the repository's own address, which the manifest
        // at its root speaks for (ADR-0209): another manifest is told that its word is not read.
        const listed = directory === ROOT_PATH;
        if (!listed && manifest.listings.length > 0) {
          messages.push(
            '"listings" is ignored: only the SKILLCDN.md at the root of the repository says where the pack is listed',
          );
        }
        manifests.set(entry.path, {
          ...base,
          kind: "manifest",
          name: manifest.name,
          title: undefined,
          description: manifest.description,
          frontMatter: {
            ...(manifest.license === undefined ? {} : { license: manifest.license }),
            metadata: { ...manifest.metadata },
            warnings: messages,
            ...(image === undefined ? {} : { image }),
            ...(start === undefined ? {} : { start }),
            ...(listed && manifest.listings.length > 0 ? { listings: [...manifest.listings] } : {}),
            documents: [...manifest.documents],
            exclude: [...manifest.exclude],
            references: referencesOf(entry.path, text, { skill: false }),
            ...packReferencesOf(entry.path),
            ...(manifest.language === undefined ? {} : { language: manifest.language }),
            // Stored only when it says something: the documents under it are searched by words
            // alone, and their text is not embedded (ADR-0064), or the repository stays out of
            // the search across every pack (ADR-0070).
            ...(manifest.search.meaning && manifest.search.hub
              ? {}
              : { search: { meaning: manifest.search.meaning, hub: manifest.search.hub } }),
            ...(storedTranslations(manifest.translations) === undefined
              ? {}
              : { translations: storedTranslations(manifest.translations) }),
          },
          searchable: false,
        });
        continue;
      }
      if (text === undefined) {
        if (!admitted.has(entry.path)) truncated = true;
        report(
          entry.path,
          admitted.has(entry.path) ? "unavailable" : "index_limit",
          admitted.has(entry.path)
            ? "the skill manifest could not be read"
            : "the skill manifest exceeds the indexing limits",
        );
        continue;
      }
      const parsed = parseSkillManifest(text, { directory });
      if (parsed.ok) {
        const { manifest, warnings } = parsed.value;
        skills.set(directory, {
          ...base,
          kind: "skill",
          name: manifest.name,
          title: undefined,
          description: manifest.description,
          frontMatter: {
            ...(manifest.license === undefined ? {} : { license: manifest.license }),
            ...(manifest.compatibility === undefined
              ? {}
              : { compatibility: manifest.compatibility }),
            ...(manifest.allowedTools === undefined ? {} : { allowedTools: manifest.allowedTools }),
            metadata: { ...manifest.metadata },
            warnings: warnings.map((warning) => warning.message),
            references: referencesOf(entry.path, text, { skill: true }),
            ...packReferencesOf(entry.path),
            ...(manifest.include.length === 0 ? {} : { include: [...manifest.include] }),
            ...(storedTranslations(manifest.translations) === undefined
              ? {}
              : { translations: storedTranslations(manifest.translations) }),
          },
          searchable: true,
          search: searchOf(
            { path: entry.path, name: manifest.name, description: manifest.description },
            manifest.body,
            headingsOf(manifest.body),
          ),
        });
        continue;
      }
      report(entry.path, parsed.error.code, parsed.error.message);
      // A SKILL.md that cannot be read as a skill is a document: readable wherever it is, so that
      // the author can see what was found, and listed and searched only where a document would be.
      unreadSkills.add(entry.path);
      const summary = summarizeSearchableMarkdown(text);
      documents.set(entry.path, {
        ...base,
        kind: "markdown",
        name: undefined,
        title: summary.title,
        description: summary.description,
        frontMatter: undefined,
        searchable: true,
        search: searchOf(
          { path: entry.path, title: summary.title, description: summary.description },
          summary.body,
          headingsOf(summary.body),
        ),
      });
    }
  }

  const skillDirectories = new Set(skills.keys());
  // An include inside the skill directory publishes its file, hidden or not. One outside it
  // publishes nothing: it names a shared page that is served as a document in its own right,
  // under a manifest at or above the skill, or it is dropped and the author told (ADR-0044).
  const includedFiles = new Set<RepoPath>();
  for (const [directory, skill] of skills) {
    for (const include of skill.frontMatter?.include ?? []) {
      const path = include as RepoPath;
      if (isWithinRepoPath(directory, path)) includedFiles.add(path);
    }
  }
  const scope: ServedScope = {
    skillDirectories,
    manifestDirectories: new Set(documentDirectories.keys()),
    documentDirectories,
    includedFiles,
    ...policy,
  };
  for (const [directory, skill] of skills) {
    const include = (skill.frontMatter?.include ?? []) as readonly RepoPath[];
    const dropped = include.filter(
      (path) => !isWithinRepoPath(directory, path) && !isSharedIncludePath(path, directory, scope),
    );
    if (dropped.length === 0 || skill.frontMatter === undefined) continue;
    const kept = include.filter((path) => !dropped.includes(path));
    skills.set(directory, {
      ...skill,
      frontMatter: {
        ...skill.frontMatter,
        ...(kept.length === 0 ? { include: undefined } : { include: kept }),
        warnings: [
          ...skill.frontMatter.warnings,
          ...dropped.map(
            (path) =>
              `"skillcdn.include" entry ignored: ${path} is outside the skill directory and not a document under a directory that a manifest at or above the skill declares`,
          ),
        ],
      },
    });
  }
  const linkedFiles = new Set<RepoPath>(startPages);
  const overviewDirectories = new Set<RepoPath>([ROOT_PATH]);
  for (const { entry } of candidates) {
    if (isReadmePath(entry.path) || !isServedPath(entry.path, scope)) continue;
    let directory = parentDirectory(entry.path);
    while (!overviewDirectories.has(directory)) {
      overviewDirectories.add(directory);
      directory = parentDirectory(directory);
    }
  }
  const overviewFiles = selectReadmePaths(
    candidates
      .filter(({ entry }) => !isExcludedPath(entry.path, scope))
      .map(({ entry }) => entry.path),
    overviewDirectories,
  );
  const served = (path: RepoPath): boolean =>
    !isExcludedPath(path, scope) &&
    (isServedPath(path, scope) || linkedFiles.has(path) || overviewFiles.has(path));

  // Round two: the documents that are served. The others are known to the index and nothing else.
  const reading = candidates
    .filter(({ entry, kind }) => DOCUMENT_KINDS.includes(kind) && served(entry.path))
    .sort(byPath)
    .filter((candidate) => admit(candidate));
  await fetchBodies(reading, limits.maxIndexedFileBytes);

  const indexDocument = ({ entry, kind }: Candidate, linkedOnly: boolean): void => {
    const text = texts.get(entry.hash);
    if (text === undefined) {
      return;
    }
    const summary = kind === "json" ? undefined : summarizeSearchableMarkdown(text);
    const overviewOnly = overviewFiles.has(entry.path) && !isServedPath(entry.path, scope);
    const searchable = !linkedOnly && !overviewOnly;
    if (summary !== undefined) {
      checkSources(entry.path, text);
    }
    const derivation = summary === undefined ? undefined : documentDerivation(text);
    documents.set(entry.path, {
      path: entry.path,
      size: entry.size,
      blobSha: entry.hash,
      skillDir: undefined,
      kind: kind === "json" ? "json" : "markdown",
      name: undefined,
      title: summary?.title,
      description: summary?.description,
      frontMatter: {
        metadata: {},
        warnings: [],
        ...(kind === "json"
          ? {}
          : {
              references: referencesOf(entry.path, text, {
                skill: owningSkillDirectory(entry.path, skillDirectories) !== undefined,
              }),
              ...packReferencesOf(entry.path),
            }),
        ...(derivation === undefined
          ? {}
          : { derived: derivation.kind === undefined ? {} : { kind: derivation.kind } }),
        ...(linkedOnly ? { linkedOnly: true } : {}),
        ...(overviewOnly ? { overviewOnly: true } : {}),
      },
      searchable,
      // A JSON file is searched as its text; a Markdown document as its body, without the
      // front-matter, so that display translations do not become search aliases.
      ...(searchable
        ? {
            search: searchOf(
              { path: entry.path, title: summary?.title, description: summary?.description },
              summary === undefined ? text : summary.body,
              summary === undefined ? [] : headingsOf(summary.body),
            ),
          }
        : {}),
      visible: true,
    });
  };
  for (const candidate of reading) {
    indexDocument(candidate, false);
    await breathe(texts.get(candidate.entry.hash)?.length ?? 0);
  }

  // Links extend readability, not the catalog. The graph is evaluated once per repository and
  // commit; mounts only restrict which of these canonical paths a caller may retrieve.
  const byCandidatePath = new Map(candidates.map((candidate) => [candidate.entry.path, candidate]));
  let frontier = [...skills.values(), ...manifests.values(), ...documents.values()];
  const visited = new Set<RepoPath>();
  for (let depth = 0; frontier.length > 0; depth += 1) {
    const next: Candidate[] = [];
    for (const source of frontier) {
      const sourcePath = source.path as RepoPath;
      if (visited.has(sourcePath) || !served(sourcePath)) continue;
      visited.add(sourcePath);
      for (const reference of source.frontMatter?.references ?? []) {
        const path = reference.path as RepoPath;
        const candidate = byCandidatePath.get(path);
        if (candidate === undefined || served(path) || isExcludedPath(path, scope)) continue;
        // A SKILL.md or SKILLCDN.md keeps its declaration identity; a link cannot turn a
        // failed declaration into an ordinary document or bypass its boundary.
        if (candidate.kind !== "markdown") continue;
        if (depth >= MAX_REFERENCE_DEPTH) {
          truncated = true;
          continue;
        }
        if (!admit(candidate)) continue;
        linkedFiles.add(path);
        next.push(candidate);
      }
    }
    await fetchBodies(next, limits.maxIndexedFileBytes);
    for (const candidate of next) {
      indexDocument(candidate, true);
      await breathe(texts.get(candidate.entry.hash)?.length ?? 0);
    }
    frontier = next.flatMap(({ entry }) => {
      const document = documents.get(entry.path);
      return document === undefined ? [] : [document];
    });
  }

  // A start page that is not served after all, excluded or not read within the limits, is not
  // told to a client: the manifest loses it, and says why.
  for (const [path, manifest] of manifests) {
    const start = manifest.frontMatter?.start;
    if (start === undefined || documents.get(start as RepoPath)?.visible === true) continue;
    const { start: _unserved, ...kept } = manifest.frontMatter ?? { metadata: {}, warnings: [] };
    manifests.set(path, { ...manifest, frontMatter: kept });
    report(
      path,
      "start_missing",
      `"start" names ${start}, which is not served: it is excluded, or over the indexing limits`,
    );
  }

  // The licenses (ADR-0026): the repository's own file, and the file a skill's directory holds.
  // A license file is read to be classified; what it says decides how its skills are served.
  const licenseFiles = new Map<RepoPath, Candidate>();
  for (const directory of [ROOT_PATH, ...skillDirectories]) {
    const chosen = preferredLicenseFile(
      candidates
        .filter(({ entry }) => parentDirectory(entry.path) === directory)
        .map(({ entry }) => entry.path),
    );
    const candidate = chosen === undefined ? undefined : byCandidatePath.get(chosen);
    if (candidate !== undefined) licenseFiles.set(directory, candidate);
    // Every path is looked at for every skill, here and where the files of a skill are gathered.
    await breathe(candidates.length);
  }
  await fetchBodies(
    [...licenseFiles.values()].filter(
      (candidate) =>
        !texts.has(candidate.entry.hash) &&
        candidate.entry.size <= MAX_LICENSE_TEXT_LENGTH &&
        admit(candidate, MAX_LICENSE_TEXT_LENGTH),
    ),
    MAX_LICENSE_TEXT_LENGTH,
  );
  const licenseFacts = new Map<RepoPath, LicenseFact>();
  for (const [directory, { entry }] of licenseFiles) {
    const text = texts.get(entry.hash);
    licenseFacts.set(directory, classifyLicenseFile(entry.path, text));
    await breathe(text?.length ?? 0);
  }
  /** The `license` fields of the manifests above a directory, nearest first. */
  const manifestFieldsAbove = (directory: RepoPath) =>
    manifestsOver(directory).flatMap(({ path, frontMatter }) =>
      frontMatter?.license === undefined
        ? []
        : [{ path: path as RepoPath, value: frontMatter.license }],
    );
  const licenseOf = (directory: RepoPath, skill: IndexEntry): LicenseFact =>
    resolveLicense({
      skillFile: licenseFacts.get(directory),
      skillField:
        skill.frontMatter?.license === undefined
          ? undefined
          : { path: skill.path as RepoPath, value: skill.frontMatter.license },
      manifestFields: manifestFieldsAbove(directory),
      rootFile: licenseFacts.get(ROOT_PATH),
    });
  const repositoryLicense = resolveLicense({
    manifestFields: manifestFieldsAbove(ROOT_PATH),
    rootFile: licenseFacts.get(ROOT_PATH),
  });
  /**
   * The first shared page of a skill that is under a restrictive license. The skill is served as
   * one document with the page in it, so it is as closed as the page, whatever its own license
   * says: the author is told which page that is.
   */
  const closedPageOf = (
    directory: RepoPath,
    skill: IndexEntry,
  ): { readonly path: RepoPath; readonly license: LicenseFact } | undefined => {
    for (const include of skill.frontMatter?.include ?? []) {
      const path = include as RepoPath;
      if (isWithinRepoPath(directory, path)) continue;
      const license = resolveLicense({
        manifestFields: manifestFieldsAbove(parentDirectory(path)),
        rootFile: licenseFacts.get(ROOT_PATH),
      });
      if (license.kind === "restrictive") return { path, license };
    }
    return undefined;
  };

  // Round three: every served file of a skill the skills extension may list, whatever its kind,
  // so that each has a digest, then the document each such skill is served as (ADR-0025). A
  // file over the read limit is left out of the skill and named in that document with where its
  // bytes are (ADR-0033). A skill a host cannot hold as a whole stays with the tools, and its
  // entry says why.
  interface Listing {
    readonly directory: RepoPath;
    readonly skill: IndexEntry;
    /** Every served file inside the directory, the files of nested skills included. */
    readonly files: readonly Candidate[];
    /** The files within the read limit: what the skill is served with. */
    readonly held: readonly Candidate[];
    /** The files over the read limit, in path order. */
    readonly omitted: readonly OmittedFile[];
    problem: SkillListingProblem | undefined;
    detail: string | undefined;
    document: { readonly digest: string; readonly size: number } | undefined;
  }
  const repository = options.repository ?? {
    host: coordinates.host,
    owner: coordinates.owner,
    name: coordinates.repo,
  };
  const rawUrl = options.rawUrl;
  const sourceOf = (entry: TreeEntry): { sourceUrl: string; accept?: string } =>
    rawUrl === undefined
      ? blobFileUrl(repository, entry.hash, entry.path)
      : { sourceUrl: rawUrl(entry.path) };
  const listings: Listing[] = [];
  for (const [directory, skill] of skills) {
    const owned = candidates.filter(
      ({ entry }) => isWithinRepoPath(directory, entry.path) && served(entry.path),
    );
    const held = owned.filter(({ entry }) => entry.size <= limits.maxReadableFileBytes);
    const omitted = owned
      .filter(({ entry }) => entry.size > limits.maxReadableFileBytes)
      .sort(byPath)
      .map(({ entry }) => ({ path: entry.path, size: entry.size, ...sourceOf(entry) }));
    listings.push({
      directory,
      skill,
      files: owned,
      held,
      omitted,
      problem: skillListingProblem({
        directory,
        name: skill.name ?? "",
        files: held.map(({ entry }) => ({ size: entry.size })),
      }),
      detail: undefined,
      document: undefined,
    });
    await breathe(candidates.length);
  }
  // A body is stored once per hash, so a file that several copies of a skill share spends the
  // byte budget once: counting it per copy marked a repository partial for content it holds.
  // The shared pages a skill includes are outside its directory, and are fetched with its files
  // under the same read limit, since the document is assembled from them (ADR-0044).
  const sharedIncludesOf = (listing: Listing): Candidate[] =>
    (listing.skill.frontMatter?.include ?? [])
      .filter((path) => !isWithinRepoPath(listing.directory, path as RepoPath))
      .flatMap((path) => {
        const candidate = byCandidatePath.get(path as RepoPath);
        return candidate === undefined ? [] : [candidate];
      });
  const wanted = new Set<string>();
  await fetchBodies(
    listings
      .filter((listing) => listing.problem === undefined)
      .flatMap((listing) => [...listing.held, ...sharedIncludesOf(listing)])
      .filter((candidate) => !texts.has(candidate.entry.hash))
      .filter((candidate) => {
        if (wanted.has(candidate.entry.hash)) return false;
        wanted.add(candidate.entry.hash);
        return true;
      })
      .filter((candidate) => admit(candidate, limits.maxReadableFileBytes)),
    limits.maxReadableFileBytes,
  );

  const byIdentity = new Map<string, Listing[]>();
  for (const listing of listings) {
    const unavailable = listing.held.find(({ entry }) => !digests.has(entry.hash));
    if (listing.problem === undefined && unavailable !== undefined) {
      listing.problem = "file_unavailable";
      listing.detail = unavailable.entry.path;
    }
    // A root skill takes its name as its URI's directory segment, which a real directory of that
    // name would also claim.
    const name = listing.skill.name;
    if (
      listing.directory.length === 0 &&
      name !== undefined &&
      candidates.some(({ entry }) => entry.path.startsWith(`${name}/`))
    ) {
      listing.problem = "uri_collision";
      listing.detail = name;
    }
    const identity = JSON.stringify(
      listing.files
        .map(({ entry }) => [relativeRepoPath(listing.directory, entry.path), entry.hash])
        .sort(),
    );
    const group = byIdentity.get(identity) ?? [];
    group.push(listing);
    byIdentity.set(identity, group);
  }
  // Identical copies are listed once, at the visible or else the shortest path, and a skill
  // under a hidden directory only when the repository has no visible skill (ADR-0024).
  for (const group of byIdentity.values()) {
    if (group.length < 2) continue;
    const visible = group.filter((listing) => !isHiddenSkill(listing.directory));
    const [kept] = (visible.length > 0 ? visible : group).sort(
      (a, b) => a.directory.length - b.directory.length || (a.directory < b.directory ? -1 : 1),
    );
    for (const listing of group) {
      if (listing !== kept) {
        listing.problem = "duplicate";
        listing.detail = kept?.skill.path;
      }
    }
  }
  const anyVisible = listings.some((listing) => !isHiddenSkill(listing.directory));
  for (const listing of listings) {
    if (listing.problem !== "duplicate" && anyVisible && isHiddenSkill(listing.directory)) {
      listing.problem = "hidden";
      listing.detail = undefined;
    }
  }
  for (const listing of listings) {
    const text = texts.get(listing.skill.blobSha);
    if (text === undefined) continue;
    const above = manifestsOver(listing.directory)
      .filter((manifest) => manifest.frontMatter?.manifestError === undefined)
      .reverse();
    const included = (listing.skill.frontMatter?.include ?? []).map((include) => {
      const path = include as RepoPath;
      const candidate = byCandidatePath.get(path);
      return { path, text: candidate === undefined ? undefined : texts.get(candidate.entry.hash) };
    });
    const withoutText = included.find((file) => file.text === undefined);
    if (withoutText !== undefined) {
      if (listing.problem === undefined) {
        listing.problem = "file_unavailable";
        listing.detail = withoutText.path;
      }
      continue;
    }
    const input = skillDocumentInput({
      skill: { path: listing.skill.path as RepoPath, text },
      manifests: above.flatMap((manifest) => {
        const body = texts.get(manifest.blobSha);
        return body === undefined ? [] : [{ path: manifest.path as RepoPath, text: body }];
      }),
      included: included.map((file) => ({ path: file.path, text: file.text ?? "" })),
      omitted: listing.omitted,
    });
    if (input === undefined) continue;
    const bytes = new TextEncoder().encode(assembleSkillDocument(input));
    listing.document = { digest: sha256Hex(bytes), size: bytes.byteLength };
    // The document is read whole here, the rules above the skill and its pages with it.
    await breathe(bytes.byteLength);
  }
  const listedSkills = new Map<string, IndexEntry>();
  /** The directories of the skills that leave search, and take their files with them. */
  const silenced = new Set<RepoPath>();
  for (const { directory, skill, problem, detail, document, omitted } of listings) {
    const frontMatter = skill.frontMatter ?? { metadata: {}, warnings: [] };
    const own = licenseOf(directory, skill);
    const closed = own.kind === "restrictive" ? undefined : closedPageOf(directory, skill);
    const license = closed?.license ?? own;
    // A copy that is listed once, and a hidden skill next to visible ones, leave search too.
    const searchable = skill.searchable && problem !== "duplicate" && problem !== "hidden";
    if (!searchable) silenced.add(directory);
    listedSkills.set(skill.path, {
      ...skill,
      ...(document === undefined ? {} : { digest: document.digest, servedSize: document.size }),
      listed: problem === undefined && document !== undefined,
      licenseKind: license.kind,
      searchable,
      frontMatter: {
        ...frontMatter,
        warnings: [
          ...frontMatter.warnings,
          ...omitted.map((file) =>
            describeOmittedFile({ ...file, limit: limits.maxReadableFileBytes }),
          ),
          ...(closed === undefined
            ? []
            : [
                `described only, unless the repository is verified: the skill includes ${closed.path}, a page under a license that keeps it at its source, ${describeLicense(closed.license)}`,
              ]),
          ...(problem === undefined ? [] : [describeListingProblem(problem, detail)]),
        ],
        ...(problem === undefined ? {} : { unlisted: problem }),
        ...(omitted.length === 0 ? {} : { omitted }),
        licenseFact: license,
      },
    });
    await breathe(document?.size ?? 0);
  }

  // A link's fragment names a section of the file it points to (ADR-0082): kept with the
  // reference as the offset and the length that read the section, so that a read follows a
  // reference into a few thousand characters and not into the file. Resolved here, once every
  // body is at hand, and only for a file that is served: what is withheld gives nothing away
  // of where its headings stand. A fragment that names no section of a served file is reported.
  const resolvers = new Map<string, (fragment: string) => SectionRange | undefined>();
  const resolverOf = (
    path: RepoPath,
  ): ((fragment: string) => SectionRange | undefined) | undefined => {
    const target = byCandidatePath.get(path);
    if (
      target === undefined ||
      target.kind === "json" ||
      target.kind === "other" ||
      !served(path)
    ) {
      return undefined;
    }
    const text = texts.get(target.entry.hash);
    if (text === undefined) {
      return undefined;
    }
    let resolver = resolvers.get(target.entry.hash);
    if (resolver === undefined) {
      resolver = fragmentResolver(text);
      resolvers.set(target.entry.hash, resolver);
    }
    return resolver;
  };
  const withSections = (indexed: IndexEntry): IndexEntry => {
    const references = indexed.frontMatter?.references;
    if (indexed.frontMatter === undefined || references === undefined || references.length === 0) {
      return indexed;
    }
    const unnamed: string[] = [];
    const resolved = references.map((reference) => {
      const fragment = fragmentOf(reference.href);
      const resolver = fragment === undefined ? undefined : resolverOf(reference.path as RepoPath);
      const section = fragment === undefined ? undefined : resolver?.(fragment);
      if (resolver !== undefined && section === undefined) {
        unnamed.push(reference.href);
      }
      return {
        href: reference.href,
        path: reference.path,
        ...(section === undefined ? {} : { section }),
      };
    });
    if (unnamed.length > 0) {
      report(
        indexed.path as RepoPath,
        "fragment_not_found",
        `${unnamed.length === 1 ? "a link names a section its file does not have" : `${unnamed.length} links name sections their files do not have`} (${named(unnamed)}): a fragment is the words a heading begins with, in lower case and joined by hyphens`,
      );
    }
    return { ...indexed, frontMatter: { ...indexed.frontMatter, references: resolved } };
  };

  // A document made from the pack's documents quotes exactly, in a block quote whose last line
  // links to the section quoted (ADR-0083): each quotation is held against that section here,
  // where every body is at hand, so that a note that misquotes, or that outlived the text it
  // quotes, is the author's to hear of. A link that names no file or no section is reported as
  // such already, and a section that is not served is not looked into.
  const checkQuotations = (document: IndexEntry): void => {
    if (document.frontMatter?.derived === undefined || !served(document.path as RepoPath)) {
      return;
    }
    const path = document.path as RepoPath;
    const text = texts.get(document.blobSha);
    if (text === undefined) {
      return;
    }
    const from = documentDerivation(text)?.from ?? [];
    const lost = from.filter((written) => {
      const resolved = resolveLocalLink(path, written);
      return (
        resolved === undefined ||
        !(
          treeFiles.has(resolved) ||
          resolved.length === 0 ||
          tree.entries.some((entry) => entry.path.startsWith(`${resolved}/`))
        )
      );
    });
    if (lost.length > 0) {
      report(
        path,
        "derived_from_missing",
        `derived.from names ${named(lost)}, which is ${lost.length === 1 ? "no file or folder" : "not files or folders"} of the repository`,
      );
    }
    let unsourced = 0;
    const misquoted: string[] = [];
    for (const quotation of quotationsOf(text)) {
      const [link] = inspectMarkdownLinks(path, quotation.source).references;
      if (link === undefined) {
        unsourced += 1;
        continue;
      }
      const target = byCandidatePath.get(link.path);
      const body =
        target === undefined || !served(link.path) ? undefined : texts.get(target.entry.hash);
      if (body === undefined) {
        continue;
      }
      let quoted = body;
      if (link.fragment !== undefined) {
        const section = resolverOf(link.path)?.(link.fragment);
        if (section === undefined) {
          continue;
        }
        quoted = body.slice(section.offset, section.offset + section.length);
      }
      if (!quotationStandsIn(quotation.text, quoted)) {
        const words = quotation.text.replaceAll(/\s+/g, " ").trim();
        misquoted.push(`"${words.length > 40 ? `${words.slice(0, 40)}...` : words}"`);
      }
    }
    if (misquoted.length > 0) {
      report(
        path,
        "quote_not_in_source",
        `${misquoted.length === 1 ? "a quotation is" : `${misquoted.length} quotations are`} not in the section the link under it names, word for word (${named(misquoted)})`,
      );
    }
    if (unsourced > 0) {
      report(
        path,
        "quote_without_link",
        `${unsourced === 1 ? "a block quote has" : `${unsourced} block quotes have`} no link to the section quoted in the last line: a document made from the pack's documents says where each quotation is from`,
      );
    }
  };
  for (const document of documents.values()) {
    checkQuotations(document);
    if (document.frontMatter?.derived !== undefined) {
      await breathe(texts.get(document.blobSha)?.length ?? 0);
    }
  }

  const whyUnserved = (path: RepoPath): UnservedReason => {
    if (isExcludedPath(path, { excludedPaths })) return { kind: "excluded" };
    if (isExcludedPath(path, { brokenManifestDirectories })) return { kind: "closed" };
    if (isHiddenPath(path)) return { kind: "hidden" };
    const governing = nearestDirectoryAtOrAbove(parentDirectory(path), scope.manifestDirectories);
    return {
      kind: "outside",
      manifest: governing === undefined ? undefined : repoManifestPath(governing),
      documents:
        governing === undefined
          ? DEFAULT_DOCUMENT_DIRECTORIES
          : (scope.documentDirectories.get(governing) ?? []),
    };
  };

  const entries: IndexEntry[] = [];
  const entryOf = (entry: TreeEntry): IndexEntry => {
    const skill = skills.get(parentDirectory(entry.path));
    const indexed =
      skill !== undefined && skill.path === entry.path
        ? (listedSkills.get(entry.path) ?? skill)
        : (manifests.get(entry.path) ?? documents.get(entry.path));
    const skillDir = owningSkillDirectory(entry.path, skillDirectories);
    const visible = served(entry.path);
    // A body fetched for search is not served when the file is over the read limit: the skill
    // names the file instead (ADR-0033), and a digest would list it.
    const body = entry.size > limits.maxReadableFileBytes ? undefined : digests.get(entry.hash);
    const digested = body === undefined ? {} : { digest: body.digest, servedSize: body.size };
    if (indexed !== undefined) {
      const known = withSections(
        indexed.digest === undefined ? { ...indexed, ...digested } : indexed,
      );
      // The files of a skill that left search leave it too: a hidden copy of a visible skill
      // would otherwise come back through its reference files (ADR-0024).
      const audible = skillDir === undefined || !silenced.has(skillDir);
      const searchable = unreadSkills.has(entry.path)
        ? visible && audible
        : known.searchable && audible;
      // An entry that is not searched carries no vector.
      const { search, ...rest } = known;
      return {
        ...rest,
        ...(searchable && search !== undefined ? { search } : {}),
        skillDir,
        visible: unreadSkills.has(entry.path) ? true : visible,
        searchable,
      };
    }
    return {
      path: entry.path,
      kind: "other",
      size: entry.size,
      blobSha: entry.hash,
      skillDir,
      name: undefined,
      title: undefined,
      description: undefined,
      frontMatter:
        overviewFiles.has(entry.path) && !isServedPath(entry.path, scope)
          ? { metadata: {}, warnings: [], overviewOnly: true }
          : linkedFiles.has(entry.path)
            ? { metadata: {}, warnings: [], linkedOnly: true }
            : undefined,
      searchable: false,
      visible,
      ...digested,
    };
  };
  for (const entry of files) {
    const indexed = entryOf(entry);
    entries.push(indexed);
    if (!indexed.visible) {
      options.unserved?.(entry.path, whyUnserved(entry.path));
    }
    // A file with links reads the outlines of the files its fragments name.
    if ((indexed.frontMatter?.references?.length ?? 0) > 0) {
      await breathe(texts.get(entry.hash)?.length ?? 0);
    }
  }

  return {
    entries,
    truncated,
    indexedBytes,
    diagnostics,
    license: repositoryLicense,
    version: INDEX_VERSION,
  };
}
