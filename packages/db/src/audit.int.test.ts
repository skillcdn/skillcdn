import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  type AuditEventInput,
  type Database,
  deleteAuditEventsBefore,
  deletePublicationsBefore,
  lastPublications,
  listAuditEvents,
  listPublications,
  type PublicationInput,
  recordAuditEvent,
  recordPublication,
} from "./index.js";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "./testing.js";

// The audit record (ADR-0170): an event is written once with who acted, from where, what, on
// what and how it ended; the list is newest first, by action and by time, a page after another;
// and only age removes an event. The record of what was published (ADR-0173) is kept the same way,
// by the pack.

let testDatabase: TestDatabase;
let database: Database;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  database = testDatabase.database;
});
afterAll(async () => {
  await testDatabase?.drop();
});
beforeEach(async () => {
  await deleteAuditEventsBefore(database, new Date("2200-01-01T00:00:00Z"));
});

const at = (text: string): Date => new Date(text);

function event(
  overrides: Partial<AuditEventInput> & Pick<AuditEventInput, "now">,
): AuditEventInput {
  return { actorKind: "operator", action: "pack_token.made", outcome: "done", ...overrides };
}

describe("the audit record", () => {
  it("keeps an event as it was written, and what it leaves out as null", async () => {
    const full = await recordAuditEvent(database, {
      actorKind: "account",
      actorId: "0198a1b2-0000-7000-8000-000000000001",
      actorLabel: "mina",
      clientAddress: "203.0.113.9",
      clientCountry: "KR",
      action: "pack_token.made",
      target: "0198a1b2-0000-7000-8000-000000000002",
      outcome: "done",
      details: { pack: "/local/acme/handbook", expiresInDays: 30, everyPack: false, note: null },
      now: at("2026-12-01T10:00:00.123Z"),
    });
    expect(full).toMatchObject({
      createdAt: at("2026-12-01T10:00:00.123Z"),
      actorKind: "account",
      actorId: "0198a1b2-0000-7000-8000-000000000001",
      actorLabel: "mina",
      clientAddress: "203.0.113.9",
      clientCountry: "KR",
      action: "pack_token.made",
      target: "0198a1b2-0000-7000-8000-000000000002",
      outcome: "done",
      details: { pack: "/local/acme/handbook", expiresInDays: 30, everyPack: false, note: null },
    });
    expect(full.id).toMatch(/^[0-9a-f-]{36}$/);

    const bare = await recordAuditEvent(database, {
      actorKind: "nobody",
      action: "operator.refused",
      outcome: "refused",
      now: at("2026-12-01T10:00:01Z"),
    });
    expect(bare).toMatchObject({
      actorKind: "nobody",
      actorId: null,
      actorLabel: null,
      clientAddress: null,
      clientCountry: null,
      target: null,
      details: {},
    });
    expect(await listAuditEvents(database, { limit: 10 })).toEqual([bare, full]);
  });

  it("refuses an actor or an outcome that is none", async () => {
    await expect(
      recordAuditEvent(database, {
        ...event({ now: at("2026-12-01T10:00:00Z") }),
        actorKind: "somebody" as "nobody",
      }),
    ).rejects.toThrow();
    await expect(
      recordAuditEvent(database, {
        ...event({ now: at("2026-12-01T10:00:00Z") }),
        outcome: "maybe" as "done",
      }),
    ).rejects.toThrow();
    expect(await listAuditEvents(database, { limit: 10 })).toEqual([]);
  });

  it("lists newest first, a page after another, without losing the events of one instant", async () => {
    const same = at("2026-12-02T09:00:00Z");
    await recordAuditEvent(database, event({ target: "a", now: at("2026-12-02T08:00:00Z") }));
    for (const target of ["b", "c", "d"]) {
      await recordAuditEvent(database, event({ target, now: same }));
    }
    await recordAuditEvent(database, event({ target: "e", now: at("2026-12-02T10:00:00Z") }));
    const all = await listAuditEvents(database, { limit: 10 });
    expect(all.map((item) => item.target)).toEqual(["e", "d", "c", "b", "a"]);

    // Two to a page: the next begins after the last of the one before, inside the instant too.
    const seen: string[] = [];
    let after: { createdAt: Date; id: string } | undefined;
    for (let page = 0; page < 4; page += 1) {
      const items = await listAuditEvents(database, { limit: 2, after });
      seen.push(...items.map((item) => item.target ?? ""));
      const last = items.at(-1);
      if (last === undefined) {
        break;
      }
      after = { createdAt: last.createdAt, id: last.id };
    }
    expect(seen).toEqual(["e", "d", "c", "b", "a"]);
  });

  it("filters by the start of the action and by time", async () => {
    const day = (hour: number) => at(`2026-12-03T${String(hour).padStart(2, "0")}:00:00Z`);
    await recordAuditEvent(database, event({ action: "pack_token.made", now: day(1) }));
    await recordAuditEvent(database, event({ action: "pack_token.ended", now: day(2) }));
    await recordAuditEvent(database, event({ action: "pack_tokens_other", now: day(3) }));
    await recordAuditEvent(database, event({ action: "operator.refused", now: day(4) }));
    const actions = async (query: Parameters<typeof listAuditEvents>[1]) =>
      (await listAuditEvents(database, query)).map((item) => item.action);

    expect(await actions({ limit: 10, actionPrefix: "pack_token." })).toEqual([
      "pack_token.ended",
      "pack_token.made",
    ]);
    expect(await actions({ limit: 10, actionPrefix: "operator.refused" })).toEqual([
      "operator.refused",
    ]);
    // The start is compared as it is written: `_` and `%` are characters, not patterns.
    expect(await actions({ limit: 10, actionPrefix: "pack_token_" })).toEqual([]);
    expect(await actions({ limit: 10, actionPrefix: "%" })).toEqual([]);
    // From a time on, that time included, and up to another, that one excluded.
    expect(await actions({ limit: 10, from: day(2), to: day(4) })).toEqual([
      "pack_tokens_other",
      "pack_token.ended",
    ]);
    expect(await actions({ limit: 10, from: day(4) })).toEqual(["operator.refused"]);
    expect(await actions({ limit: 10, to: day(1) })).toEqual([]);
    expect(await actions({ limit: 10, actionPrefix: "pack_token.", from: day(2) })).toEqual([
      "pack_token.ended",
    ]);
  });

  it("filters by who acted: a kind of actor, or one actor by its id", async () => {
    const mina = "0198a1b2-0000-7000-8000-000000000011";
    const jun = "0198a1b2-0000-7000-8000-000000000012";
    const day = (hour: number) => at(`2026-12-04T${String(hour).padStart(2, "0")}:00:00Z`);
    await recordAuditEvent(database, event({ target: "operator", now: day(1) }));
    await recordAuditEvent(
      database,
      event({ actorKind: "account", actorId: mina, target: "mina", now: day(2) }),
    );
    await recordAuditEvent(
      database,
      event({ actorKind: "account", actorId: jun, target: "jun", now: day(3) }),
    );
    await recordAuditEvent(
      database,
      event({ actorKind: "nobody", action: "account.sign_in_refused", target: "x", now: day(4) }),
    );
    const targets = async (query: Parameters<typeof listAuditEvents>[1]) =>
      (await listAuditEvents(database, query)).map((item) => item.target);

    expect(await targets({ limit: 10, actorKind: "operator" })).toEqual(["operator"]);
    expect(await targets({ limit: 10, actorKind: "nobody" })).toEqual(["x"]);
    expect(await targets({ limit: 10, actorId: mina })).toEqual(["mina"]);
    expect(await targets({ limit: 10, actorKind: "account" })).toEqual(["jun", "mina"]);
    // With the other filters, each narrowing what the one before kept.
    expect(await targets({ limit: 10, actorId: jun, from: day(1), to: day(3) })).toEqual([]);
    expect(await targets({ limit: 10, actorId: jun, actionPrefix: "pack_token." })).toEqual([
      "jun",
    ]);
  });

  it("removes the events older than a time and no other", async () => {
    await recordAuditEvent(database, event({ target: "old", now: at("2025-01-01T00:00:00Z") }));
    await recordAuditEvent(database, event({ target: "edge", now: at("2025-06-01T00:00:00Z") }));
    await recordAuditEvent(database, event({ target: "new", now: at("2026-01-01T00:00:00Z") }));
    expect(await deleteAuditEventsBefore(database, at("2025-06-01T00:00:00Z"))).toBe(1);
    expect((await listAuditEvents(database, { limit: 10 })).map((item) => item.target)).toEqual([
      "new",
      "edge",
    ]);
    expect(await deleteAuditEventsBefore(database, at("2025-06-01T00:00:00Z"))).toBe(0);
  });
});

