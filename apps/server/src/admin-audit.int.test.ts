import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Embedder } from "@skillcdn/core";
import {
  type AuditEventRecord,
  createJobQueue,
  deleteAuditEventsBefore,
  ensureSnapshot,
  findRepoByAlias,
  listAuditEvents,
  servedEntries,
} from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { INDEX_VERSION } from "@skillcdn/indexer";
import { Hono } from "hono";
import { pino } from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { vectorKeyOf } from "./adapters/meaning.js";
import { PACK_TOKEN_PREFIX } from "./auth/pack-tokens.js";
import { purgeByAddress, registerAdminOperations } from "./http/admin.js";
import type { AppEnv } from "./http/request-context.js";
import { Janitor } from "./janitor.js";
import { ensureJobQueues } from "./jobs/queues.js";
import { EmbeddingReads } from "./jobs/reads.js";
import { parseRateLimits } from "./limits/limits.js";
import { UsageReads } from "./stats/usage-reads.js";
import { createFixtureHost, fixtureCommits } from "./testing/fixture-host.js";
import { createHarness, type Harness } from "./testing/harness.js";

// The audit record (ADR-0170): every request to the admin API that changes something leaves one
// event, with who acted, from where, what, on what and how it ended, and never a secret; a
// request refused at the operator's door leaves one too, while the door counts it; reads leave
// none. The record is read newest first, a page after another, by action and by time; no route
// changes it; and only its age removes an event.

let testDatabase: TestDatabase;
let packsRoot: string;
beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  packsRoot = mkdtempSync(join(tmpdir(), "skillcdn-audit-"));
});
afterAll(async () => {
  rmSync(packsRoot, { recursive: true, force: true });
  await testDatabase?.drop();
});
// The tests of this file share a database: each starts with an empty record.
beforeEach(async () => {
  await deleteAuditEventsBefore(testDatabase.database, new Date("2200-01-01T00:00:00Z"));
});

const TOKEN = "an-admin-token-that-is-long-enough-to-pass";
const WRONG = "another-token-that-is-just-as-long-as-that";
const authorized = { authorization: `Bearer ${TOKEN}` };
const asJson = { ...authorized, "content-type": "application/json" };
/** A client address of a network reserved for documentation: nobody's. */
const HERE = "203.0.113.41";

/** The whole record, oldest first. */
async function recorded(): Promise<AuditEventRecord[]> {
  return (await listAuditEvents(testDatabase.database, { limit: 1000 })).reverse();
}

interface Left {
  readonly status: number;
  readonly body: unknown;
  /** What the request added to the record. */
  readonly events: AuditEventRecord[];
}

/** A request from {@link HERE} to the admin API, and what it left in the record. */
async function asked(
  h: Harness,
  method: string,
  path: string,
  init: {
    readonly headers?: Record<string, string>;
    readonly body?: string | Uint8Array<ArrayBuffer>;
  } = {},
): Promise<Left> {
  const before = new Set((await recorded()).map((event) => event.id));
  const response = await h.request(
    `/admin/v1${path}`,
    { method, headers: init.headers ?? authorized, body: init.body },
    { peer: HERE },
  );
  const text = await response.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // Not JSON: an empty answer.
  }
  return {
    status: response.status,
    body,
    events: (await recorded()).filter((event) => !before.has(event.id)),
  };
}

const put = (h: Harness, path: string, body: unknown) =>
  asked(h, "PUT", path, { headers: asJson, body: JSON.stringify(body) });
const upload = (h: Harness, bytes: string, type: string) =>
  asked(h, "POST", "/media", {
    headers: { ...authorized, "content-type": type },
    body: new TextEncoder().encode(bytes),
  });

/** The operator, from {@link HERE}: who every event of a request with the token is by. */
const byTheOperator = {
  actorKind: "operator",
  actorId: null,
  actorLabel: null,
  clientAddress: HERE,
  clientCountry: null,
};

