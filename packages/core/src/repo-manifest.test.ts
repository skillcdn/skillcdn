import { describe, expect, it } from "vitest";
import { MAX_IMAGE_URL_LENGTH } from "./image-source.js";
import {
  MAX_DOCUMENT_DIRECTORIES,
  MAX_EXCLUDED_PATHS,
  MAX_LISTING_URL_LENGTH,
  MAX_LISTINGS,
  MAX_REPO_DESCRIPTION_LENGTH,
  MAX_REPO_MANIFEST_LENGTH,
  MAX_REPO_NAME_LENGTH,
  parseRepoManifest,
  type RepoManifestErrorCode,
} from "./repo-manifest.js";

const FULL = [
  "---",
  "name: Acme playbooks",
  "description: The playbooks every Acme team runs. Use them for incidents and releases.",
  "documents:",
  "  - docs",
  "  - handbook/",
  "license: MIT",
  "metadata:",
  "  author: acme",
  "---",
  "# Rules for every skill",
  "",
  "- Ask first.",
  "",
].join("\n");

/** A manifest with these lines beside its description. */
const withFields = (...lines: string[]): string =>
  ["---", "description: D.", ...lines, "---", ""].join("\n");

function parsed(text: string) {
  const result = parseRepoManifest(text);
  if (!result.ok) {
    throw new Error(`expected the manifest to parse, got ${result.error.code}`);
  }
  return result.value;
}

function errorCode(text: string): RepoManifestErrorCode | undefined {
  const result = parseRepoManifest(text);
  return result.ok ? undefined : result.error.code;
}

