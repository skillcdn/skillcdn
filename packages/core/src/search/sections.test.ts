import { describe, expect, it } from "vitest";
import { queryLexemes } from "./lexemes.js";
import {
  embeddedTextsOf,
  embeddingTextOf,
  HEAD_SECTION,
  headTextOf,
  MAX_EXCERPT_LENGTH,
  matchSections,
  SECTIONING_VERSION,
  sectionBody,
  sectionsMatching,
  sectionsNamedFor,
  sectionsOf,
} from "./sections.js";

/** Far more than a line or a paragraph of any document: 256 KiB. */
const LONG = 256 * 1024;

/** What `work` answers, and how long it took to answer, in milliseconds. */
function timed<T>(work: () => T): { readonly value: T; readonly ms: number } {
  const started = Date.now();
  const value = work();
  return { value, ms: Date.now() - started };
}

const DOCUMENT = [
  "---",
  "title: Billing",
  "---",
  "# Billing",
  "",
  "How a workspace is charged.",
  "",
  "## Plans",
  "",
  "A workspace is on one plan at a time.",
  "",
  "## Discounts",
  "",
  "Volume discounts apply from ten seats. An annual commitment takes a further tenth off.",
  "",
  "### Education",
  "",
  "Schools pay half.",
  "",
  "## Invoices",
  "",
  "```",
  "discount: none",
  "```",
  "",
  "An invoice is sent on the first of the month.",
  "",
].join("\n");

describe("sectionsOf", () => {
  it("lists every section in document order, the heading path and what reads each", () => {
    const sections = sectionsOf(DOCUMENT);
    expect(sections.map((section) => section.heading)).toEqual([
      ["Billing"],
      ["Billing", "Plans"],
      ["Billing", "Discounts"],
      ["Billing", "Discounts", "Education"],
      ["Billing", "Invoices"],
    ]);
    // The sections tile the body: each ends where the next begins, the last at the end.
    expect(sections[0]?.offset).toBe(DOCUMENT.indexOf("# Billing"));
    sections.forEach((section, index) => {
      const next = sections[index + 1];
      expect(section.offset + section.length).toBe(next?.offset ?? DOCUMENT.length);
    });
    // Front-matter belongs to no section.
    expect(sections[0]?.offset).toBeGreaterThan(0);
  });

  it("makes a section of the text before the first heading when it holds anything, and of a document without headings", () => {
    expect(sectionsOf("Intro mentions invoices.\n\n# Title\n\nBody.\n")).toEqual([
      { heading: [], offset: 0, length: "Intro mentions invoices.\n\n".length },
      { heading: ["Title"], offset: 26, length: "# Title\n\nBody.\n".length },
    ]);
    expect(sectionsOf("\n\n# Title\nBody.\n")).toEqual([
      { heading: ["Title"], offset: 2, length: "# Title\nBody.\n".length },
    ]);
    const plain = "Just a note.\n";
    expect(sectionsOf(plain)).toEqual([{ heading: [], offset: 0, length: plain.length }]);
    expect(sectionsOf("")).toEqual([]);
    expect(sectionsOf("---\ntitle: Empty\n---\n")).toEqual([]);
  });

  it("is at its first version", () => {
    expect(SECTIONING_VERSION).toBe(1);
  });
});

