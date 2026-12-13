import type { AddressHost, GitHostKey, HostUser } from "@skillcdn/core";
import { and, desc, eq, gt, isNotNull, isNull, lte, ne, or, type SQL, sql } from "drizzle-orm";
import { type Database, type Drizzle, drizzleOf } from "../client.js";
import {
  accounts,
  autoConnectGrants,
  autoConnectSetups,
  oauthCodes,
  oauthGrants,
  repoPermissions,
  repoTokens,
  sessions,
  userCredentials,
  users,
} from "../schema.js";

// People who signed in, what the git host issued them, and the browsers they are signed in on
// (docs/specs/permissions.md). Identity data: every query names the user, or the hash of the
// secret that names the row.

export interface UserRecord {
  readonly id: string;
  /** The account of the git host this person is, or the one made for an account of the installation. */
  readonly accountId: string;
  /**
   * The git host the person signed in through, or `local` for an account of the installation
   * (ADR-0171), which is nobody at any git host.
   */
  readonly host: AddressHost;
  readonly hostAccountId: string;
  /** What the host calls the account; the email of an account of the installation. */
  readonly login: string;
  readonly name: string | undefined;
}

/** What the git host issued a user, as it is stored: the tokens are ciphertext. */
export interface StoredCredentials {
  readonly accessToken: string;
  readonly accessExpiresAt: Date | undefined;
  readonly refreshToken: string | undefined;
  readonly refreshExpiresAt: Date | undefined;
}

/** For this package only: the columns a {@link UserRecord} is made of, joined from both tables. */
export const userColumns = {
  id: users.id,
  accountId: users.accountId,
  host: accounts.host,
  hostAccountId: accounts.hostAccountId,
  login: accounts.login,
  name: users.name,
};

export type UserRow = {
  readonly id: string;
  readonly accountId: string;
  readonly host: string;
  readonly hostAccountId: string;
  readonly login: string;
  readonly name: string | null;
};

export const toUser = (row: UserRow): UserRecord => ({
  id: row.id,
  accountId: row.accountId,
  // The one git host there is, or `local`; a second host arrives with its adapter and its key.
  host: row.host as AddressHost,
  hostAccountId: row.hostAccountId,
  login: row.login,
  name: row.name ?? undefined,
});

/**
 * Records that a person signed in: the account is keyed by the host's immutable id, so a
 * renamed account stays the same user, and the login and the name are what the host says now.
 */
export async function saveLogin(
  database: Database,
  login: { readonly host: GitHostKey; readonly user: HostUser; readonly now: Date },
): Promise<UserRecord> {
  const { host, user, now } = login;
  return drizzleOf(database).transaction(async (tx) => {
    const [account] = await tx
      .insert(accounts)
      .values({
        host,
        hostAccountId: user.hostAccountId,
        login: user.login,
        kind: "user",
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [accounts.host, accounts.hostAccountId],
        set: { login: user.login, kind: "user", updatedAt: now },
      })
      .returning({ id: accounts.id });
    if (account === undefined) {
      throw new Error("account upsert returned no row");
    }
    const [row] = await tx
      .insert(users)
      .values({ accountId: account.id, name: user.name ?? null, lastLoginAt: now, updatedAt: now })
      .onConflictDoUpdate({
        target: [users.accountId],
        set: { name: user.name ?? null, lastLoginAt: now, updatedAt: now },
      })
      .returning({ id: users.id });
    if (row === undefined) {
      throw new Error("user upsert returned no row");
    }
    return {
      id: row.id,
      accountId: account.id,
      host,
      hostAccountId: user.hostAccountId,
      login: user.login,
      name: user.name,
    };
  });
}

export async function findUser(
  database: Database,
  userId: string,
): Promise<UserRecord | undefined> {
  const [row] = await drizzleOf(database)
    .select(userColumns)
    .from(users)
    .innerJoin(accounts, eq(accounts.id, users.accountId))
    .where(eq(users.id, userId))
    .limit(1);
  return row === undefined ? undefined : toUser(row);
}

/** The person an account of the git host is here, when that account ever signed in. */
export async function findUserByHostAccount(
  database: Database,
  key: { readonly host: GitHostKey; readonly hostAccountId: string },
): Promise<UserRecord | undefined> {
  const [row] = await drizzleOf(database)
    .select(userColumns)
    .from(users)
    .innerJoin(accounts, eq(accounts.id, users.accountId))
    .where(and(eq(accounts.host, key.host), eq(accounts.hostAccountId, key.hostAccountId)))
    .limit(1);
  return row === undefined ? undefined : toUser(row);
}

