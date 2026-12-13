import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";

// `@skillcdn/cli/line` loads the address scheme of `@skillcdn/core` and nothing else (ADR-0142):
// a module that imports the whole of core, directly or through another, fails to load in this
// file. That the address scheme loads neither zod nor yaml is held by core's own tests.
vi.mock("@skillcdn/core", () => {
  throw new Error("the whole of @skillcdn/core was loaded");
});

describe("@skillcdn/cli/line", () => {
  it("loads without the whole of core, and makes the line", async () => {
    const entry = await import("./line.js");
    expect(entry.shellLine(["console", "skill", "notes for sales/SKILL.md", "--cursor", "c"])).toBe(
      "console skill 'notes for sales/SKILL.md' --cursor c",
    );
    expect(entry.shellLine(["it's $HOME"])).toBeUndefined();
  });

  it("imports the address scheme of core alone, and the terminal's rule, which imports nothing", async () => {
    const importsOf = async (file: string) => {
      const source = await readFile(new URL(file, import.meta.url), "utf8");
      return [...source.matchAll(/^(?:import|export)\s[^;]*?from\s+"([^"]+)";/gms)].map(
        (match) => match[1],
      );
    };
    expect(await importsOf("./line.ts")).toEqual(["@skillcdn/core/address", "./terminal.js"]);
    expect(await importsOf("./terminal.ts")).toEqual([]);
  });

  it("shows a pack's text as a terminal is to show it, as the command does (ADR-0184)", async () => {
    const { shownAtTerminal } = await import("./line.js");
    const ESC = String.fromCodePoint(0x1b);
    const PLACEHOLDER = String.fromCodePoint(0xfffd);
    expect(shownAtTerminal(`title${ESC}]0;owned${ESC}\\ ends\r\nnext\tline\n`)).toBe(
      `title${PLACEHOLDER}]0;owned${PLACEHOLDER}\\ ends\r\nnext\tline\n`,
    );
    const plain = "nothing to show otherwise\n";
    expect(shownAtTerminal(plain)).toBe(plain);
  });

  it("would notice a module that loads the whole of core", async () => {
    await expect(import("./read.js")).rejects.toThrow();
  });

  it("says what to run where the line has no spelling, as the command does", async () => {
    const { lineWithout, readOnWithoutLine } = await import("./line.js");
    expect(readOnWithoutLine("abc")).toBe(
      "the command you ran, with --cursor abc in place of any it had, each word quoted for your shell. No line is printed to run: a word of it has no one spelling that bash, zsh and PowerShell all take whole.",
    );
    // A cursor that has no spelling either is named as data, never as a word to run.
    expect(readOnWithoutLine('a"b')).toContain('--cursor "a\\"b" in place of');
    expect(lineWithout("console skills", "this skill's folder,")).toBe(
      "console skills with this skill's folder, quoted for your shell (no line is printed to run: a word of it has no one spelling that bash, zsh and PowerShell all take whole)",
    );
  });
});
