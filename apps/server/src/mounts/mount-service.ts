import {
  type Address,
  type Clock,
  DomainError,
  type EntitlementDecision,
  type Entitlements,
  formatAddress,
  type GitHost,
  GitHostError,
  type IndexLimits,
  isAnonymouslyReadable,
  isGitHostAddress,
  isGitHostKey,
  LOCAL_HOST_KEY,
  lfsFileUrl,
  REST_ROUTES,
  type RepoCoordinates,
  type RepoPath,
  RequestLimitedError,
  ROOT_PATH,
  rawFileUrl,
  sourceFileUrl,
} from "@skillcdn/core";
import {
  type Database,
  deleteCachedRef,
  deleteMissingRefs,
  deleteMissingRepo,
  deleteRepoAlias,
  expireRepoAliases,
  expireRepoRefs,
  findCachedRef,
  findMissingRef,
  findMissingRepo,
  findRepoByAlias,
  getRepo,
  markRepositoryNotPublic,
  PINNED_REF_PREFIX,
  purgeRepositoryIndex,
  type RepoAliasRecord,
  type RepoRecord,
  saveCachedRef,
  saveMissingRef,
  saveMissingRepo,
  saveRepository,
  type UserRecord,
} from "@skillcdn/db";
import type { ServedMount } from "@skillcdn/serve";
import type { Limits } from "../limits/limits.js";

/**
 * Who a request is for, for a request that carries a credential; a request without one is
 * nobody's, and has no viewer. Answers nobody when the credential turns out to be nobody's. It
 * is asked only once it matters, which for a repository known to be public is never.
 */
export type Viewer = () => Promise<UserRecord | undefined>;

/**
 * What the mount service needs to know about a repository that is not public: whether the git
 * host lets this person see it (docs/specs/permissions.md). Every method fails closed, and may
 * reject with a `GitHostError` when the host cannot be asked. Whatever it remembers, it
 * remembers for the person it is about: nothing here answers one person from another's question.
 */
export interface RepoPermissions {
  /** True when a moment ago this name was nothing to everyone and nothing to this person. */
  missed(user: UserRecord, coordinates: RepoCoordinates): boolean;
  /** Notes that the name is nothing to everyone and nothing to this person, for a while. */
  noteMiss(user: UserRecord, coordinates: RepoCoordinates): void;
  /**
   * The repository the git host last let this person read under this name, and whether that
   * answer is still believed. Nothing for a name that is nothing and for a repository they were
   * never let see, alike.
   */
  readable(
    user: UserRecord,
    coordinates: RepoCoordinates,
  ): Promise<{ readonly repo: RepoAliasRecord; readonly fresh: boolean } | undefined>;
  /**
   * The host's id of the repository the name means to the person, asked of the host as that
   * person, or `undefined` when it shows them none.
   */
  visibleRepository(user: UserRecord, coordinates: RepoCoordinates): Promise<string | undefined>;
  /** Notes an answer the host just gave about a repository. */
  remember(user: UserRecord, repo: RepoRecord, allowed: boolean): Promise<void>;
}

/** An address resolved to a repository and a commit: what tools answer from. */
export interface Mount extends ServedMount {
  readonly address: Address;
  /** Where the repository is, and with which credential the git host is asked about it. */
  readonly coordinates: RepoCoordinates;
  readonly repo: RepoRecord;
  readonly commit: string;
  /**
   * The commit the ref was at before this one, when that one has an index (ADR-0068): what the
   * mount is served from while this commit's index is not ready. Never for a pinned commit.
   */
  readonly previousCommit: string | undefined;
  /** Limits that replace the configured defaults for this account. */
  readonly limits: Partial<IndexLimits>;
  /**
   * Whether someone has vouched for the repository: its owner through the git host's app, once
   * that exists, or the operator through configuration until then. Results say so when nobody has.
   */
  readonly verified: boolean;
  /**
   * The picture the operator gave the address, or its repository, when it did (ADR-0031): where
   * the pages load it from, in place of what the repository declares.
   */
  readonly image: string | undefined;
  /**
   * Until when the ref's resolution is trusted; `undefined` for a pinned commit, which never
   * changes. What a client may cache what it reads is bounded by it.
   */
  readonly trustedUntil: Date | undefined;
  /**
   * True when the git host could not be asked where the ref points and the answer before stands
   * in, for as long as one may; left out when the host answered or the answer was still fresh.
   * What looks at a ref ahead of requests leaves the host alone then (ADR-0085).
   */
  readonly borrowed?: boolean | undefined;
  /**
   * Whether reading the mount may start indexing its commit. False for a crawler's look, which
   * is served what is indexed already, the commit before in place of one not read yet, and
   * starts nothing (ADR-0074). Left out, it may.
   */
  readonly startsIndexing?: boolean | undefined;
}

/** How a repository is named in the operator's list of verified repositories: `/gh/owner/repo`. */
export function repositoryKey(address: Address): string {
  return formatAddress({ ...address, ref: undefined, path: ROOT_PATH });
}

/**
 * What the ref an address names is remembered under: empty for the default branch. A pinned
 * commit is remembered under a key no ref name can have: git allows no colon in one. What was
 * remembered under the bare hash was confirmed to exist, which is less than is asked now, and is
 * not looked at any more.
 */
export function rememberedRef({ ref }: Pick<Address, "ref">): string {
  if (ref === undefined) {
    return "";
  }
  return ref.kind === "commit" ? `${PINNED_REF_PREFIX}${ref.hash}` : ref.name;
}

