import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  isNull,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { type Database, drizzleOf } from "../client.js";
import { accountGrants, localAccounts, packTokens, users } from "../schema.js";
import { type AccountRole, containing, type GrantScope } from "./local-accounts.js";

// Tokens for the packs of the deployment's own directory (ADR-0088, ADR-0173), made by the
// operator or by an account of the installation (ADR-0178). The table holds the hash of each
// secret and never the secret; a row names what the token reaches, in the spelling of an
// address: one pack as `owner/name`, every pack of an owner as `owner`, or nothing, which is
// every pack of the directory; and what it may do there.

/** What a pack token may do within its reach: read, or publish, which reads too. */
export type PackTokenMay = "read" | "publish";

export interface PackTokenRecord {
  readonly id: string;
  /**
   * What the token reaches: `owner/name` for one pack, `owner` for every pack under that owner,
   * or null for every pack of the directory.
   */
  readonly pack: string | null;
  readonly may: PackTokenMay;
  /** The account that made it; null for one the operator made. */
  readonly madeBy: string | null;
  readonly label: string;
  readonly createdAt: Date;
  /** Null for a token made without an end. */
  readonly expiresAt: Date | null;
  readonly lastUsedAt: Date | null;
}

/**
 * What the account that made a token may do now, read in the same statement as the token
 * (ADR-0178): its role, whether it is disabled, and its grants. Nothing where no account of the
 * installation is the maker any more.
 */
export interface PackTokenMaker {
  readonly role: AccountRole;
  readonly disabled: boolean;
  readonly grants: readonly GrantScope[];
}

/** A token as it is found to be used: with what its maker may do, where an account made it. */
export interface FoundPackToken extends PackTokenRecord {
  /** `undefined` for a token the operator made, and for one whose maker is no account now. */
  readonly maker: PackTokenMaker | undefined;
}

/** Who made a token, as a list of tokens and the record of publications name an account. */
export interface PackTokenAuthor {
  readonly id: string;
  readonly email: string;
  readonly name: string | null;
}

/** A token as an administrator's list shows it: with the account that made it, where one did. */
export interface ListedPackToken extends PackTokenRecord {
  /** Null for a token the operator made, and for one whose maker is no account any more. */
  readonly author: PackTokenAuthor | null;
}

const columns = {
  id: packTokens.id,
  pack: packTokens.pack,
  may: packTokens.may,
  madeBy: packTokens.madeBy,
  label: packTokens.label,
  createdAt: packTokens.createdAt,
  expiresAt: packTokens.expiresAt,
  lastUsedAt: packTokens.lastUsedAt,
};

/** Not ended: made without an end, or with one still ahead. */
const live = (now: Date) => or(isNull(packTokens.expiresAt), gt(packTokens.expiresAt, now));

/**
 * Stores a new token by its hash. `limit` when the deployment holds as many as `limits.all`
 * that have not ended, or when the account that makes it holds as many as `limits.perMaker`;
 * none is ended to make room.
 */
export async function createPackToken(
  database: Database,
  input: {
    readonly pack: string | null;
    readonly may: PackTokenMay;
    readonly label: string;
    readonly tokenHash: string;
    /** The account that made it; null for the operator. */
    readonly madeBy?: string | null | undefined;
    readonly expiresAt: Date | undefined;
    readonly now: Date;
  },
  limits: { readonly all: number; readonly perMaker?: number | undefined },
): Promise<PackTokenRecord | "limit" | "maker_limit"> {
  const madeBy = input.madeBy ?? null;
  return drizzleOf(database).transaction(async (tx) => {
    // Two tokens made at once by one account would each count the other out: its row is held.
    if (madeBy !== null) {
      await tx
        .select({ userId: localAccounts.userId })
        .from(localAccounts)
        .where(eq(localAccounts.userId, madeBy))
        .for("update");
    }
    const [held] = await tx.select({ count: count() }).from(packTokens).where(live(input.now));
    if ((held?.count ?? 0) >= limits.all) {
      return "limit" as const;
    }
    if (madeBy !== null && limits.perMaker !== undefined) {
      const [own] = await tx
        .select({ count: count() })
        .from(packTokens)
        .where(and(eq(packTokens.madeBy, madeBy), live(input.now)));
      if ((own?.count ?? 0) >= limits.perMaker) {
        return "maker_limit" as const;
      }
    }
    const [row] = await tx
      .insert(packTokens)
      .values({
        pack: input.pack,
        may: input.may,
        label: input.label,
        tokenHash: input.tokenHash,
        madeBy,
        expiresAt: input.expiresAt ?? null,
        createdAt: input.now,
      })
      .returning(columns);
    if (row === undefined) {
      throw new Error("pack token insert returned no row");
    }
    return row;
  });
}

