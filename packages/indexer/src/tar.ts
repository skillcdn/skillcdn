import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readdir, stat, utimes } from "node:fs/promises";
import { join } from "node:path";
import { pipeline, Readable } from "node:stream";
import { createGunzip } from "node:zlib";
import { err, ok, parseRepoPath, type RepoPath, type Result } from "@skillcdn/core";
import { isLeftOut } from "./read-directory.js";

// A pack as one archive (ADR-0173): the tree of a directory written as tar, and a tar read back
// into a directory, by a reader and a writer of our own. An archive is untrusted data: only
// regular files and directories are taken, every path is checked before anything is written,
// the sizes are counted on the unpacked bytes as they arrive, and nothing of an archive is held
// in memory beyond a buffer and the names. The formats read are the ones the tar commands write:
// ustar, pax extended headers and the GNU long-name entry, gzip-compressed or not.

/** What an archive may hold. */
export interface TarLimits {
  /** The bytes of all its files together as unpacked, those left out included. */
  readonly maxBytes: number;
  /** The bytes of one file. */
  readonly maxFileBytes: number;
  /** How many files, those left out included. */
  readonly maxFiles: number;
}

export type TarFailureCode =
  | "archive_unreadable"
  | "archive_truncated"
  | "archive_too_large"
  | "too_many_files"
  | "file_too_large"
  | "entry_unsupported"
  | "path_invalid"
  | "path_unportable"
  | "path_twin"
  | "path_conflict";

/** What was wrong with one entry of an archive, or with the archive: then `path` is empty. */
export interface TarFailure {
  readonly path: string;
  readonly code: TarFailureCode;
  readonly message: string;
}

/** An archive that was not unpacked: what failed, the first of them by name, and how many in all. */
export interface TarRefusal {
  readonly failures: readonly TarFailure[];
  readonly total: number;
}

/** A file an archive held, as it was written: its digest is computed while it is received. */
export interface UnpackedFile {
  readonly path: RepoPath;
  readonly size: number;
  readonly sha256: string;
  /** The time the archive gives the file, which the written file carries. */
  readonly mtimeMs: number;
}

export interface UnpackedTar {
  /** The files, in byte order of path. */
  readonly files: readonly UnpackedFile[];
  /** The bytes of those files together. */
  readonly bytes: number;
  /** The entries left out as a reader of a directory leaves them out: the topmost path of each. */
  readonly leftOut: readonly string[];
}

export interface UnpackTarOptions {
  /** The archive: tar, or tar compressed with gzip, told by its first bytes. */
  readonly source: AsyncIterable<Uint8Array>;
  /** Where the files go: a directory of the caller's own, empty, which exists. */
  readonly directory: string;
  readonly limits: TarLimits;
}

/** How many failures an answer names; the rest are counted. */
export const TAR_NAMED_FAILURES = 50;
/** How many left-out paths an answer names. */
export const TAR_NAMED_LEFT_OUT = 50;

const BLOCK = 512;
/** An extended header or a long name of more than this is no pack's: read into memory, so bounded. */
const MAX_EXTENDED_BYTES = 1_048_576;
const CHUNK = 65_536;
/** The latest time a file is given: the end of year 9999, past which a date cannot be written. */
const MAX_TIME_MS = 253_402_300_799_000;
/** The largest number an octal size field of eleven digits holds. */
const MAX_OCTAL_SIZE = 8 ** 11 - 1;

const EMPTY = new Uint8Array(0);
const utf8 = new TextDecoder("utf-8", { fatal: true });

/** The archive's source failed while it was read: the cause says whether it was the archive or the way. */
class SourceFailure extends Error {
  readonly code = "indexer.tar_source_failed";
}

/** The bytes of a source, taken in the pieces a tar is made of. */
class Bytes {
  readonly #chunks: AsyncIterator<Uint8Array>;
  #held: Uint8Array = EMPTY;
  #done = false;

  constructor(source: AsyncIterable<Uint8Array>) {
    this.#chunks = source[Symbol.asyncIterator]();
  }

