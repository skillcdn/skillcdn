import { createHash } from "node:crypto";
import { lstat, readdir } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import {
  type AddressHost,
  type AddressRef,
  type ArchiveFile,
  type ArchiveRequest,
  type GitHost,
  GitHostError,
  type HostRepository,
  type IndexLimits,
  LOCAL_HOST_KEY,
  type RepoCoordinates,
  type RepoPath,
  type RepoTree,
} from "@skillcdn/core";
import {
  bytesOf,
  type LocalFile,
  openWorkingTreeFile,
  readWorkingTree,
  type WorkingTreeFile,
} from "@skillcdn/indexer";
import { generationOf, swapSettled, swapUnderWay } from "../publish/store.js";
import { type PackLocks, packLockKey } from "./pack-locks.js";

// The git-host port over a directory of the deployment's own filesystem (ADR-0071): the packs
// an installation keeps where no git host can be read from, each a directory `<owner>/<name>`
// under the configured root, served at `/local/<owner>/<name>` as a repository is. A working
// tree has no commits, so the hash of its tree stands in for one: the same files are the same
// commit, and a changed file is a new one, indexed when it is next asked for while the one
// before answers (ADR-0068). Nothing in a directory is executed, and nothing outside the root is
// ever read: the names of an address are the grammar's, and the root is resolved once. The
// files the reading rules do not read as text are read from disk when something asks for their
// bytes, and sent as they are by the route of ADR-0077.
//
// A deployment that takes published packs exchanges the tree of a pack by two moves (ADR-0173).
// A read never sees the instant between them, nor one half of each tree: within the process the
// read and the swap take the pack's lock in turn, and across processes the swap leaves a note on
// disk for as long as it lasts, which a read that finds no pack, or read a tree while one was
// exchanged, waits for and reads again.

export interface DirectoryHostOptions {
  /** The directory whose children are the owners, and their children the packs. */
  readonly root: string;
  /** What is read of a file: the indexer's limits, as a commit is read under them. */
  readonly limits: IndexLimits;
  /**
   * What a pack of the directory is to everyone now, as its settings say (ADR-0180): public
   * unless said. Private, a pack is served to nobody in particular, and read with a token, a
   * grant or a role that reads it (ADR-0088, ADR-0172).
   */
  readonly visibility?:
    | ((pack: { readonly owner: string; readonly name: string }) => Promise<"public" | "private">)
    | undefined;
  /** The locks a publish of this process swaps a pack's tree under (ADR-0173); left out, reads take none. */
  readonly locks?: PackLocks | undefined;
}

/** The git-host port over a directory, and what a publish asks of it besides. */
export interface DirectoryHost extends GitHost {
  /** Lets go of the last read of a pack, so that the next question reads the directory. */
  forget(coordinates: Pick<RepoCoordinates, "owner" | "repo">): void;
}

interface Read {
  readonly commit: string;
  readonly files: readonly LocalFile[];
  readonly byHash: ReadonlyMap<string, LocalFile>;
}

/** What a name of a `local` address may be (specs/address.md): the parser's rule, kept here too. */
const NAME = /^[a-z0-9_][a-z0-9._-]{0,99}$/i;

/** The commit a working tree stands in for: the hash of its paths and the hashes of their bytes. */
function commitOf(files: readonly LocalFile[]): string {
  const tree = createHash("sha1");
  for (const file of files) {
    tree.update(`${file.entry.type} ${file.entry.hash} ${file.entry.size} ${file.entry.path}\n`);
  }
  return tree.digest("hex");
}

const notFound = (what: string) => new GitHostError("not_found", what);

/**
 * The directory of a pack under `root`, or nothing, in the words of any name that is nothing:
 * the names are the grammar's, and the directory is under the root or it is not a pack.
 */
async function packDirectoryOf(root: string, coordinates: RepoCoordinates): Promise<string> {
  const { host, owner, repo } = coordinates;
  if (host !== LOCAL_HOST_KEY || !NAME.test(owner) || !NAME.test(repo)) {
    throw notFound("no such pack");
  }
  const directory = join(root, owner, repo);
  if (!directory.startsWith(`${root}${sep}`)) {
    throw notFound("no such pack");
  }
  // The owner and the pack are directories of their own, not links: a link would lead the
  // address out of the root, which `listDirectoryPacks` and the reads of a tree never follow.
  // `lstat` takes a junction of Windows for a link too.
  const there = async (): Promise<boolean> => {
    for (const level of [join(root, owner), directory]) {
      const info = await lstat(level).catch(() => undefined);
      if (info === undefined || info.isSymbolicLink() || !info.isDirectory()) {
        return false;
      }
    }
    return true;
  };
  if (await there()) {
    return directory;
  }
  // A pack whose tree another process is exchanging right now is there in a moment (ADR-0173):
  // the answer of this instant would be remembered as a name that is nothing.
  const pack = { owner, name: repo };
  if (await swapUnderWay(root, pack)) {
    await swapSettled(root, pack);
    if (await there()) {
      return directory;
    }
  }
  throw notFound("no such pack");
}

