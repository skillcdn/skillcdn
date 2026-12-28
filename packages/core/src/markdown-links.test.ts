import { describe, expect, it } from "vitest";
import {
  extractMarkdownReferences,
  fragmentOf,
  inspectLinksCounted,
  inspectMarkdownLinks,
  inspectMarkdownReferences,
  MAX_LINK_MARKDOWN_LENGTH,
  MAX_LINK_READING,
  MAX_MARKDOWN_LINKS,
  MAX_MARKDOWN_REFERENCES,
  MAX_PACK_LINKS,
  resolveLocalLink,
  resolveMarkdownReference,
} from "./markdown-links.js";
import { MAX_REPO_PATH_LENGTH } from "./repo-path.js";
import { path } from "./testing/parsed.js";
import { timed } from "./testing/timed.js";

describe("Markdown references", () => {
  const source = path("team/skills/write/SKILL.md");

  it("resolves local inline and reference links from the source file", () => {
    const markdown = [
      "[Local](references/style.md#tone) and [Shared](/shared/guide.md).",
      '[Space](<references/a%20b.md> "Title") and [Parent](../../guide.md).',
      "[Complex](references/a(b).md) and [Explicit][STYLE].",
      "[Short] and [Collapsed][].",
      "[`Code label`](code-label.md)",
      "[style]: /shared/style.md",
      "[short]: ../short.md",
      "[collapsed]: ./collapsed.md",
      "[unused]: /private.md",
    ].join("\n");
    expect(extractMarkdownReferences(source, markdown)).toEqual([
      {
        href: "references/style.md#tone",
        path: "team/skills/write/references/style.md",
        fragment: "tone",
      },
      { href: "/shared/guide.md", path: "shared/guide.md" },
      { href: "references/a%20b.md", path: "team/skills/write/references/a b.md" },
      { href: "../../guide.md", path: "team/guide.md" },
      { href: "references/a(b).md", path: "team/skills/write/references/a(b).md" },
      { href: "/shared/style.md", path: "shared/style.md" },
      { href: "../short.md", path: "team/skills/short.md" },
      { href: "./collapsed.md", path: "team/skills/write/collapsed.md" },
      { href: "code-label.md", path: "team/skills/write/code-label.md" },
    ]);
  });

  it("ignores code, front-matter, images, unused definitions and bare filenames", () => {
    expect(
      extractMarkdownReferences(
        source,
        [
          "---",
          "description: '[Wrong](/frontmatter.md)'",
          "---",
          "`[inline](/inline.md)` and ``[inline](/inline2.md)``.",
          "~~~markdown",
          "[fenced](/fenced.md)",
          "~~~",
          "```",
          "[fenced](/fenced2.md)",
          "```",
          "    [indented](/indented.md)",
          "![image](/image.md) ![image][img]",
          "[img]: /reference-image.md",
          "\\[escaped](/escaped.md)",
          "<!-- [Comment](/commented.md) -->",
          "../../bare.md",
          "[Good](/good.md)",
        ].join("\n"),
      ),
    ).toEqual([{ href: "/good.md", path: "good.md" }]);
  });

  it.each([
    ["an angle-bracketed destination with an opening bracket in it", "[x](</a<b.md>)"],
    ["a definition whose angle bracket never closes", "[x]\n\n[x]: </a.md"],
    ["a definition whose parenthesis never closes", "[x]\n\n[x]: /a(1.md"],
    ["a label over its length", `[${"x".repeat(1000)}](/a.md)`],
  ])("takes no link from %s", (_, text) => {
    expect(extractMarkdownReferences(source, `${text}\n\n[Good](/good.md)`)).toEqual([
      { href: "/good.md", path: "good.md" },
    ]);
  });

  it("never closes a code span within a longer backtick run", () => {
    const tick = String.fromCharCode(96);
    const secret = "[secret](/.private/hidden.md)";
    for (const [opening, interior] of [
      [1, 2],
      [2, 3],
      [3, 4],
      [2, 1],
    ] as const) {
      const code = `${tick.repeat(opening)}code${tick.repeat(interior)} ${secret} ${tick.repeat(opening)}`;
      expect(extractMarkdownReferences(source, `Before ${code} [Good](/good.md)`), code).toEqual([
        { href: "/good.md", path: "good.md" },
      ]);
    }
  });

  it("handles escaped opening ticks and treats escapes inside code as literal content", () => {
    const tick = String.fromCharCode(96);
    const slash = String.fromCharCode(92);
    const link = "[secret](/.private/hidden.md)";
    expect(extractMarkdownReferences(source, `${slash}${tick}${link}${tick}`)).toEqual([
      { href: "/.private/hidden.md", path: ".private/hidden.md" },
    ]);
    expect(extractMarkdownReferences(source, `${slash}${tick}${tick}${link}${tick}`)).toEqual([]);
    expect(extractMarkdownReferences(source, `${tick}${link}${slash}${tick}`)).toEqual([]);
    expect(extractMarkdownReferences(source, `${tick}before\n${link}\n${tick}`)).toEqual([]);
  });

  it("bounds scanning of many unmatched backtick runs without hiding prose", () => {
    const tick = String.fromCharCode(96);
    const runs = Array.from({ length: 700 }, (_, index) => tick.repeat(index + 1)).join(" ");
    expect(extractMarkdownReferences(source, `Before ${runs} [Good](/good.md)`)).toEqual([
      { href: "/good.md", path: "good.md" },
    ]);
  });

  it.each([
    "../../../../escape.md",
    "/../escape.md",
    "%2f%2fhost/remote.md",
    "https://host/remote.md",
    "data:remote.md",
    "//host/remote.md",
    "#anchor",
    "guide.json",
    "guide.md%ZZ",
    "../bad\\file.md",
    "bad//file.md",
    `/bad${String.fromCodePoint(0)}.md`,
    `/bad${String.fromCodePoint(0x200b)}.md`,
    "/%2e%2e/escape.md",
    "https%3A%2F%2Fhost/remote.md",
    `${"a".repeat(1025)}.md`,
  ])("rejects unsafe or unsupported destination %j", (href) => {
    expect(resolveMarkdownReference(source, href)).toBeUndefined();
  });

  it("decodes once and permits explicitly referenced hidden files", () => {
    expect(resolveMarkdownReference(source, "/shared/%252e%252e/guide.md")).toBe(
      "shared/%2e%2e/guide.md",
    );
    expect(resolveMarkdownReference(source, "/.agents/shared.md")).toBe(".agents/shared.md");
    expect(resolveMarkdownReference(source, "../../../root.md?raw=1#top")).toBe("root.md");
  });

  it("names a repeated link once, and nothing for brackets that lead nowhere", () => {
    expect(extractMarkdownReferences(source, "[a](/one.md) [b](/one.md)")).toHaveLength(1);
    expect(extractMarkdownReferences(source, "[".repeat(10000))).toEqual([]);
    expect(
      extractMarkdownReferences(source, `[x](${"(".repeat(2000)}x.md${")".repeat(2001)}`),
    ).toEqual([]);
  });

  it("reports omitted references without marking an exact limit as incomplete", () => {
    const links = Array.from(
      { length: MAX_MARKDOWN_REFERENCES },
      (_, index) => `[x](/${index}.md)`,
    ).join(" ");
    expect(inspectMarkdownReferences(source, links)).toMatchObject({ truncated: false });
    expect(
      inspectMarkdownReferences(
        source,
        `${links} [Duplicate](/0.md) [External](https://host/a.md)`,
      ),
    ).toMatchObject({ truncated: false });
    const exceeded = inspectMarkdownReferences(source, `${links} [Omitted](/extra.md)`);
    expect(exceeded.truncated).toBe(true);
    expect(exceeded.references).toHaveLength(MAX_MARKDOWN_REFERENCES);
    expect(exceeded.references).toEqual(extractMarkdownReferences(source, links));
  });

  it("keeps the fragment of a link, and counts the references by the files they name (ADR-0082)", () => {
    expect(fragmentOf("guide.md#4.2.7")).toBe("4.2.7");
    expect(fragmentOf("guide.md#table%20c-2")).toBe("table c-2");
    expect(fragmentOf("guide.md#100%")).toBe("100%");
    expect(fragmentOf("guide.md")).toBeUndefined();
    expect(fragmentOf("guide.md#")).toBeUndefined();
    // An index whose every row links another section of one chapter names one file.
    const rows = Array.from(
      { length: MAX_MARKDOWN_REFERENCES * 3 },
      (_, index) => `[6.1.${index}](/docs/definitions.md#6.1.${index})`,
    ).join("\n");
    const index = inspectMarkdownReferences(source, rows);
    expect(index.truncated).toBe(false);
    expect(index.references).toHaveLength(MAX_MARKDOWN_REFERENCES * 3);
    expect(index.references[7]).toEqual({
      href: "/docs/definitions.md#6.1.7",
      path: "docs/definitions.md",
      fragment: "6.1.7",
    });
    // A file more than the limit of files is left out, whatever sections of the others follow.
    const files = Array.from(
      { length: MAX_MARKDOWN_REFERENCES },
      (_, at) => `[x](/${at}.md#a) [y](/${at}.md#b)`,
    ).join(" ");
    const full = inspectMarkdownReferences(source, `${files} [late](/0.md#c)`);
    expect(full.truncated).toBe(false);
    expect(full.references).toHaveLength(MAX_MARKDOWN_REFERENCES * 2 + 1);
    expect(inspectMarkdownReferences(source, `${files} [one more](/more.md)`).truncated).toBe(true);
    // And the links to them are bounded too.
    const many = Array.from({ length: MAX_MARKDOWN_LINKS + 5 }, (_, at) => `[x](/a.md#${at})`);
    const cut = inspectMarkdownReferences(source, many.join(" "));
    expect(cut.truncated).toBe(true);
    expect(cut.references).toHaveLength(MAX_MARKDOWN_LINKS);
  });

  it("stays fast on brackets that never close, and still finds the link at the end", () => {
    const hostile = `${"[".repeat(MAX_LINK_MARKDOWN_LENGTH - 20)}](/late.md)`;
    const started = Date.now();
    expect(inspectMarkdownReferences(source, hostile)).toEqual({
      references: [{ href: "/late.md", path: "late.md" }],
      truncated: false,
    });
    expect(Date.now() - started).toBeLessThan(250);
    // A label never spans a line, however close the next closing bracket is.
    expect(extractMarkdownReferences(source, "[a\n](/x.md) [b](/y.md)")).toEqual([
      { href: "/y.md", path: "y.md" },
    ]);
  });

  it("reports input that could not be inspected within the Markdown size bound", () => {
    expect(inspectMarkdownReferences(source, "a".repeat(MAX_LINK_MARKDOWN_LENGTH + 1))).toEqual({
      references: [],
      truncated: true,
    });
    const longest = `[${"x".repeat(999)}](/a.md)`.padEnd(MAX_LINK_MARKDOWN_LENGTH);
    expect(inspectMarkdownReferences(source, longest)).toEqual({
      references: [{ href: "/a.md", path: "a.md" }],
      truncated: false,
    });
    expect(inspectMarkdownReferences(source, "No links.")).toEqual({
      references: [],
      truncated: false,
    });
  });
});

