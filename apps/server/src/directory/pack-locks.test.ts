import { describe, expect, it } from "vitest";
import { PackLocks, packLockKey } from "./pack-locks.js";

const tick = (): Promise<void> => new Promise((done) => setTimeout(done, 5));

describe("the lock of a pack", () => {
  it("runs what was asked under one key in turn, in the order it was asked", async () => {
    const locks = new PackLocks();
    const order: string[] = [];
    const work = (name: string) => async (): Promise<string> => {
      order.push(`${name} starts`);
      await tick();
      order.push(`${name} ends`);
      return name;
    };
    const answers = await Promise.all([
      locks.run("acme/handbook", work("first")),
      locks.run("acme/handbook", work("second")),
      locks.run("acme/handbook", work("third")),
    ]);
    expect(answers).toEqual(["first", "second", "third"]);
    expect(order).toEqual([
      "first starts",
      "first ends",
      "second starts",
      "second ends",
      "third starts",
      "third ends",
    ]);
  });

  it("holds up no other key, and goes on after work that failed", async () => {
    const locks = new PackLocks();
    let release: () => void = () => undefined;
    const held = locks.run(
      "acme/handbook",
      () =>
        new Promise<void>((done) => {
          release = done;
        }),
    );
    expect(await locks.run("acme/notes", async () => "free")).toBe("free");
    const failing = locks.run("acme/handbook", async () => {
      throw new Error("failed under the lock");
    });
    const after = locks.run("acme/handbook", async () => "after");
    release();
    await held;
    await expect(failing).rejects.toThrow("failed under the lock");
    expect(await after).toBe("after");
  });

  it("is one for a pack whatever the case of its names", () => {
    expect(packLockKey("Acme", "Handbook")).toBe("acme/handbook");
  });
});