/**
 * Whether someone vouches for what an address names: the one rule the page of an address, its
 * reads and the results of the search across packs share (ADR-0168). A pack of the deployment's
 * own directory is vouched for by whoever put it there (ADR-0071); a repository of a git host
 * by the operator's list, which vouches for its default branch (ADR-0026).
 */
export async function isVouchedFor(
  address: Address,
  isVerified: (key: string) => Promise<boolean>,
): Promise<boolean> {
  return (
    address.host === LOCAL_HOST_KEY ||
    (address.ref === undefined && (await isVerified(repositoryKey(address))))
  );
}

/**
 * What a name is to everyone, as the git host last said (`MountService.publicRepository`): the
 * repository it is, by its id here and at the host, and when the host said so; or no public
 * repository; or nobody knows, because the host could not be asked.
 */
export type PublicStanding =
  | {
      readonly status: "public";
      readonly repoId: string;
      readonly hostRepoId: string;
      readonly checkedAt: Date;
    }
  | { readonly status: "not public" | "unknown" };

export type MountErrorCode =
  /** Missing, private or otherwise invisible: callers cannot tell which. */
  "repo_not_found" | "ref_not_found" | "not_allowed" | "rate_limited" | "unavailable";

export class MountError extends DomainError {
  declare readonly code: `mount.${MountErrorCode}`;
  readonly reason: MountErrorCode;
  /** Safe to show to the caller. */
  readonly detail: string;
  readonly retryAfterSeconds: number | undefined;

  constructor(
    reason: MountErrorCode,
    detail: string,
    options?: { readonly cause?: unknown; readonly retryAfterSeconds?: number },
  ) {
    super(`mount.${reason}`, detail, options);
    this.reason = reason;
    this.detail = detail;
    this.retryAfterSeconds = options?.retryAfterSeconds;
  }
}

export interface MountServiceOptions {
  readonly database: Database;
  readonly gitHost: GitHost;
  readonly clock: Clock;
  readonly entitlements: Entitlements;
  /** How long what the host said about a repository name is trusted. */
  readonly repoTtlMs: number;
  /** How long a moving ref is trusted. */
  readonly refTtlMs: number;
  /** How much older than its TTL a fact may be when the host cannot be asked. */
  readonly staleGraceMs: number;
  /** Whether the operator vouches for a repository, by the key {@link repositoryKey} gives it. */
  readonly isVerified: (key: string) => Promise<boolean>;
  /** Where the operator's picture for an address is loaded from, when it gave one (ADR-0031). */
  readonly imageOf: (address: Address) => Promise<string | undefined>;
  /**
   * Who may see what is not public. Left out, nobody signs in on this deployment, and only
   * public repositories exist as far as it is concerned.
   */
  readonly permissions?: RepoPermissions | undefined;
  /**
   * Whether the deployment has a git host; left out, it has. Without one (ADR-0168) an address
   * of a git host is a name that is nothing, answered before anything is looked up, written
   * down or asked, whatever the deployment remembers of the name from a time it had one.
   */
  readonly servesGitHosts?: boolean | undefined;
  /**
   * Whether the deployment serves `local` addresses, from the directory it is configured to
   * read packs from through its git host (ADR-0071). Left out, such an address is a name that
   * is nothing, as it is to a deployment with no such directory.
   */
  readonly servesLocal?: boolean | undefined;
  /**
   * Who reads a pack of that directory now (ADR-0180): its own setting, else its owner's, else
   * the installation's default, private where the settings cannot be read. A private pack is
   * nothing to everything here but {@link MountService.resolveGranted}, which a request reaches
   * only with a token, a grant or a role that reads it: it is answered before anything is looked
   * up, so that a route which takes neither reads nothing of the directory, writes nothing down
   * and asks nobody, and a private pack and a name that is nothing are one answer there. Left
   * out, every pack of the directory is public.
   */
  readonly localVisibility?:
    | ((pack: { readonly owner: string; readonly name: string }) => Promise<"public" | "private">)
    | undefined;
  /**
   * The origin visitors use, for the URLs a pack served from a directory names: its source is a
   * page of this deployment. Left out, those URLs are paths of it.
   */
  readonly publicUrl?: string | undefined;
  /**
   * What counts the questions a request has the git host asked about a name nothing is known
   * of (ADR-0165): a repository the deployment holds no public row of, a repository a person
   * was never let read, a ref or a commit never resolved. Asking again about what is known,
   * once its time is up, is counted for nobody: it is asked once for everyone, whoever comes
   * first. Left out, and for work that is no request's, nothing is counted.
   */
  readonly rateLimits?: Pick<Limits, "admit" | "unlimited"> | undefined;
}

const MAX_REMEMBERED_MISSING = 10_000;

interface ResolvedCommit {
  readonly commit: string;
  readonly trustedUntil: Date | undefined;
  /** The ref's previous commit, when it has an index (ADR-0068); never for a pinned commit. */
  readonly previous: string | undefined;
  /** True when the host could not be asked and the answer before stands in. */
  readonly borrowed?: true;
}