/** A grant as the statement below writes it out: read back with nothing assumed of it. */
function grantsOf(value: unknown): GrantScope[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const grants: GrantScope[] = [];
  for (const item of value as readonly unknown[]) {
    if (typeof item !== "object" || item === null) {
      return undefined;
    }
    const { owner, pack, may } = item as Record<string, unknown>;
    if (
      (owner !== null && typeof owner !== "string") ||
      (pack !== null && typeof pack !== "string") ||
      (may !== "read" && may !== "publish")
    ) {
      return undefined;
    }
    grants.push({ owner, pack, may });
  }
  return grants;
}

/**
 * The token with this hash, when it has not ended, with what the account that made it may do
 * now: one statement, so that a token an account made costs a read no other round trip. A maker
 * whose grants cannot be read is no maker: such a token reads nothing.
 */
export async function findPackToken(
  database: Database,
  tokenHash: string,
  now: Date,
): Promise<FoundPackToken | undefined> {
  const [row] = await drizzleOf(database)
    .select({
      ...columns,
      makerRole: localAccounts.role,
      makerDisabledAt: localAccounts.disabledAt,
      makerGrants: sql<unknown>`coalesce((select json_agg(json_build_object('owner', ${accountGrants.owner}, 'pack', ${accountGrants.pack}, 'may', ${accountGrants.may})) from ${accountGrants} where ${accountGrants.userId} = ${packTokens.madeBy}), '[]'::json)`,
    })
    .from(packTokens)
    .leftJoin(localAccounts, eq(localAccounts.userId, packTokens.madeBy))
    .where(and(eq(packTokens.tokenHash, tokenHash), live(now)))
    .limit(1);
  if (row === undefined) {
    return undefined;
  }
  const { makerRole, makerDisabledAt, makerGrants, ...record } = row;
  const grants = grantsOf(makerGrants);
  return {
    ...record,
    maker:
      makerRole === null || grants === undefined
        ? undefined
        : { role: makerRole, disabled: makerDisabledAt !== null, grants },
  };
}

/** The account rows of the makers of tokens, by id: an account's name and email. */
const authorColumns = {
  id: localAccounts.userId,
  email: localAccounts.email,
  name: users.name,
};

/** Where a page of a list newest first ended: the moment and the id of its last row. */
export interface PackTokenPosition {
  readonly createdAt: Date;
  readonly id: string;
}

/** Only the tokens whose label holds the text, in any case; every token for none. */
const labelled = (query: string | undefined) =>
  query === undefined || query === "" ? undefined : ilike(packTokens.label, containing(query));

/** The tokens with the account that made each, as an administrator's lists read them. */
const selectListed = (database: Database) =>
  drizzleOf(database)
    .select({
      ...columns,
      authorId: localAccounts.userId,
      authorEmail: localAccounts.email,
      authorName: users.name,
    })
    .from(packTokens)
    .leftJoin(localAccounts, eq(localAccounts.userId, packTokens.madeBy))
    .leftJoin(users, eq(users.id, localAccounts.userId));

/** A row of `selectListed` as the lists show it. */
const listedOf = ({
  authorId,
  authorEmail,
  authorName,
  ...record
}: Awaited<ReturnType<typeof selectListed>>[number]): ListedPackToken => ({
  ...record,
  author:
    authorId === null || authorEmail === null
      ? null
      : { id: authorId, email: authorEmail, name: authorName },
});

/**
 * A page of the tokens that have not ended, newest first, each with the account that made it:
 * at most `limit`, after `after` where it is given, and only those whose label holds `query`.
 */
