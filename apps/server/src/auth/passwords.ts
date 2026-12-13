import { createHmac, hkdfSync, randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";

// The passwords of the accounts of an installation (ADR-0171). A password is kept as one string
// that says how it was made: scrypt over the password keyed with the deployment's secret, so
// that the stored string alone, without the secret, is nothing a guess can be tried against.
// Nothing here logs, and nothing returns a password it was given.

/** What a hash costs: N as its logarithm, the block size and the parallelism of scrypt. */
export interface PasswordCost {
  readonly ln: number;
  readonly r: number;
  readonly p: number;
}

/**
 * What a new hash costs: N = 2^15, r = 8, p = 3, which takes 32 MiB and a fraction of a second.
 * A hash stored at another cost is made again at this one when its account signs in.
 */
export const PASSWORD_COST: PasswordCost = { ln: 15, r: 8, p: 3 };

/** The most a stored string may ask for: a string is data, and it does not choose its cost freely. */
const MAX_COST: PasswordCost = { ln: 20, r: 16, p: 16 };
const SALT_BYTES = 16;
const KEY_BYTES = 32;
const SCHEME = "scrypt";

/** How many hashes are computed at once, and how many may wait for their turn. */
const DEFAULT_CONCURRENCY = 2;
const MAX_WAITING = 64;

/** More hashes were asked for at once than the deployment computes and keeps waiting. */
export class PasswordsBusyError extends Error {
  constructor() {
    super("Too many passwords are being checked at once.");
    this.name = "PasswordsBusyError";
  }
}

export interface PasswordVerdict {
  readonly ok: boolean;
  /** The password is right and its hash was made at another cost than a new one is. */
  readonly stale: boolean;
}

export interface Passwords {
  /** The string to keep for a password. */
  hash(password: string): Promise<string>;
  /** Whether the password is the one a stored string was made of. */
  verify(password: string, stored: string): Promise<PasswordVerdict>;
  /**
   * Costs what a verification costs and says nothing: for an email that is no account, which
   * must not be answered sooner than one that is.
   */
  spend(password: string): Promise<void>;
}

/** B64 as the hash strings of other systems spell it: the standard alphabet, without padding. */
const b64 = (bytes: Buffer): string => bytes.toString("base64").replace(/=+$/, "");

function parseStored(
  stored: string,
): { cost: PasswordCost; salt: Buffer; key: Buffer } | undefined {
  const match =
    /^\$scrypt\$ln=(\d{1,2}),r=(\d{1,2}),p=(\d{1,2})\$([A-Za-z0-9+/]{1,64})\$([A-Za-z0-9+/]{1,128})$/.exec(
      stored,
    );
  if (match === null) {
    return undefined;
  }
  const cost = { ln: Number(match[1]), r: Number(match[2]), p: Number(match[3]) };
  if (
    cost.ln < 1 ||
    cost.r < 1 ||
    cost.p < 1 ||
    cost.ln > MAX_COST.ln ||
    cost.r > MAX_COST.r ||
    cost.p > MAX_COST.p
  ) {
    return undefined;
  }
  return {
    cost,
    salt: Buffer.from(match[4] ?? "", "base64"),
    key: Buffer.from(match[5] ?? "", "base64"),
  };
}

export function createPasswords(options: {
  /** The deployment's secret: the passwords are keyed with a key derived from it. */
  readonly secret: string;
  /** In place of {@link PASSWORD_COST}; for tests. */
  readonly cost?: PasswordCost | undefined;
  /** How many hashes are computed at once; two unless said. */
  readonly concurrency?: number | undefined;
}): Passwords {
  const cost = options.cost ?? PASSWORD_COST;
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
  const pepper = Buffer.from(hkdfSync("sha256", options.secret, "skillcdn", "password", KEY_BYTES));
  /** What stands in for a stored string where there is no account: made once, of nothing. */
  const nobodySalt = randomBytes(SALT_BYTES);

  // A hash takes memory and a thread of the pool for its whole time, so only a few run at once
  // and a bounded number wait: past that a request is refused rather than queued without end.
  let running = 0;
  const waiting: (() => void)[] = [];
  const inTurn = async <T>(work: () => Promise<T>): Promise<T> => {
    if (running < concurrency) {
      running += 1;
    } else {
      if (waiting.length >= MAX_WAITING) {
        throw new PasswordsBusyError();
      }
      // Whoever finishes hands its place over, so the count does not change.
      await new Promise<void>((resolve) => waiting.push(resolve));
    }
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next === undefined) {
        running -= 1;
      } else {
        next();
      }
    }
  };

  const derive = (password: string, salt: Buffer, at: PasswordCost, bytes: number) =>
    inTurn(
      () =>
        new Promise<Buffer>((resolve, reject) => {
          const keyed = createHmac("sha256", pepper).update(password, "utf8").digest();
          const N = 2 ** at.ln;
          scrypt(
            keyed,
            salt,
            bytes,
            { N, r: at.r, p: at.p, maxmem: 256 * N * at.r },
            (error, key) => {
              if (error === null) {
                resolve(key);
              } else {
                reject(error);
              }
            },
          );
        }),
    );

  return {
    async hash(password) {
      const salt = randomBytes(SALT_BYTES);
      const key = await derive(password, salt, cost, KEY_BYTES);
      return `$${SCHEME}$ln=${cost.ln},r=${cost.r},p=${cost.p}$${b64(salt)}$${b64(key)}`;
    },
    async verify(password, stored) {
      const parsed = parseStored(stored);
      if (parsed === undefined) {
        // A string this did not write opens nothing, and costs what any other check does.
        await derive(password, nobodySalt, cost, KEY_BYTES);
        return { ok: false, stale: false };
      }
      const key = await derive(password, parsed.salt, parsed.cost, parsed.key.byteLength);
      const ok = key.byteLength === parsed.key.byteLength && timingSafeEqual(key, parsed.key);
      const stale =
        parsed.cost.ln !== cost.ln ||
        parsed.cost.r !== cost.r ||
        parsed.cost.p !== cost.p ||
        parsed.key.byteLength !== KEY_BYTES;
      return { ok, stale: ok && stale };
    },
    async spend(password) {
      await derive(password, nobodySalt, cost, KEY_BYTES);
    },
  };
}

