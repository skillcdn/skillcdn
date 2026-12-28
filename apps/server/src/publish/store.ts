import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  rmdir,
  utimes,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Clock, PackName } from "@skillcdn/core";
import { listPackedFiles } from "@skillcdn/indexer";
import * as z from "zod";
import { foldersIn, packFolder } from "../directory/pack-folder.js";
import type { StoredPublisher } from "./publishers.js";

// The server's own corner of the directory of packs (ADR-0173): `PACKS_DIR/.skillcdn/`, a name
// no owner can have. An upload is unpacked under `staging/`; the tree in place has its manifest
// under `current/`; the trees before it lie under `versions/`, each beside its manifest; what
// was withdrawn lies under `removed/`, which the server never empties; and `swapping/` holds a
// note for each pack whose tree is being exchanged, which every process that reads the
// directory waits for. Everything is on one file system, so a tree moves by a rename.

/** The directory under the root that is the server's own. */
export const CORNER = ".skillcdn";

/** A file of a tree, as its manifest names it. */
export interface ManifestFile {
  readonly path: string;
  readonly size: number;
  readonly sha256: string;
  /** The file's time on disk, in whole milliseconds: what a reader of the directory hashes a file it does not read by. */
  readonly mtimeMs: number;
}

/** What is kept beside a tree: what it is, who published it, and every file by its digest. */
export interface PackManifest {
  readonly format: 1;
  /** The name the tree is kept under once it is replaced. */
  readonly id: string;
  /** The commit the tree was served as; null until it was read in place. */
  readonly commit: string | null;
  /** Null for a tree that came into the directory by other means. */
  readonly publishedAt: string | null;
  readonly publishedBy: StoredPublisher | null;
  readonly files: readonly ManifestFile[];
  readonly bytes: number;
}

/**
 * What a version is named: the moment it was made, to the millisecond, so that the names of a
 * pack's versions sort as they were made, and eight digits against two of one moment.
 */
export const VERSION_ID = /^\d{8}T\d{9}Z-[0-9a-f]{8}$/;

