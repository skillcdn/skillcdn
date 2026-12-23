import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AUTH_ROUTES, REST_ROUTES } from "@skillcdn/core";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { createGitHubEvents } from "@skillcdn/github";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MANAGE_PREFIX } from "./http/manage.js";
import { ADMIN, account, fresh, operatorHeaders } from "./testing/accounts.js";
import { createFixtureLogin } from "./testing/fixture-login.js";
import { createHarness, type Harness, type HarnessOptions } from "./testing/harness.js";

// What a route takes of a body: a few short fields, or a document of an operator, and no more, so
// that nobody has the server hold what it would not read. Each route says its own bound, and each
// that no other file asks is asked here. The routes that take a method with a body and bound
// none, since they read none, are named as well: a new route that forgets its bound is not among
// them, and fails here.

let testDatabase: TestDatabase;
const packsRoot = mkdtempSync(join(tmpdir(), "skillcdn-body-limits-"));

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});

afterAll(async () => {
  await testDatabase?.drop();
  rmSync(packsRoot, { recursive: true, force: true });
});

const ID = "00000000-0000-4000-8000-000000000000";
const KIB = 1024;

type Bounds = readonly (readonly [bytes: number, routes: readonly string[]])[];

/** What the routes of each deployment take, and those of its routes that read no body. */
const DEPLOYMENTS: readonly [string, HarnessOptions, Bounds, readonly string[]][] = [
  [
    "people of a git host sign in",
    { login: createFixtureLogin(), events: createGitHubEvents({ secret: "a secret of the app" }) },
    [
      [
        64 * KIB,
        [
          `POST ${REST_ROUTES.me}/auto-connect`,
          `PATCH ${REST_ROUTES.me}/auto-connect/${ID}`,
          `POST ${REST_ROUTES.me}/auto-connect/${ID}/issuers`,
          `POST ${REST_ROUTES.connect}`,
          `POST ${REST_ROUTES.connect}/ABCD-EFGH/decision`,
          `POST ${REST_ROUTES.connect}/claim`,
          `POST ${REST_ROUTES.decision}`,
          "POST /oauth/token",
          "POST /oauth/register",
          "POST /oauth/revoke",
          "PUT /oauth/trusted-issuer",
        ],
      ],
    ],
    [`POST ${REST_ROUTES.me}/index/*`, `POST ${AUTH_ROUTES.logout}`],
  ],
  [
    "the installation keeps accounts",
    {
      localAccounts: true,
      packsRoot,
      packsAccess: "token",
      packsPublish: {},
      adminToken: ADMIN,
    },
    [
      [
        16 * KIB,
        [
          `POST ${AUTH_ROUTES.localPassword}`,
          `POST ${REST_ROUTES.connect}`,
          `POST ${REST_ROUTES.connect}/ABCD-EFGH/decision`,
          `POST ${REST_ROUTES.connect}/claim`,
          "POST /admin/v1/accounts",
          `PATCH /admin/v1/accounts/${ID}`,
          `POST /admin/v1/accounts/${ID}/grants`,
          "POST /admin/v1/pack-tokens",
          "PUT /admin/v1/packs/local/acme/visibility",
          "PUT /admin/v1/packs/local/acme/tools/visibility",
        ],
      ],
      [256 * KIB, ["PUT /admin/v1/organizations/acme", "PUT /admin/v1/images/gh/acme"]],
      [1024 * KIB, ["PUT /admin/v1/legal/terms"]],
    ],
    [
      `POST ${AUTH_ROUTES.logout}`,
      "POST /admin/v1/accounts/:id/disable",
      "POST /admin/v1/accounts/:id/enable",
      "POST /admin/v1/accounts/:id/password",
      "POST /admin/v1/embeddings/index/*",
      "POST /admin/v1/packs/local/:owner/:name/versions/:version/restore",
      "POST /admin/v1/purge/*",
      "PUT /admin/v1/repositories/:kind/*",
      // A pack is unpacked as it arrives, within bounds of its own (publishing.int.test.ts).
      `PUT ${REST_ROUTES.packs}/local/:owner/:name`,
    ],
  ],
];

/** The methods that come with a body: a DELETE names all it does in its path. */
const WITH_A_BODY = new Set(["POST", "PUT", "PATCH"]);

/** The session of someone who may do whatever a session lets a person do there. */
const someone = async (h: Harness, { login }: HarnessOptions): Promise<string> =>
  login === undefined
    ? (await account(h, fresh("someone"), { role: "admin" })).cookie
    : h.signIn("alice");

describe("a body larger than a route takes", () => {
  it.each(DEPLOYMENTS)("is refused for its size where %s", async (_, options, bounds) => {
    const h = createHarness(testDatabase, options);
    const answered = async (route: string, bytes: number) => {
      const [method = "", path = ""] = route.split(" ");
      const body = "x".repeat(bytes);
      return (await h.request(path, { method, headers: operatorHeaders, body })).status;
    };
    for (const [limit, routes] of bounds) {
      for (const route of routes) {
        expect(await answered(route, limit + 1), route).toBe(413);
        // What is refused at the bound itself is refused for another reason.
        expect([400, 401, 403], route).toContain(await answered(route, limit));
      }
    }
  });

  it.each(DEPLOYMENTS)(
    "is refused by every route that reads one where %s",
    async (_, options, _bounds, readNothing) => {
      const h = createHarness(testDatabase, options);
      const unbounded: string[] = [];
      // The operations given to an administrator are the operator's, registered a second time.
      const routes = h.app.routes.filter(
        ({ method, path }) => WITH_A_BODY.has(method) && !path.startsWith(`${MANAGE_PREFIX}/`),
      );
      for (const route of new Set(routes.map(({ method, path }) => `${method} ${path}`))) {
        const [method = "", path = ""] = route.split(" ");
        // By the length it names: larger than any route takes, and nobody has to send it.
        const answered = async (session: Record<string, string>) =>
          (
            await h.request(path.replace(/:[^/]+/g, ID).replace("*", "gh/acme/none"), {
              method,
              headers: {
                ...operatorHeaders,
                ...session,
                "content-length": String(Number.MAX_SAFE_INTEGER),
              },
              body: "x",
            })
          ).status;
        let status = await answered({});
        if (status === 401 || status === 403) {
          // Behind a door that asks for a session, where the bound comes after it.
          status = await answered({ origin: h.origin, cookie: await someone(h, options) });
        }
        if (status !== 413) {
          unbounded.push(route);
        }
      }
      expect(unbounded.sort()).toEqual([...readNothing].sort());
    },
  );
});
