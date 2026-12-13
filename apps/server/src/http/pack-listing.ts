import {
  type Address,
  LOCAL_HOST_KEY,
  type RestPacks,
  type RestRepositoryCard,
  ROOT_PATH,
} from "@skillcdn/core";
import type { Context } from "hono";
import { listDirectoryPacks } from "../directory/directory-host.js";
import type { AppEnv } from "./request-context.js";

// The listing of the packs of the deployment's own directory (ADR-0168): what the browse page
// and the page of an owner show, and `GET /api/v1/packs` answers. It names a pack only to a
// request that may read it, which the same guard decides that decides the reads, one pack at a
// time; what the guard refuses is passed over without a trace, so that a request which reads
// nothing is answered an empty list and learns nothing of what is there. The listing first asks
// which packs the request could read at all, the public ones and those its token or the grants
// of the account its session is read besides (ADR-0180), and looks at no other: a request with
// neither has no private pack looked at for it, whatever the directory holds. What it keeps of
// the directory, the names and the pages made of them, it keeps for a time, and no longer than
// until a pack is published or withdrawn in this process (ADR-0173), or, for a page, than the
// settings of who reads what it was made under: a pack is listed from its publish on.

/** How many packs of the directory a listing looks at; what the directory holds past it is not listed. */
export const LISTED_PACKS_LIMIT = 2000;

/** How long a page of the listing is kept where it is the same for everyone, as the featured list is. */
const SHARED_PAGE_MS = 30_000;
/** How many such pages are kept at once; one more lets go of them all. */
const SHARED_PAGES = 64;

export interface PackName {
  readonly owner: string;
  readonly name: string;
}

/** What a request could read at all, short of every pack: one pack, or every pack of one owner where `name` is left out. */
export interface PackScope {
  readonly owner: string;
  readonly name?: string | undefined;
}

export interface PacksQuery {
  /** Only this owner's packs; left out, every owner's. */
  readonly owner?: string | undefined;
  /** The `nextCursor` of the page before; left out, the first page. */
  readonly cursor?: string | undefined;
  readonly limit: number;
}

/** A cursor that is none of this listing's: the request is answered as malformed. */
export class PacksCursorError extends Error {
  constructor() {
    super("The cursor is not one this listing gave.");
    this.name = "PacksCursorError";
  }
}

export interface PackListing {
  /** A page of the packs the request may read, by owner and then by name. */
  page(c: Context<AppEnv>, query: PacksQuery): Promise<RestPacks>;
}

export interface PackListingOptions {
  /** The directory the packs are in. */
  readonly root: string;
  /**
   * How long the names of the directory are kept, in milliseconds: the time a ref is trusted,
   * which is how soon a changed pack is seen anywhere else.
   */
  readonly namesTtlMs: number;
  /**
   * The card of a pack for this request, or `undefined` where the request may not read it or it
   * does not resolve: the two are one answer here, as they are to a read.
   */
  readonly card: (c: Context<AppEnv>, address: Address) => Promise<RestRepositoryCard | undefined>;
  /**
   * What a request's pages are kept under for a moment, where every request with the same key
   * is answered the same: a visitor's, under the settings of who reads what. `undefined`: the
   * page depends on who asks, and is kept for nobody. Left out, nothing is kept.
   */
  readonly keptFor?: ((c: Context<AppEnv>) => Promise<string | undefined>) | undefined;
  /**
   * Which packs the request could read at all, where that depends on the request: every pack,
   * those of one owner, one, those a test says, or none. Left out, every pack is asked about.
   * It bounds what the listing looks at and decides nothing: `card` still answers for each pack.
   */
  readonly within?:
    | ((
        c: Context<AppEnv>,
      ) => Promise<"every" | PackScope | ((pack: PackName) => boolean) | undefined>)
    | undefined;
  /**
   * A number that changes whenever this process puts a pack of the directory in place or takes
   * one away (ADR-0173); left out where it does neither. What was read of the directory under
   * another number is read again, so a pack published is listed by the next request, and one
   * withdrawn is not.
   */
  readonly revision?: (() => number) | undefined;
  /** Milliseconds from a clock that never goes backwards. */
  readonly now: () => number;
}

const keyOf = (pack: PackName): string => `${pack.owner}/${pack.name}`;