describe("Markdown links by what they name", () => {
  const source = path("docs/manual/chapter-3.md");

  it("sorts the local links into references, pictures with their words, and other files", () => {
    const inspected = inspectMarkdownLinks(
      source,
      [
        "See [the next chapter](chapter-4.md) and [the original](sources/manual.pdf#page=12).",
        "![Block diagram of the interface](images/interface.png)",
        "![](images/placeholder.png)",
        "![  Spaced   words  ][fig]",
        "[fig]: images/figure-2.svg",
        "![remote](https://example.com/a.png) and [remote](https://example.com/a.pdf).",
        "`![code](images/code.png)` is not a picture, and \\![escaped](images/e.png) is a link.",
        "![Block diagram of the interface](images/interface.png) again.",
      ].join("\n"),
    );
    expect(inspected.references).toEqual([
      { href: "chapter-4.md", path: "docs/manual/chapter-4.md" },
    ]);
    expect(inspected.files).toEqual([
      { href: "sources/manual.pdf#page=12", path: "docs/manual/sources/manual.pdf" },
      { href: "images/e.png", path: "docs/manual/images/e.png" },
    ]);
    expect(inspected.images).toEqual([
      {
        href: "images/interface.png",
        path: "docs/manual/images/interface.png",
        alt: "Block diagram of the interface",
      },
      { href: "images/placeholder.png", path: "docs/manual/images/placeholder.png", alt: "" },
      { href: "images/figure-2.svg", path: "docs/manual/images/figure-2.svg", alt: "Spaced words" },
    ]);
    expect(inspected.truncated).toBe(false);
  });

  it("resolves a local destination to any file of the repository, and nothing outside it", () => {
    expect(resolveLocalLink(source, "sources/a%20b.pdf")).toBe("docs/manual/sources/a b.pdf");
    expect(resolveLocalLink(source, "/images/x.png")).toBe("images/x.png");
    expect(resolveLocalLink(source, "../../../x.png")).toBe(undefined);
    expect(resolveLocalLink(source, "https://example.com/x.png")).toBe(undefined);
    expect(resolveLocalLink(source, "#top")).toBe(undefined);
  });

  it("bounds each list on its own", () => {
    const many = Array.from({ length: MAX_MARKDOWN_REFERENCES + 5 }, (_, index) => index);
    const inspected = inspectMarkdownLinks(
      source,
      [
        ...many.map((index) => `![p${index}](images/${index}.png)`),
        "[one](one.md) [two](sources/two.pdf)",
      ].join("\n"),
    );
    expect(inspected.images.length).toBe(MAX_MARKDOWN_REFERENCES);
    expect(inspected.references.length).toBe(1);
    expect(inspected.files.length).toBe(1);
    expect(inspected.truncated).toBe(true);
    expect(inspected.limits).toEqual([{ kind: "images", maximum: MAX_MARKDOWN_REFERENCES }]);
  });
});

