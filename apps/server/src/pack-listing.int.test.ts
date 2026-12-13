import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { restErrorSchema, restPacksSchema } from "@skillcdn/core";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadWebBundle, type WebBundle } from "./http/web.js";
import { createHarness, type Harness, type HarnessOptions } from "./testing/harness.js";
import { createWebBuild, type WebBuildFixture } from "./testing/web-build.js";

// The listing of the packs of a deployment's own directory (ADR-0168): `GET /api/v1/packs`
// names the packs the request may read and no other, in pages; the browse page is rendered with
// its first page, and is the front page of a deployment without a landing; and one segment
// short of a pack is the page of its owner.

const ADMIN = "an-admin-token-of-at-least-thirty-two-characters";
const BROWSER = { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" };
const EVERY = ["/local/atlas/rivers", "/local/atlas/roads", "/local/ferry/timetable"];

let testDatabase: TestDatabase;
let root: string;
let empty: string;
let build: WebBuildFixture;
let web: WebBundle;
let frontless: WebBundle;

/** A document pack of the directory, with one chapter. */
function writePack(owner: string, name: string, title: string): void {
  const pack = join(root, owner, name);
  mkdirSync(join(pack, "docs"), { recursive: true });
  writeFileSync(
    join(pack, "SKILLCDN.md"),
    `---\nname: ${title}\ndescription: ${title}, as a pack of documents for the people of the valley.\ndocuments:\n  - docs\nlicense: MIT\n---\n`,
  );
  writeFileSync(join(pack, "docs", "README.md"), `# ${title}\n\n- crossing.md\n`);
  writeFileSync(
    join(pack, "docs", "crossing.md"),
    "# The crossing\n\nThe ford below the mill is passable until the first rain.\n",
  );
}

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  build = createWebBuild();
  web = await loadWebBundle(build.root, {
    publicUrl: "https://skills.example",
    tags: { packs: "public" },
  });
  frontless = await loadWebBundle(build.root, {
    publicUrl: "https://skills.example",
    tags: { landingSections: [], packs: "public" },
  });
  root = mkdtempSync(join(tmpdir(), "skillcdn-listed-"));
  empty = mkdtempSync(join(tmpdir(), "skillcdn-unlisted-"));
  writePack("atlas", "rivers", "Rivers");
  writePack("atlas", "roads", "Roads");
  writePack("ferry", "timetable", "Timetable");
});
afterAll(async () => {
  rmSync(root, { recursive: true, force: true });
  rmSync(empty, { recursive: true, force: true });
  build?.remove();
  await testDatabase?.drop();
});

const open = (options: HarnessOptions = {}): Harness =>
  createHarness(testDatabase, { packsRoot: root, ...options });
const guarded = (options: HarnessOptions = {}): Harness =>
  open({ packsAccess: "token", adminToken: ADMIN, ...options });
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

async function listOf(h: Harness, query = "", headers: Record<string, string> = {}) {
  const response = await h.request(`/api/v1/packs${query}`, { headers });
  expect(response.status).toBe(200);
  return { response, body: restPacksSchema.parse(await response.json()) };
}

/** Makes a token through the admin API, as the operator does, and answers with its secret. */
async function makeToken(
  h: Harness,
  address: string,
  may: "read" | "publish" = "read",
): Promise<string> {
  const response = await h.request("/admin/v1/pack-tokens", {
    method: "POST",
    headers: { ...bearer(ADMIN), "content-type": "application/json" },
    body: JSON.stringify({ address, label: "a reader", may }),
  });
  expect(response.status).toBe(201);
  return ((await response.json()) as { token: string }).token;
}

/** What a page was rendered with, as the build of the tests repeats it. */
interface Rendered {
  readonly pathname: string;
  readonly data: {
    readonly showcase?: unknown;
    readonly featured?: { readonly ready: { readonly items: readonly unknown[] } };
    readonly packs?: {
      readonly ready: {
        readonly items: readonly { readonly address: string }[];
        readonly nextCursor: string | null;
      };
    };
  };
}

const addressesOf = (input: Rendered): readonly string[] | undefined =>
  input.data.packs?.ready.items.map((item) => item.address);

async function inputOf(page: Response): Promise<Rendered> {
  const html = await page.text();
  const match = /<pre id="input">(.*?)<\/pre>/s.exec(html);
  if (match?.[1] === undefined) {
    throw new Error(`not a rendered page: ${html.slice(0, 200)}`);
  }
  return JSON.parse(match[1]) as Rendered;
}