/** What the git host issued the user, or `undefined` when nothing usable is stored. */
export async function getUserCredentials(
  database: Database,
  userId: string,
): Promise<StoredCredentials | undefined> {
  const [row] = await drizzleOf(database)
    .select({
      accessToken: userCredentials.accessToken,
      accessExpiresAt: userCredentials.accessExpiresAt,
      refreshToken: userCredentials.refreshToken,
      refreshExpiresAt: userCredentials.refreshExpiresAt,
    })
    .from(userCredentials)
    .where(eq(userCredentials.userId, userId))
    .limit(1);
  return row === undefined
    ? undefined
    : {
        accessToken: row.accessToken,
        accessExpiresAt: row.accessExpiresAt ?? undefined,
        refreshToken: row.refreshToken ?? undefined,
        refreshExpiresAt: row.refreshExpiresAt ?? undefined,
      };
}

/** Replaces what is stored for the user. The caller encrypted the tokens. */
export async function saveUserCredentials(
  database: Database,
  userId: string,
  credentials: StoredCredentials,
  now: Date,
): Promise<void> {
  const values = {
    accessToken: credentials.accessToken,
    accessExpiresAt: credentials.accessExpiresAt ?? null,
    refreshToken: credentials.refreshToken ?? null,
    refreshExpiresAt: credentials.refreshExpiresAt ?? null,
    updatedAt: now,
  };
  await drizzleOf(database)
    .insert(userCredentials)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: [userCredentials.userId], set: values });
}

/**
 * Forgets what the git host issued the user, when the host no longer accepts it. `unless`
 * names the access token that was found unusable: a row that holds another one by now was
 * renewed by someone else and stays. True when a row went.
 */
export async function deleteUserCredentials(
  database: Database,
  userId: string,
  unless?: { readonly accessToken: string },
): Promise<boolean> {
  const rows = await drizzleOf(database)
    .delete(userCredentials)
    .where(
      and(
        eq(userCredentials.userId, userId),
        unless === undefined ? undefined : eq(userCredentials.accessToken, unless.accessToken),
      ),
    )
    .returning({ id: userCredentials.id });
  return rows.length > 0;
}

/**
 * How a session ended (ADR-0166). `sign_out`: its person signed out there. `ended`: they ended
 * it from another session of theirs, or changed their password in one. `expired`: nobody used
 * it for the idle time. `access`: what they sign in with stopped being accepted, which ends
 * every session they had: the git host stopped vouching for them, or an administrator disabled
 * the account of the installation or reset its password (ADR-0171).
 */
export type SessionEnd = "sign_out" | "ended" | "expired" | "access";

/** Where a client was: its address, and the place a trusted proxy named for it. */
export interface ClientPlace {
  readonly address: string | undefined;
  /** As `DE`, or with a subdivision as `US-CA`. */
  readonly country: string | undefined;
  readonly region: string | undefined;
  readonly city: string | undefined;
}

/** What a browser said of itself when it signed in, as it was sent and cut by the caller. */
export interface SessionBrowser {
  readonly userAgent: string | undefined;
  /** `sec-ch-ua`, `sec-ch-ua-mobile` and `sec-ch-ua-platform`. */
  readonly brands: string | undefined;
  readonly mobile: boolean | undefined;
  readonly platform: string | undefined;
}

export interface SessionRecord {
  readonly id: string;
  readonly user: UserRecord;
  readonly expiresAt: Date;
  readonly lastSeenAt: Date;
}

/** A session as its person sees it listed: everything but what names it to a browser. */
export interface SessionListing {
  readonly id: string;
  readonly createdAt: Date;
  readonly lastSeenAt: Date;
  readonly expiresAt: Date;
  /** The key of the git host its person signed in through, when that was written down. */
  readonly signedInWith: string | undefined;
  readonly browser: SessionBrowser;
  readonly signedInFrom: ClientPlace;
  readonly lastSeenFrom: ClientPlace;
  /** When it ended and how; `undefined` while it lives. */
  readonly ended: { readonly at: Date; readonly by: SessionEnd } | undefined;
}

