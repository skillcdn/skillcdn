import {
  type Address,
  allowEverything,
  type GitHost,
  parseAddress,
  restBrowseSchema,
  restFindSchema,
  restMountSchema,
  restSkillSchema,
} from "@skillcdn/core";
import { createBlobStore, type Database, findRepoByAlias } from "@skillcdn/db";
import type { TestDatabase } from "@skillcdn/db/testing";
import { INDEX_LIMIT_DEFAULTS } from "@skillcdn/indexer";
import { expect, vi } from "vitest";
import type * as z from "zod";
import { MountService, type MountServiceOptions } from "../mounts/mount-service.js";
import { createMountReader, type MountReaderOptions } from "../mounts/reader.js";
import { createFixtureHost, fixtureCommits } from "./fixture-host.js";
import { createHarness, type Harness, type HarnessOptions } from "./harness.js";
import type { Files } from "./local-packs.js";

// Test support: addresses, and what they are served from.

export function addressOf(text: string): Address {
  const parsed = parseAddress(text);
  if (!parsed.ok) {
    throw new Error(`not an address: ${text}`);
  }
  return parsed.value;
}

/** What the database has written down of a repository of `acme` that a test asked for before. */
export async function repoOf(database: Database, repo: string) {
  const known = await findRepoByAlias(database, { host: "gh", owner: "acme", repo });
  if (known === undefined) {
    throw new Error(`${repo} was not written down`);
  }
  return known;
}

/** The mounts of a deployment over `gitHost`, beside a harness or in place of one. */
export const mountService = (
  database: Database,
  gitHost: GitHost,
  options: Partial<MountServiceOptions> = {},
): MountService =>
  new MountService({
    database,
    gitHost,
    clock: { now: () => new Date() },
    entitlements: allowEverything,
    repoTtlMs: 60_000,
    refTtlMs: 60_000,
    staleGraceMs: 60_000,
    isVerified: async () => false,
    imageOf: async () => undefined,
    ...options,
  });

/** The reader a harness answers its tools with, for a test to ask it without a surface between. */
export const readerOf = (
  database: Database,
  h: Pick<Harness, "host" | "snapshots">,
  options: Partial<MountReaderOptions> = {},
) =>
  createMountReader({
    database,
    gitHost: h.host,
    snapshots: h.snapshots,
    limits: INDEX_LIMIT_DEFAULTS,
    blobStore: createBlobStore(database),
    ...options,
  });

/** What a route of the REST API answers, as its schema reads it. */
export async function answerOf<T>(
  h: Pick<Harness, "request">,
  schema: { parse(body: unknown): T },
  path: string,
  init?: RequestInit,
): Promise<T> {
  const response = await h.request(path, init);
  expect(response.status, path).toBe(200);
  return schema.parse(await response.json());
}

/** An answer that says whether the index is there, once it has to be. */
export function readyOf<T extends { readonly status: string }>(
  answer: T,
): Extract<T, { readonly status: "ready" }> {
  if (answer.status !== "ready") {
    throw new Error(`expected a ready index, not one that is ${answer.status}`);
  }
  return answer as Extract<T, { readonly status: "ready" }>;
}

type Query = Readonly<Record<string, string>>;

/** A page of the results of a pack that is indexed, or of all it has where `q` holds no query. */
export const findIn = async (
  h: Pick<Harness, "request">,
  address: string,
  q: Query = {},
  init?: RequestInit,
) =>
  readyOf(
    await answerOf(h, restFindSchema, `/api/v1/find${address}?${new URLSearchParams(q)}`, init),
  );

/** A page of a folder of a pack that is indexed. */
export const browseIn = async (h: Pick<Harness, "request">, address: string, q: Query = {}) =>
  readyOf(
    await answerOf(h, restBrowseSchema, `/api/v1/browse${address}?${new URLSearchParams(q)}`),
  );

/** A skill of a pack that is indexed, or the part of it a cursor names. */
export const skillIn = async (
  h: Pick<Harness, "request">,
  address: string,
  path: string,
  cursor?: string,
  init?: RequestInit,
) => {
  const q = new URLSearchParams({ path, ...(cursor === undefined ? {} : { cursor }) });
  return readyOf(await answerOf(h, restSkillSchema, `/api/v1/skills${address}?${q}`, init)).skill;
};

export type RestMount = z.infer<typeof restMountSchema>;

/** What the REST API says of the pack at an address. */
export const mountOf = (
  h: Pick<Harness, "request">,
  address: string,
  init?: RequestInit,
): Promise<RestMount> => answerOf(h, restMountSchema, `/api/v1/mounts${address}`, init);

const SERVED_WITHIN = { timeout: 15_000, interval: 20 };

/** Waits until an address is served with nothing newer on its way, and answers what it is. */
export const indexed = (
  h: Pick<Harness, "request">,
  address: string,
  init?: RequestInit,
): Promise<RestMount> =>
  vi.waitFor(async () => {
    const mount = await mountOf(h, address, init);
    expect(mount).toMatchObject({ index: { status: "ready" }, newest: null });
    return mount;
  }, SERVED_WITHIN);

/** Waits until an address is served from `commit`, with nothing newer on its way. */
export const servedFrom = (
  h: Pick<Harness, "request">,
  address: string,
  commit: string,
  init?: RequestInit,
): Promise<RestMount> =>
  vi.waitFor(async () => {
    const mount = await mountOf(h, address, init);
    expect(mount).toMatchObject({ commit, index: { status: "ready" }, newest: null });
    return mount;
  }, SERVED_WITHIN);

/**
 * A deployment over a host of its own, whose `multi-skill` holds these files beside the
 * fixture's, or in the place of those at the same paths. The address is pinned to the commit
 * that has them, which nothing else indexes.
 */
export function repositoryWith(
  testDatabase: TestDatabase,
  variant: string,
  files: Files,
  options: HarnessOptions = {},
) {
  const host = createFixtureHost(variant);
  for (const [path, body] of Object.entries(files)) {
    host.addFile(path, body);
  }
  return {
    host,
    h: createHarness(testDatabase, { host, ...options }),
    address: `/gh/acme/multi-skill@${fixtureCommits(variant).main}`,
  };
}
