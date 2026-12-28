import { and, count, eq, gt, isNotNull, isNull, lte, type SQL, sql } from "drizzle-orm";
import { type Database, drizzleOf } from "../client.js";
import { connectRequests } from "../schema.js";
import type { PackTokenMay } from "./pack-tokens.js";
import type { ClientPlace } from "./users.js";

// A command connecting with a code a person approves (docs/specs/permissions.md, ADR-0059).
// Identity data: a row is named by its code, for the person, or by the hash of the secret, for
// the command, and never listed. Nothing secret rests here: the secret is a hash, and the token
// is made when the command claims it, outside this package.

/** What a person agreed to, once they did. */
export interface ConnectApproval {
  readonly userId: string;
  readonly label: string;
  /** How many days the token is to be good for; `null` for a token without an end. */
  readonly expiresInDays: number | null;
  readonly at: Date;
}

export interface ConnectRequestRecord {
  readonly id: string;
  readonly code: string;
  /**
   * What the command asks for: a repository, canonical, without a ref or a path; or the packs
   * of the deployment's directory, `/local`, `/local/<owner>` or `/local/<owner>/<name>`.
   */
  readonly address: string;
  /** What the token is to do there: read, or publish, which only a pack of the directory takes. */
  readonly may: PackTokenMay;
  /** What the command calls itself. */
  readonly agent: string;
  /** Where the request came from: the client address, and the place a trusted proxy named. */
  readonly from: ClientPlace;
  /** The `user-agent` the request carried, as the caller cut it. */
  readonly userAgent: string | undefined;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  /** `undefined` while nobody has approved. */
  readonly approval: ConnectApproval | undefined;
}

export interface ConnectRequestInput {
  readonly code: string;
  /** The hash of the secret; the secret itself never reaches this package. */
  readonly secretHash: string;
  readonly address: string;
  /** Read unless said. */
  readonly may?: PackTokenMay | undefined;
  readonly agent: string;
  readonly from?: ClientPlace | undefined;
  /**
   * The network the request is counted for among those that wait: the address it came from, or
   * the network that address is of, in CIDR notation, as the caller counts its clients and as
   * the database reads one. Left out, it is counted for none.
   */
  readonly network?: string | undefined;
  readonly userAgent?: string | undefined;
  readonly expiresAt: Date;
  readonly now: Date;
}

/** How many requests that have not expired are held: in all, and from one network. */
export interface ConnectRequestLimits {
  readonly waiting: number;
  readonly perNetwork: number;
}

/**
 * What storing a request came to: the request, or the bound that left it out, `share` where its
 * network holds as many as one may and `full` where as many wait as are held in all.
 */
export type ConnectRequestOutcome =
  | { readonly status: "made"; readonly request: ConnectRequestRecord }
  | { readonly status: "share" | "full" };

const recordColumns = {
  id: connectRequests.id,
  code: connectRequests.code,
  address: connectRequests.address,
  may: connectRequests.may,
  agent: connectRequests.agent,
  fromAddress: connectRequests.fromAddress,
  fromCountry: connectRequests.fromCountry,
  fromRegion: connectRequests.fromRegion,
  fromCity: connectRequests.fromCity,
  userAgent: connectRequests.userAgent,
  createdAt: connectRequests.createdAt,
  expiresAt: connectRequests.expiresAt,
  approvedBy: connectRequests.approvedBy,
  approvedAt: connectRequests.approvedAt,
  label: connectRequests.label,
  expiresInDays: connectRequests.expiresInDays,
};

type RecordRow = {
  readonly id: string;
  readonly code: string;
  readonly address: string;
  readonly may: PackTokenMay;
  readonly agent: string;
  readonly fromAddress: string | null;
  readonly fromCountry: string | null;
  readonly fromRegion: string | null;
  readonly fromCity: string | null;
  readonly userAgent: string | null;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly approvedBy: string | null;
  readonly approvedAt: Date | null;
  readonly label: string | null;
  readonly expiresInDays: number | null;
};

const toRecord = (row: RecordRow): ConnectRequestRecord => ({
  id: row.id,
  code: row.code,
  address: row.address,
  may: row.may,
  agent: row.agent,
  from: {
    address: row.fromAddress ?? undefined,
    country: row.fromCountry ?? undefined,
    region: row.fromRegion ?? undefined,
    city: row.fromCity ?? undefined,
  },
  userAgent: row.userAgent ?? undefined,
  createdAt: row.createdAt,
  expiresAt: row.expiresAt,
  approval:
    row.approvedBy === null || row.approvedAt === null || row.label === null
      ? undefined
      : {
          userId: row.approvedBy,
          label: row.label,
          expiresInDays: row.expiresInDays,
          at: row.approvedAt,
        },
});

/**
 * Whether a request came from a network, as the database reads addresses: one written with a
 * zone is read without it, and what is no address to the database came from no network.
 */
function cameFrom(network: string): SQL<boolean> {
  const address = sql`split_part(${connectRequests.fromAddress}, '%', 1)`;
  return sql<boolean>`case when pg_input_is_valid(${address}, 'inet') then ${address}::inet <<= ${network}::inet else false end`;
}