describe("the audit record of the admin API (ADR-0170)", () => {
  it("holds one event for each change of the lists, the uploads, the showcase, the pictures and the pages, and none for a read", async () => {
    const h = createHarness(testDatabase, { adminToken: TOKEN });

    // The lists: the address as it was stored, and the list it is on.
    const added = await put(h, "/repositories/blocked/gh/Acme/Unwanted", undefined);
    expect(added.status).toBe(200);
    expect(added.events).toMatchObject([
      {
        ...byTheOperator,
        action: "list_entry.added",
        target: "/gh/acme/unwanted",
        outcome: "done",
        details: { kind: "blocked" },
      },
    ]);
    expect(added.events[0]?.id).toMatch(/^[0-9a-f-]{36}$/);
    // What the operator got wrong is an event too: refused, with the status it was answered.
    const withPath = await put(h, "/repositories/blocked/gh/acme/unwanted/skills", undefined);
    expect(withPath.events).toMatchObject([
      {
        action: "list_entry.added",
        target: "/gh/acme/unwanted/skills",
        outcome: "refused",
        details: { kind: "blocked", status: 400 },
      },
    ]);
    expect((await put(h, "/repositories/liked/gh/acme/unwanted", undefined)).events).toMatchObject([
      { action: "list_entry.added", target: null, outcome: "refused", details: { status: 404 } },
    ]);
    const removed = await asked(h, "DELETE", "/repositories/blocked/gh/acme/unwanted");
    expect(removed.events).toMatchObject([
      { ...byTheOperator, action: "list_entry.removed", outcome: "done" },
    ]);
    expect(removed.events[0]?.details).toEqual({ kind: "blocked" });
    expect(
      (await asked(h, "DELETE", "/repositories/blocked/gh/acme/unwanted")).events,
    ).toMatchObject([
      { action: "list_entry.removed", outcome: "refused", details: { status: 404 } },
    ]);

    // The uploads: the hash the bytes are served under, their type and size.
    const mark = await upload(h, "a mark, as a picture", "image/png");
    const sha = (mark.body as { sha: string }).sha;
    expect(mark.events).toMatchObject([
      {
        action: "media.uploaded",
        target: sha,
        outcome: "done",
        details: { type: "image/png", size: 20 },
      },
    ]);
    expect((await upload(h, "words", "text/plain")).events).toMatchObject([
      { action: "media.uploaded", target: null, outcome: "refused", details: { status: 415 } },
    ]);

    // The organizations, and an upload one of them still uses.
    const organization = { name: "Example Co.", url: "https://example.com", logo: sha };
    expect((await put(h, "/organizations/example", organization)).events).toMatchObject([
      { action: "organization.written", target: "example", outcome: "done", details: {} },
    ]);
    expect((await asked(h, "DELETE", `/media/${sha}`)).events).toMatchObject([
      { action: "media.removed", target: sha, outcome: "refused", details: { status: 409 } },
    ]);
    expect((await asked(h, "DELETE", "/organizations/example")).events).toMatchObject([
      { action: "organization.removed", target: "example", outcome: "done" },
    ]);

    // The showcase. A body past what an entry may be is refused before the route reads it, and
    // the event still says what was tried and on what.
    const poster = (await upload(h, "poster", "image/webp")).body as { sha: string };
    const clip = (await upload(h, "clip", "video/mp4")).body as { sha: string };
    const entry = {
      address: "/gh/acme/multi-skill@main/skills",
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
    const written = await put(h, "/showcase/spring", entry);
    expect(written.status).toBe(200);
    expect(written.events).toMatchObject([
      { action: "showcase_entry.written", target: "spring", outcome: "done" },
    ]);
    const tooLarge = await put(h, "/showcase/spring", { ...entry, filler: "x".repeat(300_000) });
    expect(tooLarge.status).toBe(413);
    expect(tooLarge.events).toMatchObject([
      {
        action: "showcase_entry.written",
        target: "spring",
        outcome: "refused",
        details: { status: 413 },
      },
    ]);
    expect((await asked(h, "DELETE", "/showcase/spring")).events).toMatchObject([
      { action: "showcase_entry.removed", target: "spring", outcome: "done" },
    ]);
    expect((await asked(h, "DELETE", "/showcase/spring")).events).toMatchObject([
      { action: "showcase_entry.removed", target: "spring", outcome: "refused" },
    ]);
    expect((await asked(h, "DELETE", `/media/${clip.sha}`)).events).toMatchObject([
      { action: "media.removed", target: clip.sha, outcome: "done" },
    ]);

    // The pictures of addresses.
    const picture = { url: "https://example.com/pictures/skills.png" };
    expect((await put(h, "/images/gh/Acme/Multi-Skill", picture)).events).toMatchObject([
      { action: "image.written", target: "/gh/acme/multi-skill", outcome: "done" },
    ]);
    expect((await put(h, "/images/gh/acme/multi-skill", {})).events).toMatchObject([
      { action: "image.written", outcome: "refused", details: { status: 400 } },
    ]);
    expect((await asked(h, "DELETE", "/images/gh/acme/multi-skill")).events).toMatchObject([
      { action: "image.removed", target: "/gh/acme/multi-skill", outcome: "done" },
    ]);

    // The deployment's own pages.
    const terms = { texts: { en: { title: "Terms", body: "# Terms\n\nBe kind." } } };
    expect((await put(h, "/legal/terms", terms)).events).toMatchObject([
      { action: "legal_document.written", target: "terms", outcome: "done" },
    ]);
    const notJson = await asked(h, "PUT", "/legal/terms", { headers: asJson, body: "{" });
    expect(notJson.events).toMatchObject([
      {
        action: "legal_document.written",
        target: "terms",
        outcome: "refused",
        details: { status: 400 },
      },
    ]);
    expect((await asked(h, "DELETE", "/legal/terms")).events).toMatchObject([
      { action: "legal_document.removed", target: "terms", outcome: "done" },
    ]);

    // A read leaves nothing, the read of the record itself included; nor does a path that is
    for (const path of ["/repositories", "/media", "/showcase", "/legal", "/usage", "/audit"]) {
      const read = await asked(h, "GET", path);
      expect(read.status).toBe(200);
      expect(read.events).toEqual([]);
    }
    // no route of the admin API, whatever else of the server its shape fits.
    for (const path of ["/nothing", "/nothing/at/all"]) {
      const nothing = await asked(h, "POST", path);
      expect(nothing.status).toBe(404);
      expect(nothing.events).toEqual([]);
    }
  });

  it("holds the takedown with what it removed, and one that found nothing as refused", async () => {
    const host = createFixtureHost("audit-purge");
    const h = createHarness(testDatabase, { adminToken: TOKEN, host });
    const client = await h.connect(`/gh/acme/single-skill@${fixtureCommits("audit-purge").main}`);
    await client.close();
    await h.snapshots.idle();

    expect((await asked(h, "POST", "/purge/gh/acme/never-seen")).events).toMatchObject([
      {
        ...byTheOperator,
        action: "purge.done",
        target: "/gh/acme/never-seen",
        outcome: "refused",
        details: { status: 404 },
      },
    ]);
    const purged = await asked(h, "POST", "/purge/gh/acme/single-skill");
    expect(purged.status).toBe(200);
    expect(purged.events).toMatchObject([
      { action: "purge.done", target: "/gh/acme/single-skill", outcome: "done" },
    ]);
    expect(purged.events[0]?.details).toEqual(purged.body);
    expect(purged.events[0]?.details).toMatchObject({ snapshots: 1 });
  });

  it("holds the making and the ending of a pack's token, and never the token", async () => {
    const h = createHarness(testDatabase, {
      adminToken: TOKEN,
      packsRoot,
      packsAccess: "token",
    });
    const made = await asked(h, "POST", "/pack-tokens", {
      headers: asJson,
      body: JSON.stringify({
        address: "/local/harbour/charts",
        label: "the night desk's agent",
        expiresInDays: 30,
      }),
    });
    expect(made.status).toBe(201);
    const answer = made.body as { token: string; item: { id: string; expiresAt: string } };
    expect(answer.token.startsWith(PACK_TOKEN_PREFIX)).toBe(true);
    expect(made.events).toMatchObject([
      {
        ...byTheOperator,
        action: "pack_token.made",
        target: answer.item.id,
        outcome: "done",
        details: {
          address: "/local/harbour/charts",
          label: "the night desk's agent",
          may: "read",
          expiresAt: answer.item.expiresAt,
        },
      },
    ]);
    // What the token may do is one of the operator's words for it: one made to publish says so.
    const publishes = await asked(h, "POST", "/pack-tokens", {
      headers: asJson,
      body: JSON.stringify({ address: "/local/harbour", label: "the day desk", may: "publish" }),
    });
    expect(publishes.status).toBe(201);
    expect(publishes.events).toMatchObject([
      {
        action: "pack_token.made",
        outcome: "done",
        details: { address: "/local/harbour", label: "the day desk", may: "publish" },
      },
    ]);
    const publishing = (publishes.body as { token: string }).token;
    // One that was not made says what was asked for, as far as it was read.
    const elsewhere = await asked(h, "POST", "/pack-tokens", {
      headers: asJson,
      body: JSON.stringify({ address: "/gh/acme/skills", label: "an agent" }),
    });
    expect(elsewhere.events).toMatchObject([
      {
        action: "pack_token.made",
        target: null,
        outcome: "refused",
        details: { address: "/gh/acme/skills", label: "an agent", status: 400 },
      },
    ]);
    expect(
      (await asked(h, "POST", "/pack-tokens", { headers: asJson, body: "{}" })).events,
    ).toMatchObject([{ action: "pack_token.made", outcome: "refused", details: { status: 400 } }]);

    const ended = await asked(h, "DELETE", `/pack-tokens/${answer.item.id}`);
    expect(ended.status).toBe(204);
    expect(ended.events).toMatchObject([
      {
        action: "pack_token.ended",
        target: answer.item.id,
        outcome: "done",
        // The token is gone once it ended: its event says which it was.
        details: { address: "/local/harbour/charts", label: "the night desk's agent", may: "read" },
      },
    ]);
    expect((await asked(h, "DELETE", `/pack-tokens/${answer.item.id}`)).events).toMatchObject([
      { action: "pack_token.ended", target: answer.item.id, outcome: "refused" },
    ]);

    // Neither the token that was made nor the operator's is anywhere in the record, as it is
    // stored and as it is read.
    const stored = JSON.stringify(await recorded());
    const read = JSON.stringify((await asked(h, "GET", "/audit")).body);
    for (const text of [stored, read]) {
      expect(text).toContain("pack_token.made");
      expect(text).not.toContain(answer.token);
      expect(text).not.toContain(answer.token.slice(PACK_TOKEN_PREFIX.length));
      expect(text).not.toContain(publishing);
      expect(text).not.toContain(TOKEN);
    }
  });

  it("holds an indexing asked for and vectors brought in, and as failed what the deployment could not do", async () => {
    const DIMENSIONS = 8;
    const embedder: Embedder = {
      model: "audit-fake",
      dimensions: DIMENSIONS,
      maxTexts: 16,
      maxTextChars: 8000,
      maxBatchChars: 32_000,
      async embed(texts) {
        return { vectors: texts.map(() => new Float32Array(DIMENSIONS).fill(1)), tokens: 1 };
      },
    };
    const KEY = vectorKeyOf(embedder);

    // Without a queue and without a model there is nothing to ask and nothing to write to:
    // the deployment's side, so the events say failed.
    const off = createHarness(testDatabase, { adminToken: TOKEN });
    const unasked = await asked(off, "POST", "/embeddings/index/gh/acme/single-skill");
    expect(unasked.status).toBe(503);
    expect(unasked.events).toMatchObject([
      {
        action: "index.requested",
        target: "/gh/acme/single-skill",
        outcome: "failed",
        details: { status: 503 },
      },
    ]);
    const unwritten = await asked(off, "POST", "/embeddings/import", {
      headers: asJson,
      body: JSON.stringify({ ...KEY, items: [] }),
    });
    expect(unwritten.events).toMatchObject([
      { action: "vectors.imported", target: null, outcome: "failed", details: { status: 503 } },
    ]);

    const jobs = await createJobQueue(testDatabase.database, { role: "api", onError: () => {} });
    await ensureJobQueues(jobs);
    try {
      const host = createFixtureHost("audit-meaning");
      const commit = fixtureCommits("audit-meaning").main;
      const h = createHarness(testDatabase, {
        adminToken: TOKEN,
        host,
        embedding: { jobs, key: KEY, scope: "public", vectors: true },
        meaning: { embedder, reranker: undefined, rerankCandidates: undefined, key: KEY },
      });
      const requested = await asked(h, "POST", "/embeddings/index/gh/Acme/Single-Skill");
      expect(requested.status).toBe(202);
      expect(requested.events).toMatchObject([
        {
          ...byTheOperator,
          action: "index.requested",
          target: "/gh/acme/single-skill",
          outcome: "done",
          details: { queued: true },
        },
      ]);
      expect(
        (await asked(h, "POST", "/embeddings/index/gh/acme/single-skill/skills")).events,
      ).toMatchObject([
        { action: "index.requested", outcome: "refused", details: { status: 400 } },
      ]);

      // A stored body to bring a vector in for.
      const client = await h.connect(`/gh/acme/document-pack@${commit}`);
      await client.callTool({ name: "browse_repo", arguments: {} });
      await client.close();
      await h.snapshots.idle();
      const known = await findRepoByAlias(testDatabase.database, {
        host: "gh",
        owner: "acme",
        repo: "document-pack",
      });
      if (known === undefined) throw new Error("the pack was not resolved");
      const snapshot = await ensureSnapshot(
        testDatabase.database,
        { accountId: known.accountId, repoId: known.id },
        commit,
        INDEX_VERSION,
        new Date(),
      );
      const body = (
        await servedEntries(testDatabase.database, {
          accountId: known.accountId,
          snapshotId: snapshot.id,
        })
      ).find((entry) => entry.kind === "markdown");
      if (body === undefined) throw new Error("a document");
      const item = {
        blobSha: body.blobSha,
        section: 99,
        heading: ["Imported"],
        offset: 0,
        length: 10,
        vector: Array.from({ length: DIMENSIONS }, () => 1),
      };
      const imported = await asked(h, "POST", "/embeddings/import", {
        headers: asJson,
        body: JSON.stringify({ ...KEY, items: [item] }),
      });
      expect(imported.status).toBe(200);
      expect(imported.events).toMatchObject([
        { action: "vectors.imported", outcome: "done", details: { written: 1, skipped: 0 } },
      ]);
      const other = await asked(h, "POST", "/embeddings/import", {
        headers: asJson,
        body: JSON.stringify({ ...KEY, model: "another-model", items: [item] }),
      });
      expect(other.events).toMatchObject([
        { action: "vectors.imported", outcome: "refused", details: { status: 409 } },
      ]);
    } finally {
      await jobs.stop({ timeoutMs: 1000 });
    }
  });

  it("holds each request the operator's door refused while it counts them, and where it came from", async () => {
    const limits = parseRateLimits("operator=3/60");
    if (!limits.ok) throw new Error(limits.error);
    const h = createHarness(testDatabase, {
      adminToken: TOKEN,
      adminPort: 11187,
      rateLimits: limits.value,
      trustedProxies: ["10.0.0.0/8"],
      clientCountryHeader: "x-client-country",
    });
    // Through a proxy the deployment trusts: the address and the place are the visitor's.
    const through = (headers: Record<string, string>, method = "GET") =>
      h.operatorRequest(
        "/admin/v1/pack-tokens?label=a%20question",
        {
          method,
          headers: { "x-forwarded-for": "198.51.100.4", "x-client-country": "DE", ...headers },
        },
        { peer: "10.0.0.1" },
      );
    expect((await through({ authorization: `Bearer ${WRONG}` }, "POST")).status).toBe(401);
    expect((await through({})).status).toBe(401);
    expect((await through({ authorization: `Basic ${WRONG}` })).status).toBe(401);
    // Past the count nothing is compared and nothing is written: the record grows no faster
    // than the door counts, whatever is sent.
    expect((await through({ authorization: `Bearer ${WRONG}` })).status).toBe(429);
    expect((await through(authorized)).status).toBe(429);

    const events = await recorded();
    expect(events).toMatchObject([
      {
        actorKind: "nobody",
        actorId: null,
        actorLabel: null,
        clientAddress: "198.51.100.4",
        clientCountry: "DE",
        action: "operator.refused",
        target: "/admin/v1/pack-tokens",
        outcome: "refused",
        details: { method: "POST", credential: "wrong" },
      },
      { action: "operator.refused", details: { method: "GET", credential: "none" } },
      { action: "operator.refused", details: { method: "GET", credential: "none" } },
    ]);
    // What was presented is nowhere in an event, nor the query a request was made with.
    const stored = JSON.stringify(events);
    expect(stored).not.toContain(WRONG);
    expect(stored).not.toContain("question");

    // The listener everyone reaches holds no admin API to be refused at: nothing is recorded.
    expect(
      (await h.request("/admin/v1/pack-tokens", { headers: authorized }, { peer: HERE })).status,
    ).toBe(404);
    expect(await recorded()).toHaveLength(3);
  });

  it("is read newest first, a page after another, by action and by time, and changed by no route", async () => {
    let now = new Date("2026-12-10T08:00:00Z");
    const at = (time: string) => {
      now = new Date(time);
    };
    const h = createHarness(testDatabase, { adminToken: TOKEN, clock: { now: () => now } });
    await put(h, "/repositories/verified/gh/acme/one", undefined);
    at("2026-12-10T23:59:59.999Z");
    await put(h, "/repositories/verified/gh/acme/two", undefined);
    at("2026-12-11T00:00:00Z");
    await asked(h, "GET", "/repositories", { headers: { authorization: `Bearer ${WRONG}` } });
    at("2026-12-11T09:30:00Z");
    await asked(h, "DELETE", "/repositories/verified/gh/acme/one");
    at("2026-12-12T10:00:00Z");
    await put(h, "/legal/privacy", {
      texts: { en: { title: "Privacy", body: "Nothing is kept." } },
    });
    at("2026-12-12T10:00:01Z");
    await asked(h, "DELETE", "/legal/privacy");

    interface Page {
      readonly items: {
        readonly id: string;
        readonly action: string;
        readonly createdAt: string;
      }[];
      readonly nextCursor: string | null;
    }
    const page = async (query = ""): Promise<Page> => {
      const response = await h.request(`/admin/v1/audit${query}`, { headers: authorized });
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      return (await response.json()) as Page;
    };
    const actions = async (query: string) => (await page(query)).items.map((item) => item.action);

    const all = await page();
    expect(all.nextCursor).toBeNull();
    expect(all.items.map((item) => item.action)).toEqual([
      "legal_document.removed",
      "legal_document.written",
      "list_entry.removed",
      "operator.refused",
      "list_entry.added",
      "list_entry.added",
    ]);
    // An event as it is shown: every part is there, and what it has none of is null.
    expect(all.items[0]).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      createdAt: "2026-12-12T10:00:01.000Z",
      actor: { kind: "operator", id: null, label: null },
      client: { address: HERE, country: null },
      action: "legal_document.removed",
      target: "privacy",
      outcome: "done",
      details: {},
    });
    expect(all.items[3]).toMatchObject({
      createdAt: "2026-12-11T00:00:00.000Z",
      actor: { kind: "nobody", id: null, label: null },
      target: "/admin/v1/repositories",
      outcome: "refused",
      details: { method: "GET", credential: "wrong" },
    });

    // A page after another: each begins where the one before ended, and the last says so.
    const first = await page("?limit=4");
    expect(first.items.map((item) => item.id)).toEqual(
      all.items.slice(0, 4).map((item) => item.id),
    );
    expect(first.nextCursor).not.toBeNull();
    const second = await page(`?limit=4&cursor=${first.nextCursor}`);
    expect(second.items.map((item) => item.id)).toEqual(all.items.slice(4).map((item) => item.id));
    expect(second.nextCursor).toBeNull();
    // A page that ends with the record has nothing after it.
    expect((await page("?limit=6")).nextCursor).toBeNull();

    // By the start of the action's name.
    expect(await actions("?action=list_entry.")).toEqual([
      "list_entry.removed",
      "list_entry.added",
      "list_entry.added",
    ]);
    expect(await actions("?action=list_entry.added")).toHaveLength(2);
    expect(await actions("?action=legal")).toHaveLength(2);
    expect(await actions("?action=operator.refused")).toEqual(["operator.refused"]);
    expect(await actions("?action=pack_token.")).toEqual([]);
    // By time: days in UTC, both included; or instants, the later one excluded.
    expect(await actions("?from=2026-12-11")).toHaveLength(4);
    expect(await actions("?to=2026-12-10")).toEqual(["list_entry.added", "list_entry.added"]);
    expect(await actions("?from=2026-12-11&to=2026-12-11")).toEqual([
      "list_entry.removed",
      "operator.refused",
    ]);
    expect(await actions("?from=2026-12-11T09:00:00Z&to=2026-12-12T10:00:01Z")).toEqual([
      "legal_document.written",
      "list_entry.removed",
    ]);
    expect(await actions(`?from=${encodeURIComponent("2026-12-11T18:30:00+09:00")}`)).toHaveLength(
      3,
    );
    // Together, and a page at a time.
    const some = await page("?action=list_entry.&from=2026-12-10&limit=2");
    expect(some.items.map((item) => item.action)).toEqual([
      "list_entry.removed",
      "list_entry.added",
    ]);
    const rest = await page(
      `?action=list_entry.&from=2026-12-10&limit=2&cursor=${some.nextCursor}`,
    );
    expect(rest.items.map((item) => item.action)).toEqual(["list_entry.added"]);
    expect(rest.nextCursor).toBeNull();

    // By who acted: the operator, nobody the deployment knows, or an account or a token by its
    // id, which here has done nothing.
    expect(await actions("?actor=operator")).toHaveLength(5);
    expect(await actions("?actor=nobody")).toEqual(["operator.refused"]);
    expect(await actions("?actor=0198a1b2-0000-7000-8000-000000000011")).toEqual([]);
    expect(await actions("?actor=operator&action=legal")).toEqual([
      "legal_document.removed",
      "legal_document.written",
    ]);

    // What is wrong with a question is said.
    for (const query of [
      "?actor=someone",
      "?actor=",
      "?limit=0",
      "?limit=201",
      "?action=Pack%20Token",
      "?from=yesterday",
      "?to=2026-13-45",
      "?cursor=nonsense",
    ]) {
      const response = await h.request(`/admin/v1/audit${query}`, { headers: authorized });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: { code: "audit.invalid_query" } });
    }

    // No route changes an event or removes one.
    const id = all.items[0]?.id;
    for (const [method, path] of [
      ["DELETE", "/audit"],
      ["POST", "/audit"],
      ["DELETE", `/audit/${id}`],
      ["PUT", `/audit/${id}`],
      ["PATCH", `/audit/${id}`],
    ] as const) {
      const response = await h.request(`/admin/v1${path}`, { method, headers: authorized });
      expect(response.status).toBe(404);
    }
    expect((await page()).items.map((item) => item.id)).toEqual(all.items.map((item) => item.id));
  });

  it("names whoever another authorization found, where the operations answer behind it", async () => {
    // The operations of the admin API under a prefix of their own, behind an authorization
    // that knows an account: the events are that account's, not the operator's (ADR-0169).
    const h = createHarness(testDatabase, { adminToken: TOKEN });
    const logger = pino({ level: "silent" });
    const clock = { now: () => new Date() };
    const app = new Hono<AppEnv>();
    app.use("/manage/*", async (c, next) => {
      if (c.req.header("x-who") !== "mina") {
        return c.json({ error: "nobody" }, 401);
      }
      c.set("actor", {
        kind: "account",
        id: "0198a1b2-0000-7000-8000-000000000001",
        label: "mina",
      });
      await next();
    });
    registerAdminOperations(app, "/manage", {
      audit: h.audit,
      lists: h.lists,
      showcase: h.showcase,
      images: h.images,
      legal: h.legal,
      purge: purgeByAddress(testDatabase.database),
      usage: new UsageReads({ database: testDatabase.database, clock }),
      embeddings: new EmbeddingReads({
        database: testDatabase.database,
        blobs: { missing: async () => new Set() },
        clock,
        configured: undefined,
        vectors: false,
        jobs: undefined,
        lists: h.lists,
      }),
      indexes: async () => [],
      logger,
    });

    const added = await app.request("/manage/repositories/featured/gh/acme/chosen", {
      method: "PUT",
      headers: { "x-who": "mina" },
    });
    expect(added.status).toBe(200);
    expect(await recorded()).toMatchObject([
      {
        actorKind: "account",
        actorId: "0198a1b2-0000-7000-8000-000000000001",
        actorLabel: "mina",
        clientAddress: null,
        action: "list_entry.added",
        target: "/gh/acme/chosen",
        outcome: "done",
      },
    ]);
    // What that authorization refuses never reaches an operation, and leaves what it decides to.
    expect(
      (await app.request("/manage/repositories/featured/gh/acme/chosen", { method: "DELETE" }))
        .status,
    ).toBe(401);
    expect(await recorded()).toHaveLength(1);
    expect(await h.lists.all("featured")).toHaveLength(1);
  });

  it("is kept as long as the deployment says, and always where it says nothing ends it", async () => {
    const DAY = 86_400_000;
    let now = new Date("2026-01-01T00:00:00Z");
    const clock = { now: () => now };
    const h = createHarness(testDatabase, { adminToken: TOKEN, clock });
    const logger = pino({ level: "silent" });
    for (const day of ["2026-01-01", "2026-06-01", "2026-12-01"]) {
      now = new Date(`${day}T12:00:00Z`);
      await put(h, `/repositories/verified/gh/acme/of-${day}`, undefined);
    }
    const targets = async () => (await recorded()).map((event) => event.target);
    now = new Date("2027-01-01T12:00:00Z");

    // Zero keeps every event until someone removes it by hand; so does a janitor told nothing.
    for (const auditRetentionMs of [0, undefined]) {
      const keeping = new Janitor({
        database: testDatabase.database,
        clock,
        logger,
        sessionHistoryMs: 0,
        auditRetentionMs,
      });
      await keeping.sweep();
      expect(await targets()).toHaveLength(3);
    }
    // A year: an event of exactly that age stays, and goes the moment after.
    const janitor = new Janitor({
      database: testDatabase.database,
      clock,
      logger,
      sessionHistoryMs: 0,
      auditRetentionMs: 365 * DAY,
    });
    await janitor.sweep();
    expect(await targets()).toHaveLength(3);
    now = new Date("2027-01-01T12:00:00.001Z");
    await janitor.sweep();
    expect(await targets()).toEqual(["/gh/acme/of-2026-06-01", "/gh/acme/of-2026-12-01"]);
    now = new Date("2027-06-01T12:00:00.001Z");
    await janitor.sweep();
    expect(await targets()).toEqual(["/gh/acme/of-2026-12-01"]);
    await janitor.close();
  });
});

