import { and, eq, ne, notExists, type SQL, sql } from "drizzle-orm";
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
// How many are kept (ADR-0199): of the indexes no ref holds, a repository and an account keep
// only so many, the last read first, whatever their age; and what every index of the
// installation comes to together is measured here, for whoever bounds it.

/**
 * Over `snapshots`: a moving ref of the repository points at the commit, or pointed at it last.
 * Such an index answers for the ref (ADR-0068), whether or not its repository is a pack.
 */
const heldByRef = sql`exists (select 1 from ${repoRefs} where ${repoRefs.repoId} = ${snapshots.repoId} and ${repoRefs.ref} not like ${`${PINNED_REF_PREFIX}%`} and (${repoRefs.commitSha} = ${snapshots.commitSha} or ${repoRefs.previousCommitSha} = ${snapshots.commitSha}))`;

/** Over `snapshots`: a process is indexing it as of `now`, under a claim that still holds. */
const beingIndexed = (now: Date) =>
  sql`(${snapshots.status} = 'indexing' and ${snapshots.leaseExpiresAt} > ${now.toISOString()}::timestamptz)`;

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
  const since = sql`${before.toISOString()}::timestamptz`;
  // Asked of the repository, as the indexing ahead asks it: any index of it says what it holds.
  const pack = sql`exists (select 1 from ${repos} inner join ${accounts} on ${accounts.id} = ${repos.accountId} where ${repos.id} = ${snapshots.repoId} and ${rankOfRepository(listed)} < ${EMBED_TIERS.indexOf("other")})`;
  const kept = sql`(${heldByRef} and ${pack})`;
  return and(
    sql`not ${kept}`,
    sql`${snapshots.readAt} < ${since}`,
    sql`${snapshots.updatedAt} < ${since}`,
    sql`not ${beingIndexed(now)}`,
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
  const nothingKeeps = unkept(options.now, options.before, options.listed ?? []);
  const going = await db
    .select({ id: snapshots.id, repoId: snapshots.repoId, commitSha: snapshots.commitSha })
    .from(snapshots)
    .where(nothingKeeps)
    .orderBy(snapshots.readAt, snapshots.id)
    .limit(Math.max(0, options.limit));
  return removeEach(db, going, nothingKeeps, options);
}

/** A snapshot a pass found to remove. */
interface Going {
  readonly id: string;
  readonly repoId: string;
  readonly commitSha: string;
}

/**
 * Removes the snapshots a pass found, in their order, each in a transaction of its own
 * (ADR-0139) and only where `going` still holds of it there. One whose removal fails is kept
 * whole and counted as read at `now`, and the pass goes on with the next.
 */
