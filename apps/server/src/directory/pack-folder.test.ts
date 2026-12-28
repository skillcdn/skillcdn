import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { foldersIn, packFolder } from "./pack-folder.js";

// What a pack of the directory is named (ADR-0198): the names its folders have in the listings
// of the directories that hold them, letter for letter, whatever else the file system would open
// them by.

let root: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "skillcdn-pack-folder-"));
  await mkdir(join(root, "acme", "handbook"), { recursive: true });
  await mkdir(join(root, "Harbour", "Berths.v2"), { recursive: true });
  await writeFile(join(root, "acme", "notes.md"), "a file, not a pack\n");
  await mkdir(join(root, ".hidden", "pack"), { recursive: true });
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("the folder of a pack of the directory", () => {
  it("is the one whose names the listings spell as the pack is named, capitals and dots included", async () => {
    expect(await packFolder(root, { owner: "acme", name: "handbook" })).toBe(
      join(root, "acme", "handbook"),
    );
    expect(await packFolder(root, { owner: "Harbour", name: "Berths.v2" })).toBe(
      join(root, "Harbour", "Berths.v2"),
    );
  });

  it.each([
    ["an owner in other letters", { owner: "ACME", name: "handbook" }],
    ["an owner without its capital", { owner: "harbour", name: "Berths.v2" }],
    ["a name in other letters", { owner: "acme", name: "Handbook" }],
    ["a name without its capital", { owner: "Harbour", name: "berths.v2" }],
    ["a dot after the name", { owner: "acme", name: "handbook." }],
    ["a dot after the owner", { owner: "acme.", name: "handbook" }],
    ["a name nothing has", { owner: "acme", name: "missing" }],
    ["an owner nothing has", { owner: "nobody", name: "handbook" }],
    ["a file", { owner: "acme", name: "notes.md" }],
    ["a hidden directory", { owner: ".hidden", name: "pack" }],
    ["a path for a name", { owner: "acme", name: "../acme/handbook" }],
    ["the directory above", { owner: "..", name: "acme" }],
    ["no name", { owner: "acme", name: "" }],
  ])("is nothing for %s", async (_what, pack) => {
    expect(await packFolder(root, pack)).toBeUndefined();
  });

  it("is no link, whichever of the two folders is one", async () => {
    const linked = await mkdtemp(join(tmpdir(), "skillcdn-pack-folder-links-"));
    const outside = await mkdtemp(join(tmpdir(), "skillcdn-pack-folder-outside-"));
    try {
      await mkdir(join(linked, "acme", "handbook"), { recursive: true });
      await mkdir(join(outside, "notes"), { recursive: true });
      try {
        // Junctions need no privilege on Windows; elsewhere the type is ignored.
        await symlink(outside, join(linked, "elsewhere"), "junction");
        await symlink(join(outside, "notes"), join(linked, "acme", "notes"), "junction");
      } catch {
        // Without the right to link, there is nothing to follow.
        return;
      }
      expect(await packFolder(linked, { owner: "elsewhere", name: "notes" })).toBeUndefined();
      expect(await packFolder(linked, { owner: "acme", name: "notes" })).toBeUndefined();
      expect(await foldersIn(linked)).toEqual(["acme"]);
      expect(await foldersIn(join(linked, "acme"))).toEqual(["handbook"]);
    } finally {
      await rm(linked, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });
});

describe("the folders a directory lists", () => {
  it("are the directories an address can name, as the listing spells them, in order", async () => {
    expect(await foldersIn(root)).toEqual(["Harbour", "acme"]);
    expect(await foldersIn(join(root, "Harbour"))).toEqual(["Berths.v2"]);
    expect(await foldersIn(join(root, "acme", "handbook"))).toEqual([]);
  });

  it("are not known of a directory that cannot be listed, which is not one that holds none", async () => {
    expect(await foldersIn(join(root, "nowhere"))).toBeUndefined();
    expect(await foldersIn(join(root, "acme", "notes.md"))).toBeUndefined();
  });
});
