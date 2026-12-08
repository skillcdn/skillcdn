import {
  type ArchiveFile,
  type ArchiveRequest,
  type Clock,
  type GitHost,
  type GitHostDirectory,
  GitHostError,
  type GitHostKey,
  type RepoCoordinates,
} from "@skillcdn/core";

// What leaves the git host alone for a while (ADR-0156): a process-wide pause per credential
// once the host says its quota is spent, and the book of what is left alone until when that the
// worker's indexing ahead keeps as well.

/** How long a credential is left alone when the host limits it and names no time. */
export const RATE_LIMIT_PAUSE_MS = 60_000;
/** The longest a credential is left alone, whatever time the host names: its quota's window. */
export const MAX_RATE_LIMIT_PAUSE_MS = 60 * 60_000;
/** How many keys one book holds; the one left alone longest ago is forgotten first. */
const MAX_KEYS = 10_000;

/**
 * Keys left alone until an instant, in the process: bounded, the one left alone longest ago
 * forgotten first. Losing it costs a question to the host and nothing else.
 */
export class LeftAlone {
  readonly #clock: Clock;
  readonly #max: number;
  readonly #until = new Map<string, number>();

  constructor(clock: Clock, max = MAX_KEYS) {
    this.#clock = clock;
    this.#max = max;
  }

  /** Leaves `key` alone for `ms` from now, in place of whatever was said of it before. */
  leave(key: string, ms: number): void {
    this.#until.delete(key);
    this.#until.set(key, this.#clock.now().getTime() + ms);
    if (this.#until.size > this.#max) {
      const oldest = this.#until.keys().next().value;
      if (oldest !== undefined) {
        this.#until.delete(oldest);
      }
    }
  }

  /** How many milliseconds `key` is still left alone; 0 when it is not. */
  remaining(key: string): number {
    const until = this.#until.get(key);
    if (until === undefined) {
      return 0;
    }
    const left = until - this.#clock.now().getTime();
    if (left > 0) {
      return left;
    }
    this.#until.delete(key);
    return 0;
  }
}

/**
 * Whose quota a question is spent from: the deployment's own credential at a host, or the app's
 * installation on an account there. One that is spent says nothing of another.
 */
function credentialOf(coordinates: RepoCoordinates): string {
  return coordinates.credential === "installation"
    ? `${coordinates.host} installation ${coordinates.owner.toLowerCase()}`
    : `${coordinates.host} deployment`;
}

/** What answers in the host's place while a credential is left alone: what it said itself. */
function limited(ms: number): GitHostError {
  return new GitHostError("rate_limited", "the git host is rate limiting requests", {
    retryAfterSeconds: Math.max(1, Math.ceil(ms / 1000)),
  });
}

/** Runs one question with a credential, unless it is left alone, and notes a limit it meets. */
async function asking<T>(paused: LeftAlone, key: string, work: () => Promise<T>): Promise<T> {
  const left = paused.remaining(key);
  if (left > 0) {
    throw limited(left);
  }
  try {
    return await work();
  } catch (error) {
    noteLimit(paused, key, error);
    throw error;
  }
}

function noteLimit(paused: LeftAlone, key: string, error: unknown): void {
  if (error instanceof GitHostError && error.kind === "rate_limited") {
    const named =
      error.retryAfterSeconds === undefined ? undefined : error.retryAfterSeconds * 1000;
    paused.leave(key, Math.min(MAX_RATE_LIMIT_PAUSE_MS, named ?? RATE_LIMIT_PAUSE_MS));
  }
}

/**
 * The git host, asked nothing more with a credential once it said that credential is rate
 * limited, until the time it named or {@link RATE_LIMIT_PAUSE_MS} when it named none: each
 * question meanwhile is answered at once as rate limited, with the time left, as the host would
 * answer it, so that whatever stands in when the host cannot be asked stands in. `paused` is the
 * process's own, shared by everything that asks the host there.
 */
export function pauseOnRateLimit(host: GitHost, paused: LeftAlone): GitHost {
  const { readArchive } = host;
  return {
    getRepository: (coordinates) =>
      asking(paused, credentialOf(coordinates), () => host.getRepository(coordinates)),
    resolveRef: (coordinates, ref) =>
      asking(paused, credentialOf(coordinates), () => host.resolveRef(coordinates, ref)),
    getTree: (coordinates, commit) =>
      asking(paused, credentialOf(coordinates), () => host.getTree(coordinates, commit)),
    readBlob: (coordinates, hash, maxBytes) =>
      asking(paused, credentialOf(coordinates), () => host.readBlob(coordinates, hash, maxBytes)),
    ...(readArchive === undefined
      ? {}
      : {
          async *readArchive(
            coordinates: RepoCoordinates,
            commit: string,
            request: ArchiveRequest,
          ): AsyncGenerator<ArchiveFile> {
            const key = credentialOf(coordinates);
            const left = paused.remaining(key);
            if (left > 0) {
              throw limited(left);
            }
            try {
              yield* readArchive.call(host, coordinates, commit, request);
            } catch (error) {
              noteLimit(paused, key, error);
              throw error;
            }
          },
        }),
  };
}

/** The directory of the host's accounts, asked with the deployment's own credential, likewise. */
export function pauseDirectoryOnRateLimit(
  directory: GitHostDirectory,
  paused: LeftAlone,
): GitHostDirectory {
  const key = (host: GitHostKey): string => `${host} deployment`;
  return {
    getProfile: (host, login) => asking(paused, key(host), () => directory.getProfile(host, login)),
    listPublicRepositories: (host, login, page) =>
      asking(paused, key(host), () => directory.listPublicRepositories(host, login, page)),
  };
}
