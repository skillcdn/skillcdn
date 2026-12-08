import { and, eq, notExists, sql } from "drizzle-orm";
import { type Database, type Drizzle, drizzleOf } from "../client.js";
import { accounts, blobs, indexEntries, repoRefs, repos, snapshots } from "../schema.js";
import { rankOfRepository, tierAt } from "./ahead.js";
import { EMBED_TIERS, type EmbedTier } from "./embeddings.js";
import { PINNED_REF_PREFIX, type RepoVisibility } from "./repos.js";
import type { SnapshotScope } from "./snapshots.js";
import { deleteUnreferencedSectionVectors } from "./vectors.js";

// Which indexes are kept (ADR-0086, ADR-0145): the index of a commit a ref of its repository
// points at, or pointed at last, for as long as the ref is remembered, where the repository is a
// pack; any other index, a pinned commit's, a commit a ref moved on from and every index of a
// repository that is no pack, for a time after it was last read. What goes takes its entries
// and its embedding progress with it, and then the bodies and vectors nothing names any more.
// How it goes (ADR-0139): each index in a transaction of its own, its entries a batch at a time,
// so that no statement grows with how many indexes a pass removes or how large one is.

/**
 * Notes that the index of a snapshot was read, at most once in `everyMs`: a write a read does
 * not wait for, and that most reads never make. True when the note was written.
 */
export async function touchSnapshot(
  database: Database,
  scope: SnapshotScope,
  now: Date,
  everyMs: number,
): Promise<boolean> {
  const rows = await drizzleOf(database)
    .update(snapshots)
    .set({ readAt: now })
    .where(
      and(
        eq(snapshots.id, scope.snapshotId),
        eq(snapshots.accountId, scope.accountId),
        sql`${snapshots.readAt} < ${new Date(now.getTime() - everyMs).toISOString()}::timestamptz`,
      ),
    )
    .returning({ id: snapshots.id });
  return rows.length > 0;
}

/** How many entries of an index one statement removes, unless the caller says otherwise. */
export const PRUNE_ENTRY_BATCH = 1000;

export interface PruneOptions {
  readonly now: Date;
  /** An index nothing points at goes when it was neither read nor written since this instant. */
  readonly before: Date;
  /** How many snapshots one pass removes at most, the longest unread first. */
  readonly limit: number;
  /**
   * The repositories the operator lists, `/gh/owner/repo` each: packs whatever they hold, so
   * that their refs keep their indexes (ADR-0145). None unless said.
   */
  readonly listed?: readonly string[] | undefined;
  /** How many entries one statement removes: {@link PRUNE_ENTRY_BATCH} unless said. */
  readonly batch?: number | undefined;
  /** Asked before each snapshot: the pass ends there once it answers true. */
  readonly stop?: (() => boolean) | undefined;
}

/** A snapshot whose removal failed: it is kept whole, and counted as read at the pass's `now`. */
export interface PruneFailure {
  readonly snapshotId: string;
  readonly repoId: string;
  readonly commitSha: string;
  readonly error: unknown;
}

export interface PruneResult {
  readonly snapshots: number;
  /** The index entries that went with them. */
  readonly entries: number;
  /** Bodies no index entry of any repository references any more, after the snapshots went. */
  readonly blobs: number;
  readonly failures: readonly PruneFailure[];
}

/**
 * The snapshots nothing keeps (ADR-0086, ADR-0145): no moving ref of a pack points at their
 * commit or pointed at it last, nobody read them and nothing wrote them since `before`, and no
 * process is indexing them as of `now`. A pack is what the worker ranks as one (ADR-0072): a
 * ref of any other repository keeps nothing, and its indexes live by being read.
 */
function unkept(now: Date, before: Date, listed: readonly string[]) {
  const at = sql`${now.toISOString()}::timestamptz`;
  const since = sql`${before.toISOString()}::timestamptz`;
  const held = sql`exists (select 1 from ${repoRefs} where ${repoRefs.repoId} = ${snapshots.repoId} and ${repoRefs.ref} not like ${`${PINNED_REF_PREFIX}%`} and (${repoRefs.commitSha} = ${snapshots.commitSha} or ${repoRefs.previousCommitSha} = ${snapshots.commitSha}))`;
  // Asked of the repository, as the indexing ahead asks it: any index of it says what it holds.
  const pack = sql`exists (select 1 from ${repos} inner join ${accounts} on ${accounts.id} = ${repos.accountId} where ${repos.id} = ${snapshots.repoId} and ${rankOfRepository(listed)} < ${EMBED_TIERS.indexOf("other")})`;
  const kept = sql`(${held} and ${pack})`;
  return and(
    sql`not ${kept}`,
    sql`${snapshots.readAt} < ${since}`,
    sql`${snapshots.updatedAt} < ${since}`,
    sql`not (${snapshots.status} = 'indexing' and ${snapshots.leaseExpiresAt} > ${at})`,
  );
}

