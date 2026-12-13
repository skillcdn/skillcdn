import { describe, expect, it } from "vitest";
import {
  keyOfTextCursor,
  momentCursor,
  pageLimit,
  pageSearch,
  positionOfMomentCursor,
  textCursor,
} from "./list-pages.js";

// The pages of the administrators' lists (ADR-0183): a cursor is one the server made, or none.

describe("a page of a list", () => {
  it("holds 20 rows unless said, and from 1 to 100", () => {
    expect(pageLimit.parse(undefined)).toBe(20);
    expect(pageLimit.parse("100")).toBe(100);
    for (const wrong of ["0", "101", "1.5", "many", "-3"]) {
      expect(pageLimit.safeParse(wrong).success, wrong).toBe(false);
    }
  });

  it("is searched by a text without its spaces, and by nothing for an empty one", () => {
    expect(pageSearch.parse("  ada ")).toBe("ada");
    expect(pageSearch.parse("   ")).toBeUndefined();
    expect(pageSearch.safeParse("x".repeat(201)).success).toBe(false);
  });

  it("starts after a key of text the cursor holds as it was made", () => {
    for (const key of ["ada+one@example.test", "acme/handbook", "caf\u00e9/stra\u00dfe"]) {
      expect(keyOfTextCursor(textCursor(key))).toBe(key);
    }
    for (const wrong of ["", "!!!", "YWRh=", "YWRh!", "a".repeat(2000), "Zm9v\n"]) {
      expect(keyOfTextCursor(wrong), wrong).toBeUndefined();
    }
  });

  it("starts after the moment and the id a cursor of a list newest first holds", () => {
    const position = {
      createdAt: new Date("2026-12-14T09:00:00.123Z"),
      id: "0198a1b2-0000-7000-8000-000000000001",
    };
    expect(positionOfMomentCursor(momentCursor(position))).toEqual(position);
    for (const wrong of ["", "1_x", "x_0198a1b2-0000-7000-8000-000000000001", "1_2_3"]) {
      expect(positionOfMomentCursor(wrong), wrong).toBeUndefined();
    }
  });
});
