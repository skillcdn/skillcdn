import { execFileSync } from "node:child_process";
import { mkdir, readdir, readFile, stat, utimes, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "./git-hash.js";
import {
  listPackedFiles,
  packFiles,
  packTar,
  type TarFailureCode,
  TarFileChangedError,
  type TarLimits,
  type UnpackedTar,
  unpackTar,
} from "./tar.js";
import { directoryOf } from "./testing/pack.js";

// The archive a pack travels as (ADR-0173): what our writer writes our reader reads back, what
// the tar of this machine writes it reads too, and what is no pack's archive is refused whole,
// by name, without a throw.

const LIMITS: TarLimits = { maxBytes: 4_194_304, maxFileBytes: 1_048_576, maxFiles: 100 };
const BLOCK = 512;
const text = (value: string): Uint8Array => new TextEncoder().encode(value);

async function* chunksOf(bytes: Uint8Array, size = 1000): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < bytes.byteLength; at += size) {
    yield bytes.subarray(at, at + size);
  }
}

async function collect(source: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of source) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

interface RawEntry {
  readonly name: string | Uint8Array;
  readonly data?: Uint8Array;
  readonly type?: string;
  readonly mtime?: number;
  readonly prefix?: string;
  /** The form of the header: POSIX ustar unless said. */
  readonly form?: "ustar" | "gnu" | "v7";
  /** The size the header claims, where it is to differ from the data. */
  readonly claims?: number;
  readonly mode?: number;
}

/** One entry as a tar writer would write it, by hand: its header block and its padded data. */
function raw(entry: RawEntry): Uint8Array {
  const data = entry.data ?? new Uint8Array(0);
  const block = new Uint8Array(BLOCK);
  const octal = (value: number, length: number): Uint8Array =>
    text(`${value.toString(8).padStart(length - 1, "0")}\u0000`);
  block.set(typeof entry.name === "string" ? text(entry.name) : entry.name, 0);
  block.set(octal(entry.mode ?? 0o644, 8), 100);
  block.set(octal(0, 8), 108);
  block.set(octal(0, 8), 116);
  block.set(octal(entry.claims ?? data.byteLength, 12), 124);
  block.set(octal(entry.mtime ?? 1_700_000_000, 12), 136);
  block.fill(0x20, 148, 156);
  block[156] = (entry.type ?? "0").charCodeAt(0);
  if (entry.form === "gnu") {
    block.set(text("ustar  \u0000"), 257);
  } else if (entry.form !== "v7") {
    block.set(text("ustar\u000000"), 257);
    block.set(text(entry.prefix ?? ""), 345);
  }
  let sum = 0;
  for (const byte of block) sum += byte;
  block.set(text(`${sum.toString(8).padStart(6, "0")}\u0000 `), 148);
  const padding = new Uint8Array((BLOCK - (data.byteLength % BLOCK)) % BLOCK);
  return Buffer.concat([block, data, padding]);
}

/** A pax extended header for the entry that follows. */
function pax(records: Record<string, string>): Uint8Array {
  const body = Object.entries(records)
    .map(([key, value]) => {
      const rest = ` ${key}=${value}\n`;
      let length = Buffer.byteLength(rest) + 1;
      while (String(length).length + Buffer.byteLength(rest) !== length) {
        length = String(length).length + Buffer.byteLength(rest);
      }
      return `${length}${rest}`;
    })
    .join("");
  return raw({ name: "PaxHeader/entry", type: "x", data: text(body) });
}

const END = new Uint8Array(BLOCK * 2);
const archiveOf = (...parts: Uint8Array[]): Uint8Array => Buffer.concat([...parts, END]);

async function unpack(
  archive: Uint8Array,
  limits: TarLimits = LIMITS,
): Promise<{ directory: string; result: Awaited<ReturnType<typeof unpackTar>> }> {
  const directory = await directoryOf();
  return { directory, result: await unpackTar({ source: chunksOf(archive), directory, limits }) };
}

