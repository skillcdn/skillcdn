import {
  HEAD_SECTION,
  type HostRepository,
  type IndexEntry,
  NO_LICENSE,
  SECTIONING_VERSION,
  type SnapshotIndex,
  searchFieldsOf,
  searchVectorOf,
  serializeSearchVector,
} from "@skillcdn/core";
import { sql } from "drizzle-orm";
import { expect, vi } from "vitest";
import { type Drizzle, drizzleOf } from "../client.js";
import {
  claimSnapshot,
  createBlobStore,
  type Database,
  ensureSnapshot,
  fillPartVectors,
  type RepoAlias,
  type RepoScope,
  type SectionVector,
  type SnapshotScope,
  saveRepository,
  type VectorKey,
  writeSnapshotIndex,
} from "../index.js";

// What the integration tests of this package hand the store: a repository, an index of it and
// the vectors of its sections, each with what the test does not say filled in. For the tests
// here alone, and not built: what other workspaces use is `@skillcdn/db/testing`.

/** When everything happens unless a test says otherwise. */
export const T0 = new Date("2026-01-01T00:00:00Z");
export const minutes = (count: number): Date => new Date(T0.getTime() + count * 60_000);

/** An id in the shape of one that no row has. */
export const NO_ID = "00000000-0000-7000-8000-000000000000";

/** The key of the vectors of a model of four dimensions: a table takes them from the key. */
export const KEY: VectorKey = {
  model: "test-model",
  dimensions: 4,
  sectioningVersion: SECTIONING_VERSION,
};

let last = 1000;
/** A number no other call of the file is given. */
export function unique(): number {
  last += 1;
  return last;
}

/** A public repository as the host reports it, with ids of its own and an owner of its own. */
export function hostRepository(patch: Partial<HostRepository> = {}): HostRepository {
  return {
    hostRepoId: String(unique()),
    name: "Skills",
    defaultBranch: "main",
    description: undefined,
    visibility: "public",
    owner: { hostAccountId: String(unique()), login: "Acme", kind: "organization" },
    ...patch,
  };
}

/** Saves a repository, under an owner of its own unless the alias names one. */
export async function savedRepository(
  database: Database,
  alias: Partial<RepoAlias> = {},
  patch: Partial<HostRepository> = {},
  at: Date = T0,
): Promise<RepoScope & { readonly alias: RepoAlias }> {
  const named: RepoAlias = { host: "gh", owner: `owner${unique()}`, repo: "skills", ...alias };
  const saved = await saveRepository(database, named, hostRepository(patch), at);
  return { accountId: saved.accountId, repoId: saved.id, alias: named };
}

/** A document anyone finds, unless the test says what else it is; its body is named by its path. */
export function entry(patch: Partial<IndexEntry> & Pick<IndexEntry, "path">): IndexEntry {
  return {
    kind: "markdown",
    size: 10,
    blobSha: `sha-${patch.path}`,
    skillDir: undefined,
    name: undefined,
    title: undefined,
    description: undefined,
    frontMatter: undefined,
    searchable: true,
    visible: true,
    ...patch,
  };
}

/** An index of these entries, with nothing left out, reported or licensed. */
export function indexOf(
  entries: readonly IndexEntry[] = [],
  patch: Partial<SnapshotIndex> = {},
): SnapshotIndex {
  return {
    entries,
    truncated: false,
    indexedBytes: 0,
    diagnostics: [],
    license: NO_LICENSE,
    version: 1,
    ...patch,
  };
}

/**
 * Indexes a commit of a repository as a process does: the bodies stored, the snapshot claimed
 * and its index written. A search vector is built of every searchable entry and its body, as the
 * indexer builds it (ADR-0063), unless the entry comes with one.
 */
export async function indexCommit(
  database: Database,
  repo: RepoScope,
  commit: string,
  entries: readonly IndexEntry[],
  options: {
    /** The text of the bodies, by their hash; a body no test reads is not given. */
    readonly bodies?: Readonly<Record<string, string>>;
    readonly version?: number;
    readonly now?: Date;
    readonly hub?: boolean;
  } = {},
): Promise<RepoScope & SnapshotScope> {
  const { bodies = {}, version = 1, now = T0, hub } = options;
  const snapshot = await ensureSnapshot(database, repo, commit, version, now);
  const scope = { accountId: repo.accountId, repoId: repo.repoId, snapshotId: snapshot.id };
  const store = createBlobStore(database);
  for (const [sha, content] of Object.entries(bodies)) {
    await store.write(sha, new TextEncoder().encode(content));
  }
  const vectorized = entries.map((item) =>
    item.searchable && item.search === undefined
      ? {
          ...item,
          search: serializeSearchVector(searchVectorOf(searchFieldsOf(item, bodies[item.blobSha]))),
        }
      : item,
  );
  expect(await claimSnapshot(database, scope, "builder", now, 60_000)).toBeDefined();
  expect(
    await writeSnapshotIndex(
      database,
      scope,
      "builder",
      indexOf(vectorized, { version }),
      now,
      hub === undefined ? {} : { hub },
    ),
  ).toBe(true);
  return scope;
}

/**
 * A change for each of `items` at once, each on a connection that is open already: where one has
 * to be opened first, the change before it is over by then.
 */
export async function atOnce<S, T>(
  database: Database,
  items: readonly S[],
  change: (item: S) => Promise<T>,
): Promise<T[]> {
  await Promise.all(items.map(() => drizzleOf(database).execute(sql`select 1`)));
  return Promise.all(items.map(change));
}

/**
 * Two changes at once, in the order that shows what the second makes of the first: `first` is
 * written and not committed yet when `second` starts, and is committed once `second` waits for
 * it. A `second` that waits for nothing fails here.
 */
export async function overlapping<T>(
  database: Database,
  first: (tx: Pick<Drizzle, "insert">) => Promise<unknown>,
  second: () => Promise<T>,
): Promise<T> {
  const db = drizzleOf(database);
  const { answer } = await db.transaction(async (tx) => {
    await first(tx);
    const started = { answer: second() };
    await vi.waitFor(async () => {
      const waiting = await db.execute(
        sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
      );
      expect(waiting.rows).toHaveLength(1);
    });
    return started;
  });
  return answer;
}

/** The vector of one section of a body. */
export function sectionVector(
  blobSha: string,
  section: number,
  numbers: readonly number[],
  patch: Partial<SectionVector> = {},
): SectionVector {
  return {
    blobSha,
    section,
    heading: [],
    offset: section * 10,
    length: 10,
    vector: Float32Array.from(numbers),
    ...patch,
  };
}

/** The vector of a skill's head, which names no passage of its body (ADR-0094). */
export const headVector = (blobSha: string, numbers: readonly number[]): SectionVector =>
  sectionVector(blobSha, HEAD_SECTION, numbers, { offset: 0, length: 0 });

/** Runs the sweep that makes part vectors, so many bodies a step, until it finds none; says how many. */
export async function fillAllParts(database: Database, bodiesAStep: number): Promise<number> {
  let filled = 0;
  for (;;) {
    const step = await fillPartVectors(database, KEY, bodiesAStep);
    if (step === 0) return filled;
    filled += step;
  }
}