/** The moment a version's name says it was made, or nothing for a name that is not one. */
function momentOfId(id: string): Date | undefined {
  const parts = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z-/.exec(id);
  if (parts === null) {
    return undefined;
  }
  const [, year, month, day, hour, minute, second, ms] = parts;
  const at = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}.${ms}Z`);
  return Number.isNaN(at.getTime()) ? undefined : at;
}

const manifestSchema = z.object({
  format: z.literal(1),
  id: z.string().regex(VERSION_ID),
  commit: z.string().nullable(),
  publishedAt: z.string().nullable(),
  publishedBy: z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("operator") }),
      z.object({ kind: z.literal("token"), id: z.string().nullable(), label: z.string() }),
      z.object({ kind: z.literal("account"), id: z.string().nullable(), label: z.string() }),
    ])
    .nullable(),
  files: z.array(
    z.object({
      path: z.string(),
      size: z.number().int().min(0),
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
      mtimeMs: z.number(),
    }),
  ),
  bytes: z.number().int().min(0),
});

const swapNoteSchema = z.object({ version: z.string().regex(VERSION_ID).nullable() });

/**
 * `name_taken`: the directory holds something under the pack's names that is not the pack, a
 * folder its file system does not tell from them or something that is no folder (ADR-0198).
 */
export type PackStoreErrorCode = "not_writable" | "busy" | "name_taken";

export class PackStoreError extends Error {
  readonly code: PackStoreErrorCode;

  constructor(code: PackStoreErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "PackStoreError";
    this.code = code;
  }
}

/** An upload being unpacked: a directory of its own, and the tree inside it. */
export interface Staged {
  readonly id: string;
  readonly directory: string;
  readonly tree: string;
}

/** The tree in place: where it is, and its manifest where one is kept and still says what is on disk. */
export interface InPlace {
  readonly directory: string;
  readonly manifest: PackManifest | undefined;
}

export interface PackStoreOptions {
  /** The directory of packs. */
  readonly root: string;
  readonly clock: Clock;
  /** Eight hexadecimal digits; random unless a test says otherwise. */
  readonly newSuffix?: (() => string) | undefined;
}

/** Where the note of a pack being swapped lies. */
function swapNotePath(root: string, pack: PackName): string {
  return join(root, CORNER, "swapping", pack.owner, `${pack.name}.json`);
}

function currentPath(root: string, pack: PackName): string {
  return join(root, CORNER, "current", pack.owner, `${pack.name}.json`);
}

async function present(path: string): Promise<boolean> {
  return (await lstat(path).catch(() => undefined)) !== undefined;
}

/** Whether the tree of a pack is being exchanged right now, by this process or another. */
export async function swapUnderWay(root: string, pack: PackName): Promise<boolean> {
  return present(swapNotePath(root, pack));
}

/**
 * What changes whenever the tree of a pack is exchanged: a reader that sees the same before and
 * after it read the tree, and no swap under way, read one tree and not two halves.
 */
export async function generationOf(root: string, pack: PackName): Promise<string> {
  const info = await lstat(currentPath(root, pack)).catch(() => undefined);
  return info === undefined ? "" : `${info.mtimeMs} ${info.size} ${info.ino}`;
}

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** How long a reader waits for a swap another process is making, and how often it looks. */
const SWAP_WAIT_MS = 2000;
const SWAP_POLL_MS = 20;

/** Waits while the tree of a pack is being exchanged, for a time: a note left behind holds nobody for long. */
export async function swapSettled(root: string, pack: PackName): Promise<void> {
  for (let waited = 0; waited < SWAP_WAIT_MS; waited += SWAP_POLL_MS) {
    if (!(await swapUnderWay(root, pack))) {
      return;
    }
    await sleep(SWAP_POLL_MS);
  }
}

/** The errors of a file system that refuses to move a directory something still has open. */
const HELD = new Set(["EPERM", "EBUSY", "EACCES", "ENOTEMPTY"]);
const RENAME_TRIES = 10;
const RENAME_WAIT_MS = 100;

const codeOf = (error: unknown): string | undefined =>
  error instanceof Error && "code" in error && typeof error.code === "string"
    ? error.code
    : undefined;

/** Moves a directory, trying again for a short while where the file system says it is in use. */
async function move(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      if (attempt >= RENAME_TRIES || !HELD.has(codeOf(error) ?? "")) {
        throw error;
      }
      await sleep(RENAME_WAIT_MS);
    }
  }
}

/** Writes a file whole or not at all: beside it first, then moved over it. */
async function writeWhole(path: string, text: string): Promise<void> {
  const beside = `${path}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(beside, text);
  try {
    await rename(beside, path);
  } catch (error) {
    await rm(beside, { force: true });
    throw error;
  }
}

async function readManifest(path: string): Promise<PackManifest | undefined> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return undefined;
  }
  try {
    const parsed = manifestSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** The SHA-256 of a file, read as a stream. */
async function digestOf(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk as Uint8Array);
  }
  return hash.digest("hex");
}

/**
 * Sets a file's time so that it reads back as the whole millisecond given, on every platform:
 * half a millisecond later, since a time handed over as a fraction of a second can come back a
 * microsecond short of it.
 */
export async function setFileTime(path: string, mtimeMs: number): Promise<void> {
  const seconds = (Math.floor(mtimeMs) + 0.5) / 1000;
  await utimes(path, seconds, seconds);
}

/**
 * Whether a file's time on disk is the one a manifest wrote down. A file system that keeps whole
 * seconds (a bind mount of some container runtimes, SMB, some NFS) reads back the second of the
 * time that was set: where the time read has no milliseconds, the seconds are compared, and
 * elsewhere the milliseconds.
 */
