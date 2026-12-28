import type { AddressHost, HostRepository } from "@skillcdn/core";
import { and, desc, eq, gt, lt, notLike, sql } from "drizzle-orm";
import { type Database, drizzleOf } from "../client.js";
import {
  accounts,
  missingRefs,
  missingRepos,
  repoAliases,
  repoRefs,
  repos,
  snapshots,
} from "../schema.js";
import { purgeRepositoryIndex } from "./operator.js";

export interface RepoRecord {
  readonly id: string;
  readonly accountId: string;
  readonly host: AddressHost;
  /** What the host reported; this is what gets handed back to domain code. */
  readonly repository: HostRepository;
}

export interface RepoAliasRecord extends RepoRecord {
  /** When the host last confirmed that this name means this repository. */
  readonly checkedAt: Date;
}

export interface RepoAlias {
  /** A git host, or `local` for a pack served from a directory of the deployment (ADR-0071). */
  readonly host: AddressHost;
  /** As the address parser produces them: in lower case on a git host, as written on `local`. */
  readonly owner: string;
  readonly repo: string;
}

/**
 * What is written down of who may read a repository: what the host reported, `public` or
 * `private`, or `withdrawn` for one the host stopped showing to everyone while nobody who can
 * see it has said since whether it is private or gone (ADR-0154). Nothing serves a withdrawn
 * repository to everyone, and nothing keeps or looks at it as a pack.
 */
export type RepoVisibility = "public" | "private" | "withdrawn";

/**
 * The visibility a domain record carries: anything not public is answered only to whoever the
 * host lets see it, which is what a withdrawn repository is to everyone who asks.
 */
export function hostVisibility(visibility: RepoVisibility): HostRepository["visibility"] {
  return visibility === "public" ? "public" : "private";
}

/** Tenant-scoped arguments: every query on tenant data names the account. */
export interface RepoScope {
  readonly accountId: string;
  readonly repoId: string;
}

/** The state of the index of a repository named under a host, at the commit its default resolves to. */
export interface AliasIndexState {
  readonly owner: string;
  readonly name: string;
  readonly status: "pending" | "indexing" | "ready" | "failed";
  readonly errorCode: string | null;
}

/**
 * The state of the index of every repository named under `host` whose default ref is known, at
 * the commit it resolves to: what the list of the directory's packs says pack by pack, read for
 * all of them at once (ADR-0183). A repository whose commit has no snapshot is not in it.
 */
export async function listAliasIndexStates(
  database: Database,
  host: AddressHost,
): Promise<AliasIndexState[]> {
  return drizzleOf(database)
    .select({
      owner: repoAliases.owner,
      name: repoAliases.name,
      status: snapshots.status,
      errorCode: snapshots.errorCode,
    })
    .from(repoAliases)
    .innerJoin(repos, eq(repos.id, repoAliases.repoId))
    .innerJoin(
      repoRefs,
      and(
        eq(repoRefs.accountId, repos.accountId),
        eq(repoRefs.repoId, repos.id),
        eq(repoRefs.ref, ""),
      ),
    )
    .innerJoin(
      snapshots,
      and(
        eq(snapshots.accountId, repos.accountId),
        eq(snapshots.repoId, repos.id),
        eq(snapshots.commitSha, repoRefs.commitSha),
      ),
    )
    .where(eq(repoAliases.host, host));
}

