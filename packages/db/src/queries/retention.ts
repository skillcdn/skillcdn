import { LOCAL_HOST_KEY } from "@skillcdn/core";
import { and, eq, ne, type SQL, sql } from "drizzle-orm";
import { type Database, type Drizzle, drizzleOf } from "../client.js";
import { tryLockInstallation } from "../locks.js";
import { accounts, indexEntries, repoRefs, repos, snapshots } from "../schema.js";
import { rankOfRepository, tierAt } from "./ahead.js";
import { deleteUnreferencedBodies } from "./blobs.js";
import { EMBED_TIERS, type EmbedTier } from "./embeddings.js";
import { PINNED_REF_PREFIX, type RepoVisibility } from "./repos.js";
import type { SnapshotScope } from "./snapshots.js";

// Which indexes are kept (ADR-0086, ADR-0145): the index of a commit a ref of its repository
// points at, or pointed at last, for as long as the ref is remembered, where the repository is a
// pack; any other index, a pinned commit's, a commit a ref moved on from and every index of a
// repository that is no pack, for a time after it was last read. What goes takes its entries
// and its embedding progress with it, and then the bodies and vectors nothing names any more.
// How it goes (ADR-0139): each index in a transaction of its own, its entries a batch at a time,
// so that no statement grows with how many indexes a pass removes or how large one is.
// How many are kept (ADR-0199): of the indexes no ref holds, a repository and an account keep
// only so many, the last read first, whatever their age; what every index of the installation
// comes to together is measured here, for whoever bounds it; and where that is as much as it may
// hold, what is removed to make room is found here and goes the same way, one process at a time.

/**
 * Over `snapshots`: a moving ref of the repository points at the commit, or pointed at it last.
 * Such an index answers for the ref (ADR-0068), whether or not its repository is a pack.
 */
const heldByRef = sql`exists (select 1 from ${repoRefs} where ${repoRefs.repoId} = ${snapshots.repoId} and ${repoRefs.ref} not like ${`${PINNED_REF_PREFIX}%`} and (${repoRefs.commitSha} = ${snapshots.commitSha} or ${repoRefs.previousCommitSha} = ${snapshots.commitSha}))`;

/** Over `snapshots`: a process is indexing it as of `now`, under a claim that still holds. */
const beingIndexed = (now: Date) =>
  sql`(${snapshots.status} = 'indexing' and ${snapshots.leaseExpiresAt} > ${now.toISOString()}::timestamptz)`;

/**
 * Notes that the index of a snapshot was read, at most once in `everyMs`: a write most reads
 * never make. True when the note was written; false when one that recent was, or when the index
 * is there no longer. It waits for whoever is removing the index, and then finds it gone.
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
  /** What they were counted as in what the installation holds: {@link sizeOfIndexes} of them. */
  readonly size: number;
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
 * them, each in a transaction of its own (ADR-0139): its entries a batch at a time, its embedding
 * progress, the note that its commit was confirmed as a pinned one, and at the end the bodies and
 * the vectors that no entry of any repository names any more. What a pass removed stays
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
  return removeEach(db, going, () => nothingKeeps, options);
}

/** A snapshot a pass found to remove. */
export interface Going {
  readonly id: string;
  readonly repoId: string;
  readonly commitSha: string;
}

/** How the snapshots a pass found are removed. */
interface RemoveOptions extends Pick<PruneOptions, "now" | "batch" | "stop"> {
  /** Asked first in the transaction that removes one: the snapshot stays where it answers false. */
  readonly turn?: ((tx: Drizzle) => Promise<boolean>) | undefined;
  /** Whether the refs at its commit are forgotten with it, and not only the note of a pinned one. */
  readonly forgetRefs?: boolean | undefined;
}

/**
 * Removes the snapshots a pass found, in their order, each in a transaction of its own
 * (ADR-0139) and only where what `going` says of it still holds there. One whose removal fails
 * is kept whole and counted as read at `now`, and the pass goes on with the next.
 */
async function removeEach<Found extends Going>(
  db: Drizzle,
  found: readonly Found[],
  going: (row: Found) => SQL | undefined,
  options: RemoveOptions,
): Promise<PruneResult> {
  let removed = 0;
  let entries = 0;
  let bodies = 0;
  let size = 0;
  const failures: PruneFailure[] = [];
  for (const row of found) {
    if (options.stop?.() === true) {
      break;
    }
    try {
      const done = await removeSnapshot(db, row.id, going(row), options);
      if (done !== undefined) {
        removed += 1;
        entries += done.entries;
        bodies += done.blobs;
        size += done.size;
      }
    } catch (error) {
      failures.push({ snapshotId: row.id, repoId: row.repoId, commitSha: row.commitSha, error });
      // Whatever failed, the next pass starts with the next in line, and this one is tried
      // again once it has gone unread for the time once more.
      await db.update(snapshots).set({ readAt: options.now }).where(eq(snapshots.id, row.id));
    }
  }
  return { snapshots: removed, entries, blobs: bodies, size, failures };
}

