import { type LicenseFact, NO_LICENSE, type RepoPath } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { ReaderInputError } from "./continuation.js";
import { createMemoryIndex } from "./memory-index.js";
import type { MountContext } from "./mount.js";
import type { Reader } from "./reader.js";
import { embedder, findIn, labelOf, mountOf, readerOver } from "./testing/pack.js";
import { type SearchedFile, searchedPack } from "./testing/searched-pack.js";

// What a mount does not serve, asked for in every way the reader has: what a restrictive license
// keeps at its source (ADR-0026) and a private or a verified repository does not (ADR-0062),
// and what lies outside the folder that is mounted. A way that did not ask would pass the text
// on by itself, whatever the others hold back.

const RESERVED: LicenseFact = {
  kind: "restrictive",
  name: "All rights reserved",
  source: "LICENSE" as RepoPath,
};

/** A text of each kind an answer is made of: a heading, a sentence, a table and a code block. */
const TEXT = `# The lodge

## Sign of three taps

A member's handshake is three taps.

| Sign | Meaning |
|---|---|
| three taps | a member |

\`\`\`sh
knock "three taps"
\`\`\`
`;
const WITHHELD = "three taps";

const FILES: readonly SearchedFile[] = [
  { path: "docs/lodge.md", kind: "markdown", title: "The lodge", body: TEXT },
  {
    path: "skills/greet/SKILL.md",
    kind: "skill",
    name: "greet",
    description: "Greets a member.",
    body: `---\nname: greet\ndescription: Greets a member.\n---\n${TEXT}`,
  },
  { path: "skills/greet/lodge.md", kind: "markdown", skillDir: "skills/greet", body: TEXT },
];
const pack = searchedPack(FILES);

/** The reader over the pack, every file of it under one license unless its skill has another. */
const readerUnder = (license: LicenseFact, skill = license): Reader<MountContext> =>
  readerOver(
    createMemoryIndex({
      ...pack,
      index: {
        ...pack.index,
        license,
        entries: pack.index.entries.map((entry) => ({
          ...entry,
          digest: "d".repeat(64),
          servedSize: entry.size,
          ...(entry.kind === "skill"
            ? {
                listed: true,
                licenseKind: skill.kind,
                frontMatter: { metadata: {}, warnings: [], licenseFact: skill },
              }
            : {}),
        })),
      },
    }),
  );

const ADDRESS = "/gh/acme/lodge";
const uri = (path: string): string => `skill://gh/acme/lodge/${path}`;

type Read = (reader: Reader<MountContext>, mount: MountContext) => Promise<unknown>;

/** Each way to read, and what of the answer is the text's own, or says that it is had here. */
const READS: readonly (readonly [what: string, read: Read, tells: string])[] = [
  ["a document", (r, m) => r.file(m, { path: "docs/lodge.md" }), WITHHELD],
  ["the outline of a document", (r, m) => r.browse(m, { path: "docs/lodge.md" }, 0), WITHHELD],
  [
    "the sections of a document a search names",
    (r, m) => r.find(m, { query: "handshake" }, 0),
    WITHHELD,
  ],
  ["the tables of a document", (r, m) => r.rows(m, { path: "docs/lodge.md" }), WITHHELD],
  ["the tables of a folder", (r, m) => r.rows(m, { path: "docs" }), WITHHELD],
  ["the code blocks of a document", (r, m) => r.code(m, { path: "docs/lodge.md" }), WITHHELD],
  ["the bytes of a document", (r, m) => r.rawFile(m, "docs/lodge.md"), '"served"'],
  ["a skill", (r, m) => r.skill(m, "skills/greet/SKILL.md", 0), WITHHELD],
  ["a file of a skill", (r, m) => r.file(m, { path: "skills/greet/lodge.md" }), WITHHELD],
  ["the bytes of a file of a skill", (r, m) => r.rawFile(m, "skills/greet/lodge.md"), '"served"'],
  ["the listing of the skills extension", (r, m) => r.listSkills(m, {}, 0), "sha256:"],
  ["a skill by its URI", (r, m) => r.getSkill(m, uri("skills/greet/SKILL.md"), 0), "sha256:"],
  [
    "the document of a skill by its URI",
    (r, m) => r.readResource(m, uri("skills/greet/SKILL.md"), 0),
    WITHHELD,
  ],
  [
    "a file of a skill by its URI",
    (r, m) => r.readResource(m, uri("skills/greet/lodge.md"), 0),
    WITHHELD,
  ],
  [
    "the folder of a skill by its URI",
    (r, m) => r.readDirectory(m, uri("skills/greet"), 0),
    uri(""),
  ],
];

describe("a mount of one folder", () => {
  it.each(READS)(
    "holds none of %s that lies outside it, open as its license is",
    async (_what, read, tells) => {
      const elsewhere = mountOf(`${ADDRESS}/elsewhere`);
      // Some ways refuse the path and some find nothing: neither passes a word of it on.
      const answer = await read(readerUnder(NO_LICENSE), elsewhere).catch((error: unknown) => {
        expect(error).toBeInstanceOf(ReaderInputError);
        return "refused";
      });
      expect(JSON.stringify(answer)).not.toContain(tells);
    },
  );
});