/** The repository an `owner/name` spelling was last seen to mean, however long ago that was. */
export async function findRepoByAlias(
  database: Database,
  alias: RepoAlias,
): Promise<RepoAliasRecord | undefined> {
  const [row] = await drizzleOf(database)
    .select({ alias: repoAliases, repo: repos, account: accounts })
    .from(repoAliases)
    .innerJoin(repos, eq(repos.id, repoAliases.repoId))
    .innerJoin(accounts, eq(accounts.id, repos.accountId))
    .where(
      and(
        eq(repoAliases.host, alias.host),
        eq(repoAliases.owner, alias.owner),
        eq(repoAliases.name, alias.repo),
      ),
    )
    .limit(1);
  if (row === undefined) {
    return undefined;
  }
  return {
    id: row.repo.id,
    accountId: row.repo.accountId,
    host: alias.host,
    checkedAt: row.alias.checkedAt,
    repository: {
      hostRepoId: row.repo.hostRepoId,
      name: row.repo.name,
      defaultBranch: row.repo.defaultBranch,
      description: row.repo.description ?? undefined,
      visibility: hostVisibility(row.repo.visibility),
      owner: {
        hostAccountId: row.account.hostAccountId,
        login: row.account.login,
        kind: row.account.kind,
      },
    },
  };
}

/**
 * Records what the host said about `alias` when it was asked at `askedAt`: the account and the
 * repository are keyed by the host's immutable ids, and the alias is pointed at that repository,
 * wherever it pointed before. Answers with the repository as it is written down after.
 *
 * That a repository is public is written only where nothing written down about it was asked
 * later: an answer asked before the repository was made private, which arrives after that was
 * written, is the older of the two and changes nothing. That it is not public is written however
 * old the answer, as is a close (`markRepositoryNotPublic`): a repository wrongly written down as
 * not public is asked about again, and one wrongly written down as public is served.
 */
export async function saveRepository(
  database: Database,
  alias: RepoAlias,
  repository: HostRepository,
  askedAt: Date,
): Promise<RepoRecord> {
  return drizzleOf(database).transaction(async (tx) => {
    const [account] = await tx
      .insert(accounts)
      .values({
        host: alias.host,
        hostAccountId: repository.owner.hostAccountId,
        login: repository.owner.login,
        kind: repository.owner.kind,
        updatedAt: askedAt,
      })
      .onConflictDoUpdate({
        target: [accounts.host, accounts.hostAccountId],
        set: { login: repository.owner.login, kind: repository.owner.kind, updatedAt: askedAt },
      })
      .returning({ id: accounts.id });
    if (account === undefined) {
      throw new Error("account upsert returned no row");
    }

    // `updated_at` is when the newest answer written down was asked.
    const older = sql`excluded.visibility = 'public' and ${repos.updatedAt} > excluded.updated_at`;
    const [repo] = await tx
      .insert(repos)
      .values({
        accountId: account.id,
        host: alias.host,
        hostRepoId: repository.hostRepoId,
        name: repository.name,
        defaultBranch: repository.defaultBranch,
        description: repository.description ?? null,
        visibility: repository.visibility,
        updatedAt: askedAt,
      })
      .onConflictDoUpdate({
        target: [repos.host, repos.hostRepoId],
        set: {
          // A transfer moves the repository to another account; its index moves with it.
          accountId: account.id,
          name: repository.name,
          defaultBranch: repository.defaultBranch,
          description: repository.description ?? null,
          visibility: sql`case when ${older} then ${repos.visibility} else excluded.visibility end`,
          updatedAt: sql`greatest(${repos.updatedAt}, excluded.updated_at)`,
        },
      })
      .returning({ id: repos.id, visibility: repos.visibility });
    if (repo === undefined) {
      throw new Error("repository upsert returned no row");
    }

    await tx
      .insert(repoAliases)
      .values({
        host: alias.host,
        owner: alias.owner,
        name: alias.repo,
        repoId: repo.id,
        checkedAt: askedAt,
      })
      .onConflictDoUpdate({
        target: [repoAliases.host, repoAliases.owner, repoAliases.name],
        set: { repoId: repo.id, checkedAt: askedAt },
      });

    return {
      id: repo.id,
      accountId: account.id,
      host: alias.host,
      repository: { ...repository, visibility: hostVisibility(repo.visibility) },
    };
  });
}

