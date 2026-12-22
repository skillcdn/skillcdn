import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type IndexOutcome, parseAddress, type ReadableIndex } from "@skillcdn/core";
import { INDEX_LIMIT_DEFAULTS, readDirectory } from "@skillcdn/indexer";
import { createMemoryIndex, Reader } from "@skillcdn/reader";
import { type Env, Hono } from "hono";
import { localMountBody } from "../local.js";
import type { ServedMount } from "../mount.js";
import { type AddressRouteDependencies, registerAddressRoutes } from "../rest.js";

// A pack for the tests of what is served: files on the disk, read as the command reads a
// directory, and the mount, the reader and the address routes over what came of them.

/** What the servers call themselves in these tests, and where nothing is logged. */
export const SERVER = { name: "skillcdn", version: "0.0.0-test" };
export const SILENT = { warn: () => {}, error: () => {} };

export interface TestMount extends ServedMount {
  /** What the reader is handed as the index of the mount's commit. */
  readonly outcome: IndexOutcome;
}

/** Writes the files of a pack to a directory of its own, named as the pack is, and reads it. */
export async function packOf(
  files: Readonly<Record<string, string | Uint8Array>>,
  repository: { readonly owner: string; readonly name: string } = { owner: "acme", name: "pack" },
): Promise<{ readonly root: string; readonly commit: string; readonly index: ReadableIndex }> {
  const root = join(await mkdtemp(join(tmpdir(), "skillcdn-serve-")), repository.name);
  for (const [file, contents] of Object.entries(files)) {
    const path = join(root, ...file.split("/"));
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, contents);
  }
  const read = await readDirectory({
    directory: root,
    limits: INDEX_LIMIT_DEFAULTS,
    repository,
  });
  return {
    root,
    commit: read.commit,
    index: createMemoryIndex({ index: read.index, blobs: read.blobs }),
  };
}

/** The mount at an address: public, vouched for and pinned where the test does not say otherwise. */
export function mountAt(
  address: string,
  mounted: Pick<TestMount, "commit" | "outcome"> & Partial<TestMount>,
): TestMount {
  const parsed = parseAddress(address);
  if (!parsed.ok) throw new Error(`no address: ${address}`);
  const { owner, repo } = parsed.value;
  const url = (path: string): string => `https://git.example/${owner}/${repo}/${path}`;
  return {
    address: parsed.value,
    verified: true,
    limits: {},
    repository: `${owner}/${repo}`,
    description: undefined,
    sourceUrl: url,
    rawUrl: url,
    trustedUntil: undefined,
    visibility: "public",
    ...mounted,
  };
}

/** A reader handed what each mount holds as its index, or what `index` answers in its place. */
export const readerOf = (index?: () => Promise<IndexOutcome>): Reader<TestMount> =>
  new Reader<TestMount>({
    limits: INDEX_LIMIT_DEFAULTS,
    index: index ?? (async (mount) => mount.outcome),
  });

/** The address routes over one mount, as a deployment registers them on its app. */
export function routesOf(
  mount: TestMount,
  options: Partial<AddressRouteDependencies<Env, TestMount>> = {},
): Hono {
  const app = new Hono();
  registerAddressRoutes(app, {
    reader: readerOf(),
    logger: SILENT,
    mountAt: async () => mount,
    mountBody: localMountBody,
    ...options,
  });
  return app;
}