  /** The next bytes, at most `most` of them; `undefined` at the end. */
  async some(most: number): Promise<Uint8Array | undefined> {
    while (this.#held.byteLength === 0) {
      if (this.#done) {
        return undefined;
      }
      let next: IteratorResult<Uint8Array>;
      try {
        next = await this.#chunks.next();
      } catch (error) {
        this.#done = true;
        throw new SourceFailure("the archive could not be read", { cause: error });
      }
      if (next.done === true) {
        this.#done = true;
        return undefined;
      }
      this.#held = next.value;
    }
    const taken = this.#held.subarray(0, most);
    this.#held = this.#held.subarray(taken.byteLength);
    return taken;
  }

  /** Exactly `length` bytes; `undefined` when the source ends before them. */
  async exactly(length: number): Promise<Uint8Array | undefined> {
    if (length === 0) {
      return EMPTY;
    }
    const first = await this.some(length);
    if (first === undefined || first.byteLength === length) {
      return first;
    }
    const whole = new Uint8Array(length);
    whole.set(first);
    let filled = first.byteLength;
    while (filled < length) {
      const more = await this.some(length - filled);
      if (more === undefined) {
        return undefined;
      }
      whole.set(more, filled);
      filled += more.byteLength;
    }
    return whole;
  }

  /** Passes `length` bytes to `take` as they come; false when the source ends before them. */
  async pass(length: number, take?: (chunk: Uint8Array) => Promise<void> | void): Promise<boolean> {
    let left = length;
    while (left > 0) {
      const chunk = await this.some(Math.min(left, CHUNK));
      if (chunk === undefined) {
        return false;
      }
      left -= chunk.byteLength;
      await take?.(chunk);
    }
    return true;
  }

  async close(): Promise<void> {
    this.#done = true;
    await this.#chunks.return?.().catch(() => undefined);
  }
}

/** The source as tar: uncompressed when its first bytes say gzip, as it is otherwise. */
async function* inflated(source: AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
  const chunks = source[Symbol.asyncIterator]();
  const head: Uint8Array[] = [];
  let length = 0;
  while (length < 2) {
    const next = await chunks.next();
    if (next.done === true) {
      break;
    }
    head.push(next.value);
    length += next.value.byteLength;
  }
  const start = Buffer.concat(head);
  async function* whole(): AsyncGenerator<Uint8Array> {
    try {
      yield start;
      for (;;) {
        const next = await chunks.next();
        if (next.done === true) {
          return;
        }
        yield next.value;
      }
    } finally {
      await chunks.return?.().catch(() => undefined);
    }
  }
  if (start[0] === 0x1f && start[1] === 0x8b) {
    // The pipeline ends both streams when either fails, and the failure is what the read of
    // the last one rejects with.
    yield* pipeline(Readable.from(whole(), { objectMode: false }), createGunzip(), () => {});
  } else {
    yield* whole();
  }
}

interface Header {
  /** The name as the header spells it, with its prefix; `undefined` when it is not UTF-8. */
  readonly name: string | undefined;
  readonly size: number;
  readonly mtimeMs: number;
  readonly type: string;
}

/** A number field: octal digits, or the base-256 form a GNU tar writes for a large one. */
function numberOf(block: Uint8Array, start: number, length: number): number | undefined {
  const first = block[start] ?? 0;
  if ((first & 0x80) !== 0) {
    // A negative number, which only a time before 1970 is, reads as nothing.
    if (first === 0xff) {
      return 0;
    }
    let value = first & 0x7f;
    for (let at = start + 1; at < start + length; at += 1) {
      value = value * 256 + (block[at] ?? 0);
      if (value > Number.MAX_SAFE_INTEGER) {
        return undefined;
      }
    }
    return value;
  }
  let value = 0;
  let digits = false;
  for (let at = start; at < start + length; at += 1) {
    const byte = block[at] ?? 0;
    if (byte === 0 || byte === 0x20) {
      if (digits) break;
      continue;
    }
    if (byte < 0x30 || byte > 0x37) {
      return undefined;
    }
    digits = true;
    value = value * 8 + (byte - 0x30);
  }
  return value;
}

