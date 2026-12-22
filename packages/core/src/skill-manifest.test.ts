import { describe, expect, it } from "vitest";
import { MAX_TRANSLATIONS } from "./manifest-fields.js";
import { ROOT_PATH } from "./repo-path.js";
import {
  MAX_INCLUDED_FILES,
  MAX_SKILL_DESCRIPTION_LENGTH,
  MAX_SKILL_MANIFEST_LENGTH,
  MAX_SKILL_NAME_LENGTH,
  parseSkillManifest,
  type SkillManifestErrorCode,
} from "./skill-manifest.js";
import { path } from "./testing/parsed.js";

const MINIMAL = [
  "---",
  "name: release-notes",
  "description: Drafts release notes from merged changes. Use when preparing a release.",
  "---",
  "# Release notes",
  "",
  "Collect the merged changes first.",
  "",
].join("\n");

/** A manifest with these lines beside its name and its description. */
const withFields = (...lines: string[]): string =>
  ["---", "name: release-notes", "description: Drafts release notes.", ...lines, "---", ""].join(
    "\n",
  );

function parsed(text: string, directory = "skills/release-notes") {
  const result = parseSkillManifest(text, { directory: path(directory) });
  if (!result.ok) {
    throw new Error(`expected the manifest to parse, got ${result.error.code}`);
  }
  return result.value;
}

function errorCode(text: string): SkillManifestErrorCode | undefined {
  const result = parseSkillManifest(text, { directory: ROOT_PATH });
  return result.ok ? undefined : result.error.code;
}

