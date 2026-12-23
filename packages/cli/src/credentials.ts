import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  formatAddress,
  isGitHostAddress,
  LOCAL_HOST_KEY,
  localOwnerOfPath,
  localOwnerPath,
  parseAddress,
  ROOT_PATH,
} from "@skillcdn/core";

// Where the command keeps what `login` was given (ADR-0056, ADR-0059): for every deployment a
// person connected it to or gave it a token for, the deployment's origin, the repository the
// token reads where that is known, and the token, in the person's own configuration directory,
// readable by them alone where the system can say so. A token is a secret the deployment
// issued; this file is the one place it rests, and a token goes only to the origin it was kept
// for: the command resolves which deployment a read goes to first, and then looks for the
// login there, for the repository it reads, never the other way round. A login for the packs of
// a deployment's own directory (ADR-0179) names what its token reaches instead: one pack, the
// packs of an owner, or every pack, and whether it was asked to publish.

/** One login: a deployment, the repository the token reads when it reads one, and the token. */
export interface Login {
  /** The origin of the deployment, without a path. */
  readonly url: string;
  /**
   * The repository the token is good at, canonical (`/gh/owner/repo`), as a repository token
   * is, or what a token of the deployment's own directory reaches (`/local/owner/name`,
   * `/local/owner` or `/local`); `undefined` for a token given through standard input
   * without saying, which is tried at every repository of the deployment.
   */
  readonly repository?: string | undefined;
  /** `publish` for a token a person approved to publish (ADR-0179); left out for one that reads. */
  readonly may?: "publish" | undefined;
  readonly token: string;
  /** When the login was kept, when known. */
  readonly since: string | undefined;
}

/** A repository as a login names one: the address without its ref and path, canonical. */
export function repositoryOf(address: Parameters<typeof formatAddress>[0]): string {
  return formatAddress({ ...address, ref: undefined, path: ROOT_PATH });
}

/**
 * `text` as what a token of the deployment's own directory reaches, canonical: `/local`,
 * `/local/<owner>` or `/local/<owner>/<name>`; nothing for anything else.
 */
export function localReachIn(text: string): string | undefined {
  if (text === `/${LOCAL_HOST_KEY}`) {
    return text;
  }
  const owner = localOwnerOfPath(text);
  if (owner !== undefined) {
    return localOwnerPath(owner);
  }
  const parsed = parseAddress(text);
  return parsed.ok &&
    parsed.value.host === LOCAL_HOST_KEY &&
    parsed.value.ref === undefined &&
    parsed.value.path === ROOT_PATH
    ? formatAddress(parsed.value)
    : undefined;
}

/** `text` as a repository a login may name, or what it reaches of a directory, or nothing. */
function repositoryIn(text: string): string | undefined {
  const parsed = parseAddress(text);
  return parsed.ok &&
    isGitHostAddress(parsed.value) &&
    parsed.value.ref === undefined &&
    parsed.value.path === ROOT_PATH
    ? formatAddress(parsed.value)
    : localReachIn(text);
}

/**
 * Where a login for a repository or a pack may be kept, nearest first: the repository; or the
 * pack, its owner's packs and every pack of the directory.
 */
function placesOf(repository: string): string[] {
  const [, host, owner, name] = repository.split("/");
  if (host !== LOCAL_HOST_KEY) {
    return [repository];
  }
  return [
    ...(owner !== undefined && name !== undefined ? [`/${host}/${owner}/${name}`] : []),
    ...(owner !== undefined ? [`/${host}/${owner}`] : []),
    `/${host}`,
  ];
}

export interface Credentials {
  readonly logins: readonly Login[];
}

export const EMPTY_CREDENTIALS: Credentials = { logins: [] };

/** How large the file may be, in bytes: room for hundreds of logins with the longest tokens. */
export const MAX_FILE_BYTES = 1024 * 1024;
const MAX_TOKEN_LENGTH = 1024;

