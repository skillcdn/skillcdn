import { and, count, eq, inArray, lte, ne, type SQL, sql } from "drizzle-orm";
import { type Database, drizzleOf } from "../client.js";
import {
  accounts,
  autoConnectGrants,
  autoConnectIssuers,
  autoConnectSetups,
  oauthGrants,
  oauthTokens,
  seenAssertions,
  users,
} from "../schema.js";
import { toUser, type UserRecord, userColumns } from "./users.js";

// Auto-connect (docs/specs/permissions.md, ADR-0153): a user lets whoever an issuer of identity
// assertions vouches for read one repository through apps, as that user. Identity data like a
// repository token: every query a person makes names the user. The one lookup made before any
// user is known is by the issuer an assertion names, which is how the grant is found.

export interface AutoConnectIssuerRecord {
  readonly id: string;
  /** Exactly as an assertion's `iss` must be. */
  readonly issuer: string;
  /**
   * The tenant of the issuer an assertion must name as its `tenant`, for an issuer several
   * tenants share; `undefined` when it is trusted for none.
   */
  readonly tenant: string | undefined;
  readonly createdAt: Date;
}

export interface AutoConnectGrantRecord {
  readonly id: string;
  /** The repository the grant opens. */
  readonly repoId: string;
  /** The name it was made under: canonical, a repository without a ref or a path. */
  readonly address: string;
  /** The opaque id an assertion names the grant by (`aud_tenant`). */
  readonly tenant: string;
  readonly enabled: boolean;
  readonly createdAt: Date;
  /** When a token was last issued under it; `undefined` when never. */
  readonly lastUsedAt: Date | undefined;
  /** Oldest first. */
  readonly issuers: readonly AutoConnectIssuerRecord[];
}

const grantColumns = {
  id: autoConnectGrants.id,
  repoId: autoConnectGrants.repoId,
  address: autoConnectGrants.address,
  tenant: autoConnectGrants.tenant,
  enabled: autoConnectGrants.enabled,
  createdAt: autoConnectGrants.createdAt,
  lastUsedAt: autoConnectGrants.lastUsedAt,
};

type GrantRow = Omit<AutoConnectGrantRecord, "issuers" | "lastUsedAt"> & {
  readonly lastUsedAt: Date | null;
};

type Executor = Pick<ReturnType<typeof drizzleOf>, "select">;

/** Makes the changes of one user's grants wait for each other within a transaction. */
async function lockUser(tx: Executor, userId: string): Promise<void> {
  await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("no key update");
}

/** The grants with their issuers, in the order given. */
async function withIssuers(
  db: Executor,
  rows: readonly GrantRow[],
): Promise<AutoConnectGrantRecord[]> {
  const ids = rows.map((row) => row.id);
  const issuers =
    ids.length === 0
      ? []
      : await db
          .select({
            id: autoConnectIssuers.id,
            grantId: autoConnectIssuers.grantId,
            issuer: autoConnectIssuers.issuer,
            tenant: autoConnectIssuers.tenant,
            createdAt: autoConnectIssuers.createdAt,
          })
          .from(autoConnectIssuers)
          .where(inArray(autoConnectIssuers.grantId, ids))
          .orderBy(sql`${autoConnectIssuers.createdAt}`, sql`${autoConnectIssuers.id}`);
  return rows.map((row) => ({
    ...row,
    lastUsedAt: row.lastUsedAt ?? undefined,
    issuers: issuers
      .filter((issuer) => issuer.grantId === row.id)
      .map(({ grantId: _grantId, tenant, ...issuer }) => ({
        ...issuer,
        tenant: tenant ?? undefined,
      })),
  }));
}

async function grantOf(
  db: Executor,
  where: SQL | undefined,
): Promise<AutoConnectGrantRecord | undefined> {
  const rows = await db.select(grantColumns).from(autoConnectGrants).where(where).limit(1);
  return (await withIssuers(db, rows))[0];
}