describe("what a restrictive license keeps at its source (ADR-0026)", () => {
  it.each(READS)(
    "is %s: a public repository nobody vouched for passes none of it on",
    async (_what, read, tells) => {
      const said = async (license: LicenseFact, mount: Partial<MountContext>): Promise<string> =>
        JSON.stringify(await read(readerUnder(license), mountOf(ADDRESS, mount)));
      expect(await said(RESERVED, { verified: false, visibility: "public" })).not.toContain(tells);
      // The same read of a repository somebody vouched for, of a private one, whose readers have
      // it at the host already (ADR-0062), and of one that says nothing of a license.
      expect(await said(RESERVED, { verified: true, visibility: "public" })).toContain(tells);
      expect(await said(RESERVED, { verified: false, visibility: "private" })).toContain(tells);
      expect(await said(NO_LICENSE, { verified: false, visibility: "public" })).toContain(tells);
    },
  );

  it("is kept by the license of the place a file stands in, not by the repository's", async () => {
    const OPEN: LicenseFact = { kind: "permissive", name: "MIT", source: "LICENSE" as RepoPath };
    const mount = mountOf(ADDRESS, { verified: false });
    const said = async (reader: Reader<MountContext>, path: string): Promise<string> =>
      JSON.stringify(await reader.file(mount, { path }));
    // A skill that keeps its content in a repository that passes its own on, and the reverse.
    const kept = readerUnder(OPEN, RESERVED);
    expect(await said(kept, "skills/greet/lodge.md")).not.toContain(WITHHELD);
    expect(await said(kept, "docs/lodge.md")).toContain(WITHHELD);
    const open = readerUnder(RESERVED, OPEN);
    expect(await said(open, "skills/greet/lodge.md")).toContain(WITHHELD);
    expect(await said(open, "docs/lodge.md")).not.toContain(WITHHELD);
  });

  it("is said where a listing or a search names it, with the license and nothing of the text", async () => {
    const reader = readerUnder(RESERVED);
    const mount = mountOf(ADDRESS, { verified: false });
    const marked = { license: RESERVED, describedOnly: true };
    expect(await reader.browse(mount, { path: "skills" }, 0)).toMatchObject({
      result: { entries: [marked] },
    });
    expect(await reader.find(mount, { query: "greets" }, 0)).toMatchObject({
      result: { items: [marked] },
    });
    expect(await reader.browse(mount, { path: "docs/lodge.md" }, 0)).toMatchObject({
      result: { outline: { unavailable: "described_only", license: RESERVED, headings: [] } },
    });
  });

  it("is not told of by how near it is to a query: a search judges a document by its text where the text is served", async () => {
    // Every text of the pack is as near the query as it can be, and says none of its words.
    const embedded = searchedPack(FILES.map((file) => ({ ...file, vector: [1, 0] as const })));
    const near = async (license: LicenseFact, mount: Partial<MountContext>) => {
      const reader = readerOver(
        createMemoryIndex({ ...embedded, index: { ...embedded.index, license } }),
        { embedder, scales: { near: 0.6, far: 0.45 } },
      );
      const found = await findIn(reader, mountOf(ADDRESS, mount), { query: "kraken" });
      return found.items.find((item) => labelOf(item) === "docs/lodge.md");
    };
    const served = { match: { strength: "close", by: ["meaning"], similarity: 1 } };
    expect(await near(NO_LICENSE, { verified: false })).toMatchObject(served);
    expect(await near(RESERVED, { verified: true })).toMatchObject(served);
    // It is found by its meaning all the same, and says nothing of it.
    const kept = await near(RESERVED, { verified: false });
    expect(kept).toMatchObject({ kind: "document", title: "The lodge" });
    expect(kept).not.toHaveProperty("match");
  });

  it("is looked up among the skills and manifests of an index once, however many paths are asked about", async () => {
    const asked = searchedPack([
      ...FILES,
      ...Array.from({ length: 12 }, (_, at) => ({
        path: `docs/page-${at}.md`,
        kind: "markdown" as const,
        body: "# A page\n\nHow the lodge is kept.\n",
      })),
    ]);
    let reads = 0;
    const entries = asked.index.entries.map((entry) => {
      const { frontMatter, ...rest } = entry;
      return entry.kind !== "skill"
        ? entry
        : {
            ...rest,
            get frontMatter() {
              reads += 1;
              return frontMatter;
            },
          };
    });
    const reader = readerOver(createMemoryIndex({ ...asked, index: { ...asked.index, entries } }));
    const readsOf = async (limit: number): Promise<number> => {
      const before = reads;
      const found = await findIn(reader, mountOf(ADDRESS), { query: "kept", limit });
      expect(found.items).toHaveLength(limit);
      return reads - before;
    };
    const one = await readsOf(1);
    expect(await readsOf(12)).toBeLessThanOrEqual(one);
  });
});