describe("what bounds the links of a document, and of a skill (ADR-0186)", () => {
  const map = path("docs/harbour/README.md");
  /** A map of `count` sections, each a file of its own. */
  const rows = (count: number): string =>
    Array.from({ length: count }, (_, at) => `- [Section ${at}](section-${at}.md)`).join("\n");

  it("inspects a document's map whole, whatever number of files it names", () => {
    const inspected = inspectMarkdownLinks(map, rows(250), { document: true });
    expect(inspected.references).toHaveLength(250);
    expect(inspected.references[249]).toEqual({
      href: "section-249.md",
      path: "docs/harbour/section-249.md",
    });
    expect(inspected.truncated).toBe(false);
    expect(inspected.limits).toEqual([]);
  });

  it("still stops a skill at the files it names, and says which bound it passed", () => {
    for (const options of [undefined, {}, { document: false }]) {
      const inspected = inspectMarkdownLinks(path("skills/pilot/SKILL.md"), rows(250), options);
      expect(inspected.references).toHaveLength(MAX_MARKDOWN_REFERENCES);
      expect(inspected.truncated).toBe(true);
      expect(inspected.limits).toEqual([{ kind: "files", maximum: MAX_MARKDOWN_REFERENCES }]);
    }
  });

  it("stops a document at its links, of each kind on its own", () => {
    const over = MAX_MARKDOWN_LINKS + 5;
    const links = inspectMarkdownLinks(map, rows(over), { document: true });
    expect(links.references).toHaveLength(MAX_MARKDOWN_LINKS);
    expect(links.truncated).toBe(true);
    expect(links.limits).toEqual([{ kind: "links", maximum: MAX_MARKDOWN_LINKS }]);

    // The pictures and the other files of a document are counted as its references are.
    const figures = (count: number): string =>
      Array.from(
        { length: count },
        (_, at) => `![Figure ${at}](figures/${at}.png) [Original ${at}](sources/${at}.pdf)`,
      ).join("\n");
    const within = inspectMarkdownLinks(map, figures(MAX_MARKDOWN_REFERENCES + 50), {
      document: true,
    });
    expect(within.images).toHaveLength(MAX_MARKDOWN_REFERENCES + 50);
    expect(within.files).toHaveLength(MAX_MARKDOWN_REFERENCES + 50);
    expect(within.limits).toEqual([]);
    const beyond = inspectMarkdownLinks(map, figures(over), { document: true });
    expect(beyond.images).toHaveLength(MAX_MARKDOWN_LINKS);
    expect(beyond.files).toHaveLength(MAX_MARKDOWN_LINKS);
    expect(beyond.truncated).toBe(true);
    expect(beyond.limits).toEqual([
      { kind: "images", maximum: MAX_MARKDOWN_LINKS },
      { kind: "others", maximum: MAX_MARKDOWN_LINKS },
    ]);
  });

  it("names every bound a skill passed once, in the order they were met", () => {
    const body = [
      ...Array.from({ length: MAX_MARKDOWN_REFERENCES + 3 }, (_, at) => `[o](data/${at}.csv)`),
      rows(MAX_MARKDOWN_REFERENCES + 3),
      ...Array.from({ length: MAX_MARKDOWN_LINKS }, (_, at) => `[x](section-0.md#${at})`),
    ].join("\n");
    const inspected = inspectMarkdownLinks(path("skills/pilot/SKILL.md"), body);
    expect(inspected.limits).toEqual([
      { kind: "others", maximum: MAX_MARKDOWN_REFERENCES },
      { kind: "files", maximum: MAX_MARKDOWN_REFERENCES },
      { kind: "links", maximum: MAX_MARKDOWN_LINKS },
    ]);
    expect(inspected.references).toHaveLength(MAX_MARKDOWN_LINKS);
  });

  it("stays bounded on hostile input: a file past the length, and one of nothing but links", () => {
    for (const options of [{}, { document: true }]) {
      expect(inspectMarkdownLinks(map, "a".repeat(MAX_LINK_MARKDOWN_LENGTH + 1), options)).toEqual({
        references: [],
        images: [],
        files: [],
        packs: [],
        truncated: true,
        limits: [{ kind: "length", maximum: MAX_LINK_MARKDOWN_LENGTH }],
      });
    }
    // As many links as the length admits, each to a file of its own, a picture and an original.
    const flood = Array.from(
      { length: 6000 },
      (_, at) => `[a](/${at}.md)![b](/${at}.png)[c](/${at}.pdf)`,
    ).join("");
    expect(flood.length).toBeLessThanOrEqual(MAX_LINK_MARKDOWN_LENGTH);
    const inspected = inspectMarkdownLinks(map, flood, { document: true });
    expect(inspected.references).toHaveLength(MAX_MARKDOWN_LINKS);
    expect(inspected.images).toHaveLength(MAX_MARKDOWN_LINKS);
    expect(inspected.files).toHaveLength(MAX_MARKDOWN_LINKS);
    expect(inspected.limits.map((limit) => limit.kind)).toEqual(["links", "images", "others"]);
  });
});