/**
 * Records that the host stopped showing a repository to everyone: it is gone or it is private,
 * which a look without the right to see it cannot tell apart, so it is written down as
 * `withdrawn`. Nothing may list it as public any longer, nor keep it as a pack (ADR-0154). A
 * later look by someone who can see it writes down what it really is.
 */
export async function markRepositoryNotPublic(
  database: Database,
  scope: RepoScope,
  now: Date,
): Promise<void> {
  await drizzleOf(database)
    .update(repos)
    .set({ visibility: "withdrawn", updatedAt: now })
    .where(
      and(
        eq(repos.accountId, scope.accountId),
        eq(repos.id, scope.repoId),
        eq(repos.visibility, "public"),
      ),
    );
}

/** A repository as an event of the git host names it: by the host's immutable id. */
export interface HostRepoKey {
  readonly host: AddressHost;
  readonly hostRepoId: string;
}

export interface KnownRepo extends RepoScope {
  /** What is written down of it. */
  readonly visibility: RepoVisibility;
}

/** The repository the host knows by this id, when it was ever seen here. */
export async function findRepoByHostId(
  database: Database,
  key: HostRepoKey,
): Promise<KnownRepo | undefined> {
  const [row] = await drizzleOf(database)
    .select({ repoId: repos.id, accountId: repos.accountId, visibility: repos.visibility })
    .from(repos)
    .where(and(eq(repos.host, key.host), eq(repos.hostRepoId, key.hostRepoId)))
    .limit(1);
  return row;
}

/** The repository known here by its id, with what the host last reported of it and its account. */
export async function getRepo(
  database: Database,
  scope: RepoScope,
): Promise<RepoRecord | undefined> {
  const [row] = await drizzleOf(database)
    .select({ repo: repos, account: accounts })
    .from(repos)
    .innerJoin(accounts, eq(accounts.id, repos.accountId))
    .where(and(eq(repos.id, scope.repoId), eq(repos.accountId, scope.accountId)))
    .limit(1);
  if (row === undefined) {
    return undefined;
  }
  return {
    id: row.repo.id,
    accountId: row.repo.accountId,
    host: row.repo.host as AddressHost,
    repository: {
      hostRepoId: row.repo.hostRepoId,
      name: row.repo.name,
      defaultBranch: row.repo.defaultBranch,
      description: row.repo.description ?? undefined,
      visibility: hostVisibility(row.repo.visibility),
      owner: {
        hostAccountId: row.account.hostAccountId,
        login: row.account.login,
        kind: row.account.kind,
      },
    },
  };
}

/** The repositories of the account the host knows by this id, as far as they were seen here. */
export async function listReposOfHostAccount(
  database: Database,
  key: { readonly host: AddressHost; readonly hostAccountId: string },
): Promise<KnownRepo[]> {
  return drizzleOf(database)
    .select({ repoId: repos.id, accountId: repos.accountId, visibility: repos.visibility })
    .from(repos)
    .innerJoin(accounts, eq(accounts.id, repos.accountId))
    .where(and(eq(accounts.host, key.host), eq(accounts.hostAccountId, key.hostAccountId)));
}

/**
 * Ends what is believed about a repository's refs: every ref confirmed after `staleAt` counts
 * as confirmed then, so the next request asks the host where it points. Nothing is deleted: a
 * caller that tolerates an old answer while the host cannot be asked still has one.
 */
export async function expireRepoRefs(
  database: Database,
  scope: RepoScope,
  staleAt: Date,
): Promise<void> {
  await drizzleOf(database)
    .update(repoRefs)
    .set({ checkedAt: staleAt })
    .where(
      and(
        eq(repoRefs.accountId, scope.accountId),
        eq(repoRefs.repoId, scope.repoId),
        gt(repoRefs.checkedAt, staleAt),
      ),
    );
}

/**
 * Ends what is believed about a repository's names: every alias confirmed after `staleAt`
 * counts as confirmed then, so the next request asks the host what the name means now.
 */
