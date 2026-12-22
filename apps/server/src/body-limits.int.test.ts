import { AUTH_ROUTES, REST_ROUTES } from "@skillcdn/core";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN, operatorHeaders } from "./testing/accounts.js";
import { createFixtureLogin } from "./testing/fixture-login.js";
import { createHarness, type HarnessOptions } from "./testing/harness.js";

// What a route takes of a body: a few short fields, or a document of an operator, and no more, so
// that nobody has the server hold what it would not read. Each route says its own bound, and each
// that no other file asks is asked here.

let testDatabase: TestDatabase;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});

afterAll(async () => {
  await testDatabase?.drop();
});

const ID = "00000000-0000-4000-8000-000000000000";
const KIB = 1024;

type Bounds = readonly (readonly [bytes: number, routes: readonly string[]])[];

const DEPLOYMENTS: readonly [string, HarnessOptions, Bounds][] = [
  [
    "people of a git host sign in",
    { login: createFixtureLogin() },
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
  ],
  [
    "the installation keeps accounts",
    { localAccounts: true, packsRoot: ".", packsAccess: "token", adminToken: ADMIN },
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
        ],
      ],
      [256 * KIB, ["PUT /admin/v1/organizations/acme", "PUT /admin/v1/images/gh/acme"]],
      [1024 * KIB, ["PUT /admin/v1/legal/terms"]],
    ],
  ],
];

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
});