function refNotFound(address: Address): MountError {
  if (address.ref?.kind === "commit") {
    // One message for a commit that is nowhere and for one that is somebody else's.
    return new MountError(
      "ref_not_found",
      "The commit was not found in the history of this repository's default branch. A commit hash is served from there only; address anything else by the name of its branch or tag.",
    );
  }
  const ref = address.ref?.kind === "name" ? address.ref.name : undefined;
  // The hint is derived from the address alone, so it says nothing about the repository.
  const [firstSegment] = address.path.split("/");
  const hint =
    ref !== undefined && !ref.includes("/") && firstSegment !== undefined && firstSegment !== ""
      ? ` If the ref name contains "/", end it with ":", for example "@${ref}/${firstSegment}:".`
      : "";
  return new MountError("ref_not_found", `The ref was not found in this repository.${hint}`);
}

function hostUnavailable(error: GitHostError): MountError {
  return error.kind === "rate_limited"
    ? new MountError("rate_limited", "The git host is rate limiting requests. Try again later.", {
        cause: error,
        ...(error.retryAfterSeconds === undefined
          ? {}
          : { retryAfterSeconds: error.retryAfterSeconds }),
      })
    : new MountError("unavailable", "The git host could not be reached. Try again later.", {
        cause: error,
      });
}

/**
 * Resolves addresses through the database first and the git host second. Facts about names and
 * moving refs are trusted for a TTL, revalidated after it, and tolerated a little longer when the
 * host cannot be asked. A pinned commit is confirmed once, as a commit of the repository's own
 * history, and then never again.
 */
export class MountService {
  readonly #options: MountServiceOptions;
  /** Collapses concurrent resolutions of one thing into one upstream call. */
  readonly #inFlight = new Map<string, Promise<unknown>>();
  /**
   * Names the host recently said do not exist, and until when that is believed. Asking again
   * costs a request against the host's quota every time, and anyone can ask for any name. Only
   * requests from nobody in particular write it: see {@link MountService.resolve}. The database
   * holds the same notes for every process (`missing_repos`); this is what is at hand.
   */
  readonly #missing = new Map<string, number>();

  constructor(options: MountServiceOptions) {
    this.#options = options;
  }

  /**
   * Resolves an address for whoever `viewer` says is asking. A public repository is resolved
   * for anyone; one that is not public only for a person the git host lets see it. To everyone
   * else it does not exist, in the same words and after the same work as one that really does
   * not. A private pack of the directory is resolved by {@link resolveGranted} alone.
   */
  async resolve(address: Address, viewer?: Viewer): Promise<Mount> {
    if (!this.#serves(address) || (await this.#privateLocal(address))) {
      throw new MountError("repo_not_found", "Nothing was found at this address.");
    }
    const name: RepoCoordinates = { host: address.host, owner: address.owner, repo: address.repo };
    const repo = await this.#repositoryFor(name, viewer);
    return this.#mountOf(address, name, repo);
  }

  /**
   * Resolves an address to a repository somebody resolved before, by its row, without asking the
   * host what the name is to anyone: for the worker indexing what an administrator of the
   * repository asked for (ADR-0064), where the asking checked who they were. A row that is not
   * there is nothing, in the same words as any other.
   */
  async resolveRepository(
    address: Address,
    scope: { readonly accountId: string; readonly repoId: string },
  ): Promise<Mount> {
    if (!this.#serves(address)) {
      throw new MountError("repo_not_found", "Nothing was found at this address.");
    }
    const repo = await getRepo(this.#options.database, scope);
    if (repo === undefined) {
      throw new MountError("repo_not_found", "Nothing was found at this address.");
    }
    return this.#mountOf(
      address,
      { host: address.host, owner: address.owner, repo: address.repo },
      repo,
    );
  }