export type AutoConnectCreateOutcome =
  | { readonly status: "created"; readonly grant: AutoConnectGrantRecord }
  /** The user has a grant for the repository already: this one. */
  | { readonly status: "exists"; readonly grant: AutoConnectGrantRecord }
  /** The user holds as many grants as one may. */
  | { readonly status: "limit" };

/**
 * Makes a user's grant for a repository the caller resolved for them a moment ago, turned off
 * and trusting nobody until they say whom. One per user and repository; a user holds at most
 * `limit`.
 */
export async function createAutoConnectGrant(
  database: Database,
  input: {
    readonly userId: string;
    readonly repoId: string;
    readonly address: string;
    readonly tenant: string;
    readonly now: Date;
  },
  limit: number,
): Promise<AutoConnectCreateOutcome> {
  return drizzleOf(database).transaction(async (tx) => {
    // One maker's requests wait for each other, so that the bound holds.
    await lockUser(tx, input.userId);
    const existing = await grantOf(
      tx,
      and(eq(autoConnectGrants.userId, input.userId), eq(autoConnectGrants.repoId, input.repoId)),
    );
    if (existing !== undefined) {
      return { status: "exists", grant: existing };
    }
    const [held] = await tx
      .select({ count: count() })
      .from(autoConnectGrants)
      .where(eq(autoConnectGrants.userId, input.userId));
    if ((held?.count ?? 0) >= limit) {
      return { status: "limit" };
    }
    const [row] = await tx
      .insert(autoConnectGrants)
      .values({
        userId: input.userId,
        repoId: input.repoId,
        address: input.address,
        tenant: input.tenant,
        enabled: false,
        createdAt: input.now,
        updatedAt: input.now,
      })
      .returning(grantColumns);
    if (row === undefined) {
      throw new Error("grant insert returned no row");
    }
    return { status: "created", grant: { ...row, lastUsedAt: undefined, issuers: [] } };
  });
}

/** The user's grants, newest first. */
export async function listAutoConnectGrants(
  database: Database,
  userId: string,
): Promise<AutoConnectGrantRecord[]> {
  const db = drizzleOf(database);
  const rows = await db
    .select(grantColumns)
    .from(autoConnectGrants)
    .where(eq(autoConnectGrants.userId, userId))
    .orderBy(sql`${autoConnectGrants.createdAt} desc`, sql`${autoConnectGrants.id} desc`);
  return withIssuers(db, rows);
}

/** One grant of the user's; `undefined` for one that is not theirs. */
export function findAutoConnectGrant(
  database: Database,
  grant: { readonly userId: string; readonly grantId: string },
): Promise<AutoConnectGrantRecord | undefined> {
  return grantOf(
    drizzleOf(database),
    and(eq(autoConnectGrants.id, grant.grantId), eq(autoConnectGrants.userId, grant.userId)),
  );
}

/**
 * Turns a grant on or off. Off, it chooses nothing and every token issued under it stands for
 * nothing; on again, those that have not expired read again. True when the grant was theirs.
 */
export async function setAutoConnectEnabled(
  database: Database,
  input: {
    readonly userId: string;
    readonly grantId: string;
    readonly enabled: boolean;
    readonly now: Date;
  },
): Promise<boolean> {
  const rows = await drizzleOf(database)
    .update(autoConnectGrants)
    .set({ enabled: input.enabled, updatedAt: input.now })
    .where(and(eq(autoConnectGrants.id, input.grantId), eq(autoConnectGrants.userId, input.userId)))
    .returning({ id: autoConnectGrants.id });
  return rows.length > 0;
}

