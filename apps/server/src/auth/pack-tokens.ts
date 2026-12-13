import {
  type Clock,
  LOCAL_HOST_KEY,
  MANAGE_ENDING_SOON_DAYS,
  PACK_TOKEN_MAX_DAYS,
  PACK_TOKEN_MAX_LABEL_LENGTH,
} from "@skillcdn/core";
import {
  countPackTokens,
  createPackToken,
  type Database,
  deletePackToken,
  type FoundPackToken,
  findPackToken,
  type GrantScope,
  type ListedPackToken,
  listEndingPackTokens,
  listPackTokensMadeBy,
  type PackTokenCounts,
  type PackTokenMaker,
  type PackTokenMay,
  type PackTokenPosition,
  type PackTokenRecord,
  packTokenCounts,
  pagePackTokens,
  touchPackToken,
} from "@skillcdn/db";
import type { Logger } from "../logger.js";
import { hashToken, newToken } from "./secrets.js";

// Tokens for the packs of the deployment's own directory (docs/specs/permissions.md, ADR-0088,
// ADR-0173, ADR-0178). A deployment that reads its packs with a token only has no git host to
// ask who may see what, and one that takes packs published to it has none to ask who may write:
// its operator says both, by making a token and handing it to the agent that reads or
// publishes, and so does an account of the installation, within what its grants let it do. A
// token reaches one pack, every pack of one owner, or every pack of the directory, and within
// that it reads, or it publishes, which reads too. It is a random string stored as its hash,
// like every other secret handed out here; it ends at its time or when it is taken back, at
// once. A token an account made is never more than its maker is now: it holds only while that
// account is enabled and an administrator, or a grant of it still covers what is asked.

/** What a token that reads begins with, so that whoever finds one knows what it found. */
export const PACK_TOKEN_PREFIX = "scdn_pack_";
/**
 * What a token that may publish begins with: told from one that reads at a glance in a
 * configuration file, and by the server before it asks the database, so that a token that reads
 * can never publish.
 */
export const PUBLISH_TOKEN_PREFIX = "scdn_pub_";
/** How many tokens a deployment holds at once. */
export const MAX_PACK_TOKENS = 1000;
/** How many of them one account holds at once: one for each agent and machine, and a bound. */
export const MAX_PACK_TOKENS_PER_ACCOUNT = 50;
/** The bounds of a token are the contract's, for the routes that make one. */
export { PACK_TOKEN_MAX_DAYS, PACK_TOKEN_MAX_LABEL_LENGTH };

/** How often a token in use is noted as used. */
const TOUCH_INTERVAL_MS = 5 * 60_000;
const DAY_MS = 86_400_000;

export interface PackTokensOptions {
  readonly database: Database;
  readonly clock: Clock;
  readonly logger: Logger;
  /**
   * Whether the installation keeps accounts of its own (ADR-0171). Where it keeps none, nobody
   * is an account that may do anything, and a token an account made holds nothing.
   */
  readonly accounts: boolean;
}

/**
 * What a token reaches: one pack, every pack under one owner (`name` left out), those that are
 * not there yet included, or every pack of the directory (`undefined`).
 */
export type PackTokenReach =
  | { readonly owner: string; readonly name?: string | undefined }
  | undefined;

/** A pack as a request names it: the owner and the name of a `local` address, as it spells them. */
export interface PackNamed {
  readonly owner: string;
  readonly repo: string;
}

/** A reach as the table holds it: `owner/name`, `owner`, or nothing. */
export const storedReach = (reach: PackTokenReach): string | null =>
  reach === undefined
    ? null
    : reach.name === undefined
      ? reach.owner
      : `${reach.owner}/${reach.name}`;

/**
 * What the audit record says of a token that was ended: what it reached, what it was called and
 * what it could do, as the event that made it says them, since nothing else is left to name it
 * by once it is gone. Never its secret, which nothing holds.
 */
export const endedTokenDetails = (record: PackTokenRecord) => ({
  address: record.pack === null ? `/${LOCAL_HOST_KEY}` : `/${LOCAL_HOST_KEY}/${record.pack}`,
  label: record.label,
  may: record.may,
});

/** A reach as the table holds it, read back. A stored reach is `owner` or `owner/name`, and no name holds a slash. */
export function reachOfStored(stored: string | null): PackTokenReach {
  if (stored === null) {
    return undefined;
  }
  const [owner = "", name] = stored.split("/");
  return { owner, name };
}

/** Whether a stored reach holds the pack: the names are compared as an address spells them. */
function reaches(reach: string | null, pack: PackNamed): boolean {
  return reach === null || reach === pack.owner || reach === `${pack.owner}/${pack.repo}`;
}

