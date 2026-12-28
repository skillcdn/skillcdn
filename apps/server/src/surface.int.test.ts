import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { createGitHubEvents } from "@skillcdn/github";
import type { Hono } from "hono";
import { afterAll, beforeAll, describe, it } from "vitest";
import type { AppEnv } from "./http/request-context.js";
import { createFixtureLogin } from "./testing/fixture-login.js";
import { createHarness } from "./testing/harness.js";
import { expectRecorded } from "./testing/surface.js";

// The routes a deployment answers, read from its router as it is composed, and compared with
// their record in `surface/`: part of the surface a release may not break without saying so
// (docs/specs/stability.md). A deployment registers what its settings call for, so the record is
// of two that between them register every route: one of a git host, where people sign in at
// the host, and one of its own directory, which keeps its own accounts, takes published packs
// and answers the admin API on a port of its own.

let testDatabase: TestDatabase;
let root: string;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  root = mkdtempSync(join(tmpdir(), "skillcdn-surface-"));
});
afterAll(async () => {
  rmSync(root, { recursive: true, force: true });
  await testDatabase?.drop();
});

const ADMIN = "a".repeat(40);

describe("the routes of a deployment", () => {
  it("registers the routes that are recorded", async () => {
    const hosted = createHarness(testDatabase, {
      login: createFixtureLogin(),
      events: createGitHubEvents({ secret: "s".repeat(40) }),
      adminToken: ADMIN,
      openaiAppsChallenge: "t".repeat(20),
      securityContact: { contacts: ["mailto:security@example.com"], policy: undefined },
    });
    const closed = createHarness(testDatabase, {
      gitHosts: "none",
      localAccounts: true,
      packsRoot: root,
      packsPublish: {},
      adminToken: ADMIN,
      adminPort: 11187,
    });
    const apps: readonly (readonly [string, Hono<AppEnv> | undefined])[] = [
      ["git-host", hosted.app],
      ["directory", closed.app],
      ["admin-port", closed.operator],
    ];
    // Every method and path the routers hold, with the apps that hold it. One that every
    // handler passes on from is a middleware, or leaves some requests to a later route.
    const routes = new Map<string, { readonly apps: Set<string>; passesOn: boolean }>();
    for (const [name, app] of apps) {
      for (const route of app?.routes ?? []) {
        const key = `${route.path} ${route.method}`;
        const known = routes.get(key) ?? { apps: new Set<string>(), passesOn: true };
        known.apps.add(name);
        known.passesOn &&= route.handler.length > 1;
        routes.set(key, known);
      }
    }
    const lines = [...routes.keys()].sort().map((key) => {
      const route = routes.get(key);
      const [path, method] = key.split(" ");
      const where = apps.flatMap(([name]) => (route?.apps.has(name) === true ? [name] : []));
      return `${method} ${path}${route?.passesOn === true ? " (passes on)" : ""}: ${where.join(", ")}`;
    });
    await expectRecorded(
      "routes",
      [
        "The routes of a deployment, as its router holds them: the method, the path, and which",
        "of three apps registers it. `git-host` serves a git host, and people sign in at the",
        "host; `directory` serves its own directory of packs, keeps its own accounts and takes",
        "published packs; `admin-port` is the admin API of the second, on a port of its own.",
        "A line marked `passes on` is a middleware over the paths it names, or a handler that",
        "leaves some requests to a later route: `ALL /` answers MCP at the root. `/gh/*` and",
        "`/local/*` are the addresses, answered over MCP. The pages of a web build are not",
        "listed. The parameters and bodies of a route are in packages/serve/surface and",
        "packages/core/surface; what a route asks of its caller, its handler says.",
      ],
      lines,
    );
  });
});