describe("the record of publications", () => {
  /** Writes a row of a pack, published unless said. */
  const publish = (pack: string, now: Date, patch: Partial<PublicationInput> = {}) =>
    recordPublication(database, { pack, action: "publish", outcome: "published", now, ...patch });
  const NOBODY = { tokenId: null, tokenLabel: null, accountId: null, accountLabel: null };
  const ID = "0198a1b2-0000-7000-8000-000000000021";

  it.each<[string, PublicationInput["by"], object]>([
    [
      "a token",
      { kind: "token", id: ID, label: "the nightly job" },
      { actor: "token", tokenId: ID, tokenLabel: "the nightly job" },
    ],
    [
      "an administrator's account",
      { kind: "account", id: ID, label: "mina@example.test" },
      { actor: "account", accountId: ID, accountLabel: "mina@example.test" },
    ],
    ["the operator", undefined, { actor: "operator" }],
  ])("says that %s did it, and names nobody else", async (_who, by, named) => {
    const row = await publish("quay/who", at("2026-12-13T10:00:00Z"), {
      by,
      outcome: "refused",
      reason: "publish.too_large",
    });
    expect(row).toMatchObject({ ...NOBODY, ...named, reason: "publish.too_large" });
    expect(row).toMatchObject({ commitBefore: null, commitAfter: null, diagnostics: 0 });
    expect((await listPublications(database, { pack: "quay/who", limit: 1 }))[0]).toEqual(row);
  });

  it("is a page after another without losing the rows of one instant, and has a last row by pack", async () => {
    const same = at("2026-12-13T09:00:00Z");
    await publish("quay/berths", at("2026-12-13T08:00:00Z"), { version: "1" });
    await publish("quay/berths", same, { version: "2" });
    await publish("quay/cranes", same, { version: "of another pack" });
    await publish("quay/berths", same, { version: "3" });
    await publish("quay/berths", same, { version: "4" });
    const seen: (string | null)[][] = [];
    let before: { createdAt: Date; id: string } | undefined;
    do {
      const page = await listPublications(database, { pack: "quay/berths", before, limit: 2 });
      seen.push(page.map((row) => row.version));
      before = page.at(-1);
    } while (before !== undefined);
    expect(seen).toEqual([["4", "3"], ["2", "1"], []]);

    const last = await lastPublications(database, ["quay/berths", "quay/cranes", "quay/none"]);
    expect([...last].map(([pack, row]) => [pack, row.version]).sort()).toEqual([
      ["quay/berths", "4"],
      ["quay/cranes", "of another pack"],
    ]);
    expect(await lastPublications(database, [])).toEqual(new Map());
  });

  it("loses the rows older than a time and no other", async () => {
    const edge = at("2025-06-01T00:00:00Z");
    await publish("quay/old", new Date(edge.getTime() - 1));
    await publish("quay/edge", edge);
    expect(await deletePublicationsBefore(database, edge)).toBe(1);
    expect(await listPublications(database, { pack: "quay/old", limit: 10 })).toEqual([]);
    expect(await listPublications(database, { pack: "quay/edge", limit: 10 })).toHaveLength(1);
  });
});