/** What ending a session is told: when, how, and whether it stays as a past sign-in. */
export interface SessionEnding {
  readonly now: Date;
  readonly by: SessionEnd;
  /** False where no past sign-in is kept: the row goes at once. */
  readonly keep: boolean;
}

const NOWHERE: ClientPlace = {
  address: undefined,
  country: undefined,
  region: undefined,
  city: undefined,
};

/** A session that lives: not ended, and used within its idle time. */
const lives = (now: Date) => and(isNull(sessions.endedAt), gt(sessions.expiresAt, now));

/** Starts a session and answers with its id. */
export async function createSession(
  database: Database,
  session: {
    readonly userId: string;
    readonly tokenHash: string;
    readonly expiresAt: Date;
    readonly now: Date;
    readonly signedInWith?: string | undefined;
    readonly browser?: SessionBrowser | undefined;
    /** Where the browser signed in from, which is also where it was last seen. */
    readonly from?: ClientPlace | undefined;
  },
): Promise<string> {
  const from = session.from ?? NOWHERE;
  const [row] = await drizzleOf(database)
    .insert(sessions)
    .values({
      userId: session.userId,
      tokenHash: session.tokenHash,
      expiresAt: session.expiresAt,
      lastSeenAt: session.now,
      createdAt: session.now,
      signedInWith: session.signedInWith ?? null,
      userAgent: session.browser?.userAgent ?? null,
      uaBrands: session.browser?.brands ?? null,
      uaMobile: session.browser?.mobile ?? null,
      uaPlatform: session.browser?.platform ?? null,
      signedInAddress: from.address ?? null,
      signedInCountry: from.country ?? null,
      signedInRegion: from.region ?? null,
      signedInCity: from.city ?? null,
      address: from.address ?? null,
      country: from.country ?? null,
      region: from.region ?? null,
      city: from.city ?? null,
    })
    .returning({ id: sessions.id });
  if (row === undefined) {
    throw new Error("session insert returned no row");
  }
  return row.id;
}