function sameFileTime(written: number, read: number): boolean {
  const ms = Math.floor(read);
  return ms % 1000 === 0 ? Math.floor(written / 1000) === ms / 1000 : Math.floor(written) === ms;
}

/** The time of every file of a tree, as a reader of the directory reads them. */
export async function fileTimesOf(directory: string): Promise<Map<string, number>> {
  const { files } = await listPackedFiles(directory);
  return new Map(files.map((file) => [file.path as string, Math.floor(file.mtimeMs)]));
}

export class PackStore {
  readonly #root: string;
  readonly #clock: Clock;
  readonly #newSuffix: () => string;
  /**
   * The notes of the packs this process moved a tree of out and none in. Such a note stays when
   * the swap ends, since it alone says where the tree is: `sweep` moves it back by it, and the
   * next swap of the pack goes on under it.
   */
  readonly #stranded = new Set<string>();

  constructor(options: PackStoreOptions) {
    this.#root = resolve(options.root);
    this.#clock = options.clock;
    this.#newSuffix = options.newSuffix ?? (() => randomBytes(4).toString("hex"));
  }

  get root(): string {
    return this.#root;
  }

  #corner(...parts: string[]): string {
    return join(this.#root, CORNER, ...parts);
  }

  /** The directory a pack is served from. */
  directoryOf(pack: PackName): string {
    return join(this.#root, pack.owner, pack.name);
  }

  /**
   * A name for a tree: the moment, then what tells two of one second apart. Given the name of
   * the tree that replaces it, a millisecond before that one at the latest, so that a tree named
   * only as it is replaced, one that came by other means, sorts before what replaced it.
   */
  newId(before?: string): string {
    let at = this.#clock.now();
    const bound = before === undefined ? undefined : momentOfId(before);
    if (bound !== undefined && at.getTime() >= bound.getTime()) {
      at = new Date(bound.getTime() - 1);
    }
    return `${at.toISOString().replace(/[-:.]/g, "")}-${this.#newSuffix()}`;
  }

  /**
   * Makes the corner, and makes sure the directory can be written: an owner made in it, a tree
   * moved within it. Then mends what a process that stopped half-way left behind. Rejects with
   * `not_writable` when the directory cannot be written.
   */
  async prepare(): Promise<void> {
    try {
      await mkdir(this.#root, { recursive: true });
      for (const part of ["staging", "current", "versions", "removed", "swapping"]) {
        await mkdir(this.#corner(part), { recursive: true });
      }
      // What publishing does to the directory itself: a directory made under it, and moved.
      const probe = await mkdtemp(join(this.#root, `${CORNER}-probe-`));
      const moved = `${probe}-moved`;
      await rename(probe, moved);
      await rmdir(moved);
    } catch (error) {
      throw new PackStoreError(
        "not_writable",
        "the directory of packs cannot be written by this process",
        { cause: error },
      );
    }
    await this.sweep(0);
  }

  /**
   * Removes the staging directories older than `olderThanMs`, and mends the swaps a process
   * left half-way that long ago: a tree moved out with nothing moved in is moved back. Answers
   * how many it removed or mended.
   */
  async sweep(olderThanMs: number): Promise<number> {
    const now = this.#clock.now().getTime();
    const old = async (path: string): Promise<boolean> => {
      const info = await lstat(path).catch(() => undefined);
      // Zero is everything, whatever a clock that runs behind the file system's says.
      return info !== undefined && (olderThanMs <= 0 || now - info.mtimeMs >= olderThanMs);
    };
    const namesIn = async (directory: string): Promise<string[]> =>
      readdir(directory).catch(() => []);
    let touched = 0;
    for (const owner of await namesIn(this.#corner("swapping"))) {
      for (const file of await namesIn(this.#corner("swapping", owner))) {
        const note = this.#corner("swapping", owner, file);
        if (!file.endsWith(".json") || !(await old(note))) {
          continue;
        }
        await this.#mend({ owner, name: file.slice(0, -".json".length) }, note);
        touched += 1;
      }
    }
    for (const id of await namesIn(this.#corner("staging"))) {
      const directory = this.#corner("staging", id);
      if (await old(directory)) {
        await rm(directory, { recursive: true, force: true });
        touched += 1;
      }
    }
    return touched;
  }

  /** Undoes a swap that stopped between its two moves, and takes its note away. */
  async #mend(pack: PackName, note: string): Promise<void> {
    let version: string | null = null;
    try {
      const parsed = swapNoteSchema.safeParse(JSON.parse(await readFile(note, "utf8")));
      version = parsed.success ? parsed.data.version : null;
    } catch {
      version = null;
    }
    if (version !== null && !(await present(this.directoryOf(pack)))) {
      const kept = this.#corner("versions", pack.owner, pack.name, version);
      if (await present(join(kept, "tree"))) {
        await move(join(kept, "tree"), this.directoryOf(pack));
        const manifest = await readManifest(join(kept, "manifest.json"));
        if (manifest !== undefined) {
          await this.#writeCurrent(pack, manifest);
        }
        await rm(kept, { recursive: true, force: true });
      }
    }
    this.#stranded.delete(note);
    await rm(note, { force: true });
  }

  /** A directory for an upload to be unpacked in. */
  async stage(): Promise<Staged> {
    const id = this.newId();
    const directory = this.#corner("staging", id);
    const tree = join(directory, "tree");
    await mkdir(tree, { recursive: true });
    return { id, directory, tree };
  }

  async discard(staged: Staged): Promise<void> {
    await rm(staged.directory, { recursive: true, force: true });
  }

  /**
   * The tree in place, or nothing where the directory holds no such pack: none whose folders it
   * lists under exactly these names (ADR-0198). Its manifest is believed only while the paths,
   * sizes and times it names are what is on disk: a tree that came by other means, or was
   * changed by them since, has none. A time read back without milliseconds is compared in whole
   * seconds ({@link sameFileTime}).
   */
  async inPlace(pack: PackName): Promise<InPlace | undefined> {
    const directory = await packFolder(this.#root, pack);
    if (directory === undefined) {
      return undefined;
    }
    const manifest = await readManifest(currentPath(this.#root, pack));
    if (manifest === undefined) {
      return { directory, manifest: undefined };
    }
    const { files } = await listPackedFiles(directory);
    const believed =
      files.length === manifest.files.length &&
      files.every((file, index) => {
        const named = manifest.files[index];
        return (
          named !== undefined &&
          named.path === file.path &&
          named.size === file.size &&
          sameFileTime(named.mtimeMs, file.mtimeMs)
        );
      });
    return { directory, manifest: believed ? manifest : undefined };
  }

  /**
   * A manifest made of a tree nothing is known of: every file hashed. `before` is the name of
   * the tree about to replace it, where one is (`newId`).
   */
  async describe(directory: string, before?: string): Promise<PackManifest> {
    const { files } = await listPackedFiles(directory);
    const described: ManifestFile[] = [];
    let bytes = 0;
    for (const file of files) {
      described.push({
        path: file.path,
        size: file.size,
        sha256: await digestOf(file.absolute),
        mtimeMs: Math.floor(file.mtimeMs),
      });
      bytes += file.size;
    }
    return {
      format: 1,
      id: this.newId(before),
      commit: null,
      publishedAt: null,
      publishedBy: null,
      files: described,
      bytes,
    };
  }

  async #writeCurrent(pack: PackName, manifest: PackManifest): Promise<void> {
    const path = currentPath(this.#root, pack);
    await mkdir(join(path, ".."), { recursive: true });
    await writeWhole(path, JSON.stringify(manifest));
  }

  /** The manifest kept of the tree in place, as it was written: not compared with the disk. */
  manifestOf(pack: PackName): Promise<PackManifest | undefined> {
    return readManifest(currentPath(this.#root, pack));
  }

  /** Keeps a manifest made of the tree in place, which came by other means, as that tree's own. */
  async adopt(pack: PackName, manifest: PackManifest): Promise<void> {
    await this.#writeCurrent(pack, manifest);
  }

  /** Writes down the commit the tree in place was read as, where the manifest is of that tree. */
  async noteCommit(pack: PackName, id: string, commit: string): Promise<void> {
    const manifest = await readManifest(currentPath(this.#root, pack));
    if (manifest !== undefined && manifest.id === id && manifest.commit !== commit) {
      await this.#writeCurrent(pack, { ...manifest, commit });
    }
  }

  /**
   * Makes the note that the pack's tree is being exchanged, which names the version the tree in
   * place becomes; `busy` when one stands already that this process did not leave behind.
   */
  async #note(pack: PackName, version: string | null): Promise<string> {
    const note = swapNotePath(this.#root, pack);
    const said = JSON.stringify({ version });
    await mkdir(join(note, ".."), { recursive: true });
    try {
      await writeFile(note, said, { flag: "wx" });
      this.#stranded.delete(note);
    } catch (error) {
      if (codeOf(error) !== "EEXIST") {
        throw error;
      }
      if (!this.#stranded.has(note)) {
        throw new PackStoreError("busy", "the tree of the pack is being exchanged", {
          cause: error,
        });
      }
      if (version !== null) {
        // A tree came into place by other means meanwhile, and is the one to move back now.
        await writeWhole(note, said);
        this.#stranded.delete(note);
      }
    }
    return note;
  }

  /** Takes a note away at the end of what it was made for, unless the pack's tree is stranded. */
  async #drop(note: string): Promise<void> {
    if (!this.#stranded.has(note)) {
      await rm(note, { force: true });
    }
  }

  /**
   * Whether the names of a pack are taken by something that is not the pack: the file system
   * finds something under the owner's name or under the pack's that the listing of its
   * directory does not spell so. That is a folder under other letters, where the file system
   * does not tell the two apart, or a file or a link, which is no pack. A tree moved there would
   * go into what another name stands for.
   */
  async #taken(pack: PackName): Promise<boolean> {
    const owner = join(this.#root, pack.owner);
    if (!(await present(owner))) {
      return false;
    }
    if (!(await foldersIn(this.#root))?.includes(pack.owner)) {
      return true;
    }
    return (
      (await present(this.directoryOf(pack))) && (await packFolder(this.#root, pack)) === undefined
    );
  }

  /**
   * Puts a tree in place of the one that is there, at once: the tree in place moves to the
   * versions, beside `replaced`, its manifest, and `tree` moves into place; when the second move
   * fails the first is undone, and when that fails too the note stays. `tree` is on the
   * directory's file system: a staged upload, or a kept version. Rejects with `busy` when the file
   * system holds a tree fast for longer than the moves are tried, and with `name_taken`, nothing
   * moved, when the pack's names are something else's or the file system kept the tree under
   * other names than the pack's: a pack is in place only under its own (ADR-0198).
   */
  async swap(
    pack: PackName,
    tree: string,
    manifest: PackManifest,
    replaced: PackManifest | undefined,
  ): Promise<void> {
    const place = this.directoryOf(pack);
    const taken = (): PackStoreError =>
      new PackStoreError(
        "name_taken",
        "the directory holds something else under the names of the pack",
      );
    if (await this.#taken(pack)) {
      throw taken();
    }
    await mkdir(join(this.#root, pack.owner), { recursive: true });
    const note = await this.#note(pack, replaced?.id ?? null);
    try {
      let kept: string | undefined;
      if (replaced !== undefined) {
        kept = this.#corner("versions", pack.owner, pack.name, replaced.id);
        await mkdir(kept, { recursive: true });
        await writeWhole(join(kept, "manifest.json"), JSON.stringify(replaced));
        try {
          await move(place, join(kept, "tree"));
        } catch (error) {
          await rm(kept, { recursive: true, force: true });
          throw error;
        }
        this.#stranded.add(note);
      }
      try {
        await move(tree, place);
        if ((await packFolder(this.#root, pack)) === undefined) {
          // Moved in, and not listed under the pack's names: taken back before anything reads it.
          await move(place, tree);
          throw taken();
        }
      } catch (error) {
        if (kept !== undefined) {
          await move(join(kept, "tree"), place);
          this.#stranded.delete(note);
          await rm(kept, { recursive: true, force: true });
        }
        throw error;
      }
      this.#stranded.delete(note);
      await this.#writeCurrent(pack, manifest);
    } catch (error) {
      if (HELD.has(codeOf(error) ?? "")) {
        throw new PackStoreError("busy", "the file system holds the tree of the pack fast", {
          cause: error,
        });
      }
      throw error;
    } finally {
      await this.#drop(note);
    }
  }

  /**
   * The trees kept of a pack, newest first: those the corner lists under exactly the pack's
   * names, as the directory lists the pack itself (ADR-0198), so that what is kept of a pack
   * that is in place no more is still that pack's alone.
   */
  async versions(pack: PackName): Promise<PackManifest[]> {
    const directory = await packFolder(this.#corner("versions"), pack);
    if (directory === undefined) {
      return [];
    }
    const ids = (await readdir(directory).catch(() => [])).filter((id) => VERSION_ID.test(id));
    const kept: PackManifest[] = [];
    for (const id of ids.sort().reverse()) {
      const manifest = await readManifest(join(directory, id, "manifest.json"));
      if (manifest !== undefined && manifest.id === id) {
        kept.push(manifest);
      }
    }
    return kept;
  }

  /** Where a kept version lies: its tree, and the directory that holds it and its manifest. */
  versionOf(pack: PackName, id: string): { readonly directory: string; readonly tree: string } {
    const directory = this.#corner("versions", pack.owner, pack.name, id);
    return { directory, tree: join(directory, "tree") };
  }

  /** Removes what is left of a kept version once its tree was put back in place. */
  async dropVersion(pack: PackName, id: string): Promise<void> {
    await rm(this.versionOf(pack, id).directory, { recursive: true, force: true });
  }

  /** Removes the kept trees beyond the newest `keep`. Answers how many went. */
  async prune(pack: PackName, keep: number): Promise<number> {
    const directory = this.#corner("versions", pack.owner, pack.name);
    const ids = (await readdir(directory).catch(() => []))
      .filter((id) => VERSION_ID.test(id))
      .sort()
      .reverse();
    const surplus = ids.slice(keep);
    for (const id of surplus) {
      await rm(join(directory, id), { recursive: true, force: true });
    }
    return surplus.length;
  }

  /**
   * Takes the tree in place out of the directory, to where the withdrawn packs lie, beside its
   * manifest. The kept versions stay where they are.
   */
  async withdraw(pack: PackName, manifest: PackManifest): Promise<void> {
    const removed = this.#corner("removed", pack.owner, pack.name, manifest.id);
    const note = await this.#note(pack, null);
    try {
      await mkdir(removed, { recursive: true });
      await writeWhole(join(removed, "manifest.json"), JSON.stringify(manifest));
      try {
        await move(this.directoryOf(pack), join(removed, "tree"));
      } catch (error) {
        await rm(removed, { recursive: true, force: true });
        throw error;
      }
      this.#stranded.delete(note);
      await rm(currentPath(this.#root, pack), { force: true });
    } catch (error) {
      if (HELD.has(codeOf(error) ?? "")) {
        throw new PackStoreError("busy", "the file system holds the tree of the pack fast", {
          cause: error,
        });
      }
      throw error;
    } finally {
      await this.#drop(note);
    }
  }
}
