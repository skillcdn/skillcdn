import { and, asc, eq, inArray } from "drizzle-orm";
import { type Database, drizzleOf } from "../client.js";
import { accounts, packVisibility, repos } from "../schema.js";
import type { RepoScope, RepoVisibility } from "./repos.js";

// Who reads a pack of the deployment's own directory, where the installation said so (ADR-0180).
// A row names one pack, or every pack of an owner with an empty name; the installation's default
// is configuration and has no row. The table is small, one row for each setting anybody made,
// and is read whole: a request that decides one pack and a listing that decides many read it in
// one statement.

/** Who reads a pack: everyone who reaches the deployment, or only those given it. */
export type PackVisibilityValue = "public" | "private";

/** A setting: of one pack, or of every pack of an owner where `name` is null. */
export interface PackVisibilityRecord {
  readonly owner: string;
  readonly name: string | null;
  readonly visibility: PackVisibilityValue;
  readonly updatedAt: Date;
}

/** Every setting there is, by owner and then by name, the owner's own first. */
export async function listPackVisibility(database: Database): Promise<PackVisibilityRecord[]> {
  const rows = await drizzleOf(database)
    .select({
      owner: packVisibility.owner,
      name: packVisibility.name,
      visibility: packVisibility.visibility,
      updatedAt: packVisibility.updatedAt,
    })
    .from(packVisibility)
    .orderBy(asc(packVisibility.owner), asc(packVisibility.name));
  return rows.map((row) => ({ ...row, name: row.name === "" ? null : row.name }));
}

/**
 * Sets who reads one pack (`name`) or every pack of an owner (`name` null), or removes the
 * setting where `visibility` is null, which leaves the pack to its owner's and the owner to the
 * installation's default.
 */
export async function setPackVisibility(
  database: Database,
  scope: { readonly owner: string; readonly name: string | null },
  visibility: PackVisibilityValue | null,
  now: Date,
): Promise<void> {
  const name = scope.name ?? "";
  const db = drizzleOf(database);
  if (visibility === null) {
    await db
      .delete(packVisibility)
      .where(and(eq(packVisibility.owner, scope.owner), eq(packVisibility.name, name)));
    return;
  }
  await db
    .insert(packVisibility)
    .values({ owner: scope.owner, name, visibility, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({
      target: [packVisibility.owner, packVisibility.name],
      set: { visibility, updatedAt: now },
    });
}

/** A pack of the directory the deployment has a row of, with what the row says of it. */
export interface LocalRepositoryRecord extends RepoScope {
  readonly owner: string;
  readonly name: string;
  readonly visibility: RepoVisibility;
}

/**
 * The packs of the directory the deployment ever resolved, by the name the directory gives
 * them: every owner's, or one owner's.
 */
export async function listLocalRepositories(
  database: Database,
  owner?: string,
): Promise<LocalRepositoryRecord[]> {
  return drizzleOf(database)
    .select({
      accountId: repos.accountId,
      repoId: repos.id,
      owner: accounts.login,
      name: repos.name,
      visibility: repos.visibility,
    })
    .from(repos)
    .innerJoin(accounts, eq(accounts.id, repos.accountId))
    .where(
      and(eq(repos.host, "local"), owner === undefined ? undefined : eq(accounts.login, owner)),
    );
}

/**
 * Writes down who reads packs of the directory, as their settings now say: public or private.
 * A pack that was withdrawn stays withdrawn, so that nothing lists or searches it, whatever its
 * setting says. Answers how many rows changed.
 */
export async function setLocalRepositoriesVisibility(
  database: Database,
  scopes: readonly RepoScope[],
  visibility: PackVisibilityValue,
  now: Date,
): Promise<number> {
  if (scopes.length === 0) {
    return 0;
  }
  const rows = await drizzleOf(database)
    .update(repos)
    .set({ visibility, updatedAt: now })
    .where(
      and(
        eq(repos.host, "local"),
        inArray(
          repos.id,
          scopes.map((scope) => scope.repoId),
        ),
        eq(repos.visibility, visibility === "public" ? "private" : "public"),
      ),
    )
    .returning({ id: repos.id });
  return rows.length;
}
