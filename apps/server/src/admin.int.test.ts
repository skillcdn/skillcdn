import {
  allowEverything,
  discardUsage,
  type Embedder,
  restLegalDocumentSchema,
  restShowcaseSchema,
} from "@skillcdn/core";
import {
  addUsage,
  createBlobStore,
  createJobQueue,
  ensureSnapshot,
  findRepoByAlias,
  saveRepository,
  servedEntries,
  usageDayOf,
} from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { INDEX_VERSION } from "@skillcdn/indexer";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { vectorKeyOf } from "./adapters/meaning.js";
import { embedSnapshotSlice } from "./jobs/embed-snapshot.js";
import { EMBED_QUEUE, ensureJobQueues, JOB_QUEUES } from "./jobs/queues.js";
import { UsageRecorder } from "./stats/usage-recorder.js";
import { ADMIN, operator, operatorReads } from "./testing/accounts.js";
import { createFixtureHost, fixtureCommits } from "./testing/fixture-host.js";
import { createHarness, type Harness, type HarnessOptions } from "./testing/harness.js";
import { bearer, codeOf } from "./testing/requests.js";

// The admin API (ADR-0026, ADR-0028): the operator's lists, the landing showcase with its
// uploads, the takedown, and the usage statistics, behind one token.

let testDatabase: TestDatabase;
beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});
afterAll(async () => {
  await testDatabase?.drop();
});

/** A deployment with an operator. */
const operated = (options: HarnessOptions = {}): Harness =>
  createHarness(testDatabase, { adminToken: ADMIN, ...options });

/** What the operator is answered, whatever it is: a result, or what is wrong. */
const answered = async (asked: Promise<Response>): Promise<unknown> => (await asked).json();

interface Uploaded {
  readonly sha: string;
  readonly contentType: string;
  readonly size: number;
  readonly url: string;
}
const send = (h: Harness, body: Uint8Array<ArrayBuffer> | string, contentType: string) =>
  h.request("/admin/v1/media", {
    method: "POST",
    headers: { ...bearer(ADMIN), "content-type": contentType },
    body,
  });
const upload = async (h: Harness, text: string, contentType: string): Promise<Uploaded> => {
  const sent = await send(h, text, contentType);
  expect(sent.status).toBe(200);
  return (await sent.json()) as Uploaded;
};
/** What shows each of these uploads, as the operator's list of them says. */
const usersOf = async (h: Harness, ...uploads: Uploaded[]) => {
  const { items } = await operatorReads<{ items: { sha: string; usedBy: string[] }[] }>(
    h,
    "/media",
  );
  return uploads.map(({ sha }) => items.find((item) => item.sha === sha)?.usedBy);
};
/** Removes something the operator wrote, and answers with the status. */
const remove = async (h: Harness, path: string): Promise<number> =>
  (await operator(h, "DELETE", path)).status;

