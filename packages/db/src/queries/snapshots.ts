import {
  DomainError,
  type LicenseFact,
  type SnapshotDiagnostic,
  type SnapshotIndex,
} from "@skillcdn/core";
import { and, eq, lt, lte, or, sql } from "drizzle-orm";
import { type Database, type Drizzle, drizzleOf } from "../client.js";
import { shareInstallation } from "../locks.js";
import { blobs, hubSnapshots, indexEntries, snapshotEmbeddings, snapshots } from "../schema.js";
import { copyHubSnapshot } from "./hub.js";
import type { RepoScope } from "./repos.js";

export type SnapshotStatus = "pending" | "indexing" | "ready" | "failed";

export interface SnapshotRecord {
  readonly id: string;
  readonly accountId: string;
  readonly repoId: string;
  readonly commitSha: string;
  readonly status: SnapshotStatus;
  readonly attempts: number;
  readonly truncated: boolean;
  readonly errorCode: string | null;
  /** After a failure that may pass with time: when it is due for a retry. */
  readonly retryAt: Date | null;
  /** After a failure no retry mends: the reading rules it happened under (ADR-0158). */
  readonly failedIndexVersion: number | null;
  /** The reading rules the index was written with; 0 until it is. See `ensureSnapshot`. */
  readonly indexVersion: number;
  /** The license that governs the repository outside its skills (ADR-0026); null until indexed. */
  readonly license: LicenseFact | null;
  /** When the index was last read, as it was last noted (ADR-0086). */
  readonly readAt: Date;
}

export interface SnapshotScope {
  readonly accountId: string;
  readonly snapshotId: string;
}

/**
 * What a request for a commit starts where it starts anything: `new`, the index of a commit
 * that has no snapshot, which adds to what the installation holds; `rebuild`, the index of one
 * that has, read again under newer rules, which takes the place of what is there.
 */
export type SnapshotStart = "new" | "rebuild";

const snapshotColumns = {
  id: snapshots.id,
  accountId: snapshots.accountId,
  repoId: snapshots.repoId,
  commitSha: snapshots.commitSha,
  status: snapshots.status,
  attempts: snapshots.attempts,
  truncated: snapshots.truncated,
  license: snapshots.license,
  errorCode: snapshots.errorCode,
  retryAt: snapshots.retryAt,
  failedIndexVersion: snapshots.failedIndexVersion,
  indexVersion: snapshots.indexVersion,
  readAt: snapshots.readAt,
};

function scoped(scope: SnapshotScope) {
  return and(eq(snapshots.id, scope.snapshotId), eq(snapshots.accountId, scope.accountId));
}

/**
 * The snapshot row for a commit, created as `pending` when this is the first time it is seen.
 *
 * What a commit serves is decided when it is indexed, so a change to the reading rules has to
 * reach the commits indexed before it: a ready index written under a version below
 * `indexVersion` goes back to `pending` here, for whoever asks next to claim and rebuild, and so
 * does a failure no retry mends that happened under older rules (ADR-0158). A failure that may
 * pass with time retries on its own schedule, and one being indexed is written by whoever holds
 * it, with its version. Newer rules are never undone by older ones.
 *
 * `starts` is asked before either happens, the making of the row and the sending back of one to
 * `pending`, and told which: where it rejects, nothing was written, and the rejection is the
 * caller's (ADR-0165, ADR-0199). A row that is there and current is read, and nothing else is
 * done.
 */