export async function expireRepoAliases(
  database: Database,
  scope: RepoScope,
  staleAt: Date,
): Promise<void> {
  await drizzleOf(database)
    .update(repoAliases)
    .set({ checkedAt: staleAt })
    .where(and(eq(repoAliases.repoId, scope.repoId), gt(repoAliases.checkedAt, staleAt)));
}

/** Forgets an alias, for example when the host says the name no longer exists. */
export async function deleteRepoAlias(database: Database, alias: RepoAlias): Promise<void> {
  await drizzleOf(database)
    .delete(repoAliases)
    .where(
      and(
        eq(repoAliases.host, alias.host),
        eq(repoAliases.owner, alias.owner),
        eq(repoAliases.name, alias.repo),
      ),
    );
}

/**
 * Removes a pack of the deployment's directory from everything the deployment keeps of it: what
 * was indexed, as {@link purgeRepositoryIndex} removes it, and then the row itself, with which go
 * the names that led to it, where its ref pointed and what was counted of its use. For a row
 * whose folder the directory lists no more (ADR-0198). A repository of a git host is never
 * removed here. True when there was such a row.
 */
export async function removeLocalRepository(
  database: Database,
  scope: RepoScope,
): Promise<boolean> {
  const db = drizzleOf(database);
  const row = and(
    eq(repos.accountId, scope.accountId),
    eq(repos.id, scope.repoId),
    eq(repos.host, "local"),
  );
  const [found] = await db.select({ id: repos.id }).from(repos).where(row).limit(1);
  if (found === undefined) {
    return false;
  }
  await purgeRepositoryIndex(database, found.id);
  const removed = await db.delete(repos).where(row).returning({ id: repos.id });
  return removed.length > 0;
}

/**
 * When a request from nobody in particular last found the name to be nothing to the public, if
 * one did and the note is still kept. How long that is believed is the caller's rule.
 */
export async function findMissingRepo(
  database: Database,
  alias: RepoAlias,
): Promise<Date | undefined> {
  const [row] = await drizzleOf(database)
    .select({ checkedAt: missingRepos.checkedAt })
    .from(missingRepos)
    .where(
      and(
        eq(missingRepos.host, alias.host),
        eq(missingRepos.owner, alias.owner),
        eq(missingRepos.name, alias.repo),
      ),
    )
    .limit(1);
  return row?.checkedAt;
}

/**
 * Notes that the host just showed the public nothing under the name. Only a request from nobody
 * in particular may cause it: what a person's question finds out is theirs alone.
 */
export async function saveMissingRepo(
  database: Database,
  alias: RepoAlias,
  now: Date,
): Promise<void> {
  await drizzleOf(database)
    .insert(missingRepos)
    .values({ host: alias.host, owner: alias.owner, name: alias.repo, checkedAt: now })
    .onConflictDoUpdate({
      target: [missingRepos.host, missingRepos.owner, missingRepos.name],
      set: { checkedAt: now },
    });
}

/**
 * Forgets that a name was nothing to the public: a pack was just published under it (ADR-0173),
 * and the next request is to ask what is there.
 */
export async function deleteMissingRepo(database: Database, alias: RepoAlias): Promise<void> {
  await drizzleOf(database)
    .delete(missingRepos)
    .where(
      and(
        eq(missingRepos.host, alias.host),
        eq(missingRepos.owner, alias.owner),
        eq(missingRepos.name, alias.repo),
      ),
    );
}

/** Removes the notes made before `before`, which nothing believes any more. */
export async function deleteStaleMissingRepos(database: Database, before: Date): Promise<number> {
  const rows = await drizzleOf(database)
    .delete(missingRepos)
    .where(lt(missingRepos.checkedAt, before))
    .returning({ id: missingRepos.id });
  return rows.length;
}

/**
 * What the key of a pinned commit begins with among a repository's remembered refs: git allows
 * no colon in the name of a ref, so no branch or tag is ever kept under such a key. Everything
 * else in `repo_refs` is a ref that moves.
 */
