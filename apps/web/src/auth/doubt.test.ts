import { describe, expect, it } from "vitest";
import { CONFIRMED_FOR_MS, sessionDoubt } from "./doubt.js";

/** A page at a clock the test moves. */
function pageAt() {
  const clock = { now: 1_000_000 };
  return { clock, doubt: sessionDoubt(() => clock.now) };
}

describe("asking who is signed in after a refusal", () => {
  it("is done once for as many as come together", () => {
    const { doubt } = pageAt();
    expect([404, 404, 403, 401].map((status) => doubt.worthAsking(status))).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  it("is not done again for an ordinary one until the person confirmed may have changed", () => {
    const { clock, doubt } = pageAt();
    expect(doubt.worthAsking(404)).toBe(true);
    doubt.settled(true);
    clock.now += CONFIRMED_FOR_MS - 1;
    expect(doubt.worthAsking(404)).toBe(false);
    expect(doubt.worthAsking(403)).toBe(false);
    clock.now += 1;
    expect(doubt.worthAsking(404)).toBe(true);
  });

  it("is always done for 401, which nobody signed in is answered", () => {
    const { doubt } = pageAt();
    expect(doubt.worthAsking(404)).toBe(true);
    doubt.settled(true);
    expect(doubt.worthAsking(401)).toBe(true);
  });

  it("is done at the next one where the server could not say", () => {
    const { doubt } = pageAt();
    expect(doubt.worthAsking(404)).toBe(true);
    doubt.settled(false);
    expect(doubt.worthAsking(404)).toBe(true);
  });
});
