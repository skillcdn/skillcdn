import { describe, expect, it } from "vitest";
import { shellLine } from "./shell-line.js";

// A line given to someone to run, each word spelled as bash, zsh and PowerShell all take it whole
// (ADR-0135), or no line at all.

const shellWord = (word: string): string | undefined => shellLine([word]);

describe("shellLine", () => {
  it("joins the words, and gives no line where one word has no spelling", () => {
    expect(shellLine(["skillcdn", "use", "gh/acme/skills@feat(x)"])).toBe(
      "skillcdn use 'gh/acme/skills@feat(x)'",
    );
    expect(shellLine(["skillcdn", "file", "it's $HOME"])).toBeUndefined();
    expect(shellLine([])).toBe("");
  });

  it("leaves a word of letters as it is, and quotes anything else", () => {
    expect(shellWord("gh/acme/skills@main")).toBe("gh/acme/skills@main");
    expect(shellWord("https://skills.example/gh/acme/skills")).toBe(
      "https://skills.example/gh/acme/skills",
    );
    // What an address keeps as it is or percent-encodes, which shells read as more than letters.
    expect(shellWord("gh/acme/skills@feat(x)")).toBe("'gh/acme/skills@feat(x)'");
    expect(shellWord("gh/acme/skills/a%20b%24c%3Bd")).toBe("'gh/acme/skills/a%20b%24c%3Bd'");
    expect(shellWord("gh/acme/skills@x*!~")).toBe("'gh/acme/skills@x*!~'");
    // Not `@`, `=` or a `-` with a `.` first, which PowerShell and zsh read otherwise.
    expect(shellWord("@docs")).toBe("'@docs'");
    expect(shellWord("=ls")).toBe("'=ls'");
    expect(shellWord("-a.b")).toBe("'-a.b'");
    expect(shellWord("--url")).toBe("--url");
  });

  it("puts a word with a single quote in double quotes, when nothing in it is read there", () => {
    expect(shellWord("gh/acme/skills@it's(x)")).toBe(`"gh/acme/skills@it's(x)"`);
    expect(shellWord("it\u2019s")).toBe(`"it\u2019s"`);
    expect(shellWord("it's!")).toBeUndefined();
    expect(shellWord("it's $HOME")).toBeUndefined();
    expect(shellWord("it's `x`")).toBeUndefined();
  });

  it("gives no spelling where some shell would not hand the word on as it is", () => {
    expect(shellWord("")).toBeUndefined();
    expect(shellWord('a"b')).toBeUndefined();
    expect(shellWord("a b\\")).toBeUndefined();
    expect(shellWord(`a${String.fromCodePoint(0x202e)}b`)).toBeUndefined();
    expect(shellWord(`a${String.fromCodePoint(0)}b`)).toBeUndefined();
  });
});
