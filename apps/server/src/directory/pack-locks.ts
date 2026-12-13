/**
 * One lock per pack of the directory, within this process (ADR-0173): the swap that puts a
 * published tree in place and the read of that pack's tree take it in turn, so a reader sees
 * the tree before or the tree after and never the instant between. Work under one key runs in
 * the order it asked.
 */
export class PackLocks {
  readonly #tails = new Map<string, Promise<void>>();

  /** Runs `work` once everything asked under `key` before it has ended, whether it failed or not. */
  async run<T>(key: string, work: () => Promise<T>): Promise<T> {
    const before = this.#tails.get(key) ?? Promise.resolve();
    let release: () => void = () => undefined;
    const mine = new Promise<void>((done) => {
      release = done;
    });
    const tail = before.then(() => mine);
    this.#tails.set(key, tail);
    await before;
    try {
      return await work();
    } finally {
      release();
      if (this.#tails.get(key) === tail) {
        this.#tails.delete(key);
      }
    }
  }
}

/**
 * The key of a pack's lock: its names in lower case, since a file system that tells no case
 * apart holds `Acme/Handbook` and `acme/handbook` in one directory.
 */
export function packLockKey(owner: string, name: string): string {
  return `${owner}/${name}`.toLowerCase();
}
