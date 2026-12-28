import { eq, sql } from "drizzle-orm";
import type { Drizzle } from "./client.js";
import { users } from "./schema.js";

// What makes changes wait for each other where no row they write would: two that each count what
// is there and then insert would count each other out, and pass a bound together. The lock is
// taken before the count and let go with the transaction. Whoever waits for one holds a
// connection of the pool meanwhile, so what anyone may ask for at once waits for none.

/** The keys of the advisory locks of this package: any numbers, no two of them the same. */
export const LOCK_KEYS = {
  /** Migration runs that start at the same time. */
  migration: 5_434_001,
  /** What is inserted under a bound of the whole installation, which no row stands for. */
  localAccounts: 5_434_002,
  packTokens: 5_434_003,
  oauthClients: 5_434_004,
} as const;

/**
 * Makes the transactions that insert under one bound of the installation wait for each other. For
 * what somebody who is let in does, one at a time: what a request from nobody inserts takes
 * {@link tryLockInstallation}, or a burst of it would take the pool from everyone else.
 */
export async function lockInstallation(
  tx: Pick<Drizzle, "execute">,
  bound: "localAccounts" | "packTokens",
): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${LOCK_KEYS[bound]})`);
}

/**
 * Takes the lock of a bound where no transaction holds it, and says whether it did: for work
 * that one transaction does for all of them, and that nobody waits for.
 */
export async function tryLockInstallation(
  tx: Pick<Drizzle, "execute">,
  bound: "oauthClients",
): Promise<boolean> {
  const { rows } = await tx.execute<{ taken: boolean }>(
    sql`select pg_try_advisory_xact_lock(${LOCK_KEYS[bound]}) as taken`,
  );
  return rows[0]?.taken === true;
}

/** Makes the transactions that insert under a bound of one user wait for each other. */
export async function lockUser(tx: Pick<Drizzle, "select">, userId: string): Promise<void> {
  await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("no key update");
}
