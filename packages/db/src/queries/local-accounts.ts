import { LOCAL_HOST_KEY } from "@skillcdn/core";
import { and, asc, count, eq, gt, ilike, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { type Database, type Drizzle, drizzleOf } from "../client.js";
import { lockInstallation } from "../locks.js";
import { accountGrants, accounts, localAccounts, users } from "../schema.js";
import { endUserSessions, type SessionEnd, type UserRecord } from "./users.js";

// Accounts of the installation (ADR-0171) and what they may read (ADR-0172): people who sign in
// with an email and a password, made by the operator or an administrator, never by themselves.
// A person is a `users` row with an account of the host `local`, like a git host's person, and
// a row here with what only these accounts have. The table holds the hash of a password and
// never a password. Identity data: every query names the user, or the email a sign-in names.

/** What an account is to the installation: an administrator, or a member who reads what grants say. */
export type AccountRole = "admin" | "member";

/** What a grant allows on the packs it covers: reading, or publishing, which reads too (ADR-0178). */
export type GrantAbility = "read" | "publish";

/** The packs a grant covers: every pack (no owner), one owner's (no pack), or one pack. */
export interface GrantScope {
  /** As an address spells it; null for every pack of the directory. */
  readonly owner: string | null;
  /** The one pack of that owner; null for every pack of the owner. */
  readonly pack: string | null;
  readonly may: GrantAbility;
}

export interface AccountGrantRecord extends GrantScope {
  readonly id: string;
  readonly createdAt: Date;
}

export interface LocalAccountRecord {
  readonly user: UserRecord;
  /** In lower case. */
  readonly email: string;
  readonly role: AccountRole;
  /** True while the password is one the server made, which must be replaced before anything else. */
  readonly passwordMustChange: boolean;
  readonly passwordSetAt: Date;
  readonly disabledAt: Date | undefined;
  readonly createdAt: Date;
}

/** An account with the hash of its password: for the one place that compares a password. */
export interface LocalCredentialRecord extends LocalAccountRecord {
  readonly passwordHash: string;
}

/** An account as an administrator sees it listed: with what it may read. */
export interface ListedLocalAccount extends LocalAccountRecord {
  readonly grants: readonly AccountGrantRecord[];
}

/** Which accounts a list holds: every key left out holds every account. */
export interface LocalAccountsFilter {
  /** Only the accounts whose email or name holds this text, in any case. */
  readonly query?: string | undefined;
  readonly role?: AccountRole | undefined;
  /** Only the disabled accounts (`true`), or only those that may sign in (`false`). */
  readonly disabled?: boolean | undefined;
  /** Only the enabled accounts whose password is one the server made, yet to be replaced. */
  readonly waiting?: boolean | undefined;
}

/** How many accounts there are, and how many of them are of each kind a summary counts. */
export interface LocalAccountCounts {
  readonly total: number;
  readonly admins: number;
  readonly disabled: number;
  /** Enabled, with a password the server made that they have yet to replace. */
  readonly waiting: number;
}

/** A text as a pattern of `like` that finds it anywhere: its wildcards and escapes are its own. */
export const containing = (text: string): string => `%${text.replace(/[\\%_]/g, "\\$&")}%`;

/** What a request of an account is let do: its role, and its grants unless it is disabled. */
export interface LocalAccess {
  readonly role: AccountRole;
  readonly disabled: boolean;
  readonly grants: readonly GrantScope[];
}

const accountColumns = {
  id: users.id,
  accountId: users.accountId,
  hostAccountId: accounts.hostAccountId,
  name: users.name,
  email: localAccounts.email,
  role: localAccounts.role,
  passwordHash: localAccounts.passwordHash,
  passwordMustChange: localAccounts.passwordMustChange,
  passwordSetAt: localAccounts.passwordSetAt,
  disabledAt: localAccounts.disabledAt,
  createdAt: localAccounts.createdAt,
};

interface AccountRow {
  readonly id: string;
  readonly accountId: string;
  readonly hostAccountId: string;
  readonly name: string | null;
  readonly email: string;
  readonly role: AccountRole;
  readonly passwordHash: string;
  readonly passwordMustChange: boolean;
  readonly passwordSetAt: Date;
  readonly disabledAt: Date | null;
  readonly createdAt: Date;
}

const toCredential = (row: AccountRow): LocalCredentialRecord => ({
  user: {
    id: row.id,
    accountId: row.accountId,
    host: LOCAL_HOST_KEY,
    hostAccountId: row.hostAccountId,
    // What the account is called where a login is shown: the email it signs in with.
    login: row.email,
    name: row.name ?? undefined,
  },
  email: row.email,
  role: row.role,
  passwordHash: row.passwordHash,
  passwordMustChange: row.passwordMustChange,
  passwordSetAt: row.passwordSetAt,
  disabledAt: row.disabledAt ?? undefined,
  createdAt: row.createdAt,
});

const toAccount = (row: AccountRow): LocalAccountRecord => {
  const { passwordHash: _hash, ...account } = toCredential(row);
  return account;
};

const grantColumns = {
  id: accountGrants.id,
  userId: accountGrants.userId,
  owner: accountGrants.owner,
  pack: accountGrants.pack,
  may: accountGrants.may,
  createdAt: accountGrants.createdAt,
};

const toGrant = (row: {
  readonly id: string;
  readonly owner: string | null;
  readonly pack: string | null;
  readonly may: GrantAbility;
  readonly createdAt: Date;
}): AccountGrantRecord => ({
  id: row.id,
  owner: row.owner,
  pack: row.pack,
  may: row.may,
  createdAt: row.createdAt,
});

/** What runs a statement: the pool, or a transaction of it. */
type Executor = Pick<Drizzle, "select" | "insert" | "update" | "delete">;

const selectAccounts = (executor: Pick<Executor, "select">) =>
  executor
    .select(accountColumns)
    .from(localAccounts)
    .innerJoin(users, eq(users.id, localAccounts.userId))
    .innerJoin(accounts, eq(accounts.id, users.accountId));

/** Rolls a transaction back for a reason the caller answers with, not an error of the database. */
class Refused<Reason extends string> extends Error {
  readonly reason: Reason;

  constructor(reason: Reason) {
    super(reason);
    this.reason = reason;
  }
}

/**
 * Makes an account with the hash of a password the server made, which the account must replace,
 * and with what it may read. Refused when the email is an account's already, or when the
 * installation holds as many accounts as `limit`.
 */
export async function createLocalAccount(
  database: Database,
  input: {
    /** In lower case. */
    readonly email: string;
    readonly name: string | undefined;
    readonly role: AccountRole;
    readonly passwordHash: string;
    /** The administrator who makes it; left out for the operator. */
    readonly createdBy: string | undefined;
    readonly grants: readonly GrantScope[];
    readonly now: Date;
  },
  limit: number,
): Promise<
  | { readonly status: "made"; readonly account: ListedLocalAccount }
  | { readonly status: "email_taken" | "limit" }
> {
  const { now } = input;
  try {
    return await drizzleOf(database).transaction(async (tx) => {
      await lockInstallation(tx, "localAccounts");
      const [held] = await tx.select({ count: sql<number>`count(*)::integer` }).from(localAccounts);
      if ((held?.count ?? 0) >= limit) {
        throw new Refused("limit");
      }
      const [account] = await tx
        .insert(accounts)
        .values({
          host: LOCAL_HOST_KEY,
          // An id of its own, so that the account stays the same one whatever it is called.
          hostAccountId: sql`uuidv7()::text`,
          login: input.email,
          kind: "user",
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: accounts.id });
      if (account === undefined) {
        throw new Error("account insert returned no row");
      }
      const [user] = await tx
        .insert(users)
        .values({
          accountId: account.id,
          name: input.name ?? null,
          lastLoginAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: users.id });
      if (user === undefined) {
        throw new Error("user insert returned no row");
      }
      const made = await tx
        .insert(localAccounts)
        .values({
          userId: user.id,
          email: input.email,
          role: input.role,
          passwordHash: input.passwordHash,
          passwordMustChange: true,
          passwordSetAt: now,
          createdBy: input.createdBy ?? null,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing({ target: localAccounts.email })
        .returning({ userId: localAccounts.userId });
      if (made.length === 0) {
        // The rows above go with the transaction.
        throw new Refused("email_taken");
      }
      const grants =
        input.grants.length === 0
          ? []
          : await tx
              .insert(accountGrants)
              .values(
                input.grants.map((grant) => ({
                  userId: user.id,
                  owner: grant.owner,
                  pack: grant.pack,
                  may: grant.may,
                  createdBy: input.createdBy ?? null,
                  createdAt: now,
                })),
              )
              .onConflictDoNothing()
              .returning(grantColumns);
      const [row] = await selectAccounts(tx).where(eq(localAccounts.userId, user.id)).limit(1);
      if (row === undefined) {
        throw new Error("the account that was made is not there");
      }
      return {
        status: "made" as const,
        account: { ...toAccount(row), grants: grants.map(toGrant) },
      };
    });
  } catch (error) {
    if (error instanceof Refused) {
      return { status: error.reason as "email_taken" | "limit" };
    }
    throw error;
  }
}

/** The account an email signs in as, with the hash of its password. The email in lower case. */
export async function findLocalCredential(
  database: Database,
  email: string,
): Promise<LocalCredentialRecord | undefined> {
  const [row] = await selectAccounts(drizzleOf(database))
    .where(eq(localAccounts.email, email))
    .limit(1);
  return row === undefined ? undefined : toCredential(row);
}

/** The account of a user, with the hash of its password; nothing for a person of a git host. */
export async function findLocalCredentialOf(
  database: Database,
  userId: string,
): Promise<LocalCredentialRecord | undefined> {
  const [row] = await selectAccounts(drizzleOf(database))
    .where(eq(localAccounts.userId, userId))
    .limit(1);
  return row === undefined ? undefined : toCredential(row);
}

/** What a filter of the accounts asks of their rows. */
function accountsWhere(filter: LocalAccountsFilter) {
  const { query, role, disabled, waiting } = filter;
  return and(
    query === undefined || query === ""
      ? undefined
      : or(ilike(localAccounts.email, containing(query)), ilike(users.name, containing(query))),
    role === undefined ? undefined : eq(localAccounts.role, role),
    disabled === undefined
      ? undefined
      : disabled
        ? isNotNull(localAccounts.disabledAt)
        : isNull(localAccounts.disabledAt),
    waiting === true
      ? and(isNull(localAccounts.disabledAt), eq(localAccounts.passwordMustChange, true))
      : undefined,
  );
}

/**
 * A page of the accounts of the installation a filter holds, by email, each with what it may
 * read: at most `limit`, after the account of the email `after` where it is given. The email
 * is unique, so a page starts where the one before ended, whatever was added meanwhile.
 */
export async function pageLocalAccounts(
  database: Database,
  query: LocalAccountsFilter & { readonly after?: string | undefined; readonly limit: number },
): Promise<ListedLocalAccount[]> {
  const db = drizzleOf(database);
  const rows = await selectAccounts(db)
    .where(
      and(
        accountsWhere(query),
        query.after === undefined ? undefined : gt(localAccounts.email, query.after),
      ),
    )
    .orderBy(asc(localAccounts.email))
    .limit(query.limit);
  if (rows.length === 0) {
    return [];
  }
  const grants = await db
    .select(grantColumns)
    .from(accountGrants)
    .where(
      inArray(
        accountGrants.userId,
        rows.map((row) => row.id),
      ),
    )
    .orderBy(asc(accountGrants.createdAt), asc(accountGrants.id));
  return rows.map((row) => ({
    ...toAccount(row),
    grants: grants.filter((grant) => grant.userId === row.id).map(toGrant),
  }));
}

/** How many accounts a filter holds. */
export async function countLocalAccounts(
  database: Database,
  filter: LocalAccountsFilter = {},
): Promise<number> {
  const [row] = await drizzleOf(database)
    .select({ count: count() })
    .from(localAccounts)
    .innerJoin(users, eq(users.id, localAccounts.userId))
    .where(accountsWhere(filter));
  return row?.count ?? 0;
}

/** How many accounts there are, of them administrators, disabled, and waiting: in one read. */
export async function localAccountCounts(database: Database): Promise<LocalAccountCounts> {
  const [row] = await drizzleOf(database)
    .select({
      total: count(),
      admins: sql<number>`count(*) filter (where ${localAccounts.role} = 'admin')`.mapWith(Number),
      disabled:
        sql<number>`count(*) filter (where ${localAccounts.disabledAt} is not null)`.mapWith(
          Number,
        ),
      waiting:
        sql<number>`count(*) filter (where ${localAccounts.disabledAt} is null and ${localAccounts.passwordMustChange})`.mapWith(
          Number,
        ),
    })
    .from(localAccounts);
  return row ?? { total: 0, admins: 0, disabled: 0, waiting: 0 };
}

/** One account as the list shows it; nothing when the id names none. */
export async function findListedLocalAccount(
  database: Database,
  userId: string,
): Promise<ListedLocalAccount | undefined> {
  const db = drizzleOf(database);
  const [row] = await selectAccounts(db).where(eq(localAccounts.userId, userId)).limit(1);
  if (row === undefined) {
    return undefined;
  }
  const grants = await db
    .select(grantColumns)
    .from(accountGrants)
    .where(eq(accountGrants.userId, userId))
    .orderBy(asc(accountGrants.createdAt), asc(accountGrants.id));
  return { ...toAccount(row), grants: grants.map(toGrant) };
}

/**
 * Whether taking `userId` out of the enabled administrators would leave none. The rows of the
 * enabled administrators are locked for the transaction, so that two changes at once cannot
 * each see the other's administrator still there.
 */
async function isLastAdministrator(tx: Executor, userId: string): Promise<boolean> {
  const enabled = await tx
    .select({ userId: localAccounts.userId })
    .from(localAccounts)
    .where(and(eq(localAccounts.role, "admin"), isNull(localAccounts.disabledAt)))
    .for("update");
  return enabled.length === 1 && enabled[0]?.userId === userId;
}

/**
 * Changes what an account is called, or its role. The last enabled administrator stays one:
 * `last_admin` when the change would leave the installation without any.
 */
export async function changeLocalAccount(
  database: Database,
  userId: string,
  change: {
    /** Null takes the name away; left out, it stays. */
    readonly name?: string | null | undefined;
    readonly role?: AccountRole | undefined;
    readonly now: Date;
  },
): Promise<"changed" | "not_found" | "last_admin"> {
  const { now } = change;
  try {
    return await drizzleOf(database).transaction(async (tx) => {
      if (change.role === "member" && (await isLastAdministrator(tx, userId))) {
        throw new Refused("last_admin");
      }
      const rows = await tx
        .update(localAccounts)
        .set({ ...(change.role === undefined ? {} : { role: change.role }), updatedAt: now })
        .where(eq(localAccounts.userId, userId))
        .returning({ userId: localAccounts.userId });
      if (rows.length === 0) {
        return "not_found" as const;
      }
      if (change.name !== undefined) {
        await tx
          .update(users)
          .set({ name: change.name, updatedAt: now })
          .where(eq(users.id, userId));
      }
      return "changed" as const;
    });
  } catch (error) {
    if (error instanceof Refused) {
      return "last_admin";
    }
    throw error;
  }
}

/**
 * Disables an account, which ends its sessions at once, or enables it again. `unchanged` when it
 * was so already; `last_admin` when disabling it would leave the installation without an
 * enabled administrator.
 */
export async function setLocalAccountDisabled(
  database: Database,
  userId: string,
  change: {
    readonly disabled: boolean;
    readonly now: Date;
    /** Whether the sessions that end stay as past sign-ins. */
    readonly keepSessions: boolean;
  },
): Promise<"changed" | "unchanged" | "not_found" | "last_admin"> {
  const { now } = change;
  try {
    return await drizzleOf(database).transaction(async (tx) => {
      if (change.disabled && (await isLastAdministrator(tx, userId))) {
        throw new Refused("last_admin");
      }
      const [found] = await tx
        .select({ disabledAt: localAccounts.disabledAt })
        .from(localAccounts)
        .where(eq(localAccounts.userId, userId))
        .for("update");
      if (found === undefined) {
        return "not_found" as const;
      }
      if ((found.disabledAt !== null) === change.disabled) {
        return "unchanged" as const;
      }
      await tx
        .update(localAccounts)
        .set({ disabledAt: change.disabled ? now : null, updatedAt: now })
        .where(eq(localAccounts.userId, userId));
      if (change.disabled) {
        await endUserSessions(tx, { userId }, { now, by: "access", keep: change.keepSessions });
      }
      return "changed" as const;
    });
  } catch (error) {
    if (error instanceof Refused) {
      return "last_admin";
    }
    throw error;
  }
}

/**
 * Replaces the password of an account by the hash of another, and ends its sessions with it:
 * every one, or every one but `exceptSessionId`, the session that changed the password. A
 * password the server made (`mustChange`) is one the account replaces before anything else.
 * Answers how many sessions ended; nothing when the id names no account.
 */
export async function setLocalPassword(
  database: Database,
  userId: string,
  change: {
    readonly passwordHash: string;
    readonly mustChange: boolean;
    readonly now: Date;
    readonly sessions: {
      readonly by: SessionEnd;
      readonly keep: boolean;
      readonly exceptSessionId?: string | undefined;
    };
  },
): Promise<number | undefined> {
  const { now } = change;
  return drizzleOf(database).transaction(async (tx) => {
    const rows = await tx
      .update(localAccounts)
      .set({
        passwordHash: change.passwordHash,
        passwordMustChange: change.mustChange,
        passwordSetAt: now,
        updatedAt: now,
      })
      .where(eq(localAccounts.userId, userId))
      .returning({ userId: localAccounts.userId });
    if (rows.length === 0) {
      return undefined;
    }
    return endUserSessions(
      tx,
      { userId, exceptSessionId: change.sessions.exceptSessionId },
      { now, by: change.sessions.by, keep: change.sessions.keep },
    );
  });
}

/**
 * Stores the hash of the same password at another cost, where the row still holds the hash it
 * was compared with: a password changed meanwhile keeps the hash of the new one.
 */
export async function rehashLocalPassword(
  database: Database,
  userId: string,
  hashes: { readonly from: string; readonly to: string },
): Promise<void> {
  await drizzleOf(database)
    .update(localAccounts)
    .set({ passwordHash: hashes.to })
    .where(and(eq(localAccounts.userId, userId), eq(localAccounts.passwordHash, hashes.from)));
}

/** Notes that an account signed in. */
export async function noteLocalSignIn(
  database: Database,
  userId: string,
  now: Date,
): Promise<void> {
  await drizzleOf(database).update(users).set({ lastLoginAt: now }).where(eq(users.id, userId));
}

/**
 * What a request of this user is let do as an account of the installation: its role and its
 * grants. Nothing for a user that is no such account, a person of a git host included.
 */
export async function findLocalAccess(
  database: Database,
  userId: string,
): Promise<LocalAccess | undefined> {
  const db = drizzleOf(database);
  const [account] = await db
    .select({ role: localAccounts.role, disabledAt: localAccounts.disabledAt })
    .from(localAccounts)
    .where(eq(localAccounts.userId, userId))
    .limit(1);
  if (account === undefined) {
    return undefined;
  }
  const disabled = account.disabledAt !== null;
  // An administrator reads everything, and a disabled account nothing: neither asks its grants.
  const grants =
    disabled || account.role === "admin"
      ? []
      : await db
          .select({ owner: accountGrants.owner, pack: accountGrants.pack, may: accountGrants.may })
          .from(accountGrants)
          .where(eq(accountGrants.userId, userId));
  return { role: account.role, disabled, grants };
}

/**
 * Gives an account a grant. An account holds one grant a scope: `exists` with the grant it has
 * already for the same packs and the same ability, `changed` with that grant allowing what is
 * asked now and `was` what it allowed; `not_found` when the id names no account; `limit` when
 * the account holds as many as `limit`.
 */
export async function addAccountGrant(
  database: Database,
  input: GrantScope & {
    readonly userId: string;
    /** The administrator who makes it; left out for the operator. */
    readonly createdBy: string | undefined;
    readonly now: Date;
  },
  limit: number,
): Promise<
  | { readonly status: "made" | "exists"; readonly grant: AccountGrantRecord }
  | { readonly status: "changed"; readonly grant: AccountGrantRecord; readonly was: GrantAbility }
  | { readonly status: "not_found" | "limit" }
> {
  return drizzleOf(database).transaction(async (tx) => {
    // The account's row is held for the transaction, so that the count below is the count.
    const [account] = await tx
      .select({ userId: localAccounts.userId })
      .from(localAccounts)
      .where(eq(localAccounts.userId, input.userId))
      .for("update");
    if (account === undefined) {
      return { status: "not_found" as const };
    }
    const held = await tx
      .select(grantColumns)
      .from(accountGrants)
      .where(eq(accountGrants.userId, input.userId));
    const same = held.find((grant) => grant.owner === input.owner && grant.pack === input.pack);
    if (same !== undefined && same.may === input.may) {
      return { status: "exists" as const, grant: toGrant(same) };
    }
    if (same !== undefined) {
      const [row] = await tx
        .update(accountGrants)
        .set({ may: input.may })
        .where(eq(accountGrants.id, same.id))
        .returning(grantColumns);
      if (row === undefined) {
        throw new Error("grant update returned no row");
      }
      return { status: "changed" as const, grant: toGrant(row), was: same.may };
    }
    if (held.length >= limit) {
      return { status: "limit" as const };
    }
    const [row] = await tx
      .insert(accountGrants)
      .values({
        userId: input.userId,
        owner: input.owner,
        pack: input.pack,
        may: input.may,
        createdBy: input.createdBy ?? null,
        createdAt: input.now,
      })
      .returning(grantColumns);
    if (row === undefined) {
      throw new Error("grant insert returned no row");
    }
    return { status: "made" as const, grant: toGrant(row) };
  });
}

/** Takes a grant from an account, and answers with it; nothing for a grant of another account and for an id that names none. */
export async function removeAccountGrant(
  database: Database,
  key: { readonly userId: string; readonly grantId: string },
): Promise<AccountGrantRecord | undefined> {
  const [row] = await drizzleOf(database)
    .delete(accountGrants)
    .where(and(eq(accountGrants.userId, key.userId), eq(accountGrants.id, key.grantId)))
    .returning(grantColumns);
  return row === undefined ? undefined : toGrant(row);
}