/** Removes a grant, its issuers and every token issued under it. True when it was theirs. */
export async function deleteAutoConnectGrant(
  database: Database,
  grant: { readonly userId: string; readonly grantId: string },
): Promise<boolean> {
  const rows = await drizzleOf(database)
    .delete(autoConnectGrants)
    .where(and(eq(autoConnectGrants.id, grant.grantId), eq(autoConnectGrants.userId, grant.userId)))
    .returning({ id: autoConnectGrants.id });
  return rows.length > 0;
}

export type AutoConnectIssuerOutcome =
  | "added"
  /** The grant trusts it already. */
  | "exists"
  /** Another grant of the same repository trusts it. */
  | "in_use"
  /** The grant trusts as many issuers as one may. */
  | "limit"
  /** No such grant of the user's. */
  | "not_found";

const UNIQUE_VIOLATION = "23505";

function isUniqueViolation(error: unknown): boolean {
  for (let cause = error; typeof cause === "object" && cause !== null; ) {
    if ("code" in cause && cause.code === UNIQUE_VIOLATION) {
      return true;
    }
    cause = "cause" in cause ? cause.cause : undefined;
  }
  return false;
}

/**
 * What adding an issuer to a grant of the user's comes to, as the transaction that adds it finds:
 * `free` when it would be added. `lock` makes a second addition to the grant wait for this one.
 */
async function issuerStanding(
  tx: Executor,
  input: { readonly userId: string; readonly grantId: string; readonly issuer: string },
  limit: number,
  lock: boolean,
): Promise<
  | { readonly status: Exclude<AutoConnectIssuerOutcome, "added"> }
  | { readonly status: "free"; readonly grant: { readonly id: string; readonly repoId: string } }
> {
  const query = tx
    .select({ id: autoConnectGrants.id, repoId: autoConnectGrants.repoId })
    .from(autoConnectGrants)
    .where(and(eq(autoConnectGrants.id, input.grantId), eq(autoConnectGrants.userId, input.userId)))
    .limit(1);
  const [grant] = lock ? await query.for("update") : await query;
  if (grant === undefined) {
    return { status: "not_found" };
  }
  const [trusted] = await tx
    .select({ grantId: autoConnectIssuers.grantId })
    .from(autoConnectIssuers)
    .where(
      and(eq(autoConnectIssuers.repoId, grant.repoId), eq(autoConnectIssuers.issuer, input.issuer)),
    )
    .limit(1);
  if (trusted !== undefined) {
    return { status: trusted.grantId === grant.id ? "exists" : "in_use" };
  }
  const [held] = await tx
    .select({ count: count() })
    .from(autoConnectIssuers)
    .where(eq(autoConnectIssuers.grantId, grant.id));
  return (held?.count ?? 0) >= limit ? { status: "limit" } : { status: "free", grant };
}

/**
 * What adding an issuer to a grant of the user's would come to, without adding it: asked before
 * anything is fetched for the issuer, so that one that would be refused costs nothing more.
 */
export async function autoConnectIssuerStanding(
  database: Database,
  input: { readonly userId: string; readonly grantId: string; readonly issuer: string },
  limit: number,
): Promise<Exclude<AutoConnectIssuerOutcome, "added"> | "free"> {
  return (await issuerStanding(drizzleOf(database), input, limit, false)).status;
}

/**
 * Adds an issuer a grant of the user's trusts, for one of its tenants or for none. An issuer is
 * trusted at most once per repository, whoever made the grant, and a grant trusts at most
 * `limit`. One the grant trusts already keeps the tenant it has.
 */
