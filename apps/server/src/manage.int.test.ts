import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AUTH_ROUTES,
  restAuditEventsSchema,
  restErrorSchema,
  restLocalAccountPasswordSchema,
  restLocalAccountsSchema,
  restManageSummarySchema,
  restPackOwnersSchema,
  restPackSchema,
  restPackTokensSchema,
  restPublicationsSchema,
  restPublishedSchema,
  restWithdrawnSchema,
} from "@skillcdn/core";
import { type AuditEventRecord, deleteAuditEventsBefore, listAuditEvents } from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { packTar } from "@skillcdn/indexer";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadWebBundle } from "./http/web.js";
import { createHarness, type Harness, type HarnessOptions } from "./testing/harness.js";
import { createWebBuild } from "./testing/web-build.js";

// What an administrator of the installation does (ADR-0172): a chosen part of the admin API
// under `/api/v1/manage`, on the listener everyone reaches, by the session of an administrator
// and by nothing else. A visitor, a member and the operator's token are refused there; a
// request that changes something comes from the installation's own pages; what is done is
// recorded as the account that did it; what is not given is nothing; and `/admin/v1` answers
// to no session.

const ADMIN = "an-admin-token-of-at-least-thirty-two-characters";
const operator = { authorization: `Bearer ${ADMIN}`, "content-type": "application/json" };
const MANAGE = "/api/v1/manage";
const ELSEWHERE = "https://elsewhere.example";
const NO_ONE = "00000000-0000-7000-8000-000000000000";

let testDatabase: TestDatabase;
let root: string;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  root = mkdtempSync(join(tmpdir(), "skillcdn-managed-"));
  const pack = join(root, "atlas", "rivers");
  mkdirSync(join(pack, "docs"), { recursive: true });
  writeFileSync(
    join(pack, "SKILLCDN.md"),
    "---\nname: Rivers\ndescription: Rivers, as a pack of documents for the people of the valley.\ndocuments:\n  - docs\nlicense: MIT\n---\n",
  );
  writeFileSync(join(pack, "docs", "README.md"), "# Rivers\n\nThe ford below the mill.\n");
});
afterAll(async () => {
  rmSync(root, { recursive: true, force: true });
  await testDatabase?.drop();
});
// The tests of this file share a database: each starts with an empty audit record.
beforeEach(async () => {
  await deleteAuditEventsBefore(testDatabase.database, new Date("2200-01-01T00:00:00Z"));
});

const harness = (options: HarnessOptions = {}): Harness =>
  createHarness(testDatabase, {
    localAccounts: true,
    adminToken: ADMIN,
    packsRoot: root,
    packsAccess: "token",
    ...options,
  });

/** The whole audit record, oldest first. */
async function recorded(): Promise<AuditEventRecord[]> {
  return (await listAuditEvents(testDatabase.database, { limit: 1000 })).reverse();
}

let made = 0;
/** An email nobody has yet: the tests of this file share a database. */
const fresh = (name: string): string => `${name}-${++made}@example.test`;
const passwordOf = (email: string): string => `a password of ${email}`;

interface Signed {
  readonly id: string;
  readonly email: string;
  readonly cookie: string;
}

/** The operator makes an account, which sets its own password; answers with its session. */
async function account(h: Harness, email: string, role: "admin" | "member"): Promise<Signed> {
  const response = await h.request("/admin/v1/accounts", {
    method: "POST",
    headers: operator,
    body: JSON.stringify({ email, role }),
  });
  expect(response.status).toBe(201);
  const body = (await response.json()) as { password: string; item: { id: string } };
  const set = await h.request(AUTH_ROUTES.localPassword, {
    method: "POST",
    headers: { origin: h.origin, "content-type": "application/json" },
    body: JSON.stringify({ email, current: body.password, password: passwordOf(email) }),
  });
  expect(set.status).toBe(200);
  return { id: body.item.id, email, cookie: await h.signInAccount(email, passwordOf(email)) };
}

interface Ask {
  readonly method: string;
  readonly path: string;
  readonly body?: unknown;
}

