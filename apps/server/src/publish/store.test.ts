import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  CORNER,
  generationOf,
  type PackManifest,
  PackStore,
  PackStoreError,
  setFileTime,
  swapUnderWay,
  VERSION_ID,
} from "./store.js";

// The server's own corner of the directory of packs (ADR-0173): a tree is put in place by two
// moves, the one before kept beside its manifest; a manifest is believed only while it says what
// is on disk; a withdrawn tree is kept apart; and what a process that stopped half-way left is
// mended.

/** Where the file system lets nothing be moved to, for as long as a test says. */
const refusing = vi.hoisted(() => new Set<string>());
/** The name the file system keeps a place under instead of the one it is given, for as long as a test says. */
const keptAs = vi.hoisted(() => new Map<string, string>());
vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  return {
    ...real,
    rename: async (from: string, to: string) => {
      if (refusing.has(to)) {
        throw Object.assign(new Error("the disk failed"), { code: "EIO" });
      }
      await real.rename(keptAs.get(from) ?? from, keptAs.get(to) ?? to);
    },
  };
});

const PACK = { owner: "acme", name: "handbook" };
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
});

/**
 * A store over a directory of its own, on a clock that moves a second with every look, or on
 * the machine's own where a test compares with the times of files.
 */
async function storeOf(clock?: "system"): Promise<{ store: PackStore; root: string }> {
  const root = mkdtempSync(join(tmpdir(), "skillcdn-store-"));
  roots.push(root);
  let now = Date.parse("2026-12-13T10:00:00Z");
  let suffix = 0;
  const store = new PackStore({
    root,
    clock: {
      now: () => {
        now += 1000;
        return clock === "system" ? new Date() : new Date(now);
      },
    },
    newSuffix: () => {
      suffix += 1;
      return suffix.toString(16).padStart(8, "0");
    },
  });
  await store.prepare();
  return { store, root };
}

/** Stages a tree of the given files and describes it, as a publish does. */
async function staged(
  store: PackStore,
  files: Record<string, string>,
): Promise<{ tree: string; manifest: PackManifest; discard: () => Promise<void> }> {
  const upload = await store.stage();
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(upload.tree, path, ".."), { recursive: true });
    writeFileSync(join(upload.tree, path), body);
  }
  const described = await store.describe(upload.tree);
  return {
    tree: upload.tree,
    manifest: { ...described, id: upload.id, publishedAt: "2026-12-13T10:00:00.000Z" },
    discard: () => store.discard(upload),
  };
}