describe("the usage statistics over the admin API", () => {
  it("answer the deployment's totals, the rankings and one repository, naming public repositories only", async () => {
    const DAY = "2026-08-20";
    const clock = { now: () => new Date(`${DAY}T12:00:00Z`) };
    const stats = new UsageRecorder({
      database: testDatabase.database,
      clock,
      logger: pino({ level: "silent" }),
    });
    const h = operated({ host: createFixtureHost("admin-usage"), stats, clock });
    const commit = fixtureCommits("admin-usage").main;
    const client = await h.connect(`/gh/acme/multi-skill@${commit}`, { peer: "203.0.113.20" });
    await client.callTool({
      name: "load_skill",
      arguments: { path: "skills/release-notes/SKILL.md" },
    });
    await client.callTool({
      name: "read_repo_file",
      arguments: { path: "docs/getting-started.md" },
    });
    await client.close();
    await h.snapshots.idle();
    // A repository that is not public, counted under the same account: never named.
    const counted = await findRepoByAlias(testDatabase.database, {
      host: "gh",
      owner: "acme",
      repo: "multi-skill",
    });
    if (counted === undefined) {
      throw new Error("the repository was not saved");
    }
    const secret = await saveRepository(
      testDatabase.database,
      { host: "gh", owner: "acme", repo: "secret-usage" },
      {
        ...counted.repository,
        hostRepoId: "990001",
        name: "secret-usage",
        visibility: "private",
      },
      clock.now(),
    );
    await addUsage(
      testDatabase.database,
      [
        {
          scope: { accountId: secret.accountId, repoId: secret.id },
          day: DAY,
          metric: "skill_load",
          subject: "skills/hidden",
          count: 1000,
        },
      ],
      clock.now(),
    );
    await stats.flush();

    const range = `from=${DAY}&to=${DAY}`;
    expect(await operatorReads(h, `/usage?${range}`)).toEqual({
      from: DAY,
      to: DAY,
      items: [
        { day: DAY, metric: "connection", subject: "", count: 1 },
        { day: DAY, metric: "file_read", subject: "", count: 1 },
        { day: DAY, metric: "skill_load", subject: "", count: 1 },
        { day: DAY, metric: "tool_call", subject: "load_skill", count: 1 },
        { day: DAY, metric: "tool_call", subject: "read_repo_file", count: 1 },
      ],
    });
    const repository = {
      address: "/gh/acme/multi-skill",
      host: "gh",
      owner: "Acme",
      name: "multi-skill",
    };
    expect(await operatorReads(h, `/usage/repositories?metric=tool_call&${range}`)).toEqual({
      from: DAY,
      to: DAY,
      metric: "tool_call",
      items: [{ ...repository, count: 2 }],
    });
    expect(await operatorReads(h, `/usage/subjects?metric=skill_load&${range}&limit=5`)).toEqual({
      from: DAY,
      to: DAY,
      metric: "skill_load",
      items: [{ ...repository, subject: "skills/release-notes", count: 1 }],
    });
    expect(await operatorReads(h, `/usage/gh/Acme/Multi-Skill?${range}`)).toEqual({
      address: "/gh/acme/multi-skill",
      from: DAY,
      to: DAY,
      items: [
        { metric: "connection", subject: "", count: 1 },
        { metric: "file_read", subject: "docs/getting-started.md", count: 1 },
        { metric: "skill_load", subject: "skills/release-notes", count: 1 },
        { metric: "tool_call", subject: "load_skill", count: 1 },
        { metric: "tool_call", subject: "read_repo_file", count: 1 },
      ],
    });
    // Without days, the last thirty.
    expect(await operatorReads(h, "/usage/repositories?metric=client")).toEqual({
      from: "2026-07-22",
      to: DAY,
      metric: "client",
      items: [],
    });

    // What is wrong with a request is said; what is not public, or nothing, is not there.
    for (const [status, code, path] of [
      [400, "usage.invalid_range", "?from=2026-08-20&to=2026-08-19"],
      [400, "usage.invalid_range", "?from=2026-02-30"],
      [400, "usage.invalid_range", "?from=20-1-1"],
      [400, "usage.invalid_range", "?from=2020-01-01&to=2026-08-20"],
      [400, "usage.invalid_metric", "/repositories"],
      [400, "usage.invalid_metric", "/repositories?metric=nothing"],
      [400, "usage.invalid_metric", "/subjects?metric=client"],
      [400, "usage.invalid_limit", "/subjects?metric=skill_load&limit=0"],
      [400, "usage.invalid_limit", "/subjects?metric=skill_load&limit=x"],
      [404, "usage.unknown_repository", `/gh/acme/secret-usage?${range}`],
      [404, "usage.unknown_repository", `/gh/acme/nothing?${range}`],
      [400, "operator.invalid_address", "/not-an-address"],
      [400, "operator.invalid_address", "/gh/acme/multi-skill@main"],
    ] as const) {
      const response = await operator(h, "GET", `/usage${path}`);
      expect([path, response.status, await codeOf(response)]).toEqual([path, status, code]);
    }
  });
});

