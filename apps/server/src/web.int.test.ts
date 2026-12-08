import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { HUB_DEFAULTS } from "./config/config.js";
import { loadWebBundle, type WebBundle } from "./http/web.js";
import { createFixtureHost, fixtureCommits } from "./testing/fixture-host.js";
import { createFixtureLogin } from "./testing/fixture-login.js";
import { createHarness, SIGN_IN_URL } from "./testing/harness.js";
import { createWebBuild, type WebBuildFixture } from "./testing/web-build.js";

const BROWSER = { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" };
const MCP = { accept: "application/json, text/event-stream", "content-type": "application/json" };
/** A crawler that walks pages, and one that draws the preview of a shared link (ADR-0074). */
const CRAWLER = {
  ...BROWSER,
  "user-agent": "Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)",
};
const PREVIEW = { "user-agent": "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)" };

let testDatabase: TestDatabase;
let build: WebBuildFixture;
let web: WebBundle;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  build = createWebBuild();
  web = await loadWebBundle(build.root, { publicUrl: "https://skills.example" });
});

afterAll(async () => {
  build?.remove();
  await testDatabase?.drop();
});

/** What the fake render module was given, read back from the page. */
async function inputOf(page: Response): Promise<Record<string, unknown>> {
  const html = await page.text();
  const match = /<pre id="input">(.*?)<\/pre>/s.exec(html);
  if (match?.[1] === undefined) {
    throw new Error(`not a rendered address page: ${html.slice(0, 200)}`);
  }
  return JSON.parse(match[1]) as Record<string, unknown>;
}

