import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, describe, expect, it } from "vitest";
import { watchDirectory } from "./local.js";
import { newDirectory } from "./testing/pack.js";

// The directory `skillcdn serve` reads again as it changes (serve.test.ts shows it served): what
// is told as a change, and that the watch outlives what happens to the directory.

const closing: { close(): void }[] = [];
afterEach(() => {
  for (const watched of closing.splice(0)) watched.close();
});

/** The directory watched with short waits, and what it was told. */
function watching(root: string, changed: () => Promise<void> = async () => {}) {
  const told = { changes: 0, failures: [] as unknown[] };
  closing.push(
    watchDirectory(
      root,
      () => {
        told.changes += 1;
        return changed();
      },
      { failed: (error) => told.failures.push(error), delayMs: 10, livenessMs: 20 },
    ),
  );
  return told;
}

/** What comes to hold in a moment, longer on a machine that is busy. */
const soon = <T>(value: () => T | Promise<T>) => expect.poll(value, { timeout: 4_000 });

/** Changes a file until it is told: a system may take a moment to begin to watch. */
async function changeUntil(file: string, told: () => boolean): Promise<void> {
  let text = 0;
  await soon(async () => {
    await writeFile(file, String(text++));
    await sleep(50);
    return told();
  }).toBe(true);
}

describe("a directory that is watched", () => {
  it("is read by one read at a time, and once more for what changed during it", async () => {
    const root = await newDirectory();
    let finish = (): void => {};
    const told = watching(root, () => new Promise((resolve) => (finish = resolve)));
    await changeUntil(join(root, "a.md"), () => told.changes > 0);
    // The first read is still going on, whatever changes.
    await changeUntil(join(root, "b.md"), () => true);
    await sleep(100);
    expect(told.changes).toBe(1);
    finish();
    await soon(() => told.changes).toBe(2);
  });

  it("is not read again for what the index leaves out", async () => {
    const root = await newDirectory();
    for (const folder of [".git", "node_modules"]) await mkdir(join(root, folder));
    const told = watching(root);
    await changeUntil(join(root, "a.md"), () => told.changes > 0);
    await sleep(100);
    const before = told.changes;
    await writeFile(join(root, ".git", "index"), "a commit");
    await writeFile(join(root, "node_modules", "left.md"), "# Left");
    await sleep(100);
    expect(told.changes).toBe(before);
  });

  it("is read on after a read that failed, which is told", async () => {
    const root = await newDirectory();
    const broken = new Error("the index could not be built");
    const told = watching(root, async () => {
      if (told.failures.length === 0) throw broken;
    });
    await changeUntil(join(root, "a.md"), () => told.failures.length > 0);
    const before = told.changes;
    await changeUntil(join(root, "a.md"), () => told.changes > before);
    expect(told.failures).toEqual([broken]);
  });

  it("is watched again once another is made in its place, or the first one there", async () => {
    const root = join(await newDirectory(), "pack");
    const told = watching(root);
    expect(told.failures).toMatchObject([{ code: "ENOENT" }]);
    await mkdir(root);
    await soon(() => told.changes).toBeGreaterThan(0);

    await rename(root, `${root}-before`);
    await mkdir(root);
    const before = told.changes;
    await soon(() => told.changes).toBeGreaterThan(before);
    // It is the new one that is watched now.
    const again = told.changes;
    await changeUntil(join(root, "a.md"), () => told.changes > again);
  });
});