describe("the admin API", () => {
  it("does not exist without a token, and refuses every other token with one", async () => {
    const without = createHarness(testDatabase);
    expect((await without.request("/admin/v1/repositories")).status).toBe(404);
    expect((await operator(without, "GET", "/repositories")).status).toBe(404);

    const h = operated();
    for (const headers of [{}, bearer("wrong"), { authorization: ADMIN }]) {
      const refused = await h.request("/admin/v1/repositories", { headers });
      expect(refused.status).toBe(401);
      expect(refused.headers.get("www-authenticate")).toContain("Bearer");
      expect(await codeOf(refused)).toBe("admin.unauthorized");
    }
    const allowed = await operator(h, "GET", "/repositories");
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("cache-control")).toBe("no-store");
  });

  it("adds, lists and removes entries, and writes them as addresses", async () => {
    const h = operated();
    const put = (kind: string, address: string) =>
      operator(h, "PUT", `/repositories/${kind}${address}`);
    expect(await answered(put("verified", "/gh/Acme/Single-Skill"))).toEqual({
      kind: "verified",
      address: "/gh/acme/single-skill",
    });
    expect(await answered(put("featured", "/gh/acme/multi-skill@main/skills"))).toEqual({
      kind: "featured",
      address: "/gh/acme/multi-skill@main/skills",
    });
    expect((await put("verified", "/gh/Acme/Single-Skill")).status).toBe(200);
    // A vouched-for or blocked repository is a repository, not a ref or a path.
    const refused = await put("blocked", "/gh/acme/multi-skill@main");
    expect(refused.status).toBe(400);
    expect(await codeOf(refused)).toBe("operator.invalid_address");
    expect((await put("blocked", "/not an address")).status).toBe(400);
    expect((await put("banned", "/gh/acme/multi-skill")).status).toBe(404);

    expect(await operatorReads(h, "/repositories")).toMatchObject({
      items: [
        { kind: "verified", address: "/gh/acme/single-skill" },
        { kind: "featured", address: "/gh/acme/multi-skill@main/skills" },
      ],
    });
    expect(await operatorReads(h, "/repositories?kind=featured")).toMatchObject({
      items: [{ kind: "featured" }],
    });
    expect((await operator(h, "GET", "/repositories?kind=other")).status).toBe(400);

    const entry = "/repositories/verified/gh/acme/single-skill";
    expect(await answered(operator(h, "DELETE", entry))).toEqual({
      kind: "verified",
      address: "/gh/acme/single-skill",
      removed: true,
    });
    expect(await remove(h, entry)).toBe(404);
    expect(await h.lists.all("verified")).toEqual([]);
  });

  it("purges what was indexed for a repository, and the bodies nothing references", async () => {
    const host = createFixtureHost("admin-purge");
    const h = operated({ host });
    const commit = fixtureCommits("admin-purge").main;
    const client = await h.connect(`/gh/acme/single-skill@${commit}`);
    await client.close();
    await h.snapshots.idle();
    expect((await h.request(`/api/v1/mounts/gh/acme/single-skill@${commit}`)).status).toBe(200);

    // What the deployment keeps of it, as the operator reads it: one index, of a pinned commit,
    // which no ref that moves holds.
    const kept = async () => {
      const { items } = await operatorReads<{ items: Record<string, unknown>[] }>(
        h,
        "/indexes/repositories?limit=500",
      );
      return items.find((item) => item.address === "/gh/acme/single-skill");
    };
    const item = await kept();
    expect(item).toMatchObject({
      address: "/gh/acme/single-skill",
      visibility: "public",
      tier: "skills",
      snapshots: 1,
      held: 0,
      refs: 0,
    });
    expect(item?.entries).toBeGreaterThan(0);
    expect(Date.parse(String(item?.lastReadAt))).not.toBeNaN();
    expect((await operator(h, "GET", "/indexes/repositories?limit=0")).status).toBe(400);
    expect((await h.request("/admin/v1/indexes/repositories")).status).toBe(401);

    expect((await operator(h, "POST", "/purge/gh/acme/never-seen")).status).toBe(404);
    const purged = await operator(h, "POST", "/purge/gh/acme/single-skill");
    expect(purged.status).toBe(200);
    expect(await purged.json()).toMatchObject({ snapshots: 1 });
    expect(await kept()).toBeUndefined();
    // The next request indexes the repository again, unless it is blocked as well.
    await h.lists.add("blocked", "/gh/acme/single-skill");
    expect((await h.request(`/api/v1/mounts/gh/acme/single-skill@${commit}`)).status).toBe(404);
    expect(host.calls.getTree).toBe(1);
  });
});

