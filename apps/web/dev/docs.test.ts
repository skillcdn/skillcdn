import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { afterEach, describe, expect, it } from "vitest";
import {
  descriptionOf,
  documentationRef,
  documentationRoot,
  leadOf,
  loadDocs,
  MIN_PART_LENGTH,
  NAV_FILE,
  PACKAGED_DOCUMENTATION,
  REPOSITORY_ROOT,
} from "./docs.js";

// A small repository to read the documentation from, written per test.
let root: string | undefined;

function repository(files: Readonly<Record<string, string>>): string {
  root = mkdtempSync(join(tmpdir(), "skillcdn-docs-"));
  for (const [file, content] of Object.entries(files)) {
    const target = join(root, ...file.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return root;
}

afterEach(() => {
  if (root !== undefined) rmSync(root, { recursive: true, force: true });
  root = undefined;
});

const nav = (sections: unknown) => JSON.stringify({ sections });

const GUIDE = [
  "# Use skills",
  "",
  "A skill is a set of **instructions**. See [the format](../specs/format.md#rules) and",
  "[the decision](../adr/0001-first.md), or [the whole tree](../adr/).",
  "",
  "## Connect",
  "",
  "Read [the rules](#rules-of-the-road) first, then [the tools](../specs/format.md).",
  "",
  "```md",
  "[not a link](nowhere.md)",
  "```",
  "",
  "A `[span](nowhere.md)` in code is text. External: [site](https://example.com/a) and <https://x.y>.",
  "",
  "## Rules of the road",
  "",
  "![a picture](../../pictures/one.png) and [a definition][d].",
  "",
  "[d]: ../adr/0001-first.md#context",
  "",
].join("\n");

const FORMAT = [
  "# Spec: the format",
  "",
  "- Status: draft.",
  "",
  "How a repository is read. Every rule is here.",
  "",
  "## Rules",
  "",
  "### Rules",
  "",
  "Back to [the guide](../guide/use.md#connect).",
  "",
].join("\n");

/** A sentence repeated until it is long enough to be a page of its own. */
const long = (sentence: string): string =>
  Array.from({ length: Math.ceil(MIN_PART_LENGTH / sentence.length) + 1 }, () => sentence).join(
    " ",
  );

// A page that is split: one short section, and two long ones that each hold a heading of one name.
const CONTRACT = [
  "# Spec: the contract",
  "",
  "What the contract says. See [the endpoints](#endpoints) and [a limit's errors](#errors-1).",
  "",
  "## Conventions",
  "",
  "Short: read [errors](#errors) first.",
  "",
  "## Endpoints",
  "",
  long("An endpoint answers a request."),
  "",
  "### Errors",
  "",
  "See [conventions](#conventions), [the list](#list) and [a limit's errors](#errors-1).",
  "",
  "### List",
  "",
  "A list.",
  "",
  "## Limits",
  "",
  long("A limit holds for a client."),
  "",
  "### Errors",
  "",
  "What a limit answers. Back to [the guide](../guide/use.md#connect).",
  "",
].join("\n");

const FILES = {
  [NAV_FILE]: nav([
    { id: "guides", pages: [{ file: "docs/guide/use.md" }] },
    {
      id: "reference",
      pages: [{ file: "docs/specs/format.md", slug: "format", title: "The format" }],
    },
  ]),
  "docs/guide/use.md": GUIDE,
  "docs/specs/format.md": FORMAT,
  "docs/adr/0001-first.md": "# First\n\n## Context\n",
  "pictures/one.png": "not really a picture",
};

const SPLIT_FILES = {
  ...FILES,
  [NAV_FILE]: nav([
    { id: "guides", pages: [{ file: "docs/guide/use.md" }] },
    {
      id: "reference",
      pages: [
        { file: "docs/specs/contract.md", slug: "contract", title: "The contract", split: true },
      ],
    },
  ]),
  "docs/guide/use.md": [
    "# Use skills",
    "",
    "See [a limit's errors](../specs/contract.md#errors-1), [the limits](../specs/contract.md#limits)",
    "and [the conventions](../specs/contract.md#conventions).",
    "",
    "## Connect",
    "",
    "Connect it.",
    "",
  ].join("\n"),
  "docs/specs/contract.md": CONTRACT,
};

describe("loadDocs", () => {
  it("reads the pages the navigation names, with their titles, descriptions and outlines", () => {
    const docs = loadDocs(repository(FILES));
    expect(docs.catalog.sections.map((section) => section.id)).toEqual(["guides", "reference"]);
    const [guide, format] = docs.catalog.sections.flatMap((section) => section.pages);
    expect(guide).toMatchObject({
      slug: "use",
      file: "docs/guide/use.md",
      title: "Use skills",
      description:
        "A skill is a set of instructions. See the format and the decision, or the whole tree.",
      section: "guides",
    });
    expect(guide?.headings).toEqual([
      { level: 2, text: "Connect", id: "connect" },
      { level: 2, text: "Rules of the road", id: "rules-of-the-road" },
    ]);
    // The title the navigation gives wins over the heading; the description skips the list.
    expect(format).toMatchObject({
      slug: "format",
      title: "The format",
      description: "How a repository is read. Every rule is here.",
    });
    // A repeated heading is counted, as the host counts it.
    expect(format?.headings.map((heading) => heading.id)).toEqual(["rules", "rules-1"]);
    expect(docs.files).toHaveLength(3);
  });

  it("resolves every link: pages to the site, the rest to the source, and keeps the Markdown whole for agents", () => {
    const docs = loadDocs(repository(FILES));
    const guide = docs.content.use;
    if (guide === undefined) throw new Error("the guide was not read");
    // The page sets its title; the body starts with the first paragraph.
    expect(guide.body.startsWith("A skill is a set")).toBe(true);
    const source = docs.sources.pages.use ?? "";
    expect(source.startsWith("# Use skills\n\nA skill")).toBe(true);
    // A link to a published page becomes its path on the site, fragment kept.
    expect(guide.body).toContain("[the format](/docs/format#rules)");
    expect(guide.body).toContain("[the tools](/docs/format)");
    // For agents, the Markdown of that page, at the origin that is filled in when served.
    expect(source).toContain("[the format](https://origin.skillcdn.invalid/docs/format.md#rules)");
    // A file that is not a page is read at the host; a directory as a tree.
    expect(guide.body).toContain(
      "[the decision](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0001-first.md)",
    );
    expect(guide.body).toContain(
      "[the whole tree](https://github.com/skillcdn/skillcdn/tree/main/docs/adr)",
    );
    expect(source).toContain(
      "[d]: https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0001-first.md#context",
    );
    // A page that is not split has no other form, and no heading of it moved.
    expect(docs.sources.whole).toEqual({});
    expect(guide.anchors).toBeUndefined();
    // A picture of the repository is loaded from the host's raw copy.
    expect(guide.body).toContain(
      "![a picture](https://raw.githubusercontent.com/skillcdn/skillcdn/main/pictures/one.png)",
    );
    // Fragments of the page, external links and anything inside code stay as written.
    expect(guide.body).toContain("[the rules](#rules-of-the-road)");
    expect(guide.body).toContain("[site](https://example.com/a) and <https://x.y>");
    expect(guide.body).toContain("[not a link](nowhere.md)");
    expect(guide.body).toContain("`[span](nowhere.md)`");
    // The other way round, with a fragment checked against the target's headings.
    expect(docs.content.format?.body).toContain("[the guide](/docs/use#connect)");
  });

  it("reads what is not a page at the ref it is given, and a page as a page", () => {
    // The published package builds its pages at the tag of its release (ADR-0190).
    const docs = loadDocs(repository(FILES), { ref: "@skillcdn/web@1.2.3" });
    const body = docs.content.use?.body ?? "";
    expect(body).toContain(
      "[the decision](https://github.com/skillcdn/skillcdn/blob/@skillcdn/web@1.2.3/docs/adr/0001-first.md)",
    );
    expect(body).toContain(
      "[the whole tree](https://github.com/skillcdn/skillcdn/tree/@skillcdn/web@1.2.3/docs/adr)",
    );
    expect(body).toContain(
      "![a picture](https://raw.githubusercontent.com/skillcdn/skillcdn/@skillcdn/web@1.2.3/pictures/one.png)",
    );
    expect(docs.sources.pages.use).toContain(
      "[d]: https://github.com/skillcdn/skillcdn/blob/@skillcdn/web@1.2.3/docs/adr/0001-first.md#context",
    );
    expect(body).toContain("[the format](/docs/format#rules)");
    expect(body).not.toContain("/main/");
  });

  it("names the slug after the file, or after the directory of a README", () => {
    const docs = loadDocs(
      repository({
        [NAV_FILE]: nav([
          {
            id: "operate",
            pages: [{ file: "deploy/README.md" }, { file: "docs/Self-Hosting.md" }],
          },
        ]),
        "deploy/README.md": "# deploy/\n\nHow to run it.\n",
        "docs/Self-Hosting.md": "# Self-hosting\n\nAlso how to run it.\n",
      }),
    );
    expect(docs.catalog.sections[0]?.pages.map((page) => page.slug)).toEqual([
      "deploy",
      "self-hosting",
    ]);
  });

  it("refuses a link that leads nowhere, naming the file and the line", () => {
    expect(() =>
      loadDocs(
        repository({
          ...FILES,
          "docs/guide/use.md": [
            "# Use",
            "",
            "Intro.",
            "",
            "See [gone](missing.md), [outside](../../../etc/passwd), [no heading](#nope),",
            "[no such heading](../specs/format.md#nope) and [empty]().",
            "",
          ].join("\n"),
        }),
        { complete: true },
      ),
    ).toThrow(
      /use\.md:5: "missing\.md" leads to nothing[\s\S]*use\.md:5: "\.\.\/\.\.\/\.\.\/etc\/passwd" leaves the repository[\s\S]*use\.md:5: "#nope" names no heading of the page[\s\S]*use\.md:6: "\.\.\/specs\/format\.md#nope" names no heading of docs\/specs\/format\.md[\s\S]*use\.md:6: a link with no destination/,
    );
  });

  it("resolves what a partial copy does not have to the host, and checks the rest", () => {
    // The image is built from a copy that carries only the published files: a link to a file
    // it does not have is read as written, a trailing slash naming a directory.
    const partial = repository({
      ...FILES,
      "docs/guide/use.md": [
        "# Use",
        "",
        "Intro.",
        "",
        "## Connect",
        "",
        "See [the decision](../adr/0002-second.md#context), [every decision](../adr/),",
        "[the workflow](../../.github/workflows/ci.yml) and [a page](../specs/format.md#rules).",
        "",
      ].join("\n"),
    });
    const body = loadDocs(partial).content.use?.body ?? "";
    expect(body).toContain(
      "[the decision](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0002-second.md#context)",
    );
    expect(body).toContain(
      "[every decision](https://github.com/skillcdn/skillcdn/tree/main/docs/adr)",
    );
    expect(body).toContain(
      "[the workflow](https://github.com/skillcdn/skillcdn/blob/main/.github/workflows/ci.yml)",
    );
    expect(body).toContain("[a page](/docs/format#rules)");
    // What is there is still read, and a page's headings are still checked.
    expect(() => loadDocs(partial, { complete: true })).toThrow(
      /0002-second\.md#context" leads to nothing/,
    );
    expect(() =>
      loadDocs(
        repository({
          ...FILES,
          "docs/guide/use.md": "# Use\n\nSee [x](../specs/format.md#nope).\n",
        }),
      ),
    ).toThrow(/names no heading of docs\/specs\/format\.md/);
  });

  it("publishes a split page as its outline and a page for each long section (ADR-0188)", () => {
    const docs = loadDocs(repository(SPLIT_FILES));
    const page = docs.catalog.sections[1]?.pages[0];
    // The short section stays on the page; the two long ones are pages under its path, each
    // named by the id its heading has on the file whole.
    expect(page?.headings).toEqual([{ level: 2, text: "Conventions", id: "conventions" }]);
    expect(page?.parts?.map((part) => [part.slug, part.title, part.parent])).toEqual([
      ["contract/endpoints", "Endpoints", "contract"],
      ["contract/limits", "Limits", "contract"],
    ]);
    const [endpoints, limits] = page?.parts ?? [];
    expect(endpoints?.file).toBe("docs/specs/contract.md");
    expect(endpoints?.description.startsWith("An endpoint answers a request.")).toBe(true);
    // A part's outline starts a level down, and each page counts a repeated heading by itself.
    expect(endpoints?.headings).toEqual([
      { level: 2, text: "Errors", id: "errors" },
      { level: 2, text: "List", id: "list" },
    ]);
    expect(limits?.headings).toEqual([{ level: 2, text: "Errors", id: "errors" }]);

    // The page: what comes before the sections, their outline, and the section that stayed. A
    // link to a heading that moved leads to where it is now.
    const body = docs.content.contract?.body ?? "";
    expect(body).toBe(
      [
        "What the contract says. See [the endpoints](/docs/contract/endpoints) and [a limit's errors](/docs/contract/limits#errors).",
        "",
        "- [Conventions](#conventions)",
        `- [Endpoints](/docs/contract/endpoints): ${endpoints?.description}`,
        "  - [Errors](/docs/contract/endpoints#errors)",
        "  - [List](/docs/contract/endpoints#list)",
        `- [Limits](/docs/contract/limits): ${limits?.description}`,
        "  - [Errors](/docs/contract/limits#errors)",
        "",
        "## Conventions",
        "",
        "Short: read [errors](/docs/contract/endpoints#errors) first.",
        "",
      ].join("\n"),
    );
    // Where every heading of the file went, for an address that still names it on the page.
    expect(docs.content.contract?.anchors).toEqual({
      endpoints: "endpoints",
      errors: "endpoints#errors",
      list: "endpoints#list",
      limits: "limits",
      "errors-1": "limits#errors",
    });

    // A part: the text under its heading, with its links leading to where each heading is now.
    const part = docs.content["contract/endpoints"]?.body ?? "";
    expect(part.startsWith("An endpoint answers a request.")).toBe(true);
    expect(part).not.toContain("## Endpoints");
    expect(part).not.toContain("## Limits");
    expect(part).toContain("[conventions](/docs/contract#conventions)");
    expect(part).toContain("[the list](#list)");
    expect(part).toContain("[a limit's errors](/docs/contract/limits#errors)");
    expect(docs.content["contract/limits"]?.body).toContain("[the guide](/docs/use#connect)");

    // For agents each page has its Markdown: a part says what it is a part of, and its links lead
    // to the Markdown of the page a heading is on.
    const source = docs.sources.pages["contract/endpoints"] ?? "";
    expect(
      source.startsWith(
        "# The contract: Endpoints\n\nPart of [The contract](https://origin.skillcdn.invalid/docs/contract.md).\n\nAn endpoint answers",
      ),
    ).toBe(true);
    expect(source).toContain(
      "[conventions](https://origin.skillcdn.invalid/docs/contract.md#conventions)",
    );
    expect(source).toContain(
      "[a limit's errors](https://origin.skillcdn.invalid/docs/contract/limits.md#errors)",
    );
    const outline = docs.sources.pages.contract ?? "";
    expect(outline.startsWith("# Spec: the contract\n\nWhat the contract says.")).toBe(true);
    expect(outline).toContain(
      "- [Endpoints](https://origin.skillcdn.invalid/docs/contract/endpoints.md): An endpoint",
    );
    expect(outline).not.toContain("## Endpoints");
    // The file whole, for the one file that holds every page: its own fragments as written.
    const whole = docs.sources.whole.contract ?? "";
    expect(whole).toContain("## Endpoints");
    expect(whole).toContain("[a limit's errors](#errors-1)");
    expect(whole).toContain("[the guide](https://origin.skillcdn.invalid/docs/use.md#connect)");

    // A link from another page names the heading as the file has it, and lands on its page.
    const guide = docs.content.use?.body ?? "";
    expect(guide).toContain("[a limit's errors](/docs/contract/limits#errors)");
    expect(guide).toContain("[the limits](/docs/contract/limits)");
    expect(guide).toContain("[the conventions](/docs/contract#conventions)");
    expect(docs.sources.pages.use).toContain(
      "[the limits](https://origin.skillcdn.invalid/docs/contract/limits.md)",
    );
  });

  it("refuses a split page with nothing to split, or a section no path can name", () => {
    expect(() =>
      loadDocs(
        repository({
          ...SPLIT_FILES,
          "docs/specs/contract.md": "# The contract\n\nShort.\n\n## One\n\nAlso short.\n",
        }),
      ),
    ).toThrow(/contract\.md is marked "split" and has no second-level section of 1000 characters/);
    rmSync(root ?? "", { recursive: true, force: true });
    expect(() =>
      loadDocs(
        repository({
          ...SPLIT_FILES,
          "docs/specs/contract.md": `# The contract\n\nShort.\n\n## 끝점\n\n${long("An endpoint answers.")}\n`,
        }),
      ),
    ).toThrow(/the heading "끝점" of a split page makes the path "끝점"/);
    rmSync(root ?? "", { recursive: true, force: true });
    expect(() =>
      loadDocs(
        repository({
          ...SPLIT_FILES,
          [NAV_FILE]: nav([{ id: "a", pages: [{ file: "docs/specs/contract.md", split: "yes" }] }]),
        }),
      ),
    ).toThrow(/"split" must be true or false/);
  });

  it("refuses a navigation that is wrong, saying what", () => {
    const cases: readonly [unknown, RegExp][] = [
      [{ nope: [] }, /must be an object with a "sections" array/],
      [{ sections: [{ id: "Bad Id", pages: [] }] }, /needs an "id" of lowercase letters/],
      [{ sections: [{ id: "a", pages: [] }] }, /at least one page/],
      [{ sections: [{ id: "a", pages: [{ file: "../x.md" }] }] }, /not a Markdown file path/],
      [{ sections: [{ id: "a", pages: [{ file: "docs/x.md" }] }] }, /not a file of the repository/],
      [
        { sections: [{ id: "a", pages: [{ file: "docs/guide/use.md", slug: "Bad" }] }] },
        /slug "Bad" must be lowercase/,
      ],
      [
        {
          sections: [
            { id: "a", pages: [{ file: "docs/guide/use.md" }] },
            { id: "a", pages: [{ file: "docs/specs/format.md" }] },
          ],
        },
        /the id "a" is used twice/,
      ],
      [
        {
          sections: [
            { id: "a", pages: [{ file: "docs/guide/use.md", slug: "one" }] },
            { id: "b", pages: [{ file: "docs/specs/format.md", slug: "one" }] },
          ],
        },
        /the slug "one" is also the slug of docs\/guide\/use\.md/,
      ],
    ];
    for (const [sections, message] of cases) {
      expect(() =>
        loadDocs(repository({ ...FILES, [NAV_FILE]: JSON.stringify(sections) })),
      ).toThrow(message);
      rmSync(root ?? "", { recursive: true, force: true });
      root = undefined;
    }
  });

  it("refuses a page without a title, with front matter, or with nothing to describe it", () => {
    expect(() =>
      loadDocs(
        repository({
          [NAV_FILE]: nav([{ id: "a", pages: [{ file: "docs/one.md" }] }]),
          "docs/one.md": "Just a paragraph.\n",
        }),
      ),
    ).toThrow(/no level-one heading/);
    rmSync(root ?? "", { recursive: true, force: true });
    expect(() =>
      loadDocs(
        repository({
          [NAV_FILE]: nav([{ id: "a", pages: [{ file: "docs/one.md" }] }]),
          "docs/one.md": "---\ntitle: One\n---\n# One\n\nText.\n",
        }),
      ),
    ).toThrow(/starts with front matter/);
    rmSync(root ?? "", { recursive: true, force: true });
    expect(() =>
      loadDocs(
        repository({
          [NAV_FILE]: nav([{ id: "a", pages: [{ file: "docs/one.md" }] }]),
          "docs/one.md": "# One\n\n- only a list\n",
        }),
      ),
    ).toThrow(/no paragraph to describe it by/);
  });

  it("reads the documentation of this repository, every link of it resolving", () => {
    const docs = loadDocs(REPOSITORY_ROOT, { complete: true });
    const pages = docs.catalog.sections.flatMap((section) => section.pages);
    expect(pages.length).toBeGreaterThan(5);
    for (const page of pages) {
      expect(page.title, page.file).not.toBe("");
      expect(page.description, page.file).not.toBe("");
      expect(docs.content[page.slug]?.body, page.file).toBeTruthy();
      // Nothing of the repository's own structure leaks into the site's links.
      expect(docs.content[page.slug]?.body, page.file).not.toMatch(/\]\(\.\.?\//);
      expect(docs.sources.pages[page.slug], page.file).toBeTruthy();
      if (page.parts === undefined) continue;
      // A split page: each part is one second-level section of its file, with its own text and
      // Markdown, and every heading that moved is found where the page says it went.
      const ids = new Map<string, ReadonlySet<string>>(
        [page, ...page.parts].map((entry) => [
          entry.slug,
          new Set(entry.headings.map((heading) => heading.id)),
        ]),
      );
      expect(page.parts.length, page.file).toBeGreaterThan(1);
      for (const part of page.parts) {
        expect(part.slug.startsWith(`${page.slug}/`), part.slug).toBe(true);
        expect(part.description, part.slug).not.toBe("");
        const body = docs.content[part.slug]?.body ?? "";
        expect(body, part.slug).not.toBe("");
        expect(body, part.slug).not.toMatch(/\]\(\.\.?\//);
        // One section a page: no second-level heading of the file is left in a part.
        expect(body, part.slug).not.toMatch(/^## /m);
        expect(docs.sources.pages[part.slug]?.startsWith(`# `), part.slug).toBe(true);
      }
      expect(docs.sources.whole[page.slug], page.file).toMatch(/^## /m);
      for (const [from, to] of Object.entries(docs.content[page.slug]?.anchors ?? {})) {
        const [path = "", fragment] = to.split("#");
        const slug = path === "" ? page.slug : `${page.slug}/${path}`;
        expect(ids.has(slug), `${page.file}#${from}`).toBe(true);
        // The outline of a page lists two levels; a deeper heading is on the page all the same.
        if (fragment !== undefined && ids.get(slug)?.has(fragment) !== true) {
          expect(docs.content[slug]?.body, `${page.file}#${from}`).toBeTruthy();
        }
      }
    }
    // Every document of the repository is read and rendered, which takes longer with each one
    // written: past the default of five seconds on a machine that runs the other tests beside it.
  }, 30_000);
});

/** A glob over a path with `/` separators: `**` crosses directories, `*` and `?` do not. */
function globRegex(pattern: string): RegExp {
  let source = "";
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern.charAt(i);
    if (char === "*" && pattern.charAt(i + 1) === "*") {
      i += pattern.charAt(i + 2) === "/" ? 2 : 1;
      source += i + 1 >= pattern.length ? ".*" : "(.*/)?";
    } else if (char === "*") source += "[^/]*";
    else if (char === "?") source += "[^/]";
    else source += char.replace(/[.+()|{}^$\\]/, "\\$&");
  }
  return new RegExp(`^${source}$`);
}

// The rules of the repository's .dockerignore, read as the image's build reads them: a rule
// matches a path or one of its parent directories, and the rules apply in order, a `!` rule
// only to a path the rules before it left out.
interface IgnoreRule {
  readonly leavesOut: boolean;
  readonly matches: (path: string) => boolean;
}

function ignoreRules(text: string): readonly IgnoreRule[] {
  const rules: IgnoreRule[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const leavesOut = !line.startsWith("!");
    const pattern = (leavesOut ? line : line.slice(1).trim()).replace(/^\/+|\/+$/g, "");
    const regex = globRegex(pattern);
    const matches = (path: string) => {
      const parts = path.split("/");
      return parts.some((_, index) => regex.test(parts.slice(0, index + 1).join("/")));
    };
    rules.push({ leavesOut, matches });
  }
  return rules;
}

function leftOutOfTheImage(rules: readonly IgnoreRule[], path: string): boolean {
  let out = false;
  for (const rule of rules) {
    if (rule.leavesOut === out) continue;
    if (rule.matches(path)) out = rule.leavesOut;
  }
  return out;
}

/** The files of the repository a task of turbo.json hashes, as globs from the repository root. */
function turboInputs(task: string): readonly RegExp[] {
  const turbo = JSON.parse(readFileSync(join(REPOSITORY_ROOT, "turbo.json"), "utf8")) as {
    readonly tasks: Readonly<Record<string, { readonly inputs?: readonly string[] }>>;
  };
  return (turbo.tasks[task]?.inputs ?? [])
    .filter((input) => input.startsWith("../../"))
    .map((input) => globRegex(input.slice("../../".length)));
}

describe("a file that opens with an HTML header", () => {
  it("is published without it: the page has its title, and the Markdown gets one in its place", () => {
    const docs = loadDocs(
      repository({
        ...FILES,
        [NAV_FILE]: nav([
          {
            id: "reference",
            pages: [{ file: "packages/tool/README.md", slug: "tool", title: "The tool" }],
          },
        ]),
        "packages/tool/README.md": [
          '<p align="center">',
          '  <a href="https://example.com"><img alt="Mark" src="https://example.com/mark.svg"></a>',
          "</p>",
          '<h1 align="center">@example/tool</h1>',
          "",
          "The tool reads a pack.",
          "",
          "## Use",
          "",
          "Run it.",
          "",
        ].join("\n"),
      }),
    );
    expect(docs.content.tool?.body.startsWith("The tool reads a pack.")).toBe(true);
    expect(docs.content.tool?.body).not.toContain("<p");
    expect(docs.sources.pages.tool?.startsWith("# The tool\n\nThe tool reads a pack.")).toBe(true);
    expect(docs.sources.pages.tool).not.toContain("align=");
    expect(docs.catalog.sections[0]?.pages[0]?.description).toBe("The tool reads a pack.");
  });
});

describe("what describes a page", () => {
  it("drops an aside that only links elsewhere, and keeps one that says something", () => {
    expect(
      descriptionOf(
        "An address names a pack at a ref ([the format](format.md)). It serves it ([ADR-1](a.md), [ADR-2](b.md) and [ADR-3](c.md)) to anyone (see [the rules](rules.md)).",
      ),
    ).toBe("An address names a pack at a ref. It serves it to anyone (see the rules).");
  });

  it("ends a long one after its last whole sentence, or after a word with an ellipsis", () => {
    const sentences = descriptionOf(
      `${"A pack is a repository an agent connects to as one unit. ".repeat(2)}${"x".repeat(150)}`,
    );
    expect(sentences).toBe(
      "A pack is a repository an agent connects to as one unit. A pack is a repository an agent connects to as one unit.",
    );
    // No sentence ends far enough in: the cut falls between two words, never inside one.
    const words = descriptionOf(`Short. ${"several words then more ".repeat(12)}`) ?? "";
    expect(words.length).toBeLessThanOrEqual(200);
    expect(words).toMatch(/ (?:several|words|then|more)…$/);
    expect(descriptionOf("Short and whole.")).toBe("Short and whole.");
  });

  it("reads what a section opens with: a paragraph, the list it introduces, or a list", () => {
    expect(leadOf("\nA paragraph\nof two lines.\n\nAnother.\n")).toBe("A paragraph of two lines.");
    expect(
      leadOf("Do this, in this order:\n\n1. Migrate.\n2. Roll the image\n   out\n\nAfterwards.\n"),
    ).toBe("Do this, in this order: Migrate. Roll the image out.");
    expect(leadOf("- **First.** One thing.\n- Second\n\nA paragraph.\n")).toBe(
      "**First.** One thing. Second.",
    );
    // A colon with no list after it is the paragraph alone.
    expect(leadOf("The fields are:\n\n| Field | Meaning |\n|---|---|\n")).toBe("The fields are:");
    for (const opening of ["### A heading\n\nText.", "| a | b |\n|---|---|", "```sh\nrun\n```"]) {
      expect(leadOf(opening)).toBeUndefined();
    }
  });

  it("passes over a table or a code block a section opens with, to its paragraph before any heading", () => {
    expect(
      leadOf("| a | b |\n|---|---|\n| 1 | 2 |\n\nPaths start at the root.\n\n### Later\n\nMore.\n"),
    ).toBe("Paths start at the root.");
    expect(leadOf("```sh\ndocker build .\n```\n\nThe image runs as a non-root user.\n")).toBe(
      "The image runs as a non-root user.",
    );
    // A paragraph under a heading describes that heading's part, not the section.
    expect(
      leadOf("| a | b |\n|---|---|\n\n### Writing the values\n\nThe front-matter is YAML.\n"),
    ).toBeUndefined();
    // A code block that is never closed leaves nothing after it.
    expect(leadOf("```sh\nrun\n\nNot a paragraph.\n")).toBeUndefined();
  });

  it("describes a part that opens with a list by the list, and one that opens with a heading by its headings", () => {
    const docs = loadDocs(
      repository({
        ...SPLIT_FILES,
        "docs/specs/contract.md": [
          "# Spec: the contract",
          "",
          "What the contract says.",
          "",
          "## Conventions",
          "",
          "- Base path `/api/v1`; UTF-8 JSON.",
          `- ${long("Every path is a path of the repository.")}`,
          "",
          "## Endpoints",
          "",
          "### `GET /mounts`",
          "",
          long("The mount, in short:"),
          "",
          "### `GET /skills`",
          "",
          "The skills.",
          "",
        ].join("\n"),
        "docs/guide/use.md": "# Use skills\n\nUse them.\n",
      }),
    );
    const [conventions, endpoints] = docs.catalog.sections[1]?.pages[0]?.parts ?? [];
    expect(conventions?.description.startsWith("Base path /api/v1; UTF-8 JSON. Every path")).toBe(
      true,
    );
    expect(conventions?.description.endsWith("repository.")).toBe(true);
    expect(endpoints?.description).toBe("The contract: Endpoints. GET /mounts, GET /skills.");
  });
});

describe("the files the navigation publishes", () => {
  // Read once for the tests below: loading the documentation renders every page of it, and
  // doing so for each question ran past the time a test has on a loaded machine.
  let docs: ReturnType<typeof loadDocs> | undefined;
  const checkout = (): ReturnType<typeof loadDocs> => {
    docs ??= loadDocs(REPOSITORY_ROOT);
    return docs;
  };
  let files: string[] | undefined;
  const published = (): string[] => {
    files ??= [
      NAV_FILE,
      ...checkout().catalog.sections.flatMap((section) => section.pages.map((page) => page.file)),
    ];
    return files;
  };

  it("survive .dockerignore, so that the image builds the pages", () => {
    // The pages are built inside the image, from a build context that .dockerignore trims down
    // to what the image needs. A file docs/nav.json names has to survive the trimming, or the
    // image fails to build, in CI alone: pnpm check never builds it.
    const rules = ignoreRules(readFileSync(join(REPOSITORY_ROOT, ".dockerignore"), "utf8"));
    // The rules are read as the build reads them.
    expect(leftOutOfTheImage(rules, "README.md")).toBe(false);
    expect(leftOutOfTheImage(rules, "apps/web/package.json")).toBe(false);
    expect(leftOutOfTheImage(rules, "packages/core/README.md")).toBe(true);
    expect(leftOutOfTheImage(rules, "docs/adr/README.md")).toBe(true);
    expect(leftOutOfTheImage(rules, "apps/server/.env")).toBe(true);
    const files = published();
    expect(files.length).toBeGreaterThan(5);
    expect(files.filter((file) => leftOutOfTheImage(rules, file))).toEqual([]);
    // The first test to ask renders every page of the documentation: past the default of five
    // seconds where the other tests run beside it and no task is answered from the cache, as
    // in the check of a release.
  }, 30_000);

  it("travel in the published package, and make the same pages there at its own tag (ADR-0101, ADR-0190)", () => {
    // In a checkout the pages read the repository; the package carries a copy, which its
    // prepack writes, and the pages it builds in an installation's directory read that.
    expect(documentationRoot()).toBe(REPOSITORY_ROOT);
    // A checkout leads to the default branch, the package to the tag of its release.
    expect(documentationRef()).toBe("main");
    const tag = documentationRef(PACKAGED_DOCUMENTATION);
    expect(tag).toMatch(/^@skillcdn\/web@\d+\.\d+\.\d+$/);
    root = mkdtempSync(join(tmpdir(), "skillcdn-packaged-docs-"));
    execFileSync(process.execPath, [
      join(REPOSITORY_ROOT, "apps", "web", "scripts", "pack-files.mjs"),
      "documentation",
      root,
    ]);
    expect(
      published().filter((file) => !existsSync(join(root as string, ...file.split("/")))),
    ).toEqual([]);
    // The format's own license goes with its specification.
    expect(existsSync(join(root, "docs", "specs", "LICENSE"))).toBe(true);
    // No file of the copy links into the repository at the default branch: a README that is a
    // page is written with whole links, and they are packed at the tag like the package's own.
    const atBranch =
      /https:\/\/(?:github\.com\/skillcdn\/skillcdn\/(?:blob|tree)|raw\.githubusercontent\.com\/skillcdn\/skillcdn)\/main\//;
    const everyAtBranch = new RegExp(atBranch.source, "g");
    const copy = root;
    const pages = published().filter((file) => file.endsWith(".md"));
    expect(
      pages.filter((file) => atBranch.test(readFileSync(join(copy, ...file.split("/")), "utf8"))),
    ).toEqual([]);
    // The pages are the checkout's, with every link into the repository's files at the tag: the
    // links the build resolves, and the ones a file was written with.
    const atTag = <T>(value: T): T =>
      JSON.parse(
        JSON.stringify(value).replace(
          everyAtBranch,
          (link) => `${link.slice(0, -"main/".length)}${tag}/`,
        ),
      ) as T;
    const packaged = loadDocs(root, { complete: false, ref: tag });
    expect(packaged.catalog).toEqual(checkout().catalog);
    expect(packaged.content).toEqual(atTag(checkout().content));
    expect(packaged.sources).toEqual(atTag(checkout().sources));
    // And the checkout's pages do hold such links, so the comparison is of something.
    expect(JSON.stringify(checkout().content).match(everyAtBranch)?.length ?? 0).toBeGreaterThan(
      50,
    );
    expect(JSON.stringify(packaged.content)).not.toMatch(atBranch);
    // The packaged copy is rendered as well, so this one takes as long as the one above.
  }, 30_000);

  it("are inputs of the web build and its tests in turbo.json, so that a change rebuilds the pages", () => {
    for (const task of ["@skillcdn/web#build", "@skillcdn/web#test"]) {
      const inputs = turboInputs(task);
      expect(inputs.length).toBeGreaterThan(0);
      expect(
        published().filter((file) => !inputs.some((input) => input.test(file))),
        task,
      ).toEqual([]);
    }
  });
});
