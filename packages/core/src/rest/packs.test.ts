import { describe, expect, it } from "vitest";
import { restPublisherSchema } from "./packs.js";

describe("who published, as the record of publications names them", () => {
  it("is the operator, a token or an administrator's account, each with what it had then", () => {
    for (const publisher of [
      { kind: "operator" },
      {
        kind: "token",
        id: "55555555-5555-4555-8555-555555555555",
        label: "the author",
        account: null,
      },
      // A token an account made names the account while the token is there (ADR-0178).
      {
        kind: "token",
        id: "55555555-5555-4555-8555-555555555555",
        label: "the author",
        account: { email: "mina@example.test", name: null },
      },
      // A token removed since, or an account: the row outlives either, by its label.
      { kind: "token", id: null, label: "the author", account: null },
      { kind: "account", id: "99999999-9999-4999-8999-999999999999", label: "ada@example.test" },
      { kind: "account", id: null, label: "ada@example.test" },
    ]) {
      expect(restPublisherSchema.parse(publisher), publisher.kind).toEqual(publisher);
    }
  });

  it("is nothing else: another kind, or an account without its label", () => {
    for (const publisher of [
      { kind: "nobody" },
      { kind: "account", id: "99999999-9999-4999-8999-999999999999" },
      { kind: "token", label: 7 },
      "operator",
      null,
    ]) {
      expect(restPublisherSchema.safeParse(publisher).success, JSON.stringify(publisher)).toBe(
        false,
      );
    }
  });
});