/**
 * A file of a pack of the directory, opened for its bytes to be sent as they are (ADR-0077):
 * under the pack's directory and through no symbolic link, else nothing. Whether the file is
 * one the pack serves is the caller's to know, from the index.
 */
export async function openPackFile(
  root: string,
  coordinates: RepoCoordinates,
  path: RepoPath,
): Promise<WorkingTreeFile | undefined> {
  try {
    return await openWorkingTreeFile(await packDirectoryOf(resolve(root), coordinates), path);
  } catch {
    return undefined;
  }
}

/**
 * The packs on disk under the root, by the names an address gives them, at most `limit`: the
 * directories `<owner>/<name>` whose names are the grammar's. A symbolic link is no pack, as
 * none is followed anywhere else, and a root that cannot be listed holds none.
 */
export async function listDirectoryPacks(
  root: string,
  limit: number,
): Promise<{ readonly owner: string; readonly name: string }[]> {
  const directoriesOf = async (directory: string): Promise<string[]> => {
    try {
      const children = await readdir(directory, { withFileTypes: true });
      return children
        .filter((child) => child.isDirectory() && NAME.test(child.name))
        .map((child) => child.name)
        .sort();
    } catch {
      return [];
    }
  };
  const base = resolve(root);
  const packs: { owner: string; name: string }[] = [];
  for (const owner of await directoriesOf(base)) {
    for (const name of await directoriesOf(join(base, owner))) {
      if (packs.length >= limit) {
        return packs;
      }
      packs.push({ owner, name });
    }
  }
  return packs;
}

/** How often a tree is read again because it was exchanged while it was read. */
const READ_TRIES = 3;