async function unpacked(archive: Uint8Array, limits: TarLimits = LIMITS): Promise<UnpackedTar> {
  const { result } = await unpack(archive, limits);
  if (!result.ok) {
    throw new Error(`refused: ${JSON.stringify(result.error)}`);
  }
  return result.value;
}

async function refusedAs(
  archive: Uint8Array,
  limits: TarLimits = LIMITS,
): Promise<TarFailureCode[]> {
  const { result } = await unpack(archive, limits);
  if (result.ok) {
    throw new Error("the archive was taken");
  }
  expect(result.error.total).toBeGreaterThanOrEqual(result.error.failures.length);
  return result.error.failures.map((failure) => failure.code);
}

async function tree(): Promise<string> {
  const root = await directoryOf({
    "SKILLCDN.md": "---\nname: Manual\ndescription: A manual.\n---\n",
    "docs/one.md": "# One\n",
    "docs/empty.md": "",
    "docs/deep/block.bin": new Uint8Array(BLOCK * 3).fill(7),
    "docs/문서.md": "# 문서\n",
    "skills/draw/SKILL.md": "---\nname: draw\n---\n",
    ".git/HEAD": "ref: refs/heads/main\n",
    "skills/node_modules/left/index.js": "left out\n",
  });
  const time = new Date(1_700_000_000_000);
  await utimes(join(root, "docs", "one.md"), time, time);
  return root;
}

async function filesUnder(root: string, prefix = ""): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      found.push(...(await filesUnder(root, path)));
    } else {
      found.push(path);
    }
  }
  return found.sort();
}