describe("embeddingTextOf", () => {
  it("writes the title, the heading path and the body without the heading line", () => {
    const text = "# Billing\n\nHow it works.\n\n## Plans\n\nOne plan at a time.\nNo trials.\n";
    const [billing, plans] = sectionsOf(text);
    if (billing === undefined || plans === undefined) throw new Error("two sections");
    expect(sectionBody(text, plans)).toBe("\nOne plan at a time.\nNo trials.\n");
    expect(embeddingTextOf("Handbook", plans, text)).toBe(
      "Handbook > Billing > Plans: One plan at a time.\nNo trials.",
    );
    expect(embeddingTextOf(undefined, billing, text)).toBe("Billing: How it works.");
    // A document's title is usually its first heading: it is not said twice.
    expect(embeddingTextOf("Billing", plans, text)).toBe(
      "Billing > Plans: One plan at a time.\nNo trials.",
    );
    expect(embeddingTextOf(" billing ", billing, text)).toBe("Billing: How it works.");
  });

  it("gives the text before the first heading whole, and a heading alone when its body is blank", () => {
    const text = "Intro mentions invoices.\n\n# Title\n\n## Empty\n";
    const [preamble, title, empty] = sectionsOf(text);
    if (preamble === undefined || title === undefined || empty === undefined) {
      throw new Error("three sections");
    }
    expect(embeddingTextOf(undefined, preamble, text)).toBe("Intro mentions invoices.");
    expect(embeddingTextOf("Notes", preamble, text)).toBe("Notes: Intro mentions invoices.");
    expect(embeddingTextOf("Notes", title, text)).toBe("Notes > Title");
    expect(embeddingTextOf("  Notes  with   spaces ", empty, text)).toBe(
      "Notes with spaces > Title > Empty",
    );
  });

  it("reads a setext heading as the heading line", () => {
    const text = "Title\n=====\n\nThe body.\n";
    const [section] = sectionsOf(text);
    if (section === undefined) throw new Error("one section");
    expect(embeddingTextOf(undefined, section, text)).toBe("Title: The body.");
  });
});

describe("headTextOf", () => {
  it("writes a skill's name and description as one text", () => {
    expect(
      headTextOf({ kind: "skill", name: "deck-from-outline", description: "Drafts a slide deck." }),
    ).toBe("deck-from-outline: Drafts a slide deck.");
    expect(
      headTextOf({ kind: "skill", name: " deck ", description: "Drafts\n  a slide\tdeck. " }),
    ).toBe("deck: Drafts a slide deck.");
    expect(headTextOf({ kind: "skill", name: "deck", description: "  " })).toBe("deck");
    expect(headTextOf({ kind: "skill", name: "deck", description: null })).toBe("deck");
  });

  it("has none for a skill without a name, and for what is no skill", () => {
    expect(headTextOf({ kind: "skill", name: " ", description: "Drafts a deck." })).toBeUndefined();
    expect(headTextOf({ kind: "skill", description: "Drafts a deck." })).toBeUndefined();
    expect(
      headTextOf({ kind: "markdown", name: "deck", title: "Deck", description: "Drafts a deck." }),
    ).toBeUndefined();
  });
});

describe("embeddedTextsOf", () => {
  const SKILL = [
    "---",
    "name: deck-from-outline",
    "description: Drafts a slide deck.",
    "---",
    "# Deck from an outline",
    "",
    "Read the outline first.",
    "",
    "## Slides",
    "",
    "One idea a slide.",
    "",
  ].join("\n");

  it("gives a skill its head before its sections, under the number of the head", () => {
    const texts = embeddedTextsOf(
      { kind: "skill", name: "deck-from-outline", description: "Drafts a slide deck." },
      SKILL,
    );
    expect(texts.map((item) => [item.section, item.text])).toEqual([
      [HEAD_SECTION, "deck-from-outline: Drafts a slide deck."],
      [0, "deck-from-outline > Deck from an outline: Read the outline first."],
      [1, "deck-from-outline > Deck from an outline > Slides: One idea a slide."],
    ]);
    // The head names no passage of the body.
    expect(texts[0]).toMatchObject({ heading: [], offset: 0, length: 0 });
    expect(
      texts.slice(1).map(({ heading, offset, length }) => ({ heading, offset, length })),
    ).toEqual(sectionsOf(SKILL));
  });

  it("gives a document its sections under its title, and no head", () => {
    const texts = embeddedTextsOf(
      { kind: "markdown", title: "Handbook", description: "Drafts a slide deck." },
      SKILL,
    );
    expect(texts.map((item) => [item.section, item.text])).toEqual([
      [0, "Handbook > Deck from an outline: Read the outline first."],
      [1, "Handbook > Deck from an outline > Slides: One idea a slide."],
    ]);
  });

  it("gives a skill whose body is blank its head alone, and a blank document nothing", () => {
    const blank = "---\nname: deck\ndescription: Drafts a deck.\n---\n\n";
    expect(
      embeddedTextsOf({ kind: "skill", name: "deck", description: "Drafts a deck." }, blank).map(
        (item) => item.section,
      ),
    ).toEqual([HEAD_SECTION]);
    expect(embeddedTextsOf({ kind: "markdown", title: "Deck" }, blank)).toEqual([]);
  });
});

