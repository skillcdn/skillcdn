import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { createTestDatabase } from "@skillcdn/db/testing";

// A deployment as whoever runs one starts it: the server's own process, configured by its
// environment alone, with the pages as they are built, over a database and a directory of packs
// that are nobody else's. Nothing of either app is imported.

const { resolve } = createRequire(import.meta.url);
const SERVER = join(dirname(resolve("@skillcdn/server/package.json")), "dist", "main.js");
const PAGES = join(dirname(resolve("@skillcdn/web/package.json")), "dist");

/** How long a server may take to answer that it is ready, on a machine busy with a whole check. */
const READY_MS = 120_000;

/** The operator's token of every deployment here: a made-up one, good for this machine alone. */
export const OPERATOR_TOKEN = "o".repeat(32);

/** The files of a pack by their paths, and the packs by their addresses' last two segments. */
export type Packs = Readonly<Record<string, Readonly<Record<string, string>>>>;

export interface Deployment {
  /** Where people use it: `http://127.0.0.1:<port>`. */
  readonly origin: string;
  /** Ends the process and removes what was made for it. */
  stop(): Promise<void>;
}

/** A port of this machine that nothing listens on. */
async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, "close");
  return port;
}

/** A role of the server, which says what goes wrong with it where the tests do. */
function start(role: "migrate" | "api", environment: Record<string, string>): ChildProcess {
  return spawn(process.execPath, [SERVER, role], {
    env: environment,
    stdio: ["ignore", "inherit", "inherit"],
  });
}

async function ready(server: ChildProcess, origin: string): Promise<void> {
  const until = Date.now() + READY_MS;
  while (server.exitCode === null && Date.now() < until) {
    const answer = await fetch(`${origin}/readyz`).catch(() => undefined);
    if (answer?.ok === true) {
      return;
    }
    await delay(50);
  }
  throw new Error(
    server.exitCode === null
      ? `the server was not ready within ${READY_MS / 1000} seconds`
      : `the server ended with ${server.exitCode} before it was ready`,
  );
}

/**
 * Starts a deployment that serves `packs` from a directory of its own, with whatever else
 * `settings` says of how people sign in. The database is made on the server `databaseUrl` names.
 */
export async function deploy(
  databaseUrl: string,
  packs: Packs,
  settings: Readonly<Record<string, string>>,
): Promise<Deployment> {
  const undo: (() => unknown)[] = [];
  const stop = async () => {
    for (const step of undo.splice(0).reverse()) {
      await step();
    }
  };
  try {
    const database = await createTestDatabase(databaseUrl);
    undo.push(() => database.drop());
    const directory = mkdtempSync(join(tmpdir(), "skillcdn-browser-"));
    undo.push(() => rmSync(directory, { recursive: true, force: true }));
    for (const [pack, files] of Object.entries(packs)) {
      for (const [path, text] of Object.entries(files)) {
        const file = join(directory, pack, path);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, text);
      }
    }

    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const environment = {
      LOG_LEVEL: "warn",
      HOST: "127.0.0.1",
      PORT: String(port),
      PUBLIC_URL: origin,
      DATABASE_URL: database.connectionString,
      WEB_ROOT: PAGES,
      PACKS_DIR: directory,
      ADMIN_TOKEN: OPERATOR_TOKEN,
      AUTH_SECRET: "s".repeat(32),
      // Every test signs in from this one address.
      RATE_LIMITS: "off",
      ...settings,
    };
    const [code] = await once(start("migrate", environment), "exit");
    if (code !== 0) {
      throw new Error(`migrate ended with ${code}`);
    }
    const server = start("api", environment);
    const ended = once(server, "exit");
    const kill = () => server.kill();
    process.once("exit", kill);
    undo.push(async () => {
      process.off("exit", kill);
      kill();
      await ended;
    });
    await ready(server, origin);
    return { origin, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
