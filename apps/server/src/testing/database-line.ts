import { once } from "node:events";
import { connect, createServer, type Server, type Socket } from "node:net";
import { createDatabase, type Database } from "@skillcdn/db";
import type { TestDatabase } from "@skillcdn/db/testing";

// Test support: a test's database behind a line that can be cut, for what a deployment does
// while its database cannot be reached and once it is back.

export interface DatabaseLine {
  /** The same database as the test's own, over a pool of its own that goes through the line. */
  readonly database: Database;
  /** Ends every connection and takes no new one, as a database that went away does. */
  cut(): Promise<void>;
  restore(): Promise<void>;
  /** Closes the pool and the line. */
  close(): Promise<void>;
}

export async function databaseLine(testDatabase: TestDatabase): Promise<DatabaseLine> {
  const there = new URL(testDatabase.connectionString);
  const open = new Set<Socket>();
  const server: Server = createServer((near) => {
    const far = connect(Number(there.port || 5432), there.hostname);
    for (const [socket, other] of [
      [near, far],
      [far, near],
    ] as const) {
      open.add(socket);
      socket.on("error", () => {});
      socket.on("close", () => {
        open.delete(socket);
        other.destroy();
      });
      socket.pipe(other);
    }
  });
  const listen = async (port: number): Promise<number> => {
    server.listen(port, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("the line has no port");
    }
    return address.port;
  };
  const cut = async (): Promise<void> => {
    if (!server.listening) {
      return;
    }
    const closed = once(server, "close");
    server.close();
    for (const socket of open) {
      socket.destroy();
    }
    await closed;
  };
  const port = await listen(0);
  const here = new URL(testDatabase.connectionString);
  here.hostname = "127.0.0.1";
  here.port = String(port);
  const database = createDatabase({ connectionString: here.href, maxConnections: 4 });
  return {
    database,
    cut,
    restore: async () => {
      await listen(port);
    },
    close: async () => {
      await database.close();
      await cut();
    },
  };
}
