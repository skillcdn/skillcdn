import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { listLocalRepositories } from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../config/config.js";
import { packFiles, writePack, writtenDown } from "../testing/local-packs.js";
import { recordingLogger } from "../testing/logs.js";
import { startApi } from "./api.js";

// How the api role starts and ends (docs/architecture/runtime.md), over real connections: every
// rollout stops a process that is answering someone.

const CUT_OFF = "grace period over; closing open connections";

let testDatabase: TestDatabase;
/** A git host that has been asked, and answers that there is nothing once it is let go. */
let gitHost: Server;
let asked: PromiseWithResolvers<void>;
let held: PromiseWithResolvers<void>;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  gitHost = createServer((_request, response) => {
    asked.resolve();
    void held.promise.then(() => response.writeHead(404).end("{}"));
  }).listen(0, "127.0.0.1");
  await once(gitHost, "listening");
});
beforeEach(() => {
  asked = Promise.withResolvers();
  held = Promise.withResolvers();
});
afterAll(async () => {
  gitHost?.closeAllConnections();
  gitHost?.close();
  await testDatabase?.drop();
});

const portOf = (server: Server): number => {
  const address = server.address();
  return typeof address === "object" && address !== null ? address.port : 0;
};

/** Starts the role over that git host, at a port the system picks. */
async function started(settings: Readonly<Record<string, string>> = {}) {
  const { logger, lines } = recordingLogger();
  const config = loadConfig(
    {
      DATABASE_URL: testDatabase.connectionString,
      HOST: "127.0.0.1",
      GITHUB_API_URL: `http://127.0.0.1:${portOf(gitHost)}`,
      USAGE_STATS: "false",
      ...settings,
    },
    () => {
      throw new Error("no file expected");
    },
  );
  const api = await startApi({ ...config, http: { ...config.http, port: 0 } }, logger);
  return { api, lines };
}

/** The role with a request to it that waits for the git host, for a name it has not asked about. */
async function answering(repo: string, graceSeconds: number) {
  const { api, lines } = await started({ SHUTDOWN_GRACE_SECONDS: String(graceSeconds) });
  const origin = `http://127.0.0.1:${api.ports.main}`;
  // Over a connection the client would keep, as a proxy in front does.
  const waiting = fetch(`${origin}/api/v1/mounts/gh/acme/${repo}`);
  // Whatever becomes of it, a test looks at it only once the role has ended.
  waiting.catch(() => {});
  await asked.promise;
  return { api, origin, waiting, lines };
}

describe("the api role with a setting that only it can check", () => {
  it("does not start, and says which setting it is, as for one the configuration refuses", async () => {
    // A file: nothing is under it to be served, and nothing can be written there.
    const file = fileURLToPath(import.meta.url);
    const signIn = {
      LOCAL_ACCOUNTS: "true",
      AUTH_SECRET: "a secret for tests, long enough to be one",
      PUBLIC_URL: "https://skills.example",
    };
    const publish = { PACKS_DIR: file, PACKS_PUBLISH: "on", ADMIN_TOKEN: "a".repeat(40) };
    for (const [settings, named] of [
      [{ WEB_ROOT: file }, /WEB_ROOT: /],
      [signIn, /WEB_ROOT: required for signing in/],
      [publish, /PACKS_PUBLISH: the directory of PACKS_DIR cannot be written/],
    ] as const) {
      const start = started(settings);
      await expect(start).rejects.toBeInstanceOf(ConfigError);
      await expect(start).rejects.toThrow(named);
    }
  });
});

describe("the api role over a directory of packs", () => {
  it("starts with nothing kept of a pack the directory lists no folder of (ADR-0198)", async () => {
    const root = mkdtempSync(join(tmpdir(), "skillcdn-api-role-"));
    try {
      writePack(root, "quay", "almanac", packFiles("Almanac"));
      await writtenDown(testDatabase.database, "quay", "almanac");
      await writtenDown(testDatabase.database, "QUAY", "almanac");
      const { api } = await started({ PACKS_DIR: root });
      try {
        const rows = await listLocalRepositories(testDatabase.database);
        expect(rows.map((row) => `${row.owner}/${row.name}`)).toEqual(["quay/almanac"]);
      } finally {
        await api.shutdown("SIGTERM");
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("the api role, told to stop while it answers", () => {
  it("takes nothing new, and ends once the answer it was at is out", async () => {
    const { api, origin, waiting, lines } = await answering("finished", 20);
    const stopped = api.shutdown("SIGTERM");
    await expect(fetch(`${origin}/healthz`)).rejects.toThrow();
    expect(lines.at(-1)?.msg).toBe("shutting down");
    held.resolve();
    // The answer is whole: the database it needs to write down what it found was still open.
    const answer = await waiting;
    expect(answer.status).toBe(404);
    expect(await answer.json()).toMatchObject({ error: { code: "mount.repo_not_found" } });
    // And the last over its connection, which would bring the next request here otherwise.
    expect(answer.headers.get("connection")).toBe("close");
    await stopped;
    expect(lines.at(-1)?.msg).toBe("shutdown complete");
    expect(lines.map((line) => line.msg)).not.toContain(CUT_OFF);
  });

  it("waits for an answer no longer than its grace", async () => {
    const { api, waiting, lines } = await answering("cut-off", 1);
    await api.shutdown("SIGTERM");
    await expect(waiting).rejects.toThrow();
    expect(lines.map((line) => line.msg)).toContain(CUT_OFF);
    expect(lines.at(-1)?.msg).toBe("shutdown complete");
    held.resolve();
  });
});
