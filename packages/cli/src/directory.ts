import { lstat, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { formatAddress, parseAddress, REPO_MANIFEST_FILE } from "@skillcdn/core";
import { originOf } from "./credentials.js";

// What a working directory says about the pack its work reads: `.skillcdn.json` in it or in a
// directory above it, as `.nvmrc` and its kind are found (ADR-0056). Written by `skillcdn use`
// and meant to be committed, so that everyone who works in the checkout, and every agent they
// run in it, reads the same pack without saying so; a public repository whose file names a
// deployment of its own or a private pack leaves it out, and each clone is bound by hand. It names the pack's address and, where the
// pack is not at the default deployment, the deployment's origin; or, for a pack on this
// machine, the directory the pack is read from, relative to the file. Never a token or anything
// secret: a key this file does not know is dropped on reading.
//
// Whoever wrote the checkout wrote the file, and a read that names no pack follows it. So a
// directory it names is the checkout's to name where it stays in the directory the file is in,
// and elsewhere only where it is a pack, which was written to be read (ADR-0163).

/** The file's name, in the working directory or one above it. */
export const DIRECTORY_FILE = ".skillcdn.json";

/** How large the file may be before it is not read: three names, never more. */
const MAX_FILE_CHARS = 16 * 1024;
/** How long the path of a directory in the file may be. */
const MAX_DIRECTORY_CHARS = 4096;

export interface DirectorySettings {
  /** The canonical address of the pack the directory's work reads. */
  readonly pack: string;
  /** The origin of the deployment the pack is read at; the default deployment when left out. */
  readonly url?: string | undefined;
  /**
   * For a pack on this machine: the directory it is read from. Written relative to the file,
   * with forward slashes, and answered by a store as the absolute path it resolves to.
   */
  readonly directory?: string | undefined;
  /**
   * Where the settings were read: the path of the file, as a store that read one answers it.
   * Never written. The directory the file is in is the one a bound directory is held against.
   */
  readonly file?: string | undefined;
}

/** A bound directory that is not read: where it leads, and why. */
export interface BindingRefusal {
  /** The directory the binding leads to, with every link on the way resolved. */
  readonly directory: string;
  /** Why it is not read and how it is read after all: sentences that end the caller's own. */
  readonly reason: string;
}

/** Whether `directory` is `home` or below it; both as `realpath` answers them. */
function within(home: string, directory: string): boolean {
  const from = relative(home, directory);
  return from === "" || (!isAbsolute(from) && from !== ".." && !from.startsWith(`..${sep}`));
}

/**
 * Why a binding in `holder`, the directory its file is in, does not read `directory`, or nothing
 * where it does (ADR-0163). A directory in the holder or below it is read as it is. One outside
 * is read only where it is a pack: its manifest at its root, as a regular file. Links are
 * resolved before the two are compared, so a link inside that leads outside is outside, and a
 * link is no manifest. A directory that is not there is refused by the read, not here.
 */
export async function boundDirectoryRefusal(
  holder: string,
  directory: string,
): Promise<BindingRefusal | undefined> {
  const target = await realpath(directory).catch(() => undefined);
  if (target === undefined) {
    return undefined;
  }
  const home = await realpath(holder).catch(() => undefined);
  if (home !== undefined && within(home, target)) {
    return undefined;
  }
  const manifest = await lstat(join(target, REPO_MANIFEST_FILE)).catch(() => undefined);
  if (manifest?.isFile() === true) {
    return undefined;
  }
  return {
    directory: target,
    reason: `it is outside ${home ?? holder} and holds no ${REPO_MANIFEST_FILE} at its root as a file of its own, and a binding reads a directory outside the one ${DIRECTORY_FILE} is in only where it is a pack. Name the directory to the command to read it (skillcdn skills <directory>), or give it a ${REPO_MANIFEST_FILE}.`,
  };
}

export interface DirectoryStore {
  /** The settings of the working directory, or of the nearest directory above it that has them. */
  load(): Promise<DirectorySettings | undefined>;
  /** Writes the settings into the working directory and answers where. */
  save(settings: DirectorySettings): Promise<string>;
}

/** What a file says, with nothing but the two settings kept; nothing for anything else. */
export function parseDirectorySettings(json: unknown): DirectorySettings | undefined {
  if (typeof json !== "object" || json === null) {
    return undefined;
  }
  const { pack, url, directory } = json as {
    readonly pack?: unknown;
    readonly url?: unknown;
    readonly directory?: unknown;
  };
  if (typeof pack !== "string") {
    return undefined;
  }
  const address = parseAddress(pack.startsWith("/") ? pack : `/${pack}`);
  if (!address.ok) {
    return undefined;
  }
  if (url !== undefined && (typeof url !== "string" || originOf(url) !== url)) {
    return undefined;
  }
  if (
    directory !== undefined &&
    (typeof directory !== "string" ||
      directory.length === 0 ||
      directory.length > MAX_DIRECTORY_CHARS ||
      directory.includes("\0"))
  ) {
    return undefined;
  }
  return {
    pack: formatAddress(address.value),
    ...(url === undefined ? {} : { url }),
    ...(directory === undefined ? {} : { directory }),
  };
}

export function createDirectoryStore(cwd: string): DirectoryStore {
  return {
    async load() {
      let directory = cwd;
      for (;;) {
        const path = join(directory, DIRECTORY_FILE);
        let text: string | undefined;
        try {
          text = await readFile(path, "utf8");
        } catch {
          text = undefined;
        }
        if (text !== undefined) {
          if (text.length > MAX_FILE_CHARS) {
            return undefined;
          }
          let settings: DirectorySettings | undefined;
          try {
            settings = parseDirectorySettings(JSON.parse(text));
          } catch {
            return undefined;
          }
          if (settings === undefined) {
            return undefined;
          }
          // A directory is written relative to the file, wherever the command runs from.
          return {
            ...settings,
            ...(settings.directory === undefined
              ? {}
              : { directory: resolve(directory, settings.directory) }),
            file: path,
          };
        }
        const parent = dirname(directory);
        if (parent === directory) {
          return undefined;
        }
        directory = parent;
      }
    },
    async save(settings) {
      const path = join(cwd, DIRECTORY_FILE);
      const file = {
        pack: settings.pack,
        ...(settings.url === undefined ? {} : { url: settings.url }),
        ...(settings.directory === undefined ? {} : { directory: settings.directory }),
      };
      await writeFile(path, `${JSON.stringify(file, null, 2)}\n`);
      return path;
    },
  };
}

/** A store in memory, for a test. */
export function createMemoryDirectoryStore(initial?: DirectorySettings): DirectoryStore {
  let kept = initial;
  return {
    async load() {
      return kept;
    },
    async save(settings) {
      kept = settings;
      return `(memory)/${DIRECTORY_FILE}`;
    },
  };
}