/** The text of a field up to its first NUL; `undefined` when it is not UTF-8. */
function textOf(block: Uint8Array, start: number, length: number): string | undefined {
  let end = start;
  while (end < start + length && block[end] !== 0) {
    end += 1;
  }
  try {
    return utf8.decode(block.subarray(start, end));
  } catch {
    return undefined;
  }
}

/** A header block read; `undefined` when its checksum does not hold or a number of it is none. */
function headerOf(block: Uint8Array): Header | undefined {
  const stored = numberOf(block, 148, 8);
  let sum = 0;
  for (let at = 0; at < BLOCK; at += 1) {
    sum += at >= 148 && at < 156 ? 0x20 : (block[at] ?? 0);
  }
  const size = numberOf(block, 124, 12);
  const seconds = numberOf(block, 136, 12);
  if (stored !== sum || size === undefined || seconds === undefined) {
    return undefined;
  }
  // The prefix belongs to the name in the POSIX form alone: a GNU header keeps times there.
  const posix = textOf(block, 257, 6) === "ustar" && block[263] === 0x30 && block[264] === 0x30;
  const name = textOf(block, 0, 100);
  const prefix = posix ? textOf(block, 345, 155) : "";
  return {
    name:
      name === undefined || prefix === undefined
        ? undefined
        : prefix.length === 0
          ? name
          : `${prefix}/${name}`,
    size,
    mtimeMs: seconds * 1000,
    type: block[156] === 0 ? "0" : String.fromCharCode(block[156] ?? 0),
  };
}

/** The records of a pax extended header, `<length> <key>=<value>\n` each; `undefined` when malformed. */
function paxRecordsOf(data: Uint8Array): Map<string, string> | undefined {
  const records = new Map<string, string>();
  let at = 0;
  while (at < data.byteLength) {
    let space = at;
    while (space < data.byteLength && data[space] !== 0x20) {
      space += 1;
    }
    let digits: string;
    try {
      digits = utf8.decode(data.subarray(at, space));
    } catch {
      return undefined;
    }
    const length = /^\d{1,9}$/.test(digits) ? Number(digits) : 0;
    const end = at + length;
    if (length <= space - at + 2 || end > data.byteLength || data[end - 1] !== 0x0a) {
      return undefined;
    }
    let record: string;
    try {
      record = utf8.decode(data.subarray(space + 1, end - 1));
    } catch {
      // A value that is not text is of a key nothing here reads, unless it is the path: then
      // the entry has no name that can be taken.
      const key = String.fromCharCode(...data.subarray(space + 1, Math.min(space + 6, end)));
      if (key === "path=") {
        records.set("path", "\u0000");
      }
      at = end;
      continue;
    }
    const equals = record.indexOf("=");
    if (equals <= 0) {
      return undefined;
    }
    records.set(record.slice(0, equals), record.slice(equals + 1));
    at = end;
  }
  return records;
}