describe("the helper that writes the audit record", () => {
  it("leaves out a detail named like a secret, cuts what is long, and says so in the log", async () => {
    const h = createHarness(testDatabase, { adminToken: TOKEN });
    await h.audit.record({
      actor: { kind: "token", id: "0198a1b2-0000-7000-8000-000000000002", label: "an agent" },
      client: { address: "203.0.113.9" },
      action: "pack_token.made",
      target: "t".repeat(1000),
      outcome: "done",
      details: {
        label: "l".repeat(1000),
        accessToken: "must-not-be-kept",
        Password: "nor-this",
        count: Number.NaN,
        fine: true,
      },
    });
    const [event] = await recorded();
    expect(event).toMatchObject({
      actorKind: "token",
      actorId: "0198a1b2-0000-7000-8000-000000000002",
      actorLabel: "an agent",
      clientAddress: "203.0.113.9",
      clientCountry: null,
      target: "t".repeat(300),
    });
    expect(event?.details).toEqual({ label: "l".repeat(300), count: null, fine: true });
    expect(JSON.stringify(event)).not.toContain("must-not-be-kept");
    const complaint = h.logs.find((line) => Array.isArray(line.dropped));
    expect(complaint).toMatchObject({ level: 50, dropped: ["accessToken", "Password"] });
    expect(JSON.stringify(h.logs)).not.toContain("must-not-be-kept");
  });

  it("never rejects: an event the database did not take is in the log, whole", async () => {
    const h = createHarness(testDatabase, { adminToken: TOKEN });
    await expect(
      h.audit.record({
        // Not an actor the record knows: the database refuses the row.
        actor: { kind: "somebody" } as never,
        action: "purge.done",
        target: "/gh/acme/skills",
        outcome: "done",
      }),
    ).resolves.toBeUndefined();
    expect(await recorded()).toEqual([]);
    expect(h.logs.find((line) => line.msg === "an audit event was not written")).toMatchObject({
      level: 50,
      event: { action: "purge.done", target: "/gh/acme/skills", outcome: "done" },
    });
  });
});
