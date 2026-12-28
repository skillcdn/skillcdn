import { randomBytes } from "node:crypto";
import { HEAD_SECTION } from "@skillcdn/core";
import { eq } from "drizzle-orm";
import { Client } from "pg";
import { createDatabase, type Database, drizzleOf, poolOf } from "./client.js";
import { migrateDatabase } from "./migrate.js";
import { HEAD_PART } from "./queries/vectors.js";
import {
  connectRequests,
  partVectors,
  sectionHalves,
  sectionVectors,
  snapshots,
} from "./schema.js";

// Support for integration tests, here and in other workspaces: `@skillcdn/db/testing`.

export {
  type HubQuestion,
  type HubStatementReading,
  readHubStatements,
} from "./queries/hub.js";

/** Where `deploy/compose.dev.yaml` listens. Tests use it unless TEST_DATABASE_URL says otherwise. */
export const DEV_DATABASE_URL = "postgres://skillcdn:skillcdn-dev-only@127.0.0.1:5432/skillcdn";

export interface TestDatabase {
  readonly database: Database;
  readonly connectionString: string;
  /** What the database had to say while it was migrated from nothing. */
  readonly notices: readonly string[];
  /** Closes the pool and drops the database. */
  drop(): Promise<void>;
}

/**
 * How many test databases are migrated at once, over every process that tests against a server.
 * A database is migrated in one transaction, which holds near a thousand locks at its end, and a
 * server has room for some 6,400 with its defaults: the test files of two packages that begin
 * together ran it out of them ("out of shared memory").
 */
const MIGRATED_AT_ONCE = 4;
/** The first half of the advisory locks that count them, in the database `adminUrl` names. */
const MIGRATING_TESTS = 5_434_100;

/**
 * Creates a database of its own for one test file and migrates it with the real migrations, so
 * files run in parallel without seeing each other. `adminUrl` needs the right to create databases.
 */
export async function createTestDatabase(adminUrl: string): Promise<TestDatabase> {
  const name = `skillcdn_test_${randomBytes(6).toString("hex")}`;
  const admin = new Client({ connectionString: adminUrl });
  try {
    await admin.connect();
  } catch (error) {
    throw new Error(
      "integration tests need PostgreSQL: run `docker compose -f deploy/compose.dev.yaml up -d`, or point TEST_DATABASE_URL at a server",
      { cause: error },
    );
  }
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const connectionString = url.href;
  let notices: readonly string[];
  try {
    // Identifiers cannot be bound as parameters; escaping is the supported way to pass one.
    await admin.query(`create database ${admin.escapeIdentifier(name)}`);
    await admin.query("select pg_advisory_lock($1, pg_backend_pid() % $2)", [
      MIGRATING_TESTS,
      MIGRATED_AT_ONCE,
    ]);
    ({ notices } = await migrateDatabase(connectionString));
  } finally {
    // Closing the session releases the advisory lock.
    await admin.end();
  }

  const database = createDatabase({ connectionString, maxConnections: 4 });

  return {
    database,
    connectionString,
    notices,
    drop: async () => {
      await database.close();
      const cleanup = new Client({ connectionString: adminUrl });
      await cleanup.connect();
      try {
        await cleanup.query(
          `drop database if exists ${cleanup.escapeIdentifier(name)} with (force)`,
        );
      } finally {
        await cleanup.end();
      }
    },
  };
}

/**
 * For a test of a statement that runs out of its time: keeps every statement that reads the
 * entries, or their copy for the search across packs (ADR-0104), waiting, until the function it
 * answers with is called. The test lets go within the time a transaction may stay idle.
 */
export async function holdIndexEntries(database: Database): Promise<() => Promise<void>> {
  const client = await poolOf(database).connect();
  try {
    await client.query("begin");
    await client.query(
      "lock table index_entries, hub_snapshots, hub_entries in access exclusive mode",
    );
  } catch (error) {
    client.release(true);
    throw error;
  }
  return async () => {
    try {
      await client.query("rollback");
    } finally {
      client.release();
    }
  };
}