describe("what follows a destination: a title, and the parenthesis that closes the link", () => {
  const source = path("docs/harbour/README.md");
  const link = [{ href: "berths.md", path: "docs/harbour/berths.md" }];

  it.each([
    ["nothing", "[Berths](berths.md)"],
    ["spaces", "[Berths](berths.md  \t)"],
    ["a line break", "[Berths](berths.md\n)"],
    ["a title in double quotes", '[Berths](berths.md "Where a ship lies (by quay)")'],
    ["a title in single quotes", "[Berths](berths.md 'Where a ship \"lies\"')"],
    ["a title in parentheses", "[Berths](berths.md (Where a ship lies))"],
    ["a title in parentheses that holds some", "[Berths](berths.md (Quay (north) and (south)))"],
    ["a title, spaces and a line break", '[Berths](berths.md "Quays"  \n )'],
    ["a title in parentheses and a line break", "[Berths](berths.md (Quays)\n)"],
    ["an empty title", '[Berths](berths.md "")'],
    ["a title as long as is looked through", `[Berths](berths.md "${"a".repeat(2044)}")`],
  ])("takes the link with %s behind its destination", (_, text) => {
    expect(extractMarkdownReferences(source, text)).toEqual(link);
  });

  it.each([
    ["words", "[Berths](berths.md and quays)"],
    ["a quote that its line does not close", '[Berths](berths.md "Quays\n")'],
    ["a quote that nothing closes", "[Berths](berths.md 'Quays)"],
    ["a title and words", '[Berths](berths.md "Quays" north)'],
    ["two titles", '[Berths](berths.md "Quays" "North")'],
    ["a title in parentheses and nothing", "[Berths](berths.md (Quays)"],
    ["a title in parentheses that ends on the next line", "[Berths](berths.md (Quays\n))"],
    ["a title in parentheses, words and a parenthesis", "[Berths](berths.md (Quays) north)"],
    ["more spaces than are looked through", `[Berths](berths.md${" ".repeat(2048)})`],
    ["a longer title than is looked through", `[Berths](berths.md "${"a".repeat(2045)}")`],
    ["nothing at all", "[Berths](berths.md"],
  ])("takes no link with %s behind its destination", (_, text) => {
    expect(extractMarkdownReferences(source, text)).toEqual([]);
  });
});