/** Whether a grant covers the pack for what is asked: publishing needs a grant that publishes. */
function grantCovers(grant: GrantScope, pack: PackNamed, action: PackTokenMay): boolean {
  return (
    (grant.owner === null ||
      (grant.owner === pack.owner && (grant.pack === null || grant.pack === pack.repo))) &&
    (action === "read" || grant.may === "publish")
  );
}

/**
 * Whether a reach lies within a grant: every pack within a grant of the directory, an owner's
 * packs or one of them within a grant of that owner, a pack within a grant of it.
 */
export function reachWithin(reach: PackTokenReach, grant: Pick<GrantScope, "owner" | "pack">) {
  if (grant.owner === null) {
    return true;
  }
  if (reach === undefined || reach.owner !== grant.owner) {
    return false;
  }
  return grant.pack === null || reach.name === grant.pack;
}

/**
 * What a maker of tokens may hand out now: everything, for an enabled administrator; what its
 * grants cover, for an enabled member; nothing for a disabled account, for a user that is no
 * account of the installation, and wherever the installation keeps none.
 */
export type MakerReach = "every" | readonly GrantScope[] | undefined;

export class PackTokens {
  readonly #options: PackTokensOptions;

  constructor(options: PackTokensOptions) {
    this.#options = options;
  }

