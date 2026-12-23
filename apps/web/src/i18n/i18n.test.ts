import { describe, expect, it } from "vitest";
import { messagesFor } from "./index.js";
import {
  DEFAULT_LANGUAGE,
  LANGUAGES,
  languageInSearch,
  languageOfSearch,
  preferredLanguage,
  resolveLanguage,
  withLanguage,
} from "./languages.js";
import { manageEn } from "./messages/manage-en.js";
import { manageKo } from "./messages/manage-ko.js";

/** Every leaf of a pack as `path -> type`, so that packs can be compared whatever they say. */
function shapeOf(value: unknown, path = ""): Record<string, string> {
  if (typeof value === "object" && value !== null) {
    return Object.assign(
      {},
      ...Object.entries(value).map(([key, child]) =>
        shapeOf(child, path === "" ? key : `${path}.${key}`),
      ),
    );
  }
  return { [path]: typeof value };
}

function stringsOf(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }
  return typeof value === "object" && value !== null ? Object.values(value).flatMap(stringsOf) : [];
}

describe("language packs", () => {
  // Product names, credits and verified menu labels of apps without a localized menu stay native.
  const NATIVE = [
    "SkillCDN Builders",
    "HTML + PDF",
    "Claude Code",
    "VS Code",
    "Codex CLI",
    "Gemini CLI",
    "browse_repo · search_repo · load_skill · read_repo_file",
  ];
  describe.each([
    {
      pages: "every page",
      packs: { en: messagesFor("en"), ko: messagesFor("ko") },
      native: NATIVE,
    },
    // Loaded with the pages of the administrators alone (ADR-0175).
    { pages: "the administrators' pages", packs: { en: manageEn, ko: manageKo }, native: [] },
  ])("of $pages", ({ packs, native }) => {
    it("all have the shape of the default pack, list lengths included", () => {
      const reference = shapeOf(packs[DEFAULT_LANGUAGE]);
      for (const language of LANGUAGES) {
        expect(shapeOf(packs[language]), language).toEqual(reference);
      }
    });

    it("leave nothing empty and nothing untranslated by accident", () => {
      for (const language of LANGUAGES) {
        for (const text of stringsOf(packs[language])) {
          expect(text.trim().length, `${language}: an empty message`).toBeGreaterThan(0);
        }
      }
      const names = new Set<string>(native);
      const english = new Set(
        stringsOf(packs.en).filter((text) => text.includes(" ") && !names.has(text)),
      );
      expect(stringsOf(packs.ko).filter((text) => english.has(text))).toEqual([]);
    });
  });

  it("fill in what messages with arguments are given", () => {
    for (const language of LANGUAGES) {
      const t = messagesFor(language);
      expect(t.meta.mount.title("acme/skills")).toContain("acme/skills");
      expect(t.mount.tabs.skills(12)).toContain("12");
      expect(t.mount.listLimited(200, 230)).toMatch(/200.*230|230.*200/);
      expect(t.mount.search.resultsFor("review")).toContain("review");
      expect(t.file.showing(0, 40_000, 120_000)).toMatch(/40[,.]?000/);
    }
  });
});

describe("the language of a URL", () => {
  it("is the default unless the parameter names a language we have", () => {
    expect(languageOfSearch("")).toBe("en");
    expect(languageOfSearch("?lang=ko")).toBe("ko");
    expect(languageOfSearch("?q=x&lang=ko")).toBe("ko");
    expect(languageOfSearch("?lang=KO")).toBe("en");
    expect(languageOfSearch("?lang=fr")).toBe("en");
    expect(languageOfSearch("?lang=")).toBe("en");
  });

  it("is forced only when the parameter names a language we have", () => {
    expect(languageInSearch("")).toBeUndefined();
    expect(languageInSearch("?lang=fr")).toBeUndefined();
    expect(languageInSearch("?lang=ko")).toBe("ko");
  });

  it("gives every page exactly one URL per language", () => {
    expect(withLanguage("/", "en")).toBe("/");
    expect(withLanguage("/", "ko")).toBe("/?lang=ko");
    expect(withLanguage("/?lang=ko", "en")).toBe("/");
    expect(withLanguage("/explore?lang=ko", "ko")).toBe("/explore?lang=ko");
    expect(withLanguage("/gh/acme/skills@release/1.2:docs?file=a%20b.md#top", "ko")).toBe(
      "/gh/acme/skills@release/1.2:docs?file=a+b.md&lang=ko#top",
    );
  });

  it("stays on this site, whatever the address of the page begins with", () => {
    // The path of `https://skills.example//elsewhere.example/a` is what the links are made from,
    // and as a link of its own it would be another site's address.
    for (const [path, link] of [
      ["//elsewhere.example/a", "/elsewhere.example/a"],
      ["/\\elsewhere.example/a", "/elsewhere.example/a"],
      ["//", "/"],
      ["///", "/"],
      ["//[", "/["],
      ["//a b/", "/a%20b/"],
    ] as const) {
      expect(withLanguage(path, "en"), path).toBe(link);
      expect(withLanguage(path, "ko"), path).toBe(`${link}?lang=ko`);
    }
  });
});

describe("the language a page is shown in", () => {
  it("is the one the URL forces, else the visitor's preference, else the default", () => {
    expect(resolveLanguage("?lang=ko", "en")).toBe("ko");
    expect(resolveLanguage("?lang=en", "ko")).toBe("en");
    expect(resolveLanguage("?q=x", "ko")).toBe("ko");
    expect(resolveLanguage("?lang=fr", "ko")).toBe("ko");
    expect(resolveLanguage("", undefined)).toBe("en");
    expect(resolveLanguage("")).toBe(DEFAULT_LANGUAGE);
  });
});

describe("the language of a visitor who did not say", () => {
  it("is what they chose before, else what their browser reads first", () => {
    expect(preferredLanguage("ko", ["en-US"])).toBe("ko");
    expect(preferredLanguage("en", ["ko-KR"])).toBe("en");
    expect(preferredLanguage(null, ["ko-KR", "en-US"])).toBe("ko");
    expect(preferredLanguage(null, ["fr-FR", "ko"])).toBe("ko");
    expect(preferredLanguage(null, ["fr-FR", "de"])).toBe("en");
    expect(preferredLanguage("klingon", [])).toBe("en");
  });
});
