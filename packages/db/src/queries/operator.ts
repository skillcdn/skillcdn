import { and, eq, sql } from "drizzle-orm";
import { type Database, drizzleOf } from "../client.js";
import { indexEntries, operatorRepositories, repoRefs, repos, snapshots } from "../schema.js";
import { deleteUnreferencedBodies } from "./blobs.js";
import type { RepoAlias } from "./repos.js";

// The operator's lists and the takedown (ADR-0026). Neither is tenant data.

export type OperatorListKind = "verified" | "featured" | "blocked";
export const OPERATOR_LIST_KINDS: readonly OperatorListKind[] = ["verified", "featured", "blocked"];

export interface OperatorRepository {
  readonly kind: OperatorListKind;
  /** Canonical, as the operator wrote it: `/gh/owner/repo`, with a ref and a path on a featured entry. */
  readonly address: string;
  readonly createdAt: Date;
}

/** Every entry, or those of one kind, oldest first. */
export async function listOperatorRepositories(
  database: Database,
  kind?: OperatorListKind,
): Promise<OperatorRepository[]> {
  return drizzleOf(database)
    .select({
      kind: operatorRepositories.kind,
      address: operatorRepositories.address,
      createdAt: operatorRepositories.createdAt,
    })
    .from(operatorRepositories)
    .where(kind === undefined ? undefined : eq(operatorRepositories.kind, kind))
    .orderBy(operatorRepositories.createdAt, operatorRepositories.address);
}

/** Idempotent: an entry that is already there stays as it was. */
export async function addOperatorRepository(
  database: Database,
  kind: OperatorListKind,
  address: string,
): Promise<void> {
  await drizzleOf(database)
    .insert(operatorRepositories)
    .values({ kind, address })
    .onConflictDoNothing({ target: [operatorRepositories.kind, operatorRepositories.address] });
}

/** True when the entry was there. */
export async function removeOperatorRepository(
  database: Database,
  kind: OperatorListKind,
  address: string,
): Promise<boolean> {
  const rows = await drizzleOf(database)
    .delete(operatorRepositories)
    .where(and(eq(operatorRepositories.kind, kind), eq(operatorRepositories.address, address)))
    .returning({ id: operatorRepositories.id });
  return rows.length > 0;
}

export interface PurgeResult {
  readonly snapshots: number;
  /** Bodies no index entry of any repository references any more, after the snapshots went. */
  readonly blobs: number;
}

/**
 * Removes what was indexed for a repository: its snapshots with their entries, its cached refs,
 * and then every body nothing references any more. The repository row and its aliases stay, so
 * that a blocked repository keeps answering as one that does not exist without being resolved
 * again. `undefined` when the alias names no repository.
 */
export async function purgeRepository(
  database: Database,
  alias: RepoAlias,
): Promise<PurgeResult | undefined> {
  const db = drizzleOf(database);
  const [found] = await db
    .select({ id: repos.id })
    .from(repos)
    .innerJoin(
      sql`repo_aliases`,
      sql`repo_aliases.repo_id = ${repos.id} and repo_aliases.host = ${alias.host} and repo_aliases.owner = ${alias.owner} and repo_aliases.name = ${alias.repo}`,
    )
    .limit(1);
  if (found === undefined) return undefined;
  return purgeRepositoryIndex(database, found.id);
}

/**
 * Removes what was indexed for the repository with this id: see {@link purgeRepository}. For a
 * caller that knows the repository by more than a name, such as one acting on what the git host
 * reported about it.
 */
export async function purgeRepositoryIndex(
  database: Database,
  repoId: string,
): Promise<PurgeResult> {
  return drizzleOf(database).transaction(async (tx) => {
    // Whoever writes an index of it finishes first, so that its entries are among those below.
    await tx
      .select({ id: snapshots.id })
      .from(snapshots)
      .where(eq(snapshots.repoId, repoId))
      .orderBy(snapshots.id)
      .for("update");
    // The bodies this repository referred to, noted before its entries go: only those can have
    // become unreferenced, and the table is content-addressed and shared with every other repo.
    const referred = await tx
      .selectDistinct({ sha: indexEntries.blobSha })
      .from(indexEntries)
      .innerJoin(snapshots, eq(indexEntries.snapshotId, snapshots.id))
      .where(eq(snapshots.repoId, repoId));
    const removed = await tx
      .delete(snapshots)
      .where(eq(snapshots.repoId, repoId))
      .returning({ id: snapshots.id });
    await tx.delete(repoRefs).where(eq(repoRefs.repoId, repoId));
    // Last, as in the removal of one index: under a lock that is held for the bodies alone.
    const bodies = await deleteUnreferencedBodies(
      tx,
      referred.map((row) => row.sha),
    );
    return { snapshots: removed.length, blobs: bodies };
  });
}