describe("the landing showcase in the admin API (ADR-0028)", () => {
  it("stores an upload by the hash of its bytes, and serves it to everyone, immutably, in ranges", async () => {
    const h = operated();
    expect((await send(h, "hello", "text/plain")).status).toBe(415);
    expect((await send(h, new Uint8Array(), "image/png")).status).toBe(400);
    const text = "not really a picture, but served like one";
    const bytes = new TextEncoder().encode(text);
    const uploaded = await upload(h, text, "image/png; charset=binary");
    expect(uploaded.sha).toMatch(/^[0-9a-f]{64}$/);
    expect(uploaded).toMatchObject({
      contentType: "image/png",
      size: bytes.byteLength,
      url: `/media/${uploaded.sha}`,
    });
    // The same bytes again are the same upload, whatever type they are sent as.
    expect(await upload(h, text, "image/webp")).toMatchObject({
      sha: uploaded.sha,
      contentType: "image/png",
    });

    const served = await h.request(uploaded.url);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/png");
    expect(served.headers.get("cache-control")).toContain("immutable");
    expect(served.headers.get("accept-ranges")).toBe("bytes");
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(bytes);
    const part = await h.request(uploaded.url, { headers: { range: "bytes=4-9" } });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe(`bytes 4-9/${bytes.byteLength}`);
    expect(await part.text()).toBe("really");
    const etag = served.headers.get("etag") ?? "";
    expect((await h.request(uploaded.url, { headers: { "if-none-match": etag } })).status).toBe(
      304,
    );
    const head = await h.request(uploaded.url, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.headers.get("content-length")).toBe(String(bytes.byteLength));
    expect((await h.request(`/media/${"0".repeat(64)}`)).status).toBe(404);
    expect((await h.request("/media/not-a-hash")).status).toBe(404);

    // Anyone may read an upload; only the operator may list or remove one.
    expect((await h.request("/admin/v1/media")).status).toBe(401);
    expect(await operatorReads(h, "/media")).toMatchObject({
      items: [{ sha: uploaded.sha, usedBy: [] }],
    });
    expect(await remove(h, `/media/${uploaded.sha}`)).toBe(200);
    expect((await h.request(uploaded.url)).status).toBe(404);
  });

  it("writes an entry from uploads, shows it to everyone, and keeps an upload an entry uses", async () => {
    const h = operated();
    const poster = await upload(h, "poster", "image/webp");
    const clip = await upload(h, "clip", "video/mp4");
    const entry = {
      address: "/gh/Acme/Multi-Skill@main/skills",
      position: 1,
      width: 640,
      height: 480,
      durationMs: 8000,
      published: "2026-10-01",
      media: { poster: poster.sha, clip: clip.sha },
      texts: {
        en: {
          title: "A spring ad",
          body: "One picture in, an ad out.",
          tags: ["Ready to post"],
          action: "Make one",
        },
      },
    };
    const put = (more: object, id = "spring") =>
      operator(h, "PUT", `/showcase/${id}`, { ...entry, ...more });

    // What is wrong is said, and nothing is written.
    expect(await codeOf(await put({}, "Spring Ad"))).toBe("showcase.invalid_id");
    for (const [wrong, error] of [
      [
        { media: { poster: "e".repeat(64) } },
        { code: "showcase.media_missing", problems: ["e".repeat(64)] },
      ],
      [
        { media: { poster: clip.sha } },
        { code: "showcase.media_wrong_kind", problems: ["poster: video/mp4"] },
      ],
      [
        { durationMs: undefined },
        { code: "showcase.invalid", problems: [expect.stringContaining("media.clip")] },
      ],
      [{ texts: {} }, { code: "showcase.invalid" }],
      [{ address: "/not an address" }, { code: "operator.invalid_address" }],
      [
        { link: "ftp://x" },
        { code: "showcase.invalid", problems: [expect.stringContaining("link")] },
      ],
    ] as const) {
      const refused = await put(wrong);
      expect(refused.status, JSON.stringify(wrong)).toBe(400);
      expect(await refused.json()).toMatchObject({ error });
    }
    const notJson = await h.request("/admin/v1/showcase/spring", {
      method: "PUT",
      headers: bearer(ADMIN),
      body: "{",
    });
    expect(notJson.status).toBe(400);
    expect(await answered(h.request("/api/v1/showcase"))).toEqual({ items: [], organizations: [] });

    const written = await put({});
    expect(written.status).toBe(200);
    expect(await written.json()).toMatchObject({
      id: "spring",
      address: "/gh/acme/multi-skill@main/skills",
      link: null,
      origin: "pack",
      position: 1,
      durationMs: 8000,
      published: "2026-10-01",
      media: {
        poster: { url: poster.url, type: "image/webp" },
        clip: { url: clip.url, type: "video/mp4" },
        animation: null,
        social: null,
      },
      texts: {
        en: { title: "A spring ad", tags: ["Ready to post"], requirement: null, demo: null },
      },
    });
    const shown = await h.request("/api/v1/showcase");
    expect(shown.headers.get("cache-control")).toBe("no-store");
    const body = restShowcaseSchema.parse(await shown.json());
    expect(body.items.map((item) => item.id)).toEqual(["spring"]);
    expect(await operatorReads(h, "/showcase")).toEqual(body);
    expect(await usersOf(h, poster, clip)).toEqual([["spring"], ["spring"]]);

    // Replacing an entry replaces its slots; an upload in use stays; removing the entry frees it.
    // The result itself may be linked, here a document the operator uploaded, and the entry
    // may be a builder's own case.
    const deck = await upload(h, "%PDF-1.7 not really", "application/pdf");
    expect(await answered(put({ media: { poster: deck.sha } }))).toMatchObject({
      error: { code: "showcase.media_wrong_kind", problems: ["poster: application/pdf"] },
    });
    await put({
      link: deck.url,
      origin: "builder",
      media: { poster: poster.sha },
      durationMs: null,
      published: null,
    });
    const replaced = restShowcaseSchema.parse(await answered(h.request("/api/v1/showcase")));
    expect(replaced.items[0]?.media.clip).toBeNull();
    expect(replaced.items[0]).toMatchObject({
      link: deck.url,
      linkType: "application/pdf",
      origin: "builder",
    });
    expect((await h.request(deck.url)).headers.get("content-type")).toBe("application/pdf");
    expect(await remove(h, `/media/${deck.sha}`)).toBe(200);
    const inUse = await operator(h, "DELETE", `/media/${poster.sha}`);
    expect(inUse.status).toBe(409);
    expect(await codeOf(inUse)).toBe("media.in_use");
    expect(await remove(h, `/media/${clip.sha}`)).toBe(200);
    expect(await remove(h, `/media/${clip.sha}`)).toBe(404);
    expect((await h.request(clip.url)).status).toBe(404);
    expect(await remove(h, "/showcase/spring")).toBe(200);
    expect(await remove(h, "/showcase/spring")).toBe(404);
    expect(await remove(h, `/media/${poster.sha}`)).toBe(200);
    expect(await answered(h.request("/api/v1/showcase"))).toEqual({ items: [], organizations: [] });
  });

  it("cuts an entry's result per language, each cut from uploads of its own", async () => {
    const h = operated();
    const poster = await upload(h, "poster", "image/webp");
    const clip = await upload(h, "clip", "video/mp4");
    const koClip = await upload(h, "clip ko", "video/mp4");
    const koPoster = await upload(h, "poster ko", "image/webp");
    const entry = {
      address: "/gh/acme/skills",
      width: 720,
      height: 1280,
      durationMs: 17_600,
      published: "2026-10-29",
      link: clip.url,
      media: { poster: poster.sha, clip: clip.sha },
      texts: { en: { title: "Card news", body: "Eight slides.", action: "See the result" } },
      cuts: { ko: { link: koClip.url, media: { clip: koClip.sha, poster: koPoster.sha } } },
    };
    const put = (more: object) => operator(h, "PUT", "/showcase/cards", { ...entry, ...more });

    // A cut is checked as the entry is: its uploads must exist and fit their slots, and it is
    // named by a language tag.
    for (const [cuts, error] of [
      [
        { ko: { media: { clip: "f".repeat(64) } } },
        { code: "showcase.media_missing", problems: ["f".repeat(64)] },
      ],
      [
        { ko: { media: { clip: koPoster.sha } } },
        { code: "showcase.media_wrong_kind", problems: ["cuts.ko.clip: image/webp"] },
      ],
      [
        { Korean: entry.cuts.ko },
        { code: "showcase.invalid", problems: [expect.stringContaining("cuts")] },
      ],
    ] as const) {
      expect(await answered(put({ cuts }))).toMatchObject({ error });
    }

    const written = await put({});
    expect(written.status).toBe(200);
    expect(await written.json()).toMatchObject({
      id: "cards",
      link: clip.url,
      media: { clip: { url: clip.url }, poster: { url: poster.url }, animation: null },
      cuts: {
        ko: {
          link: koClip.url,
          media: {
            clip: { url: koClip.url, type: "video/mp4" },
            poster: { url: koPoster.url, type: "image/webp" },
            animation: null,
            social: null,
          },
        },
      },
    });
    const shown = restShowcaseSchema.parse(await answered(h.request("/api/v1/showcase")));
    expect(shown.items[0]?.cuts?.ko?.media.clip?.url).toBe(koClip.url);
    // The cut's uploads are in use as the entry's own are, and are freed with the entry.
    expect(await usersOf(h, koClip)).toEqual([["cards"]]);
    expect(await remove(h, `/media/${koClip.sha}`)).toBe(409);
    expect(await remove(h, "/showcase/cards")).toBe(200);
    for (const file of [koClip, koPoster, clip, poster]) {
      expect(await remove(h, `/media/${file.sha}`)).toBe(200);
    }
  });

  it("names organizations beside the showcase, each with an upload as its mark", async () => {
    const h = operated();
    const mark = await upload(h, "a mark", "image/png");
    const clip = await upload(h, "a clip", "video/mp4");
    const organization = { name: "Acme", url: "https://acme.example", logo: mark.sha };
    const put = (id: string, more: object) =>
      operator(h, "PUT", `/organizations/${id}`, { ...organization, ...more });
    expect(await codeOf(await put("Acme Corp", {}))).toBe("organization.invalid_id");
    for (const [wrong, error] of [
      [{ url: "acme.example" }, { code: "organization.invalid" }],
      [
        { logo: "e".repeat(64) },
        { code: "organization.media_missing", problems: ["e".repeat(64)] },
      ],
      [
        { logo: clip.sha },
        { code: "organization.media_wrong_kind", problems: ["logo: video/mp4"] },
      ],
    ] as const) {
      expect(await answered(put("acme", wrong))).toMatchObject({ error });
    }
    const written = await put("acme", { position: 2 });
    expect(written.status).toBe(200);
    expect(await written.json()).toEqual({
      id: "acme",
      name: "Acme",
      url: "https://acme.example",
      logo: { url: mark.url, type: "image/png" },
      position: 2,
    });
    await put("zed", { name: "Zed", url: "https://zed.example", position: 1 });
    const shown = restShowcaseSchema.parse(await answered(h.request("/api/v1/showcase")));
    expect(shown.organizations?.map((found) => found.id)).toEqual(["zed", "acme"]);
    expect(await operatorReads(h, "/organizations")).toEqual({ items: shown.organizations });
    // The mark is held while an organization shows it.
    expect(await remove(h, `/media/${mark.sha}`)).toBe(409);
    expect(await remove(h, "/organizations/zed")).toBe(200);
    expect(await remove(h, "/organizations/zed")).toBe(404);
    expect(await remove(h, "/organizations/acme")).toBe(200);
    expect(await remove(h, `/media/${mark.sha}`)).toBe(200);
    expect(await remove(h, `/media/${clip.sha}`)).toBe(200);
    expect(await answered(h.request("/api/v1/showcase"))).toEqual({ items: [], organizations: [] });
  });
});

