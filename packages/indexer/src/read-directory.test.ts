import { rm, symlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { INDEX_LIMIT_DEFAULTS } from "./limits.js";
import { bytesOf, openWorkingTreeFile, readDirectory, readWorkingTree } from "./read-directory.js";
import { directoryOf, PNG, path } from "./testing/pack.js";

// A working tree read with the pictures and the originals a pack carries (ADR-0077): listed by a
// stand-in hash and read from disk when something asks for their bytes, never with the tree.

const pack = (): Promise<string> =>
  directoryOf({
    "SKILLCDN.md": "---\nname: Manual\ndescription: A manual.\ndocuments:\n  - docs\n---\n",
    "docs/ch3.md": "# Chapter 3\n\n![A figure](images/a.png)\n",
    "docs/images/a.png": PNG,
    "docs/sources/manual.pdf": "%PDF-1.7 not really",
    "skills/draw/SKILL.md": "---\nname: draw\ndescription: Draws.\n---\n# Draw\n",
    "skills/draw/assets/icon.png": PNG,
  });

describe("reading a working tree", () => {
  it("reads the text files with the tree, and lists the rest to be read when asked", async () => {
    const root = await pack();
    const { files } = await readWorkingTree(root, INDEX_LIMIT_DEFAULTS);
    const byPath = new Map(files.map((file) => [file.entry.path, file]));
    expect(byPath.get(path("docs/ch3.md"))?.bytes).toBeDefined();
    expect(byPath.get(path("SKILLCDN.md"))?.bytes).toBeDefined();
    const picture = byPath.get(path("docs/images/a.png"));
    if (picture === undefined) throw new Error("the picture was not listed");
    expect(picture.bytes).toBeUndefined();
    expect(picture.entry.size).toBe(PNG.byteLength);
    expect(await bytesOf(picture)).toEqual(PNG);
    expect(byPath.get(path("docs/sources/manual.pdf"))?.bytes).toBeUndefined();
  });

  it("gives a file it does not read a stand-in hash that changes with the file", async () => {
    const root = await pack();
    const before = await readWorkingTree(root, INDEX_LIMIT_DEFAULTS);
    const hashOf = (files: typeof before.files): string | undefined =>
      files.find((file) => file.entry.path === "docs/images/a.png")?.entry.hash;
    expect(hashOf((await readWorkingTree(root, INDEX_LIMIT_DEFAULTS)).files)).toBe(
      hashOf(before.files),
    );
    const later = new Date(Date.now() + 60_000);
    await utimes(join(root, "docs", "images", "a.png"), later, later);
    expect(hashOf((await readWorkingTree(root, INDEX_LIMIT_DEFAULTS)).files)).not.toBe(
      hashOf(before.files),
    );
  });

  it("serves the bytes of a listed file through the git host in memory, for a skill's files among them", async () => {
    const root = await pack();
    const read = await readDirectory({ directory: root, limits: INDEX_LIMIT_DEFAULTS });
    const icon = read.index.entries.find((entry) => entry.path === "skills/draw/assets/icon.png");
    // The file of a listed skill was fetched for its digest, through the lazy read.
    expect(icon?.digest).toBeDefined();
    const picture = read.index.entries.find((entry) => entry.path === "docs/images/a.png");
    expect(picture?.digest).toBeUndefined();
    expect(await read.readBlob(picture?.blobSha ?? "", 1024)).toEqual(PNG);
    await expect(read.readBlob(picture?.blobSha ?? "", 4)).rejects.toMatchObject({
      kind: "invalid",
    });
    await expect(read.readBlob("0".repeat(40), 1024)).rejects.toMatchObject({ kind: "not_found" });
  });

  it("says that a file is not the one it listed any more, and gives no other bytes for it", async () => {
    const root = await pack();
    const { index, readBlob } = await readDirectory({
      directory: root,
      limits: INDEX_LIMIT_DEFAULTS,
    });
    const read = (name: string) =>
      readBlob(index.entries.find((entry) => entry.path === name)?.blobSha ?? "", 1024);
    await writeFile(join(root, "docs", "images", "a.png"), "another picture altogether");
    await rm(join(root, "docs", "sources", "manual.pdf"));
    await expect(read("docs/images/a.png")).rejects.toMatchObject({ kind: "transient" });
    await expect(read("docs/sources/manual.pdf")).rejects.toMatchObject({ kind: "transient" });
  });

  it("lists a file over every limit without its bytes, and leaves out a name that is no path", async () => {
    const root = await directoryOf({
      "docs/large.md": "# Larger than any limit\n",
      "docs/small.md": "# Small\n",
      "docs/turned\u202egnp.md": "# Written to be read as something else\n",
    });
    const read = await readDirectory({
      directory: root,
      limits: { ...INDEX_LIMIT_DEFAULTS, maxIndexedFileBytes: 10, maxReadableFileBytes: 10 },
    });
    expect(read.index.entries.map((entry) => entry.path)).toEqual([
      "docs/large.md",
      "docs/small.md",
    ]);
    expect(read.skipped).toBe(1);
    const large = read.index.entries[0]?.blobSha ?? "";
    await expect(read.readBlob(large, 1024)).rejects.toMatchObject({ kind: "not_found" });
  });

  it("opens a file of the tree to be sent as it is, and nothing outside it or through a link", async () => {
    const root = await pack();
    const opened = await openWorkingTreeFile(root, path("docs/sources/manual.pdf"));
    expect(opened?.size).toBe("%PDF-1.7 not really".length);
    const chunks: Uint8Array[] = [];
    for await (const chunk of opened?.body() ?? []) chunks.push(chunk);
    expect(new TextDecoder().decode(Buffer.concat(chunks))).toBe("%PDF-1.7 not really");
    expect(await openWorkingTreeFile(root, path("docs"))).toBeUndefined();
    expect(await openWorkingTreeFile(root, path("docs/missing.pdf"))).toBeUndefined();
    const outside = await directoryOf({ "secret.txt": "secret" });
    try {
      await symlink(join(outside, "secret.txt"), join(root, "docs", "link.txt"), "file");
      await symlink(outside, join(root, "docs", "elsewhere"), "junction");
    } catch {
      // Without the right to link, there is nothing to follow.
      return;
    }
    expect(await openWorkingTreeFile(root, path("docs/link.txt"))).toBeUndefined();
    expect(await openWorkingTreeFile(root, path("docs/elsewhere/secret.txt"))).toBeUndefined();
  });
});