export function createDirectoryHost(options: DirectoryHostOptions): DirectoryHost {
  const root = resolve(options.root);
  /** The last read of each pack, by `owner/name`: what `getTree` and `readBlob` answer from. */
  const reads = new Map<string, Read>();
  const keyOf = (coordinates: RepoCoordinates): string =>
    `${coordinates.owner}/${coordinates.repo}`;

  /** Runs under the lock of the pack, where this process publishes; as it is, where it does not. */
  const locked = <T>(coordinates: RepoCoordinates, work: () => Promise<T>): Promise<T> =>
    options.locks === undefined
      ? work()
      : options.locks.run(packLockKey(coordinates.owner, coordinates.repo), work);

  /** The files of the pack, as one tree: read again when the tree was exchanged meanwhile. */
  const filesOf = async (coordinates: RepoCoordinates): Promise<LocalFile[]> => {
    const pack = { owner: coordinates.owner, name: coordinates.repo };
    for (let attempt = 1; ; attempt += 1) {
      const before = await generationOf(root, pack);
      const directory = await packDirectoryOf(root, coordinates);
      let files: LocalFile[];
      try {
        files = (await readWorkingTree(directory, options.limits)).files;
      } catch (error) {
        throw new GitHostError("transient", "the directory could not be read", { cause: error });
      }
      const exchanged =
        (await swapUnderWay(root, pack)) || (await generationOf(root, pack)) !== before;
      if (!exchanged || attempt >= READ_TRIES) {
        return files;
      }
      await swapSettled(root, pack);
    }
  };

  const read = (coordinates: RepoCoordinates): Promise<Read> =>
    locked(coordinates, () => readUnlocked(coordinates));

  const readUnlocked = async (coordinates: RepoCoordinates): Promise<Read> => {
    const files = await filesOf(coordinates);
    const made: Read = {
      commit: commitOf(files),
      files,
      byHash: new Map(files.map((file) => [file.entry.hash, file])),
    };
    reads.set(keyOf(coordinates), made);
    return made;
  };

  /** The read a commit names: the last one when it is of that commit, else the directory read again. */
  const readAt = async (coordinates: RepoCoordinates, commit: string): Promise<Read> => {
    const current = reads.get(keyOf(coordinates));
    const read_ = current?.commit === commit ? current : await read(coordinates);
    if (read_.commit !== commit) {
      // The files changed between the request that resolved them and this one: the index of
      // that moment cannot be built any more, and the next request resolves what is there now.
      throw new GitHostError("transient", "the directory changed while it was read");
    }
    return read_;
  };

  /** The bytes of a file of a read: read with the tree, or from disk now; a file that changed meanwhile is a changed directory. */
  const bytesOfFile = async (file: LocalFile): Promise<Uint8Array | undefined> => {
    try {
      return await bytesOf(file);
    } catch (error) {
      throw new GitHostError("transient", "the directory changed while it was read", {
        cause: error,
      });
    }
  };

  return {
    forget(coordinates): void {
      reads.delete(`${coordinates.owner}/${coordinates.repo}`);
    },
    async getRepository(coordinates): Promise<HostRepository> {
      await locked(coordinates, () => packDirectoryOf(root, coordinates));
      return {
        hostRepoId: keyOf(coordinates),
        owner: { hostAccountId: coordinates.owner, login: coordinates.owner, kind: "organization" },
        name: coordinates.repo,
        defaultBranch: "working",
        description: undefined,
        visibility:
          options.visibility === undefined
            ? "public"
            : await options.visibility({ owner: coordinates.owner, name: coordinates.repo }),
      };
    },
    async resolveRef(coordinates, ref: AddressRef | undefined): Promise<string> {
      // A working tree is what it is: no branch, tag or commit of it is addressed (ADR-0053).
      if (ref !== undefined) {
        throw notFound("a pack served from a directory has no refs");
      }
      return (await read(coordinates)).commit;
    },
    async getTree(coordinates, commit): Promise<RepoTree> {
      const { files } = await readAt(coordinates, commit);
      return { entries: files.map((file) => file.entry), truncated: false };
    },
    async readBlob(coordinates, hash, maxBytes): Promise<Uint8Array> {
      const current = reads.get(keyOf(coordinates)) ?? (await read(coordinates));
      const file = current.byHash.get(hash);
      if (file === undefined || (file.bytes === undefined && file.read === undefined)) {
        throw notFound("no such file in the pack");
      }
      if (file.entry.size > maxBytes) {
        throw new GitHostError("invalid", "the file is larger than the limit");
      }
      const bytes = await bytesOfFile(file);
      if (bytes === undefined) {
        throw notFound("no such file in the pack");
      }
      return bytes;
    },
    // The files were read with the tree, or are read from disk now: the archive is the same
    // bytes, in one pass.
    async *readArchive(coordinates, commit, request: ArchiveRequest): AsyncIterable<ArchiveFile> {
      const { files } = await readAt(coordinates, commit);
      let total = 0;
      for (const file of files) {
        if (
          (file.bytes === undefined && file.read === undefined) ||
          !request.wants(file.entry.path, file.entry.size)
        ) {
          continue;
        }
        const bytes = await bytesOfFile(file);
        if (bytes === undefined) {
          continue;
        }
        total += bytes.byteLength;
        if (total > request.maxArchiveBytes) {
          return;
        }
        yield { path: file.entry.path, bytes };
      }
    },
  };
}

/**
 * One git host over several, each answering for the addresses of its host key: the git host
 * for `gh`, the directory host for `local` (ADR-0071). A host that is not there is a name that
 * is nothing, in the same words as any other.
 */
export function routeGitHosts(hosts: Partial<Record<AddressHost, GitHost>>): GitHost {
  const hostOf = (coordinates: RepoCoordinates): GitHost => {
    const host = hosts[coordinates.host];
    if (host === undefined) {
      throw notFound("no such host");
    }
    return host;
  };
  // Every method rejects, as the port says, a host that is not there included.
  return {
    async getRepository(coordinates) {
      return hostOf(coordinates).getRepository(coordinates);
    },
    async resolveRef(coordinates, ref) {
      return hostOf(coordinates).resolveRef(coordinates, ref);
    },
    async getTree(coordinates, commit) {
      return hostOf(coordinates).getTree(coordinates, commit);
    },
    async readBlob(coordinates, hash, maxBytes) {
      return hostOf(coordinates).readBlob(coordinates, hash, maxBytes);
    },
    // A host without the bulk transport answers an empty archive: every file is then read one by one.
    async *readArchive(coordinates, commit, request) {
      const host = hostOf(coordinates);
      if (host.readArchive !== undefined) {
        yield* host.readArchive(coordinates, commit, request);
      }
    },
  };
}