export interface CredentialStore {
  /**
   * What is kept, or nothing. A file that is there and cannot be read is a `CredentialsError`,
   * so that the command stops and never writes over what it did not understand.
   */
  load(): Promise<Credentials | undefined>;
  /**
   * Keeps the credentials, whole, and answers where. Those that make a larger file than `load`
   * reads are a `CredentialsError`, and the file stays as it was.
   */
  save(credentials: Credentials): Promise<string>;
}

export class CredentialsError extends Error {
  readonly code: "credentials.malformed" | "credentials.too_large" | "credentials.full";
  readonly path: string;

  constructor(code: CredentialsError["code"], path: string) {
    super(
      {
        "credentials.malformed": `The credentials file ${path} could not be read as one.`,
        "credentials.too_large": `The credentials file ${path} is larger than the command reads.`,
        "credentials.full": `The credentials file ${path} has no room for another login: forget one that is not used with skillcdn logout.`,
      }[code],
    );
    this.name = "CredentialsError";
    this.code = code;
    this.path = path;
  }
}

/**
 * A host a deployment can have, as the URL parser writes it: a name of letters, digits and
 * hyphens between dots (a name outside ASCII is written in its ASCII form), an IPv4 address,
 * which is such a name too, or an IPv6 address in brackets. The parser keeps more in a host,
 * `(`, `$`, `;`, a quote or a backtick among them, which no deployment's name holds and which
 * a shell reads in a line that names the origin.
 */
const DEPLOYMENT_HOST =
  /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*|\[[0-9a-f:.]+\])$/;

/**
 * An origin as the command keeps one: `https://host[:port]` or `http://host[:port]`, where the
 * host is a name, an IPv4 address or an IPv6 address in brackets. This is how an origin is
 * spelled and asks nothing: whether one written `http://` is on this machine or a private
 * network, the only places plain HTTP is spoken to, is asked before anything is sent to it
 * (ADR-0176, `plain-http.ts`).
 */
export function originOf(text: string): string | undefined {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return undefined;
  }
  if (url.username !== "" || url.password !== "") {
    return undefined;
  }
  if (!DEPLOYMENT_HOST.test(url.hostname)) {
    return undefined;
  }
  return url.origin;
}

/** What a file says, with nothing but the logins kept; nothing for anything else. */
export function parseCredentials(json: unknown): Credentials | undefined {
  if (typeof json !== "object" || json === null || !("logins" in json)) {
    return undefined;
  }
  const { logins } = json as { readonly logins?: unknown };
  if (!Array.isArray(logins)) {
    return undefined;
  }
  const read: Login[] = [];
  for (const login of logins as readonly unknown[]) {
    if (typeof login !== "object" || login === null) {
      return undefined;
    }
    const { url, repository, may, token, since } = login as {
      readonly url?: unknown;
      readonly repository?: unknown;
      readonly may?: unknown;
      readonly token?: unknown;
      readonly since?: unknown;
    };
    if (
      typeof url !== "string" ||
      originOf(url) !== url ||
      typeof token !== "string" ||
      token.length === 0 ||
      token.length > MAX_TOKEN_LENGTH ||
      (since !== undefined && typeof since !== "string") ||
      (may !== undefined && may !== "publish") ||
      (repository !== undefined &&
        (typeof repository !== "string" || repositoryIn(repository) !== repository))
    ) {
      return undefined;
    }
    read.push({
      url,
      ...(repository === undefined ? {} : { repository }),
      ...(may === undefined ? {} : { may }),
      token,
      since: since === undefined ? undefined : since.slice(0, 40),
    });
  }
  return { logins: read };
}

/** Whether two logins are for the same place: the same deployment, and the same repository or none. */
const samePlace = (a: Login, b: Pick<Login, "url" | "repository">): boolean =>
  a.url === b.url && (a.repository ?? undefined) === (b.repository ?? undefined);

/**
 * The login a read at a deployment presents: the one kept for the repository it reads, or for a
 * pack of the directory the one kept for the pack, its owner or every pack, nearest first; else
 * the one kept for the deployment without a repository; else none. To publish, one kept to
 * publish goes before the others.
 */