describe("matchSections", () => {
  it("names the sections that match, best first, with the heading path and what reads them", () => {
    const sections = matchSections(DOCUMENT, queryLexemes("volume discount"));
    expect(sections[0]).toEqual({
      heading: ["Billing", "Discounts"],
      offset: DOCUMENT.indexOf("## Discounts"),
      length: DOCUMENT.indexOf("### Education") - DOCUMENT.indexOf("## Discounts"),
      excerpt:
        "Volume discounts apply from ten seats. An annual commitment takes a further tenth off.",
    });
    expect(sections).toHaveLength(2);
    // The child matched the words of its parent's heading only, so it comes after the parent.
    expect(sections[1]?.heading).toEqual(["Billing", "Discounts", "Education"]);
  });

  it("weighs a word by its rarity among the sections of the document (ADR-0100)", () => {
    // A table of fields in sections of a few rows, as a long original is laid out: every
    // section holds the words every name is made of, and one section holds the name.
    const names = Array.from(
      { length: 60 },
      (_, at) => `BERTH_SLOT_${String(at).padStart(2, "0")}`,
    );
    const table = [
      "# Fields",
      "",
      ...Array.from({ length: 6 }, (_, section) => {
        const rows = names.slice(section * 10, section * 10 + 10);
        return [
          `## ${rows[0]} to ${rows[9]}`,
          "",
          "| Name | Kind | Unit |",
          "|---|---|---|",
          ...rows.map((name) => `| ${name} | BERTH SLOT enum | none |`),
          "",
        ].join("\n");
      }),
    ].join("\n");
    for (const [at, name] of names.entries()) {
      const [first] = matchSections(table, queryLexemes(name));
      const section = Math.floor(at / 10);
      // The section that holds the row, whichever section's heading names the words more often.
      expect(first?.heading).toEqual([
        "Fields",
        `${names[section * 10]} to ${names[section * 10 + 9]}`,
      ]);
    }
    // A part of the names alone still finds the table: every section holds it, the first first.
    expect(matchSections(table, queryLexemes("SLOT"))[0]?.heading).toEqual([
      "Fields",
      "BERTH_SLOT_00 to BERTH_SLOT_09",
    ]);
    // What the mount says of a word tells documents apart, not the sections of one: it is not read.
    const lexemes = queryLexemes("billing discounts");
    expect(matchSections(DOCUMENT, lexemes, { weights: [1, 0] })).toEqual(
      matchSections(DOCUMENT, lexemes, { weights: [0, 1] }),
    );
    expect(matchSections(DOCUMENT, lexemes)[0]?.heading).toEqual(["Billing", "Discounts"]);
  });

  it("takes the excerpt from the line that matched, not from code, and falls back to the first prose", () => {
    const invoices = matchSections(DOCUMENT, queryLexemes("invoice"))[0];
    expect(invoices?.heading).toEqual(["Billing", "Invoices"]);
    expect(invoices?.excerpt).toBe("An invoice is sent on the first of the month.");
    // The heading matched, no line did: the first prose line stands in.
    const education = matchSections(DOCUMENT, queryLexemes("education"))[0];
    expect(education?.heading).toEqual(["Billing", "Discounts", "Education"]);
    expect(education?.excerpt).toBe("Schools pay half.");
  });

  it("treats the text before the first heading, and a document without headings, as sections", () => {
    const plain = "Just a note about invoices.\n";
    expect(matchSections(plain, queryLexemes("invoices"))).toEqual([
      { heading: [], offset: 0, length: plain.length, excerpt: "Just a note about invoices." },
    ]);
    const preamble = "Intro mentions invoices.\n\n# Title\n\nBody.\n";
    const [first] = matchSections(preamble, queryLexemes("invoices"));
    expect(first).toMatchObject({ heading: [], offset: 0, excerpt: "Intro mentions invoices." });
  });

  it("answers nothing for no lexemes and for words the text lacks", () => {
    expect(matchSections(DOCUMENT, [])).toEqual([]);
    expect(matchSections(DOCUMENT, queryLexemes("zeppelin"))).toEqual([]);
  });

  it("cuts a long line to a window around the match", () => {
    const filler = "word ".repeat(120);
    const text = `# T\n\n${filler}the needle is here ${filler}\n`;
    const [section] = matchSections(text, queryLexemes("needle"));
    expect(section?.excerpt).toContain("needle");
    expect(section?.excerpt?.length).toBeLessThanOrEqual(MAX_EXCERPT_LENGTH + 2);
    expect(section?.excerpt?.startsWith("…")).toBe(true);
  });

  it("cuts an excerpt between whole characters", () => {
    const emoji = String.fromCodePoint(0x1f600);
    // The heading matched, so the excerpt is the first line of prose, cut at its length.
    const text = `# needle\n\n${"a".repeat(MAX_EXCERPT_LENGTH - 2)}${emoji} more\n`;
    const [section] = matchSections(text, queryLexemes("needle"));
    expect(section?.excerpt).toBe(`${"a".repeat(MAX_EXCERPT_LENGTH - 2)}…`);
  });

  it("prefers the prose that holds the most of the words asked for", () => {
    const text = [
      "# Fees",
      "",
      "A fee is charged monthly.",
      "",
      "A bookkeeper can waive a fee from the invoice.",
      "",
    ].join("\n");
    const [section] = matchSections(text, queryLexemes("waive a fee"));
    expect(section?.excerpt).toBe("A bookkeeper can waive a fee from the invoice.");
  });

  it("reads a setext heading's two lines as the heading, not as the excerpt", () => {
    const text = "Title\n=====\n\nThe body mentions invoices.\n";
    const [section] = matchSections(text, queryLexemes("invoices"));
    expect(section?.heading).toEqual(["Title"]);
    expect(section?.excerpt).toBe("The body mentions invoices.");
  });
});