/**
 * Removes one snapshot in one transaction, its entries `batch` at a time. Nothing when `going`
 * holds of it no longer, as when it is kept now, when another transaction holds its row, or when
 * it is not this process's turn.
 */
async function removeSnapshot(
  db: Drizzle,
  id: string,
  going: SQL | undefined,
  options: RemoveOptions,
): Promise<{ entries: number; blobs: number; size: number } | undefined> {
  const batch = Math.max(1, Math.trunc(options.batch ?? PRUNE_ENTRY_BATCH));
  return db.transaction(async (tx) => {
    if (options.turn !== undefined && !(await options.turn(tx))) {
      return undefined;
    }
    const [row] = await tx
      .select({
        repoId: snapshots.repoId,
        commitSha: snapshots.commitSha,
        entries: snapshots.fileCount,
        bytes: snapshots.indexedBytes,
      })
      .from(snapshots)
      .where(and(eq(snapshots.id, id), going))
      // Whoever claims or reads it meanwhile waits for this transaction, and finds the row gone;
      // a reader that came before sees the whole index until then.
      .for("update", { skipLocked: true });
    if (row === undefined) {
      return undefined;
    }
    // Only the bodies of these entries can have become unreferenced, and the table is shared with
    // every other repository.
    const shas = new Set<string>();
    let entries = 0;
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
      for (const entry of gone.rows) {
        shas.add(entry.sha);
      }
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
          options.forgetRefs === true
            ? eq(repoRefs.commitSha, row.commitSha)
            : eq(repoRefs.ref, `${PINNED_REF_PREFIX}${row.commitSha}`),
        ),
      );
    // Last, so that the lock it takes is held for the bodies alone, and whoever holds it waits
    // for no row.
    const bodies = await deleteUnreferencedBodies(tx, [...shas]);
    return { entries, blobs: bodies, size: sizeOfIndexes(row) };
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
  return removeEach(db, found, () => unheld, options);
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

/**
 * How long after it was read or written an index is among the last to be removed to make room
 * (ADR-0199), and how long after it was made a read has to come to say that the index is used,
 * and not only that it was asked for once.
 */
export const READ_LATELY_MS = 3_600_000;

/** A ref of a repository the operator lists, whose index is never removed to make room. */
export interface ListedRef {
  /** `/gh/owner/repo`, in any case. */
  readonly repository: string;
  /** The ref as `repo_refs` keys it: empty for the default branch. */
  readonly ref: string;
}

export interface RoomOptions {
  readonly now: Date;
  readonly listed: readonly ListedRef[];
}

export interface FindRoomOptions extends RoomOptions {
  /** How often a read of an index is noted: one read since may not say so yet. */
  readonly noteMs: number;
  /** What the installation is to hold at most once what is found was removed. */
  readonly target: number;
  /** How many indexes are found at most. */
  readonly limit: number;
}

/** Over `snapshots`: {@link sizeOfIndexes} of the one. */
const sizeOfSnapshot = sql<string>`(${snapshots.fileCount}::bigint * ${sql.raw(String(INDEX_ENTRY_BYTES))} + ${snapshots.indexedBytes})`;

/**
 * Over `snapshots`: may be removed to make room for others (ADR-0199). Whatever a ref points at
 * and however lately it was read, but no index that is being built, or was sent back within
 * {@link READ_LATELY_MS} to be built again, which somebody waits for; none of a pack of the
 * deployment's own directory; and none that answers for a ref the operator lists, unless the host
 * stopped showing the repository to everyone (ADR-0154). A row without an index is no room.
 */
function removable({ now, listed }: RoomOptions): SQL | undefined {
  const lately = sql`${new Date(now.getTime() - READ_LATELY_MS).toISOString()}::timestamptz`;
  const repositories = sql.param(listed.map(({ repository }) => repository.toLowerCase()));
  const refs = sql.param(listed.map(({ ref }) => ref));
  return and(
    sql`${sizeOfSnapshot} > 0`,
    sql`not ${beingIndexed(now)}`,
    sql`not (${snapshots.status} = 'pending' and ${snapshots.updatedAt} >= ${lately})`,
    sql`not exists (select 1 from ${repos} where ${repos.id} = ${snapshots.repoId} and ${repos.host} = ${LOCAL_HOST_KEY})`,
    sql`not exists (
      select 1 from ${repoRefs}
      inner join ${repos} on ${repos.id} = ${repoRefs.repoId}
      inner join ${accounts} on ${accounts.id} = ${repos.accountId}
      inner join unnest(${repositories}::text[], ${refs}::text[]) as listed (repository, ref)
        on listed.repository = lower('/' || ${repos.host} || '/' || ${accounts.login} || '/' || ${repos.name})
        and listed.ref = ${repoRefs.ref}
      where ${repoRefs.repoId} = ${snapshots.repoId} and ${repos.visibility} <> 'withdrawn'
        and (${repoRefs.commitSha} = ${snapshots.commitSha} or ${repoRefs.previousCommitSha} = ${snapshots.commitSha})
    )`,
  );
}

/** An index found to be removed for others, as it was then. */
export interface GoingForRoom extends Going {
  /** When it was last read, and last written, in the database's own words. */
  readonly readAt: string;
  readonly updatedAt: string;
}

/** What there is to remove where the installation holds as much as it may. */
export interface RoomFound {
  /** What the installation holds: the `size` of {@link measureIndexes}. */
  readonly held: number;
  /** What of it may be removed. */
  readonly removable: number;
  /** What to remove, in that order, so that the installation holds no more than was asked for. */
  readonly going: readonly GoingForRoom[];
}

/**
 * Finds what is to be removed for the installation to hold no more than `target` (ADR-0199), at
 * most `limit` indexes. First go those nobody read again an hour or more after they were made,
 * which is what an index asked for once and one of a pack nobody reads look like, then the rest,
 * and last what was read or written within {@link READ_LATELY_MS}; of each, the longest unread
 * first. Of the last it is not asked whether they were read again, which is no sign yet of what
 * is used, and one that was written counts as read then: what was made last goes last of all.
 * Read from the rows of the snapshots, one for each index, and never from their entries; not
 * tenant data, and it names no account.
 */
export async function findRoom(database: Database, options: FindRoomOptions): Promise<RoomFound> {
  const since = options.now.getTime() - READ_LATELY_MS - options.noteMs;
  const used = sql`greatest(${snapshots.readAt}, ${snapshots.updatedAt})`;
  const again = sql`${snapshots.readAt} >= ${snapshots.createdAt} + ${`${READ_LATELY_MS} milliseconds`}::interval`;
  // Which of the three it is among, in the order they go.
  const among = sql`case when ${used} >= ${new Date(since).toISOString()}::timestamptz then 2 when ${again} then 1 else 0 end`;
  const { rows } = await drizzleOf(database).execute<{
    held: string;
    removable: string;
    id: string | null;
    repo_id: string;
    commit_sha: string;
    read_at: string;
    updated_at: string;
  }>(sql`
    with found as (
      select ${snapshots.id} as id, ${snapshots.repoId} as repo_id,
        ${snapshots.commitSha} as commit_sha, ${snapshots.readAt}::text as read_at,
        ${snapshots.updatedAt}::text as updated_at, ${sizeOfSnapshot} as size,
        ${among} as among, ${snapshots.readAt} as read, ${used} as used
      from ${snapshots}
      where ${removable(options)}
    ), removable as (
      select found.*, sum(size) over (
        order by among, case when among = 2 then used else read end, id
      ) as through
      from found
    ), held as (
      select coalesce(sum(${sizeOfSnapshot}), 0) as size from ${snapshots}
    )
    select held.size as held, (select coalesce(sum(size), 0) from removable) as removable,
      going.id, going.repo_id, going.commit_sha, going.read_at, going.updated_at
    from held left join lateral (
      select * from removable where through - size < held.size - ${options.target}::bigint
      order by through limit ${Math.max(0, Math.trunc(options.limit))}
    ) as going on true
    order by going.through`);
  return {
    held: Number(rows[0]?.held ?? 0),
    removable: Number(rows[0]?.removable ?? 0),
    going: rows.flatMap(({ id, ...row }) =>
      id === null
        ? []
        : [
            {
              id,
              repoId: row.repo_id,
              commitSha: row.commit_sha,
              readAt: row.read_at,
              updatedAt: row.updated_at,
            },
          ],
    ),
  };
}

/**
 * Removes the indexes {@link findRoom} found (ADR-0199), as an index nothing keeps is (ADR-0139),
 * each only where it may still go and nobody read or wrote it since, and forgets the refs that
 * point at its commit: what follows the remembered refs of a pack ahead of requests (ADR-0085)
 * would index it again at once, and the next request asks the host where they point as a first
 * one does. The repository's row, its names, settings, tokens and permissions stay. One process
 * of the installation removes at a time: where another does, the call ends and waits for nothing.
 */
export async function makeRoom(
  database: Database,
  going: readonly GoingForRoom[],
  options: RoomOptions & Pick<PruneOptions, "batch" | "stop">,
): Promise<PruneResult> {
  let ceded = false;
  const mayGo = removable(options);
  const asFound = ({ readAt, updatedAt }: GoingForRoom) =>
    and(
      mayGo,
      sql`${snapshots.readAt} = ${readAt}::timestamptz`,
      sql`${snapshots.updatedAt} = ${updatedAt}::timestamptz`,
    );
  return removeEach(drizzleOf(database), going, asFound, {
    now: options.now,
    batch: options.batch,
    stop: () => ceded || options.stop?.() === true,
    forgetRefs: true,
    turn: async (tx) => {
      ceded = !(await tryLockInstallation(tx, "indexRoom"));
      return !ceded;
    },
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