describe("an archive written and read back", () => {
  it("round-trips the files of a directory, their bytes, digests and times", async () => {
    const root = await tree();
    const long = `${"a".repeat(90)}/${"b".repeat(90)}/${"c".repeat(120)}.md`;
    await mkdir(join(root, "a".repeat(90), "b".repeat(90)), { recursive: true });
    await writeFile(join(root, ...long.split("/")), "long\n");
    const { files, skipped } = await listPackedFiles(root);
    expect(skipped).toBe(2);
    expect(files.map((file) => file.path)).not.toContain(".git/HEAD");

    const archive = await collect(packFiles(files));
    expect(archive.byteLength % BLOCK).toBe(0);
    const { directory, result } = await unpack(archive);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(result.value.files.map((file) => file.path)).toEqual(files.map((file) => file.path));
    expect(result.value.leftOut).toEqual([]);
    expect(await filesUnder(directory)).toEqual([...files.map((file) => file.path)].sort());
    for (const file of result.value.files) {
      const bytes = await readFile(join(directory, ...file.path.split("/")));
      expect(file.size).toBe(bytes.byteLength);
      expect(file.sha256).toBe(sha256Hex(bytes));
      expect(bytes.equals(await readFile(join(root, ...file.path.split("/"))))).toBe(true);
    }
    expect(result.value.bytes).toBe(files.reduce((sum, file) => sum + file.size, 0));
    const one = result.value.files.find((file) => file.path === "docs/one.md");
    expect(one?.mtimeMs).toBe(1_700_000_000_000);
    expect((await stat(join(directory, "docs", "one.md"))).mtimeMs).toBe(1_700_000_000_000);
  });

  it("reads an archive compressed with gzip, told by its first bytes", async () => {
    const root = await tree();
    const archive = await collect(packFiles((await listPackedFiles(root)).files));
    const value = await unpacked(gzipSync(archive));
    expect(value.files.map((file) => file.path)).toContain("docs/문서.md");
  });

  it("reads what the tar of this machine writes, plain and compressed", async () => {
    const root = await tree();
    const long = `${"d".repeat(120)}/${"e".repeat(130)}.md`;
    await mkdir(join(root, "d".repeat(120)), { recursive: true });
    await writeFile(join(root, ...long.split("/")), "long\n");
    const work = await directoryOf();
    const expected = (await listPackedFiles(root)).files.map((file) => file.path);
    for (const [flags, name] of [
      ["-cf", "pack.tar"],
      ["-czf", "pack.tar.gz"],
    ] as const) {
      // Relative names with the working directory set: a tar of one kind takes a colon in a
      // path for a remote host, and both take these.
      execFileSync("tar", [flags, name, "-C", join("..", basename(root)), "."], {
        cwd: work,
        stdio: "pipe",
      });
      const made = await readFile(join(work, name));
      const { directory, result } = await unpack(made);
      if (!result.ok) throw new Error(JSON.stringify(result.error));
      expect(result.value.files.map((file) => file.path)).toEqual(expected);
      expect(result.value.leftOut).toEqual([".git", "skills/node_modules"]);
      expect((await readFile(join(directory, ...long.split("/")))).toString()).toBe("long\n");
      expect((await readFile(join(directory, "docs", "문서.md"))).toString()).toBe("# 문서\n");
    }
  });

  it("takes the GNU long name, the pax path and size, and a header without a magic", async () => {
    const long = `docs/${"n".repeat(180)}.md`;
    const value = await unpacked(
      archiveOf(
        raw({ name: "././@LongLink", type: "L", data: text(`${long}\u0000`), form: "gnu" }),
        raw({ name: long.slice(0, 100), data: text("gnu"), form: "gnu" }),
        pax({ path: "docs/과장된 이름.md", mtime: "1700000123.75", size: "3" }),
        raw({ name: "docs/short.md", data: text("pax") }),
        raw({ name: "old.md", data: text("v7"), form: "v7" }),
        raw({ name: "split.md", prefix: "skills/draw", data: text("prefix") }),
      ),
    );
    expect(value.files.map((file) => file.path)).toEqual(
      [long, "docs/과장된 이름.md", "old.md", "skills/draw/split.md"].sort(),
    );
    expect(value.files.find((file) => file.path === "docs/과장된 이름.md")?.mtimeMs).toBe(
      1_700_000_123_750,
    );
  });

  it("drops a leading ./, takes directories, and leaves the root's own entry", async () => {
    const { directory, result } = await unpack(
      archiveOf(
        raw({ name: "./", type: "5" }),
        raw({ name: "./docs/", type: "5", mode: 0o777 }),
        raw({ name: "./docs/a.md", data: text("a"), mode: 0o4777 }),
        raw({ name: "old-dir/", form: "v7" }),
        raw({ name: "docs", type: "5" }),
      ),
    );
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(result.value.files.map((file) => file.path)).toEqual(["docs/a.md"]);
    expect((await stat(join(directory, "old-dir"))).isDirectory()).toBe(true);
    expect((await stat(join(directory, "docs", "a.md"))).isFile()).toBe(true);
  });

  it("leaves .git and node_modules out and names them", async () => {
    const value = await unpacked(
      archiveOf(
        raw({ name: ".git/", type: "5" }),
        raw({ name: ".git/config", data: text("x") }),
        raw({ name: "tools/node_modules/pkg/index.js", data: text("x") }),
        raw({ name: "docs/a.md", data: text("a") }),
      ),
    );
    expect(value.files.map((file) => file.path)).toEqual(["docs/a.md"]);
    expect(value.leftOut).toEqual([".git", "tools/node_modules"]);
    expect(value.bytes).toBe(1);
  });
});

