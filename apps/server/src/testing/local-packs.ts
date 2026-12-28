import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type Database, saveRepository } from "@skillcdn/db";
import { packTar } from "@skillcdn/indexer";

// Test support: packs of a deployment's own directory (ADR-0071), as files to be written there
// or published to it (ADR-0173).

export type Files = Readonly<Record<string, string | Uint8Array>>;

export const bytesOf = (body: string | Uint8Array): Uint8Array =>
  typeof body === "string" ? new TextEncoder().encode(body) : body;

const manifest = (title: string, readers: string): string =>
  `---\nname: ${title}\ndescription: ${title}, as a pack of documents for ${readers}.\ndocuments:\n  - docs\nlicense: MIT\n---\n`;

/** A pack of documents with one chapter, `docs/crossing.md`, that says `sentence`. */
export const packFiles = (
  title: string,
  sentence = "The ford below the mill is passable until the first rain.",
): Files => ({
  "SKILLCDN.md": manifest(title, "the people of the valley"),
  "docs/README.md": `# ${title}\n\n- crossing.md\n`,
  "docs/crossing.md": `# The crossing\n\n${sentence}\n`,
});

/** A pack with one chapter, `docs/tides.md`, and the original it was made from (ADR-0076). */
export const packWithOriginal = (title: string, sentence: string, more: Files = {}): Files => ({
  "SKILLCDN.md": manifest(title, "the harbour's agents"),
  "docs/README.md": `# ${title}\n\n- tides.md\n`,
  "docs/tides.md": `---\ntitle: Tides\nsource: sources/tides.pdf\n---\n# Tides\n\n${sentence}\n`,
  "docs/sources/tides.pdf": "%PDF-1.7 pretend",
  ...more,
});

/**
 * A pack of the directory as a request for it writes it down, without the directory being
 * asked: a row under these names, public, with the name that leads to it.
 */
export const writtenDown = (database: Database, owner: string, name: string, now = new Date()) =>
  saveRepository(
    database,
    { host: "local", owner, repo: name },
    {
      hostRepoId: `${owner}/${name}`,
      owner: { hostAccountId: owner, login: owner, kind: "organization" },
      name,
      defaultBranch: "working",
      description: undefined,
      visibility: "public",
    },
    now,
  );

/** Writes a pack into the directory `root`, at its owner and name. */
export function writePack(root: string, owner: string, name: string, files: Files): void {
  for (const [path, body] of Object.entries(files)) {
    const file = join(root, owner, name, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
  }
}

/** The files as a tar archive, as a publish sends them, every file at the same time. */
export async function tarOf(
  files: Files,
  mtimeMs = Date.parse("2026-05-01T00:00:00Z"),
): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  const entries = Object.entries(files).map(([path, body]) => {
    const bytes = bytesOf(body);
    return {
      path,
      size: bytes.byteLength,
      mtimeMs,
      read: async function* () {
        yield bytes;
      },
    };
  });
  for await (const chunk of packTar(entries)) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