/** A request to an administrator's operation, as a page of the installation sends it. */
function ask(
  h: Harness,
  { method, path, body }: Ask,
  as: {
    readonly cookie?: string;
    /** Left out, the installation's own; null for a request that names none. */
    readonly origin?: string | null;
    readonly bearer?: string;
  } = {},
): Promise<Response> {
  const origin = as.origin === undefined ? h.origin : as.origin;
  return h.request(`${MANAGE}${path}`, {
    method,
    headers: {
      ...(origin === null ? {} : { origin }),
      ...(as.cookie === undefined ? {} : { cookie: as.cookie }),
      ...(as.bearer === undefined ? {} : { authorization: `Bearer ${as.bearer}` }),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

/** Files as a tar archive, as a publish sends them. */
async function tarOf(files: Record<string, string>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  const entries = Object.entries(files).map(([path, body]) => {
    const bytes = new TextEncoder().encode(body);
    return {
      path,
      size: bytes.byteLength,
      mtimeMs: Date.parse("2026-05-01T00:00:00Z"),
      read: async function* () {
        yield bytes;
      },
    };
  });
  for await (const chunk of packTar(entries)) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const codeOf = async (response: Response): Promise<string> =>
  restErrorSchema.parse(await response.json()).error.code;

describe("the operations an administrator is given", () => {
  it("refuses a visitor, a member, the operator's token and another origin at every one, and records an administrator's as theirs", async () => {
    const h = harness();
    const admin = await account(h, fresh("hana"), "admin");
    const member = await account(h, fresh("ines"), "member");
    const subject = await account(h, fresh("joon"), "member");
    await deleteAuditEventsBefore(testDatabase.database, new Date("2200-01-01T00:00:00Z"));

    /** What an earlier step answered and a later one names. */
    const found: { grant?: string; token?: string } = {};
    const steps: readonly {
      readonly ask: () => Ask;
      readonly status: number;
      /** The event the step leaves; none for one that only reads. */
      readonly action?: string;
      readonly after?: (response: Response) => Promise<void>;
    }[] = [
      { ask: () => ({ method: "GET", path: "/accounts" }), status: 200 },
      {
        ask: () => ({
          method: "POST",
          path: "/accounts",
          body: { email: fresh("mira"), role: "member" },
        }),
        status: 201,
        action: "account.made",
      },
      {
        ask: () => ({ method: "PATCH", path: `/accounts/${subject.id}`, body: { name: "Joon" } }),
        status: 200,
        action: "account.changed",
      },
      {
        ask: () => ({
          method: "POST",
          path: `/accounts/${subject.id}/grants`,
          body: { address: "/local/atlas" },
        }),
        status: 201,
        action: "grant.made",
        after: async (response) => {
          const body = (await response.json()) as { item: { grants: { id: string }[] } };
          found.grant = body.item.grants[0]?.id;
        },
      },
      {
        ask: () => ({
          method: "DELETE",
          path: `/accounts/${subject.id}/grants/${found.grant ?? NO_ONE}`,
        }),
        status: 200,
        action: "grant.removed",
      },
      {
        ask: () => ({ method: "POST", path: `/accounts/${subject.id}/password` }),
        status: 200,
        action: "account.password_reset",
      },
      {
        ask: () => ({ method: "POST", path: `/accounts/${subject.id}/disable` }),
        status: 200,
        action: "account.disabled",
      },
      {
        ask: () => ({ method: "POST", path: `/accounts/${subject.id}/enable` }),
        status: 200,
        action: "account.enabled",
      },
      { ask: () => ({ method: "GET", path: "/pack-tokens" }), status: 200 },
      {
        ask: () => ({
          method: "POST",
          path: "/pack-tokens",
          body: { address: "/local/atlas/rivers", label: "a reader" },
        }),
        status: 201,
        action: "pack_token.made",
        after: async (response) => {
          found.token = ((await response.json()) as { item: { id: string } }).item.id;
        },
      },
      {
        ask: () => ({ method: "DELETE", path: `/pack-tokens/${found.token ?? NO_ONE}` }),
        status: 204,
        action: "pack_token.ended",
      },
      { ask: () => ({ method: "GET", path: "/repositories?kind=featured" }), status: 200 },
      {
        ask: () => ({ method: "PUT", path: "/repositories/featured/gh/acme/skills" }),
        status: 200,
        action: "list_entry.added",
      },
      {
        ask: () => ({ method: "DELETE", path: "/repositories/featured/gh/acme/skills" }),
        status: 200,
        action: "list_entry.removed",
      },
      {
        // This process has no queue to ask the worker with: the operation answers so.
        ask: () => ({ method: "POST", path: "/embeddings/index/local/atlas/rivers" }),
        status: 503,
        action: "index.requested",
      },
      { ask: () => ({ method: "GET", path: "/audit?limit=5" }), status: 200 },
    ];

    const expected: (readonly [string, string])[] = [];
    for (const step of steps) {
      const asked = step.ask();
      const name = `${asked.method} ${asked.path}`;

      const visitor = await ask(h, asked);
      expect(visitor.status, name).toBe(401);
      expect(await codeOf(visitor), name).toBe("auth.required");
      // The operator's token is nothing here, with a session or without.
      const byToken = await ask(h, asked, { bearer: ADMIN });
      expect(byToken.status, name).toBe(401);
      expect(await codeOf(byToken), name).toBe("auth.required");
      const byMember = await ask(h, asked, { cookie: member.cookie });
      expect(byMember.status, name).toBe(403);
      expect(await codeOf(byMember), name).toBe("manage.forbidden");
      const memberWithToken = await ask(h, asked, { cookie: member.cookie, bearer: ADMIN });
      expect(memberWithToken.status, name).toBe(403);

      if (asked.method !== "GET") {
        for (const origin of [ELSEWHERE, null]) {
          const foreign = await ask(h, asked, { cookie: admin.cookie, origin });
          expect(foreign.status, name).toBe(403);
          expect(await codeOf(foreign), name).toBe("auth.forbidden_origin");
        }
      }

      const done = await ask(h, asked, { cookie: admin.cookie });
      expect(done.status, name).toBe(step.status);
      expect(done.headers.get("cache-control"), name).toBe("no-store");
      await step.after?.(done);
      if (step.action !== undefined) {
        expect(asked.method, name).not.toBe("GET");
        expected.push([step.action, step.status >= 500 ? "failed" : "done"]);
      }
    }

    // One event for each operation that was let through, and none for a request the door
    // refused: each is the administrator's, by its id and its email.
    const events = await recorded();
    expect(events.map((event) => [event.action, event.outcome])).toEqual(expected);
    for (const event of events) {
      expect(event.actorKind, event.action).toBe("account");
      expect(event.actorId, event.action).toBe(admin.id);
      expect(event.actorLabel, event.action).toBe(admin.email);
    }
  });

  it("is nothing where the admin API holds what was not given, to an administrator too", async () => {
    const h = harness();
    const admin = await account(h, fresh("hana"), "admin");
    await deleteAuditEventsBefore(testDatabase.database, new Date("2200-01-01T00:00:00Z"));
    const unknown = await ask(h, { method: "GET", path: "/nothing" }, { cookie: admin.cookie });
    expect(unknown.status).toBe(404);
    const said = await unknown.json();

    const kept: readonly Ask[] = [
      { method: "GET", path: "/repositories" },
      { method: "GET", path: "/repositories?kind=blocked" },
      { method: "GET", path: "/repositories?kind=verified&kind=featured" },
      { method: "PUT", path: "/repositories/blocked/gh/acme/skills" },
      { method: "PUT", path: "/repositories/verified/gh/acme/skills" },
      { method: "DELETE", path: "/repositories/blocked/gh/acme/skills" },
      { method: "PUT", path: "/repositories/%66eatured/gh/acme/skills" },
      { method: "POST", path: "/purge/gh/acme/skills" },
      { method: "GET", path: "/showcase" },
      { method: "PUT", path: "/showcase/first", body: {} },
      { method: "GET", path: "/organizations" },
      { method: "GET", path: "/legal" },
      { method: "PUT", path: "/legal/terms", body: {} },
      { method: "GET", path: "/usage" },
      { method: "GET", path: "/indexes/repositories" },
      { method: "GET", path: "/embeddings" },
      { method: "POST", path: "/embeddings/import", body: {} },
      // A pack of the directory is read now; a repository of a git host, an owner and a
      // folder of a pack are not.
      { method: "POST", path: "/embeddings/index/gh/acme/skills" },
      { method: "POST", path: "/embeddings/index/local/atlas" },
      { method: "POST", path: "/embeddings/index/local/atlas/rivers/docs" },
      { method: "POST", path: "/embeddings/index/local/..%2Fgh%2Facme/skills" },
      { method: "DELETE", path: "/accounts/" },
      { method: "DELETE", path: `/accounts/${admin.id}` },
      { method: "PUT", path: "/audit" },
    ];
    for (const asked of kept) {
      const name = `${asked.method} ${asked.path}`;
      const response = await ask(h, asked, { cookie: admin.cookie });
      expect(response.status, name).toBe(404);
      expect(await response.json(), name).toEqual(said);
    }
    // A path the server is handed as it was written, dot segments and all: the router would
    // match it under one name and the operation read it under another, so it names nothing.
    for (const written of [
      "/repositories/blocked/../featured/gh/acme/skills",
      "/repositories/blocked/%2e%2e/featured/gh/acme/skills",
      "/embeddings/index/local/atlas/../../gh/acme",
    ]) {
      const asked = new Request(`${h.origin}${MANAGE}/accounts`, {
        method: written.startsWith("/embeddings") ? "POST" : "PUT",
        headers: { origin: h.origin, cookie: admin.cookie },
      });
      const url = `${h.origin}${MANAGE}${written}`;
      const raw = new Proxy(asked, {
        get(target, key) {
          const value: unknown = key === "url" ? url : Reflect.get(target, key, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      const response = await h.app.fetch(raw);
      expect(response.status, written).toBe(404);
    }
    // Nothing was done, and so nothing recorded: the operator's lists are as they were.
    expect(await recorded()).toEqual([]);
    const lists = await h.request("/admin/v1/repositories", { headers: operator });
    expect(((await lists.json()) as { items: unknown[] }).items).toEqual([]);
  });

  it("lists the directory's packs and makes tokens as theirs", async () => {
    const h = harness({ packsPublish: {} });
    const admin = await account(h, fresh("hana"), "admin");
    const mine = { cookie: admin.cookie };

    // The list is the operator's list.
    const listed = await ask(h, { method: "GET", path: "/packs" }, mine);
    expect(listed.status).toBe(200);
    const theirs = await h.request("/admin/v1/packs", { headers: operator });
    expect(await listed.json()).toEqual(await theirs.json());

    // A token takes what it may as the operator's does, and says the administrator made it.
    const made = await ask(
      h,
      {
        method: "POST",
        path: "/pack-tokens",
        body: { address: "/local/atlas", label: "a publisher", may: "publish" },
      },
      mine,
    );
    expect(made.status).toBe(201);
    const item = ((await made.json()) as { item: { id: string; may: string; madeBy: unknown } })
      .item;
    expect(item).toMatchObject({ may: "publish", madeBy: admin.id });
    const operators = await h.request("/admin/v1/pack-tokens", {
      method: "POST",
      headers: operator,
      body: JSON.stringify({ address: "/local", label: "the operator's" }),
    });
    const own = ((await operators.json()) as { item: { id: string; madeBy: unknown } }).item;
    expect(own.madeBy).toBeNull();
    const all = (await (
      await h.request("/admin/v1/pack-tokens", { headers: operator })
    ).json()) as {
      items: { id: string; madeBy: unknown }[];
    };
    expect(all.items.find((one) => one.id === item.id)?.madeBy).toBe(admin.id);
  });

  it("reads a published pack and its record, puts a version back and withdraws it, as the administrator in both records", async () => {
    // A directory of its own: what is published and withdrawn here is no other test's.
    const own = mkdtempSync(join(tmpdir(), "skillcdn-managed-published-"));
    try {
      const h = harness({ packsRoot: own, packsPublish: {} });
      const admin = await account(h, fresh("hana"), "admin");
      const member = await account(h, fresh("ines"), "member");
      const address = "/local/harbour/tides";
      const publisher = await h.request("/admin/v1/pack-tokens", {
        method: "POST",
        headers: operator,
        body: JSON.stringify({ address, label: "the harbour's publisher", may: "publish" }),
      });
      const { token } = (await publisher.json()) as { token: string };
      const versions: string[] = [];
      for (const sentence of ["High water at noon.", "High water at one."]) {
        const put = await h.request(`/api/v1/packs${address}`, {
          method: "PUT",
          headers: { authorization: `Bearer ${token}` },
          body: await tarOf({
            "SKILLCDN.md":
              "---\nname: Tides\ndescription: Tides, as a pack of documents for the harbour's agents.\ndocuments:\n  - docs\nlicense: MIT\n---\n",
            "docs/README.md": `# Tides\n\n${sentence}\n`,
          }),
        });
        expect(put.status).toBe(200);
        versions.push(restPublishedSchema.parse(await put.json()).version);
      }
      await deleteAuditEventsBefore(testDatabase.database, new Date("2200-01-01T00:00:00Z"));

      const steps: readonly { readonly ask: Ask; readonly status: number }[] = [
        { ask: { method: "GET", path: `/packs${address}` }, status: 200 },
        { ask: { method: "GET", path: `/publications?address=${address}` }, status: 200 },
        {
          ask: { method: "POST", path: `/packs${address}/versions/${versions[0]}/restore` },
          status: 200,
        },
        { ask: { method: "DELETE", path: `/packs${address}` }, status: 200 },
      ];
      const answers: unknown[] = [];
      for (const { ask: asked, status } of steps) {
        const name = `${asked.method} ${asked.path}`;
        const visitor = await ask(h, asked);
        expect(visitor.status, name).toBe(401);
        const byToken = await ask(h, asked, { bearer: ADMIN });
        expect(byToken.status, name).toBe(401);
        expect(await codeOf(byToken), name).toBe("auth.required");
        const byMember = await ask(h, asked, { cookie: member.cookie });
        expect(byMember.status, name).toBe(403);
        expect(await codeOf(byMember), name).toBe("manage.forbidden");
        if (asked.method !== "GET") {
          for (const origin of [ELSEWHERE, null]) {
            const foreign = await ask(h, asked, { cookie: admin.cookie, origin });
            expect(foreign.status, name).toBe(403);
            expect(await codeOf(foreign), name).toBe("auth.forbidden_origin");
          }
        }
        const done = await ask(h, asked, { cookie: admin.cookie });
        expect(done.status, name).toBe(status);
        expect(done.headers.get("cache-control"), name).toBe("no-store");
        answers.push(await done.json());
      }

      // What an administrator reads is what the operator reads.
      const [pack, record, restoring, withdrawing] = answers;
      expect(restPackSchema.parse(pack).versions.map((version) => version.id)).toEqual([
        versions[0],
      ]);
      expect(restPublicationsSchema.parse(record).items).toHaveLength(2);
      const restored = restPublishedSchema.parse(restoring);
      expect(restored.outcome).toBe("restored");
      expect(restWithdrawnSchema.parse(withdrawing).outcome).toBe("withdrawn");

      // The record of publications names the administrator, by id and by email, as the audit
      // record does; and the tree they put back says who put it there.
      const rows = restPublicationsSchema.parse(
        await (
          await h.request(`/admin/v1/publications?address=${address}`, { headers: operator })
        ).json(),
      ).items;
      const theirs = { kind: "account", id: admin.id, label: admin.email };
      expect(rows.map((row) => [row.action, row.outcome, row.by])).toEqual([
        ["withdraw", "withdrawn", theirs],
        ["restore", "restored", theirs],
        ["publish", "published", expect.objectContaining({ kind: "token" })],
        ["publish", "published", expect.objectContaining({ kind: "token" })],
      ]);
      const events = await recorded();
      expect(events.map((event) => [event.action, event.outcome, event.target])).toEqual([
        ["pack.restored", "done", address],
        ["pack.withdrawn", "done", address],
      ]);
      for (const event of events) {
        expect([event.actorKind, event.actorId, event.actorLabel]).toEqual([
          "account",
          admin.id,
          admin.email,
        ]);
      }
      // A kept version brings the withdrawn pack back, and the tree in place says who put it.
      const kept = restPackSchema.parse(
        await (await h.request(`/admin/v1/packs${address}`, { headers: operator })).json(),
      );
      expect(kept.published).toBeNull();
      const back = await ask(
        h,
        { method: "POST", path: `/packs${address}/versions/${kept.versions[0]?.id}/restore` },
        { cookie: admin.cookie },
      );
      expect(back.status).toBe(200);
      const again = restPackSchema.parse(
        await (
          await ask(h, { method: "GET", path: `/packs${address}` }, { cookie: admin.cookie })
        ).json(),
      );
      expect(again.published?.publishedBy).toEqual(theirs);
    } finally {
      rmSync(own, { recursive: true, force: true });
    }
  });

  it("puts back no version and withdraws no pack where the deployment takes no published packs", async () => {
    const h = harness();
    const admin = await account(h, fresh("hana"), "admin");
    const mine = { cookie: admin.cookie };
    const said = await (await ask(h, { method: "GET", path: "/nothing" }, mine)).json();
    for (const asked of [
      { method: "GET", path: "/packs/local/atlas/rivers" },
      { method: "POST", path: "/packs/local/atlas/rivers/versions/v1/restore" },
      { method: "DELETE", path: "/packs/local/atlas/rivers" },
      { method: "GET", path: "/publications" },
      { method: "POST", path: "/packs/local/atlas/rivers/versions/v1/restore/again" },
      { method: "GET", path: "/packs/local/atlas" },
      { method: "GET", path: "/packs/gh/acme/skills" },
    ] satisfies Ask[]) {
      const name = `${asked.method} ${asked.path}`;
      const response = await ask(h, asked, mine);
      expect(response.status, name).toBe(404);
      expect(await response.json(), name).toEqual(said);
    }
  });

  it("answers what the operator's own operations answer, by the same handlers", async () => {
    const h = harness();
    const admin = await account(h, fresh("hana"), "admin");
    const mine = { cookie: admin.cookie };

    const email = fresh("mira");
    const making = await ask(
      h,
      { method: "POST", path: "/accounts", body: { email, role: "member", name: "Mira" } },
      mine,
    );
    const body = (await making.json()) as { password: string; item: { id: string } };
    expect(body.password).toMatch(/^[2-9A-HJ-NP-Z]{5}(-[2-9A-HJ-NP-Z]{5}){3}$/);
    // The operator sees the account an administrator made, and the reverse.
    const theirs = (await (
      await h.request(`/admin/v1/accounts?query=${encodeURIComponent(email)}`, {
        headers: operator,
      })
    ).json()) as { items: { id: string; email: string }[] };
    const seen = (await (
      await ask(h, { method: "GET", path: `/accounts?query=${encodeURIComponent(email)}` }, mine)
    ).json()) as {
      items: { id: string; email: string }[];
    };
    expect(seen).toEqual(theirs);
    expect(seen.items.some((item) => item.id === body.item.id && item.email === email)).toBe(true);
    // In the shapes of the contract the pages read them with.
    restLocalAccountPasswordSchema.parse(body);
    restLocalAccountsSchema.parse(seen);

    // A token an administrator made reads the pack.
    const token = await ask(
      h,
      {
        method: "POST",
        path: "/pack-tokens",
        body: { address: "/local/atlas/rivers", label: "a reader" },
      },
      mine,
    );
    const secret = ((await token.json()) as { token: string }).token;
    const read = await h.request("/api/v1/mounts/local/atlas/rivers", {
      headers: { authorization: `Bearer ${secret}` },
    });
    expect(read.status).toBe(200);

    // The audit record, read with what a page of it asks.
    const audit = await ask(h, { method: "GET", path: "/audit?action=account.made" }, mine);
    const events = (await audit.json()) as {
      items: { action: string; actor: { kind: string; id: string; label: string } }[];
    };
    restAuditEventsSchema.parse(events);
    expect(events.items[0]).toMatchObject({
      action: "account.made",
      actor: { kind: "account", id: admin.id, label: admin.email },
      target: email,
    });
    // What this administrator did, and what nobody else did, by who acted.
    const byThem = await ask(h, { method: "GET", path: `/audit?actor=${admin.id}` }, mine);
    const done = restAuditEventsSchema.parse(await byThem.json());
    expect(done.items.length).toBeGreaterThan(0);
    expect(done.items.every((event) => event.actor.id === admin.id)).toBe(true);
    expect(done.items.map((event) => event.action)).toContain("pack_token.made");
    // No password is in an answer but the one that made it, nor in the record or the log.
    const everything = JSON.stringify([events, seen, h.logs]);
    expect(everything).not.toContain(body.password);
    expect(everything).not.toContain(secret);
  });

  it("answers the accounts and the tokens a page at a time, alike at both doors (ADR-0183)", async () => {
    const h = harness();
    const admin = await account(h, fresh("paging-admin"), "admin");
    const mine = { cookie: admin.cookie };
    // Accounts of their own, found by a word nobody else's email holds.
    const word = `pages${made}`;
    const emails: string[] = [];
    for (const name of ["ana", "bo", "cy", "di", "ed"]) {
      const email = `${word}-${name}@example.test`;
      emails.push(email);
      const making = await ask(
        h,
        { method: "POST", path: "/accounts", body: { email, role: "member" } },
        mine,
      );
      expect(making.status).toBe(201);
    }
    const accounts = async (query: string, door: "operator" | "manage" = "manage") =>
      restLocalAccountsSchema.parse(
        await (door === "operator"
          ? await h.request(`/admin/v1/accounts?${query}`, { headers: operator })
          : await ask(h, { method: "GET", path: `/accounts?${query}` }, mine)
        ).json(),
      );
    const first = await accounts(`query=${word}&limit=2`);
    expect([first.total, first.items.map((item) => item.email)]).toEqual([5, emails.slice(0, 2)]);
    expect(first.nextCursor).not.toBeNull();
    const after = `query=${word}&limit=2&cursor=${encodeURIComponent(first.nextCursor ?? "")}`;
    const second = await accounts(after);
    expect(second.items.map((item) => item.email)).toEqual(emails.slice(2, 4));
    // The same handler answers the operator, the same page after the same cursor.
    expect(await accounts(after, "operator")).toEqual(second);
    const third = await accounts(
      `query=${word}&limit=2&cursor=${encodeURIComponent(second.nextCursor ?? "")}`,
    );
    expect([third.items.map((item) => item.email), third.nextCursor]).toEqual([
      emails.slice(4),
      null,
    ]);
    // Twenty unless said; narrowed by role and state, in the filters' total.
    expect((await accounts("")).items.length).toBeLessThanOrEqual(20);
    expect((await accounts(`query=${word.toUpperCase()}&role=admin`)).total).toBe(0);
    expect((await accounts(`query=${word}&role=member&disabled=false`)).total).toBe(5);
    expect((await accounts(`query=${word}&disabled=true`)).total).toBe(0);
    for (const query of ["limit=0", "limit=101", "cursor=!", "role=owner", "disabled=yes"]) {
      const refused = await ask(h, { method: "GET", path: `/accounts?${query}` }, mine);
      expect([
        query,
        refused.status,
        ((await refused.json()) as { error: { code: string } }).error.code,
      ]).toEqual([query, 400, "account.invalid_query"]);
    }

    // Tokens newest first, searched by their label.
    const labels: string[] = [];
    for (const index of [1, 2, 3]) {
      const label = `${word} token ${index}`;
      labels.unshift(label);
      const making = await ask(
        h,
        { method: "POST", path: "/pack-tokens", body: { address: "/local/atlas/rivers", label } },
        mine,
      );
      expect(making.status).toBe(201);
    }
    const tokens = async (query: string) =>
      restPackTokensSchema.parse(
        await (await ask(h, { method: "GET", path: `/pack-tokens?${query}` }, mine)).json(),
      );
    const newest = await tokens(`query=${word}&limit=2`);
    expect([newest.total, newest.items.map((item) => item.label)]).toEqual([3, labels.slice(0, 2)]);
    const oldest = await tokens(
      `query=${word}&limit=2&cursor=${encodeURIComponent(newest.nextCursor ?? "")}`,
    );
    expect([oldest.items.map((item) => item.label), oldest.nextCursor]).toEqual([
      labels.slice(2),
      null,
    ]);
    for (const query of ["limit=500", "cursor=1_x"]) {
      expect([
        query,
        (await ask(h, { method: "GET", path: `/pack-tokens?${query}` }, mine)).status,
      ]).toEqual([query, 400]);
    }
  });

  it("sums the installation up for the overview, and lists the owners a page at a time (ADR-0183)", async () => {
    // A directory of its own: its owners are no other test's.
    const own = mkdtempSync(join(tmpdir(), "skillcdn-owners-"));
    try {
      for (const [owner, name] of [
        ["fen", "reeds"],
        ["fen", "tides"],
        ["moor", "charts"],
      ] as const) {
        const pack = join(own, owner, name);
        mkdirSync(join(pack, "docs"), { recursive: true });
        writeFileSync(
          join(pack, "SKILLCDN.md"),
          `---\nname: ${name}\ndescription: The ${name} of the valley, as a pack of documents.\ndocuments:\n  - docs\n---\n`,
        );
        writeFileSync(join(pack, "docs", "README.md"), `# ${name}\n`);
      }
      const h = harness({ packsRoot: own });
      const admin = await account(h, fresh("summing-admin"), "admin");
      const mine = { cookie: admin.cookie };
      const waiting = fresh("summing-waiting");
      expect(
        (
          await ask(
            h,
            { method: "POST", path: "/accounts", body: { email: waiting, role: "member" } },
            mine,
          )
        ).status,
      ).toBe(201);
      const soon = `summing soon ${made}`;
      for (const [label, expiresInDays] of [
        [soon, 3],
        [`summing later ${made}`, 30],
      ] as const) {
        const making = await ask(
          h,
          {
            method: "POST",
            path: "/pack-tokens",
            body: { address: "/local/fen", label, expiresInDays },
          },
          mine,
        );
        expect(making.status).toBe(201);
      }
      // An owner set apart with no pack, and a pack with a setting of its own.
      for (const [path, visibility] of [
        ["/packs/local/quarry/visibility", "private"],
        ["/packs/local/moor/charts/visibility", "private"],
      ] as const) {
        expect((await ask(h, { method: "PUT", path, body: { visibility } }, mine)).status).toBe(
          200,
        );
      }

      const summed = restManageSummarySchema.parse(
        await (await ask(h, { method: "GET", path: "/summary" }, mine)).json(),
      );
      // The people and tokens of the other tests of this file are counted too: what is checked
      // is what each count holds.
      expect(summed.people?.total).toBeGreaterThanOrEqual(2);
      expect(summed.people?.waiting).toBeGreaterThanOrEqual(1);
      expect(summed.attention.waiting.length).toBe(Math.min(20, summed.people?.waiting ?? 0));
      expect(
        summed.attention.waiting.every((one) => one.passwordMustChange && one.disabledAt === null),
      ).toBe(true);
      expect(summed.tokens?.ending).toBeGreaterThanOrEqual(1);
      const ends = summed.attention.ending.map((one) => one.expiresAt ?? "");
      expect(ends).toEqual([...ends].sort());
      expect(summed.attention.ending.some((one) => one.label === soon)).toBe(
        (summed.tokens?.ending ?? 0) <= 20,
      );
      expect(summed.attention.ending.every((one) => !one.label.startsWith("summing later"))).toBe(
        true,
      );
      // Nothing read yet: three packs, none indexed.
      expect(summed.packs).toEqual({ total: 3, ready: 0, indexing: 0, failed: 0 });
      // The same handler answers the operator.
      const operators = restManageSummarySchema.parse(
        await (await h.request("/admin/v1/summary", { headers: operator })).json(),
      );
      expect([operators.people?.total, operators.packs]).toEqual([
        summed.people?.total,
        summed.packs,
      ]);

      const owners = async (query: string) =>
        restPackOwnersSchema.parse(
          await (await ask(h, { method: "GET", path: `/pack-owners?${query}` }, mine)).json(),
        );
      const all = await owners("");
      expect(all).toEqual({
        items: [
          { owner: "fen", visibility: null, packs: 2, apart: 0 },
          { owner: "moor", visibility: null, packs: 1, apart: 1 },
          { owner: "quarry", visibility: "private", packs: 0, apart: 0 },
        ],
        nextCursor: null,
        total: 3,
        default: "private",
      });
      const first = await owners("limit=2");
      expect([first.items.map((item) => item.owner), first.total]).toEqual([["fen", "moor"], 3]);
      const next = await owners(`limit=2&cursor=${encodeURIComponent(first.nextCursor ?? "")}`);
      expect([next.items.map((item) => item.owner), next.nextCursor]).toEqual([["quarry"], null]);
      expect((await owners("query=OO")).items.map((item) => item.owner)).toEqual(["moor"]);
      const packCursor = Buffer.from("fen/reeds").toString("base64url");
      for (const query of ["limit=0", "cursor=!", `cursor=${packCursor}`]) {
        const refused = await ask(h, { method: "GET", path: `/pack-owners?${query}` }, mine);
        expect([query, refused.status]).toEqual([query, 400]);
      }
    } finally {
      rmSync(own, { recursive: true, force: true });
    }
  });

  it("holds the last administrator as one, and lets an account that is none in no longer", async () => {
    const h = harness();
    // Every administrator another test left is disabled first: this one is then the last.
    const before = (await (
      await h.request("/admin/v1/accounts?role=admin&disabled=false&limit=100", {
        headers: operator,
      })
    ).json()) as {
      items: { id: string; role: string; disabledAt: string | null }[];
    };
    const admin = await account(h, fresh("hana"), "admin");
    for (const other of before.items) {
      if (other.role === "admin" && other.disabledAt === null) {
        const disabled = await h.request(`/admin/v1/accounts/${other.id}/disable`, {
          method: "POST",
          headers: operator,
        });
        expect(disabled.status).toBe(200);
      }
    }
    const mine = { cookie: admin.cookie };
    const self = `/accounts/${admin.id}`;
    const demoting = await ask(h, { method: "PATCH", path: self, body: { role: "member" } }, mine);
    expect(demoting.status).toBe(409);
    expect(await codeOf(demoting)).toBe("account.last_admin");
    const disabling = await ask(h, { method: "POST", path: `${self}/disable` }, mine);
    expect(disabling.status).toBe(409);

    // With another administrator there, the first makes itself a member: its next request
    // is a member's.
    const second = await account(h, fresh("keeper"), "admin");
    const demoted = await ask(h, { method: "PATCH", path: self, body: { role: "member" } }, mine);
    expect(demoted.status).toBe(200);
    const after = await ask(h, { method: "GET", path: "/accounts" }, mine);
    expect(after.status).toBe(403);
    expect(
      (await ask(h, { method: "GET", path: "/accounts" }, { cookie: second.cookie })).status,
    ).toBe(200);
    // A refusal at the door is a line of the log with the account, and no event.
    expect(h.logs).toContainEqual(
      expect.objectContaining({
        level: 40,
        msg: "a request to an administrator's operation by an account that is none",
        account: admin.id,
      }),
    );
  });
});

describe("where the administrators' operations are", () => {
  it("leaves the admin API the operator's: a session opens nothing of it", async () => {
    // With a port of its own the admin API is not on the listener everyone reaches at all.
    const apart = harness({ adminPort: 11187 });
    const admin = await account2(apart);
    for (const path of ["/admin/v1/accounts", "/admin/v1/repositories", "/admin/v1/audit"]) {
      const response = await apart.request(path, { headers: { cookie: admin.cookie } });
      expect(response.status, path).toBe(404);
      expect(await codeOf(response), path).toBe("not_found");
    }
    // The operations given to an administrator are on that listener, and not on the operator's.
    const given = await ask(apart, { method: "GET", path: "/accounts" }, { cookie: admin.cookie });
    expect(given.status).toBe(200);
    const onOperator = await apart.operatorRequest(`${MANAGE}/accounts`, {
      headers: { cookie: admin.cookie, ...operator },
    });
    expect(onOperator.status).toBe(404);

    // On one listener the admin API asks for the operator's token, whoever is signed in.
    const together = harness();
    const there = await together.signInAccount(admin.email, passwordOf(admin.email));
    const refused = await together.request("/admin/v1/accounts", { headers: { cookie: there } });
    expect(refused.status).toBe(401);
    expect(await codeOf(refused)).toBe("admin.unauthorized");
  });

  it("is there without the operator's token, and not without accounts", async () => {
    const tokenless = createHarness(testDatabase, { localAccounts: true });
    const seeded = harness();
    const admin = await account(seeded, fresh("hana"), "admin");
    const cookie = await tokenless.signInAccount(admin.email, passwordOf(admin.email));
    const listed = await ask(tokenless, { method: "GET", path: "/accounts" }, { cookie });
    expect(listed.status).toBe(200);
    // The tokens of the packs are there where the packs are read with one, and only there.
    expect((await ask(tokenless, { method: "GET", path: "/pack-tokens" }, { cookie })).status).toBe(
      404,
    );

    const without = createHarness(testDatabase, { adminToken: ADMIN });
    for (const headers of [{}, operator, { cookie }]) {
      const response = await without.request(`${MANAGE}/accounts`, { headers });
      expect(response.status).toBe(404);
    }
  });
});

/** An administrator of a harness whose admin API is on a listener of its own. */
async function account2(h: Harness): Promise<Signed> {
  const email = fresh("hana");
  const response = await h.operatorRequest("/admin/v1/accounts", {
    method: "POST",
    headers: operator,
    body: JSON.stringify({ email, role: "admin" }),
  });
  expect(response.status).toBe(201);
  const body = (await response.json()) as { password: string; item: { id: string } };
  const set = await h.request(AUTH_ROUTES.localPassword, {
    method: "POST",
    headers: { origin: h.origin, "content-type": "application/json" },
    body: JSON.stringify({ email, current: body.password, password: passwordOf(email) }),
  });
  expect(set.status).toBe(200);
  return { id: body.item.id, email, cookie: await h.signInAccount(email, passwordOf(email)) };
}

describe("the administrators' pages", () => {
  it("are one document for everyone where the installation keeps accounts, and nothing where it keeps none", async () => {
    const build = createWebBuild();
    try {
      const web = await loadWebBundle(build.root, {
        publicUrl: "https://skillcdn.test",
        tags: { landingSections: [], packs: "token", signIn: "local", gitHost: false },
      });
      const browser = { accept: "text/html,application/xhtml+xml" };
      // The browser shows the area to an administrator alone (ADR-0175); the server does not
      // know who asks for a document, and sends everyone the same one.
      const kept = harness({ web, gitHosts: "none", landing: false });
      const admin = await account(kept, fresh("ines"), "admin");
      for (const headers of [browser, { ...browser, cookie: admin.cookie }]) {
        for (const path of ["/manage", "/manage/people", "/manage/packs/atlas/rivers"]) {
          const page = await kept.request(path, { headers });
          expect(page.status, path).toBe(200);
          expect(page.headers.get("cache-control"), path).toBe(
            "public, max-age=0, must-revalidate",
          );
        }
      }
      const none = createHarness(testDatabase, {
        adminToken: ADMIN,
        packsRoot: root,
        packsAccess: "token",
        gitHosts: "none",
        landing: false,
        web,
      });
      for (const path of ["/manage", "/manage/people"]) {
        expect((await none.request(path, { headers: browser })).status, path).toBe(404);
      }
    } finally {
      build.remove();
    }
  });
});