describe("the deployment's own pages in the admin API (ADR-0029)", () => {
  it("writes the terms and the privacy policy as Markdown per language, and serves them to everyone", async () => {
    const h = operated();
    const put = (body: unknown, kind = "terms") => operator(h, "PUT", `/legal/${kind}`, body);
    const x = { en: { title: "A title", body: "x" } };
    expect((await h.request("/api/v1/legal/terms")).status).toBe(404);
    expect((await h.request("/api/v1/legal/imprint")).status).toBe(404);
    expect((await put({ texts: x }, "imprint")).status).toBe(404);
    const empty = await put({ texts: {} });
    expect(empty.status).toBe(400);
    expect(await codeOf(empty)).toBe("legal.invalid");
    expect((await put({ revised: "yesterday", texts: x })).status).toBe(400);

    const texts = {
      en: { title: "Terms of service", body: "Be **kind**." },
      ko: { title: "이용약관", body: "친절하세요." },
    };
    const written = await put({ revised: "2026-10-01", texts });
    expect(written.status).toBe(200);
    expect(await written.json()).toEqual({ kind: "terms", revised: "2026-10-01", texts });
    const shown = await h.request("/api/v1/legal/terms");
    expect(shown.status).toBe(200);
    expect(shown.headers.get("cache-control")).toBe("no-store");
    expect(restLegalDocumentSchema.parse(await shown.json()).texts.ko?.title).toBe("이용약관");
    expect(await operatorReads(h, "/legal")).toEqual({
      items: [{ kind: "terms", revised: "2026-10-01", texts }],
    });
    // Replaced as a whole: a language left out is gone.
    await put({ texts: { en: texts.en } });
    expect(await answered(h.request("/api/v1/legal/terms"))).toEqual({
      kind: "terms",
      revised: null,
      texts: { en: texts.en },
    });

    expect(await remove(h, "/legal/terms")).toBe(200);
    expect(await remove(h, "/legal/terms")).toBe(404);
    expect((await h.request("/api/v1/legal/terms")).status).toBe(404);
  });
});