/** The removal of an index that is under way, in the hands of a test. */
export interface HeldRemoval {
  /** Whether another statement waits for its end. */
  waitedFor(): Promise<boolean>;
  /** Ends it: the index is gone. */
  finish(): Promise<void>;
}

/**
 * For a test of a read that meets the removal of what it reads (ADR-0199): removes the index of a
 * commit in a transaction that is not over until the test ends it, so that whoever looks the
 * index up finds it still and whoever writes to its row waits. The test ends it within the time a
 * transaction may stay idle.
 */
export async function holdRemoval(database: Database, commitSha: string): Promise<HeldRemoval> {
  const client = await poolOf(database).connect();
  try {
    await client.query("begin");
    await client.query("delete from snapshots where commit_sha = $1", [commitSha]);
  } catch (error) {
    client.release(true);
    throw error;
  }
  return {
    async waitedFor() {
      const { rows } = await poolOf(database).query(
        "select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'",
      );
      return rows.length > 0;
    },
    async finish() {
      try {
        await client.query("commit");
      } finally {
        client.release();
      }
    },
  };
}

/**
 * For a test of how many commands may wait to be let in (ADR-0059): `count` of them that began
 * at `now`, from `fromAddress` where one is given and from nowhere known otherwise, stored by
 * one statement. Begun one by one they would queue for the connections of the pool, for longer
 * than one is waited for where the machine is busy.
 */
export async function fillConnectRequests(
  database: Database,
  count: number,
  {
    now,
    expiresAt,
    fromAddress,
  }: { readonly now: Date; readonly expiresAt: Date; readonly fromAddress?: string },
): Promise<void> {
  await drizzleOf(database)
    .insert(connectRequests)
    .values(
      Array.from({ length: count }, (_, at) => ({
        code: `FULL-${at}`,
        secretHash: `full-${at}`,
        address: "/gh/acme/skills",
        agent: "An agent",
        fromAddress: fromAddress ?? null,
        expiresAt,
        createdAt: now,
      })),
    );
}

/**
 * For a test of the sweep that makes them (ADR-0092): leaves the database as one is on the day
 * it is given the table of the part vectors, with the vectors of the sections and none of the
 * parts, nor of the sections at half precision that came after them. Says how many parts went.
 */
export async function dropPartVectors(database: Database): Promise<number> {
  const db = drizzleOf(database);
  const removed = await db.delete(partVectors).returning({ part: partVectors.part });
  await db.delete(sectionHalves);
  return removed.length;
}

/**
 * For a test of the sweep that makes them (ADR-0103): leaves the database as one is on the day
 * it is given the table of the sections at half precision, with the vectors of the sections and
 * of their parts and none of these. Says how many rows went.
 */
export async function dropSectionHalves(database: Database): Promise<number> {
  const removed = await drizzleOf(database)
    .delete(sectionHalves)
    .returning({ section: sectionHalves.section });
  return removed.length;
}

/**
 * For a test of the sweep that gives them (ADR-0094): leaves the database as one is on the day
 * a skill is given a head, with the vectors of the sections of its skills and no head. Says how
 * many heads went; the parts they were, and their copies at half precision, go with them.
 */
export async function dropHeadVectors(database: Database): Promise<number> {
  const db = drizzleOf(database);
  const removed = await db
    .delete(sectionVectors)
    .where(eq(sectionVectors.section, HEAD_SECTION))
    .returning({ blobSha: sectionVectors.blobSha });
  await db.delete(partVectors).where(eq(partVectors.part, HEAD_PART));
  await db.delete(sectionHalves).where(eq(sectionHalves.section, HEAD_SECTION));
  return removed.length;
}

/**
 * For a test of a rebuild (ADR-0068): marks the index of a commit as written under `version` of
 * the reading rules, which is how a deployment finds its indexes after the rules have changed.
 */
export async function markIndexVersion(
  database: Database,
  commitSha: string,
  version: number,
): Promise<void> {
  await drizzleOf(database)
    .update(snapshots)
    .set({ indexVersion: version })
    .where(eq(snapshots.commitSha, commitSha));
}