export async function addAutoConnectIssuer(
  database: Database,
  input: {
    readonly userId: string;
    readonly grantId: string;
    readonly issuer: string;
    readonly tenant?: string | undefined;
    readonly now: Date;
  },
  limit: number,
): Promise<AutoConnectIssuerOutcome> {
  try {
    return await drizzleOf(database).transaction(async (tx) => {
      // Two additions to one grant wait for each other, so that the bound holds.
      const standing = await issuerStanding(tx, input, limit, true);
      if (standing.status !== "free") {
        return standing.status;
      }
      const { grant } = standing;
      await tx.insert(autoConnectIssuers).values({
        grantId: grant.id,
        repoId: grant.repoId,
        issuer: input.issuer,
        tenant: input.tenant ?? null,
        createdAt: input.now,
      });
      await tx
        .update(autoConnectGrants)
        .set({ updatedAt: input.now })
        .where(eq(autoConnectGrants.id, grant.id));
      return "added";
    });
  } catch (error) {
    // Another maker's grant of the repository took the issuer between the look and the write.
    if (isUniqueViolation(error)) {
      return "in_use";
    }
    throw error;
  }
}

/**
 * Removes an issuer from a grant of the user's, which ends every token issued for its
 * assertions. True when there was one.
 */
export async function removeAutoConnectIssuer(
  database: Database,
  input: { readonly userId: string; readonly grantId: string; readonly issuerId: string },
): Promise<boolean> {
  const db = drizzleOf(database);
  const rows = await db
    .delete(autoConnectIssuers)
    .where(
      and(
        eq(autoConnectIssuers.id, input.issuerId),
        eq(autoConnectIssuers.grantId, input.grantId),
        sql`${autoConnectIssuers.grantId} in ${db
          .select({ id: autoConnectGrants.id })
          .from(autoConnectGrants)
          .where(eq(autoConnectGrants.userId, input.userId))}`,
      ),
    )
    .returning({ id: autoConnectIssuers.id });
  return rows.length > 0;
}

export type AutoConnectSetupOutcome =
  | { readonly status: "set"; readonly grant: AutoConnectGrantRecord }
  /** Another maker's grant of the repository trusts the issuer; nothing was changed. */
  | { readonly status: "in_use" }
  /** The user has no grant for the repository and holds as many as one may; nothing was changed. */
  | { readonly status: "limit" };

class InUse extends Error {}

/**
 * What express setup of a repository would come to for the user, as the transaction that sets
 * it up finds: `in_use` when another maker's grant of the repository trusts the issuer,
 * `limit` when the user has no grant of it and holds as many as one may, the user's grant of it
 * when they have one, and `free` without one.
 */
async function setupStanding(
  tx: Executor,
  input: { readonly userId: string; readonly repoId: string; readonly issuer: string },
  limit: number,
  lock: boolean,
): Promise<
  | { readonly status: "in_use" | "limit" }
  | { readonly status: "free"; readonly grantId: string | undefined }
> {
  const [taken] = await tx
    .select({ id: autoConnectIssuers.id })
    .from(autoConnectIssuers)
    .innerJoin(autoConnectGrants, eq(autoConnectGrants.id, autoConnectIssuers.grantId))
    .where(
      and(
        eq(autoConnectIssuers.repoId, input.repoId),
        eq(autoConnectIssuers.issuer, input.issuer),
        ne(autoConnectGrants.userId, input.userId),
      ),
    )
    .limit(1);
  if (taken !== undefined) {
    return { status: "in_use" };
  }
  const query = tx
    .select({ id: autoConnectGrants.id })
    .from(autoConnectGrants)
    .where(
      and(eq(autoConnectGrants.userId, input.userId), eq(autoConnectGrants.repoId, input.repoId)),
    )
    .limit(1);
  const [existing] = lock ? await query.for("update") : await query;
  if (existing !== undefined) {
    return { status: "free", grantId: existing.id };
  }
  const [held] = await tx
    .select({ count: count() })
    .from(autoConnectGrants)
    .where(eq(autoConnectGrants.userId, input.userId));
  return (held?.count ?? 0) >= limit ? { status: "limit" } : { status: "free", grantId: undefined };
}

/**
 * What express setup of a repository would come to for the user, without changing anything:
 * asked before anything is fetched for the issuer.
 */