async function removeEach(
  db: Drizzle,
  found: readonly Going[],
  going: SQL | undefined,
  options: Pick<PruneOptions, "now" | "batch" | "stop">,
): Promise<PruneResult> {
  const batch = Math.max(1, Math.trunc(options.batch ?? PRUNE_ENTRY_BATCH));
  let removed = 0;
  let entries = 0;
  let bodies = 0;
  const failures: PruneFailure[] = [];
  for (const row of found) {
    if (options.stop?.() === true) {
      break;
    }
    try {
      const done = await removeSnapshot(db, row.id, going, batch);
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
 * Removes one snapshot in one transaction, its entries `batch` at a time. Nothing when `going`
 * holds of it no longer, as when it is kept now, or when another transaction holds its row.
 */
async function removeSnapshot(
  db: Drizzle,
  id: string,
  going: SQL | undefined,
  batch: number,
): Promise<{ entries: number; blobs: number } | undefined> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ repoId: snapshots.repoId, commitSha: snapshots.commitSha })
      .from(snapshots)
      .where(and(eq(snapshots.id, id), going))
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

/**
 * How many indexes no ref holds are kept (ADR-0199): the index of a commit an address is pinned
 * to, and of one a ref moved on from. `0` is no bound.
 */
export interface KeepBounds {
  /** Of one repository. */
  readonly perRepository: number;
  /** Of the repositories of one account together. */
  readonly perAccount: number;
}

export interface EvictOptions {
  readonly now: Date;
  readonly keep: KeepBounds;
  /** How many indexes one call removes at most, the longest unread first. */
  readonly limit: number;
  /** How many entries one statement removes: {@link PRUNE_ENTRY_BATCH} unless said. */
  readonly batch?: number | undefined;
  /** Asked before each snapshot: the call ends there once it answers true. */
  readonly stop?: (() => boolean) | undefined;
}

/** In place of a bound that is none: more than a table holds. */
const NO_BOUND = 2_147_483_647;

/**
 * Removes the indexes of an account's repositories that are over what is kept of those no ref
 * holds (ADR-0199): past `keep.perRepository` of a repository, and then past `keep.perAccount`
 * of the account's repositories together, the last read stay and the longest unread go, at most
 * `limit` of them a call. What a moving ref points at, or pointed at last, is neither counted
 * nor removed, and neither is a commit that waits to be indexed or is being indexed: whoever
 * waits for it is given it. Each goes as an index nothing keeps does (ADR-0139), and is indexed
 * again by the next request for its commit. Nothing happens where the account is within its
 * bounds, so the call may be made after every index written.
 */
export async function evictSnapshots(
  database: Database,
  accountId: string,
  options: EvictOptions,
): Promise<PruneResult> {
  const db = drizzleOf(database);
  const perRepository = options.keep.perRepository > 0 ? options.keep.perRepository : NO_BOUND;
  const perAccount = options.keep.perAccount > 0 ? options.keep.perAccount : NO_BOUND;
  const unheld = and(
    eq(snapshots.accountId, accountId),
    sql`not ${heldByRef}`,
    ne(snapshots.status, "pending"),
    sql`not ${beingIndexed(options.now)}`,
  );
  // The place of each among those of its repository, the last read first; then, of those a
  // repository keeps, the place among those of the account. What is over either goes.
  const over = await db.execute<{ id: string; repo_id: string; commit_sha: string }>(sql`
    with unheld as (
      select ${snapshots.id} as id, ${snapshots.repoId} as repo_id,
        ${snapshots.commitSha} as commit_sha, ${snapshots.readAt} as read_at,
        row_number() over (
          partition by ${snapshots.repoId} order by ${snapshots.readAt} desc, ${snapshots.id} desc
        ) as in_repository
      from ${snapshots}
      where ${unheld}
    ), counted as (
      select unheld.*,
        row_number() over (
          partition by (in_repository <= ${perRepository}) order by read_at desc, id desc
        ) as in_account
      from unheld
    )
    select id, repo_id, commit_sha from counted
    where in_repository > ${perRepository} or in_account > ${perAccount}
    order by read_at, id
    limit ${Math.max(0, Math.trunc(options.limit))}`);
  const found = over.rows.map((row) => ({
    id: row.id,
    repoId: row.repo_id,
    commitSha: row.commit_sha,
  }));
  return removeEach(db, found, unheld, options);
}

/**
 * What an index entry is counted as in the size of an index, in bytes: about what a file that
 * is listed and not searched takes in the table of the entries and its indexes.
 */
export const INDEX_ENTRY_BYTES = 512;

/**
 * The size of indexes as an installation counts it (ADR-0199), in bytes: the text they made
 * searchable, and {@link INDEX_ENTRY_BYTES} for every file they list. An estimate of what they
 * add to the database, made of what each index says of itself, and no reading of the disk: a
 * table does not shrink when rows leave it, and what is counted has to.
 */
export function sizeOfIndexes(of: { readonly entries: number; readonly bytes: number }): number {
  return of.bytes + of.entries * INDEX_ENTRY_BYTES;
}

/** What the indexes of an installation come to, whatever their state. */
export interface IndexTotals {
  readonly snapshots: number;
  /** Their index entries: one per file of each commit that was read. */
  readonly entries: number;
  /** The bytes of the bodies they index, counted for each index that names a body. */
  readonly bytes: number;
  /** {@link sizeOfIndexes} of the two. */
  readonly size: number;
}

/**
 * What every index of the installation comes to together (ADR-0199): read from the rows of the
 * snapshots, one for each index, and never from their entries. Not tenant data: the figure is
 * the installation's, and names no account.
 */
export async function measureIndexes(database: Database): Promise<IndexTotals> {
  const [row] = await drizzleOf(database)
    .select({
      snapshots: sql<number>`count(*)::integer`,
      entries: sql<string>`coalesce(sum(${snapshots.fileCount}), 0)`,
      bytes: sql<string>`coalesce(sum(${snapshots.indexedBytes}), 0)`,
    })
    .from(snapshots);
  const entries = Number(row?.entries ?? 0);
  const bytes = Number(row?.bytes ?? 0);
  return {
    snapshots: row?.snapshots ?? 0,
    entries,
    bytes,
    size: sizeOfIndexes({ entries, bytes }),
  };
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
