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
  /**
   * Which bodies an index names. Whoever removes the bodies nothing names any more takes it once
   * its entries are gone, so that of two that removed the last two entries of a body the second
   * finds it named by nothing; whoever writes an index shares it with the others that write one,
   * once its entries are written, and then looks whether their bodies are there.
   */
  bodies: 5_434_005,
  /** Making room for new indexes where the installation holds as much as it may. */
  indexRoom: 5_434_006,
} as const;

/**
 * Makes the transactions that count or look at one thing of the whole installation, and then
 * write by what they saw, wait for each other: each sees what the one before it committed. For
 * what one at a time does; what a request from nobody inserts takes {@link tryLockInstallation},
 * or a burst of it would take the pool from everyone else.
 */
export async function lockInstallation(
  tx: Pick<Drizzle, "execute">,
  bound: "localAccounts" | "packTokens" | "bodies",
): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${LOCK_KEYS[bound]})`);
}

/**
 * Takes the lock of a bound where no transaction holds it, and says whether it did: for work
 * that one transaction does for all of them, and that nobody waits for.
 */
export async function tryLockInstallation(
  tx: Pick<Drizzle, "execute">,
  bound: "oauthClients" | "indexRoom",
): Promise<boolean> {
  const { rows } = await tx.execute<{ taken: boolean }>(
    sql`select pg_try_advisory_xact_lock(${LOCK_KEYS[bound]}) as taken`,
  );
  return rows[0]?.taken === true;
}

/**
 * How long {@link shareInstallation} waits, in place of the few seconds any other lock is waited
 * for: a removal of many bodies takes longer than those on a small machine, and whoever gives up
 * on it throws away an index that was all but written.
 */
const SHARE_WAIT_MS = 30_000;

/**
 * Waits for those that hold {@link lockInstallation} of it, and keeps them out: never each other.
 * For the end of a transaction, whose statements from here on may each take that long.
 */
export async function shareInstallation(
  tx: Pick<Drizzle, "execute">,
  bound: "bodies",
): Promise<void> {
  const wait = String(SHARE_WAIT_MS);
  await tx.execute(
    sql`select set_config('lock_timeout', ${wait}, true), set_config('statement_timeout', ${wait}, true)`,
  );
  await tx.execute(sql`select pg_advisory_xact_lock_shared(${LOCK_KEYS[bound]})`);
}

/** Makes the transactions that insert under a bound of one user wait for each other. */
export async function lockUser(tx: Pick<Drizzle, "select">, userId: string): Promise<void> {
  await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("no key update");
}