export async function autoConnectSetupStanding(
  database: Database,
  input: { readonly userId: string; readonly repoId: string; readonly issuer: string },
  limit: number,
): Promise<"free" | "in_use" | "limit"> {
  return (await setupStanding(drizzleOf(database), input, limit, false)).status;
}

/**
 * Express setup: makes the user's grant for the repository, or takes the one they have, trusts
 * the issuer, for no tenant of it, and nobody else, and turns it on. The issuers it trusted
 * before go, and with them every token issued for their assertions; an issuer it keeps keeps its
 * tokens. Changes nothing when another maker's grant of the repository trusts the issuer, or at
 * the bound.
 */
export async function setUpAutoConnect(
  database: Database,
  input: {
    readonly userId: string;
    readonly repoId: string;
    readonly address: string;
    readonly issuer: string;
    /** The tenant of a grant made now. */
    readonly tenant: string;
    readonly now: Date;
  },
  limit: number,
): Promise<AutoConnectSetupOutcome> {
  try {
    return await drizzleOf(database).transaction(async (tx) => {
      await lockUser(tx, input.userId);
      const standing = await setupStanding(tx, input, limit, true);
      if (standing.status !== "free") {
        return { status: standing.status };
      }
      let grantId: string;
      if (standing.grantId === undefined) {
        const [row] = await tx
          .insert(autoConnectGrants)
          .values({
            userId: input.userId,
            repoId: input.repoId,
            address: input.address,
            tenant: input.tenant,
            enabled: true,
            createdAt: input.now,
            updatedAt: input.now,
          })
          .returning({ id: autoConnectGrants.id });
        if (row === undefined) {
          throw new Error("grant insert returned no row");
        }
        grantId = row.id;
      } else {
        grantId = standing.grantId;
        await tx
          .update(autoConnectGrants)
          .set({ enabled: true, address: input.address, updatedAt: input.now })
          .where(eq(autoConnectGrants.id, grantId));
      }
      await tx
        .delete(autoConnectIssuers)
        .where(
          and(eq(autoConnectIssuers.grantId, grantId), ne(autoConnectIssuers.issuer, input.issuer)),
        );
      const inserted = await tx
        .insert(autoConnectIssuers)
        .values({
          grantId,
          repoId: input.repoId,
          issuer: input.issuer,
          createdAt: input.now,
        })
        .onConflictDoNothing()
        .returning({ id: autoConnectIssuers.id });
      if (inserted.length === 0) {
        const [kept] = await tx
          .select({ grantId: autoConnectIssuers.grantId })
          .from(autoConnectIssuers)
          .where(
            and(
              eq(autoConnectIssuers.repoId, input.repoId),
              eq(autoConnectIssuers.issuer, input.issuer),
            ),
          )
          .limit(1);
        if (kept?.grantId !== grantId) {
          // Taken by another maker since the look: undo everything above.
          throw new InUse();
        }
        await tx
          .update(autoConnectIssuers)
          .set({ tenant: null })
          .where(
            and(
              eq(autoConnectIssuers.grantId, grantId),
              eq(autoConnectIssuers.issuer, input.issuer),
            ),
          );
      }
      const grant = await grantOf(tx, eq(autoConnectGrants.id, grantId));
      if (grant === undefined) {
        throw new Error("the grant just written is not there");
      }
      return { status: "set", grant };
    });
  } catch (error) {
    if (error instanceof InUse || isUniqueViolation(error)) {
      return { status: "in_use" };
    }
    throw error;
  }
}

/**
 * Whether any grant trusts an issuer, exactly as written, on or off: all that is asked of an
 * assertion before its signature is verified, so that the work done until then is the same
 * whichever grant it names.
 */
export async function autoConnectIssuerTrusted(
  database: Database,
  issuer: string,
): Promise<boolean> {
  const [row] = await drizzleOf(database)
    .select({ id: autoConnectIssuers.id })
    .from(autoConnectIssuers)
    .where(eq(autoConnectIssuers.issuer, issuer))
    .limit(1);
  return row !== undefined;
}

