// The keys of the SkillCDN Format (docs/specs/skill-repo.md): what is read of a front matter, by
// the file it stands in and by the mapping inside it. The parsers read through `FormatFields`,
// so a key that is not listed here does not compile; a key an author writes that is not listed
// is ignored, which is how the format grows. The list is recorded in `surface/format.txt`.

export const FORMAT_KEYS = {
  /** `SKILLCDN.md`, the repository manifest. */
  manifest: [
    "name",
    "description",
    "image",
    "start",
    "documents",
    "exclude",
    "license",
    "metadata",
    "language",
    "translations",
    "search",
    "listings",
  ],
  "manifest.search": ["meaning", "hub"],
  /** One language of the manifest's `translations`, under its tag. */
  "manifest.translations.*": ["name", "description"],
  /** `SKILL.md`: the fields of the Agent Skills specification, and `skillcdn` for what is added. */
  skill: [
    "name",
    "description",
    "license",
    "compatibility",
    "allowed-tools",
    "metadata",
    "skillcdn",
  ],
  "skill.skillcdn": ["include", "translations"],
  /** One language of a skill's `translations`, under its tag. */
  "skill.skillcdn.translations.*": ["title", "description"],
  /** Any other Markdown document that is served. */
  document: ["title", "description", "source", "derived"],
  "document.derived": ["kind", "from", "by", "at"],
} as const;

/** A mapping of the format: a file's front matter, or a mapping under one of its keys. */
export type FormatPart = keyof typeof FORMAT_KEYS;

/** The keys the format reads of a mapping. */
export type FormatKey<Part extends FormatPart> = (typeof FORMAT_KEYS)[Part][number];

/** A mapping as it was parsed, read by the keys the format lists for it and by no other. */
export interface FormatFields<Part extends FormatPart> {
  get(key: FormatKey<Part>): unknown;
  has(key: FormatKey<Part>): boolean;
}
