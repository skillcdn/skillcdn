import { describe, expect, it } from "vitest";
import { DomainError, RequestLimitedError } from "./errors.js";

describe("a request past what its client may ask in a time", () => {
  it("says when to ask again, in whole seconds and one at least", () => {
    const error = new RequestLimitedError(40);
    expect(error).toBeInstanceOf(DomainError);
    expect(error.code).toBe("request.limited");
    expect(error.retryAfterSeconds).toBe(40);
    expect(error.message).toBe("Too many requests. Try again in 40 seconds.");
    // What is left of a second is a second to wait, and so is nothing at all.
    expect(new RequestLimitedError(1.2).retryAfterSeconds).toBe(2);
    for (const seconds of [1, 0.2, 0, -5]) {
      expect(new RequestLimitedError(seconds)).toMatchObject({
        retryAfterSeconds: 1,
        message: "Too many requests. Try again in 1 second.",
      });
    }
  });
});
