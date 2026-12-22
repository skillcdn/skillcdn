import {
  type Address,
  allowEverything,
  type GitHost,
  parseAddress,
  restMountSchema,
} from "@skillcdn/core";
import { createBlobStore, type Database } from "@skillcdn/db";
import type { TestDatabase } from "@skillcdn/db/testing";
import { INDEX_LIMIT_DEFAULTS } from "@skillcdn/indexer";
import { expect, vi } from "vitest";
import type * as z from "zod";
import { MountService, type MountServiceOptions } from "../mounts/mount-service.js";
import { createMountReader, type MountReaderOptions } from "../mounts/reader.js";
import { createFixtureHost, fixtureCommits } from "./fixture-host.js";
import { createHarness, type Harness, type HarnessOptions } from "./harness.js";
import { bytesOf, type Files } from "./local-packs.js";

// Test support: addresses, and what they are served from.

export function addressOf(text: string): Address {
  const parsed = parseAddress(text);
  if (!parsed.ok) {
    throw new Error(`not an address: ${text}`);
  }
  return parsed.value;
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

export type RestMount = z.infer<typeof restMountSchema>;

/** What the REST API says of the pack at an address. */
export async function mountOf(
  h: Pick<Harness, "request">,
  address: string,
  init?: RequestInit,
): Promise<RestMount> {
  const response = await h.request(`/api/v1/mounts${address}`, init);
  expect(response.status, address).toBe(200);
  return restMountSchema.parse(await response.json());
}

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
): Promise<RestMount> =>
  vi.waitFor(async () => {
    const mount = await mountOf(h, address);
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
    host.addFile(path, bytesOf(body));
  }
  return {
    host,
    h: createHarness(testDatabase, { host, ...options }),
    address: `/gh/acme/multi-skill@${fixtureCommits(variant).main}`,
  };
}