describe("the pictures of addresses in the admin API (ADR-0031)", () => {
  it("keeps one picture per address, an upload or a URL, and frees an upload only when nothing shows it", async () => {
    const h = operated();
    const SKILL = "/gh/acme/single-skill";
    const put = (address: string, body: unknown) => operator(h, "PUT", `/images${address}`, body);

    // One source, and only one: an upload by hash or an https URL.
    for (const body of [
      {},
      { url: "http://example.com/a.png" },
      { url: "https://example.com/a b.png" },
      { media: "not-a-hash" },
      { url: "https://example.com/a.png", media: "a".repeat(64) },
      { url: "https://example.com/a.png", extra: true },
    ]) {
      const refused = await put(SKILL, body);
      expect(refused.status).toBe(400);
      expect(await codeOf(refused)).toBe("image.invalid");
    }
    expect((await put("/not an address", { url: "https://example.com/a.png" })).status).toBe(400);
    expect(await codeOf(await put(SKILL, { media: "b".repeat(64) }))).toBe("image.media_missing");
    const clip = await upload(h, "a clip of an address", "video/mp4");
    expect(await codeOf(await put(SKILL, { media: clip.sha }))).toBe("image.media_wrong_kind");

    const picture = await upload(h, "a picture of an address", "image/png");
    const written = await put("/gh/Acme/Single-Skill", { media: picture.sha });
    expect(written.status).toBe(200);
    expect(await written.json()).toMatchObject({
      address: SKILL,
      media: picture.sha,
      url: picture.url,
    });
    expect(
      await answered(
        put("/gh/acme/multi-skill@main/skills", { url: "https://example.com/skills.png" }),
      ),
    ).toMatchObject({
      address: "/gh/acme/multi-skill@main/skills",
      media: null,
      url: "https://example.com/skills.png",
    });
    expect(await operatorReads(h, "/images")).toMatchObject({
      items: [
        { address: SKILL, url: picture.url },
        { address: "/gh/acme/multi-skill@main/skills", url: "https://example.com/skills.png" },
      ],
    });

    // The upload is in use until the picture is replaced or removed.
    expect(await remove(h, `/media/${picture.sha}`)).toBe(409);
    expect(await usersOf(h, picture)).toEqual([[SKILL]]);
    expect(await answered(put(SKILL, { url: "https://example.com/single.png" }))).toMatchObject({
      media: null,
      url: "https://example.com/single.png",
    });
    expect(await remove(h, `/media/${picture.sha}`)).toBe(200);
    expect(await answered(operator(h, "DELETE", `/images${SKILL}`))).toEqual({
      address: SKILL,
      removed: true,
    });
    expect(await remove(h, `/images${SKILL}`)).toBe(404);
    expect(await remove(h, "/images/gh/acme/multi-skill@main/skills")).toBe(200);
    expect(await remove(h, `/media/${clip.sha}`)).toBe(200);
  });
});