describe("the server's corner of the directory of packs", () => {
  it("is made at start, under a name no owner has, and names its trees by the moment", async () => {
    const { store, root } = await storeOf();
    for (const part of ["staging", "current", "versions", "removed", "swapping"]) {
      expect(existsSync(join(root, CORNER, part))).toBe(true);
    }
    expect(CORNER).toBe(".skillcdn");
    expect(store.newId()).toMatch(VERSION_ID);
    expect(store.newId()).toBe("20261213T100003000Z-00000002");
    expect(await store.inPlace(PACK)).toBeUndefined();
    expect(await store.versions(PACK)).toEqual([]);
  });

  it("says at start that a directory cannot be written", async () => {
    const root = mkdtempSync(join(tmpdir(), "skillcdn-store-"));
    roots.push(root);
    // A file where the directory should be: nothing can be made under it.
    writeFileSync(join(root, "packs"), "not a directory");
    const store = new PackStore({ root: join(root, "packs"), clock: { now: () => new Date() } });
    await expect(store.prepare()).rejects.toMatchObject({
      name: "PackStoreError",
      code: "not_writable",
    });
  });

  it("puts a tree in place, keeps the one before beside its manifest, and prunes the oldest", async () => {
    const { store, root } = await storeOf();
    const first = await staged(store, { "SKILLCDN.md": "one", "docs/a.md": "a" });
    await store.swap(PACK, first.tree, first.manifest, undefined);
    await first.discard();
    expect(readFileSync(join(root, "acme", "handbook", "SKILLCDN.md"), "utf8")).toBe("one");
    expect((await store.inPlace(PACK))?.manifest).toEqual(first.manifest);
    expect(await store.versions(PACK)).toEqual([]);
    // Nothing is left of the upload, and no note of a swap.
    expect(existsSync(first.tree)).toBe(false);
    expect(await swapUnderWay(root, PACK)).toBe(false);

    const generation = await generationOf(root, PACK);
    const second = await staged(store, { "SKILLCDN.md": "two" });
    await store.swap(PACK, second.tree, second.manifest, first.manifest);
    expect(readFileSync(join(root, "acme", "handbook", "SKILLCDN.md"), "utf8")).toBe("two");
    expect(existsSync(join(root, "acme", "handbook", "docs"))).toBe(false);
    // A reader tells by this that the tree was exchanged.
    expect(await generationOf(root, PACK)).not.toBe(generation);
    expect(await store.versions(PACK)).toEqual([first.manifest]);
    const kept = store.versionOf(PACK, first.manifest.id);
    expect(readFileSync(join(kept.tree, "docs", "a.md"), "utf8")).toBe("a");

    const third = await staged(store, { "SKILLCDN.md": "three" });
    await store.swap(PACK, third.tree, third.manifest, second.manifest);
    expect((await store.versions(PACK)).map((manifest) => manifest.id)).toEqual([
      second.manifest.id,
      first.manifest.id,
    ]);
    expect(await store.prune(PACK, 1)).toBe(1);
    expect(await store.versions(PACK)).toEqual([second.manifest]);
    expect(existsSync(kept.directory)).toBe(false);
    expect(await store.prune(PACK, 0)).toBe(1);
    expect(await store.versions(PACK)).toEqual([]);
  });

  it("believes a manifest only while it says what is on disk", async () => {
    const { store, root } = await storeOf();
    const upload = await staged(store, { "SKILLCDN.md": "one", "docs/a.md": "a" });
    await store.swap(PACK, upload.tree, upload.manifest, undefined);
    expect((await store.inPlace(PACK))?.manifest).toEqual(upload.manifest);
    // A file changed by other means: another time, so the manifest says another tree.
    const changed = join(root, "acme", "handbook", "docs", "a.md");
    await utimes(changed, new Date(), new Date(Date.parse("2020-01-01T00:00:00Z")));
    const inPlace = await store.inPlace(PACK);
    expect(inPlace?.directory).toBe(join(root, "acme", "handbook"));
    expect(inPlace?.manifest).toBeUndefined();
    // So does one of another size at the same time, a file added and a file taken away; what was
    // kept is still what was written.
    const time = upload.manifest.files.find((file) => file.path === "docs/a.md")?.mtimeMs ?? 0;
    writeFileSync(changed, "another");
    await setFileTime(changed, time);
    expect((await store.inPlace(PACK))?.manifest).toBeUndefined();
    writeFileSync(changed, "a");
    await setFileTime(changed, time);
    expect((await store.inPlace(PACK))?.manifest).toEqual(upload.manifest);
    writeFileSync(join(root, "acme", "handbook", "zz.md"), "added");
    expect((await store.inPlace(PACK))?.manifest).toBeUndefined();
    rmSync(join(root, "acme", "handbook", "zz.md"));
    rmSync(changed);
    expect((await store.inPlace(PACK))?.manifest).toBeUndefined();
    writeFileSync(changed, "a");
    expect(await store.manifestOf(PACK)).toEqual(upload.manifest);
    const described = await store.describe(join(root, "acme", "handbook"));
    expect(described.publishedAt).toBeNull();
    expect(described.files.map((file) => file.path)).toEqual(["SKILLCDN.md", "docs/a.md"]);
    await store.adopt(PACK, described);
    expect((await store.inPlace(PACK))?.manifest).toEqual(described);
    // One that is no manifest, half written or of another form, is as good as none.
    const written = join(root, CORNER, "current", "acme", "handbook.json");
    for (const text of ["", '{"format":1,', JSON.stringify({ ...described, format: 2 })]) {
      writeFileSync(written, text);
      expect(await store.inPlace(PACK), text).toEqual({
        directory: inPlace?.directory,
        manifest: undefined,
      });
    }
  });

  it("takes no pack from behind a link, whichever of its two directories is one", async () => {
    const { store, root } = await storeOf();
    const elsewhere = mkdtempSync(join(tmpdir(), "skillcdn-elsewhere-"));
    roots.push(elsewhere);
    mkdirSync(join(elsewhere, "handbook"));
    writeFileSync(join(elsewhere, "handbook", "SKILLCDN.md"), "not of this directory");
    mkdirSync(join(root, "acme"));
    symlinkSync(join(elsewhere, "handbook"), join(root, "acme", "handbook"), "junction");
    symlinkSync(elsewhere, join(root, "linked"), "junction");
    expect(await store.inPlace(PACK)).toBeUndefined();
    expect(await store.inPlace({ owner: "linked", name: "handbook" })).toBeUndefined();
    // Nor is a tree put where one is, or behind one: the name is taken by what is no pack.
    const upload = await staged(store, { "SKILLCDN.md": "one" });
    for (const pack of [PACK, { owner: "linked", name: "guide" }]) {
      await expect(store.swap(pack, upload.tree, upload.manifest, undefined)).rejects.toMatchObject(
        { name: "PackStoreError", code: "name_taken" },
      );
      expect(await swapUnderWay(root, pack)).toBe(false);
    }
    expect(readFileSync(join(elsewhere, "handbook", "SKILLCDN.md"), "utf8")).toBe(
      "not of this directory",
    );
    expect(existsSync(join(elsewhere, "guide"))).toBe(false);
    expect(readFileSync(join(upload.tree, "SKILLCDN.md"), "utf8")).toBe("one");
  });

  it.each([
    ["the owner in other letters", { owner: "ACME", name: "handbook" }],
    ["the name in other letters", { owner: "acme", name: "Handbook" }],
    ["a dot after the name", { owner: "acme", name: "handbook." }],
  ])(
    "holds a pack, and what it kept of one, under the names its folders have alone: not with %s",
    async (_what, other) => {
      const { store } = await storeOf();
      const first = await staged(store, { "SKILLCDN.md": "one" });
      await store.swap(PACK, first.tree, first.manifest, undefined);
      const second = await staged(store, { "SKILLCDN.md": "two" });
      await store.swap(PACK, second.tree, second.manifest, first.manifest);
      expect(await store.inPlace(other)).toBeUndefined();
      expect(await store.versions(other)).toEqual([]);
      // Withdrawn, what was kept of the pack is still its own.
      await store.withdraw(PACK, second.manifest);
      expect(await store.versions(other)).toEqual([]);
      expect(await store.versions(PACK)).toEqual([first.manifest]);
    },
  );

  it.each([
    ["the owner in other letters", { owner: "ACME", name: "handbook" }],
    ["the name in other letters", { owner: "acme", name: "Handbook" }],
    ["a dot after the name", { owner: "acme", name: "handbook." }],
  ])(
    "leaves a pack as it is when a tree is put under a name like its own: %s",
    async (_what, other) => {
      const { store, root } = await storeOf();
      const first = await staged(store, { "SKILLCDN.md": "one" });
      await store.swap(PACK, first.tree, first.manifest, undefined);
      const second = await staged(store, { "SKILLCDN.md": "two" });
      // A file system that tells the two names apart holds two packs from here on; one that does
      // not holds the first alone, and says that the name is taken.
      const apart = !existsSync(join(root, other.owner, other.name));
      const swapped = await store
        .swap(other, second.tree, second.manifest, undefined)
        .catch((error: unknown) => error);
      if (apart) {
        expect(swapped).toBeUndefined();
        expect((await store.inPlace(other))?.manifest).toEqual(second.manifest);
      } else {
        expect(swapped).toMatchObject({ name: "PackStoreError", code: "name_taken" });
        expect(await store.inPlace(other)).toBeUndefined();
        expect(readFileSync(join(second.tree, "SKILLCDN.md"), "utf8")).toBe("two");
      }
      expect((await store.inPlace(PACK))?.manifest).toEqual(first.manifest);
      expect(readFileSync(join(root, "acme", "handbook", "SKILLCDN.md"), "utf8")).toBe("one");
      expect(await store.versions(PACK)).toEqual([]);
      expect(await swapUnderWay(root, PACK)).toBe(false);
    },
  );

  it("takes back a tree the file system kept under another name than the pack's", async () => {
    const { store, root } = await storeOf();
    const capitals = { owner: "acme", name: "Handbook" };
    const upload = await staged(store, { "SKILLCDN.md": "one" });
    const place = join(root, "acme", "Handbook");
    keptAs.set(place, join(root, "acme", "handbook"));
    try {
      await expect(
        store.swap(capitals, upload.tree, upload.manifest, undefined),
      ).rejects.toMatchObject({ name: "PackStoreError", code: "name_taken" });
    } finally {
      keptAs.delete(place);
    }
    expect(existsSync(join(root, "acme", "handbook"))).toBe(false);
    expect(readFileSync(join(upload.tree, "SKILLCDN.md"), "utf8")).toBe("one");
    expect(await store.inPlace(capitals)).toBeUndefined();
    expect(await store.manifestOf(capitals)).toBeUndefined();
    expect(await swapUnderWay(root, capitals)).toBe(false);
  });

  it("believes a manifest in whole seconds where the file system keeps no milliseconds", async () => {
    const { store, root } = await storeOf();
    const upload = await staged(store, { "SKILLCDN.md": "one", "docs/a.md": "a" });
    // The times written down, to the millisecond, as a publish does.
    const manifest: PackManifest = {
      ...upload.manifest,
      files: upload.manifest.files.map((file, at) => ({
        ...file,
        mtimeMs: 1_797_166_509_412 + at * 1000,
      })),
    };
    await store.swap(PACK, upload.tree, manifest, undefined);
    const tree = join(root, "acme", "handbook");
    const timeAll = async (times: readonly number[]): Promise<void> => {
      for (const [at, file] of manifest.files.entries()) {
        await setFileTime(join(tree, ...file.path.split("/")), times[at] ?? 0);
      }
    };
    // A mount that reads them back in whole seconds (a bind mount, SMB, some NFS): the same tree.
    await timeAll([1_797_166_509_000, 1_797_166_510_000]);
    expect((await store.inPlace(PACK))?.manifest).toEqual(manifest);
    // Another second is another time, whole or not.
    await timeAll([1_797_166_509_000, 1_797_166_511_000]);
    expect((await store.inPlace(PACK))?.manifest).toBeUndefined();
    // A time read with milliseconds is compared to the millisecond, as before.
    await timeAll([1_797_166_509_413, 1_797_166_510_412]);
    expect((await store.inPlace(PACK))?.manifest).toBeUndefined();
    await timeAll([1_797_166_509_412, 1_797_166_510_412]);
    expect((await store.inPlace(PACK))?.manifest).toEqual(manifest);
  });

  it("writes down the commit a tree was read as, on the manifest of that tree alone", async () => {
    const { store } = await storeOf();
    const upload = await staged(store, { "SKILLCDN.md": "one" });
    await store.swap(PACK, upload.tree, upload.manifest, undefined);
    await store.noteCommit(PACK, "20200101T000000000Z-00000000", "f".repeat(40));
    expect((await store.manifestOf(PACK))?.commit).toBeNull();
    await store.noteCommit(PACK, upload.manifest.id, "a".repeat(40));
    expect((await store.manifestOf(PACK))?.commit).toBe("a".repeat(40));
  });

  it("refuses a swap as busy while another one's note stands, with nothing changed", async () => {
    const { store, root } = await storeOf();
    const first = await staged(store, { "SKILLCDN.md": "one" });
    await store.swap(PACK, first.tree, first.manifest, undefined);
    mkdirSync(join(root, CORNER, "swapping", "acme"), { recursive: true });
    writeFileSync(join(root, CORNER, "swapping", "acme", "handbook.json"), '{"version":null}');
    expect(await swapUnderWay(root, PACK)).toBe(true);
    const second = await staged(store, { "SKILLCDN.md": "two" });
    const refused = await store
      .swap(PACK, second.tree, second.manifest, first.manifest)
      .catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(PackStoreError);
    expect((refused as PackStoreError).code).toBe("busy");
    expect(readFileSync(join(root, "acme", "handbook", "SKILLCDN.md"), "utf8")).toBe("one");
    expect(await store.versions(PACK)).toEqual([]);
    // The note is the other swap's to take away.
    expect(await swapUnderWay(root, PACK)).toBe(true);
  });

  it("puts the tree before back when the new one cannot be moved in, and loses neither to the other", async () => {
    const { store, root } = await storeOf();
    const first = await staged(store, { "SKILLCDN.md": "one" });
    await store.swap(PACK, first.tree, first.manifest, undefined);
    const second = await staged(store, { "SKILLCDN.md": "two" });
    const untouched = async () => {
      expect((await store.inPlace(PACK))?.manifest).toEqual(first.manifest);
      expect(readFileSync(join(root, "acme", "handbook", "SKILLCDN.md"), "utf8")).toBe("one");
      expect(await store.versions(PACK)).toEqual([]);
      expect(await swapUnderWay(root, PACK)).toBe(false);
    };
    const gone = join(root, CORNER, "staging", "gone", "tree");
    await expect(store.swap(PACK, gone, second.manifest, first.manifest)).rejects.toMatchObject({
      code: "ENOENT",
    });
    await untouched();
    // A tree nobody said is there, one that came in meanwhile, is not written over.
    await expect(store.swap(PACK, second.tree, second.manifest, undefined)).rejects.toMatchObject({
      name: "PackStoreError",
      code: "busy",
    });
    await untouched();
  });

  it("keeps its note while the pack is in neither place, so that a later start moves it back", async () => {
    const { store, root } = await storeOf();
    const place = join(root, "acme", "handbook");
    const first = await staged(store, { "SKILLCDN.md": "one" });
    await store.swap(PACK, first.tree, first.manifest, undefined);
    const second = await staged(store, { "SKILLCDN.md": "two" });
    refusing.add(place);
    await expect(
      store.swap(PACK, second.tree, second.manifest, first.manifest),
    ).rejects.toMatchObject({ code: "EIO" });
    refusing.delete(place);
    expect(await store.inPlace(PACK)).toBeUndefined();
    expect(await swapUnderWay(root, PACK)).toBe(true);

    const next = new PackStore({ root, clock: { now: () => new Date() } });
    await next.prepare();
    expect((await next.inPlace(PACK))?.manifest).toEqual(first.manifest);
    expect(await next.versions(PACK)).toEqual([]);
    expect(await swapUnderWay(root, PACK)).toBe(false);
  });

  it("takes the pack up again when it is published once more, over the note it kept", async () => {
    const { store, root } = await storeOf();
    const place = join(root, "acme", "handbook");
    const first = await staged(store, { "SKILLCDN.md": "one" });
    await store.swap(PACK, first.tree, first.manifest, undefined);
    const second = await staged(store, { "SKILLCDN.md": "two" });
    refusing.add(place);
    // The second time nothing is in place to be replaced, and what the note says stands.
    for (const replaced of [first.manifest, undefined]) {
      await expect(store.swap(PACK, second.tree, second.manifest, replaced)).rejects.toMatchObject({
        code: "EIO",
      });
      expect(
        JSON.parse(readFileSync(join(root, CORNER, "swapping", "acme", "handbook.json"), "utf8")),
      ).toEqual({ version: first.manifest.id });
    }
    refusing.delete(place);
    await store.swap(PACK, second.tree, second.manifest, undefined);
    expect((await store.inPlace(PACK))?.manifest).toEqual(second.manifest);
    expect(await store.versions(PACK)).toEqual([first.manifest]);
    expect(await swapUnderWay(root, PACK)).toBe(false);
  });

  it("leaves nothing among the withdrawn when there was no tree to move there", async () => {
    const { store, root } = await storeOf();
    const { manifest } = await staged(store, { "SKILLCDN.md": "one" });
    await expect(store.withdraw(PACK, manifest)).rejects.toMatchObject({ code: "ENOENT" });
    expect(existsSync(join(root, CORNER, "removed", "acme", "handbook", manifest.id))).toBe(false);
    expect(await swapUnderWay(root, PACK)).toBe(false);
  });

  it("moves a withdrawn tree to where the server never empties, and keeps the versions", async () => {
    const { store, root } = await storeOf();
    const first = await staged(store, { "SKILLCDN.md": "one" });
    await store.swap(PACK, first.tree, first.manifest, undefined);
    const second = await staged(store, { "SKILLCDN.md": "two" });
    await store.swap(PACK, second.tree, second.manifest, first.manifest);
    await store.withdraw(PACK, second.manifest);
    expect(await store.inPlace(PACK)).toBeUndefined();
    expect(await store.manifestOf(PACK)).toBeUndefined();
    const removed = join(root, CORNER, "removed", "acme", "handbook", second.manifest.id);
    expect(readFileSync(join(removed, "tree", "SKILLCDN.md"), "utf8")).toBe("two");
    expect(JSON.parse(readFileSync(join(removed, "manifest.json"), "utf8"))).toEqual(
      second.manifest,
    );
    expect(await store.versions(PACK)).toEqual([first.manifest]);
    // Whatever a pass removes, what was withdrawn is the operator's to empty.
    await store.sweep(0);
    expect(existsSync(removed)).toBe(true);
  });

  it("removes uploads left unpacked, and moves back a tree a stopped swap had moved out", async () => {
    const { store, root } = await storeOf("system");
    const first = await staged(store, { "SKILLCDN.md": "one" });
    await store.swap(PACK, first.tree, first.manifest, undefined);
    await first.discard();
    // A process stopped between the two moves of a swap: the tree is with the versions, its
    // note stands, nothing is in place; and an upload lies unpacked.
    const kept = store.versionOf(PACK, first.manifest.id);
    mkdirSync(kept.directory, { recursive: true });
    writeFileSync(join(kept.directory, "manifest.json"), JSON.stringify(first.manifest));
    renameSync(join(root, "acme", "handbook"), kept.tree);
    mkdirSync(join(root, CORNER, "swapping", "acme"), { recursive: true });
    writeFileSync(
      join(root, CORNER, "swapping", "acme", "handbook.json"),
      JSON.stringify({ version: first.manifest.id }),
    );
    const abandoned = await store.stage();
    writeFileSync(join(abandoned.tree, "half.md"), "half");

    // Neither is old enough yet for a pass that leaves the young alone.
    expect(await store.sweep(3_600_000)).toBe(0);
    expect(existsSync(abandoned.directory)).toBe(true);
    // At start everything left behind is mended.
    await store.prepare();
    expect(existsSync(abandoned.directory)).toBe(false);
    expect(await swapUnderWay(root, PACK)).toBe(false);
    expect(readFileSync(join(root, "acme", "handbook", "SKILLCDN.md"), "utf8")).toBe("one");
    expect((await store.inPlace(PACK))?.manifest).toEqual(first.manifest);
    expect(await store.versions(PACK)).toEqual([]);
  });

  it("moves nothing for a swap that had moved its tree in, or whose note says nothing", async () => {
    const { store, root } = await storeOf();
    const first = await staged(store, { "SKILLCDN.md": "one" });
    await store.swap(PACK, first.tree, first.manifest, undefined);
    const second = await staged(store, { "SKILLCDN.md": "two" });
    await store.swap(PACK, second.tree, second.manifest, first.manifest);
    const note = join(root, CORNER, "swapping", "acme", "handbook.json");
    for (const text of [JSON.stringify({ version: first.manifest.id }), "{"]) {
      writeFileSync(note, text);
      await store.prepare();
      expect(await swapUnderWay(root, PACK), text).toBe(false);
      expect((await store.inPlace(PACK))?.manifest).toEqual(second.manifest);
      expect(await store.versions(PACK)).toEqual([first.manifest]);
    }
  });

  it("sets a file's time so that it reads back as the whole millisecond asked for", async () => {
    const { root } = await storeOf();
    const file = join(root, "timed.bin");
    writeFileSync(file, "x");
    for (const mtimeMs of [1_700_000_000_123, 1_700_000_000_000, 1_765_620_000_999]) {
      await setFileTime(file, mtimeMs);
      expect(Math.floor((await stat(file)).mtimeMs)).toBe(mtimeMs);
    }
  });
});