export const PINNED_REF_PREFIX = "commit:";

/** The rows of `repo_refs` that are refs, and no pinned commit. */
const movingRef = notLike(repoRefs.ref, `${PINNED_REF_PREFIX}%`);

export interface CachedRef {
  readonly commitSha: string;
  /**
   * The commit the ref was at before, when that commit has an index: what answers while the
   * index of `commitSha` is not ready (ADR-0068); null until the ref moved away from one.
   */
  readonly previousCommitSha: string | null;
  readonly checkedAt: Date;
}

/** The commit a moving ref was last seen at. The empty ref is the default branch. */
export async function findCachedRef(
  database: Database,
  scope: RepoScope,
  ref: string,
): Promise<CachedRef | undefined> {
  const [row] = await drizzleOf(database)
    .select({
      commitSha: repoRefs.commitSha,
      previousCommitSha: repoRefs.previousCommitSha,
      checkedAt: repoRefs.checkedAt,
    })
    .from(repoRefs)
    .where(
      and(
        eq(repoRefs.accountId, scope.accountId),
        eq(repoRefs.repoId, scope.repoId),
        eq(repoRefs.ref, ref),
      ),
    )
    .limit(1);
  return row;
}

/**
 * Remembers where a ref was seen. When the ref moves away from a commit that has an index, that
 * commit is kept as the ref's previous one, to answer while the new commit's index is not ready
 * (ADR-0068); a move away from a commit that has none keeps the previous one there was.
 */
export async function saveCachedRef(
  database: Database,
  scope: RepoScope,
  ref: string,
  commitSha: string,
  now: Date,
): Promise<Pick<CachedRef, "previousCommitSha">> {
  const indexed = sql`exists (select 1 from ${snapshots} where ${snapshots.repoId} = ${repoRefs.repoId} and ${snapshots.commitSha} = ${repoRefs.commitSha} and ${snapshots.indexVersion} > 0)`;
  const [row] = await drizzleOf(database)
    .insert(repoRefs)
    .values({ accountId: scope.accountId, repoId: scope.repoId, ref, commitSha, checkedAt: now })
    .onConflictDoUpdate({
      target: [repoRefs.repoId, repoRefs.ref],
      set: {
        commitSha,
        checkedAt: now,
        // The host was asked: what it announced before is answered (ADR-0085).
        announcedAt: null,
        accountId: sql`excluded.account_id`,
        previousCommitSha: sql`case when ${repoRefs.commitSha} <> excluded.commit_sha and ${indexed} then ${repoRefs.commitSha} else ${repoRefs.previousCommitSha} end`,
      },
    })
    .returning({ previousCommitSha: repoRefs.previousCommitSha });
  return { previousCommitSha: row?.previousCommitSha ?? null };
}

/**
 * Notes on every moving ref of a repository that the git host announced a push, for the worker
 * that indexes ahead of requests (ADR-0085). The note establishes nothing (ADR-0038): it says
 * where to look, and ends when the host is next asked where the ref points.
 */
export async function announceRepoRefs(
  database: Database,
  scope: RepoScope,
  now: Date,
): Promise<void> {
  await drizzleOf(database)
    .update(repoRefs)
    .set({ announcedAt: now })
    .where(
      and(eq(repoRefs.accountId, scope.accountId), eq(repoRefs.repoId, scope.repoId), movingRef),
    );
}

/** A ref of a repository somebody asked for, as it was last seen. The empty ref is the default branch. */
export interface MovingRef {
  readonly ref: string;
  readonly commitSha: string;
  readonly checkedAt: Date;
}