// A changelog as a release tool writes one: the package's name and each version are headings
// with nothing under them but the next heading, and what changed stands two levels down.
const CHANGELOG = [
  "# @acme/widget",
  "",
  "## 1.2.0",
  "",
  "### Minor Changes",
  "",
  "- The gauge reads in bar as well as in psi.",
  "",
  "### Patch Changes",
  "",
  "- The dial no longer sticks at zero.",
  "",
  "## 1.1.0",
  "",
  "### Patch Changes",
  "",
  "- The needle is drawn once.",
  "",
].join("\n");

/** The section of a text under a heading path, as the outline states it. */
function sectionAt(text: string, ...heading: string[]) {
  const section = sectionsOf(text).find(
    (candidate) =>
      candidate.heading.length === heading.length &&
      candidate.heading.every((part, at) => part === heading[at]),
  );
  if (section === undefined) throw new Error(`no section ${heading.join(" > ")}`);
  return section;
}

describe("a section that holds nothing but its heading (ADR-0194)", () => {
  it("is never named by a search: the sections under it are found by its heading", () => {
    const sections = matchSections(CHANGELOG, queryLexemes("1.2.0"));
    // The version heading matches exactly and holds ten characters, the heading itself: what
    // changed in the release is under the two headings beneath it, which carry the version in
    // their path.
    expect(sections.map((section) => section.heading).sort()).toEqual([
      ["@acme/widget", "1.2.0", "Minor Changes"],
      ["@acme/widget", "1.2.0", "Patch Changes"],
    ]);
    for (const section of sections) {
      expect(sectionBody(CHANGELOG, section).trim()).not.toBe("");
      expect(section.excerpt).toMatch(/^- The (gauge|dial) /);
    }
    // The two together are the whole release.
    const read = [...sections].sort((a, b) => a.offset - b.offset);
    expect(read[0]?.offset).toBe(CHANGELOG.indexOf("### Minor Changes"));
    expect((read[1]?.offset ?? 0) + (read[1]?.length ?? 0)).toBe(CHANGELOG.indexOf("## 1.1.0"));
    // However many are asked for, none of them is a heading alone.
    const all = matchSections(CHANGELOG, queryLexemes("1.2.0 widget changes"), { limit: 10 });
    expect(all.map((section) => section.heading)).toEqual(
      expect.not.arrayContaining([["@acme/widget"], ["@acme/widget", "1.2.0"]]),
    );
    expect(all).toHaveLength(3);
  });

  it("finds through a heading whose first section holds nothing either", () => {
    const text = [
      "# Notes",
      "",
      "## 2.0.0",
      "",
      "### Breaking",
      "",
      "#### Removed",
      "",
      "- The lever is gone.",
      "",
      "## 1.9.0",
      "",
      "- Small things.",
      "",
    ].join("\n");
    expect(matchSections(text, queryLexemes("2.0.0"))).toEqual([
      {
        heading: ["Notes", "2.0.0", "Breaking", "Removed"],
        offset: text.indexOf("#### Removed"),
        length: text.indexOf("## 1.9.0") - text.indexOf("#### Removed"),
        excerpt: "- The lever is gone.",
      },
    ]);
    expect(matchSections(text, queryLexemes("breaking")).map((section) => section.heading)).toEqual(
      [["Notes", "2.0.0", "Breaking", "Removed"]],
    );
  });

  it("leaves out one with nothing under it, at the end of a file or before a heading of its level", () => {
    for (const text of [
      "# Notes\n\nSmall things.\n\n## Unreleased\n",
      "# Notes\n\nSmall things.\n\n## Unreleased",
      "# Notes\n\nSmall things.\n\n## Unreleased\n\n \n\t\n",
      "# Notes\n\nSmall things.\n\n## Unreleased\n\n## 1.0.0\n\n- The first release.\n",
      "# Notes\n\nSmall things.\n\n### Unreleased\n\n## 1.0.0\n\n- The first release.\n",
    ]) {
      expect(matchSections(text, queryLexemes("unreleased")), JSON.stringify(text)).toEqual([]);
      // The words of its heading still count for the document, as they did.
      expect(sectionsMatching(text, queryLexemes("unreleased")).share).toBe(1);
    }
  });

  it("leaves a query that matches what the sections say as it was", () => {
    expect(matchSections(CHANGELOG, queryLexemes("dial sticks"))).toEqual([
      {
        heading: ["@acme/widget", "1.2.0", "Patch Changes"],
        offset: CHANGELOG.indexOf("### Patch Changes"),
        length: CHANGELOG.indexOf("## 1.1.0") - CHANGELOG.indexOf("### Patch Changes"),
        excerpt: "- The dial no longer sticks at zero.",
      },
    ]);
    expect(matchSections(CHANGELOG, queryLexemes("needle"))[0]?.heading).toEqual([
      "@acme/widget",
      "1.1.0",
      "Patch Changes",
    ]);
    // How much of a query one section holds is counted as before.
    expect(sectionsMatching(CHANGELOG, queryLexemes("1.2.0")).share).toBe(1);
    expect(sectionsMatching(CHANGELOG, queryLexemes("1.2.0 zeppelin")).share).toBeCloseTo(0.5);
  });

  it("is still a section of the outline, read and embedded as before", () => {
    const version = sectionAt(CHANGELOG, "@acme/widget", "1.2.0");
    expect(version).toEqual({
      heading: ["@acme/widget", "1.2.0"],
      offset: CHANGELOG.indexOf("## 1.2.0"),
      length: "## 1.2.0\n\n".length,
    });
    expect(
      embeddedTextsOf({ kind: "markdown", title: "@acme/widget" }, CHANGELOG).map(
        (item) => item.text,
      ),
    ).toEqual([
      "@acme/widget",
      "@acme/widget > 1.2.0",
      "@acme/widget > 1.2.0 > Minor Changes: - The gauge reads in bar as well as in psi.",
      "@acme/widget > 1.2.0 > Patch Changes: - The dial no longer sticks at zero.",
      "@acme/widget > 1.1.0",
      "@acme/widget > 1.1.0 > Patch Changes: - The needle is drawn once.",
    ]);
  });
});

