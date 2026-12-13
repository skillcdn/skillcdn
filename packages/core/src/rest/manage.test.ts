import { describe, expect, it } from "vitest";
import {
  restAuditEventSchema,
  restAuditEventsSchema,
  restLocalAccountPasswordSchema,
  restLocalAccountSchema,
} from "./manage.js";

const ACCOUNT = {
  id: "99999999-9999-4999-8999-999999999999",
  email: "ada@example.test",
  name: "Ada",
  role: "member",
  disabledAt: null,
  passwordMustChange: true,
  passwordSetAt: "2026-05-01T10:15:00.000Z",
  createdAt: "2026-05-01T10:15:00.000Z",
  grants: [
    {
      id: "11111111-1111-4111-8111-111111111111",
      address: "/local/harbour",
      may: "read",
      createdAt: "2026-05-01T10:15:00.000Z",
    },
  ],
};

const EVENT = {
  id: "22222222-2222-4222-8222-222222222222",
  createdAt: "2026-05-01T10:15:00.000Z",
  actor: { kind: "account", id: ACCOUNT.id, label: ACCOUNT.email },
  client: { address: "192.0.2.7", country: null },
  action: "pack_token.made",
  target: "33333333-3333-4333-8333-333333333333",
  outcome: "done",
  details: { address: "/local/harbour", may: "read", expiresAt: null, grants: 2, changed: true },
};

describe("the accounts of the installation, as whoever manages them sees them", () => {
  it("reads an account with its grants, and the password made for it once", () => {
    expect(restLocalAccountSchema.parse(ACCOUNT)).toEqual(ACCOUNT);
    const made = { password: "p".repeat(23), item: { ...ACCOUNT, role: "admin", grants: [] } };
    expect(restLocalAccountPasswordSchema.parse(made)).toEqual(made);
  });

  it("refuses a role, a grant or a key that is not the contract's", () => {
    for (const account of [
      { ...ACCOUNT, role: "owner" },
      { ...ACCOUNT, name: undefined },
      { ...ACCOUNT, grants: [{ ...ACCOUNT.grants[0], may: "write" }] },
      { ...ACCOUNT, disabledAt: 7 },
    ]) {
      expect(restLocalAccountSchema.safeParse(account).success, JSON.stringify(account)).toBe(
        false,
      );
    }
  });
});

describe("the audit record, as its pages read it", () => {
  it("reads an event of each kind of actor, and a page of them", () => {
    for (const actor of [
      { kind: "operator", id: null, label: null },
      { kind: "token", id: "44444444-4444-4444-8444-444444444444", label: "the harbour's agent" },
      { kind: "nobody", id: null, label: null },
    ]) {
      expect(restAuditEventSchema.parse({ ...EVENT, actor }).actor).toEqual(actor);
    }
    const page = {
      items: [EVENT],
      nextCursor: "1777630500000_22222222-2222-4222-8222-222222222222",
    };
    expect(restAuditEventsSchema.parse(page)).toEqual(page);
  });

  it("refuses details that are not flat, and an outcome or an actor it does not know", () => {
    for (const event of [
      { ...EVENT, details: { nested: { deeper: true } } },
      { ...EVENT, details: { list: [1, 2] } },
      { ...EVENT, outcome: "maybe" },
      { ...EVENT, actor: { kind: "someone", id: null, label: null } },
      { ...EVENT, client: { address: null } },
    ]) {
      expect(restAuditEventSchema.safeParse(event).success, JSON.stringify(event)).toBe(false);
    }
  });
});