  /**
   * Resolves a pack of the deployment's own directory for a request the deployment let in
   * (ADR-0088): one that presented a token its operator made for the pack, or the worker
   * reading the directory. Whether the pack is public is not asked here, since the caller
   * answered who reads it; a name that is nothing is nothing, in the same words as any other.
   */
  async resolveGranted(address: Address): Promise<Mount> {
    if (address.host !== LOCAL_HOST_KEY || this.#options.servesLocal !== true) {
      throw new MountError("repo_not_found", "Nothing was found at this address.");
    }
    const name: RepoCoordinates = { host: address.host, owner: address.owner, repo: address.repo };
    const repo = await this.#singleFlight(`granted ${name.owner}/${name.repo}`, () =>
      this.#resolveGranted(name),
    );
    return this.#mountOf(address, name, repo);
  }

  /**
   * Ends what is remembered of a pack of the directory whose tree was exchanged (ADR-0173):
   * that its name was nothing, what its name leads to, where its ref points and that a ref of
   * it was nothing. Nothing is established: the next question reads the directory. What is
   * ended is ended in the database, where every process reads it, and in this process's own
   * notes. Answers the repository's row, where the deployment has one of it.
   */
  async forgetLocal(pack: {
    readonly owner: string;
    readonly repo: string;
  }): Promise<RepoRecord | undefined> {
    const { database, clock, repoTtlMs, refTtlMs } = this.#options;
    const coordinates: RepoCoordinates = { host: LOCAL_HOST_KEY, ...pack };
    this.#missing.delete(`${coordinates.host}/${coordinates.owner}/${coordinates.repo}`);
    await deleteMissingRepo(database, coordinates);
    const known = await findRepoByAlias(database, coordinates);
    if (known === undefined) {
      return undefined;
    }
    const scope = { accountId: known.accountId, repoId: known.id };
    const now = clock.now().getTime();
    await expireRepoAliases(database, scope, new Date(now - repoTtlMs));
    await expireRepoRefs(database, scope, new Date(now - refTtlMs));
    await deleteMissingRefs(database, scope);
    return known;
  }

  /**
   * The commit the deployment last resolved a pack of the directory to, with the repository's
   * row; nothing where it never read the pack. Asks the directory nothing.
   */
  async lastLocal(pack: {
    readonly owner: string;
    readonly repo: string;
  }): Promise<{ readonly repo: RepoRecord; readonly commit: string | undefined } | undefined> {
    const { database } = this.#options;
    const known = await findRepoByAlias(database, { host: LOCAL_HOST_KEY, ...pack });
    if (known === undefined) {
      return undefined;
    }
    const ref = await findCachedRef(database, { accountId: known.accountId, repoId: known.id }, "");
    return { repo: known, commit: ref?.commitSha };
  }

  /**
   * Takes a pack of the directory that was withdrawn out of what the deployment serves, at once
   * (ADR-0173): its name leads nowhere, it is public no longer, so that nothing lists or
   * searches it, and what was indexed of it is removed, as the operator's purge removes it.
   */
  async withdrawLocal(pack: { readonly owner: string; readonly repo: string }): Promise<void> {
    const { database, clock } = this.#options;
    const known = await this.forgetLocal(pack);
    if (known === undefined) {
      return;
    }
    await deleteRepoAlias(database, { host: LOCAL_HOST_KEY, ...pack });
    await markRepositoryNotPublic(
      database,
      { accountId: known.accountId, repoId: known.id },
      clock.now(),
    );
    await purgeRepositoryIndex(database, known.id);
  }

  async #resolveGranted(coordinates: RepoCoordinates): Promise<RepoRecord> {
    const { database, gitHost, clock, repoTtlMs, staleGraceMs } = this.#options;
    const known = await findRepoByAlias(database, coordinates);
    const age = known === undefined ? undefined : this.#ageOf(known.checkedAt);
    if (known !== undefined && age !== undefined && age < repoTtlMs) {
      return known;
    }
    try {
      const asked = clock.now();
      const repository = await gitHost.getRepository(coordinates);
      return await saveRepository(database, coordinates, repository, asked);
    } catch (error) {
      if (!(error instanceof GitHostError)) {
        throw error;
      }
      if (error.kind === "not_found") {
        if (known !== undefined) {
          await deleteRepoAlias(database, coordinates);
        }
        throw new MountError("repo_not_found", "Nothing was found at this address.", {
          cause: error,
        });
      }
      if (known !== undefined && age !== undefined && age < repoTtlMs + staleGraceMs) {
        return known;
      }
      throw hostUnavailable(error);
    }
  }

  /**
   * Whether an address is a private pack of the directory, or a name the directory's settings
   * make private (ADR-0180): asked of the settings alone, before anything of the pack is.
   */
  async #privateLocal(address: Pick<Address, "host" | "owner" | "repo">): Promise<boolean> {
    const { localVisibility } = this.#options;
    return (
      address.host === LOCAL_HOST_KEY &&
      localVisibility !== undefined &&
      (await localVisibility({ owner: address.owner, name: address.repo })) === "private"
    );
  }

  /**
   * Whether an address names something this deployment may serve: a repository of a git host,
   * where it has one (ADR-0168), or a pack of the directory it serves `local` addresses from,
   * when it has one (ADR-0071). A pack served from a machine by the command (ADR-0053) is
   * otherwise a name that is nothing, in the same words as any other.
   */
  #serves(address: Pick<Address, "host">): boolean {
    return isGitHostKey(address.host)
      ? this.#options.servesGitHosts !== false
      : address.host === LOCAL_HOST_KEY && this.#options.servesLocal === true;
  }

  /** The mount of a repository the address names, once the repository is known: its commit, and what is known of it. */
  async #mountOf(address: Address, name: RepoCoordinates, repo: RepoRecord): Promise<Mount> {
    // What is not public is read through the app's installation on it, never as the deployment.
    const coordinates: RepoCoordinates = isAnonymouslyReadable(repo.repository)
      ? name
      : { ...name, credential: "installation" };
    const decision = await this.#decide(address, repo);
    if (!decision.allowed) {
      throw new MountError(
        decision.hidden === true ? "repo_not_found" : "not_allowed",
        decision.reason,
      );
    }

    const refKey = rememberedRef(address);
    // Lookups are shared only between mounts that read with the same credential: one resolved
    // as the public resolves never waits on, or is answered from, the installation's question.
    const credential = coordinates.credential ?? "deployment";
    let resolved: ResolvedCommit;
    try {
      resolved = await this.#singleFlight(`ref ${credential} ${repo.id} ${refKey}`, () =>
        this.#resolveCommit(address, coordinates, repo, refKey),
      );
    } catch (error) {
      // Callers that shared one lookup still get the hint that fits their own address.
      throw error instanceof MountError && error.reason === "ref_not_found"
        ? refNotFound(address)
        : error;
    }
    const { repository } = repo;
    const atHost = { host: address.host, owner: repository.owner.login, name: repository.name };
    // A pack served from a directory names its source as a page of this deployment: at the
    // origin visitors use where that is configured, else as a path of it.
    const { publicUrl } = this.#options;
    const here = (url: string): string =>
      publicUrl !== undefined && url.startsWith("/") ? `${publicUrl}${url}` : url;
    const mount: Mount = {
      address,
      coordinates,
      repo,
      commit: resolved.commit,
      previousCommit: resolved.previous,
      limits: decision.limits ?? {},
      verified: await isVouchedFor(address, this.#options.isVerified),
      image: await this.#options.imageOf(address),
      trustedUntil: resolved.trustedUntil,
      ...(resolved.borrowed === true ? { borrowed: true } : {}),
      visibility: repository.visibility,
      repository: `${repository.owner.login}/${repository.name}`,
      description: repository.description,
      // Named after the commit of the mount they are called on: the reader answers from another
      // commit's index at times (ADR-0068), as a copy of the mount at that commit.
      sourceUrl(path: RepoPath) {
        return here(sourceFileUrl(atHost, this.commit, path));
      },
      rawUrl(path: RepoPath) {
        return here(rawFileUrl(atHost, this.commit, path));
      },
      // The tables and the code blocks of a document are had as data at this deployment's own
      // routes (ADR-0080), whatever the pack is served from.
      dataUrl(kind: "rows" | "code", path: RepoPath) {
        return here(
          `${REST_ROUTES[kind]}${formatAddress(address)}?path=${encodeURIComponent(path)}`,
        );
      },
      // The git host serves the files kept in Git LFS, whose bytes in the repository are
      // pointers (ADR-0077); a directory holds what it holds, and is sent as it is.
      ...(isGitHostAddress(address)
        ? {
            lfsUrl(path: RepoPath) {
              return here(lfsFileUrl(atHost, this.commit, path));
            },
          }
        : {}),
    };
    return mount;
  }

  /** Whether the deployment serves the repository at all, and within which limits. */
  #decide(address: Address, repo: RepoRecord): Promise<EntitlementDecision> {
    return this.#options.entitlements.check({
      action: "mount",
      account: repo.repository.owner,
      repository: {
        hostRepoId: repo.repository.hostRepoId,
        visibility: repo.repository.visibility,
        host: address.host,
        owner: repo.repository.owner.login,
        name: repo.repository.name,
      },
    });
  }

  /**
   * Whether an address is one that only some people are served: whatever is "not found" to
   * nobody in particular, be it private, hidden or nothing at all. Such an address answers a
   * request without a credential by asking for one, and says where to ask for access; an
   * address that everyone is served does neither. Nothing is read of the repository, and
   * nothing indexed. Rejects with a `MountError` when the git host could not be asked.
   */
  async asksForPermission(address: Address): Promise<boolean> {
    // A pack of the directory is never asked for through signing in at a git host: a private
    // one is read with a token, whose challenge names no authorization server, and no document
    // says where to ask. Every `local` address answers so, a name that is nothing among them.
    if (address.host === LOCAL_HOST_KEY && this.#serves(address)) {
      return false;
    }
    // Nothing by that name, as for any name that is nothing.
    if (!this.#serves(address)) {
      return true;
    }
    const name: RepoCoordinates = { host: address.host, owner: address.owner, repo: address.repo };
    try {
      const decision = await this.#decide(address, await this.#publicly(name, true));
      return !decision.allowed && decision.hidden === true;
    } catch (error) {
      if (error instanceof MountError && error.reason === "repo_not_found") {
        return true;
      }
      throw error;
    }
  }

  /**
   * The public repository a name is right now, as far as the git host shows the deployment, and
   * when the host said so: for whatever names repositories to everyone, which shows one only
   * where it is the repository it remembers under the name. `not public` where the host shows
   * the name to nobody, `unknown` where it could not be asked; neither is a yes.
   */
  async publicRepository(name: RepoCoordinates): Promise<PublicStanding> {
    if (!this.#serves(name) || (await this.#privateLocal(name))) {
      return { status: "not public" };
    }
    try {
      // What is confirmed before it is shown to everyone is the deployment's own question,
      // whoever's request set it off: counted for nobody (ADR-0165).
      const asked = { host: name.host, owner: name.owner, repo: name.repo };
      const { rateLimits } = this.#options;
      const record = await (rateLimits === undefined
        ? this.#publicly(asked, true)
        : rateLimits.unlimited(() => this.#publicly(asked, true)));
      return {
        status: "public",
        repoId: record.id,
        hostRepoId: record.repository.hostRepoId,
        checkedAt:
          "checkedAt" in record && record.checkedAt instanceof Date
            ? record.checkedAt
            : this.#options.clock.now(),
      };
    } catch (error) {
      if (error instanceof MountError) {
        return {
          status:
            error.reason === "rate_limited" || error.reason === "unavailable"
              ? "unknown"
              : "not public",
        };
      }
      throw error;
    }
  }

  /**
   * Whether the deployment's directory holds a pack by a name, whoever may read it: for the
   * search across packs, whose scope says per request who reads it (ADR-0180). Answered in the
   * words of {@link publicRepository}, `public` for a pack that is there.
   */
  async localStanding(name: RepoCoordinates): Promise<PublicStanding> {
    if (name.host !== LOCAL_HOST_KEY || !this.#serves(name)) {
      return { status: "not public" };
    }
    try {
      const coordinates = { host: name.host, owner: name.owner, repo: name.repo };
      const record = await this.#singleFlight(`granted ${name.owner}/${name.repo}`, () =>
        this.#resolveGranted(coordinates),
      );
      return {
        status: "public",
        repoId: record.id,
        hostRepoId: record.repository.hostRepoId,
        checkedAt:
          "checkedAt" in record && record.checkedAt instanceof Date
            ? record.checkedAt
            : this.#options.clock.now(),
      };
    } catch (error) {
      if (error instanceof MountError) {
        return {
          status:
            error.reason === "rate_limited" || error.reason === "unavailable"
              ? "unknown"
              : "not public",
        };
      }
      throw error;
    }
  }

  /**
   * Whether the deployment knows a public repository by the name an address gives, from what it
   * holds and without asking the git host: one that somebody resolved before, public to everyone.
   * For a crawler's request, which starts nothing (ADR-0074). A repository that is not public is
   * answered like a name never seen, after the same one look at the database.
   */
  async knowsPublicly(address: Address): Promise<boolean> {
    if (!this.#serves(address) || (await this.#privateLocal(address))) {
      return false;
    }
    const known = await findRepoByAlias(this.#options.database, {
      host: address.host,
      owner: address.owner,
      repo: address.repo,
    });
    return known !== undefined && isAnonymouslyReadable(known.repository);
  }

  /**
   * The repository a name means to whoever is asking.
   *
   * Nothing one caller's question leaves behind may answer another caller sooner: a stranger
   * could tell, from how fast "not found" comes, that somebody else uses the name. So a request
   * from nobody in particular meets only what such requests left: what is public, and the
   * memory of names that are nothing to the public, which only these requests write. A person's
   * request meets what is known to be public, which is everyone's to read, and beyond that only
   * what that person's own requests left: what the host last let them read, and what was nothing
   * to them. To someone who may not see it, a repository that is somebody's and a name that is
   * nothing take the same steps to the same answer.
   */
  async #repositoryFor(name: RepoCoordinates, viewer: Viewer | undefined): Promise<RepoRecord> {
    const { permissions } = this.#options;
    if (permissions === undefined || viewer === undefined) {
      return this.#publicly(name, true);
    }
    // What everyone may read needs nobody's permission: a repository known to be public is
    // answered as it is to anyone, before anyone is asked who they are.
    const open = await this.#knownPublic(name);
    if (open !== undefined) {
      return open;
    }
    const user = await viewer();
    if (user === undefined) {
      return this.#publicly(name, true);
    }
    try {
      return await this.#resolveFor(name, user, permissions);
    } catch (error) {
      // Whether this person may see it could not be asked: no answer is no access.
      throw error instanceof GitHostError ? hostUnavailable(error) : error;
    }
  }

  /**
   * What the name is to everyone, asked once for all who ask at the same moment, apart for
   * whether a miss is remembered: a question from nobody in particular that joined a person's
   * would not leave the note any other such question leaves, and the next one would be slower
   * for a name somebody uses than for a name that is nothing.
   */
  #publicly(name: RepoCoordinates, remember: boolean): Promise<RepoRecord> {
    const asking = remember ? "anyone" : "a person";
    return this.#singleFlight(`repo ${asking} ${name.host}/${name.owner}/${name.repo}`, () =>
      this.#resolvePublic(name, remember),
    );
  }

  /** The repository a name that is not known to be public means to a person who signed in. */
  async #resolveFor(
    name: RepoCoordinates,
    user: UserRecord,
    permissions: RepoPermissions,
  ): Promise<RepoRecord> {
    const { repoTtlMs } = this.#options;
    const notFound = () => new MountError("repo_not_found", "Nothing was found at this address.");
    // Nothing to everyone and nothing to them a moment ago: nothing again, and nobody is asked.
    if (permissions.missed(user, name)) {
      throw notFound();
    }
    const known = await permissions.readable(user, name);
    if (known !== undefined) {
      const age = this.#ageOf(known.repo.checkedAt);
      if (known.fresh && age !== undefined && age < repoTtlMs) {
        return known.repo;
      }
      // Theirs to read when the host was last asked: it is asked as them again before anything
      // else, so that the people of a repository coming back leave no trace on what everyone
      // is told about its name.
      const still = await this.#resolvePrivate(name, user, permissions, known.repo);
      if (still !== undefined) {
        return still;
      }
    }
    try {
      // As everyone sees it. A miss is not remembered for everyone: it was not their question.
      return await this.#publicly(name, false);
    } catch (error) {
      if (!(error instanceof MountError) || error.reason !== "repo_not_found") {
        throw error;
      }
    }
    // As the person, unless the host was just asked as them above.
    const theirs =
      known === undefined
        ? await this.#resolvePrivate(name, user, permissions, undefined)
        : undefined;
    if (theirs === undefined) {
      permissions.noteMiss(user, name);
      throw notFound();
    }
    return theirs;
  }

  /**
   * The public repository a name is known to mean right now, without asking the host: what a
   * request from nobody in particular would be answered with from the database. It is written
   * by whoever asked about a public repository and says only what the host tells everyone, so
   * reading it tells nobody anything about a repository that is not public.
   */
  async #knownPublic(coordinates: RepoCoordinates): Promise<RepoRecord | undefined> {
    const { database, repoTtlMs } = this.#options;
    const known = await findRepoByAlias(database, coordinates);
    if (known === undefined || !isAnonymouslyReadable(known.repository)) {
      return undefined;
    }
    const age = this.#ageOf(known.checkedAt);
    return age !== undefined && age < repoTtlMs ? known : undefined;
  }

  /**
   * What the name is to everyone: a public repository, or nothing. `remember` says whether a
   * name that is nothing is remembered as such for everyone, which only a question from nobody
   * in particular may cause.
   */
  async #resolvePublic(coordinates: RepoCoordinates, remember: boolean): Promise<RepoRecord> {
    const { database, gitHost, clock, repoTtlMs, staleGraceMs } = this.#options;
    const name = `${coordinates.host}/${coordinates.owner}/${coordinates.repo}`;
    if ((this.#missing.get(name) ?? 0) > clock.now().getTime()) {
      throw new MountError("repo_not_found", "Nothing was found at this address.");
    }
    const known = await findRepoByAlias(database, coordinates);
    // What is known about a repository that is not public says nothing to the public: the host
    // is asked as it would be for a name never seen.
    const cached =
      known !== undefined && isAnonymouslyReadable(known.repository) ? known : undefined;
    const age = cached === undefined ? undefined : this.#ageOf(cached.checkedAt);
    if (cached !== undefined && age !== undefined && age < repoTtlMs) {
      return cached;
    }
    // What a request like this one found out a moment ago in another process: the same answer,
    // without asking the host again.
    const missedAt = await findMissingRepo(database, coordinates);
    if (missedAt !== undefined) {
      const since = this.#ageOf(missedAt);
      if (since !== undefined && since < repoTtlMs) {
        this.#rememberMissing(name, missedAt.getTime() + repoTtlMs);
        throw new MountError("repo_not_found", "Nothing was found at this address.");
      }
    }
    try {
      // A name no public repository is known by is one the host is asked about for this
      // request alone, a private repository's name like a name that is nothing: counted for
      // its client, and refused before the host is asked. What is known is asked about again
      // for everyone.
      if (cached === undefined) {
        await this.#options.rateLimits?.admit("discover");
      }
      const asked = clock.now();
      const repository = await gitHost.getRepository(coordinates);
      // As it is written down: an answer asked before the repository was closed stays closed.
      const saved = await saveRepository(database, coordinates, repository, asked);
      if (isAnonymouslyReadable(saved.repository)) {
        return saved;
      }
      // Seen by a credential that sees more than the public does. It stays as invisible as any
      // other private repository, and is not asked about again for a while.
      if (remember) {
        await this.#noteMissing(coordinates, name);
      }
      throw new MountError("repo_not_found", "Nothing was found at this address.");
    } catch (error) {
      if (!(error instanceof GitHostError)) {
        throw error;
      }
      if (error.kind === "not_found") {
        // Gone, or no longer public. A name that leads to a private repository keeps doing so
        // for the people who can see it; that is not this path's to forget. What was public is
        // written down as public no longer, so that nothing goes on listing it as it was.
        if (cached !== undefined) {
          await deleteRepoAlias(database, coordinates);
          await markRepositoryNotPublic(
            database,
            { accountId: cached.accountId, repoId: cached.id },
            clock.now(),
          );
        }
        if (remember) {
          await this.#noteMissing(coordinates, name);
        }
        throw new MountError("repo_not_found", "Nothing was found at this address.", {
          cause: error,
        });
      }
      if (cached !== undefined && age !== undefined && age < repoTtlMs + staleGraceMs) {
        // What was read before the host was asked may have changed while it was asked: an event
        // of the host, or another request, may have written the repository down as public no
        // longer. It stands in only as it is written down now.
        const still = await findRepoByAlias(database, coordinates);
        if (
          still !== undefined &&
          still.id === cached.id &&
          isAnonymouslyReadable(still.repository)
        ) {
          return still;
        }
      }
      throw hostUnavailable(error);
    }
  }

  /**
   * What the name is to a person, asked of the git host as that person before anything is read:
   * someone who cannot see a repository learns nothing about it, not even by how long the answer
   * takes. Only what they can see is then read through the app's installation. `known` is what
   * they were let read under the name before, when there is such a thing. `undefined` when the
   * host shows them nothing under the name, or the app cannot read what it shows them.
   */
  async #resolvePrivate(
    coordinates: RepoCoordinates,
    user: UserRecord,
    permissions: RepoPermissions,
    known: RepoAliasRecord | undefined,
  ): Promise<RepoRecord | undefined> {
    const { database, gitHost, clock, repoTtlMs, staleGraceMs } = this.#options;
    // A name this person was never let read is asked about for this request alone.
    if (known === undefined) {
      await this.#options.rateLimits?.admit("discover");
    }
    const visible = await permissions.visibleRepository(user, coordinates);
    if (visible === undefined) {
      // What they were let read before is theirs no longer.
      if (known !== undefined) {
        await permissions.remember(user, known, false);
      }
      return undefined;
    }
    const ageOf = (record: RepoAliasRecord): number =>
      this.#ageOf(record.checkedAt) ?? Number.POSITIVE_INFINITY;
    // The very repository whose facts were read a moment ago: nothing to read again.
    if (
      known !== undefined &&
      ageOf(known) < repoTtlMs &&
      known.repository.hostRepoId === visible
    ) {
      await permissions.remember(user, known, true);
      return known;
    }
    try {
      const asked = clock.now();
      const repository = await gitHost.getRepository({
        ...coordinates,
        credential: "installation",
      });
      const saved = await saveRepository(database, coordinates, repository, asked);
      // The name has to mean to the app what it means to the person: a rename in between is a
      // repository nobody was asked about.
      const allowed = repository.hostRepoId === visible;
      await permissions.remember(user, saved, allowed);
      return allowed ? saved : undefined;
    } catch (error) {
      if (!(error instanceof GitHostError)) {
        throw error;
      }
      // Only someone the host shows the repository to gets this far, so what is kept about the
      // name may be looked at without telling anyone anything.
      const cached = known ?? (await findRepoByAlias(database, coordinates));
      if (error.kind === "not_found") {
        // The app is not installed there, or not any more: what it read is no longer the name's.
        if (cached !== undefined && !isAnonymouslyReadable(cached.repository)) {
          await deleteRepoAlias(database, coordinates);
        }
        return undefined;
      }
      if (
        cached !== undefined &&
        ageOf(cached) < repoTtlMs + staleGraceMs &&
        cached.repository.hostRepoId === visible
      ) {
        return cached;
      }
      throw hostUnavailable(error);
    }
  }

  async #resolveCommit(
    address: Address,
    coordinates: RepoCoordinates,
    repo: RepoRecord,
    refKey: string,
  ): Promise<ResolvedCommit> {
    const { database, gitHost, clock, refTtlMs, staleGraceMs } = this.#options;
    const scope = { accountId: repo.accountId, repoId: repo.id };
    const cached = await findCachedRef(database, scope, refKey);
    const pinned = address.ref?.kind === "commit";
    const trustedUntil = (checkedAt: Date): Date | undefined =>
      pinned ? undefined : new Date(checkedAt.getTime() + refTtlMs);
    const age = cached === undefined ? undefined : this.#ageOf(cached.checkedAt);
    // A pinned commit asks for itself alone: nothing answers in its place (ADR-0068).
    const previousOf = (previous: string | null): string | undefined =>
      pinned || previous === null ? undefined : previous;
    // A pinned commit that the host confirmed once is confirmed for good.
    if (cached !== undefined && (pinned || (age !== undefined && age < refTtlMs))) {
      return {
        commit: cached.commitSha,
        trustedUntil: trustedUntil(cached.checkedAt),
        previous: previousOf(cached.previousCommitSha),
      };
    }
    // What the host said a moment ago is nothing of the repository's own, in this process or
    // another: the same answer, without asking the host again, for as long as a ref is believed
    // or until the host announces that the refs moved (ADR-0155). Anyone can ask for any name.
    const missedAt =
      cached === undefined ? await findMissingRef(database, scope, refKey) : undefined;
    const since = missedAt === undefined ? undefined : this.#ageOf(missedAt);
    if (since !== undefined && since < refTtlMs) {
      throw refNotFound(address);
    }
    // A ref or a commit never resolved is asked about for this request alone (ADR-0165); one
    // that was resolved before is asked about again for everyone.
    if (cached === undefined) {
      await this.#options.rateLimits?.admit("discover");
    }
    const asked = clock.now();
    try {
      const commit = await gitHost.resolveRef(coordinates, address.ref);
      const now = clock.now();
      const saved = await saveCachedRef(database, scope, refKey, commit, now);
      if (missedAt !== undefined) {
        await deleteMissingRefs(database, scope, refKey);
      }
      return {
        commit,
        trustedUntil: trustedUntil(now),
        previous: previousOf(saved.previousCommitSha),
      };
    } catch (error) {
      if (!(error instanceof GitHostError)) {
        throw error;
      }
      if (error.kind === "not_found" || error.kind === "invalid") {
        // A branch or a tag the host no longer has is forgotten, so that nothing looks at it
        // again and its commits are no ref's any more (ADR-0085).
        if (cached !== undefined && !pinned) {
          await deleteCachedRef(database, scope, refKey);
        }
        await saveMissingRef(database, scope, refKey, asked);
        throw refNotFound(address);
      }
      if (cached !== undefined && age !== undefined && age < refTtlMs + staleGraceMs) {
        // Served on borrowed time: nothing downstream should keep it longer than now.
        return {
          commit: cached.commitSha,
          trustedUntil: pinned ? undefined : clock.now(),
          previous: previousOf(cached.previousCommitSha),
          borrowed: true,
        };
      }
      throw hostUnavailable(error);
    }
  }

  /**
   * How long ago this process's clock says something was written down, or `undefined` when it
   * says it was written in the future: by a process whose clock runs ahead, at an age nobody
   * knows. Such a fact is not fresh, nor does it stand in while the host cannot be asked, since
   * either would believe it for longer than it may be.
   */
  #ageOf(checkedAt: Date): number | undefined {
    const age = this.#options.clock.now().getTime() - checkedAt.getTime();
    return age >= 0 ? age : undefined;
  }

  /**
   * Notes that the name is nothing to the public, for this process and, through the database,
   * for every other one. Only a question from nobody in particular gets here.
   */
  async #noteMissing(coordinates: RepoCoordinates, name: string): Promise<void> {
    const { database, clock, repoTtlMs } = this.#options;
    const now = clock.now();
    this.#rememberMissing(name, now.getTime() + repoTtlMs);
    await saveMissingRepo(
      database,
      { host: coordinates.host, owner: coordinates.owner, repo: coordinates.repo },
      now,
    );
  }

  #rememberMissing(name: string, until: number): void {
    this.#missing.delete(name);
    this.#missing.set(name, until);
    if (this.#missing.size > MAX_REMEMBERED_MISSING) {
      const oldest = this.#missing.keys().next().value;
      if (oldest !== undefined) {
        this.#missing.delete(oldest);
      }
    }
  }

  async #singleFlight<T>(key: string, work: () => Promise<T>): Promise<T> {
    const running = this.#inFlight.get(key);
    if (running !== undefined) {
      try {
        return await (running as Promise<T>);
      } catch (error) {
        // A refusal is the client's whose request asked first (ADR-0165): whoever joined its
        // question asks for itself.
        if (!(error instanceof RequestLimitedError)) {
          throw error;
        }
        return this.#singleFlight(key, work);
      }
    }
    const started = work().finally(() => {
      this.#inFlight.delete(key);
    });
    this.#inFlight.set(key, started);
    return started;
  }
}