describe("parseSkillManifest", () => {
  it("reads a minimal manifest", () => {
    expect(parsed(MINIMAL)).toEqual({
      manifest: {
        name: "release-notes",
        description: "Drafts release notes from merged changes. Use when preparing a release.",
        license: undefined,
        compatibility: undefined,
        allowedTools: undefined,
        metadata: {},
        include: [],
        translations: {},
        body: "# Release notes\n\nCollect the merged changes first.\n",
      },
      warnings: [],
    });
  });

  it("reads the files to include and the translations under the skillcdn key", () => {
    const { manifest, warnings } = parsed(
      withFields(
        "skillcdn:",
        "  include:",
        "    - references/style.md",
        "    - assets/template.json",
        "    - references/style.md",
        "  translations:",
        "    ko:",
        "      title: 릴리스 노트",
        "      description: 병합된 변경 사항으로 릴리스 노트를 작성합니다.",
        "    pt-BR:",
        "      description: Escreve notas de versão.",
      ),
    );
    expect(warnings).toEqual([]);
    expect(manifest.include).toEqual([
      "skills/release-notes/references/style.md",
      "skills/release-notes/assets/template.json",
    ]);
    expect(manifest.translations).toEqual({
      ko: { title: "릴리스 노트", description: "병합된 변경 사항으로 릴리스 노트를 작성합니다." },
      "pt-BR": { title: undefined, description: "Escreve notas de versão." },
    });
    expect(Object.getPrototypeOf(manifest.translations)).toBeNull();
  });

  it("drops included files and translations it cannot use, and says so", () => {
    const { manifest, warnings } = parsed(
      withFields(
        "skillcdn:",
        "  include:",
        "    - ../other/SKILL.md",
        "    - scripts/run.sh",
        "    - .hidden/notes.md",
        "    - SKILL.md",
        "    - references/ok.md",
        "    - 7",
        "    - /SKILLCDN.md",
        "    - ../../../outside.md",
        "    - /",
        "  translations:",
        "    Korean:",
        "      title: x",
        "    ko: just text",
        "    fr:",
        "      other: nothing usable",
        "    de:",
        `      title: ${"t".repeat(201)}`,
        "      description: Schreibt Versionshinweise.",
      ),
    );
    expect(manifest.include).toEqual([
      "skills/release-notes/.hidden/notes.md",
      "skills/release-notes/references/ok.md",
    ]);
    expect(manifest.translations).toEqual({
      de: { title: undefined, description: "Schreibt Versionshinweise." },
    });
    expect(warnings.map((warning) => warning.code)).toEqual(["ignored_field", "ignored_field"]);
    expect(warnings[0]?.message).toContain('7 "skillcdn.include" entries are ignored');
    expect(warnings[1]?.message).toContain('3 "translations" entries are ignored');
  });

  it("keeps as many included files and translations as it may, and counts the rest", () => {
    // Two letters a language, as many as the alphabet has room for.
    const tags = Array.from({ length: MAX_TRANSLATIONS + 1 }, (_, i) =>
      String.fromCodePoint(0x61 + Math.floor(i / 26), 0x61 + (i % 26)),
    );
    const listing = (files: number, languages: number) =>
      parsed(
        withFields(
          "skillcdn:",
          "  include:",
          ...Array.from({ length: files }, (_, i) => `    - references/${i}.md`),
          "  translations:",
          ...tags.slice(0, languages).map((tag) => `    ${tag}: { title: x }`),
        ),
      );
    const most = listing(MAX_INCLUDED_FILES, MAX_TRANSLATIONS);
    expect(most.warnings).toEqual([]);
    const over = listing(MAX_INCLUDED_FILES + 1, MAX_TRANSLATIONS + 1);
    expect(over.warnings.map((warning) => warning.message)).toEqual([
      expect.stringMatching(/^1 "skillcdn.include" entries are ignored/),
      expect.stringMatching(/^1 "translations" entries are ignored/),
    ]);
    for (const { manifest } of [most, over]) {
      expect(manifest.include).toHaveLength(MAX_INCLUDED_FILES);
      expect(Object.keys(manifest.translations)).toEqual(tags.slice(0, MAX_TRANSLATIONS));
    }
  });

  it("resolves an include written from the repository root or through the parent directories", () => {
    // Whether a page outside the skill directory may travel with the skill is the indexer's
    // decision (ADR-0044); the parser only resolves the path as a link destination.
    const { manifest, warnings } = parsed(
      withFields(
        "skillcdn:",
        "  include:",
        "    - /docs/tool/models.md",
        "    - ../../docs/tool/decodes.md",
        "    - ./references/style.md",
        "    - /docs/tool/models.md",
      ),
    );
    expect(warnings).toEqual([]);
    expect(manifest.include).toEqual([
      "docs/tool/models.md",
      "docs/tool/decodes.md",
      "skills/release-notes/references/style.md",
    ]);
    expect(
      parsed(MINIMAL.replace("---\n#", "skillcdn:\n  include: [docs/a.md]\n---\n#"), ""),
    ).toMatchObject({
      manifest: { include: ["docs/a.md"] },
    });
  });

  it("ignores a skillcdn key that is not a mapping", () => {
    const { manifest, warnings } = parsed(withFields("skillcdn: yes"));
    expect(manifest.include).toEqual([]);
    expect(warnings.map((warning) => warning.message)).toEqual([
      '"skillcdn" is ignored: expected a mapping',
    ]);
  });

  it("warns when a value is cut at a hash that YAML reads as a comment", () => {
    const { manifest, warnings } = parsed(
      "---\nname: release-notes\ndescription: Drafts notes # for everyone\n---\n",
    );
    expect(manifest.description).toBe("Drafts notes");
    expect(warnings.map((warning) => warning.code)).toEqual(["commented_value"]);
    expect(warnings[0]?.message).toContain('"description" is cut at " #"');
    expect(
      parsed('---\nname: release-notes\ndescription: "Drafts notes # for everyone"\n---\n')
        .warnings,
    ).toEqual([]);
  });

  it("explains the colon that turns a description into a mapping", () => {
    expect(
      parseSkillManifest("---\nname: a\ndescription: Makes a video: fast and cheap.\n---\n", {
        directory: ROOT_PATH,
      }),
    ).toMatchObject({
      ok: false,
      error: {
        code: "invalid_front_matter",
        message: expect.stringContaining('the value of "description" contains ": "'),
      },
    });
  });

  it("reads the optional fields and keeps scalars as text", () => {
    const { manifest, warnings } = parsed(
      [
        "---",
        "name: release-notes",
        "description: >",
        "  Drafts release notes",
        "  from merged changes.",
        "license: Apache-2.0",
        "compatibility: Requires git",
        "allowed-tools: Bash(git:*) Read",
        "metadata:",
        "  author: acme",
        "  version: 1.0",
        "future-field: ignored",
        "---",
        "Body",
      ].join("\n"),
    );
    expect(warnings).toEqual([]);
    expect(manifest).toMatchObject({
      description: "Drafts release notes from merged changes.",
      license: "Apache-2.0",
      compatibility: "Requires git",
      allowedTools: "Bash(git:*) Read",
      metadata: { author: "acme", version: "1.0" },
      body: "Body",
    });
    expect(manifest).not.toHaveProperty("future-field");
  });

  it("does not compare the name with the directory at the mounted root", () => {
    expect(parsed(MINIMAL, "").warnings).toEqual([]);
  });

  it("warns about names that break the naming convention, and still serves the skill", () => {
    const text = MINIMAL.replace("name: release-notes", "name: Release Notes");
    const { manifest, warnings } = parsed(text, "release-notes");
    expect(manifest.name).toBe("Release Notes");
    expect(warnings.map((warning) => warning.code)).toEqual([
      "unconventional_name",
      "name_directory_mismatch",
    ]);
  });

  it("ignores optional fields it cannot use, with a warning", () => {
    const { manifest, warnings } = parsed(
      withFields(
        "license: [MIT, Apache-2.0]",
        `compatibility: ${"x".repeat(501)}`,
        "metadata:",
        "  author: acme",
        "  nested: { a: b }",
        "  list: [a]",
      ),
    );
    expect(manifest.license).toBeUndefined();
    expect(manifest.compatibility).toBeUndefined();
    expect(manifest.metadata).toEqual({ author: "acme" });
    expect(warnings.map((warning) => warning.code)).toEqual([
      "ignored_field",
      "ignored_field",
      "ignored_field",
    ]);
  });

  it("keeps 64 entries of metadata, and keys of up to 128 characters", () => {
    const entries = Array.from({ length: 64 }, (_, i) => `  key${i}: x`);
    const most = parsed(withFields("metadata:", ...entries));
    expect(Object.keys(most.manifest.metadata)).toHaveLength(64);
    expect(most.warnings).toEqual([]);
    const over = parsed(withFields("metadata:", ...entries, "  last: x"));
    expect(over.manifest.metadata).toEqual(most.manifest.metadata);
    expect(over.warnings[0]?.message).toContain('1 "metadata" entries are ignored');

    const long = "k".repeat(128);
    const keys = parsed(withFields("metadata:", `  ${long}: x`, `  ${long}k: x`));
    expect(Object.keys(keys.manifest.metadata)).toEqual([long]);
  });

  it("keeps author-chosen metadata keys away from the prototype", () => {
    const { manifest } = parsed(
      withFields("metadata:", "  __proto__: polluted", "  constructor: x"),
    );
    expect(Object.keys(manifest.metadata).sort()).toEqual(["__proto__", "constructor"]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(manifest.metadata)).toBeNull();
  });

  it.each<[string, string, SkillManifestErrorCode]>([
    ["no front-matter", "# Release notes\n", "missing_front_matter"],
    ["unterminated front-matter", "---\nname: a\n", "unterminated_front_matter"],
    ["invalid YAML", '---\nname: "a\n---\n', "invalid_front_matter"],
    ["a sequence as front-matter", "---\n- a\n---\n", "invalid_front_matter"],
    ["a missing name", "---\ndescription: d\n---\n", "invalid_name"],
    ["an empty name", '---\nname: ""\ndescription: d\n---\n', "invalid_name"],
    ["a name that is not text", "---\nname: [a]\ndescription: d\n---\n", "invalid_name"],
    ["a multi-line name", '---\nname: "a\\nb"\ndescription: d\n---\n', "invalid_name"],
    [
      "a name that is too long",
      `---\nname: ${"a".repeat(MAX_SKILL_NAME_LENGTH + 1)}\ndescription: d\n---\n`,
      "invalid_name",
    ],
    ["a missing description", "---\nname: a\n---\n", "invalid_description"],
    ["a blank description", '---\nname: a\ndescription: "  "\n---\n', "invalid_description"],
  ])("skips a manifest with %s", (_name, text, code) => {
    expect(errorCode(text)).toBe(code);
  });
});

