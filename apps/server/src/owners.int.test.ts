import { restOwnerSchema } from "@skillcdn/core";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFixtureHost } from "./testing/fixture-host.js";
import { createFixtureLogin } from "./testing/fixture-login.js";
import { createHarness, type Harness } from "./testing/harness.js";
import { answerOf } from "./testing/mounts.js";
import { codeOf } from "./testing/requests.js";

let testDatabase: TestDatabase;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});

afterAll(async () => {
  await testDatabase?.drop();
});

const OWNER = "/api/v1/owners/gh/acme";

const pageOf = (h: Pick<Harness, "request">, page = 1, init?: RequestInit) =>
  answerOf(h, restOwnerSchema, `${OWNER}?page=${page}`, init);

/** The addresses of the repositories that lead the page. */
const cardsOf = async (h: Pick<Harness, "request">): Promise<string[]> =>
  (await pageOf(h)).indexed.map((card) => card.address);

// The tests share one database and run in order: nothing is indexed until one of them asks.
describe("the page of an account", () => {
  it("says who the account is and lists its public repositories as the host does, without indexing any", async () => {
    const host = createFixtureHost("owners");
    const h = createHarness(testDatabase, { host });
    const response = await h.request("/api/v1/owners/gh/Acme");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    const first = restOwnerSchema.parse(await response.json());
    expect(first.owner).toEqual({
      host: "gh",
      login: "Acme",
      name: "Acme Inc.",
      kind: "organization",
      avatar: "https://avatars.githubusercontent.com/u/42?s=320&v=4",
      bio: "Skills for everything Acme makes.",
      url: "https://github.com/Acme",
      publicRepositories: 8,
    });
    expect(first.indexed).toEqual([]);
    expect(first.repositories).toEqual([
      {
        address: "/gh/acme/document-pack",
        name: "document-pack",
        description: "A handbook with no skill, in English and in Korean.",
        fork: false,
        archived: false,
        stars: 13,
        pushedAt: "2026-09-01T00:00:00.000Z",
      },
      {
        address: "/gh/acme/hostile",
        name: "hostile",
        description: null,
        fork: false,
        archived: true,
        stars: 7,
        pushedAt: "2026-09-01T00:00:00.000Z",
      },
    ]);
    expect(first.nextPage).toBe(2);

    const last = await pageOf(h, 4);
    expect(last.repositories.map((repository) => repository.name)).toEqual([
      "specification-pack",
      "with-manifest",
    ]);
    expect(last.nextPage).toBeNull();

    // The listing came from the host's own list: no repository was resolved, none indexed.
    expect(host.asked).toEqual([]);
    expect(host.calls.getTree).toBe(0);
    // Every visitor is told the same, so the host is asked once for all of them.
    await h.request(OWNER);
    await h.request(OWNER);
    expect(host.calls.getProfile).toBe(1);
    expect(host.calls.listPublicRepositories).toBe(2);
  });

  it("leads with what is indexed and holds skills, and lists it once", async () => {
    const host = createFixtureHost("owners");
    const h = createHarness(testDatabase, { host });
    // Somebody opens two repositories; that is what indexes them, and only them.
    for (const repo of ["multi-skill", "with-manifest"]) {
      expect((await h.request(`/api/v1/mounts/gh/acme/${repo}`)).status).toBe(200);
    }
    await h.snapshots.idle();

    const pages = [];
    for (const page of [1, 2, 3, 4]) {
      pages.push(await pageOf(h, page));
    }
    const [first] = pages;
    expect(first?.indexed.map((card) => card.address).sort()).toEqual([
      "/gh/acme/multi-skill",
      "/gh/acme/with-manifest",
    ]);
    const multi = first?.indexed.find((card) => card.address === "/gh/acme/multi-skill");
    expect(multi).toMatchObject({
      repository: {
        owner: "Acme",
        name: "multi-skill",
        description: "Two skills and the documents next to them.",
        avatar: "https://avatars.githubusercontent.com/u/42?s=160&v=4",
        visibility: "public",
      },
      manifest: null,
      verified: false,
      status: "ready",
      skillCount: 2,
      skills: ["incident-review", "release-notes"],
    });
    // A repository with a manifest goes by the name and the description it gives itself.
    const named = first?.indexed.find((card) => card.address === "/gh/acme/with-manifest");
    expect(named?.manifest).toMatchObject({ description: expect.any(String) });
    // What leads the page is not repeated in the host's list, on any page of it.
    const listed = pages.flatMap((page) => page.repositories.map((repository) => repository.name));
    expect(listed.sort()).toEqual([
      "document-pack",
      "hostile",
      "licensed",
      "multilingual-pack",
      "single-skill",
      "specification-pack",
    ]);
    // Only the first page leads with it.
    expect(pages[1]?.indexed).toEqual([]);
  });

  it("shows nothing that is private or that the operator does not serve", async () => {
    const host = createFixtureHost("owners");
    const login = createFixtureLogin();
    const h = createHarness(testDatabase, { host, login });
    const cookie = await h.signIn("alice");
    expect(
      (await h.request("/api/v1/mounts/gh/acme/secret-skills", { headers: { cookie } })).status,
    ).toBe(200);
    await h.snapshots.idle();
    await h.lists.add("blocked", "/gh/acme/multi-skill");
    await h.lists.add("blocked", "/gh/acme/licensed");

    // Asked by the very person who can see the private repository: the page is what everyone sees.
    const page = await pageOf(h, 1, { headers: { cookie } });
    const everything = JSON.stringify(page);
    expect(everything).not.toContain("secret-skills");
    expect(everything).not.toContain("multi-skill");
    expect(everything).not.toContain("licensed");
    expect(page.indexed.map((card) => card.address)).toEqual(["/gh/acme/with-manifest"]);

    await h.lists.remove("blocked", "/gh/acme/multi-skill");
    await h.lists.remove("blocked", "/gh/acme/licensed");
    await h.lists.add("verified", "/gh/acme/multi-skill");
    expect((await pageOf(h)).indexed).toContainEqual(
      expect.objectContaining({ address: "/gh/acme/multi-skill", verified: true }),
    );
    await h.lists.remove("verified", "/gh/acme/multi-skill");
  });

  it("answers what is not an account, and a host that cannot be asked", async () => {
    const h = createHarness(testDatabase);
    for (const [path, status, code] of [
      ["/api/v1/owners/gh/nobody", 404, "owner.not_found"],
      ["/api/v1/owners/gh/acme/skills", 400, "owner.invalid"],
      ["/api/v1/owners/gh/-acme", 400, "owner.invalid"],
      ["/api/v1/owners/gl/acme", 400, "owner.invalid"],
      ["/api/v1/owners/gh/acme?page=0", 400, "request.invalid"],
      ["/api/v1/owners/gh/acme?page=two", 400, "request.invalid"],
    ] as const) {
      const response = await h.request(path);
      expect(response.status, path).toBe(status);
      expect(await codeOf(response), path).toBe(code);
    }
    // Past the end of the host's list there is simply nothing more.
    const beyond = await pageOf(h, 9);
    expect(beyond.repositories).toEqual([]);
    expect(beyond.nextPage).toBeNull();

    // A host that cannot be asked is not an account that is not there, and what it did not
    // answer is not kept: the next visitor asks again.
    const away = createHarness(testDatabase);
    const back = away.host.fail("getProfile");
    const unknown = await away.request(OWNER);
    expect(unknown.status).toBe(503);
    expect(await codeOf(unknown)).toBe("mount.unavailable");
    back();
    expect((await away.request(OWNER)).status).toBe(200);
  });

  it("stops showing a repository that is no longer public, however the index remembers it", async () => {
    const host = createFixtureHost("owners");
    // Nothing the host said is believed for longer than it takes to ask again.
    const h = createHarness(testDatabase, { host, ttlMs: 0 });
    expect((await h.request("/api/v1/mounts/gh/acme/single-skill")).status).toBe(200);
    await h.snapshots.idle();
    expect(await cardsOf(h)).toContain("/gh/acme/single-skill");

    // Its owner makes it private. Nobody has asked for its address since, so the index still
    // has it as it was: public, with its skills.
    host.hide("single-skill");
    const pages = [await pageOf(h, 1), await pageOf(h, 2), await pageOf(h, 3)];
    expect(JSON.stringify(pages)).not.toContain("single-skill");
    // The other indexed repositories are still there, and still lead the first page only.
    expect(pages[0]?.indexed.map((card) => card.address)).toContain("/gh/acme/multi-skill");

    // A host that cannot say whether a repository is public is not a yes either.
    const unreachable = createFixtureHost("owners");
    const cautious = createHarness(testDatabase, { host: unreachable, ttlMs: 0 });
    unreachable.fail("getRepository");
    expect(await cardsOf(cautious)).toEqual([]);
  });

  it("shows no card of a repository whose name the git host has given to another", async () => {
    const host = createFixtureHost("owners-replaced");
    const h = createHarness(testDatabase, { host, ttlMs: 0 });
    expect((await h.request("/api/v1/mounts/gh/acme/multi-skill")).status).toBe(200);
    await h.snapshots.idle();
    expect(await cardsOf(h)).toContain("/gh/acme/multi-skill");

    // Deleted, and a new repository made under the name: the host's list names the new one, and
    // the name is public, but the repository the index holds is not it.
    host.replace("multi-skill");
    expect(await cardsOf(h)).not.toContain("/gh/acme/multi-skill");
  });
});