/** The session a token names, with its user, while it lives. */
export async function findSession(
  database: Database,
  tokenHash: string,
  now: Date,
): Promise<SessionRecord | undefined> {
  const [row] = await drizzleOf(database)
    .select({
      sessionId: sessions.id,
      expiresAt: sessions.expiresAt,
      lastSeenAt: sessions.lastSeenAt,
      ...userColumns,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .innerJoin(accounts, eq(accounts.id, users.accountId))
    .where(and(eq(sessions.tokenHash, tokenHash), lives(now)))
    .limit(1);
  return row === undefined
    ? undefined
    : {
        id: row.sessionId,
        user: toUser(row),
        expiresAt: row.expiresAt,
        lastSeenAt: row.lastSeenAt,
      };
}

/**
 * Notes that a session was used and where from, and moves its end when the caller keeps it
 * alive by use. A session that ended meanwhile stays ended.
 */
export async function touchSession(
  database: Database,
  sessionId: string,
  seen: {
    readonly now: Date;
    readonly expiresAt: Date;
    /** Where the browser is now; left out, where it was last seen stands. */
    readonly from?: ClientPlace | undefined;
  },
): Promise<void> {
  const { from } = seen;
  await drizzleOf(database)
    .update(sessions)
    .set({
      lastSeenAt: seen.now,
      expiresAt: seen.expiresAt,
      ...(from === undefined
        ? {}
        : {
            address: from.address ?? null,
            country: from.country ?? null,
            region: from.region ?? null,
            city: from.city ?? null,
          }),
    })
    .where(and(eq(sessions.id, sessionId), isNull(sessions.endedAt)));
}

/** What runs a statement: the pool, or a transaction of it. */
type Executor = Pick<Drizzle, "update" | "delete">;

/**
 * Ends the living sessions a condition names: each keeps what it knew and loses its token hash,
 * so that no token opens it again, or goes at once where no past sign-in is kept. Answers how
 * many ended.
 */
async function endSessions(
  executor: Executor,
  condition: SQL | undefined,
  ending: SessionEnding,
): Promise<number> {
  const where = and(condition, lives(ending.now));
  const rows = ending.keep
    ? await executor
        .update(sessions)
        .set({ tokenHash: null, endedAt: ending.now, endedBy: ending.by })
        .where(where)
        .returning({ id: sessions.id })
    : await executor.delete(sessions).where(where).returning({ id: sessions.id });
  return rows.length;
}

/** Ends the living session a token names. True when there was one. */
export async function endSession(
  database: Database,
  tokenHash: string,
  ending: SessionEnding,
): Promise<boolean> {
  return (await endSessions(drizzleOf(database), eq(sessions.tokenHash, tokenHash), ending)) > 0;
}

/**
 * Ends one living session of a user, by its id. False for a session of somebody else, one that
 * ended already and an id that names none, alike.
 */
export async function endSessionOf(
  database: Database,
  key: { readonly userId: string; readonly sessionId: string },
  ending: SessionEnding,
): Promise<boolean> {
  return (
    (await endSessions(
      drizzleOf(database),
      and(eq(sessions.userId, key.userId), eq(sessions.id, key.sessionId)),
      ending,
    )) > 0
  );
}

/**
 * For this package only: ends the living sessions of a user inside a transaction, every one or
 * every one but `exceptSessionId`, and answers how many.
 */
export function endUserSessions(
  executor: Executor,
  key: { readonly userId: string; readonly exceptSessionId?: string | undefined },
  ending: SessionEnding,
): Promise<number> {
  return endSessions(
    executor,
    and(
      eq(sessions.userId, key.userId),
      key.exceptSessionId === undefined ? undefined : ne(sessions.id, key.exceptSessionId),
    ),
    ending,
  );
}

/** Ends every living session of a user but one, and answers how many. */
export async function endOtherSessions(
  database: Database,
  key: { readonly userId: string; readonly exceptSessionId: string },
  ending: SessionEnding,
): Promise<number> {
  return endSessions(
    drizzleOf(database),
    and(eq(sessions.userId, key.userId), ne(sessions.id, key.exceptSessionId)),
    ending,
  );
}

const listingColumns = {
  id: sessions.id,
  createdAt: sessions.createdAt,
  lastSeenAt: sessions.lastSeenAt,
  expiresAt: sessions.expiresAt,
  signedInWith: sessions.signedInWith,
  userAgent: sessions.userAgent,
  uaBrands: sessions.uaBrands,
  uaMobile: sessions.uaMobile,
  uaPlatform: sessions.uaPlatform,
  signedInAddress: sessions.signedInAddress,
  signedInCountry: sessions.signedInCountry,
  signedInRegion: sessions.signedInRegion,
  signedInCity: sessions.signedInCity,
  address: sessions.address,
  country: sessions.country,
  region: sessions.region,
  city: sessions.city,
  endedAt: sessions.endedAt,
  endedBy: sessions.endedBy,
};

type ListingRow = {
  readonly id: string;
  readonly createdAt: Date;
  readonly lastSeenAt: Date;
  readonly expiresAt: Date;
  readonly signedInWith: string | null;
  readonly userAgent: string | null;
  readonly uaBrands: string | null;
  readonly uaMobile: boolean | null;
  readonly uaPlatform: string | null;
  readonly signedInAddress: string | null;
  readonly signedInCountry: string | null;
  readonly signedInRegion: string | null;
  readonly signedInCity: string | null;
  readonly address: string | null;
  readonly country: string | null;
  readonly region: string | null;
  readonly city: string | null;
  readonly endedAt: Date | null;
  readonly endedBy: SessionEnd | null;
};

const toListing = (row: ListingRow, now: Date): SessionListing => ({
  id: row.id,
  createdAt: row.createdAt,
  lastSeenAt: row.lastSeenAt,
  expiresAt: row.expiresAt,
  signedInWith: row.signedInWith ?? undefined,
  browser: {
    userAgent: row.userAgent ?? undefined,
    brands: row.uaBrands ?? undefined,
    mobile: row.uaMobile ?? undefined,
    platform: row.uaPlatform ?? undefined,
  },
  signedInFrom: {
    address: row.signedInAddress ?? undefined,
    country: row.signedInCountry ?? undefined,
    region: row.signedInRegion ?? undefined,
    city: row.signedInCity ?? undefined,
  },
  lastSeenFrom: {
    address: row.address ?? undefined,
    country: row.country ?? undefined,
    region: row.region ?? undefined,
    city: row.city ?? undefined,
  },
  ended:
    row.endedAt !== null
      ? { at: row.endedAt, by: row.endedBy ?? "expired" }
      : // Past its idle time and not swept yet: it ended when its time was up.
        row.expiresAt.getTime() <= now.getTime()
        ? { at: row.expiresAt, by: "expired" }
        : undefined,
});

/**
 * The sessions of a user: those that live, the one named as `current` first and then the most
 * recently used, and the past sign-ins that ended after `pastSince`, newest first; none of the
 * past when it is left out. Each list is cut at its limit.
 */
export async function listSessions(
  database: Database,
  userId: string,
  options: {
    readonly now: Date;
    readonly current?: string | undefined;
    readonly pastSince: Date | undefined;
    readonly liveLimit: number;
    readonly pastLimit: number;
  },
): Promise<{ readonly live: readonly SessionListing[]; readonly past: readonly SessionListing[] }> {
  const { now, current, pastSince } = options;
  const db = drizzleOf(database);
  const live = await db
    .select(listingColumns)
    .from(sessions)
    .where(and(eq(sessions.userId, userId), lives(now)))
    .orderBy(
      ...(current === undefined ? [] : [desc(eq(sessions.id, current))]),
      desc(sessions.lastSeenAt),
      desc(sessions.id),
    )
    .limit(options.liveLimit);
  // A session past its idle time ended then, whether the sweep has written that down or not.
  const endedAt = sql<Date>`coalesce(${sessions.endedAt}, ${sessions.expiresAt})`;
  const past =
    pastSince === undefined
      ? []
      : await db
          .select(listingColumns)
          .from(sessions)
          .where(
            and(
              eq(sessions.userId, userId),
              or(isNotNull(sessions.endedAt), lte(sessions.expiresAt, now)),
              gt(endedAt, pastSince),
            ),
          )
          .orderBy(desc(endedAt), desc(sessions.id))
          .limit(options.pastLimit);
  return {
    live: live.map((row) => toListing(row, now)),
    past: past.map((row) => toListing(row, now)),
  };
}

/**
 * Signs a user out of everything: their sessions, what they allowed clients, the tokens they
 * made, the auto-connect grants they made and every token issued under them, and what was
 * remembered about what they can see. What losing the git host's credential means, since all of
 * it stood on that credential. The user stays, and so does whatever the host issues them next;
 * their sessions end as every session does, and stay as past sign-ins where those are kept.
 */
export async function forgetUserAccess(
  database: Database,
  userId: string,
  ending: { readonly now: Date; readonly keepSessions: boolean },
): Promise<void> {
  await drizzleOf(database).transaction(async (tx) => {
    await endSessions(tx, eq(sessions.userId, userId), {
      now: ending.now,
      by: "access",
      keep: ending.keepSessions,
    });
    await tx.delete(oauthCodes).where(eq(oauthCodes.userId, userId));
    // Tokens go with their grants.
    await tx.delete(oauthGrants).where(eq(oauthGrants.userId, userId));
    await tx.delete(repoTokens).where(eq(repoTokens.userId, userId));
    // Their trusted issuers, and the tokens issued under those, go with the grants.
    await tx.delete(autoConnectGrants).where(eq(autoConnectGrants.userId, userId));
    await tx.delete(autoConnectSetups).where(eq(autoConnectSetups.userId, userId));
    await tx.delete(repoPermissions).where(eq(repoPermissions.userId, userId));
  });
}

/**
 * Writes down that the sessions past their idle time ended when it was up, without their token
 * hashes, or removes them where no past sign-in is kept. Answers how many.
 */
export async function expireSessions(
  database: Database,
  now: Date,
  options: { readonly keep: boolean },
): Promise<number> {
  const due = and(isNull(sessions.endedAt), lte(sessions.expiresAt, now));
  const db = drizzleOf(database);
  const rows = options.keep
    ? await db
        .update(sessions)
        .set({ tokenHash: null, endedAt: sessions.expiresAt, endedBy: "expired" })
        .where(due)
        .returning({ id: sessions.id })
    : await db.delete(sessions).where(due).returning({ id: sessions.id });
  return rows.length;
}

/** Removes the past sign-ins that ended at `before` or earlier, and answers how many. */
export async function deleteEndedSessions(database: Database, before: Date): Promise<number> {
  const rows = await drizzleOf(database)
    .delete(sessions)
    .where(and(isNotNull(sessions.endedAt), lte(sessions.endedAt, before)))
    .returning({ id: sessions.id });
  return rows.length;
}