const UNPORTABLE = /[<>:"|?*]/;
const DEVICE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

/** How a path is said in a failure: what cannot be shown replaced, and no longer than a line. */
function shown(name: string | undefined): string {
  if (name === undefined) {
    return "(a name that is not UTF-8)";
  }
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the control characters are what is replaced.
  const plain = name.replace(/[\u0000-\u001f\u007f-\u009f]/g, "?");
  return plain.length > 200 ? `${plain.slice(0, 200)}...` : plain;
}

type ArchivePath =
  | { readonly kind: "root" }
  | { readonly kind: "path"; readonly path: RepoPath; readonly leftOut: string | undefined }
  | { readonly kind: "refused"; readonly code: TarFailureCode; readonly message: string };

/**
 * The path of an entry as a path of the pack: relative, without a leading `./` and a trailing
 * slash, within what a path of a repository is, and one every file system holds as written.
 * Refused, never repaired past that: no `..`, no absolute path, no drive, no backslash, no
 * control character.
 */
function archivePathOf(name: string | undefined): ArchivePath {
  if (name === undefined) {
    return { kind: "refused", code: "path_invalid", message: "the name is not UTF-8" };
  }
  let text = name;
  while (text.startsWith("./")) {
    text = text.slice(2).replace(/^\/+/, "");
  }
  text = text.replace(/\/+$/, "");
  if (text === "" || text === ".") {
    return name.startsWith("/")
      ? { kind: "refused", code: "path_invalid", message: "the path is absolute" }
      : { kind: "root" };
  }
  if (/^[a-z]:/i.test(text)) {
    return { kind: "refused", code: "path_invalid", message: "the path names a drive" };
  }
  const parsed = parseRepoPath(text);
  if (!parsed.ok) {
    return { kind: "refused", code: "path_invalid", message: parsed.error.message };
  }
  const segments = text.split("/");
  const skippedAt = segments.findIndex(isLeftOut);
  if (skippedAt >= 0) {
    return {
      kind: "path",
      path: parsed.value,
      leftOut: segments.slice(0, skippedAt + 1).join("/"),
    };
  }
  for (const segment of segments) {
    if (
      UNPORTABLE.test(segment) ||
      segment.endsWith(".") ||
      segment.endsWith(" ") ||
      DEVICE_NAME.test(segment)
    ) {
      return {
        kind: "refused",
        code: "path_unportable",
        message:
          "a name holds one of < > : \" | ? *, ends in a dot or a space, or is a device's name: not every file system holds it",
      };
    }
  }
  return { kind: "path", path: parsed.value, leftOut: undefined };
}

/** What an entry that is neither a file nor a directory is called. */
function unsupportedOf(type: string): string {
  switch (type) {
    case "1":
      return "a hard link";
    case "2":
      return "a symbolic link";
    case "3":
    case "4":
      return "a device";
    case "6":
      return "a FIFO";
    case "S":
      return "a sparse file";
    default:
      return `an entry of a kind (${JSON.stringify(type)}) that is neither a file nor a directory`;
  }
}

/**
 * Unpacks a tar archive into `directory`: regular files and directories, written as plain ones
 * with the file times the archive gives, whatever modes and owners it names. Anything else in
 * it (a link, a device, a FIFO, a sparse file), a path that is not a pack's, two paths that
 * differ only in case, or a size over the limits refuses the whole archive: the answer names
 * what failed, entry by entry where it can, and the caller removes the directory. `.git` and
 * `node_modules` entries are left out and named. Rejects only when the directory cannot be
 * written or the source fails on the way; an archive that is cut short, damaged or no archive
 * at all is a refusal.
 */
export async function unpackTar(
  options: UnpackTarOptions,
): Promise<Result<UnpackedTar, TarRefusal>> {
  const { directory, limits } = options;
  const bytes = new Bytes(inflated(options.source));
  const failures: TarFailure[] = [];
  let failed = 0;
  const fail = (path: string, code: TarFailureCode, message: string): void => {
    failed += 1;
    if (failures.length < TAR_NAMED_FAILURES) {
      failures.push({ path, code, message });
    }
  };
  const refusal = (): Result<UnpackedTar, TarRefusal> => err({ failures, total: failed });
  const fatal = (code: TarFailureCode, message: string): Result<UnpackedTar, TarRefusal> => {
    fail("", code, message);
    return refusal();
  };
  const truncated = (): Result<UnpackedTar, TarRefusal> =>
    fatal(
      "archive_truncated",
      "the archive ends before its end: it did not arrive whole, or it is no tar archive",
    );

  const files: UnpackedFile[] = [];
  const leftOut = new Set<string>();
  /** Every path taken, by the spelling a file system that folds case and form would compare. */
  const taken = new Map<string, { path: string; file: boolean }>();
  const made = new Set<string>([""]);
  let entries = 0;
  let fileCount = 0;
  let dataBytes = 0;
  let keptBytes = 0;
  // Headers are bounded by their number, data by its bytes: together, everything read.
  const maxEntries = limits.maxFiles * 4 + 64;
  let nextName: string | undefined;
  let nextPax: Map<string, string> | undefined;

  /** Whether `path` can be taken as a file or a directory beside the paths before it. */
  const claim = (path: string, file: boolean): TarFailure | undefined => {
    const segments = path.split("/");
    for (let depth = 1; depth <= segments.length; depth += 1) {
      const part = segments.slice(0, depth).join("/");
      const last = depth === segments.length;
      const key = part.normalize("NFC").toLowerCase();
      const before = taken.get(key);
      if (before === undefined) {
        taken.set(key, { path: part, file: last && file });
        continue;
      }
      if (before.path !== part) {
        return {
          path,
          code: "path_twin",
          message: `differs from ${before.path} only in case or in how its characters are composed: a file system that takes them for one name would hold one of the two`,
        };
      }
      if (before.file || (last && file)) {
        return {
          path,
          code: "path_conflict",
          message: last
            ? "the archive holds this path twice, or as a file and as a directory"
            : `${part} is a file and a directory in the archive`,
        };
      }
    }
    return undefined;
  };

  const ensure = async (path: string): Promise<void> => {
    if (!made.has(path)) {
      await mkdir(join(directory, ...path.split("/")), { recursive: true });
      made.add(path);
    }
  };

  try {
    for (;;) {
      const block = await bytes.exactly(BLOCK);
      if (block === undefined) {
        return truncated();
      }
      if (block.every((byte) => byte === 0)) {
        break;
      }
      const header = headerOf(block);
      if (header === undefined) {
        return fatal(
          "archive_unreadable",
          "not a tar archive, or one damaged on the way: a header of it cannot be read",
        );
      }
      entries += 1;
      if (entries > maxEntries) {
        return fatal(
          "too_many_files",
          `the archive holds more entries than an upload of ${limits.maxFiles} files has`,
        );
      }
      const padding = (BLOCK - (header.size % BLOCK)) % BLOCK;

      if (
        header.type === "x" ||
        header.type === "g" ||
        header.type === "L" ||
        header.type === "K"
      ) {
        if (header.size > MAX_EXTENDED_BYTES) {
          return fatal(
            "archive_unreadable",
            `an extended header of the archive is larger than ${MAX_EXTENDED_BYTES} bytes`,
          );
        }
        dataBytes += header.size;
        const data = await bytes.exactly(header.size);
        if (data === undefined || !(await bytes.pass(padding))) {
          return truncated();
        }
        if (header.type === "x") {
          nextPax = paxRecordsOf(data);
          if (nextPax === undefined) {
            return fatal("archive_unreadable", "an extended header of the archive is malformed");
          }
        } else if (header.type === "L") {
          let end = data.byteLength;
          while (end > 0 && data[end - 1] === 0) {
            end -= 1;
          }
          try {
            nextName = utf8.decode(data.subarray(0, end));
          } catch {
            nextName = "\u0000";
          }
        }
        // A global header and a long link name say nothing a pack's files need.
        continue;
      }

      const named = nextPax?.get("path") ?? nextName ?? header.name;
      const name = named === "\u0000" ? undefined : named;
      const paxSize = nextPax?.get("size");
      const paxTime = nextPax?.get("mtime");
      const sparse =
        header.type === "S" ||
        (nextPax !== undefined && [...nextPax.keys()].some((key) => key.startsWith("GNU.sparse.")));
      nextName = undefined;
      nextPax = undefined;
      const size =
        paxSize === undefined ? header.size : /^\d{1,15}$/.test(paxSize) ? Number(paxSize) : -1;
      if (size < 0) {
        return fatal("archive_unreadable", "an extended header of the archive is malformed");
      }
      const seconds = paxTime === undefined ? Number.NaN : Number(paxTime);
      const mtimeMs = Math.min(
        MAX_TIME_MS,
        Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds * 1000 : header.mtimeMs)),
      );
      const dataPadding = (BLOCK - (size % BLOCK)) % BLOCK;
      const skip = async (): Promise<boolean> => bytes.pass(size + dataPadding);

      const directoryEntry = header.type === "5" || (header.type === "0" && name?.endsWith("/"));
      if (sparse || (header.type !== "0" && header.type !== "5")) {
        fail(
          shown(name),
          "entry_unsupported",
          `${unsupportedOf(sparse ? "S" : header.type)}: a pack's archive holds files and directories only`,
        );
        dataBytes += size;
        if (dataBytes > limits.maxBytes) {
          return fatal(
            "archive_too_large",
            `the archive unpacks to more than ${limits.maxBytes} bytes`,
          );
        }
        if (!(await skip())) {
          return truncated();
        }
        continue;
      }

      const at = archivePathOf(name);
      if (directoryEntry) {
        if (at.kind === "refused") {
          fail(shown(name), at.code, at.message);
        } else if (at.kind === "path" && at.leftOut !== undefined) {
          leftOut.add(at.leftOut);
        } else if (at.kind === "path") {
          const twin = claim(at.path, false);
          if (twin !== undefined) {
            fail(twin.path, twin.code, twin.message);
          } else if (failed === 0) {
            await ensure(at.path);
          }
        }
        // A directory has no data; one that says it has is skipped as it says.
        dataBytes += size;
        if (dataBytes > limits.maxBytes || !(await skip())) {
          return dataBytes > limits.maxBytes
            ? fatal(
                "archive_too_large",
                `the archive unpacks to more than ${limits.maxBytes} bytes`,
              )
            : truncated();
        }
        continue;
      }

      fileCount += 1;
      if (fileCount > limits.maxFiles) {
        return fatal("too_many_files", `the archive holds more than ${limits.maxFiles} files`);
      }
      dataBytes += size;
      if (dataBytes > limits.maxBytes) {
        return fatal(
          "archive_too_large",
          `the archive unpacks to more than ${limits.maxBytes} bytes`,
        );
      }
      let write: RepoPath | undefined;
      if (at.kind === "root") {
        fail(shown(name), "path_invalid", "a file has no name");
      } else if (at.kind === "refused") {
        fail(shown(name), at.code, at.message);
      } else if (at.leftOut !== undefined) {
        leftOut.add(at.leftOut);
      } else if (size > limits.maxFileBytes) {
        fail(
          at.path,
          "file_too_large",
          `${size} bytes: more than the ${limits.maxFileBytes} bytes one file of an upload may have`,
        );
      } else {
        const twin = claim(at.path, true);
        if (twin !== undefined) {
          fail(twin.path, twin.code, twin.message);
        } else {
          write = at.path;
        }
      }
      // After the first failure nothing more is written: the rest is read for what else fails.
      if (write === undefined || failed > 0) {
        if (!(await skip())) {
          return truncated();
        }
        continue;
      }
      const segments = write.split("/");
      await ensure(segments.slice(0, -1).join("/"));
      const absolute = join(directory, ...segments);
      const digest = createHash("sha256");
      // `wx`: a file is made, never written over, so that nothing an archive names twice or
      // that was there before is replaced.
      const handle = await open(absolute, "wx");
      let whole: boolean;
      try {
        whole = await bytes.pass(size, async (chunk) => {
          digest.update(chunk);
          await handle.write(chunk);
        });
      } finally {
        await handle.close();
      }
      if (!whole || !(await bytes.pass(dataPadding))) {
        return truncated();
      }
      const time = new Date(mtimeMs);
      await utimes(absolute, time, time);
      keptBytes += size;
      files.push({ path: write, size, sha256: digest.digest("hex"), mtimeMs });
    }
    // What follows the end mark is padding: read to the end, so that a compressed archive is
    // checked whole, and counted as everything else is.
    for (;;) {
      const rest = await bytes.some(CHUNK);
      if (rest === undefined) {
        break;
      }
      dataBytes += rest.byteLength;
      if (dataBytes > limits.maxBytes + CHUNK * 16) {
        return fatal(
          "archive_too_large",
          `the archive unpacks to more than ${limits.maxBytes} bytes`,
        );
      }
    }
  } catch (error) {
    if (!(error instanceof SourceFailure)) {
      throw error;
    }
    const cause = error.cause;
    const code = cause instanceof Error && "code" in cause ? String(cause.code) : "";
    // What zlib says of a compressed archive is about the archive; anything else is the way.
    if (code === "Z_BUF_ERROR") {
      return truncated();
    }
    if (code.startsWith("Z_")) {
      return fatal("archive_unreadable", "the compressed archive cannot be read: it is damaged");
    }
    throw cause;
  } finally {
    await bytes.close();
  }
  if (failed > 0) {
    return refusal();
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return ok({
    files,
    bytes: keptBytes,
    leftOut: [...leftOut].sort().slice(0, TAR_NAMED_LEFT_OUT),
  });
}