/** A grant an assertion may be for: one that trusts its issuer. */
export interface AutoConnectCandidate {
  readonly grantId: string;
  /** The row of the trusted issuer, which the tokens issued for the assertion hang off. */
  readonly issuerId: string;
  readonly issuer: string;
  /** The tenant of the issuer the assertion must name, when the issuer is trusted for one. */
  readonly issuerTenant: string | undefined;
  readonly repoId: string;
  readonly address: string;
  readonly tenant: string;
  readonly enabled: boolean;
  /** Its maker: whom every token issued under it reads as. */
  readonly user: UserRecord;
}

/**
 * The grants that trust an issuer, exactly as written, and among them the one a tenant names or
 * those of a repository's name when asked. At most `limit` (two tell one from several).
 */
export async function findAutoConnectCandidates(
  database: Database,
  query: {
    readonly issuer: string;
    readonly tenant?: string | undefined;
    readonly address?: string | undefined;
    readonly limit: number;
  },
): Promise<AutoConnectCandidate[]> {
  const rows = await drizzleOf(database)
    .select({
      grantId: autoConnectGrants.id,
      issuerId: autoConnectIssuers.id,
      issuer: autoConnectIssuers.issuer,
      issuerTenant: autoConnectIssuers.tenant,
      repoId: autoConnectGrants.repoId,
      address: autoConnectGrants.address,
      tenant: autoConnectGrants.tenant,
      enabled: autoConnectGrants.enabled,
      ...userColumns,
    })
    .from(autoConnectIssuers)
    .innerJoin(autoConnectGrants, eq(autoConnectGrants.id, autoConnectIssuers.grantId))
    .innerJoin(users, eq(users.id, autoConnectGrants.userId))
    .innerJoin(accounts, eq(accounts.id, users.accountId))
    .where(
      and(
        eq(autoConnectIssuers.issuer, query.issuer),
        query.tenant === undefined ? undefined : eq(autoConnectGrants.tenant, query.tenant),
        query.address === undefined ? undefined : eq(autoConnectGrants.address, query.address),
      ),
    )
    .orderBy(sql`${autoConnectGrants.id}`)
    .limit(Math.max(1, query.limit));
  return rows.map((row) => ({
    grantId: row.grantId,
    issuerId: row.issuerId,
    issuer: row.issuer,
    issuerTenant: row.issuerTenant ?? undefined,
    repoId: row.repoId,
    address: row.address,
    tenant: row.tenant,
    enabled: row.enabled,
    user: toUser(row),
  }));
}

/**
 * Remembers an accepted assertion by the hash of its issuer and `jti`, until `expiresAt`. True
 * the first time; false when it was seen before, however long ago, while the row is there.
 */
export async function noteAssertion(
  database: Database,
  assertion: { readonly key: string; readonly expiresAt: Date },
): Promise<boolean> {
  const rows = await drizzleOf(database)
    .insert(seenAssertions)
    .values({ key: assertion.key, expiresAt: assertion.expiresAt })
    .onConflictDoNothing()
    .returning({ key: seenAssertions.key });
  return rows.length > 0;
}

/**
 * Issues an access token for an assertion under the issuer row it was trusted through: a grant
 * of its own with one token and no refresh token, which ends with the token, with the issuer and
 * with the auto-connect grant. False when the issuer is no longer trusted.
 */