export async function ensureSnapshot(
  database: Database,
  scope: RepoScope,
  commitSha: string,
  indexVersion: number,
  now: Date,
  starts?: (what: SnapshotStart) => Promise<void>,
): Promise<SnapshotRecord> {
  const db = drizzleOf(database);
  const ofCommit = and(
    eq(snapshots.repoId, scope.repoId),
    eq(snapshots.commitSha, commitSha),
    eq(snapshots.accountId, scope.accountId),
  );
  const find = async (): Promise<SnapshotRecord | undefined> => {
    const [row] = await db.select(snapshotColumns).from(snapshots).where(ofCommit).limit(1);
    return row;
  };
  // The row as it is now. Where it was removed since it was found, as an index over what the
  // deployment keeps is (ADR-0199), the commit has none, and is asked for as for the first time.
  const current = async (): Promise<SnapshotRecord> =>
    (await find()) ?? ensureSnapshot(database, scope, commitSha, indexVersion, now, starts);
  const isStale = (row: SnapshotRecord): boolean =>
    (row.status === "ready" && row.indexVersion < indexVersion) ||
    (row.status === "failed" &&
      row.failedIndexVersion !== null &&
      row.failedIndexVersion < indexVersion);
  const held = await find();
  if (held !== undefined && !isStale(held)) {
    return held;
  }
  await starts?.(held === undefined ? "new" : "rebuild");
  if (held === undefined) {
    await db
      .insert(snapshots)
      .values({ accountId: scope.accountId, repoId: scope.repoId, commitSha })
      .onConflictDoNothing({ target: [snapshots.repoId, snapshots.commitSha] });
  }
  const row = held ?? (await current());
  if (!isStale(row)) {
    return row;
  }
  const [rebuilt] = await db
    .update(snapshots)
    .set({
      status: "pending",
      leaseExpiresAt: null,
      retryAt: null,
      errorCode: null,
      failedIndexVersion: null,
      updatedAt: now,
    })
    .where(
      and(
        ofCommit,
        or(
          and(eq(snapshots.status, "ready"), lt(snapshots.indexVersion, indexVersion)),
          and(eq(snapshots.status, "failed"), lt(snapshots.failedIndexVersion, indexVersion)),
        ),
      ),
    )
    .returning(snapshotColumns);
  // Somebody else sent it back first, claimed it already or removed it: whatever it is now.
  return rebuilt ?? current();
}

export async function getSnapshot(
  database: Database,
  scope: SnapshotScope,
): Promise<SnapshotRecord | undefined> {
  const [row] = await drizzleOf(database)
    .select(snapshotColumns)
    .from(snapshots)
    .where(scoped(scope))
    .limit(1);
  return row;
}

/**
 * The snapshot of a commit, whatever its state, without making one: `undefined` when the commit
 * was never asked for. What answers for a ref while its newest commit's index is not ready is
 * found this way (ADR-0068).
 */
export async function findSnapshotOfCommit(
  database: Database,
  scope: RepoScope,
  commitSha: string,
): Promise<SnapshotRecord | undefined> {
  const [row] = await drizzleOf(database)
    .select(snapshotColumns)
    .from(snapshots)
    .where(
      and(
        eq(snapshots.repoId, scope.repoId),
        eq(snapshots.commitSha, commitSha),
        eq(snapshots.accountId, scope.accountId),
      ),
    )
    .limit(1);
  return row;
}

/**
 * Takes the right to index a snapshot, atomically. Succeeds when nobody has started, when the
 * previous holder's lease ran out, or when a failed attempt is due for a retry; a failure no
 * retry mends never is (ADR-0158). Returns `undefined` when someone else holds it or there is
 * nothing to do.
 *
 * `owner` names the claim: renewing, writing, failing and releasing take the same token, so a
 * holder whose lease ran out while it was paused cannot undo what its successor did.
 */
export async function claimSnapshot(
  database: Database,
  scope: SnapshotScope,
  owner: string,
  now: Date,
  leaseMs: number,
): Promise<SnapshotRecord | undefined> {
  const [row] = await drizzleOf(database)
    .update(snapshots)
    .set({
      status: "indexing",
      attempts: sql`${snapshots.attempts} + 1`,
      leaseExpiresAt: new Date(now.getTime() + leaseMs),
      leaseOwner: owner,
      retryAt: null,
      errorCode: null,
      failedIndexVersion: null,
      updatedAt: now,
    })
    .where(
      and(
        scoped(scope),
        or(
          eq(snapshots.status, "pending"),
          and(eq(snapshots.status, "indexing"), lte(snapshots.leaseExpiresAt, now)),
          and(eq(snapshots.status, "failed"), lte(snapshots.retryAt, now)),
        ),
      ),
    )
    .returning(snapshotColumns);
  return row;
}

/** The snapshot while the claim named `owner` holds it. */
function heldBy(scope: SnapshotScope, owner: string) {
  return and(scoped(scope), eq(snapshots.status, "indexing"), eq(snapshots.leaseOwner, owner));
}

