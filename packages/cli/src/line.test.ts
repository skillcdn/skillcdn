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

  it("imports the address scheme of core alone", async () => {
    const source = await readFile(new URL("./line.ts", import.meta.url), "utf8");
    const imported = [...source.matchAll(/^import\s[^;]*?from\s+"([^"]+)";/gms)].map(
      (match) => match[1],
    );
    expect(imported).toEqual(["@skillcdn/core/address"]);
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
