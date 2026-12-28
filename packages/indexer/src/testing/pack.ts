import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  type BlobStore,
  decodeText,
  type GitHost,
  GitHostError,
  type GitHostErrorKind,
  type IndexLimits,
  parseRepoPath,
  type RepoPath,
  type TreeEntry,
} from "@skillcdn/core";
import { buildSnapshotIndex } from "../build-index.js";
import { gitBlobHash } from "../git-hash.js";
import { INDEX_LIMIT_DEFAULTS } from "../limits.js";

/** The files of a pack by their paths, as a test writes them down. */
export type PackFiles = Readonly<Record<string, string | Uint8Array>>;

/** The first bytes of a picture: enough to be no text. */
export const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

export function path(value: string): RepoPath {
  const parsed = parseRepoPath(value);
  if (!parsed.ok) throw new Error("invalid test path");
  return parsed.value;
}

export interface IndexOptions {
  readonly limits?: Partial<IndexLimits>;
  readonly commit?: string;
  readonly pause?: () => Promise<void>;
  /** Files the tree lists and the host does not hand out. */
  readonly unreadable?: readonly string[];
  /** Why it does not: as files it does not have, when left out. */
  readonly refusal?: GitHostErrorKind;
  readonly symlinks?: readonly string[];
  /** The host says its listing is cut short. */
  readonly truncated?: boolean;
  /** The host has the archive transport too. */
  readonly archive?: boolean;
  /** The archive breaks off after its first file, for this reason. */
  readonly archiveBreaks?: GitHostErrorKind;
  /** What the blob store holds before the build: what an earlier one stored. */
  readonly stored?: ReadonlyMap<string, Uint8Array>;
  /** Files whose bodies the store says it holds, and holds no longer once they are read. */
  readonly removed?: readonly string[];
  readonly signal?: AbortSignal;
}

/** The index of a pack in memory, with what the build asked of the host and what it stored. */
export async function index(files: PackFiles, options: IndexOptions = {}) {
  const bytes = new Map<string, Uint8Array>();
  const entries: TreeEntry[] = Object.entries(files).map(([name, body]) => {
    const data = typeof body === "string" ? new TextEncoder().encode(body) : body;
    const hash = gitBlobHash(data);
    bytes.set(hash, data);
    return {
      path: path(name),
      hash,
      size: data.byteLength,
      type: options.symlinks?.includes(name) ? "symlink" : "file",
    };
  });
  const unreadable = new Set(
    entries.filter((entry) => options.unreadable?.includes(entry.path)).map((entry) => entry.hash),
  );
  const fetched: string[] = [];
  let archives = 0;
  const gitHost: Pick<GitHost, "getTree" | "readBlob" | "readArchive"> = {
    async getTree() {
      return { entries, truncated: options.truncated ?? false };
    },
    async readBlob(_coordinates, hash) {
      fetched.push(hash);
      const data = bytes.get(hash);
      if (data === undefined || unreadable.has(hash))
        throw new GitHostError(options.refusal ?? "not_found", "unavailable test file");
      return data;
    },
    ...(options.archive
      ? {
          async *readArchive(_coordinates, _commit, request) {
            archives += 1;
            for (const entry of entries) {
              const data = bytes.get(entry.hash);
              if (data !== undefined && request.wants(entry.path, entry.size)) {
                yield { path: entry.path, bytes: data };
                if (options.archiveBreaks !== undefined) {
                  throw new GitHostError(options.archiveBreaks, "the archive broke off");
                }
              }
            }
          },
        }
      : {}),
  };
  const stored = new Map(options.stored);
  const removed = new Set(
    entries.filter((entry) => options.removed?.includes(entry.path)).map((entry) => entry.hash),
  );
  const blobStore: BlobStore = {
    async read(hash) {
      const body = stored.get(hash);
      return body === undefined ? undefined : decodeText(body);
    },
    async readBytes(hash) {
      return stored.get(hash);
    },
    async write(hash, body) {
      stored.set(hash, body);
    },
    async missing(hashes) {
      return new Set(hashes.filter((hash) => !stored.has(hash) && !removed.has(hash)));
    },
  };
  const result = await buildSnapshotIndex({
    gitHost,
    blobStore,
    coordinates: { host: "gh", owner: "example", repo: "skills" },
    commit: options.commit ?? "a".repeat(40),
    limits: { ...INDEX_LIMIT_DEFAULTS, ...options.limits },
    signal: options.signal ?? new AbortController().signal,
    pause: options.pause,
  });
  return {
    ...result,
    byPath: new Map(result.entries.map((entry) => [entry.path, entry])),
    /** The hashes read one by one, in order, and how many archives were asked for. */
    fetched,
    archives,
    stored,
  };
}

/** A directory made of the files given, by their paths. */
export async function directoryOf(files: PackFiles = {}): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "skillcdn-pack-"));
  for (const [name, contents] of Object.entries(files)) {
    const file = join(root, name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, contents);
  }
  return root;
}