export function loginAt(
  credentials: Credentials,
  url: string,
  repository?: string | undefined,
  purpose: "read" | "publish" = "read",
): Login | undefined {
  const found = [...(repository === undefined ? [] : placesOf(repository)), undefined].flatMap(
    (place) => credentials.logins.filter((login) => samePlace(login, { url, repository: place })),
  );
  return (
    (purpose === "publish" ? found.find((login) => login.may === "publish") : undefined) ?? found[0]
  );
}

/** The login kept at a deployment for exactly this repository, or none: the one a new login replaces. */
export function keptAt(
  credentials: Credentials,
  url: string,
  repository: string | undefined,
): Login | undefined {
  return credentials.logins.find((kept) => samePlace(kept, { url, repository }));
}

/** With a login kept, in place of the one at the same deployment for the same repository. */
export function withLogin(credentials: Credentials, login: Login): Credentials {
  return {
    logins: [...credentials.logins.filter((kept) => !samePlace(kept, login)), login],
  };
}

/** Without the logins at a deployment: the one for a repository when one is named, else all of them. */
export function withoutLogin(
  credentials: Credentials,
  url: string,
  repository?: string | undefined,
): Credentials {
  return {
    logins: credentials.logins.filter((kept) =>
      repository === undefined ? kept.url !== url : !samePlace(kept, { url, repository }),
    ),
  };
}

const FILE_NAME = "credentials.json";

/** The directory the file lives in: under `XDG_CONFIG_HOME`, or `~/.config`. */
export function defaultConfigDir(
  env: Readonly<Record<string, string | undefined>>,
  home: string,
): string {
  const base = env.XDG_CONFIG_HOME;
  return join(base === undefined || base.length === 0 ? join(home, ".config") : base, "skillcdn");
}

export function createFileStore(directory: string, pid: number): CredentialStore {
  const path = join(directory, FILE_NAME);
  return {
    async load() {
      let size: number;
      try {
        size = (await stat(path)).size;
      } catch {
        return undefined;
      }
      if (size > MAX_FILE_BYTES) {
        throw new CredentialsError("credentials.too_large", path);
      }
      let json: unknown;
      try {
        json = JSON.parse(await readFile(path, "utf8"));
      } catch {
        throw new CredentialsError("credentials.malformed", path);
      }
      const parsed = parseCredentials(json);
      if (parsed === undefined) {
        throw new CredentialsError("credentials.malformed", path);
      }
      return parsed;
    },
    async save(credentials) {
      const file = {
        version: 1,
        logins: credentials.logins.map((login) => ({
          url: login.url,
          ...(login.repository === undefined ? {} : { repository: login.repository }),
          ...(login.may === undefined ? {} : { may: login.may }),
          token: login.token,
          since: login.since,
        })),
      };
      const text = `${JSON.stringify(file, null, 2)}\n`;
      if (Buffer.byteLength(text) > MAX_FILE_BYTES) {
        throw new CredentialsError("credentials.full", path);
      }
      await mkdir(directory, { recursive: true, mode: 0o700 });
      // Written beside the file and moved over it in one step, so that a command that stops
      // half-way leaves the file as it was, whole.
      const draft = `${path}.${pid}.tmp`;
      await writeFile(draft, text, { mode: 0o600 });
      await rename(draft, path);
      // The mode above applies to a file made now; one that was there keeps its own, so it is set again.
      await chmod(path, 0o600).catch(() => undefined);
      return path;
    },
  };
}

/** A store in memory, for a test, and for a command that has nowhere to keep a file. */
export function createMemoryStore(initial?: Credentials): CredentialStore {
  let kept = initial;
  return {
    async load() {
      return kept;
    },
    async save(credentials) {
      kept = credentials;
      return "(memory)";
    },
  };
}

/** Forgets the file, for a test. */
export async function removeFileStore(directory: string): Promise<void> {
  await rm(join(directory, FILE_NAME), { force: true });
}