/**
 * The characters of a password the server makes: capitals and digits without the ones read for
 * each other (0 and O, 1 and I), so that it can be read aloud and typed from paper.
 */
const ONE_TIME_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const ONE_TIME_GROUPS = 4;
const ONE_TIME_GROUP_LENGTH = 5;

/**
 * A password the server makes for an account (ADR-0171), from the system's random numbers:
 * four groups of five characters of thirty-two, which is a hundred bits.
 */
export function newOneTimePassword(): string {
  const groups: string[] = [];
  for (let group = 0; group < ONE_TIME_GROUPS; group += 1) {
    let text = "";
    for (let index = 0; index < ONE_TIME_GROUP_LENGTH; index += 1) {
      text += ONE_TIME_ALPHABET[randomInt(ONE_TIME_ALPHABET.length)];
    }
    groups.push(text);
  }
  return groups.join("-");
}

/**
 * A password the server made, as a person typed it back: in any case, with or without the
 * hyphens, with spaces around or between. Anything else is returned as it is, which matches
 * nothing the server made.
 */
export function oneTimePasswordAsTyped(text: string): string {
  const bare = text.replace(/[\s-]/g, "").toUpperCase();
  if (bare.length !== ONE_TIME_GROUPS * ONE_TIME_GROUP_LENGTH) {
    return text;
  }
  const groups: string[] = [];
  for (let start = 0; start < bare.length; start += ONE_TIME_GROUP_LENGTH) {
    groups.push(bare.slice(start, start + ONE_TIME_GROUP_LENGTH));
  }
  return groups.join("-");
}
