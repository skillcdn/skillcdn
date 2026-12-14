import { describe, expect, it } from "vitest";
import { messagesFor } from "../i18n/index.js";
import { dateText, dayKey, dayStart, whenText } from "./when.js";

// Moments made in the local time zone, as the pages reckon them.
const NOW = new Date(2026, 11, 13, 21, 0);
const at = (...parts: [number, number, number, number, number]): string =>
  new Date(...parts).toISOString();

describe("a moment as the pages say it", () => {
  const en = messagesFor("en");
  const ko = messagesFor("ko");

  it("names today and yesterday, leaves out this year and says any other", () => {
    expect(whenText(en, "en", at(2026, 11, 13, 20, 17), NOW)).toMatch(/^Today, 8:17\sPM$/);
    expect(whenText(en, "en", at(2026, 11, 12, 9, 5), NOW)).toMatch(/^Yesterday, 9:05\sAM$/);
    expect(whenText(en, "en", at(2026, 11, 11, 21, 40), NOW)).not.toContain("2026");
    expect(whenText(en, "en", at(2025, 11, 11, 21, 40), NOW)).toContain("2025");
    expect(dateText(ko, "ko", at(2026, 11, 13, 1, 0), NOW)).toBe("오늘");
    expect(dateText(ko, "ko", at(2026, 11, 12, 1, 0), NOW)).toBe("어제");
  });

  it("says today and yesterday as words of a sentence where the language tells them apart", () => {
    expect(en.account.tokens.madeAt(dateText(en, "en", at(2026, 11, 13, 1, 0), NOW, true))).toBe(
      "Made today",
    );
    expect(whenText(en, "en", at(2026, 11, 12, 9, 5), NOW, true)).toMatch(/^yesterday, 9:05\sAM$/);
    // A day of another kind keeps its own capitals.
    expect(dateText(en, "en", at(2026, 11, 11, 1, 0), NOW, true)).toBe("Dec 11");
    expect(dateText(ko, "ko", at(2026, 11, 13, 1, 0), NOW, true)).toBe("오늘");
  });

  it("begins a day the reader picks at their own midnight, as the day's key reads it back", () => {
    expect(dayStart("2026-12-13").toISOString()).toBe(at(2026, 11, 13, 0, 0));
    expect(dayStart("2026-12-13", 1).toISOString()).toBe(at(2026, 11, 14, 0, 0));
    // The day after the last of a year is the first of the next.
    expect(dayStart("2026-12-31", 1).toISOString()).toBe(at(2027, 0, 1, 0, 0));
    expect(dayKey(dayStart("2026-03-08"))).toBe("2026-03-08");
    // A year a date field may give that `Date` would otherwise read as one of the 1900s.
    expect(dayStart("0050-06-01").getFullYear()).toBe(50);
  });
});