/** A file to be written into an archive. */
export interface TarFile {
  readonly path: string;
  readonly size: number;
  readonly mtimeMs: number;
  /** The bytes, exactly `size` of them. */
  readonly read: () => AsyncIterable<Uint8Array>;
}

/** A file changed while it was written into an archive: the archive cannot be finished. */
export class TarFileChangedError extends Error {
  readonly code = "indexer.tar_file_changed";
  readonly path: string;

  constructor(path: string) {
    super(`${path} changed while it was packed`);
    this.name = "TarFileChangedError";
    this.path = path;
  }
}

const encoder = new TextEncoder();

function writeText(block: Uint8Array, start: number, length: number, text: Uint8Array): void {
  block.set(text.subarray(0, length), start);
}

function writeOctal(block: Uint8Array, start: number, length: number, value: number): void {
  const digits = Math.min(value, 8 ** (length - 1) - 1)
    .toString(8)
    .padStart(length - 1, "0");
  block.set(encoder.encode(digits), start);
  block[start + length - 1] = 0;
}

/** A header block of a file of `size` bytes: `name` and `prefix` are ASCII that fits the fields. */
function headerBlock(
  name: Uint8Array,
  prefix: Uint8Array,
  size: number,
  seconds: number,
  type: string,
): Uint8Array {
  const block = new Uint8Array(BLOCK);
  writeText(block, 0, 100, name);
  writeOctal(block, 100, 8, 0o644);
  writeOctal(block, 108, 8, 0);
  writeOctal(block, 116, 8, 0);
  writeOctal(block, 124, 12, size);
  writeOctal(block, 136, 12, seconds);
  block.fill(0x20, 148, 156);
  block[156] = type.charCodeAt(0);
  block.set(encoder.encode("ustar\u000000"), 257);
  writeText(block, 345, 155, prefix);
  let sum = 0;
  for (const byte of block) {
    sum += byte;
  }
  block.set(encoder.encode(`${sum.toString(8).padStart(6, "0")}\u0000 `), 148);
  return block;
}

