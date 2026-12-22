import {
  type BlobStore,
  type Embedder,
  type FindItem,
  type FindResult,
  type IndexEntry,
  type IndexLimits,
  NO_LICENSE,
  parseAddress,
  type ReadableIndex,
  type SnapshotIndex,
} from "@skillcdn/core";
import type { MountContext } from "../mount.js";
import { Reader, type ReaderMeaning } from "../reader.js";

// A pack for a test, with nothing of a deployment: its entries and bodies written out, an index
// of them, a mount at an address, and a reader over the index.

/** Limits no pack of a test comes near. */
export const LIMITS: IndexLimits = {
  maxTreeEntries: 1000,
  maxIndexedFiles: 1000,
  maxIndexedFileBytes: 1_000_000,
  maxIndexedTotalBytes: 10_000_000,
  maxReadableFileBytes: 1_000_000,
  maxArchiveBytes: 100_000_000,
};

/** A document an agent finds, with what the test says of it. */
export const entryOf = (
  patch: Partial<IndexEntry> & Pick<IndexEntry, "path" | "blobSha">,
): IndexEntry => ({
  kind: "markdown",
  size: 10,
  skillDir: undefined,
  name: undefined,
  title: undefined,
  description: undefined,
  frontMatter: undefined,
  searchable: true,
  visible: true,
  ...patch,
});

/** The index of a commit that holds `entries`, by the version of the reading rules given. */
export const indexOf = (entries: readonly IndexEntry[], version = 1): SnapshotIndex => ({
  entries,
  truncated: false,
  indexedBytes: 0,
  diagnostics: [],
  license: NO_LICENSE,
  version,
});

/** The bodies the entries name, by the hash they name them with. */
export const blobsOf = (
  bodies: Readonly<Record<string, string>>,
): Pick<BlobStore, "read" | "readBytes"> => ({
  read: async (hash) => bodies[hash],
  readBytes: async (hash) => {
    const text = bodies[hash];
    return text === undefined ? undefined : new TextEncoder().encode(text);
  },
});

/** The mount at an address, public and vouched for where the test does not say otherwise. */
export function mountOf(address: string, patch: Partial<MountContext> = {}): MountContext {
  const parsed = parseAddress(address);
  if (!parsed.ok) throw new Error(`no address: ${address}`);
  return {
    address: parsed.value,
    commit: "0".repeat(40),
    verified: true,
    visibility: "public",
    limits: {},
    repository: `${parsed.value.owner}/${parsed.value.repo}`,
    description: undefined,
    sourceUrl: () => "https://host.example/blob",
    rawUrl: () => "https://host.example/raw",
    ...patch,
  };
}

/** A reader every mount of which is served from one index, searched by meaning where told how. */
export const readerOver = (index: ReadableIndex, meaning?: ReaderMeaning): Reader<MountContext> =>
  new Reader<MountContext>({
    limits: LIMITS,
    index: async () => ({ status: "ready", index }),
    meaning,
  });

/** Every query is the same vector to it: a test says what is near it by the vectors of the pack. */
export const embedder: Pick<Embedder, "embed"> = {
  embed: async (texts) => ({ vectors: texts.map(() => Float32Array.from([1, 0])), tokens: 0 }),
};

/** An answer that has to be ready, as every one over an index in memory is. */
export function ready<T extends { readonly status: string }>(
  answer: T,
): Extract<T, { readonly status: "ready" }> {
  if (answer.status !== "ready") throw new Error(`not ready: ${answer.status}`);
  return answer as Extract<T, { readonly status: "ready" }>;
}

/** What a search answers. */
export async function findIn(
  reader: Reader<MountContext>,
  mount: MountContext,
  input: Parameters<Reader<MountContext>["find"]>[1],
): Promise<FindResult> {
  return ready(await reader.find(mount, input, 0)).result;
}

/** What a result is told by in a test: the name of a skill, the path of a document. */
export const labelOf = (item: FindItem): string => (item.kind === "skill" ? item.name : item.path);