function cursorOf(pack: PackName): string {
  return Buffer.from(keyOf(pack), "utf8").toString("base64url");
}

/** The pack a cursor was made of. It need not be there any more: the page starts after where it was. */
function packOfCursor(cursor: string): PackName {
  const [owner, name, ...rest] = Buffer.from(cursor, "base64url").toString("utf8").split("/");
  if (owner === undefined || owner === "" || name === undefined || name === "" || rest.length > 0) {
    throw new PacksCursorError();
  }
  return { owner, name };
}

/** Whether `pack` comes after `other` in the listing's order: by owner, then by name, as written. */
const isAfter = (pack: PackName, other: PackName): boolean =>
  pack.owner > other.owner || (pack.owner === other.owner && pack.name > other.name);

export function createPackListing(options: PackListingOptions): PackListing {
  const { root, namesTtlMs, card, keptFor, within, now } = options;
  const revision = options.revision ?? (() => 0);

  // The names are the same for everyone, and reading them is two levels of directory entries;
  // nothing of a pack is read for them.
  let names:
    | {
        readonly until: number;
        readonly revision: number;
        readonly found: Promise<readonly PackName[]>;
      }
    | undefined;
  const namesNow = (): Promise<readonly PackName[]> => {
    const at = revision();
    if (names === undefined || names.until <= now() || names.revision !== at) {
      const found = listDirectoryPacks(root, LISTED_PACKS_LIMIT);
      names = { until: now() + namesTtlMs, revision: at, found };
      found.catch(() => {
        names = undefined;
      });
    }
    return names.found;
  };

  const load = async (c: Context<AppEnv>, query: PacksQuery): Promise<RestPacks> => {
    const after = query.cursor === undefined ? undefined : packOfCursor(query.cursor);
    const scope = within === undefined ? "every" : await within(c);
    if (scope === undefined) {
      return { items: [], nextCursor: null };
    }
    const inScope = (pack: PackName): boolean =>
      scope === "every" ||
      (typeof scope === "function"
        ? scope(pack)
        : pack.owner === scope.owner && (scope.name === undefined || pack.name === scope.name));
    const candidates = (await namesNow()).filter(
      (pack) =>
        inScope(pack) &&
        (query.owner === undefined || pack.owner === query.owner) &&
        (after === undefined || isAfter(pack, after)),
    );
    const items: { readonly pack: PackName; readonly card: RestRepositoryCard }[] = [];
    // One more than the page holds says whether there is a page after it. The packs are asked
    // about a few at a time, in order, until the page is full or the directory ends.
    for (let at = 0; at < candidates.length && items.length <= query.limit; ) {
      const batch = candidates.slice(at, at + query.limit + 1 - items.length);
      at += batch.length;
      const cards = await Promise.all(
        batch.map((pack) =>
          card(c, {
            host: LOCAL_HOST_KEY,
            owner: pack.owner,
            repo: pack.name,
            ref: undefined,
            path: ROOT_PATH,
          }),
        ),
      );
      for (const [index, found] of cards.entries()) {
        const pack = batch[index];
        if (found !== undefined && pack !== undefined) {
          items.push({ pack, card: found });
        }
      }
    }
    const shown = items.slice(0, query.limit);
    const last = shown.at(-1);
    return {
      items: shown.map((item) => item.card),
      nextCursor: items.length > query.limit && last !== undefined ? cursorOf(last.pack) : null,
    };
  };

  const pages = new Map<
    string,
    { readonly until: number; readonly revision: number; readonly body: Promise<RestPacks> }
  >();

  return {
    async page(c, query) {
      const kept = keptFor === undefined ? undefined : await keptFor(c);
      if (kept === undefined) {
        return load(c, query);
      }
      const key = JSON.stringify([kept, query.owner ?? null, query.cursor ?? null, query.limit]);
      const at = revision();
      const page = pages.get(key);
      // A page made before a pack was published or withdrawn is of a directory that is no more.
      if (page !== undefined && page.until > now() && page.revision === at) {
        return page.body;
      }
      if (pages.size >= SHARED_PAGES) {
        pages.clear();
      }
      const body = load(c, query);
      pages.set(key, { until: now() + SHARED_PAGE_MS, revision: at, body });
      body.catch(() => {
        pages.delete(key);
      });
      return body;
    },
  };
}