  /** What an account may do as the maker of a token, read as {@link MakerReach} says. */
  #makerReach(maker: PackTokenMaker | undefined): MakerReach {
    if (!this.#options.accounts || maker === undefined || maker.disabled) {
      return undefined;
    }
    return maker.role === "admin" ? "every" : maker.grants;
  }

  /** Whether a token's maker may still do `action` at the pack; always for the operator's. */
  #makerAllows(record: FoundPackToken, pack: PackNamed, action: PackTokenMay): boolean {
    if (record.madeBy === null) {
      return true;
    }
    const allowed = this.#makerReach(record.maker);
    return (
      allowed === "every" || allowed?.some((grant) => grantCovers(grant, pack, action)) === true
    );
  }

  /**
   * Makes a token for what it is to reach and do, and answers with the secret, this once.
   * `limit` when the deployment holds as many as it may; `maker_limit` when the account makes
   * it for its own agents (`ownAgents`) and holds as many as one may. Whether the account may
   * make it is the caller's to have asked.
   */
  async create(input: {
    readonly reach: PackTokenReach;
    readonly may: PackTokenMay;
    readonly label: string;
    readonly expiresInDays: number | null;
    /** The account that made it; null, or left out, for the operator. */
    readonly madeBy?: string | null | undefined;
    /**
     * Whether the account makes it for its own agents, which bounds how many it holds; an
     * administrator who makes tokens for other people at `/api/v1/manage` is bounded as the
     * operator is, by the deployment's count alone.
     */
    readonly ownAgents?: boolean | undefined;
  }): Promise<
    { readonly token: string; readonly record: PackTokenRecord } | "limit" | "maker_limit"
  > {
    const { database, clock } = this.#options;
    const now = clock.now();
    const token = newToken(input.may === "publish" ? PUBLISH_TOKEN_PREFIX : PACK_TOKEN_PREFIX);
    const record = await createPackToken(
      database,
      {
        pack: storedReach(input.reach),
        may: input.may,
        label: input.label,
        tokenHash: hashToken(token),
        madeBy: input.madeBy ?? null,
        expiresAt:
          input.expiresInDays === null
            ? undefined
            : new Date(now.getTime() + input.expiresInDays * DAY_MS),
        now,
      },
      {
        all: MAX_PACK_TOKENS,
        perMaker: input.ownAgents === true ? MAX_PACK_TOKENS_PER_ACCOUNT : undefined,
      },
    );
    return typeof record === "string" ? record : { token, record };
  }

  /**
   * A page of the tokens that have not ended, newest first, each with the account that made it
   * (ADR-0183): at most `limit`, after `after`, of those whose label holds `query`; where the
   * next page starts after, where there is one; and how many such tokens there are in all.
   */
  async page(query: {
    readonly query?: string | undefined;
    readonly after?: PackTokenPosition | undefined;
    readonly limit: number;
  }): Promise<{
    readonly items: readonly ListedPackToken[];
    readonly next: PackTokenPosition | undefined;
    readonly total: number;
  }> {
    const { database, clock } = this.#options;
    const now = clock.now();
    // One more than the page holds says whether another follows.
    const [found, total] = await Promise.all([
      pagePackTokens(database, now, { ...query, limit: query.limit + 1 }),
      countPackTokens(database, now, query.query),
    ]);
    const items = found.slice(0, query.limit);
    const last = items.at(-1);
    return {
      items,
      next:
        found.length > query.limit && last !== undefined
          ? { createdAt: last.createdAt, id: last.id }
          : undefined,
      total,
    };
  }

  /**
   * The tokens at a glance (ADR-0183): how many have not ended, may publish and end within
   * `MANAGE_ENDING_SOON_DAYS`, and the first `limit` of those that end so, soonest first.
   */
  async summary(limit: number): Promise<{
    readonly counts: PackTokenCounts;
    readonly ending: readonly ListedPackToken[];
  }> {
    const { database, clock } = this.#options;
    const now = clock.now();
    const by = new Date(now.getTime() + MANAGE_ENDING_SOON_DAYS * 86_400_000);
    const [counts, ending] = await Promise.all([
      packTokenCounts(database, now, by),
      listEndingPackTokens(database, now, by, limit),
    ]);
    return { counts, ending };
  }

  /** The tokens an account made that have not ended. */
  madeBy(userId: string): Promise<PackTokenRecord[]> {
    return listPackTokensMadeBy(this.#options.database, userId, this.#options.clock.now());
  }

  /**
   * Takes a token back, which ends it at once: any token, or with `madeBy` only one that account
   * made. Answers the token as it was, nothing where there was none.
   */
  remove(id: string, madeBy?: string | undefined): Promise<PackTokenRecord | undefined> {
    return deletePackToken(this.#options.database, id, madeBy);
  }

  /**
   * Whether what a request presents reads the pack: a token of this deployment that has not
   * ended and reaches the pack, one that reads or one that publishes, whose maker may still
   * read it. Anything else reads nothing, in one answer for a token that is unknown, ended,
   * taken back, of another reach or of a maker who may no longer.
   */
  async verify(presented: string, pack: PackNamed): Promise<boolean> {
    return (await this.granted(presented, pack, "read")) !== undefined;
  }

  /**
   * The token a request presents, when it may do `action` at the pack: `undefined` for
   * anything else, whatever the reason. Nothing of the pack is looked at: the answer is the
   * same whether or not it is there. Any failure to read the token or its maker is an error the
   * request fails with, never a token that holds.
   */
  async granted(
    presented: string,
    pack: PackNamed,
    action: PackTokenMay,
  ): Promise<PackTokenRecord | undefined> {
    const { database, clock, logger } = this.#options;
    const publishes = presented.startsWith(PUBLISH_TOKEN_PREFIX);
    // The prefix says what a token may do before the database does: one that reads publishes
    // nothing, whatever its row would say.
    if (
      (!publishes && !presented.startsWith(PACK_TOKEN_PREFIX)) ||
      (action === "publish" && !publishes)
    ) {
      return undefined;
    }
    const now = clock.now();
    const found = await findPackToken(database, hashToken(presented), now);
    if (
      found === undefined ||
      (found.may === "publish") !== publishes ||
      !reaches(found.pack, pack) ||
      // A token an account made holds only while its maker still may do what is asked, read
      // with the token in one statement (ADR-0178).
      !this.#makerAllows(found, pack, action)
    ) {
      return undefined;
    }
    const { maker: _maker, ...record } = found;
    if (
      record.lastUsedAt === null ||
      now.getTime() - record.lastUsedAt.getTime() >= TOUCH_INTERVAL_MS
    ) {
      // The answer does not wait for the note.
      touchPackToken(database, record.id, now).catch((error: unknown) => {
        logger.warn({ err: error }, "a pack token could not be noted as used");
      });
    }
    return record;
  }

  /**
   * Which packs a token could read, for whoever lists them (ADR-0168): `every` pack, the packs
   * of one owner (`name` left out), the one pack it was made for, those a test says where an
   * account made it and its grants are narrower, or nothing for whatever is no token that still
   * holds. A token that publishes reads what it reaches, so it is answered as one that reads.
   * One look, which decides no read: each pack is still read through `verify`.
   */
  async reads(
    presented: string,
  ): Promise<
    | "every"
    | NonNullable<PackTokenReach>
    | ((pack: { readonly owner: string; readonly name: string }) => boolean)
    | undefined
  > {
    const { database, clock } = this.#options;
    const publishes = presented.startsWith(PUBLISH_TOKEN_PREFIX);
    if (!publishes && !presented.startsWith(PACK_TOKEN_PREFIX)) {
      return undefined;
    }
    const found = await findPackToken(database, hashToken(presented), clock.now());
    if (found === undefined || (found.may === "publish") !== publishes) {
      return undefined;
    }
    const allowed = found.madeBy === null ? "every" : this.#makerReach(found.maker);
    if (allowed === undefined || (allowed !== "every" && allowed.length === 0)) {
      return undefined;
    }
    if (allowed !== "every") {
      return (pack) =>
        reaches(found.pack, { owner: pack.owner, repo: pack.name }) &&
        allowed.some((grant) => grantCovers(grant, { owner: pack.owner, repo: pack.name }, "read"));
    }
    const reach = reachOfStored(found.pack);
    return reach === undefined ? "every" : reach;
  }
}
