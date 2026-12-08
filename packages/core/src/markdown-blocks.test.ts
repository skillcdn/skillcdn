import { describe, expect, it } from "vitest";
import { plainText } from "./markdown-blocks.js";

/** Far more than a line or a paragraph of any document: 256 KiB. */
const LONG = 256 * 1024;

const elapsed = (work: () => unknown): number => {
  const started = Date.now();
  work();
  return Date.now() - started;
};

/** What `plainText` answered while it was these patterns, kept to hold it to them on short text. */
const asPatterns = (markdown: string): string =>
  markdown
    .replaceAll(/!\[([^\]]*)\]\([^)]*\)/g, "")
    .replaceAll(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replaceAll(/[`*]+/g, "")
    .replaceAll(/(?<!\w)_+|_+(?!\w)/g, "");

describe("plainText", () => {
  it.each([
    ["See [the guide](guide.md) and ![a chart](chart.png) here.", "See the guide and  here."],
    ["`code` **bold** *em* _under_ snake_case __init__", "code bold em under snake_case init"],
    ["a_b_c and _x_ x__", "a_b_c and x x"],
    // A picture may have no words; a link needs some.
    ["![](x.png)", ""],
    ["[]()", "[]()"],
    // A label runs to the first closing bracket, a target to the first closing parenthesis.
    ["[a [b](u)", "a [b"],
    ["[a](b(c)d)", "ad)"],
    ["[![badge](b.svg)](link)", "[](link)"],
    ["[unclosed](no end", "[unclosed](no end"],
    ["[a] (b)", "[a] (b)"],
  ])("reads %j as %j", (markdown, plain) => {
    expect(plainText(markdown)).toBe(plain);
  });

  it("answers what the patterns answer, on every short text of the characters of links", () => {
    const alphabet = "[]()!a_ *`\nb";
    let seed = 7;
    const next = (bound: number): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return (seed >>> 8) % bound;
    };
    for (let run = 0; run < 20_000; run += 1) {
      let text = "";
      for (let length = next(16); length > 0; length -= 1) {
        text += alphabet[next(alphabet.length)];
      }
      expect(plainText(text), JSON.stringify(text)).toBe(asPatterns(text));
    }
  });
});

describe("plainText with hostile input", () => {
  it.each([
    ["brackets that never close", "[".repeat(LONG)],
    ["pictures that never close", "![".repeat(LONG / 2)],
    ["links whose target never closes", "[a](".repeat(LONG / 4)],
    ["one link whose label never closes", `[${"a".repeat(LONG)}`],
    ["one link whose target never closes", `[a](${"b".repeat(LONG)}`],
    ["a run of underscores between two letters", `a${"_".repeat(LONG)}a`],
  ])("stays fast on %s", (_, markdown) => {
    expect(elapsed(() => plainText(markdown))).toBeLessThan(500);
  });
});
