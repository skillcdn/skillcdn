import { describe, expect, it } from "vitest";
import { continuationKey, continuationOffset, nextContinuation } from "./continuation.js";

const KEY = continuationKey(["an index", 1, "", "browse", "docs", ""]);
const cursorOf = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

describe("where a continuation goes on from", () => {
  it("is the start without a cursor, and where the last page ended with one", () => {
    expect(continuationOffset(undefined, KEY)).toBe(0);
    expect(continuationOffset(nextContinuation(KEY, 40), KEY)).toBe(40);
  });

  // A cursor comes back from the caller, who can write anything into it.
  it.each<readonly [what: string, cursor: string]>([
    ["of another request", nextContinuation(continuationKey(["an index", 1, "", "browse"]), 40)],
    ["that is empty", ""],
    ["that is no cursor", "page two"],
    ["that holds no JSON", "cGFnZQ"],
    ["that holds nothing", cursorOf(null)],
    ["without a key", cursorOf({ offset: 40 })],
    ["without a place", cursorOf({ key: KEY })],
    ["before the start", cursorOf({ key: KEY, offset: -1 })],
    ["between two entries", cursorOf({ key: KEY, offset: 1.5 })],
    ["past what is counted", cursorOf({ key: KEY, offset: 2 ** 53 })],
    ["at a place that is a text", cursorOf({ key: KEY, offset: "40" })],
    ["too long to be one", cursorOf({ key: KEY, offset: 40, more: "x".repeat(4096) })],
  ])("is refused for a cursor %s", (_what, cursor) => {
    expect(() => continuationOffset(cursor, KEY)).toThrow(
      expect.objectContaining({ code: "request.invalid" }),
    );
  });
});
