import {
  type Address,
  type Clock,
  formatAddress,
  isGitHostAddress,
  parseAddress,
  REFERENCE_REPOSITORY_ADDRESS,
} from "@skillcdn/core";
import {
  addOperatorRepository,
  type Database,
  type ListedRef,
  listOperatorRepositories,
  type OperatorListKind,
  type OperatorRepository,
  removeOperatorRepository,
} from "@skillcdn/db";
import { rememberedRef, repositoryKey } from "../mounts/mount-service.js";

/** How long a process trusts what it read of the lists; a change made elsewhere shows within it. */
const LISTS_TTL_MS = 30_000;

/**
 * What a fresh deployment features until the operator features something: the reference
 * repository of this project (ADR-0028). It leaves the list the moment the operator adds an entry.
 */
const DEFAULT_FEATURED: readonly Address[] = (() => {
  const parsed = parseAddress(REFERENCE_REPOSITORY_ADDRESS);
  return parsed.ok ? [parsed.value] : [];
})();

/** An entry of a list as an address; nothing for an entry that is none. */
function listedAddress(text: string): Address | undefined {
  const parsed = parseAddress(text);
  return parsed.ok ? parsed.value : undefined;
}

export class OperatorListError extends Error {
  readonly code = "operator.invalid_address";
}

/**
 * The operator's lists (ADR-0026), read from the database and kept for a short while: the
 * repositories it vouches for, the addresses it features, and the repositories it does not
 * serve. Writes go through here too, so that this process sees them at once.
 */
export class OperatorLists {
  readonly #database: Database;
  readonly #clock: Clock;
  readonly #gitHosts: boolean;
  #loaded:
    | { readonly until: number; readonly entries: Promise<readonly OperatorRepository[]> }
    | undefined;

  constructor(options: {
    readonly database: Database;
    readonly clock: Clock;
    /**
     * Whether the deployment has a git host; left out, it has. Without one (ADR-0168) nothing
     * is featured by default, and an entry that names a repository of a git host is given out
     * by neither list: there, such a name is nothing.
     */
    readonly gitHosts?: boolean | undefined;
  }) {
    this.#database = options.database;
    this.#clock = options.clock;
    this.#gitHosts = options.gitHosts !== false;
  }

  /** Whether the deployment may serve what an address names, as far as its host goes. */
  #served(address: Address): boolean {
    return this.#gitHosts || !isGitHostAddress(address);
  }

  /** The address an entry of `kind` is stored under, or why the text is not one. */
  static addressOf(kind: OperatorListKind, text: string): Address {
    const parsed = parseAddress(text.startsWith("/") ? text : `/${text}`);
    if (!parsed.ok) {
      throw new OperatorListError(`not an address such as /gh/owner/repo: ${parsed.error.message}`);
    }
    // A `local` address names a pack of the directory a deployment serves them from (ADR-0071);
    // one that has no such directory lists a name that is nothing, as it may list any name.
    if (kind !== "featured" && (parsed.value.ref !== undefined || parsed.value.path.length > 0)) {
      throw new OperatorListError(
        `a ${kind} repository is written as /gh/owner/repo, without a ref or a path`,
      );
    }
    return parsed.value;
  }

  async all(kind?: OperatorListKind): Promise<readonly OperatorRepository[]> {
    const entries = await this.#entries();
    return kind === undefined ? entries : entries.filter((entry) => entry.kind === kind);
  }

  async isVerified(key: string): Promise<boolean> {
    return (await this.#keys("verified")).has(key);
  }

  async isBlocked(key: string): Promise<boolean> {
    return (await this.#keys("blocked")).has(key);
  }

  /** The featured addresses, in the order they were added; the default while there are none. */
  async featured(): Promise<readonly Address[]> {
    const listed = (await this.all("featured")).flatMap((entry) => {
      const address = listedAddress(entry.address);
      return address === undefined ? [] : [address];
    });
    return (listed.length > 0 ? listed : DEFAULT_FEATURED).filter((address) =>
      this.#served(address),
    );
  }

  /**
   * What the operator points the public at: the featured addresses (the default while there are
   * none) and the vouched-for repositories, without duplicates and without anything blocked. A
   * blocked repository does not exist for callers, so no list may name it.
   */
  async listed(): Promise<readonly Address[]> {
    const blocked = await this.#keys("blocked");
    const entries = await this.#entries();
    const candidates: Address[] = entries.some((entry) => entry.kind === "featured")
      ? []
      : [...DEFAULT_FEATURED];
    for (const entry of entries) {
      const address = entry.kind === "blocked" ? undefined : listedAddress(entry.address);
      if (address !== undefined) {
        candidates.push(address);
      }
    }
    const seen = new Set<string>();
    const addresses: Address[] = [];
    for (const address of candidates) {
      const written = formatAddress(address);
      if (blocked.has(repositoryKey(address)) || seen.has(written) || !this.#served(address)) {
        continue;
      }
      seen.add(written);
      addresses.push(address);
    }
    return addresses;
  }

  /**
   * The repositories of {@link listed}, as the worker ranks what it embeds (ADR-0072): the
   * repository of every featured address and every vouched-for repository, `/gh/owner/repo` in
   * lower case.
   */
  async listedKeys(): Promise<readonly string[]> {
    const keys = (await this.listed()).map((address) => repositoryKey(address).toLowerCase());
    return [...new Set(keys)];
  }

  /**
   * The refs of {@link listed}, whose indexes are never removed to make room for others
   * (ADR-0199): the ref an address names, and the default branch where it names none. Another
   * branch, tag or commit of a repository listed so is not among them: the lists vouch for none
   * (ADR-0026), and a repository may have any number.
   */
  async listedRefs(): Promise<readonly ListedRef[]> {
    return (await this.listed()).map((address) => ({
      repository: repositoryKey(address).toLowerCase(),
      ref: rememberedRef(address),
    }));
  }

  async add(kind: OperatorListKind, text: string): Promise<string> {
    const address = formatAddress(OperatorLists.addressOf(kind, text));
    await addOperatorRepository(this.#database, kind, address);
    this.#loaded = undefined;
    return address;
  }

  async remove(kind: OperatorListKind, text: string): Promise<boolean> {
    const address = formatAddress(OperatorLists.addressOf(kind, text));
    const removed = await removeOperatorRepository(this.#database, kind, address);
    this.#loaded = undefined;
    return removed;
  }

  /** Forget what was read, so that the next question asks the database. */
  invalidate(): void {
    this.#loaded = undefined;
  }

  async #keys(kind: OperatorListKind): Promise<ReadonlySet<string>> {
    return new Set(
      (await this.all(kind)).flatMap((entry) => {
        const parsed = parseAddress(entry.address);
        return parsed.ok ? [repositoryKey(parsed.value)] : [];
      }),
    );
  }

  #entries(): Promise<readonly OperatorRepository[]> {
    const now = this.#clock.now().getTime();
    if (this.#loaded === undefined || this.#loaded.until <= now) {
      const entries = listOperatorRepositories(this.#database);
      this.#loaded = { until: now + LISTS_TTL_MS, entries };
      entries.catch(() => {
        this.#loaded = undefined;
      });
    }
    return this.#loaded.entries;
  }
}
