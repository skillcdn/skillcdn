import { describe, expect, it } from "vitest";
import { mount } from "../testing/mounts.js";
import { path } from "../testing/parsed.js";
import { joinSkillPages } from "./pages.js";
import type { SkillResult } from "./results.js";

const page = (patch: Partial<SkillResult>): SkillResult => ({
  mount,
  path: path("ads/SKILL.md"),
  ruleChain: [],
  references: [],
  complete: true,
  nextCursor: undefined,
  name: "ads",
  directory: path("ads"),
  description: "Writes ads.",
  license: undefined,
  compatibility: undefined,
  allowedTools: undefined,
  metadata: {},
  body: "",
  files: [],
  filesTruncated: false,
  included: [],
  warnings: [],
  rules: undefined,
  translations: {},
  ...patch,
});

describe("joinSkillPages", () => {
  it("joins the fragments of the rules, the body and the included files across pages", () => {
    const first = page({
      ruleChain: [{ path: path("SKILLCDN.md"), body: "Be br", truncated: true }],
      body: "",
      files: [path("ads/guide.md")],
      warnings: ["one"],
      complete: false,
      nextCursor: "c1",
    });
    const second = page({
      ruleChain: [{ path: path("SKILLCDN.md"), body: "ief.", truncated: false }],
      body: "# Ads\nWrite",
      included: [{ path: path("ads/guide.md"), content: "Gui", truncated: true }],
      warnings: ["one", "two"],
      complete: false,
      nextCursor: "c2",
      pagesLeft: 1,
    });
    const third = page({
      body: " them.",
      included: [{ path: path("ads/guide.md"), content: "de", truncated: false }],
      complete: true,
      nextCursor: undefined,
      pagesLeft: 0,
    });
    const whole = joinSkillPages([first, second, third]);
    expect(whole).toMatchObject({
      ruleChain: [{ path: path("SKILLCDN.md"), body: "Be brief.", truncated: false }],
      rules: { path: path("SKILLCDN.md"), body: "Be brief.", truncated: false },
      body: "# Ads\nWrite them.",
      included: [{ path: path("ads/guide.md"), content: "Guide", truncated: false }],
      files: [path("ads/guide.md")],
      warnings: ["one", "two"],
      complete: true,
      nextCursor: undefined,
    });
    // Joined to its end, it is not a skill read in pages; before that, what is left is said.
    expect(whole?.pagesLeft).toBeUndefined();
    expect(joinSkillPages([first, second])).toMatchObject({ complete: false, pagesLeft: 1 });
  });

  it("joins each included file by its path when every page lists them all", () => {
    // What the reader pages: every page names every included file, a file the page has not
    // reached yet empty and cut, a file read on an earlier page empty and whole.
    const file = (name: string, content: string, truncated: boolean) => ({
      path: path(`docs/${name}.md`),
      content,
      truncated,
    });
    const whole = joinSkillPages([
      page({
        included: [file("a", "Alp", true), file("b", "", true), file("c", "", true)],
        complete: false,
        nextCursor: "c1",
      }),
      page({
        included: [file("a", "ha.", false), file("b", "Bravo, c", true), file("c", "", true)],
        complete: false,
        nextCursor: "c2",
      }),
      page({
        included: [file("a", "", false), file("b", "ommits.", false), file("c", "Charlie.", false)],
      }),
    ]);
    expect(whole?.included).toEqual([
      file("a", "Alpha.", false),
      file("b", "Bravo, commits.", false),
      file("c", "Charlie.", false),
    ]);
  });

  it("keeps two rules apart, whether the first is whole or cut", () => {
    for (const truncated of [false, true]) {
      const root = { path: path("SKILLCDN.md"), body: "Root.", truncated };
      const ads = { path: path("ads/SKILLCDN.md"), body: "Ads.", truncated: false };
      const whole = joinSkillPages([
        page({ ruleChain: [root], complete: false, nextCursor: "c1" }),
        page({ ruleChain: [ads] }),
      ]);
      expect(whole?.ruleChain).toEqual([root, ads]);
      expect(whole?.complete).toBe(true);
    }
  });

  it("answers nothing for no page", () => {
    expect(joinSkillPages([])).toBeUndefined();
  });
});