describe("sectionsNamedFor", () => {
  const minor = sectionAt(CHANGELOG, "@acme/widget", "1.2.0", "Minor Changes");
  const patch = sectionAt(CHANGELOG, "@acme/widget", "1.2.0", "Patch Changes");

  it("names a section that holds text as it was found", () => {
    const found = { ...patch, similarity: 0.5 };
    expect(sectionsNamedFor(CHANGELOG, [found])).toEqual([found]);
    expect(sectionsNamedFor(CHANGELOG, [found])[0]).toBe(found);
    expect(sectionsNamedFor(CHANGELOG, [])).toEqual([]);
    // The text before the first heading is a section that holds text.
    const text = "Intro.\n\n# Title\n\n## Part\n\nBody.\n";
    const [preamble] = sectionsOf(text);
    expect(sectionsNamedFor(text, preamble === undefined ? [] : [preamble])).toEqual([
      { heading: [], offset: 0, length: "Intro.\n\n".length },
    ]);
  });

  it("names the first section under a heading alone that holds text, in its place", () => {
    const version = sectionAt(CHANGELOG, "@acme/widget", "1.2.0");
    expect(sectionsNamedFor(CHANGELOG, [version])).toEqual([minor]);
    // The package's name is a heading alone, and so is the first heading under it.
    const title = sectionAt(CHANGELOG, "@acme/widget");
    expect(sectionsNamedFor(CHANGELOG, [title])).toEqual([minor]);
    const older = sectionAt(CHANGELOG, "@acme/widget", "1.1.0");
    expect(sectionsNamedFor(CHANGELOG, [older])).toEqual([
      sectionAt(CHANGELOG, "@acme/widget", "1.1.0", "Patch Changes"),
    ]);
  });

  it("keeps the order it was given, and names a section once", () => {
    const version = sectionAt(CHANGELOG, "@acme/widget", "1.2.0");
    const title = sectionAt(CHANGELOG, "@acme/widget");
    expect(sectionsNamedFor(CHANGELOG, [patch, version, title, minor])).toEqual([patch, minor]);
    expect(sectionsNamedFor(CHANGELOG, [version, patch, minor])).toEqual([minor, patch]);
  });

  it("names nothing for a heading alone that has nothing under it", () => {
    const text = "# Notes\n\n## Unreleased\n\n## 1.0.0\n\n- The first release.\n\n## Older\n";
    expect(sectionsNamedFor(text, [sectionAt(text, "Notes", "Unreleased")])).toEqual([]);
    expect(sectionsNamedFor(text, [sectionAt(text, "Notes", "Older")])).toEqual([]);
    // The title has the first release under it, past the heading alone before it.
    expect(sectionsNamedFor(text, [sectionAt(text, "Notes")])).toEqual([
      sectionAt(text, "Notes", "1.0.0"),
    ]);
  });

  it("tells a heading alone by what is under its own lines, however the heading is written", () => {
    const named = (text: string, ...heading: string[]) =>
      sectionsNamedFor(text, [sectionAt(text, ...heading)]).map((section) => section.heading);
    // A setext heading takes its paragraph and the line under it.
    const setext = "Title\n=====\n\nPart\n----\n\nBody.\n";
    expect(named(setext, "Title")).toEqual([["Title", "Part"]]);
    expect(named(setext, "Title", "Part")).toEqual([["Title", "Part"]]);
    const long = "Title on\ntwo lines\n=====\n\n## Part\n\nBody.\n";
    expect(named(long, "Title on two lines")).toEqual([["Title on two lines", "Part"]]);
    expect(named("Title on\ntwo lines\n=====\nBody.\n", "Title on two lines")).toEqual([
      ["Title on two lines"],
    ]);
    // A closing run of marks, and blanks after the heading, are the heading's.
    expect(named("# Title #\n \n\t\n## Part ##\nBody.\n", "Title")).toEqual([["Title", "Part"]]);
    // A line right under the marks of a heading without text is text.
    const unnamed = "# Title\n\n##\nBody of a heading without text.\n";
    expect(sectionsNamedFor(unnamed, sectionsOf(unnamed).slice(1))).toEqual(
      sectionsOf(unnamed).slice(1),
    );
    // Code and a comment are something to read.
    expect(named("# Title\n\n" + "```\ncode\n```\n\n## Part\n\nBody.\n", "Title")).toEqual([
      ["Title"],
    ]);
    expect(named("# Title\n<!-- a note -->\n## Part\n\nBody.\n", "Title")).toEqual([["Title"]]);
  });

  it("names a section it does not know as it was given", () => {
    // Not a section of this text: nothing is known of it, and it is not taken away.
    const stale = { heading: ["Elsewhere"], offset: 3, length: 7 };
    const cut = { ...sectionAt(CHANGELOG, "@acme/widget", "1.2.0"), length: 4 };
    expect(sectionsNamedFor(CHANGELOG, [stale, cut])).toEqual([stale, cut]);
  });
});