/** One record of a pax extended header: its length counts itself. */
function paxRecord(key: string, value: string): Uint8Array {
  const body = encoder.encode(` ${key}=${value}\n`);
  let length = body.byteLength + 1;
  while (String(length).length + body.byteLength !== length) {
    length = String(length).length + body.byteLength;
  }
  const record = new Uint8Array(length);
  record.set(encoder.encode(String(length)));
  record.set(body, length - body.byteLength);
  return record;
}

/** The blocks that stand before a file's bytes: its header, after an extended one where the plain one cannot say it. */
function headersOf(file: TarFile): Uint8Array[] {
  const path = encoder.encode(file.path);
  const seconds = Math.min(MAX_OCTAL_SIZE, Math.max(0, Math.floor(file.mtimeMs / 1000)));
  const ascii = path.every((byte) => byte >= 0x20 && byte < 0x7f);
  let name = path;
  let prefix: Uint8Array = EMPTY;
  let fits = ascii && path.byteLength <= 100;
  if (ascii && !fits) {
    // The name is split at a slash where both halves fit their fields.
    for (let at = path.byteLength - 1; at > 0; at -= 1) {
      if (path[at] === 0x2f && path.byteLength - at - 1 <= 100 && at <= 155) {
        name = path.subarray(at + 1);
        prefix = path.subarray(0, at);
        fits = name.byteLength > 0;
        break;
      }
    }
  }
  if (fits && file.size <= MAX_OCTAL_SIZE) {
    return [headerBlock(name, prefix, file.size, seconds, "0")];
  }
  const records = [
    ...(fits ? [] : [paxRecord("path", file.path)]),
    ...(file.size <= MAX_OCTAL_SIZE ? [] : [paxRecord("size", String(file.size))]),
  ];
  const data = Buffer.concat(records);
  // A reader that knows no extended header gets a name it can write: the last of the path.
  const fallback = encoder.encode(
    file.path
      .replace(/[^\x20-\x7e]/g, "_")
      .split("/")
      .at(-1)
      ?.slice(-100) ?? "file",
  );
  const plainName = fits ? name : fallback;
  const plainPrefix = fits ? prefix : EMPTY;
  return [
    headerBlock(encoder.encode("PaxHeader"), EMPTY, data.byteLength, seconds, "x"),
    data,
    new Uint8Array((BLOCK - (data.byteLength % BLOCK)) % BLOCK),
    headerBlock(plainName, plainPrefix, Math.min(file.size, MAX_OCTAL_SIZE), seconds, "0"),
  ];
}

