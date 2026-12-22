import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { afterEach, describe, expect, it } from "vitest";
import { loadDocs, MIN_PART_LENGTH, NAV_FILE, REPOSITORY_ROOT } from "./docs.js";
import { type PackageDocsOptions, packageDocs, pagesNamedIn } from "./package-docs.js";

// A small repository to read the documentation from, written per test.
let root: string | undefined;

function repository(files: Readonly<Record<string, string>>): string {
  root = mkdtempSync(join(tmpdir(), "skillcdn-package-docs-"));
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

/** A sentence repeated until it is long enough to be a page of its own. */
const long = (sentence: string): string =>
  Array.from({ length: Math.ceil(MIN_PART_LENGTH / sentence.length) + 1 }, () => sentence).join(
    " ",
  );

// Three pages that link to one another: a guide, a page that stays whole, and a page that is
// split into a map and two sections.
const FILES = {
  [NAV_FILE]: JSON.stringify({
    sections: [
      { id: "guides", pages: [{ file: "docs/guide/use.md" }] },
      {
        id: "reference",
        pages: [
          { file: "docs/specs/format.md", slug: "format", title: "The format" },
          { file: "docs/specs/contract.md", slug: "contract", title: "The contract", split: true },
        ],
      },
    ],
  }),
  "docs/guide/use.md": ["# Use skills", "", "How a skill is used.", "", "## Connect", ""].join(
    "\n",
  ),
  "docs/specs/format.md": [
    "# Spec: the format",
    "",
    "How a repository is read. See [the limits](contract.md#limits), [the contract](contract.md)",
    "and [the guide](../guide/use.md#connect).",
    "",
    "## Rules",
    "",
    "Every rule.",
    "",
  ].join("\n"),
  "docs/specs/contract.md": [
    "# Spec: the contract",
    "",
    "What the contract says.",
    "",
    "## Endpoints",
    "",
    long("An endpoint answers a request."),
    "",
    "See [the limits](#limits), [the rules](format.md#rules) and [the guide](../guide/use.md).",
    "",
    "## Limits",
    "",
    long("A limit holds for a client."),
    "",
  ].join("\n"),
};

const OPTIONS: PackageDocsOptions = {
  name: "@example/reader",
  version: "1.2.3",
  pages: ["format", "contract"],
  origin: "https://docs.example",
  pack: "https://docs.example/gh/example/docs@@example/reader@1.2.3:",
};

describe("pagesNamedIn", () => {
  it("finds the pages a README names in code spans, once each, in its order", () => {
    const readme = [
      "Carried in `docs/`: `docs/rest-api.md` (the API) and `docs/addresses.md`. Start from",
      "`docs/README.md`; again `docs/rest-api.md`. Not a page: [format](docs/format.md),",
      "`docs/specs/format.md`, `src/docs/types.md`.",
    ].join("\n");
    expect(pagesNamedIn(readme)).toEqual(["rest-api", "addresses"]);
    expect(pagesNamedIn("Nothing is carried.")).toEqual([]);
  });
});

describe("packageDocs", () => {
  it("carries a page as it is published: whole, or as a map and a file for each section", () => {
    const files = packageDocs(loadDocs(repository(FILES)), OPTIONS);
    expect([...files.keys()].sort()).toEqual([
      "README.md",
      "contract.md",
      "contract/endpoints.md",
      "contract/limits.md",
      "format.md",
    ]);
    expect(files.get("format.md")).toContain("## Rules");
    // The map names each section's file and leaves its text to it.
    const map = files.get("contract.md") ?? "";
    const endpoints = files.get("contract/endpoints.md") ?? "";
    expect(map).toContain("- [Endpoints](contract/endpoints.md): An endpoint answers a request.");
    expect(map).toContain("- [Limits](contract/limits.md): A limit holds for a client.");
    expect(endpoints.startsWith("# The contract: Endpoints\n")).toBe(true);
    expect(endpoints.length).toBeGreaterThan(MIN_PART_LENGTH);
    expect(map.length).toBeLessThan(endpoints.length);
  });

  it("leads a link between two carried pages to the file, and any other to the site", () => {
    const files = packageDocs(loadDocs(repository(FILES)), OPTIONS);
    // From a page at the top of docs/ to a section of another, and to that page's map.
    expect(files.get("format.md")).toContain("[the limits](contract/limits.md)");
    expect(files.get("format.md")).toContain("[the contract](contract.md)");
    // From a section, a directory down, to its sibling and up to another page.
    const endpoints = files.get("contract/endpoints.md") ?? "";
    expect(endpoints).toContain("[the limits](limits.md)");
    expect(endpoints).toContain("[the rules](../format.md#rules)");
    // A page the package does not carry is read on the site, as Markdown.
    expect(files.get("format.md")).toContain(
      "[the guide](https://docs.example/docs/use.md#connect)",
    );
    expect(endpoints).toContain("[the guide](https://docs.example/docs/use.md)");
    for (const [file, text] of files) {
      expect(text, file).not.toContain(".invalid");
    }
  });

  it("carries a page alone with its links to the pages left out leading to the site", () => {
    const files = packageDocs(loadDocs(repository(FILES)), { ...OPTIONS, pages: ["format"] });
    expect([...files.keys()].sort()).toEqual(["README.md", "format.md"]);
    expect(files.get("format.md")).toContain(
      "[the limits](https://docs.example/docs/contract/limits.md)",
    );
  });

  it("opens with an index that says what each file is and how long", () => {
    const files = packageDocs(loadDocs(repository(FILES)), OPTIONS);
    const index = files.get("README.md") ?? "";
    expect(index.startsWith("# The documentation of @example/reader 1.2.3\n")).toBe(true);
    expect(index).toContain("- [The format](format.md): How a repository is read.");
    expect(index).toContain("  One file, 1 KB.");
    expect(index).toContain("- [The contract](contract.md): What the contract says.");
    expect(index).toMatch(/A map of 1 KB: .* Its 2 sections are files under `contract\/`, \d+ KB/);
    expect(index).toContain("  - [Endpoints](contract/endpoints.md), ");
    expect(index).toContain("  - [Limits](contract/limits.md), ");
    // Where the rest is: the pack of this version, and the command that searches it.
    expect(index).toContain("`https://docs.example/gh/example/docs@@example/reader@1.2.3:`");
    expect(index).toContain("find gh/example/docs@@example/reader@1.2.3: <words>`");
  });

  it("refuses a page the documentation does not publish, naming it", () => {
    const docs = loadDocs(repository(FILES));
    expect(() =>
      packageDocs(docs, { ...OPTIONS, pages: ["format", "tools", "use/connect"] }),
    ).toThrow(
      "@example/reader names docs/tools.md, docs/use/connect.md, and the documentation has no such page",
    );
  });
});

// The script a package's prepack and postpack run, in a directory that stands for a package.
describe("scripts/package-documentation.mjs", () => {
  const script = join(REPOSITORY_ROOT, "apps", "web", "scripts", "package-documentation.mjs");
  const run = (directory: string, action: string) =>
    spawnSync(process.execPath, [script, action], { cwd: directory, encoding: "utf8" });

  it("writes the pages a README names beside it, and takes them out again", () => {
    const directory = repository({
      "package.json": JSON.stringify({ name: "@example/reader", version: "1.2.3" }),
      "README.md": "Carries `docs/addresses.md`.\n",
      "docs/stale.md": "Left by a pack that was interrupted.\n",
    });
    const copied = run(directory, "copy");
    expect(copied.stderr).toBe("");
    expect(copied.status).toBe(0);
    expect(readdirSync(join(directory, "docs")).sort()).toEqual(["README.md", "addresses.md"]);
    const page = readFileSync(join(directory, "docs", "addresses.md"), "utf8");
    expect(page.startsWith("# ")).toBe(true);
    expect(page).not.toContain(".invalid");
    expect(readFileSync(join(directory, "docs", "README.md"), "utf8")).toContain(
      "gh/skillcdn/skillcdn@@example/reader@1.2.3:",
    );
    expect(run(directory, "remove").status).toBe(0);
    expect(existsSync(join(directory, "docs"))).toBe(false);
  }, 60_000);

  it("fails where the README names no page, or one the documentation does not publish", () => {
    const none = run(
      repository({
        "package.json": JSON.stringify({ name: "@example/reader", version: "1.2.3" }),
        "README.md": "Carries nothing.\n",
      }),
      "copy",
    );
    expect(none.status).toBe(1);
    expect(none.stderr).toContain("the README of @example/reader names no page it carries");
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
    const unknown = run(
      repository({
        "package.json": JSON.stringify({ name: "@example/reader", version: "1.2.3" }),
        "README.md": "Carries `docs/no-such-page.md`.\n",
      }),
      "copy",
    );
    expect(unknown.status).toBe(1);
    expect(unknown.stderr).toContain(
      "docs/no-such-page.md, and the documentation has no such page",
    );
    expect(existsSync(join(root ?? "", "docs"))).toBe(false);
  }, 60_000);

  // The root of a checkout has a package.json and a README.md too, and its docs/ is not a copy.
  it("refuses a directory whose docs/ is the documentation itself, and takes nothing out", () => {
    const directory = repository({
      "package.json": JSON.stringify({ name: "example", version: "1.2.3" }),
      "README.md": "Carries `docs/format.md`.\n",
      [NAV_FILE]: JSON.stringify({ sections: [] }),
      "docs/specs/format.md": "# The format\n",
    });
    for (const action of ["remove", "copy"]) {
      const ran = run(directory, action);
      expect(ran.stderr, action).toContain("holds the documentation itself");
      expect(ran.status, action).toBe(64);
      expect(existsSync(join(directory, "docs", "specs", "format.md")), action).toBe(true);
      expect(existsSync(join(directory, NAV_FILE)), action).toBe(true);
    }
  }, 60_000);
});

/** A page's Markdown without its code, where a link is an example and leads nowhere. */
const prose = (text: string): string =>
  text.replace(/^( *)(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n\1\2[^\n]*$/gm, "").replace(/`[^`\n]*`/g, "");

// The packages of this repository: a README is what says which pages its package carries, so
// what it names must be published, and the package must be packed with them.
describe("the published packages", () => {
  const packages = readdirSync(join(REPOSITORY_ROOT, "packages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(REPOSITORY_ROOT, "packages", entry.name))
    .map((directory) => ({
      manifest: JSON.parse(readFileSync(join(directory, "package.json"), "utf8")) as {
        readonly name: string;
        readonly version: string;
        readonly private?: boolean;
        readonly files?: readonly string[];
        readonly scripts?: Readonly<Record<string, string>>;
      },
      readme: readFileSync(join(directory, "README.md"), "utf8"),
    }))
    .filter(({ manifest }) => manifest.private !== true);

  // Reads the documentation of the repository whole, as the build does: seconds on a slow machine.
  it("carry the pages their READMEs name, and name none they are not packed with", () => {
    const docs = loadDocs(REPOSITORY_ROOT);
    const carrying: string[] = [];
    for (const { manifest, readme } of packages) {
      const pages = pagesNamedIn(readme);
      const packs = (script: string, action: string): boolean =>
        (manifest.scripts?.[script] ?? "").includes(`package-documentation.mjs ${action}`);
      const packed = packs("prepack", "copy");
      expect(packed, `${manifest.name}: prepack`).toBe(pages.length > 0);
      expect(packs("postpack", "remove"), `${manifest.name}: postpack`).toBe(packed);
      expect(manifest.files?.includes("docs") ?? false, `${manifest.name}: files`).toBe(packed);
      if (!packed) continue;
      carrying.push(manifest.name);
      const files = packageDocs(docs, {
        name: manifest.name,
        version: manifest.version,
        pages,
        origin: "https://docs.example",
        pack: "https://docs.example/pack",
      });
      // Every file the README names is one of them, and so is the index it starts from.
      expect(readme, manifest.name).toContain("`docs/README.md`");
      for (const page of pages) {
        expect(files.has(`${page}.md`), `${manifest.name}: docs/${page}.md`).toBe(true);
      }
      // No link of a carried file leads to a file the package lacks.
      for (const [file, text] of files) {
        for (const [, target] of prose(text).matchAll(
          /\]\((?!https?:|#|mailto:)([^)#\s]+)(?:#[^)\s]*)?\)/g,
        )) {
          const path = join(dirname(file), target ?? "").replaceAll("\\", "/");
          expect(files.has(path), `${manifest.name}: ${file} links to ${target}`).toBe(true);
        }
      }
    }
    expect(carrying.length).toBeGreaterThan(0);
  }, 30_000);
});