/** The moving refs remembered for a repository, the one asked of the host last first, at most `limit`. */
export async function listMovingRefs(
  database: Database,
  scope: RepoScope,
  limit: number,
): Promise<MovingRef[]> {
  return drizzleOf(database)
    .select({ ref: repoRefs.ref, commitSha: repoRefs.commitSha, checkedAt: repoRefs.checkedAt })
    .from(repoRefs)
    .where(
      and(eq(repoRefs.accountId, scope.accountId), eq(repoRefs.repoId, scope.repoId), movingRef),
    )
    .orderBy(desc(repoRefs.checkedAt), repoRefs.ref)
    .limit(limit);
}

/**
 * Forgets a ref the git host says is gone: a branch or a tag that was deleted. Its commits are
 * then no ref's, and their indexes go when their time is up. False when it was not remembered.
 */
export async function deleteCachedRef(
  database: Database,
  scope: RepoScope,
  ref: string,
): Promise<boolean> {
  const rows = await drizzleOf(database)
    .delete(repoRefs)
    .where(
      and(
        eq(repoRefs.accountId, scope.accountId),
        eq(repoRefs.repoId, scope.repoId),
        eq(repoRefs.ref, ref),
      ),
    )
    .returning({ id: repoRefs.id });
  return rows.length > 0;
}

/**
 * When the git host last said that a ref name, or a pinned commit under its key, is nothing of
 * the repository's own (ADR-0155), if it did and the note is still kept. How long that is
 * believed is the caller's rule.
 */
export async function findMissingRef(
  database: Database,
  scope: RepoScope,
  ref: string,
): Promise<Date | undefined> {
  const [row] = await drizzleOf(database)
    .select({ checkedAt: missingRefs.checkedAt })
    .from(missingRefs)
    .where(
      and(
        eq(missingRefs.accountId, scope.accountId),
        eq(missingRefs.repoId, scope.repoId),
        eq(missingRefs.ref, ref),
      ),
    )
    .limit(1);
  return row?.checkedAt;
}

/** Notes that the host, asked at `checkedAt`, said the ref is nothing of the repository's own. */
export async function saveMissingRef(
  database: Database,
  scope: RepoScope,
  ref: string,
  checkedAt: Date,
): Promise<void> {
  await drizzleOf(database)
    .insert(missingRefs)
    .values({ accountId: scope.accountId, repoId: scope.repoId, ref, checkedAt })
    .onConflictDoUpdate({
      target: [missingRefs.repoId, missingRefs.ref],
      set: { checkedAt, accountId: sql`excluded.account_id` },
    });
}

/**
 * Forgets that a ref is nothing: one ref, once the host has answered for it after all, or every
 * ref of the repository when `ref` is left out, as when the host announces that its refs moved.
 */
export async function deleteMissingRefs(
  database: Database,
  scope: RepoScope,
  ref?: string,
): Promise<void> {
  await drizzleOf(database)
    .delete(missingRefs)
    .where(
      and(
        eq(missingRefs.accountId, scope.accountId),
        eq(missingRefs.repoId, scope.repoId),
        ref === undefined ? undefined : eq(missingRefs.ref, ref),
      ),
    );
}

/** Removes the notes of refs that are nothing made before `before`, which nothing believes any more. */
export async function deleteStaleMissingRefs(database: Database, before: Date): Promise<number> {
  const rows = await drizzleOf(database)
    .delete(missingRefs)
    .where(lt(missingRefs.checkedAt, before))
    .returning({ id: missingRefs.id });
  return rows.length;
}

/**
 * The names the deployment knows on a host, `owner/name` as an address writes them, at most
 * `limit`: what tells the packs of a directory that were never asked for from the rest.
 */
export async function listAliasNamesOfHost(
  database: Database,
  host: AddressHost,
  limit: number,
): Promise<string[]> {
  const rows = await drizzleOf(database)
    .select({ owner: repoAliases.owner, name: repoAliases.name })
    .from(repoAliases)
    .where(eq(repoAliases.host, host))
    .limit(limit);
  return rows.map((row) => `${row.owner}/${row.name}`);
}