/** Extends the lease of a snapshot this claim is indexing. False when the lease was lost. */
export async function renewSnapshotLease(
  database: Database,
  scope: SnapshotScope,
  owner: string,
  now: Date,
  leaseMs: number,
): Promise<boolean> {
  const rows = await drizzleOf(database)
    .update(snapshots)
    .set({ leaseExpiresAt: new Date(now.getTime() + leaseMs), updatedAt: now })
    .where(heldBy(scope, owner))
    .returning({ id: snapshots.id });
  return rows.length > 0;
}

/** Hands an unfinished snapshot back, for example on shutdown, so another process can take it. */
export async function releaseSnapshot(
  database: Database,
  scope: SnapshotScope,
  owner: string,
  now: Date,
): Promise<void> {
  await drizzleOf(database)
    .update(snapshots)
    .set({ status: "pending", leaseExpiresAt: null, leaseOwner: null, updatedAt: now })
    .where(heldBy(scope, owner));
}

/**
 * Why indexing a snapshot failed, and when it is tried again: at `retryAt` for a failure that
 * may pass with time, or, for one no retry mends, only once the reading rules are newer than
 * `permanentUnder`, the version it failed under (ADR-0158).
 */
export type SnapshotFailure = { readonly errorCode: string; readonly now: Date } & (
  | { readonly retryAt: Date }
  | { readonly permanentUnder: number }
);

export async function failSnapshot(
  database: Database,
  scope: SnapshotScope,
  owner: string,
  failure: SnapshotFailure,
): Promise<void> {
  const permanent = "permanentUnder" in failure;
  await drizzleOf(database)
    .update(snapshots)
    .set({
      status: "failed",
      errorCode: failure.errorCode,
      retryAt: permanent ? null : failure.retryAt,
      failedIndexVersion: permanent ? failure.permanentUnder : null,
      leaseExpiresAt: null,
      leaseOwner: null,
      updatedAt: failure.now,
    })
    .where(heldBy(scope, owner));
}

const ENTRY_BATCH_SIZE = 200;

/**
 * Replaces the entries of a snapshot and marks it ready, in one transaction, so readers see
 * either no index or a complete one. Bodies must already be in the blob store: where one the
 * index was read from is there no longer, nothing is written and the call rejects with a
 * `DomainError` of the code {@link BODY_GONE}, for the indexing to be done again. Returns false,
 * and writes nothing, when the claim named `owner` no longer holds the snapshot. `hub` says
 * whether the deployment searches across its packs, which is what the copy of the entries of a
 * snapshot it searches is for (ADR-0104).
 */