describe("the search by meaning in the admin API (ADR-0064)", () => {
  const DIMENSIONS = 8;
  /** An embedder in the process: every text points one way, by its length. */
  const embedder: Embedder = {
    model: "admin-fake",
    dimensions: DIMENSIONS,
    maxTexts: 16,
    maxTextChars: 8000,
    maxBatchChars: 32_000,
    async embed(texts) {
      return {
        vectors: texts.map((text) => {
          const vector = new Float32Array(DIMENSIONS);
          vector[text.length % DIMENSIONS] = 1;
          return vector;
        }),
        tokens: texts.length * 10,
      };
    },
  };
  const KEY = vectorKeyOf(embedder);
  interface State {
    readonly configured: unknown;
    readonly vectors: boolean;
    readonly pending: number | null;
    readonly queues: { readonly name: string; readonly queued: number }[] | null;
    readonly failures: unknown[] | null;
  }
  interface Repositories {
    readonly items: {
      readonly address: string;
      readonly visibility: string;
      readonly snapshots: number;
      readonly completed: number;
      readonly sections: number;
      readonly bytes: number;
    }[];
  }
  interface Usage {
    readonly items: { readonly day: string; readonly tokens: number }[];
  }

  it("says it is not configured, and has no queue to ask, where the search by meaning is off", async () => {
    const h = operated({ host: createFixtureHost("admin-meaning-off") });
    const state = await operatorReads<State>(h, "/embeddings");
    expect(state).toMatchObject({ configured: null, pending: null, queues: null, failures: null });
    expect(typeof state.vectors).toBe("boolean");
    // Without the search by meaning there is no queue: what is said is how an address is indexed.
    const unqueued = await operator(h, "POST", "/embeddings/index/gh/acme/single-skill");
    expect(unqueued.status).toBe(503);
    expect(await unqueued.json()).toMatchObject({
      error: {
        code: "embeddings.unavailable",
        message: expect.stringContaining("indexed when it is next read"),
      },
    });
    const nothing = { ...KEY, items: [] };
    expect((await operator(h, "POST", "/embeddings/import", nothing)).status).toBe(503);
    expect(await operatorReads(h, "/embeddings/repositories")).toEqual({ items: [] });
  });

  it("reads the queues, designates a repository, shows where the embedding went and what it took, and imports vectors", async () => {
    const jobs = await createJobQueue(testDatabase.database, { role: "api", onError: () => {} });
    await ensureJobQueues(jobs);
    try {
      const host = createFixtureHost("admin-meaning");
      const commit = fixtureCommits("admin-meaning").main;
      const h = operated({
        host,
        embedding: { jobs, key: KEY, scope: "public", vectors: true },
        meaning: { embedder, reranker: undefined, rerankCandidates: undefined, key: KEY },
      });
      // Indexing queues the embedding; no worker runs here, so the job waits.
      const client = await h.connect(`/gh/acme/document-pack@${commit}`);
      await client.callTool({ name: "browse_repo", arguments: {} });
      await client.close();
      await h.snapshots.idle();

      const state = await operatorReads<State>(h, "/embeddings");
      expect(state).toMatchObject({
        configured: { model: KEY.model, dimensions: DIMENSIONS, scope: "public", reranker: null },
        vectors: true,
        failures: [],
      });
      // Every served public snapshot of this database is still to embed under this key.
      const pending = state.pending ?? 0;
      expect(pending).toBeGreaterThanOrEqual(1);
      const queues = state.queues ?? [];
      expect(queues.map((queue) => queue.name).sort()).toEqual([...JOB_QUEUES].sort());
      expect(queues.find((queue) => queue.name === EMBED_QUEUE)?.queued).toBe(1);

      // Designated: queued once, and not again while it waits.
      const designate = (address: string) => operator(h, "POST", `/embeddings/index${address}`);
      const designated = await designate("/gh/acme/single-skill");
      expect(designated.status).toBe(202);
      expect(await designated.json()).toEqual({ address: "/gh/acme/single-skill", queued: true });
      expect(await answered(designate("/gh/acme/single-skill"))).toMatchObject({ queued: false });
      // A pack of the deployment's directory is asked for by its address as well: how a pack
      // just written there is read at once, and not at the worker's next look.
      const pack = await designate("/local/acme/handbook");
      expect(pack.status).toBe(202);
      expect(await pack.json()).toEqual({ address: "/local/acme/handbook", queued: true });
      expect((await designate("/gh/acme/single-skill/skills")).status).toBe(400);

      // Embedded as the worker would embed it: where it went, and what it took.
      const known = await findRepoByAlias(testDatabase.database, {
        host: "gh",
        owner: "acme",
        repo: "document-pack",
      });
      if (known === undefined) throw new Error("the pack was not resolved");
      const repo = { accountId: known.accountId, repoId: known.id };
      const snapshot = await ensureSnapshot(
        testDatabase.database,
        repo,
        commit,
        INDEX_VERSION,
        new Date(),
      );
      const scope = { accountId: repo.accountId, snapshotId: snapshot.id };
      const embedded = await embedSnapshotSlice(
        {
          database: testDatabase.database,
          blobs: createBlobStore(testDatabase.database),
          embedder,
          policy: { scope: "public", entitlements: allowEverything },
          lists: h.lists,
          usage: discardUsage,
          clock: { now: () => new Date() },
          logger: pino({ level: "silent" }),
        },
        { ...scope, repoId: repo.repoId, commitSha: commit, key: KEY, reason: "indexed" },
      );
      expect(embedded).toMatchObject({ status: "embedded", next: undefined });

      const repositories = await operatorReads<Repositories>(h, "/embeddings/repositories");
      expect(repositories.items).toHaveLength(1);
      expect(repositories.items[0]).toMatchObject({
        address: "/gh/acme/document-pack",
        visibility: "public",
        snapshots: 1,
        completed: 1,
      });
      expect(repositories.items[0]?.sections).toBeGreaterThan(0);
      expect(repositories.items[0]?.bytes).toBeGreaterThan(0);
      const usage = await operatorReads<Usage>(h, "/embeddings/usage");
      expect(usage.items).toHaveLength(1);
      expect(usage.items[0]).toMatchObject({ day: usageDayOf(new Date()) });
      expect(usage.items[0]?.tokens).toBeGreaterThan(0);
      const after = await operatorReads<State>(h, "/embeddings");
      expect(after.pending).toBe(pending - 1);

      // Imports: vectors of a stored body under the deployment's key; anything else is refused.
      const body = (await servedEntries(testDatabase.database, scope)).find(
        (entry) => entry.kind === "markdown",
      );
      if (body === undefined) throw new Error("a document");
      const post = (payload: unknown) => operator(h, "POST", "/embeddings/import", payload);
      const item = {
        blobSha: body.blobSha,
        section: 99,
        heading: ["Imported"],
        offset: 0,
        length: 10,
        vector: Array.from({ length: DIMENSIONS }, (_, at) => (at === 0 ? 1 : 0)),
      };
      const vectors = { ...KEY, items: [item] };
      expect(await answered(post(vectors))).toEqual({ written: 1, skipped: 0 });
      expect(await answered(post(vectors))).toEqual({ written: 0, skipped: 1 });
      // A skill's head comes in under the number of the head (ADR-0094), and nothing below it.
      const head = { ...item, section: -1, heading: [], length: 0 };
      expect(await answered(post({ ...KEY, items: [head] }))).toEqual({ written: 1, skipped: 0 });
      expect((await post({ ...KEY, items: [{ ...item, section: -2 }] })).status).toBe(400);
      expect((await post({ ...KEY, model: "another-model", items: [item] })).status).toBe(409);
      expect((await post({ ...KEY, items: [{ ...item, vector: [1, 0] }] })).status).toBe(400);
      const unknown = await post({ ...KEY, items: [{ ...item, blobSha: "f".repeat(40) }] });
      expect(unknown.status).toBe(400);
      expect(await unknown.json()).toMatchObject({
        error: { code: "embeddings.unknown_bodies", blobShas: ["f".repeat(40)] },
      });
      expect((await post({ nonsense: true })).status).toBe(400);
    } finally {
      await jobs.stop({ timeoutMs: 1000 });
    }
  });
});
