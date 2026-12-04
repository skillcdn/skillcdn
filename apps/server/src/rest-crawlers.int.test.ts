import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFixtureHost, fixtureCommits } from "./testing/fixture-host.js";
import { createFixtureLogin } from "./testing/fixture-login.js";
import { createHarness, type HarnessOptions } from "./testing/harness.js";

// What the REST API answers a request that names itself a crawler (ADR-0144): from what the
// deployment holds, starting nothing; and where it holds nothing, that it does. The file has a
// database of its own, since "a name the deployment has not read" is a fact about the database.

let testDatabase: TestDatabase;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});

afterAll(async () => {
  await testDatabase?.drop();
});

const harness = (options: HarnessOptions = {}) => createHarness(testDatabase, options);

/** The mount once its index is ready, as the REST API answers it. */
async function indexed(
  h: ReturnType<typeof harness>,
  address: string,
  init?: RequestInit,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const response = await h.request(`/api/v1/mounts${address}`, init);
        const body = (await response.json()) as { index?: { status?: string } };
        return body.index?.status;
      },
      { timeout: 15_000, interval: 50 },
    )
    .toBe("ready");
}

describe("a request to the REST API that names itself a crawler (ADR-0144)", () => {
  const CRAWLER = {
    "user-agent": "Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)",
  };

  it("is answered from what the deployment holds, starts nothing, and is told so where it holds nothing", async () => {
    const host = createFixtureHost("rest-crawler");
    const h = harness({ host, ttlMs: 0 });
    const address = "/gh/acme/with-manifest";
    const routes = [
      `/api/v1/mounts${address}`,
      `/api/v1/browse${address}`,
      `/api/v1/find${address}?query=skill`,
      `/api/v1/skills${address}?path=skills/greeting/SKILL.md`,
      `/api/v1/files${address}?path=docs/guide.md`,
      `/api/v1/listing${address}`,
    ];

    // A name the deployment has not read: refused with the reason, on every route that reads
    // an address, and nothing is asked of the git host.
    for (const route of routes) {
      const refused = await h.request(route, { headers: CRAWLER });
      expect(refused.status).toBe(403);
      expect(refused.headers.get("cache-control")).toBe("no-store");
      const body = (await refused.json()) as { error: { code: string; message: string } };
      expect(body.error.code).toBe("mount.not_read");
      expect(body.error.message).toContain("names itself a crawler");
    }
    expect(host.calls.getRepository).toBe(0);
    expect(host.calls.resolveRef).toBe(0);

    // A request that names itself nothing of the kind reads the repository, as it always did.
    const first = fixtureCommits("rest-crawler").main;
    await indexed(h, address);
    await h.snapshots.idle();
    const trees = host.calls.getTree;

    // Read now: the crawler is answered from the index, on every route.
    for (const route of routes) {
      expect((await h.request(route, { headers: CRAWLER })).status).toBe(200);
    }
    const mountOf = async (init?: RequestInit) =>
      (await (await h.request(`/api/v1/mounts${address}`, init)).json()) as {
        readonly commit: string;
        readonly index: { readonly status: string };
        readonly newest?: { readonly commit: string };
      };
    expect(await mountOf({ headers: CRAWLER })).toMatchObject({
      commit: first,
      index: { status: "ready" },
    });

    // A push moves the branch: the crawler is answered from the commit read before, and its
    // request reads nothing new; the next request of anyone else does.
    const newest = host.push();
    expect(await mountOf({ headers: CRAWLER })).toMatchObject({
      commit: first,
      index: { status: "ready" },
      newest: { commit: newest },
    });
    await h.snapshots.idle();
    expect(host.calls.getTree).toBe(trees);
    await mountOf();
    await h.snapshots.idle();
    expect(host.calls.getTree).toBeGreaterThan(trees);
    await expect.poll(async () => (await mountOf({ headers: CRAWLER })).commit).toBe(newest);

    // A commit nobody read, asked for by its hash, has no index and none before it: the
    // crawler is told so, not to wait for an index nobody is building.
    const third = host.push();
    const before = host.calls.getTree;
    const pinned = await h.request(`/api/v1/mounts${address}@${third}`, { headers: CRAWLER });
    expect(pinned.status).toBe(403);
    expect(await pinned.json()).toMatchObject({ error: { code: "mount.not_read" } });
    await h.snapshots.idle();
    expect(host.calls.getTree).toBe(before);
  });

  it("answers a repository that is not public like a name never read, and whoever is signed in as a person", async () => {
    const SECRET = "/gh/acme/secret-skills";
    const h = harness({
      host: createFixtureHost("rest-crawler-private"),
      login: createFixtureLogin(),
    });
    // A person signed in reads what is theirs, whatever their browser calls itself.
    const cookie = await h.signIn("alice");
    await indexed(h, SECRET, { headers: { ...CRAWLER, cookie } });
    // To a request of nobody's that names itself a crawler, it is a name never read.
    const secret = await h.request(`/api/v1/mounts${SECRET}`, { headers: CRAWLER });
    const never = await h.request("/api/v1/mounts/gh/acme/no-such-repo", { headers: CRAWLER });
    expect(secret.status).toBe(403);
    expect(never.status).toBe(403);
    expect(await secret.json()).toEqual(await never.json());
  });
});