export async function writeSnapshotIndex(
  database: Database,
  scope: SnapshotScope,
  owner: string,
  index: SnapshotIndex,
  now: Date,
  { hub = true }: { readonly hub?: boolean } = {},
): Promise<boolean> {
  return drizzleOf(database).transaction(async (tx) => {
    const [held] = await tx
      .select({ id: snapshots.id })
      .from(snapshots)
      .where(heldBy(scope, owner))
      .for("update")
      .limit(1);
    if (held === undefined) {
      return false;
    }
    // A retry starts clean: whatever an interrupted attempt left behind goes first. A new index
    // may name other bodies, so what was embedded of the old one no longer says the snapshot is
    // done; the vectors themselves stay with their bodies (ADR-0064). The copy of the old entries
    // for the search across packs goes with them (ADR-0104).
    await tx.delete(indexEntries).where(eq(indexEntries.snapshotId, scope.snapshotId));
    await tx.delete(snapshotEmbeddings).where(eq(snapshotEmbeddings.snapshotId, scope.snapshotId));
    await tx.delete(hubSnapshots).where(eq(hubSnapshots.snapshotId, scope.snapshotId));

    for (let start = 0; start < index.entries.length; start += ENTRY_BATCH_SIZE) {
      const batch = index.entries.slice(start, start + ENTRY_BATCH_SIZE);
      // The search vector arrives built, in the text form of a tsvector (ADR-0063): the indexer
      // read the words with the pack's language, and the same vector is kept in memory by the
      // command. A searchable entry without one is an empty vector, so that it stays findable
      // by listing; an entry that is not searched has none.
      const rows = sql.join(
        batch.map(
          (entry) =>
            sql`(${entry.path}, ${entry.kind}, ${entry.size}::integer, ${entry.blobSha}, ${entry.skillDir ?? null}, ${entry.name ?? null}, ${entry.title ?? null}, ${entry.description ?? null}, ${entry.frontMatter === undefined ? null : JSON.stringify(entry.frontMatter)}::jsonb, ${entry.searchable ? (entry.search ?? "") : null}::tsvector, ${entry.visible}::boolean, ${entry.digest ?? null}::text, ${entry.servedSize ?? null}::integer, ${entry.listed ?? false}::boolean, ${entry.licenseKind ?? null}::text)`,
        ),
        sql`, `,
      );
      await tx.execute(sql`
        insert into index_entries
          (account_id, snapshot_id, path, kind, size, blob_sha, skill_dir, name, title, description, front_matter, search, visible, digest, served_size, listed, license_kind)
        select
          ${scope.accountId}::uuid, ${scope.snapshotId}::uuid,
          v.path, v.kind, v.size, v.blob_sha, v.skill_dir, v.name, v.title, v.description, v.front_matter,
          v.search, v.visible, v.digest, v.served_size, v.listed, v.license_kind
        from (values ${rows})
          as v (path, kind, size, blob_sha, skill_dir, name, title, description, front_matter, search, visible, digest, served_size, listed, license_kind)
      `);
    }

    await tx
      .update(snapshots)
      .set({
        status: "ready",
        indexVersion: index.version,
        truncated: index.truncated,
        fileCount: index.entries.length,
        indexedFileCount: index.entries.filter((entry) => entry.searchable).length,
        indexedBytes: index.indexedBytes,
        diagnostics: [...index.diagnostics],
        license: index.license,
        leaseExpiresAt: null,
        leaseOwner: null,
        indexedAt: now,
        // A first index is written for whoever asked for it: read now, so that it is the last
        // read of its repository when what is over the number kept is removed (ADR-0199). One
        // written again under newer rules was asked for by nobody, as a rule: it stays as unread
        // as it was, or every index would look read after a release.
        readAt: sql`case when ${snapshots.indexVersion} > 0 then ${snapshots.readAt} else ${now.toISOString()}::timestamptz end`,
        updatedAt: now,
      })
      .where(scoped(scope));
    // Where the index is the one a search across packs covers now, as the index of a default
    // branch's newest commit is, its entries are copied for that search with it (ADR-0104).
    if (hub) {
      await copyHubSnapshot(tx, scope.snapshotId);
    }
    await holdBodies(tx, index);
    return true;
  });
}

/** Why an index was not written: a body it was read from is stored no longer. */
export const BODY_GONE = "indexer.body_gone";

/**
 * Makes sure, as the last thing the writing of an index does, that every body it was read from
 * is stored, and that none goes before the index is there to name it (ADR-0139): a body the
 * indexing found stored may have been named by one other index, which went meanwhile. An entry
 * whose body was read says its digest; of any other nothing was ever stored.
 */
async function holdBodies(tx: Drizzle, index: SnapshotIndex): Promise<void> {
  const read = [
    ...new Set(
      index.entries.filter((entry) => entry.digest !== undefined).map((entry) => entry.blobSha),
    ),
  ];
  if (read.length === 0) {
    return;
  }
  await shareInstallation(tx, "bodies");
  const { rows } = await tx.execute<{ gone: number }>(sql`
    select count(*)::integer as gone from unnest(${sql.param(read)}::text[]) as body (sha)
    where not exists (select 1 from ${blobs} where ${blobs.sha} = body.sha)`);
  const gone = rows[0]?.gone ?? 0;
  if (gone > 0) {
    throw new DomainError(
      BODY_GONE,
      `${gone} of the ${read.length} bodies the index was read from went before it was written`,
    );
  }
}

export async function getSnapshotDiagnostics(
  database: Database,
  scope: SnapshotScope,
): Promise<readonly SnapshotDiagnostic[]> {
  const [row] = await drizzleOf(database)
    .select({ diagnostics: snapshots.diagnostics })
    .from(snapshots)
    .where(scoped(scope))
    .limit(1);
  return row?.diagnostics ?? [];
}