/**
 * Writes files as a tar archive, as they are read: plain ustar, with a pax extended header
 * before a file whose path or size the plain header cannot say. Regular files only: their
 * directories are what their paths say. Rejects with {@link TarFileChangedError} when a file
 * gives other than the bytes it was announced with.
 */
export async function* packTar(
  files: Iterable<TarFile> | AsyncIterable<TarFile>,
): AsyncGenerator<Uint8Array> {
  for await (const file of files) {
    yield* headersOf(file);
    let sent = 0;
    if (file.size > 0) {
      for await (const chunk of file.read()) {
        sent += chunk.byteLength;
        if (sent > file.size) {
          throw new TarFileChangedError(file.path);
        }
        yield chunk;
      }
    }
    if (sent !== file.size) {
      throw new TarFileChangedError(file.path);
    }
    const padding = (BLOCK - (file.size % BLOCK)) % BLOCK;
    if (padding > 0) {
      yield new Uint8Array(padding);
    }
  }
  yield new Uint8Array(BLOCK * 2);
}

/** A file of a directory that an archive of it holds. */
export interface PackedFile {
  readonly path: RepoPath;
  readonly absolute: string;
  readonly size: number;
  readonly mtimeMs: number;
}

/**
 * The files of a directory that an archive of it holds, in byte order of path: what a reader
 * of the directory reads, so `.git`, `node_modules`, symbolic links, anything that is not a
 * regular file and a path that is none of a repository are left out, and counted.
 */
