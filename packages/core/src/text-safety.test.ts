import { describe, expect, it } from "vitest";
import { cutWhole, hasForbiddenCodePoint } from "./text-safety.js";

const character = (point: number): string => String.fromCodePoint(point);

describe("hasForbiddenCodePoint", () => {
  it("accepts text in any script, emoji with their presentation selector among it", () => {
    for (const text of [
      "marketing/ads",
      "광고 문구를 씁니다",
      "広告を書く",
      "Écrit des annonces",
      `Ships ${character(0x1f680)} fast`,
      `Loves ${character(0x2764)}${character(0xfe0f)} and ${character(0x2600)}${character(0xfe0e)}`,
      `${character(0x8fbb)}${character(0xe0100)}`,
      // A Mongolian letter in one of its forms.
      `${character(0x182d)}${character(0x180b)}`,
      "",
    ]) {
      expect(hasForbiddenCodePoint(text), text).toBe(false);
    }
  });

  it.each([
    ["a control character", 0x1b],
    ["a zero-width space", 0x200b],
    ["a right-to-left override", 0x202e],
    ["a byte order mark", 0xfeff],
    ["a soft hyphen", 0xad],
    ["a combining grapheme joiner", 0x34f],
    ["a Hangul choseong filler", 0x115f],
    ["a Hangul jungseong filler", 0x1160],
    ["a Mongolian vowel separator", 0x180e],
    ["a Hangul filler", 0x3164],
    ["a halfwidth Hangul filler", 0xffa0],
    ["an interlinear annotation anchor", 0xfff9],
    ["an interlinear annotation terminator", 0xfffb],
    ["a tag letter", 0xe0061],
    ["a cancel tag", 0xe007f],
    // The ends of the ranges, where a bound written one off would let a character through.
    ["the last of the first control characters", 0x1f],
    ["a delete", 0x7f],
    ["the last of the second control characters", 0x9f],
    ["a right-to-left mark", 0x200f],
    ["a line separator", 0x2028],
    ["a word joiner", 0x2060],
    ["a pop directional isolate", 0x2069],
    ["the first of the tags", 0xe0000],
    ["an Arabic letter mark, which changes the direction", 0x61c],
    ["a Khmer vowel nobody sees", 0x17b4],
    ["a deprecated format character", 0x206a],
    ["the last of them", 0x206f],
    ["a shorthand format control", 0x1bca0],
    ["the beginning of a musical beam", 0x1d173],
    ["a code point set aside for characters nobody sees", 0xe0fff],
  ])("refuses %s, which a reader does not see", (_, point) => {
    expect(hasForbiddenCodePoint(`ad${character(point)}copy`)).toBe(true);
  });

  it("refuses a variation selector that selects nothing: one after another, or one first", () => {
    const heart = `${character(0x2764)}${character(0xfe0f)}`;
    expect(hasForbiddenCodePoint(`${heart}${character(0xfe0f)}`)).toBe(true);
    expect(hasForbiddenCodePoint(`a${character(0xe0100)}${character(0xe0101)}b`)).toBe(true);
    for (const selector of [0x180b, 0xfe00, 0xfe0f, 0xe0100, 0xe01ef]) {
      expect(hasForbiddenCodePoint(`${character(selector)}a`), String(selector)).toBe(true);
    }
  });

  it("refuses text whose two halves of a character are parted", () => {
    expect(hasForbiddenCodePoint(`a${String.fromCharCode(0xd83d)}b`)).toBe(true);
  });
});

describe("cutWhole", () => {
  it("cuts at the length, a unit shorter where the length parts a character", () => {
    const emoji = character(0x1f600);
    expect(cutWhole("abcdef", 3)).toBe("abc");
    expect(cutWhole("abc", 3)).toBe("abc");
    expect(cutWhole(`ab${emoji}`, 3)).toBe("ab");
    expect(cutWhole(`ab${emoji}`, 4)).toBe(`ab${emoji}`);
    expect(cutWhole(`${emoji}x`, 1)).toBe("");
    // The first and the last character that is written in two halves.
    for (const point of [0x10000, 0x10ffff]) {
      expect(cutWhole(`ab${character(point)}`, 3), String(point)).toBe("ab");
    }
  });
});
