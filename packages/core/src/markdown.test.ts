import { describe, expect, it } from "vitest";
import { documentSources, resolveDocumentSource, summarizeMarkdown } from "./markdown.js";
import { path } from "./testing/parsed.js";

describe("summarizeMarkdown", () => {
  it("uses the first level-one heading as the title", () => {
    expect(summarizeMarkdown("Intro line\n\n# Getting started #\n\n## Install\n")).toEqual({
      title: "Getting started",
      description: undefined,
      body: "Intro line\n\n# Getting started #\n\n## Install\n",
    });
  });

  it("prefers the front-matter title and description", () => {
    const text = [
      "---",
      "title: The Guide",
      "description: >",
      "  How to get",
      "  started.",
      "---",
      "# Another heading",
      "",
      "From the body.",
      "",
    ].join("\n");
    expect(summarizeMarkdown(text)).toEqual({
      title: "The Guide",
      description: "How to get started.",
      body: "# Another heading\n\nFrom the body.\n",
    });
  });

  it("falls back to the heading when the front-matter is unusable", () => {
    expect(summarizeMarkdown('---\ntitle: "unclosed\n---\n# Real title\n').title).toBe(
      "Real title",
    );
    expect(summarizeMarkdown("---\ntitle: [a, b]\n---\n# Real title\n").title).toBe("Real title");
  });

  it("ignores headings inside fenced code blocks", () => {
    const text = [
      "```sh",
      "# not a heading",
      "```",
      "~~~~",
      "# still not",
      "~~~",
      "~~~~",
      "# Title",
    ].join("\n");
    expect(summarizeMarkdown(text).title).toBe("Title");
  });

  it("returns no title when there is none to find", () => {
    expect(summarizeMarkdown("").title).toBeUndefined();
    expect(summarizeMarkdown("## Only a subsection\n#hashtag\n").title).toBeUndefined();
    expect(summarizeMarkdown("#\n").title).toBeUndefined();
  });

  it("treats unterminated front-matter as plain text", () => {
    const text = "---\ntitle: x\n# Heading\n";
    expect(summarizeMarkdown(text)).toEqual({
      title: "Heading",
      description: undefined,
      body: text,
    });
  });

  it("describes a document by the paragraph after its title", () => {
    const text = [
      "Something above the title.",
      "",
      "# Releasing",
      "",
      "How we cut a release,",
      "every week.",
      "",
      "Second paragraph.",
    ].join("\n");
    expect(summarizeMarkdown(text).description).toBe("How we cut a release, every week.");
  });

  it("describes a document without a title by its first paragraph", () => {
    expect(summarizeMarkdown("Just text here.\n\n## A subsection\n").description).toBe(
      "Just text here.",
    );
    expect(summarizeMarkdown("## Only subsections\n\nUnder one.\n").description).toBe("Under one.");
  });

  it("skips markup on the way to the first paragraph and reads links as their text", () => {
    const text = [
      "# Title",
      "",
      "[![CI](https://ci.example/badge.svg)](https://ci.example)",
      "![logo](logo.png)",
      "",
      "> A quote is not the introduction.",
      "",
      "- a list is not either",
      "1. nor a numbered one",
      "",
      "| a table | no |",
      "",
      "<!-- html is skipped -->",
      "",
      "---",
      "",
      "```",
      "# code is skipped",
      "```",
      "",
      "See **the [guide](docs/guide.md)** for `details`, _really_.",
      "",
      "Not this one.",
    ].join("\n");
    expect(summarizeMarkdown(text).description).toBe("See the guide for details, really.");
  });

  // A list item and a quote are skipped whole, however many lines they are written on: the
  // documents that open with a list of a few facts got the second line of an item as their
  // description once their paragraphs were written one sentence a line.
  it.each<[string, readonly string[]]>([
    ["the second line of an item, indented to its text", ["- Status: draft.", "  Made by a few."]],
    ["a line that carries an item on with no indentation", ["- Status: draft.", "Made by a few."]],
    ["the second paragraph of an item", ["- Status: draft.", "", "  Made by a few."]],
    ["the second line of every item", ["* Status: draft.", "  By a few.", "* Kept.", "  Here."]],
    ["an item's line indented by a tab", ["-\tStatus: draft.", "\tMade by a few."]],
    ["the second line of a numbered item", ["1. Fetch the tree.", "   Then read it."]],
    ["a line that carries a numbered item on", ["1) Fetch the tree.", "Then read it."]],
    ["the second paragraph of a numbered item", ["10. Fetch the tree.", "", "    Then read it."]],
    [
      "an item under an item, four spaces in",
      ["1. Status: draft.", "    - made by a few", "who wrote."],
    ],
    ["a picture that carries an item on", ["- Status: draft.", "![made](by.png)", "a few."]],
    ["a line that carries a quote on without its mark", ["> Status: draft.", "Made by a few."]],
    ["a line that carries on an item in a quote", ["> - Status: draft.", "Made by a few."]],
    [
      "an item's fenced code and its next paragraph",
      ["- Run it:", "  ```", "  go", "  ```", "", "  Wait."],
    ],
    // Code needs no fence: four columns in and under no paragraph, a renderer shows a line as code.
    ["code indented by four spaces", ["    pnpm install", "", "    pnpm check"]],
    ["code indented by a tab", ["\tpnpm install"]],
    ["what would open an item, four spaces in", ["    - pnpm install"]],
    // A block opened in a list item ends with the item, whether or not its own end was written.
    ["an item's fenced code that only the item ends", ["- Run it:", "  ```", "  go"]],
    ["fenced code opened on an item's first line", ["- ```sh", "  go", "  ```"]],
    ["an item's comment that only the item ends", ["- Status: draft.", "  <!-- to be", "  said"]],
  ])("does not take %s for the first paragraph", (_what, above) => {
    const text = ["# Title", "", ...above, "", "The introduction.", ""].join("\n");
    expect(summarizeMarkdown(text).description).toBe("The introduction.");
    // With no paragraph after it there is nothing to describe the document by.
    expect(summarizeMarkdown(["# Title", "", ...above, ""].join("\n")).description).toBeUndefined();
  });

  it.each<[string, readonly string[]]>([
    [
      "under a list, indented less than the item's text",
      ["1. Fetch the tree.", "", "  The introduction."],
    ],
    [
      "right under a block of code that closed an item's text",
      ["- Run it:", "  ```", "  go", "  ```", "The introduction."],
    ],
    [
      "right under a heading in a quote, which no line carries on",
      ["> ## Note", "The introduction."],
    ],
    [
      "right under indented code in an item, which no line carries on",
      ["- Run it:", "", "      go", "The introduction."],
    ],
    ["right under a rule that ended a list", ["- Status: draft.", "***", "The introduction."]],
    [
      "under a quote in a list that a blank line ended",
      ["- > Status: draft.", "", "The introduction."],
    ],
    ["on two lines, the second indented", ["- Status: draft.", "", "The", "    introduction."]],
    [
      "right under fenced code that its item ended",
      ["- Run it:", "  ```", "  go", "The introduction."],
    ],
    [
      "right under a comment that its item ended",
      ["- Status: draft.", "  <!-- to be said", "The introduction."],
    ],
    [
      "under a numbered line that carried a quote on and opened no list",
      ["> Status: draft, made in", "2. parts by a few.", "", "   The introduction."],
    ],
  ])("takes the paragraph %s", (_what, lines) => {
    const text = ["# Title", "", ...lines, "", "Not this one.", ""].join("\n");
    expect(summarizeMarkdown(text).description).toBe("The introduction.");
  });

  // Under a paragraph, a renderer opens a numbered list only at 1: a sentence that is broken in
  // front of a year or of a count goes on.
  it.each<[string, readonly string[], string]>([
    [
      "a year and a period",
      ["The format was first published in", "2019. It has two parts."],
      "The format was first published in 2019. It has two parts.",
    ],
    [
      "a count and a parenthesis",
      ["Read part 1 first and then part", "2) which is the longer one."],
      "Read part 1 first and then part 2) which is the longer one.",
    ],
    [
      "zero",
      ["The count starts at", "0. That is the first."],
      "The count starts at 0. That is the first.",
    ],
  ])(
    "reads a line that begins with %s as the next line of its paragraph",
    (_what, lines, whole) => {
      const text = ["# Title", "", ...lines, "", "Not this one.", ""].join("\n");
      expect(summarizeMarkdown(text).description).toBe(whole);
    },
  );

  it.each<[string, string]>([
    ["1 and a period", "1. Fetch the tree."],
    ["1 and a parenthesis", "1) Fetch the tree."],
    ["1 written with a zero", "01. Fetch the tree."],
    ["a bullet", "- Fetch the tree."],
  ])("ends the paragraph at a list that begins with %s", (_what, item) => {
    const text = ["# Title", "", "To publish a pack:", item, "2. Read it.", ""].join("\n");
    expect(summarizeMarkdown(text).description).toBe("To publish a pack:");
  });

  it("skips an HTML block to the blank line that ends it, however its lines are indented", () => {
    const text = [
      '<div align="center">',
      '  <a href="https://example.com/">',
      "    <picture>",
      '      <source media="(prefers-color-scheme: dark)" srcset="dark.svg">',
      '      <img alt="Example" src="light.svg" width="360">',
      "    </picture>",
      "  </a>",
      "  <p><strong>One line of promise.</strong></p>",
      "</div>",
      "",
      "> **Status: early.** Not a promise.",
      "",
      "Point an agent at an address and it gets the skills.",
      "",
    ].join("\n");
    expect(summarizeMarkdown(text)).toEqual({
      title: undefined,
      description: "Point an agent at an address and it gets the skills.",
      body: text,
    });
  });

  it("skips a comment and a raw-text element to their closing marker, blank lines included", () => {
    const comment = [
      "<!--",
      "a note",
      "",
      "# not a title",
      "-->",
      "",
      "# Title",
      "",
      "The intro.",
      "",
    ].join("\n");
    expect(summarizeMarkdown(comment)).toMatchObject({ title: "Title", description: "The intro." });
    const pre = ["<pre>", "", "# not a title", "</pre>", "", "The intro.", ""].join("\n");
    expect(summarizeMarkdown(pre).description).toBe("The intro.");
    const script = ["<script>", "", "let x = 1;", "</script>", "", "The intro.", ""].join("\n");
    expect(summarizeMarkdown(script).description).toBe("The intro.");
    const closed = ["<!-- one line -->", "<pre>x</pre>", "The intro.", ""].join("\n");
    expect(summarizeMarkdown(closed).description).toBe("The intro.");
  });

  it("does not take a tag's name for a raw-text element's", () => {
    // `<preview>` is not `<pre>`: the block ends at the blank line, not at a closing tag that never comes.
    const text = ["<preview>", "  <b>x</b>", "</preview>", "", "The intro.", ""].join("\n");
    expect(summarizeMarkdown(text).description).toBe("The intro.");
  });

  it("shortens a long first paragraph", () => {
    const summary = summarizeMarkdown(`# T\n\n${"word ".repeat(100)}\n`).description;
    expect(summary).toHaveLength(200);
    expect(summary?.endsWith(String.fromCodePoint(0x2026))).toBe(true);
    expect(summary).not.toContain("  ");
  });

  it("has no description for a document that is only headings and code", () => {
    expect(summarizeMarkdown("# T\n\n## U\n\n```\ncode\n```\n").description).toBeUndefined();
  });
});