describe("an archive that is no pack's", () => {
  it("refuses links, devices, FIFOs and sparse files, by name", async () => {
    for (const [type, name] of [
      ["1", "hard"],
      ["2", "link"],
      ["3", "char"],
      ["4", "block"],
      ["6", "fifo"],
      ["S", "sparse"],
      ["V", "label"],
    ] as const) {
      const { result } = await unpack(
        archiveOf(raw({ name: "docs/a.md", data: text("a") }), raw({ name, type })),
      );
      if (result.ok) throw new Error(`${type} was taken`);
      expect(result.error.failures).toEqual([
        expect.objectContaining({ path: name, code: "entry_unsupported" }),
      ]);
    }
    expect(
      await refusedAs(
        archiveOf(
          pax({ "GNU.sparse.major": "1", "GNU.sparse.name": "docs/a.bin" }),
          raw({ name: "docs/a.bin", data: text("a") }),
        ),
      ),
    ).toEqual(["entry_unsupported"]);
  });

  it("refuses a path that leaves the pack or is none of one", async () => {
    for (const name of [
      "../outside.md",
      "docs/../../outside.md",
      "/etc/passwd",
      "C:/Windows/x.md",
      "c:evil.md",
      "docs\\a.md",
      "docs//a.md",
      "docs/./a.md",
      "docs/a\u0001.md",
      "docs/a\u202e.md",
      `${"x/".repeat(600)}a.md`,
    ]) {
      const entry =
        Buffer.byteLength(name) <= 100
          ? [raw({ name, data: text("x") })]
          : [pax({ path: name }), raw({ name: "long", data: text("x") })];
      expect(await refusedAs(archiveOf(...entry)), name).toEqual(["path_invalid"]);
    }
    expect(
      await refusedAs(
        archiveOf(raw({ name: new Uint8Array([0x64, 0xff, 0xfe]), data: text("x") })),
      ),
    ).toEqual(["path_invalid"]);
    // What is left out is checked as a path first: nothing gets out through a .git.
    expect(await refusedAs(archiveOf(raw({ name: ".git/../../x", data: text("x") })))).toEqual([
      "path_invalid",
    ]);
  });

  it("refuses a directory as it refuses a file, and makes none outside", async () => {
    const directory = (name: string) => raw({ name, type: "5" });
    const outside = `outside-${basename(await directoryOf())}`;
    const { directory: root, result } = await unpack(archiveOf(directory(`../${outside}/`)));
    expect(result.ok).toBe(false);
    await expect(stat(join(root, "..", outside))).rejects.toMatchObject({ code: "ENOENT" });
    for (const [code, ...entries] of [
      ["path_invalid", directory("/etc/")],
      ["path_unportable", directory("docs/aux/")],
      ["path_twin", directory("Docs/"), directory("docs/")],
      ["path_conflict", raw({ name: "docs", data: text("a") }), directory("docs/")],
    ] as const) {
      expect(await refusedAs(archiveOf(...entries)), code).toEqual([code]);
    }
  });

  it("refuses a name in an extended header that is not UTF-8, whatever the plain header says", async () => {
    const bytes = new Uint8Array([0x64, 0xff, 0xfe]);
    const record = Buffer.concat([text("12 path="), bytes, text("\n")]);
    for (const extended of [
      raw({ name: "././@LongLink", type: "L", data: bytes, form: "gnu" }),
      raw({ name: "PaxHeader/x", type: "x", data: record }),
    ]) {
      expect(await refusedAs(archiveOf(extended, raw({ name: "a.md", data: text("a") })))).toEqual([
        "path_invalid",
      ]);
    }
  });

  it("refuses a name not every file system holds", async () => {
    for (const name of [
      "docs/aux.md",
      "docs/NUL",
      "docs/a:b.md",
      "docs/what?.md",
      "docs/end.",
      "docs/end ",
    ]) {
      expect(await refusedAs(archiveOf(raw({ name, data: text("x") }))), name).toEqual([
        "path_unportable",
      ]);
    }
  });

  it("refuses two paths that differ only in case or composition, and a path taken twice", async () => {
    expect(
      await refusedAs(
        archiveOf(
          raw({ name: "Docs/a.md", data: text("a") }),
          raw({ name: "docs/b.md", data: text("b") }),
        ),
      ),
    ).toEqual(["path_twin"]);
    expect(
      await refusedAs(
        archiveOf(
          pax({ path: "docs/caf\u00e9.md" }),
          raw({ name: "one", data: text("a") }),
          pax({ path: "docs/cafe\u0301.md" }),
          raw({ name: "two", data: text("b") }),
        ),
      ),
    ).toEqual(["path_twin"]);
    expect(
      await refusedAs(
        archiveOf(
          raw({ name: "docs/a.md", data: text("a") }),
          raw({ name: "docs/a.md", data: text("b") }),
        ),
      ),
    ).toEqual(["path_conflict"]);
    expect(
      await refusedAs(
        archiveOf(
          raw({ name: "docs", data: text("a") }),
          raw({ name: "docs/a.md", data: text("b") }),
        ),
      ),
    ).toEqual(["path_conflict"]);
  });

  it("names every entry that failed and writes nothing after the first", async () => {
    const { directory, result } = await unpack(
      archiveOf(
        raw({ name: "docs/a.md", data: text("a") }),
        raw({ name: "link", type: "2" }),
        raw({ name: "docs/b.md", data: text("b") }),
        raw({ name: "../c.md", data: text("c") }),
      ),
    );
    if (result.ok) throw new Error("taken");
    expect(result.error.failures.map((failure) => [failure.path, failure.code])).toEqual([
      ["link", "entry_unsupported"],
      ["../c.md", "path_invalid"],
    ]);
    expect(result.error.total).toBe(2);
    expect(await filesUnder(directory)).toEqual(["docs/a.md"]);
  });

  it("stops at the limits, counted on what is unpacked", async () => {
    const big = new Uint8Array(LIMITS.maxFileBytes + 1);
    expect(await refusedAs(archiveOf(raw({ name: "big.bin", data: big })))).toEqual([
      "file_too_large",
    ]);
    const small: TarLimits = { maxBytes: 3000, maxFileBytes: 2000, maxFiles: 3 };
    expect(
      await refusedAs(
        archiveOf(
          raw({ name: "a.bin", data: new Uint8Array(1600) }),
          raw({ name: "b.bin", data: new Uint8Array(1600) }),
        ),
        small,
      ),
    ).toEqual(["archive_too_large"]);
    // What is left out counts as what is kept: an archive is bounded by what it makes be read.
    expect(
      await refusedAs(
        archiveOf(
          raw({ name: ".git/a.bin", data: new Uint8Array(1600) }),
          raw({ name: ".git/b.bin", data: new Uint8Array(1600) }),
        ),
        small,
      ),
    ).toEqual(["archive_too_large"]);
    // So does what no file is made of: the data of a directory or a link, and what follows the end.
    for (const type of ["5", "2"]) {
      const { result } = await unpack(
        archiveOf(raw({ name: "a", type, data: new Uint8Array(3200) })),
        small,
      );
      if (result.ok) throw new Error(`${type} was taken`);
      expect(result.error.failures.at(-1)?.code).toBe("archive_too_large");
    }
    const trailing = Buffer.concat([archiveOf(), new Uint8Array(8 * 1_048_576)]);
    expect(await refusedAs(trailing, small)).toEqual(["archive_too_large"]);
    expect(
      await refusedAs(
        archiveOf(...["a", "b", "c", "d"].map((name) => raw({ name, data: text("x") }))),
        small,
      ),
    ).toEqual(["too_many_files"]);
    const directories = Array.from({ length: 80 }, (_, at) => raw({ name: `d${at}/`, type: "5" }));
    expect(await refusedAs(archiveOf(...directories), small)).toEqual(["too_many_files"]);
  });

  it("stops a small compressed archive that unpacks huge at the limit, not after", async () => {
    // Sixty-four megabytes of zeros compress to some tens of kilobytes.
    const bomb = gzipSync(
      archiveOf(raw({ name: "zeros.bin", data: new Uint8Array(64 * 1_048_576) })),
    );
    expect(bomb.byteLength).toBeLessThan(200_000);
    const { directory, result } = await unpack(bomb, {
      maxBytes: 1_048_576,
      maxFileBytes: 1_048_576,
      maxFiles: 10,
    });
    if (result.ok) throw new Error("taken");
    expect(result.error.failures.map((failure) => failure.code)).toEqual(["archive_too_large"]);
    expect(await filesUnder(directory)).toEqual([]);
    // A header that claims less than it sends writes no more than it claims.
    const lying = await unpack(
      archiveOf(raw({ name: "a.bin", data: new Uint8Array(4096).fill(1), claims: 10 })),
    );
    expect(lying.result.ok).toBe(false);
  });

  it("refuses an archive cut short, wherever it is cut, and never throws", async () => {
    const whole = archiveOf(
      raw({ name: "docs/a.md", data: new Uint8Array(1500).fill(65) }),
      pax({ path: "docs/b.md" }),
      raw({ name: "b", data: new Uint8Array(700).fill(66) }),
    );
    for (const length of [0, 1, 100, 511, 512, 513, 1024, 2000, 2560, 2700, 3000, 3584, 4000]) {
      if (length >= whole.byteLength - BLOCK * 2) continue;
      const codes = await refusedAs(whole.subarray(0, length));
      expect(codes, String(length)).toEqual(["archive_truncated"]);
    }
    // Without its end mark an archive may be one that did not arrive whole.
    expect(await refusedAs(whole.subarray(0, whole.byteLength - BLOCK * 2))).toEqual([
      "archive_truncated",
    ]);
    const zipped = gzipSync(whole);
    expect(await refusedAs(zipped.subarray(0, zipped.byteLength - 20))).toEqual([
      "archive_truncated",
    ]);
  });

  it("refuses what is no archive at all", async () => {
    const noise = new Uint8Array(4096);
    for (let at = 0; at < noise.byteLength; at += 1) noise[at] = (at * 131 + 17) % 251;
    expect(await refusedAs(noise)).toEqual(["archive_unreadable"]);
    expect(await refusedAs(text("# A document\n".repeat(100)))).toEqual(["archive_unreadable"]);
    const brokenZip = gzipSync(archiveOf(raw({ name: "a.md", data: text("a") })));
    brokenZip.fill(0xaa, 12, 40);
    expect(await refusedAs(brokenZip)).toEqual(
      expect.arrayContaining([expect.stringMatching(/^archive_(unreadable|truncated)$/)]),
    );
    const badPax = raw({ name: "PaxHeader/x", type: "x", data: text("999 path=a\n") });
    expect(await refusedAs(archiveOf(badPax, raw({ name: "a.md", data: text("a") })))).toEqual([
      "archive_unreadable",
    ]);
    const badSize = archiveOf(pax({ size: "-1" }), raw({ name: "a.md", data: text("a") }));
    expect(await refusedAs(badSize)).toEqual(["archive_unreadable"]);
    const hugePax = raw({ name: "PaxHeader/x", type: "x", claims: 2_000_000 });
    expect(await refusedAs(archiveOf(hugePax))).toEqual(["archive_unreadable"]);
    const badChecksum = raw({ name: "a.md", data: text("a") });
    badChecksum[150] = 0x37;
    expect(await refusedAs(archiveOf(badChecksum))).toEqual(["archive_unreadable"]);
  });

  it("rejects with the source's own failure when the way fails, not the archive", async () => {
    async function* failing(): AsyncGenerator<Uint8Array> {
      yield raw({ name: "a.md", data: text("a") });
      throw new Error("the connection was lost");
    }
    const directory = await directoryOf();
    await expect(unpackTar({ source: failing(), directory, limits: LIMITS })).rejects.toThrow(
      "the connection was lost",
    );
  });
});

describe("writing an archive", () => {
  it("rejects when a file gives other bytes than it was announced with", async () => {
    const short = packTar([
      { path: "a.md", size: 10, mtimeMs: 0, read: () => chunksOf(text("short")) },
    ]);
    await expect(collect(short)).rejects.toBeInstanceOf(TarFileChangedError);
    const long = packTar([
      { path: "a.md", size: 2, mtimeMs: 0, read: () => chunksOf(text("longer")) },
    ]);
    await expect(collect(long)).rejects.toBeInstanceOf(TarFileChangedError);
  });

  it("says a size the plain header cannot hold in an extended one", async () => {
    const size = 8 ** 11 + 5;
    const header = packTar([{ path: "big.bin", size, mtimeMs: 0, read: () => chunksOf(text("")) }]);
    const first: Uint8Array[] = [];
    try {
      for await (const chunk of header) {
        first.push(chunk);
        if (first.length === 4) break;
      }
    } catch {
      // The file gives nothing: only the headers are looked at.
    }
    expect(Buffer.concat(first).toString("latin1")).toContain(`size=${size}\n`);
  });
});