describe("parseSkillManifest with hostile input", () => {
  it("takes a name, a description and a file that are exactly as long as they may be", () => {
    const name = "a".repeat(MAX_SKILL_NAME_LENGTH);
    const description = "d".repeat(MAX_SKILL_DESCRIPTION_LENGTH);
    const text = `---\nname: ${name}\ndescription: ${description}\n---\n`;
    const { manifest, warnings } = parsed(text.padEnd(MAX_SKILL_MANIFEST_LENGTH, "x"), name);
    expect(manifest).toMatchObject({ name, description });
    expect(warnings).toEqual([]);
  });

  it("preserves long descriptions with a compatibility warning inside the YAML size bound", () => {
    const description = "d".repeat(MAX_SKILL_DESCRIPTION_LENGTH + 100);
    const { manifest, warnings } = parsed(
      `---\nname: a\ndescription: ${description}\n---\n# A`,
      "a",
    );
    expect(manifest.description).toBe(description);
    expect(warnings.map((warning) => warning.code)).toEqual(["long_description"]);
  });

  it.each<[string, string, SkillManifestErrorCode]>([
    ["an oversized file", MINIMAL.padEnd(MAX_SKILL_MANIFEST_LENGTH + 1, "x"), "too_large"],
    [
      "an alias bomb",
      "---\nname: &a [x, x]\ndescription: &b [*a, *a]\nmetadata: [*b, *b]\n---\n",
      "invalid_front_matter",
    ],
    [
      "a control character in the name",
      `---\nname: "a${String.fromCodePoint(0x1b)}[2Jb"\ndescription: d\n---\n`,
      "invalid_name",
    ],
    [
      "a direction override in the name",
      `---\nname: "a${String.fromCodePoint(0x202e)}b"\ndescription: d\n---\n`,
      "invalid_name",
    ],
    [
      "a zero-width character in the description",
      `---\nname: a\ndescription: "d${String.fromCodePoint(0x200b)}d"\n---\n`,
      "invalid_description",
    ],
  ])("skips a manifest with %s", (_name, text, code) => {
    expect(errorCode(text)).toBe(code);
  });
});