/**
 * Removes the indexes nothing keeps (ADR-0086), the longest unread first, at most `limit` of
 * them, each in a transaction of its own (ADR-0139): its entries a batch at a time, the bodies
 * and the vectors that no entry of any repository names any more after each batch, its embedding
 * progress, and the note that its commit was confirmed as a pinned one. What a pass removed stays
 * removed whatever happens after it. A snapshot whose removal fails is kept whole and counted as
 * read now, so that the next pass does not start with it again, and the pass goes on with the
 * next; the result says which failed and why.
 */
export async function pruneSnapshots(
  database: Database,
  options: PruneOptions,
): Promise<PruneResult> {
  const db = drizzleOf(database);
  const batch = Math.max(1, Math.trunc(options.batch ?? PRUNE_ENTRY_BATCH));
  const going = await db
    .select({ id: snapshots.id, repoId: snapshots.repoId, commitSha: snapshots.commitSha })
    .from(snapshots)
    .where(unkept(options.now, options.before, options.listed ?? []))
    .orderBy(snapshots.readAt, snapshots.id)
    .limit(Math.max(0, options.limit));
  let removed = 0;
  let entries = 0;
  let bodies = 0;
  const failures: PruneFailure[] = [];
  for (const row of going) {
    if (options.stop?.() === true) {
      break;
    }
    try {
      const done = await removeSnapshot(db, row.id, options, batch);
      if (done !== undefined) {
        removed += 1;
        entries += done.entries;
        bodies += done.blobs;
      }
    } catch (error) {
      failures.push({ snapshotId: row.id, repoId: row.repoId, commitSha: row.commitSha, error });
      // Whatever failed, the next pass starts with the next in line, and this one is tried
      // again once it has gone unread for the time once more.
      await db.update(snapshots).set({ readAt: options.now }).where(eq(snapshots.id, row.id));
    }
  }
  return { snapshots: removed, entries, blobs: bodies, failures };
}

/**
 * Removes one snapshot nothing keeps, in one transaction, its entries `batch` at a time. Nothing
 * when it is kept now, or another transaction holds its row.
 */
async function removeSnapshot(
  db: Drizzle,
  id: string,
  options: PruneOptions,
  batch: number,
): Promise<{ entries: number; blobs: number } | undefined> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ repoId: snapshots.repoId, commitSha: snapshots.commitSha })
      .from(snapshots)
      .where(and(eq(snapshots.id, id), unkept(options.now, options.before, options.listed ?? [])))
      // Whoever claims or reads it meanwhile waits for this transaction, and finds the row gone;
      // a reader that came before sees the whole index until then.
      .for("update", { skipLocked: true });
    if (row === undefined) {
      return undefined;
    }
    let entries = 0;
    let removed = 0;
    let after: string | undefined;
    for (;;) {
      // A batch is the next entries by path, read from the index of the snapshot's paths past
      // the last batch, so that no batch reads again the rows the batches before removed, which
      // stay in the table until this transaction ends; and it is removed by where its rows lie,
      // which the database reads them by and nothing else: named by their ids, they were joined
      // against a scan of the whole table. Entries are never updated, so where one lies does
      // not change under the statement. The last path is the database's, in its own order.
      const past = after === undefined ? sql`` : sql` and ${indexEntries.path} > ${after}`;
      const gone = await tx.execute<{ sha: string; last: string }>(sql`
        with batch as (
          select ctid, ${indexEntries.path} as path from ${indexEntries}
          where ${indexEntries.snapshotId} = ${id}${past}
          order by ${indexEntries.path}
          limit ${batch}
        ), gone as (
          delete from ${indexEntries}
          where ${indexEntries.snapshotId} = ${id} and ctid = any(array(select ctid from batch))
          returning ${indexEntries.blobSha} as sha
        )
        select sha, (select max(path) from batch) as last from gone`);
      const [first] = gone.rows;
      if (first === undefined) {
        break;
      }
      after = first.last;
      entries += gone.rows.length;
      // Only the bodies of these entries can have become unreferenced, and the table is shared
      // with every other repository. A body this index names again in a later batch is still
      // named now, and is looked at again after that batch.
      const shas = [...new Set(gone.rows.map((entry) => entry.sha))];
      const unreferenced = await tx
        .delete(blobs)
        .where(
          and(
            sql`${blobs.sha} = any(${sql.param(shas)}::text[])`,
            notExists(
              tx
                .select({ sha: indexEntries.blobSha })
                .from(indexEntries)
                .where(eq(indexEntries.blobSha, blobs.sha)),
            ),
          ),
        )
        .returning({ sha: blobs.sha });
      removed += unreferenced.length;
      await deleteUnreferencedSectionVectors(tx, shas);
      if (gone.rows.length < batch) {
        break;
      }
    }
    await tx.delete(snapshots).where(eq(snapshots.id, id));
    await tx
      .delete(repoRefs)
      .where(
        and(
          eq(repoRefs.repoId, row.repoId),
          eq(repoRefs.ref, `${PINNED_REF_PREFIX}${row.commitSha}`),
        ),
      );
    return { entries, blobs: removed };
  });
}