describe("sections of hostile input", () => {
  it.each([
    ["a run of underscores between two letters", `alpha a${"_".repeat(LONG)}a`],
    ["brackets that never close", `alpha ${"[".repeat(LONG)}`],
    ["pictures that never close", `alpha ${"![".repeat(LONG / 2)}`],
  ])("excerpts a line of %s fast", (_, line) => {
    const text = `# Guide\n\n${line}\n`;
    const { value, ms } = timed(() => sectionsMatching(text, queryLexemes("alpha")));
    // The words of the line are read as well, which a loaded runner takes its time over; the
    // excerpt of such a line took minutes when every bracket and underscore was read again.
    expect(ms).toBeLessThan(2000);
    expect(value.sections[0]?.excerpt).toBe("alpha…");
  });

  it.each([
    ["blank lines without end under a heading", `# Guide\n${"\n".repeat(LONG)}## Part\n\nalpha\n`],
    ["blanks without end under a heading", `# Guide\n${" ".repeat(LONG)}\n## Part\n\nalpha\n`],
    [
      "a paragraph without end that a line underlines",
      `${"x".repeat(LONG)}\n===\n\n## Part\n\nalpha\n`,
    ],
    [
      "a thousand headings one under another",
      `${"# a\n## b\n### c\n#### d\n##### e\n###### f\n".repeat(166)}###### Part\n\nalpha\n`,
    ],
  ])("tells a heading alone fast under %s", (_, text) => {
    const { value, ms } = timed(() => ({
      matched: sectionsMatching(text, queryLexemes("alpha")).sections,
      named: sectionsNamedFor(text, sectionsOf(text)),
    }));
    expect(ms).toBeLessThan(2000);
    expect(value.matched.map((section) => section.excerpt)).toEqual(["alpha"]);
    // Every heading alone has the one section that holds text under it, or nothing.
    expect(value.named.map((section) => sectionBody(text, section).trim())).toEqual(["alpha"]);
  });

  it("finds where a setext heading ends fast, whatever its first line holds", () => {
    // Longer than a heading line, so the outline reads it as a paragraph that the underline heads.
    const text = `# ${" ".repeat(LONG)}\rx\n===\n\nThe body.\n`;
    const { value, ms } = timed(() =>
      sectionsOf(text).map((section) => sectionBody(text, section)),
    );
    expect(ms).toBeLessThan(500);
    expect(value).toEqual(["\nThe body.\n"]);
    expect(timed(() => embeddedTextsOf({ kind: "document" }, text)).ms).toBeLessThan(500);
  });
});