describe("summarizeMarkdown with hostile input", () => {
  it("refuses titles that carry invisible or control characters", () => {
    expect(summarizeMarkdown(`# Safe${String.fromCodePoint(0x202e)}title\n`).title).toBeUndefined();
    expect(summarizeMarkdown(`# Bell${String.fromCodePoint(7)}\n`).title).toBeUndefined();
  });

  it("caps the title length", () => {
    expect(summarizeMarkdown(`# ${"t".repeat(900)}\n`).title).toHaveLength(200);
  });

  it("stays fast on lines built to make patterns backtrack", () => {
    const hostile = `# ${" ".repeat(200_000)}x\n${"#".repeat(200_000)}\n`;
    const started = Date.now();
    expect(summarizeMarkdown(hostile).title).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("leaves no description for an HTML block that never ends, within the lines it scans", () => {
    const text = `<div>\n${"a line of it\n".repeat(300)}\nThe intro.\n`;
    expect(summarizeMarkdown(text).description).toBeUndefined();
  });

  it("only scans the top of the document", () => {
    expect(summarizeMarkdown(`${"text\n".repeat(500)}# Late heading\n`).title).toBeUndefined();
  });

  it("refuses a first paragraph that carries invisible or control characters", () => {
    const rlo = String.fromCodePoint(0x202e);
    expect(summarizeMarkdown(`# T\n\nSafe ${rlo}text\n`).description).toBeUndefined();
  });

  it("stays fast on paragraphs built to make patterns backtrack", () => {
    const hostile = `# T\n\n${"[".repeat(100_000)}${"a".repeat(100_000)}\n${"- ".repeat(100_000)}\n`;
    const started = Date.now();
    summarizeMarkdown(hostile);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("stays fast on a paragraph of many lines that never close a bracket", () => {
    // Each line stays under the heading bound; together they made one long paragraph.
    const hostile = `# T\n\n${`${"[".repeat(999)}\n`.repeat(200)}`;
    const started = Date.now();
    expect(summarizeMarkdown(hostile).description).toMatch(/^\[+…$/);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("stays fast on lines that are the marks of quotes and list items and little else", () => {
    const lines = [
      `${"> ".repeat(499)}\n`,
      `${"- ".repeat(499)}x\n`,
      `${"1. ".repeat(333)}\n`,
      `${"2. ".repeat(333)}\n`,
      `-${" ".repeat(998)}x\n${" ".repeat(999)}y\n`,
      `${"- ".repeat(499)}-\n`,
    ];
    for (const line of lines) {
      const started = Date.now();
      // Each is a list or a quote to the end of what is scanned, so nothing describes the document.
      expect(summarizeMarkdown(`# T\n\n${line.repeat(200)}`).description).toBeUndefined();
      expect(Date.now() - started).toBeLessThan(1000);
    }
  });

  it("reads the glimpse from the start of a long paragraph", () => {
    const summary = summarizeMarkdown(`# T\n\n[Guide](guide.md) first. ${"more ".repeat(2000)}\n`);
    expect(summary.description?.startsWith("Guide first. more more")).toBe(true);
    expect(summary.description).toHaveLength(200);
  });

  it("keeps a first paragraph of 200 characters whole, and marks a longer one as cut", () => {
    const paragraph = "a".repeat(200);
    expect(summarizeMarkdown(`# T\n\n${paragraph}\n`).description).toBe(paragraph);
    expect(summarizeMarkdown(`# T\n\n${paragraph}a\n`).description).toBe(`${"a".repeat(199)}…`);
  });

  it("cuts a title, a description and a source between whole characters", () => {
    const emoji = String.fromCodePoint(0x1f600);
    expect(summarizeMarkdown(`# ${"t".repeat(199)}${emoji}\n`).title).toBe("t".repeat(199));
    expect(summarizeMarkdown(`---\ntitle: ${"t".repeat(199)}${emoji}\n---\n`).title).toBe(
      "t".repeat(199),
    );
    expect(
      summarizeMarkdown(`---\ndescription: ${"d".repeat(499)}${emoji}\n---\n`).description,
    ).toBe("d".repeat(499));
    expect(summarizeMarkdown(`# T\n\n${"a".repeat(198)}${emoji} more\n`).description).toBe(
      `${"a".repeat(198)}…`,
    );
    expect(documentSources(`---\nsource: ${"s".repeat(299)}${emoji}\n---\n`)).toEqual([
      "s".repeat(299),
    ]);
  });
});

describe("documentSources", () => {
  it("reads the front-matter source as one value or a list, and resolves a path from the document", () => {
    const document = path("docs/manual/chapter-3.md");
    const one = documentSources(
      "---\ntitle: Chapter 3\nsource: sources/manual.pdf\n---\n# Chapter 3\n",
    );
    expect(one).toEqual(["sources/manual.pdf"]);
    expect(resolveDocumentSource(document, "sources/manual.pdf")).toBe(
      "docs/manual/sources/manual.pdf",
    );
    expect(
      documentSources(
        "---\nsource:\n  - ../sources/a.pdf\n  - /originals/b.docx\n  - 'Vendor manual, rev. 3'\n  - https://example.com/spec\n---\n",
      ),
    ).toEqual([
      "../sources/a.pdf",
      "/originals/b.docx",
      "Vendor manual, rev. 3",
      "https://example.com/spec",
    ]);
    expect(resolveDocumentSource(document, "../sources/a.pdf")).toBe("docs/sources/a.pdf");
    expect(resolveDocumentSource(document, "/originals/b.docx")).toBe("originals/b.docx");
    for (const text of ["https://example.com/spec", "//example.com/spec", "#part-2"]) {
      expect(resolveDocumentSource(document, text), text).toBe(undefined);
    }
    expect(resolveDocumentSource(document, "../../../etc/passwd")).toBe(undefined);
  });

  it("names nothing without front-matter, for a malformed one, and for a value that is not text", () => {
    expect(documentSources("# Title\n\nsource: x\n")).toEqual([]);
    expect(documentSources("---\nsource: [unterminated\n---\n")).toEqual([]);
    expect(documentSources("---\nsource:\n  a: b\n---\n")).toEqual([]);
    expect(documentSources(`---\nsource: ${"x".repeat(400)}\n---\n`)[0]?.length).toBe(300);
    expect(documentSources('---\nsource: "a\u0000b"\n---\n')).toEqual([]);
  });
});