export async function pagePackTokens(
  database: Database,
  now: Date,
  query: {
    readonly query?: string | undefined;
    readonly after?: PackTokenPosition | undefined;
    readonly limit: number;
  },
): Promise<ListedPackToken[]> {
  const { after } = query;
  const rows = await selectListed(database)
    .where(
      and(
        live(now),
        labelled(query.query),
        after === undefined
          ? undefined
          : or(
              lt(packTokens.createdAt, after.createdAt),
              and(eq(packTokens.createdAt, after.createdAt), lt(packTokens.id, after.id)),
            ),
      ),
    )
    .orderBy(desc(packTokens.createdAt), desc(packTokens.id))
    .limit(query.limit);
  return rows.map(listedOf);
}

/** The tokens that have not ended and end by `by`, soonest first, at most `limit`. */
export async function listEndingPackTokens(
  database: Database,
  now: Date,
  by: Date,
  limit: number,
): Promise<ListedPackToken[]> {
  const rows = await selectListed(database)
    .where(and(gt(packTokens.expiresAt, now), lte(packTokens.expiresAt, by)))
    .orderBy(asc(packTokens.expiresAt), asc(packTokens.id))
    .limit(limit);
  return rows.map(listedOf);
}

/** How many tokens have not ended: in all, those that may publish, and those that end by then. */
export interface PackTokenCounts {
  readonly total: number;
  readonly publish: number;
  readonly ending: number;
}

/** The counts of the tokens that have not ended at `now`, those ending by `by` among them. */
export async function packTokenCounts(
  database: Database,
  now: Date,
  by: Date,
): Promise<PackTokenCounts> {
  const [row] = await drizzleOf(database)
    .select({
      total: count(),
      publish: sql<number>`count(*) filter (where ${packTokens.may} = 'publish')`.mapWith(Number),
      ending:
        sql<number>`count(*) filter (where ${packTokens.expiresAt} <= ${by.toISOString()}::timestamptz)`.mapWith(
          Number,
        ),
    })
    .from(packTokens)
    .where(live(now));
  return row ?? { total: 0, publish: 0, ending: 0 };
}

/** How many tokens have not ended, of those whose label holds `query` where it is given. */
export async function countPackTokens(
  database: Database,
  now: Date,
  query?: string | undefined,
): Promise<number> {
  const [row] = await drizzleOf(database)
    .select({ count: count() })
    .from(packTokens)
    .where(and(live(now), labelled(query)));
  return row?.count ?? 0;
}

/** The tokens an account made that have not ended, newest first. */
export async function listPackTokensMadeBy(
  database: Database,
  madeBy: string,
  now: Date,
): Promise<PackTokenRecord[]> {
  return drizzleOf(database)
    .select(columns)
    .from(packTokens)
    .where(and(eq(packTokens.madeBy, madeBy), live(now)))
    .orderBy(desc(packTokens.createdAt), packTokens.id);
}

/**
 * The accounts that made the tokens named, by token id: for the record of publications and the
 * kept versions of a pack, which name a token that published. A token that is gone, or that the
 * operator made, is not in the answer.
 */
export async function findPackTokenAuthors(
  database: Database,
  tokenIds: readonly string[],
): Promise<Map<string, PackTokenAuthor>> {
  const ids = [...new Set(tokenIds)];
  if (ids.length === 0) {
    return new Map();
  }
  const rows = await drizzleOf(database)
    .select({ tokenId: packTokens.id, ...authorColumns })
    .from(packTokens)
    .innerJoin(localAccounts, eq(localAccounts.userId, packTokens.madeBy))
    .innerJoin(users, eq(users.id, localAccounts.userId))
    .where(inArray(packTokens.id, ids));
  return new Map(rows.map(({ tokenId, ...author }) => [tokenId, author]));
}

/**
 * Takes a token back, which ends it at once: any token, or, with `madeBy`, only one that
 * account made. Answers the token as it was, so that what ended it can say which it was;
 * nothing when there was none.
 */
export async function deletePackToken(
  database: Database,
  id: string,
  madeBy?: string | undefined,
): Promise<PackTokenRecord | undefined> {
  const [row] = await drizzleOf(database)
    .delete(packTokens)
    .where(
      madeBy === undefined
        ? eq(packTokens.id, id)
        : and(eq(packTokens.id, id), eq(packTokens.madeBy, madeBy)),
    )
    .returning(columns);
  return row;
}

/** Notes that a token was used. */
export async function touchPackToken(database: Database, id: string, now: Date): Promise<void> {
  await drizzleOf(database)
    .update(packTokens)
    .set({ lastUsedAt: now })
    .where(eq(packTokens.id, id));
}
