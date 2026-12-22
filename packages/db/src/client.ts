import { DrizzleQueryError } from "drizzle-orm/errors";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.js";

export type Drizzle = NodePgDatabase<typeof schema>;

export interface DatabaseOptions {
  /** Passed in by the caller. This package never reads the environment. */
  readonly connectionString: string;
  readonly maxConnections?: number;
  /** Shows up in `pg_stat_activity`. */
  readonly applicationName?: string;
  readonly statementTimeoutMs?: number;
}

/**
 * An open connection pool. Deliberately opaque: other workspaces hold it and pass it to the
 * functions this package exports; they never see the ORM or SQL.
 */
export interface Database {
  /** True when a query reaches the server. Never throws. */
  ping(): Promise<boolean>;
  /** Waits for checked-out connections to come back, then closes the pool. */
  close(): Promise<void>;
}

const handles = new WeakMap<Database, { readonly orm: Drizzle; readonly pool: Pool }>();

export function createDatabase(options: DatabaseOptions): Database {
  const pool = new Pool({
    connectionString: options.connectionString,
    max: options.maxConnections ?? 10,
    application_name: options.applicationName ?? "skillcdn",
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30_000,
    statement_timeout: options.statementTimeoutMs ?? 15_000,
    lock_timeout: 5000,
    idle_in_transaction_session_timeout: 30_000,
  });
  // An idle client that loses its connection emits "error"; without a listener that is fatal.
  // The pool replaces the client on its own, so there is nothing to do here.
  pool.on("error", () => {});

  const database: Database = Object.freeze({
    ping: async () => {
      try {
        await pool.query("select 1");
        return true;
      } catch {
        return false;
      }
    },
    close: () => pool.end(),
  });
  handles.set(database, { orm: drizzle({ client: pool, schema, casing: "snake_case" }), pool });
  return database;
}

/**
 * The statement of an error that a function of this package threw because a statement failed, or
 * nothing for any other error. The error's message, and its `params`, carry the values the
 * statement ran with as well (a search's words, a path, a file's text), and its `cause` is what
 * the database said. Whoever writes such an error down keeps the statement and the cause, and
 * leaves the values where they are.
 */
export function failedStatementOf(error: unknown): string | undefined {
  return error instanceof DrizzleQueryError ? error.query : undefined;
}

function handleOf(database: Database): { readonly orm: Drizzle; readonly pool: Pool } {
  const handle = handles.get(database);
  if (handle === undefined) {
    throw new TypeError("not a Database created by createDatabase");
  }
  return handle;
}

/** For this package only: the ORM behind a {@link Database}. Not exported from the entry point. */
export function drizzleOf(database: Database): Drizzle {
  return handleOf(database).orm;
}

/** For this package only: the pool behind a {@link Database}, for a library that runs its own SQL on it. */
export function poolOf(database: Database): Pool {
  return handleOf(database).pool;
}