describe("the reading the destinations and titles of a file's links are given", () => {
  const map = path("docs/harbour/README.md");
  /** As much of `unit` as fits the longest file whose links are inspected. */
  const filled = (unit: string): string =>
    unit.repeat(Math.floor(MAX_LINK_MARKDOWN_LENGTH / unit.length));
  /** What one link reads at most: a destination as long as a path may be, and 2,048 characters for its title. */
  const ONE_LINK = MAX_REPO_PATH_LENGTH + 2 + 2048;

  it.each([
    ["links whose destinations never close", "[]("],
    [
      "links that close after every one of them has opened",
      `${"[](".repeat(256)}${")".repeat(256)}`,
    ],
    ["links whose titles in parentheses never close", "[](a ("],
    ["links in front of a run of spaces", `${"[](".repeat(341)}${" ".repeat(2048)}`],
  ])("reads a file of %s within a multiple of its length", (_, unit) => {
    const markdown = filled(unit);
    const { value, ms } = timed(() => inspectLinksCounted(map, markdown, { document: true }));
    // The text asks for more reading than it is given, and gets one link's more at most.
    expect(value.read).toBeGreaterThan(MAX_LINK_READING * markdown.length);
    expect(value.read).toBeLessThanOrEqual(MAX_LINK_READING * markdown.length + ONE_LINK);
    expect(value.inspection.truncated).toBe(true);
    expect(value.inspection.limits).toEqual([{ kind: "reading", maximum: MAX_LINK_READING }]);
    expect(ms).toBeLessThan(1000);
  });

  it("keeps the links in front of the bound, and says that those behind it were not inspected", () => {
    const markdown = `[First](first.md) ${"[](".repeat(20_000)} [Last](last.md)`;
    for (const options of [{}, { document: true }]) {
      const inspected = inspectMarkdownLinks(map, markdown, options);
      expect(inspected.references).toEqual([{ href: "first.md", path: "docs/harbour/first.md" }]);
      expect(inspected.truncated).toBe(true);
      expect(inspected.limits).toEqual([{ kind: "reading", maximum: MAX_LINK_READING }]);
    }
  });

  it("reads links that close where they stand once, and is far from the bound", () => {
    // A long map of nothing but links, each to a file of its own: with a title, a picture, and
    // a reference whose definition has a title.
    const rows = Array.from(
      { length: 1500 },
      (_, at) =>
        `- [Section ${at}](sections/${at}.md "Part ${at}") with ![Figure ${at}](figures/${at}.png) and [${at}][ref-${at}]\n\n[ref-${at}]: sources/${at}.pdf (Original ${at})`,
    ).join("\n");
    expect(rows.length).toBeGreaterThan(MAX_LINK_MARKDOWN_LENGTH / 2);
    const { inspection, read } = inspectLinksCounted(map, rows, { document: true });
    expect(read).toBeLessThan(rows.length);
    expect(inspection.references).toHaveLength(1500);
    expect(inspection.images).toHaveLength(1500);
    expect(inspection.files).toHaveLength(1500);
    expect(inspection.limits).toEqual([]);
  });

  it("reads a short text of links inside one another whole", () => {
    const text = "[Quays](quays.md#[North](north.md#[Berth](berth.md)))";
    const { inspection, read } = inspectLinksCounted(map, text);
    expect(inspection.references.map((reference) => reference.path)).toEqual([
      "docs/harbour/quays.md",
      "docs/harbour/north.md",
      "docs/harbour/berth.md",
    ]);
    expect(inspection.limits).toEqual([]);
    expect(read).toBeLessThan(MAX_LINK_READING * text.length);
  });
});

