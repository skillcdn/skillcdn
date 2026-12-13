import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  type AuditEventInput,
  type Database,
  deleteAuditEventsBefore,
  listAuditEvents,
  recordAuditEvent,
} from "./index.js";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "./testing.js";

// The audit record (ADR-0170): an event is written once with who acted, from where, what, on
// what and how it ended; the list is newest first, by action and by time, a page after another;
// and only age removes an event.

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
    const written = [
      await recordAuditEvent(database, event({ target: "a", now: at("2026-12-02T08:00:00Z") })),
      await recordAuditEvent(database, event({ target: "b", now: same })),
      await recordAuditEvent(database, event({ target: "c", now: same })),
      await recordAuditEvent(database, event({ target: "d", now: same })),
      await recordAuditEvent(database, event({ target: "e", now: at("2026-12-02T10:00:00Z") })),
    ];
    const all = await listAuditEvents(database, { limit: 10 });
    expect(all.map((item) => item.target)).toEqual(["e", "d", "c", "b", "a"]);
    expect(new Set(all.map((item) => item.id)).size).toBe(written.length);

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
