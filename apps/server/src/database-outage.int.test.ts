import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadWebBundle } from "./http/web.js";
import { type DatabaseLine, databaseLine } from "./testing/database-line.js";
import { createHarness } from "./testing/harness.js";
import { BROWSER, mcp } from "./testing/requests.js";
import { createWebBuild, type WebBuildFixture } from "./testing/web-build.js";

// What a deployment answers while its database cannot be reached, and how soon it is itself
// again. A process keeps what it read of the operator's lists, showcase and pages, and of the
// packs it searches, for a while; a read that failed is nothing to keep.

let testDatabase: TestDatabase;
let line: DatabaseLine;
let build: WebBuildFixture;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  line = await databaseLine(testDatabase);
  build = createWebBuild();
});
afterAll(async () => {
  build?.remove();
  await line?.close();
  await testDatabase?.drop();
});

/** What is read of the database first, by route, with what it answers once there is one. */
const READS = [
  ["/api/v1/mounts/gh/acme/multi-skill", 200],
  ["/api/v1/owners/gh/acme", 200],
  ["/api/v1/search?query=release", 200],
  ["/api/v1/featured", 200],
  ["/api/v1/showcase", 200],
  ["/api/v1/legal/terms", 404],
  ["/badge/gh/acme/multi-skill", 200],
] as const;

describe("a deployment whose database cannot be reached", () => {
  it("says that it failed and nothing of what did, and answers again as soon as the database does", async () => {
    const web = await loadWebBundle(build.root, { publicUrl: undefined });
    const h = createHarness({ ...testDatabase, database: line.database }, { web });
    const internal = { error: { code: "internal", message: "The request could not be served." } };

    await line.cut();
    const unready = await h.request("/readyz");
    expect(unready.status).toBe(503);
    expect(await unready.json()).toEqual({ status: "database_unreachable" });
    expect((await h.request("/healthz")).status).toBe(200);
    for (const [path] of READS) {
      const response = await h.request(path);
      expect(response.status, path).toBe(500);
      expect(await response.json(), path).toEqual(internal);
    }
    const agent = await mcp(h, "/gh/acme/multi-skill");
    expect(agent.status).toBe(500);
    expect(await agent.json()).toEqual(internal);
    // The front page needs nothing of the database but what the operator wrote for it.
    expect((await h.request("/", { headers: BROWSER })).status).toBe(200);

    await line.restore();
    expect((await h.request("/readyz")).status).toBe(200);
    for (const [path, status] of READS) {
      expect((await h.request(path)).status, path).toBe(status);
    }
    expect((await mcp(h, "/gh/acme/multi-skill")).status).toBe(200);
    await h.snapshots.idle();
  });
});
