import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GitHostError, type RepoCoordinates } from "@skillcdn/core";
import { INDEX_LIMIT_DEFAULTS } from "@skillcdn/indexer";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CORNER, PackStore } from "../publish/store.js";
import { createDirectoryHost, listDirectoryPacks } from "./directory-host.js";
import { PackLocks, packLockKey } from "./pack-locks.js";

// The directory host where packs are published to the directory (ADR-0173): the server's corner
// is no owner; a read never sees the instant between the two moves of a swap, in the process
// that swaps by the pack's lock, in any other by the note the swap leaves on disk; and a tree
// exchanged while it was read is read again.

const limits = INDEX_LIMIT_DEFAULTS;
const HANDBOOK: RepoCoordinates = { host: "local", owner: "acme", repo: "handbook" };
const roots: string[] = [];
afterAll(async () => {
  for (const root of roots) {
    await rm(root, { recursive: true, force: true });
  }
});

async function directory(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "skillcdn-directory-publish-"));
  roots.push(root);
  await mkdir(join(root, "acme", "handbook"), { recursive: true });
  await writeFile(join(root, "acme", "handbook", "README.md"), "# Handbook\n");
  return root;
}

async function kindOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return "resolved";
  } catch (error) {
    return error instanceof GitHostError ? error.kind : "other";
  }
}

const settled = async (work: Promise<unknown>): Promise<boolean> =>
  Promise.race([
    work.then(
      () => true,
      () => true,
    ),
    new Promise<boolean>((done) => setTimeout(() => done(false), 150)),
  ]);

describe("the server's corner of the directory", () => {
  let root: string;
  beforeAll(async () => {
    root = await directory();
    // The corner as the server lays it out, with what looks like a pack inside it.
    await new PackStore({ root, clock: { now: () => new Date() } }).prepare();
    await mkdir(join(root, CORNER, "versions", "docs"), { recursive: true });
    await writeFile(join(root, CORNER, "versions", "docs", "README.md"), "# Not a pack\n");
  });

  it("is no owner: nothing under it is listed, resolved or read", async () => {
    expect(await listDirectoryPacks(root, 10)).toEqual([{ owner: "acme", name: "handbook" }]);
    const host = createDirectoryHost({ root, limits });
    const inside: RepoCoordinates = { host: "local", owner: CORNER, repo: "versions" };
    expect(await kindOf(host.getRepository(inside))).toBe("not_found");
    expect(await kindOf(host.resolveRef(inside, undefined))).toBe("not_found");
  });
});

describe("a read of a pack whose tree is exchanged", () => {
  it("waits for a swap of its own process, by the lock of the pack", async () => {
    const root = await directory();
    const locks = new PackLocks();
    const host = createDirectoryHost({ root, limits, locks });
    const before = await host.resolveRef(HANDBOOK, undefined);

    let release: () => void = () => undefined;
    const held = new Promise<void>((done) => {
      release = done;
    });
    const swap = locks.run(packLockKey("acme", "handbook"), async () => {
      // The instant between the two moves: nothing is in place.
      await rename(join(root, "acme", "handbook"), join(root, "acme", "handbook.before"));
      await held;
      await mkdir(join(root, "acme", "handbook"));
      await writeFile(join(root, "acme", "handbook", "README.md"), "# Handbook, again\n");
    });
    const repository = host.getRepository(HANDBOOK);
    const commit = host.resolveRef(HANDBOOK, undefined);
    expect(await settled(repository)).toBe(false);
    expect(await settled(commit)).toBe(false);
    release();
    await swap;
    expect((await repository).name).toBe("handbook");
    expect(await commit).not.toBe(before);
    // The lock is the pack's, whatever the case of its names; another pack is not held up.
    expect(packLockKey("Acme", "Handbook")).toBe(packLockKey("acme", "handbook"));
  });

  it("waits for a swap of another process, by its note on disk, and remembers no absence", async () => {
    const root = await directory();
    const host = createDirectoryHost({ root, limits });
    const before = await host.resolveRef(HANDBOOK, undefined);
    const note = join(root, CORNER, "swapping", "acme", "handbook.json");
    await mkdir(join(note, ".."), { recursive: true });
    await writeFile(note, '{"version":null}');
    await rename(join(root, "acme", "handbook"), join(root, "acme", "handbook.before"));

    const repository = host.getRepository(HANDBOOK);
    const commit = host.resolveRef(HANDBOOK, undefined);
    expect(await settled(repository)).toBe(false);
    await mkdir(join(root, "acme", "handbook"));
    await writeFile(join(root, "acme", "handbook", "README.md"), "# Handbook, again\n");
    await rm(note);
    expect((await repository).name).toBe("handbook");
    expect(await commit).not.toBe(before);

    // A pack that is not there, with no swap under way, is nothing at once.
    const nothing: RepoCoordinates = { host: "local", owner: "acme", repo: "nothing" };
    const started = Date.now();
    expect(await kindOf(host.getRepository(nothing))).toBe("not_found");
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("reads the tree again when a swap was under way while it was read", async () => {
    const root = await directory();
    const host = createDirectoryHost({ root, limits });
    const before = await host.resolveRef(HANDBOOK, undefined);
    // A swap of another process is under way while the tree is read: what was read may be
    // one half of each tree, so the read waits for the swap and reads again.
    const note = join(root, CORNER, "swapping", "acme", "handbook.json");
    await mkdir(join(note, ".."), { recursive: true });
    await writeFile(note, '{"version":null}');
    const commit = host.resolveRef(HANDBOOK, undefined);
    expect(await settled(commit)).toBe(false);
    await writeFile(join(root, "acme", "handbook", "README.md"), "# Handbook, published\n");
    await rm(note);
    const after = await commit;
    expect(after).not.toBe(before);
    // What the host kept of a read is let go of on request: the tree is read from disk again.
    host.forget(HANDBOOK);
    expect((await host.getTree(HANDBOOK, after)).entries.map((entry) => entry.path)).toEqual([
      "README.md",
    ]);
  });
});