describe("the listing of a deployment's own packs", () => {
  it("names every pack to everyone where everyone reads them, by owner and then by name", async () => {
    const h = open();
    const { response, body } = await listOf(h);
    expect(body.items.map((item) => item.address)).toEqual(EVERY);
    expect(body.nextCursor).toBeNull();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(body.items[0]).toMatchObject({
      repository: { host: "local", owner: "atlas", name: "rivers", visibility: "public" },
      // Whoever put the pack there vouches for it, on the card as on its page.
      verified: true,
    });
    // Listing a pack starts indexing it, as looking at it does: the card then says what it is.
    await h.snapshots.idle();
    await expect
      .poll(
        async () => {
          const again = await listOf(open());
          return again.body.items.map((item) => item.status);
        },
        { timeout: 15_000, interval: 100 },
      )
      .toEqual(["ready", "ready", "ready"]);
    const card = (await listOf(open())).body.items[0];
    expect(card).toMatchObject({ manifest: { name: "Rivers" }, skillCount: 0 });
    expect(card?.documentCount).toBeGreaterThan(0);
  });

  it("answers in pages that follow each other, and one owner's packs alone", async () => {
    const h = open();
    const first = (await listOf(h, "?limit=2")).body;
    expect(first.items.map((item) => item.address)).toEqual(EVERY.slice(0, 2));
    expect(first.nextCursor).not.toBeNull();
    const second = (await listOf(h, `?limit=2&cursor=${first.nextCursor}`)).body;
    expect(second.items.map((item) => item.address)).toEqual(EVERY.slice(2));
    expect(second.nextCursor).toBeNull();

    const owned = (await listOf(h, "?owner=atlas")).body;
    expect(owned.items.map((item) => item.address)).toEqual(EVERY.slice(0, 2));
    // An owner that has no pack is an empty list, as an owner nobody may read is.
    expect((await listOf(h, "?owner=nobody")).body).toEqual({ items: [], nextCursor: null });

    for (const query of ["?limit=0", "?limit=101", "?owner=a/b", "?owner=", "?cursor=!!!"]) {
      const refused = await h.request(`/api/v1/packs${query}`);
      expect(refused.status, query).toBe(400);
      expect(restErrorSchema.parse(await refused.json()).error.code).toBe("request.invalid");
    }
  });

  it("is an empty list where the deployment has no directory, or the directory no pack", async () => {
    const without = createHarness(testDatabase);
    expect((await listOf(without)).body).toEqual({ items: [], nextCursor: null });
    // A listing of every owner says whether a pack may be private here (ADR-0180): here none.
    const bare = createHarness(testDatabase, { packsRoot: empty });
    expect((await listOf(bare)).body).toEqual({ items: [], nextCursor: null, restricted: false });
  });

  it("names nothing to a request without a token where the packs are read with one", async () => {
    const h = guarded();
    const { response, body } = await listOf(h);
    // That a pack may be private is the installation's configuration, which says nothing of a
    // pack (ADR-0180).
    expect(body).toEqual({ items: [], nextCursor: null, restricted: true });
    // An empty list and nothing else: no challenge, which would say that something is there.
    expect(response.headers.get("www-authenticate")).toBeNull();
    expect((await listOf(h, "?owner=atlas")).body.items).toEqual([]);
    // A credential that is no token of the directory reads nothing either, without an error.
    const wrong = await listOf(h, "", bearer("scdn_pack_not-a-token-anyone-made"));
    expect(wrong.body).toEqual({ items: [], nextCursor: null, restricted: true });
    expect(wrong.response.headers.get("www-authenticate")).toBeNull();
    expect(wrong.response.headers.get("cache-control")).toBe("no-store");
  });

  it("names to a token what the token reads: one pack, an owner's packs, or every pack", async () => {
    const h = guarded();
    const one = await makeToken(h, "/local/atlas/roads");
    const only = await listOf(h, "", bearer(one));
    expect(only.body.items.map((item) => item.address)).toEqual(["/local/atlas/roads"]);
    expect(only.body.nextCursor).toBeNull();
    expect(only.response.headers.get("www-authenticate")).toBeNull();
    expect((await listOf(h, "?owner=ferry", bearer(one))).body.items).toEqual([]);

    // A token of one owner reads that owner's packs, and is listed them and no other (ADR-0173).
    const owner = await makeToken(h, "/local/atlas");
    const owned = await listOf(h, "", bearer(owner));
    expect(owned.body.items.map((item) => item.address)).toEqual(EVERY.slice(0, 2));
    expect(owned.response.headers.get("www-authenticate")).toBeNull();
    expect(
      (await listOf(h, "?owner=atlas", bearer(owner))).body.items.map((item) => item.address),
    ).toEqual(EVERY.slice(0, 2));
    expect((await listOf(h, "?owner=ferry", bearer(owner))).body.items).toEqual([]);
    // A token that publishes reads what it reaches, so it is listed that as well.
    const publisher = await makeToken(h, "/local/ferry", "publish");
    expect((await listOf(h, "", bearer(publisher))).body.items.map((item) => item.address)).toEqual(
      EVERY.slice(2),
    );

    const every = await makeToken(h, "/local");
    expect((await listOf(h, "", bearer(every))).body.items.map((item) => item.address)).toEqual(
      EVERY,
    );
    const paged = (await listOf(h, "?limit=1", bearer(every))).body;
    expect(paged.items.map((item) => item.address)).toEqual(EVERY.slice(0, 1));
    expect(paged.nextCursor).not.toBeNull();
  });
});