describe("parseRepoManifest", () => {
  it("reads the fields and the body", () => {
    const { manifest, warnings } = parsed(FULL);
    expect(manifest.name).toBe("Acme playbooks");
    expect(manifest.description).toBe(
      "The playbooks every Acme team runs. Use them for incidents and releases.",
    );
    expect(manifest.documents).toEqual(["docs", "handbook"]);
    expect(manifest.license).toBe("MIT");
    expect(manifest.metadata).toEqual({ author: "acme" });
    expect(manifest.body).toBe("# Rules for every skill\n\n- Ask first.\n");
    expect(warnings).toEqual([]);
  });

  it.each([
    ["nothing", [], { meaning: true, hub: true }],
    ["meaning: true", ["search:", "  meaning: true"], { meaning: true, hub: true }],
    ["meaning: false", ["search:", "  meaning: false"], { meaning: false, hub: true }],
    ["hub: false", ["search:", "  hub: false"], { meaning: true, hub: false }],
    ["both false", ["search:", "  hub: false", "  meaning: false"], { meaning: false, hub: false }],
  ])(
    "searches by meaning, and across every pack, unless told not to (ADR-0070): %s",
    (_, lines, search) => {
      const { manifest, warnings } = parsed(withFields(...lines));
      expect(manifest.search).toEqual(search);
      expect(warnings).toEqual([]);
    },
  );

  it.each(["search: off", "search:\n  meaning: maybe", "search:\n  hub: never"])(
    "reports a search field it cannot read, and searches as if it was not there: %j",
    (line) => {
      const { manifest, warnings } = parsed(withFields(line));
      expect(manifest.search).toEqual({ meaning: true, hub: true });
      expect(warnings.map((warning) => warning.code)).toEqual(["ignored_field"]);
    },
  );

  it("needs only a description", () => {
    const { manifest } = parsed("---\ndescription: Playbooks.\n---\n");
    expect(manifest.name).toBeUndefined();
    expect(manifest.image).toBeUndefined();
    expect(manifest.documents).toEqual(["docs"]);
    expect(manifest.exclude).toEqual([]);
    expect(manifest.language).toBeUndefined();
    expect(manifest.translations).toEqual({});
    expect(manifest.body).toBe("");
  });

  it("reads the language and the translations", () => {
    const { manifest, warnings } = parsed(
      [
        "---",
        "name: Acme playbooks",
        "description: The playbooks every Acme team runs.",
        "language: en",
        "translations:",
        "  ko:",
        "    name: Acme 플레이북",
        "    description: Acme의 모든 팀이 쓰는 플레이북입니다.",
        "  ja:",
        "    name: Acme プレイブック",
        "---",
      ].join("\n"),
    );
    expect(warnings).toEqual([]);
    expect(manifest.language).toBe("en");
    expect(manifest.translations).toEqual({
      ko: { name: "Acme 플레이북", description: "Acme의 모든 팀이 쓰는 플레이북입니다." },
      ja: { name: "Acme プレイブック", description: undefined },
    });
  });

  it("ignores a language that is not a tag and translations that translate nothing", () => {
    const { manifest, warnings } = parsed(
      [
        "---",
        "description: D.",
        "language: Korean",
        "translations:",
        "  ko:",
        "    name: |",
        "      two",
        "      lines",
        "  en-US-x-private-long-subtag: {name: x}",
        "---",
      ].join("\n"),
    );
    expect(manifest.language).toBeUndefined();
    expect(manifest.translations).toEqual({});
    expect(warnings.map((warning) => warning.message)).toEqual([
      '"language" is ignored: expected a language tag such as "en" or "pt-BR"',
      '2 "translations" entries are ignored: expected at most 32 language tags such as "ko", each mapping to translated fields',
    ]);
  });

  it("reads the picture as a path relative to the manifest or as an https URL", () => {
    const image = (value: string) => parsed(withFields(`image: ${value}`));
    expect(image("assets/banner.png").manifest.image).toEqual({
      kind: "path",
      path: "assets/banner.png",
    });
    expect(image("./banner.webp").manifest.image).toEqual({
      kind: "path",
      path: "banner.webp",
    });
    expect(image("https://example.com/banner.png?v=2").manifest.image).toEqual({
      kind: "url",
      url: "https://example.com/banner.png?v=2",
    });
    const longest = "https://example.com/".padEnd(MAX_IMAGE_URL_LENGTH, "a");
    expect(image(longest).manifest.image).toEqual({ kind: "url", url: longest });
    expect(image(`${longest}a`).manifest.image).toBeUndefined();
    expect(image("assets/banner.png").warnings).toEqual([]);
  });

  it.each([
    "http://example.com/banner.png",
    "../banner.png",
    "/banner.png",
    "data:image/png;base64,AAAA",
    "'https://example.com/a b.png'",
    // What a browser would read as another host than the one the eye does.
    "https://example.com@evil.example/banner.png",
    "'https://example.com\\@evil.example/banner.png'",
    "''",
    "[a, b]",
  ])("ignores a picture written as %s and says so", (value) => {
    const { manifest, warnings } = parsed(withFields(`image: ${value}`));
    expect(manifest.image).toBeUndefined();
    expect(warnings.map((warning) => warning.code)).toEqual(["ignored_field"]);
    expect(warnings[0]?.message).toContain('"image" is ignored');
  });

  it("reads the page an agent starts at as a path relative to the manifest (ADR-0119)", () => {
    expect(parsed("---\ndescription: D.\n---\n").manifest.start).toBeUndefined();
    for (const [written, read] of [
      ["docs/pack/finding-a-skill.md", "docs/pack/finding-a-skill.md"],
      ["./START.md", "START.md"],
      ['"guide/start here.md"', "guide/start here.md"],
    ]) {
      const { manifest, warnings } = parsed(withFields(`start: ${written}`));
      expect(manifest.start).toBe(read);
      expect(warnings).toEqual([]);
    }
  });

  it.each([
    "../outside.md",
    "/docs/start.md/../../x",
    "https://example.com/start.md",
    ".",
    "''",
    "[a.md, b.md]",
  ])("ignores a start page written as %s and says so", (value) => {
    const { manifest, warnings } = parsed(withFields(`start: ${value}`));
    expect(manifest.start).toBeUndefined();
    expect(warnings.map((warning) => warning.code)).toEqual(["ignored_field"]);
    expect(warnings[0]?.message).toContain('"start" is ignored');
  });

  describe("where a pack says it is listed (ADR-0209)", () => {
    const LISTED = "https://directory.example/connectors/acme-handbook";
    const ALSO = "https://apps.example:8443/listing?id=7&lang=en#install";
    /** A manifest whose `listings` holds these entries, each as YAML writes it. */
    const listing = (...entries: string[]) =>
      parsed(withFields("listings:", ...entries.map((entry) => `  - ${entry}`)));
    const WHAT_IS_EXPECTED = `expected at most ${MAX_LISTINGS} https URLs of at most ${MAX_LISTING_URL_LENGTH} characters, each written in ASCII with a host name and without a user or a password`;

    it("keeps the addresses as written, in their order and each once", () => {
      const { manifest, warnings } = listing(LISTED, ALSO, LISTED, `"${ALSO}"`);
      expect(manifest.listings).toEqual([LISTED, ALSO]);
      expect(warnings).toEqual([]);
      // Nothing is made of an address: neither its case nor a port a parser would leave out.
      const written = "https://Directory.Example:443/Connectors/acme%2Dhandbook";
      expect(listing(written).manifest.listings).toEqual([written]);
      // A number is a part of a name wherever it is not the last one.
      const numbered = "https://127.0.0.1.0x7f.acme7.example/connectors/7";
      expect(listing(numbered).manifest.listings).toEqual([numbered]);
    });

    it.each([
      ["nothing of it", []],
      ["an empty sequence", ["listings: []"]],
    ])("has none when the manifest says %s", (_, lines) => {
      const { manifest, warnings } = parsed(withFields(...lines));
      expect(manifest.listings).toEqual([]);
      expect(warnings).toEqual([]);
    });

    it("takes an address exactly as long as one may be, and no longer one", () => {
      const longest = "https://directory.example/".padEnd(MAX_LISTING_URL_LENGTH, "a");
      expect(listing(longest).manifest.listings).toEqual([longest]);
      const { manifest, warnings } = listing(`${longest}a`);
      expect(manifest.listings).toEqual([]);
      expect(warnings.map((warning) => warning.message)).toEqual([
        `1 "listings" entries are ignored: ${WHAT_IS_EXPECTED}`,
      ]);
    });

    it("keeps the first addresses up to the bound and says how many it left out", () => {
      const many = Array.from(
        { length: MAX_LISTINGS + 3 },
        (_, index) => `https://directory.example/connectors/acme-${index}`,
      );
      // An address written twice is one address: it takes no place and is no entry left out.
      const { manifest, warnings } = listing(many[0] ?? "", ...many);
      expect(manifest.listings).toEqual(many.slice(0, MAX_LISTINGS));
      expect(warnings).toEqual([
        { code: "ignored_field", message: `3 "listings" entries are ignored: ${WHAT_IS_EXPECTED}` },
      ]);
    });

    // A key with nothing after it is an empty text, as it is for every other key.
    it.each(["https://directory.example/connectors/acme", "{a: https://directory.example/x}", ""])(
      "ignores listings that are no sequence and says so: %j",
      (value) => {
        const { manifest, warnings } = parsed(withFields(`listings: ${value}`));
        expect(manifest.listings).toEqual([]);
        expect(warnings).toEqual([
          {
            code: "ignored_field",
            message: '"listings" is ignored: expected a sequence of https URLs',
          },
        ]);
      },
    );

    it.each([
      // Another scheme, or none.
      ["http", "http://directory.example/connectors/acme"],
      ["a scheme written in capitals", "HTTPS://directory.example/connectors/acme"],
      ["ftp", "ftp://directory.example/connectors/acme"],
      ["a script", "'javascript:alert(1)'"],
      ["data", "'data:text/html,listing'"],
      ["a file", "file:///etc/hosts"],
      ["no scheme", "directory.example/connectors/acme"],
      ["the scheme of the page", "//directory.example/connectors/acme"],
      ["a path alone", "/connectors/acme"],
      ["a path that climbs", "../../connectors/acme"],
      // No host, or what is not the name of one.
      ["no host", "'https://'"],
      ["a path where the host stands", "https:///connectors/acme"],
      ["one slash", "https:/directory.example/connectors/acme"],
      ["a host that ends in a dot", "https://directory.example./connectors/acme"],
      ["a host with an empty label", "https://directory..example/connectors/acme"],
      ["an address in brackets", "'https://[::1]/connectors/acme'"],
      ["a host that is percent-encoded", "https://%64irectory.example/connectors/acme"],
      [
        "a host with a letter of another script",
        `https://directory.ex${String.fromCodePoint(0x430)}mple/connectors/acme`,
      ],
      // An address in numbers, in each of the ways a browser reads one.
      ["an IPv4 address", "https://127.0.0.1/connectors/acme"],
      ["an IPv4 address with a port", "https://127.0.0.1:8443/connectors/acme"],
      ["an IPv4 address with parts left out", "https://127.1/connectors/acme"],
      ["an IPv4 address in one number", "https://2130706433/connectors/acme"],
      ["an IPv4 address in octal numbers", "https://0177.0.0.01/connectors/acme"],
      ["an IPv4 address in a hexadecimal number", "https://0x7f000001"],
      ["an IPv4 address in hexadecimal numbers", "https://0X7F.0.0.0x1/connectors/acme"],
      ["an IPv4 address that ends in no digit", "https://127.0.0.0x?q=acme"],
      ["a name that ends in a number", "https://directory.example.7/connectors/acme"],
      ["a port that is no number", "https://directory.example:port/connectors/acme"],
      ["a port past the last one", "https://directory.example:65536/connectors/acme"],
      // What a browser would read as another host than the one the eye does.
      ["a user", "https://directory.example@elsewhere.example/connectors/acme"],
      ["a user and a password", "https://x:y@directory.example/connectors/acme"],
      ["a user after a port", "https://directory.example:443@elsewhere.example/acme"],
      ["a backslash after the host", "'https://directory.example\\@elsewhere.example/acme'"],
      ["a backslash in the path", "'https://directory.example/connectors\\acme'"],
      // What is not written as an address is: spaces, control characters, other scripts.
      ["a space in the host", "'https://directory .example/connectors/acme'"],
      ["a space in the path", "'https://directory.example/connectors/acme handbook'"],
      ["a space before it", "' https://directory.example/connectors/acme'"],
      ["a space after it", "'https://directory.example/connectors/acme '"],
      ["a tab", '"https://directory.example/connectors/\\tacme"'],
      ["a line break", '"https://directory.example/connectors/\\nacme"'],
      ["a null character", '"https://directory.example/connectors/\\0acme"'],
      ["an escape character", '"https://directory.example/connectors/\\eacme"'],
      [
        "a character nobody sees",
        `https://directory.example/connectors/ac${String.fromCodePoint(0x200b)}me`,
      ],
      [
        "a mark that turns the direction",
        `https://directory.example/connectors/${String.fromCodePoint(0x202e)}emca`,
      ],
      [
        "a path in another script",
        `https://directory.example/connectors/${String.fromCodePoint(0xd578, 0xb4dc, 0xbd81)}`,
      ],
      // What is no text at all.
      ["an empty entry", "''"],
      ["a sequence", "[https://directory.example/a, https://directory.example/b]"],
      ["a mapping", "{url: https://directory.example/connectors/acme}"],
      ["a key with the address under it", "url: https://directory.example/connectors/acme"],
    ])("drops an entry that is %s, alone, and says so", (_, entry) => {
      const { manifest, warnings } = listing(LISTED, entry, ALSO);
      expect(manifest.listings).toEqual([LISTED, ALSO]);
      expect(warnings).toEqual([
        { code: "ignored_field", message: `1 "listings" entries are ignored: ${WHAT_IS_EXPECTED}` },
      ]);
    });

    it("reads a front matter that is nothing but hostile listings without throwing", () => {
      const nested = `${"[".repeat(12)}https://directory.example/a${"]".repeat(12)}`;
      const long = `https://directory.example/${"a".repeat(4000)}`;
      // Within the length, and no host name until its last character says so.
      const late = `https://${"a".repeat(MAX_LISTING_URL_LENGTH - 9)}!`;
      const { manifest, warnings } = listing(nested, long, late, `'${"\\".repeat(3000)}'`);
      expect(manifest.listings).toEqual([]);
      expect(warnings.map((warning) => warning.message)).toEqual([
        `4 "listings" entries are ignored: ${WHAT_IS_EXPECTED}`,
      ]);
    });
  });

  it("warns when the description is cut at a hash", () => {
    const { manifest, warnings } = parsed("---\ndescription: Playbooks # for teams\n---\n");
    expect(manifest.description).toBe("Playbooks");
    expect(warnings.map((warning) => warning.code)).toEqual(["commented_value"]);
  });

  it("serves docs unless told otherwise, and nothing when told so", () => {
    expect(parsed(withFields("documents: []")).manifest.documents).toEqual([]);
    expect(parsed(withFields("documents:")).manifest.documents).toEqual([]);
  });

  it("lets a dot stand for the manifest's own directory", () => {
    expect(parsed(withFields("documents: ['.', docs]")).manifest.documents).toEqual(["", "docs"]);
  });

  it("normalizes exact exclusion paths and allows excluding its own scope", () => {
    expect(
      parsed(withFields("exclude: [fixtures, fixtures/, .data/file.md, '.']")).manifest.exclude,
    ).toEqual(["fixtures", ".data/file.md", ""]);
    expect(parsed(withFields("exclude: []")).manifest.exclude).toEqual([]);
    const most = Array.from({ length: MAX_EXCLUDED_PATHS }, (_, i) => `file${i}`);
    expect(parsed(withFields(`exclude: [${most.join(",")}]`)).manifest.exclude).toEqual(most);
  });

  it.each([
    "fixtures",
    "null",
    "['']",
    "['../up']",
    "['/absolute']",
    "['C:/absolute']",
    "['a/../b']",
    "['a//b']",
    "['a//']",
    "['**/SKILL.md']",
    "['file?.md']",
    "['[abc]']",
    "['{one,two}']",
    "['!keep']",
    "[{path: x}]",
    "['a\\b']",
    `[${Array.from({ length: MAX_EXCLUDED_PATHS + 1 }, (_, i) => `file${i}`).join(",")}]`,
    `['${"a".repeat(1025)}']`,
    `['a${String.fromCodePoint(0x200b)}b']`,
  ])("fails closed instead of dropping invalid exclusions: %s", (value) => {
    expect(errorCode(withFields(`exclude: ${value}`))).toBe("invalid_exclude");
  });

  it("drops directories it cannot trust, and says so", () => {
    const { manifest, warnings } = parsed(
      withFields("documents: ['../up', '/abs', 'a/../b', docs, docs/, {a: b}]"),
    );
    expect(manifest.documents).toEqual(["docs"]);
    expect(warnings.map((warning) => warning.code)).toEqual(["ignored_directory"]);
    expect(warnings[0]?.message).toContain("4");
  });

  it("keeps at most the allowed number of directories", () => {
    const many = Array.from({ length: MAX_DOCUMENT_DIRECTORIES + 3 }, (_, i) => `  - d${i}`);
    const { manifest, warnings } = parsed(withFields(`documents:\n${many.join("\n")}`));
    expect(manifest.documents).toHaveLength(MAX_DOCUMENT_DIRECTORIES);
    expect(warnings.map((warning) => warning.code)).toEqual(["ignored_directory"]);
  });

  it("ignores a documents field that is not a sequence", () => {
    const { manifest, warnings } = parsed(withFields("documents: docs"));
    expect(manifest.documents).toEqual([]);
    expect(warnings.map((warning) => warning.code)).toEqual(["ignored_field"]);
  });

  it("takes a name, a description and a file that are exactly as long as they may be", () => {
    const name = "n".repeat(MAX_REPO_NAME_LENGTH);
    const description = "d".repeat(MAX_REPO_DESCRIPTION_LENGTH);
    const text = `---\nname: ${name}\ndescription: ${description}\n---\n`;
    const { manifest, warnings } = parsed(text.padEnd(MAX_REPO_MANIFEST_LENGTH, "x"));
    expect(manifest).toMatchObject({ name, description });
    expect(warnings).toEqual([]);
  });

  it("ignores a name that is too long or not one line", () => {
    const long = parsed(
      `---\nname: ${"n".repeat(MAX_REPO_NAME_LENGTH + 1)}\ndescription: D.\n---\n`,
    );
    expect(long.manifest.name).toBeUndefined();
    expect(long.warnings.map((warning) => warning.code)).toEqual(["ignored_field"]);
    const folded = parsed("---\nname: |\n  two\n  lines\ndescription: D.\n---\n");
    expect(folded.manifest.name).toBeUndefined();
  });

  it.each<[string, string, RepoManifestErrorCode]>([
    ["no front-matter", "# Just a document\n", "missing_front_matter"],
    ["unterminated front-matter", "---\ndescription: D.\n", "unterminated_front_matter"],
    ["invalid YAML", "---\ndescription: [\n---\n", "invalid_front_matter"],
    ["a sequence instead of a mapping", "---\n- a\n---\n", "invalid_front_matter"],
    ["no description", "---\nname: Acme\n---\n", "invalid_description"],
    [
      "a description that is too long",
      `---\ndescription: ${"d".repeat(MAX_REPO_DESCRIPTION_LENGTH + 1)}\n---\n`,
      "invalid_description",
    ],
    [
      "a description with an invisible character",
      `---\ndescription: Play${String.fromCodePoint(0x200b)}books.\n---\n`,
      "invalid_description",
    ],
    [
      "too much text",
      "---\ndescription: D.\n---\n".padEnd(MAX_REPO_MANIFEST_LENGTH + 1, "x"),
      "too_large",
    ],
  ])("cannot be read with %s", (_, text, code) => {
    expect(errorCode(text)).toBe(code);
  });
});