/** What a deployment keeps of one repository: its indexes, what holds them and what they weigh. */
export interface KeptRepository {
  readonly host: string;
  /** The account's login, as the host spells it. */
  readonly owner: string;
  readonly name: string;
  readonly visibility: RepoVisibility;
  /** The rank of the repository as the worker ranks it (ADR-0072): `other` is no pack. */
  readonly tier: EmbedTier;
  /** The indexes kept of it, whatever their state. */
  readonly snapshots: number;
  /**
   * Those of a commit a remembered ref points at, or pointed at last: kept whatever their age
   * where the repository is a pack, and by being read like the rest where it is not (ADR-0145).
   */
  readonly held: number;
  /** The index entries of those indexes: one per file of each commit that was read. */
  readonly entries: number;
  /** The bytes of the bodies they index, counted for each index that names a body. */
  readonly bytes: number;
  /** The moving refs remembered of it. */
  readonly refs: number;
  /** When one of its indexes was last read, as a read notes it. */
  readonly lastReadAt: Date;
}

/**
 * The repositories a deployment keeps indexes of, the most index entries first, at most `limit`:
 * what the operator reads of where the indexes went and what keeps them (ADR-0086). `listed`
 * holds the repositories the operator lists, `/gh/owner/repo` each, which rank first.
 */
export async function listKeptRepositories(
  database: Database,
  options: { readonly listed: readonly string[]; readonly limit: number },
): Promise<KeptRepository[]> {
  const moving = sql`${repoRefs.repoId} = ${repos.id} and ${repoRefs.ref} not like ${`${PINNED_REF_PREFIX}%`}`;
  const held = sql`exists (select 1 from ${repoRefs} where ${moving} and (${repoRefs.commitSha} = ${snapshots.commitSha} or ${repoRefs.previousCommitSha} = ${snapshots.commitSha}))`;
  const rows = await drizzleOf(database)
    .select({
      host: repos.host,
      owner: accounts.login,
      name: repos.name,
      visibility: repos.visibility,
      rank: rankOfRepository(options.listed),
      snapshots: sql<number>`count(*)::integer`,
      held: sql<number>`(count(*) filter (where ${held}))::integer`,
      entries: sql<string>`coalesce(sum(${snapshots.fileCount}), 0)`,
      bytes: sql<string>`coalesce(sum(${snapshots.indexedBytes}), 0)`,
      refs: sql<number>`(select count(*) from ${repoRefs} where ${moving})::integer`,
      lastReadAt: sql<Date>`max(${snapshots.readAt})`,
    })
    .from(snapshots)
    .innerJoin(repos, eq(repos.id, snapshots.repoId))
    .innerJoin(accounts, eq(accounts.id, repos.accountId))
    .groupBy(repos.id, repos.host, accounts.login, repos.name, repos.visibility)
    .orderBy(sql`sum(${snapshots.fileCount}) desc`, repos.host, accounts.login, repos.name)
    .limit(Math.max(0, options.limit));
  return rows.map(({ rank, ...row }) => ({
    ...row,
    tier: tierAt(rank),
    entries: Number(row.entries),
    bytes: Number(row.bytes),
    lastReadAt: new Date(row.lastReadAt),
  }));
}