describe("links to files of other packs (ADR-0120)", () => {
  it("takes a skill URI as the destination of a link, and nothing else under another scheme", () => {
    const { packs, references } = inspectMarkdownLinks(
      path("skills/card/SKILL.md"),
      [
        "Extends [the base](skill://gh/Acme/Skills/design/card/SKILL.md).",
        "See [a section](skill://gh/acme/skills/docs/guide.md#the-voice) and [it again](skill://gh/acme/skills/docs/guide.md#the-voice).",
        "A [page of the web](https://example.com/skill://gh/a/b/c.md) and [mail](mailto:a@example.com) are no references.",
        "![a picture](skill://gh/acme/skills/assets/a.png) is not read as one either.",
        "`[in code](skill://gh/acme/skills/code.md)` is code.",
        "A [local page](references/own.md) is a reference of this pack.",
        "[reference style][base]",
        "",
        "[base]: skill://gh/acme/base/README.md",
      ].join("\n"),
    );
    expect(packs).toEqual([
      // The address is spelled as an address is: a host matched without case is in lower case.
      {
        href: "skill://gh/Acme/Skills/design/card/SKILL.md",
        pack: "gh/acme/skills",
        path: "design/card/SKILL.md",
      },
      {
        href: "skill://gh/acme/skills/docs/guide.md#the-voice",
        pack: "gh/acme/skills",
        path: "docs/guide.md",
      },
      { href: "skill://gh/acme/base/README.md", pack: "gh/acme/base", path: "README.md" },
    ]);
    expect(references.map((reference) => reference.path)).toEqual([
      "skills/card/references/own.md",
    ]);
  });

  it("keeps a destination under the scheme that is no skill URI, for whoever reports it", () => {
    const { packs } = inspectMarkdownLinks(
      path("docs/a.md"),
      "[no path](skill://gh/acme/skills) [a ref](skill://gh/acme/skills@v1/a.md) [no host](skill://acme/skills/a.md) [up](skill://gh/acme/skills/../x.md)",
    );
    expect(packs.map((link) => [link.href, link.pack, link.path])).toEqual([
      ["skill://gh/acme/skills", undefined, undefined],
      ["skill://gh/acme/skills@v1/a.md", undefined, undefined],
      ["skill://acme/skills/a.md", undefined, undefined],
      ["skill://gh/acme/skills/../x.md", undefined, undefined],
    ]);
  });

  it("stops at the bound, without calling the inspection cut", () => {
    const many = Array.from(
      { length: MAX_PACK_LINKS + 10 },
      (_, at) => `[p${at}](skill://gh/acme/skills/docs/p${at}.md)`,
    ).join(" ");
    const inspected = inspectMarkdownLinks(path("docs/a.md"), many);
    expect(inspected.packs).toHaveLength(MAX_PACK_LINKS);
    expect(inspected.truncated).toBe(false);
  });
});