describe("the browse page and the page of an owner", () => {
  it("is rendered with the featured list and the first page of the packs, beside a landing", async () => {
    const h = open({ web });
    const page = await h.request("/explore", { headers: BROWSER });
    expect(page.status).toBe(200);
    const input = await inputOf(page);
    expect(input.pathname).toBe("/explore");
    expect(input.data.featured?.ready.items).toEqual(expect.any(Array));
    expect(addressesOf(input)).toEqual(EVERY);
    // The front page stays the landing, and the start page the build's.
    expect((await inputOf(await h.request("/", { headers: BROWSER }))).data).toHaveProperty(
      "showcase",
    );
  });

  it("is the front page of a deployment without a landing, where the pages beside one lead", async () => {
    const h = open({ web: frontless, landing: false });
    const front = await h.request("/", { headers: BROWSER });
    expect(front.status).toBe(200);
    expect(front.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate");
    const input = await inputOf(front);
    expect(input.pathname).toBe("/");
    expect(input.data).not.toHaveProperty("showcase");
    expect(addressesOf(input)).toEqual(EVERY);

    for (const [path, target] of [
      ["/explore", "/"],
      ["/start", "/"],
      ["/explore?lang=ko", "/?lang=ko"],
    ] as const) {
      const moved = await h.request(path, { headers: BROWSER });
      expect(moved.status, path).toBe(302);
      expect(moved.headers.get("location"), path).toBe(target);
    }
    const sitemap = await (await h.request("/sitemap.xml")).text();
    expect(sitemap).toContain("<loc>https://skills.example/</loc>");
    expect(sitemap).not.toContain("https://skills.example/explore");

    // What the site says of itself to an agent is written from what the deployment has.
    const llms = await (await h.request("/llms.txt")).text();
    expect(llms).toContain('"landingSections":[]');
    // And the picture a link to it unfurls with is drawn, not the landing's.
    const card = await h.request("/og/og-en.png");
    expect(card.status).toBe(200);
    expect(card.headers.get("content-type")).toBe("image/png");
  });

  it("shows a signed-out browser nothing where the packs are read with a token, and a token its own", async () => {
    const h = guarded({ web: frontless, landing: false });
    const front = await h.request("/", { headers: BROWSER });
    expect(front.status).toBe(200);
    expect((await inputOf(front)).data.packs?.ready).toEqual({
      items: [],
      nextCursor: null,
      restricted: true,
    });
    expect(front.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate");

    const token = await makeToken(h, "/local/ferry/timetable");
    const mine = await h.request("/", { headers: { ...BROWSER, ...bearer(token) } });
    expect(addressesOf(await inputOf(mine))).toEqual(["/local/ferry/timetable"]);
    // What one request may read is that request's alone.
    expect(mine.headers.get("cache-control")).toBe("private, no-store");
    expect(mine.headers.get("www-authenticate")).toBeNull();
  });

  it("lists an owner's packs at one segment short of a pack, and is nothing for any other name", async () => {
    const h = open({ web });
    const page = await h.request("/local/atlas", { headers: BROWSER });
    expect(page.status).toBe(200);
    const input = await inputOf(page);
    expect(input.pathname).toBe("/local/atlas");
    expect(addressesOf(input)).toEqual(EVERY.slice(0, 2));
    const missing = await h.request("/local/nobody", { headers: BROWSER });
    expect(missing.status).toBe(404);
    expect(addressesOf(await inputOf(missing))).toEqual([]);

    // Where the packs are read with a token, an owner is there for whoever reads one of its
    // packs, and for everyone else it is the name that owns nothing.
    const closed = guarded({ web });
    const unread = await closed.request("/local/atlas", { headers: BROWSER });
    const unknown = await closed.request("/local/nobody", { headers: BROWSER });
    expect(unread.status).toBe(404);
    expect(unknown.status).toBe(404);
    // The two pages differ in nothing but the name the request wrote.
    const said = (response: Response) => {
      const { etag: _etag, "x-request-id": _id, ...rest } = Object.fromEntries(response.headers);
      return rest;
    };
    expect(said(unread)).toEqual(said(unknown));
    expect((await inputOf(unread)).data).toEqual((await inputOf(unknown)).data);
    const token = await makeToken(closed, "/local/atlas/rivers");
    const read = await closed.request("/local/atlas", {
      headers: { ...BROWSER, ...bearer(token) },
    });
    expect(read.status).toBe(200);
    expect(read.headers.get("cache-control")).toBe("private, no-store");
    expect(addressesOf(await inputOf(read))).toEqual(["/local/atlas/rivers"]);
  });
});
