import { describe, expect, it } from "vitest";
import {
  COMMAND_OUTPUT_MAX_BYTES,
  compactSummary,
  fitsCommandOutput,
  serializedResultBytes,
} from "./response-budget.js";

describe("MCP response budgets", () => {
  it("counts JSON escaping and the envelope around the text", () => {
    const value = { content: [{ type: "text", text: 'a\n"b' }], isError: false };
    expect(serializedResultBytes(value)).toBe(JSON.stringify(value).length);
    expect(serializedResultBytes(value)).toBeGreaterThan(serializedResultBytes(value.content));
  });

  it("counts multilingual and astral characters as UTF-8, including escaped lone surrogates", () => {
    const emoji = String.fromCodePoint(0x1f600);
    expect(serializedResultBytes({ text: `aé한${emoji}` })).toBe(21);
    expect(serializedResultBytes({ text: String.fromCharCode(0xd800) })).toBe(17);
  });

  it("prints a command's output up to its bound, counted in bytes", () => {
    // Three bytes a syllable and one for the letter.
    const syllables = (COMMAND_OUTPUT_MAX_BYTES - 1) / 3;
    const longest = `${"한".repeat(syllables)}x`;
    expect(longest).toHaveLength(9_334);
    expect(fitsCommandOutput(longest)).toBe(true);
    expect(fitsCommandOutput(`${longest}x`)).toBe(false);
  });

  it("flattens summaries without splitting an astral character or mutating source text", () => {
    const emoji = String.fromCodePoint(0x1f600);
    expect(compactSummary("  a\n b\t c  ", 20)).toBe("a b c");
    expect(compactSummary(`a${emoji}bc`, 3)).toBe("a…");
    expect(compactSummary(`a${emoji}bc`, 4)).toBe(`a${emoji}…`);
    expect(compactSummary("abc", 0)).toBe("");
    expect(compactSummary("abc", 1)).toBe("…");
  });
});