export async function issueAutoConnectAccess(
  database: Database,
  input: {
    readonly userId: string;
    readonly oauthClientId: string;
    readonly autoConnectIssuerId: string;
    readonly address: string;
    readonly resource: string;
    readonly scope: string;
    readonly accessHash: string;
    readonly accessExpiresAt: Date;
    readonly now: Date;
  },
): Promise<boolean> {
  return drizzleOf(database).transaction(async (tx) => {
    const [issuer] = await tx
      .select({ grantId: autoConnectIssuers.grantId })
      .from(autoConnectIssuers)
      .innerJoin(autoConnectGrants, eq(autoConnectGrants.id, autoConnectIssuers.grantId))
      .where(
        and(
          eq(autoConnectIssuers.id, input.autoConnectIssuerId),
          eq(autoConnectGrants.userId, input.userId),
          eq(autoConnectGrants.enabled, true),
        ),
      )
      .limit(1)
      // Removing the issuer or the grant waits for this, and takes the token with it.
      .for("share", { of: autoConnectIssuers });
    if (issuer === undefined) {
      return false;
    }
    const [grant] = await tx
      .insert(oauthGrants)
      .values({
        userId: input.userId,
        oauthClientId: input.oauthClientId,
        address: input.address,
        resource: input.resource,
        scope: input.scope,
        autoConnectIssuerId: input.autoConnectIssuerId,
        expiresAt: input.accessExpiresAt,
        lastUsedAt: input.now,
      })
      .returning({ id: oauthGrants.id });
    if (grant === undefined) {
      throw new Error("grant insert returned no row");
    }
    await tx.insert(oauthTokens).values({
      grantId: grant.id,
      accessHash: input.accessHash,
      accessExpiresAt: input.accessExpiresAt,
    });
    await tx
      .update(autoConnectGrants)
      .set({ lastUsedAt: input.now })
      .where(eq(autoConnectGrants.id, issuer.grantId));
    return true;
  });
}

/** Stores the hash of an express setup token. */
export async function createAutoConnectSetup(
  database: Database,
  setup: {
    readonly tokenHash: string;
    readonly userId: string;
    readonly oauthClientId: string;
    readonly address: string;
    readonly expiresAt: Date;
  },
): Promise<void> {
  await drizzleOf(database).insert(autoConnectSetups).values(setup);
}

export interface AutoConnectSetupRecord {
  /** Who approved the setup. */
  readonly user: UserRecord;
  /** The client it was issued to: its row id. */
  readonly oauthClientId: string;
  /** The repository it is for: canonical. */
  readonly address: string;
}

/**
 * Takes an express setup token out of the table, so that it is good once: whoever presents it
 * second finds nothing. `undefined` for one that is unknown, used or expired.
 */
export async function takeAutoConnectSetup(
  database: Database,
  tokenHash: string,
  now: Date,
): Promise<AutoConnectSetupRecord | undefined> {
  const db = drizzleOf(database);
  const [taken] = await db
    .delete(autoConnectSetups)
    .where(eq(autoConnectSetups.tokenHash, tokenHash))
    .returning({
      userId: autoConnectSetups.userId,
      oauthClientId: autoConnectSetups.oauthClientId,
      address: autoConnectSetups.address,
      expiresAt: autoConnectSetups.expiresAt,
    });
  if (taken === undefined || taken.expiresAt.getTime() <= now.getTime()) {
    return undefined;
  }
  const [user] = await db
    .select(userColumns)
    .from(users)
    .innerJoin(accounts, eq(accounts.id, users.accountId))
    .where(eq(users.id, taken.userId))
    .limit(1);
  return user === undefined
    ? undefined
    : { user: toUser(user), oauthClientId: taken.oauthClientId, address: taken.address };
}

/** Removes the setup tokens and the remembered assertions whose time is up. */
export async function deleteExpiredAutoConnect(
  database: Database,
  now: Date,
): Promise<{ readonly setups: number; readonly assertions: number }> {
  const db = drizzleOf(database);
  const setups = await db
    .delete(autoConnectSetups)
    .where(lte(autoConnectSetups.expiresAt, now))
    .returning({ id: autoConnectSetups.id });
  const assertions = await db
    .delete(seenAssertions)
    .where(lte(seenAssertions.expiresAt, now))
    .returning({ key: seenAssertions.key });
  return { setups: setups.length, assertions: assertions.length };
}