export async function listPackedFiles(
  directory: string,
): Promise<{ readonly files: PackedFile[]; readonly skipped: number }> {
  const files: PackedFile[] = [];
  let skipped = 0;
  const walk = async (current: string, prefix: string): Promise<void> => {
    const entries = await readdir(current, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const path = prefix.length === 0 ? entry.name : `${prefix}/${entry.name}`;
      const absolute = join(current, entry.name);
      if (isLeftOut(entry.name) || entry.isSymbolicLink()) {
        skipped += 1;
      } else if (entry.isDirectory()) {
        await walk(absolute, path);
      } else if (entry.isFile()) {
        const parsed = parseRepoPath(path);
        if (!parsed.ok) {
          skipped += 1;
          continue;
        }
        const info = await stat(absolute);
        files.push({ path: parsed.value, absolute, size: info.size, mtimeMs: info.mtimeMs });
      }
    }
  };
  await walk(directory, "");
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { files, skipped };
}

/** The files of a directory, as {@link listPackedFiles} lists them, as a tar archive read from disk as it is sent. */
export function packFiles(files: readonly PackedFile[]): AsyncGenerator<Uint8Array> {
  return packTar(
    files.map((file) => ({
      path: file.path,
      size: file.size,
      mtimeMs: file.mtimeMs,
      read: () =>
        createReadStream(file.absolute, {
          start: 0,
          end: file.size - 1,
        }) as AsyncIterable<Uint8Array>,
    })),
  );
}