describe("a server with a web build", () => {
  it("serves its pages, in the language the URL asks for", async () => {
    const h = createHarness(testDatabase, { web });
    const front = await h.request("/", { headers: BROWSER });
    expect(front.status).toBe(200);
    expect(front.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(front.headers.get("x-request-id")).toBeTruthy();
    // The front page is rendered with what the deployment has, here nothing of the operator's.
    expect(await inputOf(front)).toMatchObject({
      pathname: "/",
      data: { showcase: { ready: { items: [], organizations: [] } } },
    });
    expect(await (await h.request("/explore?lang=ko")).text()).toContain("Explore in Korean");
    expect((await h.request("/assets/index-abc123.js")).headers.get("cache-control")).toContain(
      "immutable",
    );
    expect((await h.request("/sitemap.xml")).status).toBe(200);
    expect((await h.request("/robots.txt")).status).toBe(200);
    expect((await h.request("/", { method: "HEAD" })).status).toBe(200);
  });

  it("answers a browser on an address with the page of what it serves, and everyone else with MCP", async () => {
    const host = createFixtureHost("web-negotiation");
    const h = createHarness(testDatabase, { web, host });
    const commit = fixtureCommits("web-negotiation").main;
    const address = `/gh/acme/multi-skill@${commit}/skills`;

    // The first look starts indexing, like the API does, and says so.
    const first = await h.request(`${address}?lang=ko`, { headers: BROWSER });
    expect(first.status).toBe(200);
    expect(first.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(first.headers.get("vary")).toBe("accept");
    const started = await inputOf(first);
    expect(started).toMatchObject({
      language: "ko",
      origin: "https://skills.example",
      pathname: address,
      search: "?lang=ko",
      data: { mount: { ready: { address, index: { status: "indexing" } } } },
    });
    expect(host.calls.getRepository).toBe(1);
    await h.snapshots.idle();

    // With the index there, the page carries what the address serves, and the skill it asks for.
    const done = await inputOf(
      await h.request(`${address}?skill=skills/release-notes/SKILL.md`, { headers: BROWSER }),
    );
    expect(done).toMatchObject({
      language: "en",
      data: {
        mount: { ready: { index: { status: "ready", skillCount: 2 } } },
        skill: {
          ready: {
            status: "ready",
            skill: { name: "release-notes", path: "skills/release-notes/SKILL.md" },
          },
        },
      },
    });
    // Without a language in the URL, the page is in the one the request asks for (ADR-0021).
    const asked = await h.request(address, {
      headers: { ...BROWSER, "accept-language": "ko-KR,ko;q=0.9" },
    });
    expect(asked.headers.get("vary")).toBe("accept, accept-language");
    expect(await inputOf(asked)).toMatchObject({ language: "ko", search: "" });
    const missingSkill = await inputOf(
      await h.request(`${address}?skill=skills/no-such-skill/SKILL.md`, { headers: BROWSER }),
    );
    expect(missingSkill.data).toMatchObject({
      skill: { error: { status: 404, code: "skill.not_found" } },
    });

    const ping = await h.request(address, {
      method: "POST",
      headers: MCP,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    });
    expect(ping.status).toBe(200);
    expect(ping.headers.get("content-type")).not.toContain("text/html");

    // A GET that asks for the stream is MCP's to answer, as it was without a web build.
    const stream = await h.request(address, { headers: { accept: "text/event-stream" } });
    expect(stream.headers.get("content-type") ?? "").not.toContain("text/html");

    // The crawler that draws a link's preview asks for anything or for nothing, and gets the
    // page with its metadata, not the protocol's refusal of a GET.
    for (const headers of [{ accept: "*/*" }, {}]) {
      const unfurled = await h.request(address, { headers });
      expect(unfurled.status).toBe(200);
      expect(unfurled.headers.get("content-type")).toBe("text/html; charset=utf-8");
    }
    const head = await h.request(address, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.headers.get("content-type")).toBe("text/html; charset=utf-8");
  });

  it("renders invalid folder scopes and oversized page queries as 400 pages", async () => {
    const host = createFixtureHost("web-invalid-scope");
    const h = createHarness(testDatabase, { web, host });
    const address = `/gh/acme/multi-skill@${fixtureCommits("web-invalid-scope").main}/skills/release-notes`;
    const client = await h.connect(address);
    await client.callTool({ name: "browse_repo", arguments: {} });
    await client.close();
    const browse = await inputOf(await h.request(address, { headers: BROWSER }));
    expect(browse.data).toMatchObject({
      browse: { ready: { status: "ready", path: "skills/release-notes" } },
    });
    const search = await inputOf(await h.request(`${address}?q=style`, { headers: BROWSER }));
    expect(search.data).toMatchObject({
      find: {
        ready: {
          status: "ready",
          items: [
            expect.objectContaining({ kind: "skill", path: "skills/release-notes/SKILL.md" }),
          ],
        },
      },
    });
    const invalidParameters: Record<string, string>[] = [
      { path: "../outside" },
      { path: "/etc/passwd" },
      { path: "docs" },
      { path: "docs", q: "guide" },
      { q: "x".repeat(501) },
      { query: "x".repeat(501) },
      { path: "x".repeat(1025) },
      { skill: "x".repeat(1025) },
      { file: "x".repeat(1025) },
    ];
    for (const parameters of invalidParameters) {
      const response = await h.request(`${address}?${new URLSearchParams(parameters)}`, {
        headers: BROWSER,
      });
      expect(response.status, JSON.stringify(parameters).slice(0, 100)).toBe(400);
      expect(response.headers.get("content-type")).toContain("text/html");
      expect((await inputOf(response)).data).toMatchObject({
        mount: { error: { status: 400, code: "request.invalid" } },
      });
    }
    expect(h.logs.some((line) => line.msg === "unhandled request error")).toBe(false);
  });

  it("gives a browser the page, with the status, for an address that is nothing", async () => {
    const h = createHarness(testDatabase, { web });
    // A repository that does not exist, and an address that is not one: the page explains both.
    const missing = await h.request("/gh/acme/no-such-repo", { headers: BROWSER });
    expect(missing.status).toBe(404);
    expect(missing.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect((await inputOf(missing)).data).toEqual({
      mount: { error: { status: 404, code: "mount.repo_not_found", message: expect.any(String) } },
    });
    const bad = await h.request("/gh/acme/skills.git", { headers: BROWSER });
    expect(bad.status).toBe(404);
    expect((await inputOf(bad)).data).toEqual({});
  });

  it("renders the page of an account, one segment short of an address, with what the host shows everyone", async () => {
    const host = createFixtureHost("web-owner");
    const h = createHarness(testDatabase, { web, host });
    // One document for everyone, rendered with the answer the page would otherwise ask the REST
    // API for: a crawler reads what a person sees.
    const page = await h.request("/gh/Acme", { headers: BROWSER });
    expect(page.status).toBe(200);
    expect(page.headers.get("vary")).toContain("accept");
    expect(page.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate");
    const input = await inputOf(page);
    expect(input).toMatchObject({ pathname: "/gh/Acme" });
    const answer = (input.data as { owner?: { ready?: unknown } }).owner?.ready;
    expect(answer).toMatchObject({ owner: { login: "Acme" }, nextPage: 2 });
    expect(answer).toEqual(await (await h.request("/api/v1/owners/gh/acme")).json());
    // Looking at the page reads no repository: nothing is indexed because of it.
    expect(host.calls.getTree).toBe(0);

    // An account that is not there is a page that says so, with the status that says so; and
    // when the host cannot be asked, the page says that instead of pretending to be empty.
    const missing = await h.request("/gh/nobody-by-this-name", { headers: BROWSER });
    expect(missing.status).toBe(404);
    expect((await inputOf(missing)).data).toEqual({
      owner: { error: { status: 404, code: "owner.not_found", message: expect.any(String) } },
    });
    const down = createFixtureHost("web-owner-down");
    down.fail("getProfile");
    const unreachable = await createHarness(testDatabase, { web, host: down }).request("/gh/acme", {
      headers: BROWSER,
    });
    expect(unreachable.status).toBe(503);
    expect((await inputOf(unreachable)).data).toEqual({
      owner: { error: { status: 503, code: "mount.unavailable", message: expect.any(String) } },
    });
    // To anything that speaks MCP the path is still not an address.
    const protocol = await h.request("/gh/acme", {
      method: "POST",
      headers: { accept: "application/json, text/event-stream" },
      body: "{}",
    });
    expect(protocol.status).toBe(400);
    expect(await protocol.json()).toMatchObject({ error: { code: "address.missing_repo" } });
  });

  it("renders the front page and llms.txt with the operator's showcase, and serves the build's own without one", async () => {
    const h = createHarness(testDatabase, { web });
    expect(await inputOf(await h.request("/", { headers: BROWSER }))).toMatchObject({
      data: { showcase: { ready: { items: [] } } },
    });
    expect(await (await h.request("/llms.txt")).text()).toContain("# Site");

    const poster = await h.showcase.addMedia(new TextEncoder().encode("poster"), "image/webp");
    await h.showcase.put("spring", {
      address: "/gh/acme/skills",
      width: 640,
      height: 480,
      media: { poster: poster.sha },
      texts: { en: { title: "A spring ad", body: "One picture in.", action: "Make one" } },
    });
    const page = await h.request("/?lang=ko", { headers: BROWSER });
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(page.headers.get("vary")).toBeNull();
    expect(await inputOf(page)).toMatchObject({
      language: "ko",
      origin: "https://skills.example",
      pathname: "/",
      search: "?lang=ko",
      data: {
        showcase: {
          ready: {
            items: [{ id: "spring", media: { poster: { url: poster.url, type: "image/webp" } } }],
          },
        },
      },
    });
    // Without a language in the URL the page is in the one the request asks for (ADR-0021).
    const asked = await h.request("/", { headers: { ...BROWSER, "accept-language": "ko" } });
    expect(asked.headers.get("vary")).toBe("accept-language");
    expect(await inputOf(asked)).toMatchObject({ language: "ko", search: "" });
    const llms = await h.request("/llms.txt");
    expect(llms.headers.get("content-type")).toContain("text/plain");
    expect(await llms.text()).toContain('"id":"spring"');

    // Without an entry the page shows the build's own showcase again, and llms.txt is the
    // prerendered one.
    await h.showcase.remove("spring");
    expect(await inputOf(await h.request("/", { headers: BROWSER }))).toMatchObject({
      data: { showcase: { ready: { items: [] } } },
    });
    expect(await (await h.request("/llms.txt")).text()).toContain("# Site\n");
    expect(await h.showcase.removeMedia(poster.sha)).toBe("removed");
  });

  it("serves the deployment's own pages once written, links every page to them, and lists them", async () => {
    // Configured URLs stand until a page is written into the deployment (ADR-0029).
    const configured = await loadWebBundle(build.root, {
      publicUrl: "https://skills.example",
      tags: { termsUrl: "https://elsewhere.example/terms" },
    });
    const h = createHarness(testDatabase, { web: configured });
    const before = await (await h.request("/", { headers: BROWSER })).text();
    expect(before).toContain(
      '<link rel="terms-of-service" href="https://elsewhere.example/terms">',
    );
    expect(before).not.toContain("privacy-policy");
    const missing = await h.request("/privacy", { headers: BROWSER });
    expect(missing.status).toBe(404);
    expect(missing.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect((await inputOf(missing)).data).toMatchObject({
      legal: { error: { status: 404, code: "legal.not_found" } },
    });
    expect(await (await h.request("/sitemap.xml")).text()).not.toContain("/privacy");

    await h.legal.put("privacy", {
      revised: "2026-10-01",
      texts: { en: { title: "Privacy", body: "We keep little." } },
    });
    await h.legal.put("terms", { texts: { en: { title: "Terms", body: "Be kind." } } });
    const page = await h.request("/privacy?lang=ko", { headers: BROWSER });
    expect(page.status).toBe(200);
    expect(await inputOf(page)).toMatchObject({
      language: "ko",
      origin: "https://skills.example",
      pathname: "/privacy",
      search: "?lang=ko",
      data: { legal: { ready: { kind: "privacy", revised: "2026-10-01" } } },
    });
    // Every page now links to the written pages, before the configured URL.
    const after = await (await h.request("/", { headers: BROWSER })).text();
    expect(after).toContain('<link rel="terms-of-service" href="https://skills.example/terms">');
    expect(after).toContain('<link rel="privacy-policy" href="https://skills.example/privacy">');
    expect(after).not.toContain("elsewhere.example");
    const address = await (await h.request("/gh/acme/no-such-repo", { headers: BROWSER })).text();
    expect(address).toContain('<link rel="privacy-policy" href="https://skills.example/privacy">');
    const xml = await (await h.request("/sitemap.xml")).text();
    expect(xml).toContain("<loc>https://skills.example/terms</loc>");
    expect(xml).toContain("<loc>https://skills.example/privacy?lang=ko</loc>");

    await h.legal.remove("terms");
    await h.legal.remove("privacy");
    expect(await (await h.request("/", { headers: BROWSER })).text()).toContain(
      "https://elsewhere.example/terms",
    );
  });

  it("draws the social preview of an address in the language the URL asks for, and one skill's", async () => {
    const host = createFixtureHost("web-social");
    const h = createHarness(testDatabase, { web, host });
    const address = `/gh/acme/multi-skill@${fixtureCommits("web-social").main}`;
    await h.request(`/api/v1/mounts${address}`);
    await h.snapshots.idle();

    const card = await h.request(`/social${address}?lang=ko`);
    expect(card.status).toBe(200);
    expect(card.headers.get("content-type")).toBe("image/png");
    expect(card.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(card.headers.get("vary")).toBeNull();
    const bytes = new Uint8Array(await card.arrayBuffer());
    expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect([view.getUint32(16), view.getUint32(20)]).toEqual([1200, 630]);

    // The same card is kept and answered as unchanged; without a language in the URL the card
    // follows the request, and says so.
    const again = await h.request(`/social${address}?lang=ko`, {
      headers: { "if-none-match": card.headers.get("etag") ?? "" },
    });
    expect(again.status).toBe(304);
    expect((await h.request(`/social${address}`)).headers.get("vary")).toBe("accept-language");
    expect((await h.request(`/social${address}`, { method: "HEAD" })).status).toBe(200);

    // One skill's card; a skill that is not there, and an address that is nothing, are nothing.
    const skill = await h.request(`/social${address}?skill=skills/release-notes/SKILL.md`);
    expect(skill.status).toBe(200);
    expect(skill.headers.get("etag")).not.toBe(card.headers.get("etag"));
    expect((await h.request(`/social${address}?skill=skills/none/SKILL.md`)).status).toBe(404);
    expect((await h.request("/social/gh/acme/no-such-repo")).status).toBe(404);
    expect((await h.request("/social/not%20an%20address")).status).toBe(404);
  });

  it("draws the card of a folder once the index says it holds something, and a card once for what it shows", async () => {
    const host = createFixtureHost("web-social-paths");
    const release = host.holdTrees();
    const h = createHarness(testDatabase, { web, host });
    const address = `/gh/acme/multi-skill@${fixtureCommits("web-social-paths").main}`;

    // While the commit is read, the index cannot say what a folder holds: no card of one. The
    // repository's card is drawn, and drawn once, whatever skill a link names.
    const card = await h.request(`/social${address}?lang=en`);
    expect(card.status).toBe(200);
    expect((await h.request(`/social${address}/skills?lang=en`)).status).toBe(404);
    for (const skill of ["skills/one/SKILL.md", "skills/two/SKILL.md"]) {
      const named = await h.request(`/social${address}?lang=en&skill=${skill}`);
      expect(named.status).toBe(200);
      expect(named.headers.get("etag")).toBe(card.headers.get("etag"));
    }
    release();
    await h.snapshots.idle();

    // Read: a folder that holds something has its card, under however the address was written;
    // a folder the commit does not have is nothing.
    const folder = await h.request(`/social${address}/skills?lang=en`);
    expect(folder.status).toBe(200);
    expect((await h.request(`/social${address}:skills?lang=en`)).headers.get("etag")).toBe(
      folder.headers.get("etag"),
    );
    expect((await h.request(`/social${address}/no/such/folder?lang=en`)).status).toBe(404);
    expect((await h.request(`/social${address}/skills/none?lang=en`)).status).toBe(404);
  });

  it("draws only so many cards at once, and asks the rest to come back", async () => {
    const host = createFixtureHost("web-social-busy");
    let answer: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const asked: string[] = [];
    const h = createHarness(testDatabase, {
      web,
      host,
      socialConcurrency: 1,
      // The owner's picture is fetched when the card is drawn: held, it keeps the draw going.
      fetch: async (url) => {
        asked.push(url);
        await held;
        return new Response(null, { status: 404 });
      },
    });
    const address = `/gh/acme/multi-skill@${fixtureCommits("web-social-busy").main}`;
    await h.request(`/api/v1/mounts${address}`);
    await h.snapshots.idle();

    const drawing = h.request(`/social${address}?lang=ko`);
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    const refused = await h.request(`/social${address}?lang=en`);
    expect(refused.status).toBe(503);
    expect(refused.headers.get("retry-after")).toBe("2");
    expect(refused.headers.get("cache-control")).toBe("no-store");
    expect(await refused.json()).toMatchObject({ error: { code: "social.busy" } });
    answer();
    expect((await drawing).status).toBe(200);
    expect((await h.request(`/social${address}?lang=en`)).status).toBe(200);
  });

  it("draws the social preview of a page of the documentation, with nothing to fetch for it", async () => {
    const h = createHarness(testDatabase, { web });
    const card = await h.request("/social/docs/format?lang=ko");
    expect(card.status).toBe(200);
    expect(card.headers.get("content-type")).toBe("image/png");
    expect(card.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(card.headers.get("vary")).toBeNull();
    const bytes = new Uint8Array(await card.arrayBuffer());
    expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect([view.getUint32(16), view.getUint32(20)]).toEqual([1200, 630]);
    expect(
      (
        await h.request("/social/docs/format?lang=ko", {
          headers: { "if-none-match": card.headers.get("etag") ?? "" },
        })
      ).status,
    ).toBe(304);
    // The index has a card too; without a language in the URL it follows the request.
    const index = await h.request("/social/docs");
    expect(index.status).toBe(200);
    expect(index.headers.get("vary")).toBe("accept-language");
    // A slug that is no page, or not one as written, is nothing.
    expect((await h.request("/social/docs/nothing")).status).toBe(404);
    expect((await h.request("/social/docs/Format")).status).toBe(404);
    expect((await h.request("/social/docs/format/more")).status).toBe(404);
  });

  it("answers the badge of an address with how many skills it serves", async () => {
    const host = createFixtureHost("web-badge");
    const h = createHarness(testDatabase, { web, host });
    const address = `/gh/acme/multi-skill@${fixtureCommits("web-badge").main}`;

    // Asked for before the index is ready, the badge says so and is kept only briefly.
    const early = await h.request(`/badge${address}`);
    expect(early.status).toBe(200);
    expect(early.headers.get("content-type")).toBe("image/svg+xml; charset=utf-8");
    // The first look books the indexing, and a look right after it can find nothing to wait
    // for yet (the `indexed` helper of rest.int.test.ts): ask until the index is ready.
    const mountOf = async () =>
      (await (await h.request(`/api/v1/mounts${address}`)).json()) as {
        readonly index: { readonly status: string; readonly skillCount?: number };
      };
    const deadline = Date.now() + 20_000;
    let mount = await mountOf();
    while (mount.index.status !== "ready" && Date.now() < deadline) {
      await h.snapshots.idle();
      await new Promise((resolve) => setTimeout(resolve, 50));
      mount = await mountOf();
    }
    expect(mount.index.status).toBe("ready");

    const badge = await h.request(`/badge${address}`);
    expect(badge.status).toBe(200);
    expect(badge.headers.get("content-type")).toBe("image/svg+xml; charset=utf-8");
    expect(badge.headers.get("cache-control")).toBe("public, max-age=3600");
    const svg = await badge.text();
    expect(svg).toContain(`>${mount.index.skillCount} skills</text>`);
    expect(svg).toContain(`aria-label="SkillCDN: ${mount.index.skillCount} skills"`);
    expect(svg).toContain(">SkillCDN</text>");
    if (early.headers.get("cache-control") === "public, max-age=60") {
      expect(await early.text()).toContain(">indexing</text>");
    }

    // The same badge is answered as unchanged; an address that is nothing has none.
    const again = await h.request(`/badge${address}`, {
      headers: { "if-none-match": badge.headers.get("etag") ?? "" },
    });
    expect(again.status).toBe(304);
    expect((await h.request(`/badge${address}`, { method: "HEAD" })).status).toBe(200);
    expect((await h.request("/badge/gh/acme/no-such-repo")).status).toBe(404);
    expect((await h.request("/badge/not%20an%20address")).status).toBe(404);
  });

  it("lists the featured and the vouched-for repositories in the sitemap, with the pages of their accounts, and nothing else", async () => {
    // Until the operator features something, the reference repository is featured (ADR-0028).
    const fresh = createHarness(testDatabase, { web });
    const first = await (await fresh.request("/sitemap.xml")).text();
    expect(first).toContain("<loc>https://skills.example/gh/skillcdn/skills</loc>");
    expect(first).toContain("<loc>https://skills.example/gh/skillcdn</loc>");
    const h = createHarness(testDatabase, { web });
    await h.lists.add("featured", "/gh/acme/multi-skill/skills");
    await h.lists.add("verified", "/gh/Acme/single-skill");
    await h.lists.add("featured", "/gh/acme/single-skill@main");
    // A blocked repository is never listed, whatever else says so.
    await h.lists.add("featured", "/gh/acme/private-repo");
    await h.lists.add("blocked", "/gh/acme/private-repo");
    // The sitemap comes from the lists alone; nothing has to be indexed or visited first.
    const xml = await (await h.request("/sitemap.xml")).text();
    expect(xml).toContain("<loc>https://skills.example/gh/acme/multi-skill/skills</loc>");
    expect(xml).toContain("<loc>https://skills.example/gh/acme/multi-skill/skills?lang=ko</loc>");
    expect(xml).toContain("<loc>https://skills.example/gh/acme/single-skill</loc>");
    expect(xml).toContain("<loc>https://skills.example/gh/acme/single-skill@main</loc>");
    expect(xml).not.toContain("private-repo");
    expect(xml).not.toContain("<loc>https://skills.example/gh/acme/multi-skill</loc>");
    expect(xml).not.toContain("skillcdn/skills");
    // The page of the account those repositories belong to is listed with them, once, in
    // every language (ADR-0037).
    expect(xml.split("<loc>https://skills.example/gh/acme</loc>")).toHaveLength(2);
    expect(xml.split("<loc>https://skills.example/gh/acme?lang=ko</loc>")).toHaveLength(2);
    expect(xml).not.toContain("<loc>https://skills.example/gh/skillcdn</loc>");
    expect((await h.request("/robots.txt")).status).toBe(200);
    // The page of the search box is a page of the build; the pages of the terms the operator
    // lists are added, in every language, and only where the search is there (ADR-0075).
    expect(xml).toContain("<loc>https://skills.example/search</loc>");
    expect(xml).not.toContain("/search/");
    const listed = createHarness(testDatabase, {
      web,
      hub: { ...HUB_DEFAULTS, sitemapTerms: ["card news", "decks"] },
    });
    const withTerms = await (await listed.request("/sitemap.xml")).text();
    expect(withTerms).toContain("<loc>https://skills.example/search/card%20news</loc>");
    expect(withTerms).toContain("<loc>https://skills.example/search/card%20news?lang=ko</loc>");
    expect(withTerms).toContain("<loc>https://skills.example/search/decks</loc>");
    const off = createHarness(testDatabase, {
      web,
      hub: { ...HUB_DEFAULTS, enabled: false, sitemapTerms: ["card news"] },
    });
    const offXml = await (await off.request("/sitemap.xml")).text();
    expect(offXml).not.toContain("/search/");
    expect(offXml).not.toContain("<loc>https://skills.example/search</loc>");
  });

  it("answers a search across the packs as a page of its term, kept as long as the answer is, and sends every other spelling there", async () => {
    const host = createFixtureHost("web-search");
    const h = createHarness(testDatabase, { web, host });
    // The box's own query leads to the page of the term, the term written one way, the
    // language kept; so does a spelling of the term that is not the one.
    const typed = await h.request("/search?q=++release%20%20notes+&lang=ko", { headers: BROWSER });
    expect(typed.status).toBe(301);
    expect(typed.headers.get("location")).toBe("/search/release%20notes?lang=ko");
    const spaced = await h.request("/search/release%20%20notes", { headers: BROWSER });
    expect(spaced.status).toBe(301);
    expect(spaced.headers.get("location")).toBe("/search/release%20notes");
    expect(
      (await h.request("/search?q=%20%20", { headers: BROWSER })).headers.get("location"),
    ).toBe("/search");

    // The page of a term is rendered with the results, and a cache may keep it as long as the
    // deployment keeps the answer (ADR-0075).
    const page = await h.request("/search/release%20notes", { headers: BROWSER });
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(page.headers.get("cache-control")).toBe(
      "public, max-age=60, s-maxage=300, stale-while-revalidate=300",
    );
    expect(page.headers.get("vary")).toBe("accept-language");
    const input = await inputOf(page);
    expect(input).toMatchObject({
      pathname: "/search/release%20notes",
      search: "",
      features: {},
      data: { results: { ready: { status: "ready", query: "release notes" } } },
    });
    expect(await (await h.request("/search/release%20notes?lang=ko")).text()).toContain(
      '<html lang="ko">',
    );

    // The page of the box alone is a page, revalidated like any other; what is no term is nothing.
    const bare = await h.request("/search", { headers: BROWSER });
    expect(bare.status).toBe(200);
    expect(bare.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate");
    expect(await inputOf(bare)).toMatchObject({ pathname: "/search", data: {} });
    expect((await h.request("/search/a/b", { headers: BROWSER })).status).toBe(404);
    expect((await h.request("/search/%E0%A4%A", { headers: BROWSER })).status).toBe(404);

    // Without the search there are no such pages, whatever the build has.
    const off = createHarness(testDatabase, {
      web,
      host,
      hub: { ...HUB_DEFAULTS, enabled: false },
    });
    expect((await off.request("/search", { headers: BROWSER })).status).toBe(404);
    expect((await off.request("/search/release", { headers: BROWSER })).status).toBe(404);
  });

  it("answers what is nothing with a page for browsers and with JSON for everyone else", async () => {
    const h = createHarness(testDatabase, { web });
    const page = await h.request("/no/such/page?lang=ko", { headers: BROWSER });
    expect(page.status).toBe(404);
    expect(await page.text()).toContain("Not found in Korean");

    // A client that names the protocol's media types is answered in them; one that asks for
    // anything or nothing is a browser or an unfurler as far as the server can tell, and gets the
    // page.
    const json = await h.request("/no/such/page", { headers: { accept: "application/json" } });
    expect(json.status).toBe(404);
    expect(await json.json()).toEqual({
      error: { code: "not_found", message: "There is nothing at this path." },
    });
    const bare = await h.request("/no/such/page");
    expect(bare.status).toBe(404);
    expect(bare.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect((await h.request("/routes.json")).status).toBe(404);
    expect((await h.request("/index.html")).status).toBe(404);
    expect((await h.request("/render/entry-server.js")).status).toBe(404);
  });

  it("leaves the API and the probes as they are", async () => {
    const h = createHarness(testDatabase, { web });
    expect(await (await h.request("/healthz", { headers: BROWSER })).json()).toEqual({
      status: "ok",
    });
    const missing = await h.request("/api/v1/mounts/gh/acme/no-such-repo", { headers: BROWSER });
    expect(missing.status).toBe(404);
    expect(missing.headers.get("content-type")).toContain("application/json");
    expect((await h.request("/api/v1/nothing", { headers: BROWSER })).status).toBe(404);
  });

  it("answers an app directory with the operator's token where a page would be, and with the page of nothing without one", async () => {
    const path = "/.well-known/openai-apps-challenge";
    const given = createHarness(testDatabase, { web, openaiAppsChallenge: "token-of-the-portal" });
    const response = await given.request(path, { headers: BROWSER });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/plain; charset=UTF-8");
    expect(await response.text()).toBe("token-of-the-portal");

    const none = await createHarness(testDatabase, { web }).request(path, { headers: BROWSER });
    expect(none.status).toBe(404);
    expect(none.headers.get("content-type")).toBe("text/html; charset=utf-8");
  });

  it("shows a crawler what it already holds of a public repository, and starts nothing for it", async () => {
    const host = createFixtureHost("web-crawler");
    const h = createHarness(testDatabase, { web, host, ttlMs: 0 });
    const address = "/gh/acme/with-manifest";

    // A name the deployment has not read: the page without it, which a browser fills in through
    // the API; no card, badge or icon; and nothing is asked of the git host.
    const unread = await h.request(address, { headers: CRAWLER });
    expect(unread.status).toBe(200);
    expect((await inputOf(unread)).data).toEqual({});
    for (const route of ["/social", "/badge", "/icon"]) {
      expect((await h.request(`${route}${address}`, { headers: CRAWLER })).status).toBe(404);
    }
    // The preview of a shared link is a crawler too, whatever it accepts.
    expect((await inputOf(await h.request(address, { headers: PREVIEW }))).data).toEqual({});
    expect(host.calls.getRepository).toBe(0);
    expect(host.calls.resolveRef).toBe(0);

    // A person's look reads it, as it always did.
    const first = fixtureCommits("web-crawler").main;
    await h.request(address, { headers: BROWSER });
    expect(host.calls.getRepository).toBe(1);
    const statusOf = async () =>
      (
        (await (await h.request(`/api/v1/mounts${address}`)).json()) as {
          readonly index: { readonly status: string };
        }
      ).index.status;
    const deadline = Date.now() + 20_000;
    while ((await statusOf()) !== "ready" && Date.now() < deadline) {
      await h.snapshots.idle();
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(await statusOf()).toBe("ready");
    const trees = host.calls.getTree;

    // Read now: the crawler gets the page of what it serves, its card and its badge.
    expect((await inputOf(await h.request(address, { headers: CRAWLER }))).data).toMatchObject({
      mount: { ready: { commit: first, index: { status: "ready" } } },
    });
    expect((await h.request(`/social${address}`, { headers: CRAWLER })).status).toBe(200);
    expect((await h.request(`/badge${address}`, { headers: CRAWLER })).status).toBe(200);

    // A push moves the branch: the crawler is served the commit read before, and reads nothing
    // new; the next person's look reads the newest.
    const newest = host.push();
    expect((await inputOf(await h.request(address, { headers: CRAWLER }))).data).toMatchObject({
      mount: { ready: { commit: first, index: { status: "ready" }, newest: { commit: newest } } },
    });
    expect((await h.request(`/badge${address}`, { headers: CRAWLER })).status).toBe(200);
    const before = await h.request(`/social${address}`, { headers: CRAWLER });
    expect(before.status).toBe(200);
    await h.snapshots.idle();
    expect(host.calls.getTree).toBe(trees);
    await h.request(address, { headers: BROWSER });
    await h.snapshots.idle();
    expect(host.calls.getTree).toBeGreaterThan(trees);
    // The card drawn from the commit before is another card than the newest's, whatever the ref
    // named when each was drawn.
    const after = await h.request(`/social${address}`, { headers: CRAWLER });
    expect(after.status).toBe(200);
    expect(after.headers.get("etag")).not.toBe(before.headers.get("etag"));
  });
});

describe("a server with a web build that cannot render", () => {
  it("gives browsers the frame on an address, which asks the API for the rest", async () => {
    const plain = createWebBuild(undefined, { render: false });
    const bundle = await loadWebBundle(plain.root, { publicUrl: "https://skills.example" });
    const host = createFixtureHost("web-shell");
    const h = createHarness(testDatabase, { web: bundle, host });
    const page = await h.request("/gh/acme/multi-skill?lang=ko", { headers: BROWSER });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Shell in Korean");
    expect((await h.request("/gh/acme/no-such-repo", { headers: BROWSER })).status).toBe(404);
    // Without a render module there are no words for a card, so there is no card.
    expect((await h.request("/social/gh/acme/multi-skill")).status).toBe(404);
    await h.snapshots.idle();
    plain.remove();
  });
});

describe("a server without a web build", () => {
  it("has no pages, and addresses are MCP only", async () => {
    const h = createHarness(testDatabase);
    const front = await h.request("/", { headers: BROWSER });
    expect(front.status).toBe(404);
    expect(front.headers.get("content-type")).toContain("application/json");
    const address = await h.request("/gh/acme/no-such-repo", { headers: BROWSER });
    expect(address.status).toBe(404);
    expect(await address.json()).toMatchObject({ error: { code: "mount.repo_not_found" } });
  });
});

describe("the pages of a deployment where people sign in", () => {
  const SECRET = "/gh/acme/secret-skills";

  it("renders a private repository for the person who can see it, and for nobody to keep", async () => {
    const signedIn = await loadWebBundle(build.root, {
      publicUrl: SIGN_IN_URL,
      tags: { signIn: "gh" },
    });
    const h = createHarness(testDatabase, {
      web: signedIn,
      login: createFixtureLogin(),
      host: createFixtureHost("web-private"),
    });
    const nobody = await h.request(SECRET, { headers: BROWSER });
    expect(nobody.status).toBe(404);
    expect((await inputOf(nobody)).data).toMatchObject({
      mount: { error: { status: 404, code: "mount.repo_not_found" } },
    });

    const cookie = await h.signIn("alice");
    const page = await h.request(SECRET, { headers: { ...BROWSER, cookie } });
    expect(page.status).toBe(200);
    expect(page.headers.get("cache-control")).toBe("private, no-store");
    expect(page.headers.get("vary")).toContain("accept");
    expect((await inputOf(page)).data).toMatchObject({
      mount: { ready: { repository: { name: "secret-skills", visibility: "private" } } },
    });
    // Someone signed in who cannot see it gets the page nobody gets.
    const carol = await h.request(SECRET, {
      headers: { ...BROWSER, cookie: await h.signIn("carol") },
    });
    expect(carol.status).toBe(404);
    // A public repository's page is the same for everyone, signed in or not, and may be kept.
    const open = await h.request("/gh/acme/multi-skill", { headers: { ...BROWSER, cookie } });
    expect(open.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate");
    // There is no preview, no badge and no icon of what is not public: all are asked for by nobody.
    expect((await h.request(`/social${SECRET}`)).status).toBe(404);
    expect((await h.request(`/badge${SECRET}`)).status).toBe(404);
    expect((await h.request(`/icon${SECRET}`)).status).toBe(404);
    // To a crawler, a private repository somebody opened is a name never read, page and all.
    const crawled = await h.request(SECRET, { headers: CRAWLER });
    const never = await h.request("/gh/acme/no-such-repo", { headers: CRAWLER });
    expect(crawled.status).toBe(200);
    expect(never.status).toBe(200);
    expect((await inputOf(crawled)).data).toEqual({});
    expect((await inputOf(never)).data).toEqual({});
    expect((await h.request(`/social${SECRET}`, { headers: CRAWLER })).status).toBe(404);
  });

  it("tells every page that people can sign in, and serves the pages of whoever is signed in", async () => {
    const signedIn = await loadWebBundle(build.root, {
      publicUrl: SIGN_IN_URL,
      tags: { signIn: "gh" },
    });
    const h = createHarness(testDatabase, { web: signedIn, login: createFixtureLogin() });
    expect(await (await h.request("/", { headers: BROWSER })).text()).toContain(
      '<meta name="skillcdn-auth" content="gh">',
    );
    for (const path of [
      "/account",
      "/account/repositories",
      "/oauth/consent?request=x",
      "/connect",
      "/connect/ABCD-EFGH",
    ]) {
      const page = await h.request(path, { headers: BROWSER });
      expect(page.status, path).toBe(200);
      // One document for everyone: what is a person's arrives through the REST API.
      expect(page.headers.get("cache-control"), path).toBe("public, max-age=0, must-revalidate");
      expect(await inputOf(page)).toMatchObject({ pathname: path.split("?")[0], data: {} });
    }

    // Where nobody can sign in, the pages say nothing of it and those paths are nothing.
    const plain = createHarness(testDatabase, { web });
    expect(await (await plain.request("/", { headers: BROWSER })).text()).not.toContain(
      "skillcdn-auth",
    );
    for (const path of ["/account", "/oauth/consent", "/connect", "/connect/ABCD-EFGH"]) {
      expect((await plain.request(path, { headers: BROWSER })).status, path).toBe(404);
    }
  });
});

describe("the analytics of a deployment whose proxy names the visitor's region", () => {
  /** What the Node adapter hands to the app: the socket the request arrived on. */
  const from = (remoteAddress: string) => ({ incoming: { socket: { remoteAddress } } });
  const consentOf = async (page: Response): Promise<string | undefined> =>
    /<meta name="skillcdn-analytics" content="(\w+)">/.exec(await page.text())?.[1];

  it("asks a visitor from a region that wants consent, runs for the rest, and asks whoever it cannot place", async () => {
    const tagged = await loadWebBundle(build.root, {
      publicUrl: "https://skills.example",
      tags: { googleAnalyticsId: "G-ABC123XYZ" },
    });
    const h = createHarness(testDatabase, {
      web: tagged,
      trustedProxies: ["10.0.0.0/8"],
      clientCountryHeader: "x-country",
    });
    const ask = (country: string | undefined, peer: string) =>
      h.app.request(
        "/",
        { headers: { ...BROWSER, ...(country === undefined ? {} : { "x-country": country }) } },
        from(peer),
      );
    expect(await consentOf(await ask("kr", "10.1.2.3"))).toBe("run");
    expect(await consentOf(await ask("DE", "10.1.2.3"))).toBe("ask");
    expect(await consentOf(await ask("US-CA", "10.1.2.3"))).toBe("run");
    // A proxy that could not place the visitor, and no header at all.
    expect(await consentOf(await ask("XX", "10.1.2.3"))).toBe("ask");
    expect(await consentOf(await ask(undefined, "10.1.2.3"))).toBe("ask");
    // The header is believed from the proxy only: anyone can send it.
    expect(await consentOf(await ask("KR", "203.0.113.9"))).toBe("ask");
    // Without a header configured, nobody is placed.
    const unplaced = createHarness(testDatabase, { web: tagged, trustedProxies: ["10.0.0.0/8"] });
    const page = await unplaced.app.request(
      "/",
      { headers: { ...BROWSER, "x-country": "KR" } },
      from("10.1.2.3"),
    );
    expect(await consentOf(page)).toBe("ask");
  });
});
