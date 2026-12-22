import { createHash } from "node:crypto";
import type { RepoPath, SnapshotIndex } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { createMemoryIndex } from "./memory-index.js";
import { blobsOf, entryOf, indexOf, mountOf, readerOver, ready } from "./testing/pack.js";

// The document a skill is served as names no commit (ADR-0117). An index written while it did
// digested the line with the commit, and is read so until it is rebuilt: what a host reads is
// what the listing digested, under either version of the reading rules.

const COMMIT = "c".repeat(40);
const SKILL = "---\nname: write\ndescription: Writes.\n---\nWrite it.\n";
const URI = "skill://gh/acme/skills/skills/write/SKILL.md";
const BLOB_URL = `https://api.github.com/repos/acme/skills/git/blobs/${"f".repeat(40)}`;
const OMITTED = {
  path: "skills/write/data/fonts.json",
  size: 5_000_000,
  sourceUrl: BLOB_URL,
  accept: "application/vnd.github.raw+json",
};

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

const documentWith = (line: string): string =>
  `---\nname: "write"\ndescription: "Writes."\n---\n${line}\n` +
  `> Not included, over this server's file size limit: \`${OMITTED.path}\` (${OMITTED.size} bytes); fetch it from ${BLOB_URL} with the header \`Accept: ${OMITTED.accept}\`\n\n` +
  "--- instructions ---\nWrite it.\n";

/** The index a version of the reading rules wrote, which digested `document` for the skill. */
const indexedBy = (version: number, document: string): SnapshotIndex =>
  indexOf(
    [
      entryOf({
        kind: "skill",
        path: "skills/write/SKILL.md",
        size: SKILL.length,
        blobSha: "s",
        skillDir: "skills/write",
        name: "write",
        description: "Writes.",
        frontMatter: { metadata: {}, warnings: [], omitted: [OMITTED] },
        listed: true,
        digest: sha256(document),
        servedSize: document.length,
      }),
    ],
    version,
  );

const mount = mountOf("/gh/acme/skills", {
  commit: COMMIT,
  sourceUrl: (path: RepoPath) => `https://host.example/blob/${COMMIT}/${path}`,
  rawUrl: (path: RepoPath) => `https://host.example/raw/${COMMIT}/${path}`,
});

const readerOf = (index: SnapshotIndex) =>
  readerOver(createMemoryIndex({ index, blobs: blobsOf({ s: SKILL }) }));

async function served(index: SnapshotIndex): Promise<{ text: string; digest: string }> {
  const { resource } = ready(await readerOf(index).readResource(mount, URI, 0));
  if (resource?.text === undefined) {
    throw new Error("the skill must be served");
  }
  return { text: resource.text, digest: resource.digest };
}

describe("the document a skill is served as", () => {
  it("names no commit, so that the same skill is the same bytes in every commit", async () => {
    const document = documentWith("> Assembled by SkillCDN from `skills/write/SKILL.md`.");
    const { text, digest } = await served(indexedBy(20, document));
    expect(text).toBe(document);
    expect(digest).toBe(`sha256:${sha256(text)}`);
    expect(text).not.toContain(COMMIT);
  });

  it("is read from an index of the older rules as that index digested it, with the commit", async () => {
    const document = documentWith(
      `> Assembled by SkillCDN from \`skills/write/SKILL.md\` at commit \`${COMMIT}\`.`,
    );
    const { text, digest } = await served(indexedBy(19, document));
    expect(text).toBe(document);
    expect(digest).toBe(`sha256:${sha256(text)}`);
  });

  it("names a file left out of a skill in the commit read, where a tool sends its reader", async () => {
    const reader = readerOf(
      indexedBy(20, documentWith("> Assembled by SkillCDN from `skills/write/SKILL.md`.")),
    );
    const { lookup } = ready(await reader.skill(mount, "skills/write/SKILL.md", 0));
    if (lookup.kind !== "found") {
      throw new Error("the skill must load");
    }
    expect(lookup.skill.oversized).toEqual([
      {
        path: OMITTED.path,
        size: OMITTED.size,
        sourceUrl: `https://host.example/raw/${COMMIT}/${OMITTED.path}`,
      },
    ]);
  });
});