/**
 * Stores a request. An unauthenticated route is bounded: with `limits.waiting` requests that have
 * not expired nothing is stored, and neither with `limits.perNetwork` of them from the network
 * this one is counted for, so that no network takes every place (ADR-0202). Nothing that waits
 * is removed for one that comes later. The bounds only keep the table from growing without end,
 * so requests that come at once may pass them by as many as run at once: a lock would have a
 * burst from anyone wait with a connection of the pool each, and the rest of the server with it.
 * A code or a secret hash a live row holds already fails the insert, as the unique keys say.
 */
export async function createConnectRequest(
  database: Database,
  input: ConnectRequestInput,
  limits: ConnectRequestLimits,
): Promise<ConnectRequestOutcome> {
  const { network } = input;
  return drizzleOf(database).transaction(async (tx) => {
    const [waiting] = await tx
      .select({
        count: count(),
        ofNetwork:
          network === undefined
            ? sql<number>`0`
            : sql<number>`(count(*) filter (where ${cameFrom(network)}))::integer`,
      })
      .from(connectRequests)
      .where(gt(connectRequests.expiresAt, input.now));
    // Its own share first: a network that holds it is told so, whatever else waits.
    if (network !== undefined && (waiting?.ofNetwork ?? 0) >= limits.perNetwork) {
      return { status: "share" };
    }
    if ((waiting?.count ?? 0) >= limits.waiting) {
      return { status: "full" };
    }
    const [row] = await tx
      .insert(connectRequests)
      .values({
        code: input.code,
        secretHash: input.secretHash,
        address: input.address,
        may: input.may ?? "read",
        agent: input.agent,
        fromAddress: input.from?.address ?? null,
        fromCountry: input.from?.country ?? null,
        fromRegion: input.from?.region ?? null,
        fromCity: input.from?.city ?? null,
        userAgent: input.userAgent ?? null,
        expiresAt: input.expiresAt,
        createdAt: input.now,
      })
      .returning(recordColumns);
    if (row === undefined) {
      throw new Error("connect request insert returned no row");
    }
    return { status: "made", request: toRecord(row) };
  });
}

/** The request under a code, while it has not expired. */
export async function findConnectRequestByCode(
  database: Database,
  code: string,
  now: Date,
): Promise<ConnectRequestRecord | undefined> {
  const [row] = await drizzleOf(database)
    .select(recordColumns)
    .from(connectRequests)
    .where(and(eq(connectRequests.code, code), gt(connectRequests.expiresAt, now)))
    .limit(1);
  return row === undefined ? undefined : toRecord(row);
}

/** The request a secret names, while it has not expired. */
export async function findConnectRequestBySecret(
  database: Database,
  secretHash: string,
  now: Date,
): Promise<ConnectRequestRecord | undefined> {
  const [row] = await drizzleOf(database)
    .select(recordColumns)
    .from(connectRequests)
    .where(and(eq(connectRequests.secretHash, secretHash), gt(connectRequests.expiresAt, now)))
    .limit(1);
  return row === undefined ? undefined : toRecord(row);
}

/**
 * Records a yes on a request nobody has approved yet. False when there is no such request to
 * approve: unknown, expired, or approved already.
 */
export async function approveConnectRequest(
  database: Database,
  approval: {
    readonly code: string;
    readonly userId: string;
    readonly label: string;
    readonly expiresInDays: number | null;
    readonly now: Date;
  },
): Promise<boolean> {
  const rows = await drizzleOf(database)
    .update(connectRequests)
    .set({
      approvedBy: approval.userId,
      approvedAt: approval.now,
      label: approval.label,
      expiresInDays: approval.expiresInDays,
    })
    .where(
      and(
        eq(connectRequests.code, approval.code),
        gt(connectRequests.expiresAt, approval.now),
        isNull(connectRequests.approvedBy),
      ),
    )
    .returning({ id: connectRequests.id });
  return rows.length > 0;
}

/** Ends a request: a person said no, or a claim could not be met. True when there was one. */
export async function deleteConnectRequest(database: Database, id: string): Promise<boolean> {
  const rows = await drizzleOf(database)
    .delete(connectRequests)
    .where(eq(connectRequests.id, id))
    .returning({ id: connectRequests.id });
  return rows.length > 0;
}

/**
 * Takes an approved request out of the table by its secret, so that it is claimed exactly once:
 * whoever presents the secret second finds nothing. `undefined` for a secret that names no
 * approved request that has not expired.
 */
export async function takeApprovedConnectRequest(
  database: Database,
  secretHash: string,
  now: Date,
): Promise<ConnectRequestRecord | undefined> {
  const [row] = await drizzleOf(database)
    .delete(connectRequests)
    .where(
      and(
        eq(connectRequests.secretHash, secretHash),
        gt(connectRequests.expiresAt, now),
        isNotNull(connectRequests.approvedBy),
      ),
    )
    .returning(recordColumns);
  return row === undefined ? undefined : toRecord(row);
}

export async function deleteExpiredConnectRequests(database: Database, now: Date): Promise<number> {
  const rows = await drizzleOf(database)
    .delete(connectRequests)
    .where(lte(connectRequests.expiresAt, now))
    .returning({ id: connectRequests.id });
  return rows.length;
}
