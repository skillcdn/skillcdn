import { describe, expect, it } from "vitest";
import { createMemoryIndex } from "./memory-index.js";
import { blobsOf, entryOf, indexOf, mountOf, readerOver, ready } from "./testing/pack.js";

// How a skill longer than a page is read (specs/tools.md, "load_skill"): where a page may end is
// the core's (context-page.test.ts), how much a page takes and what it says of the rest is here.

/** Paragraphs in a script of three bytes a character, so that a bound in characters shows. */
const paragraphs = (name: string, count: number): string =>
  Array.from({ length: count }, (_, at) => `${name} ${at} ${"가".repeat(120)}.`).join("\n\n");

const RULES = paragraphs("rule", 20);
const BODY = paragraphs("step", 60);
const SHARED = paragraphs("shared", 40);

const PATH = "skills/write/SKILL.md";
const reader = readerOver(
  createMemoryIndex({
    index: indexOf([
      entryOf({ kind: "manifest", path: "SKILLCDN.md", blobSha: "rules", searchable: false }),
      entryOf({
        kind: "skill",
        path: PATH,
        blobSha: "skill",
        skillDir: "skills/write",
        name: "write",
        description: "Writes.",
        frontMatter: { metadata: {}, warnings: [], include: ["shared.md"] },
        listed: true,
      }),
      entryOf({ path: "shared.md", blobSha: "shared" }),
    ]),
    blobs: blobsOf({
      rules: `---\ntitle: Pack\n---\n${RULES}\n`,
      skill: `---\nname: write\ndescription: Writes.\n---\n${BODY}\n`,
      shared: SHARED,
    }),
  }),
);
const mount = mountOf("/gh/acme/skills");

async function pageAt(cursor: string | undefined) {
  const { lookup } = ready(await reader.skill(mount, PATH, 0, cursor));
  if (lookup.kind !== "found") throw new Error(`no skill: ${lookup.kind}`);
  const { ruleChain = [], body, included, ...page } = lookup.skill;
  const rules = ruleChain.map((rule) => rule.body).join("");
  const shared = included.map((file) => file.content ?? "").join("");
  return { ...page, rules, body, shared };
}

describe("a skill longer than a page", () => {
  it("comes in pages of at most 16 KiB of its rules, body and included files, each saying how many follow", async () => {
    const pages = [await pageAt(undefined)];
    while (pages.at(-1)?.nextCursor !== undefined && pages.length < 20) {
      pages.push(await pageAt(pages.at(-1)?.nextCursor));
    }

    const read = { rules: "", body: "", shared: "" };
    for (const page of pages) {
      const bytes = Buffer.byteLength(page.rules + page.body + page.shared);
      expect(bytes).toBeLessThanOrEqual(16_384);
      read.rules += page.rules;
      read.body += page.body;
      read.shared += page.shared;
    }
    expect({ ...read, body: read.body.trim() }).toEqual({
      rules: RULES,
      body: BODY,
      shared: SHARED,
    });
    // About 45 KiB: no page is left half empty either.
    expect(pages.map((page) => page.pagesLeft)).toEqual([2, 1, 0]);
    expect(pages.map((page) => page.complete)).toEqual([false, false, true]);
  });
});
