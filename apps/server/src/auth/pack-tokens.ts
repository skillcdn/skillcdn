import type { Clock } from "@skillcdn/core";
import {
  createPackToken,
  type Database,
  deletePackToken,
  findPackToken,
  listPackTokens,
  type PackTokenMay,
  type PackTokenRecord,
  touchPackToken,
} from "@skillcdn/db";
import type { Logger } from "../logger.js";
import { hashToken, newToken } from "./secrets.js";

// Tokens for the packs of the deployment's own directory (docs/specs/permissions.md, ADR-0088,
// ADR-0173). A deployment that reads its packs with a token only has no git host to ask who may
// see what, and one that takes packs published to it has none to ask who may write: its
// operator says both, by making a token and handing it to the agent that reads or publishes. A
// token reaches one pack, every pack of one owner, or every pack of the directory, and within
// that it reads, or it publishes, which reads too. It is a random string stored as its hash,
// like every other secret handed out here; it ends at its time or when the operator takes it
// back, at once.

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
export const PACK_TOKEN_MAX_DAYS = 366;
export const PACK_TOKEN_MAX_LABEL_LENGTH = 100;
/** How often a token in use is noted as used. */
const TOUCH_INTERVAL_MS = 5 * 60_000;
const DAY_MS = 86_400_000;

export interface PackTokensOptions {
  readonly database: Database;
  readonly clock: Clock;
  readonly logger: Logger;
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
const stored = (reach: PackTokenReach): string | null =>
  reach === undefined
    ? null
    : reach.name === undefined
      ? reach.owner
      : `${reach.owner}/${reach.name}`;

/** Whether a stored reach holds the pack: the names are compared as an address spells them. */
function reaches(reach: string | null, pack: PackNamed): boolean {
  return reach === null || reach === pack.owner || reach === `${pack.owner}/${pack.repo}`;
}

export class PackTokens {
  readonly #options: PackTokensOptions;

  constructor(options: PackTokensOptions) {
    this.#options = options;
  }

  /**
   * Makes a token for what it is to reach and do, and answers with the secret, this once.
   * `undefined` when the deployment holds as many as it may.
   */
  async create(input: {
    readonly reach: PackTokenReach;
    readonly may: PackTokenMay;
    readonly label: string;
    readonly expiresInDays: number | null;
    /** The account that made it; null, or left out, for the operator. */
    readonly madeBy?: string | null | undefined;
  }): Promise<{ readonly token: string; readonly record: PackTokenRecord } | undefined> {
    const { database, clock } = this.#options;
    const now = clock.now();
    const token = newToken(input.may === "publish" ? PUBLISH_TOKEN_PREFIX : PACK_TOKEN_PREFIX);
    const record = await createPackToken(
      database,
      {
        pack: stored(input.reach),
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
      MAX_PACK_TOKENS,
    );
    return record === undefined ? undefined : { token, record };
  }

  list(): Promise<PackTokenRecord[]> {
    return listPackTokens(this.#options.database, this.#options.clock.now());
  }

  /** Takes a token back, which ends it at once. True when there was one. */
  remove(id: string): Promise<boolean> {
    return deletePackToken(this.#options.database, id);
  }

  /**
   * Whether what a request presents reads the pack: a token of this deployment that has not
   * ended and reaches the pack, one that reads or one that publishes. Anything else reads
   * nothing, in one answer for a token that is unknown, ended, taken back or of another reach.
   */
  async verify(presented: string, pack: PackNamed): Promise<boolean> {
    return (await this.granted(presented, pack, "read")) !== undefined;
  }

  /**
   * The token a request presents, when it may do `action` at the pack: `undefined` for
   * anything else, whatever the reason. Nothing of the pack is looked at: the answer is the
   * same whether or not it is there.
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
    const record = await findPackToken(database, hashToken(presented), now);
    if (
      record === undefined ||
      (record.may === "publish") !== publishes ||
      !reaches(record.pack, pack)
    ) {
      return undefined;
    }
    // A token an account made (`madeBy`) is to hold only while its maker still may do what
    // it does: that rule is asked here, when there are such accounts.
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
   * of one owner (`name` left out), the one pack it was made for, or nothing for whatever is no
   * token that still holds. A token that publishes reads what it reaches, so it is answered as
   * one that reads. One look, which decides no read: each pack is still read through `verify`.
   */
  async reads(presented: string): Promise<"every" | NonNullable<PackTokenReach> | undefined> {
    const { database, clock } = this.#options;
    const publishes = presented.startsWith(PUBLISH_TOKEN_PREFIX);
    if (!publishes && !presented.startsWith(PACK_TOKEN_PREFIX)) {
      return undefined;
    }
    const record = await findPackToken(database, hashToken(presented), clock.now());
    if (record === undefined || (record.may === "publish") !== publishes) {
      return undefined;
    }
    if (record.pack === null) {
      return "every";
    }
    // A stored reach is `owner` or `owner/name`, and no name holds a slash.
    const [owner = "", name] = record.pack.split("/");
    return { owner, name };
  }
}
