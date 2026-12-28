import { AsyncLocalStorage } from "node:async_hooks";
import { isIP } from "node:net";
import { type Clock, RequestLimitedError } from "@skillcdn/core";
import { normalizeAddress } from "../http/client-address.js";

// What one client may ask of the deployment in a time (ADR-0165): a count per bucket and client,
// kept in the process. It is a floor under whatever an edge in front does, for the deployments
// that have nothing in front: several `api` processes each count for themselves, and a restart
// forgets. Nothing here decides who may read; it only bounds how fast anyone may ask.

/** How many requests of a bucket one client may make within a number of seconds. */
export interface Rate {
  readonly count: number;
  readonly seconds: number;
}

/**
 * The buckets, and what each takes from one client with nothing configured: generic defaults,
 * which a deployment changes through `RATE_LIMITS`. A new bucket is one line here.
 */
export const RATE_LIMIT_DEFAULTS = {
  /** A client registering itself at the authorization server, per address. */
  register: { count: 30, seconds: 3600 },
  /** A command asking to connect with a code, per address. */
  connect: { count: 20, seconds: 600 },
  /** A look at a connect code that names no request, per signed-in person. */
  "connect-code": { count: 30, seconds: 600 },
  /** A request that has the git host asked about a name nothing is known of. */
  discover: { count: 300, seconds: 600 },
  /** A request that starts the indexing of a commit. */
  index: { count: 60, seconds: 3600 },
  /** A search that asks a model, or that is run across the packs. */
  search: { count: 120, seconds: 60 },
  /** A password that was not the account's. */
  "sign-in": { count: 10, seconds: 600 },
  /** A credential that was not the operator's. */
  operator: { count: 10, seconds: 600 },
  /** A request to the routes that publish a pack: a publish, a pack read back, its archive. */
  publish: { count: 60, seconds: 3600 },
} as const satisfies Record<string, Rate>;

export type Bucket = keyof typeof RATE_LIMIT_DEFAULTS;

export const BUCKETS = Object.keys(RATE_LIMIT_DEFAULTS) as readonly Bucket[];

/** What every bucket takes; a bucket that is off takes everything, and is `undefined` here. */
export type RateLimits = Readonly<Record<Bucket, Rate | undefined>>;

/** The most a rate may be configured as: a count a process can keep, and a window of a day. */
const MAX_COUNT = 1_000_000;
const MAX_SECONDS = 86_400;

function isBucket(name: string): name is Bucket {
  return Object.hasOwn(RATE_LIMIT_DEFAULTS, name);
}

/**
 * Reads `RATE_LIMITS`: `off` turns every bucket off; otherwise entries of `bucket=count/seconds`
 * or `bucket=off`, separated by spaces or commas, each replacing that bucket's default. The
 * problem names the entry's bucket and the rule, as every problem of the configuration does.
 */
export function parseRateLimits(
  text: string,
):
  | { readonly ok: true; readonly value: RateLimits }
  | { readonly ok: false; readonly error: string } {
  const limits: Record<Bucket, Rate | undefined> = { ...RATE_LIMIT_DEFAULTS };
  const entries = text.split(/[\s,]+/).filter((entry) => entry.length > 0);
  if (entries.length === 1 && entries[0] === "off") {
    for (const bucket of BUCKETS) {
      limits[bucket] = undefined;
    }
    return { ok: true, value: limits };
  }
  const named = new Set<string>();
  for (const entry of entries) {
    const separator = entry.indexOf("=");
    const name = separator < 0 ? entry : entry.slice(0, separator);
    if (separator < 0 || !isBucket(name)) {
      return {
        ok: false,
        error: `must be off, or entries of bucket=count/seconds or bucket=off, of the buckets ${BUCKETS.join(", ")}`,
      };
    }
    if (named.has(name)) {
      return { ok: false, error: `names the bucket ${name} twice` };
    }
    named.add(name);
    const value = entry.slice(separator + 1);
    if (value === "off") {
      limits[name] = undefined;
      continue;
    }
    const rate = /^(\d{1,7})\/(\d{1,5})$/.exec(value);
    const count = Number(rate?.[1]);
    const seconds = Number(rate?.[2]);
    if (rate === null || count < 1 || count > MAX_COUNT || seconds < 1 || seconds > MAX_SECONDS) {
      return {
        ok: false,
        error: `the bucket ${name} must be off or count/seconds, with a count of 1 to ${MAX_COUNT} and 1 to ${MAX_SECONDS} seconds`,
      };
    }
    limits[name] = { count, seconds };
  }
  return { ok: true, value: limits };
}

/** Whether a request is taken, or when the next one of its client is. */
export type Verdict =
  { readonly allowed: true } | { readonly allowed: false; readonly retryAfterSeconds: number };

const ALLOWED: Verdict = { allowed: true };

/** How many clients a bucket remembers at most; the ones that began first are forgotten first. */
export const MAX_REMEMBERED_CLIENTS = 10_000;

/** The first 64 bits of an IPv6 address: the network one subscriber is usually given whole. */
function network64(address: string): string {
  let text = address.split("%", 1)[0] ?? address;
  // A dotted tail is the last 32 bits, two groups of the eight.
  const tail = /^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (tail !== null) {
    const [high, low] = [
      (Number(tail[2]) << 8) | Number(tail[3]),
      (Number(tail[4]) << 8) | Number(tail[5]),
    ];
    text = `${tail[1]}${high.toString(16)}:${low.toString(16)}`;
  }
  const [head = "", rest] = text.split("::");
  const front = head === "" ? [] : head.split(":");
  const back = rest === undefined || rest === "" ? [] : rest.split(":");
  const groups =
    rest === undefined
      ? front
      : [
          ...front,
          ...new Array<string>(Math.max(0, 8 - front.length - back.length)).fill("0"),
          ...back,
        ];
  return `${groups
    .slice(0, 4)
    .map((group) => Number.parseInt(group, 16).toString(16))
    .join(":")}::/64`;
}

/**
 * The network a client address is counted with, written as an address or a network in CIDR
 * notation: the address itself, or for IPv6 its /64, since whoever holds one address of such a
 * network holds them all. `undefined` for a request without an address, and for what is not one.
 */
export function networkOf(address: string | undefined): string | undefined {
  if (address === undefined) {
    return undefined;
  }
  const normal = normalizeAddress(address);
  const version = isIP(normal);
  if (version === 6) {
    return network64(normal);
  }
  return version === 4 ? normal : undefined;
}

/**
 * What a client address is counted as: its network, as {@link networkOf} says. `undefined` for a
 * request without an address, which is not limited: there is nobody to tell it apart from.
 */
export function addressKey(address: string | undefined): string | undefined {
  if (address === undefined || address === "") {
    return undefined;
  }
  return `address ${networkOf(address) ?? normalizeAddress(address)}`;
}

/** What a signed-in person, or one a credential names, is counted as. */
export function personKey(userId: string): string {
  return `person ${userId}`;
}

interface Window {
  readonly start: number;
  count: number;
}

/**
 * Counts requests per bucket and client in fixed windows: the window of a client begins with the
 * first request counted and ends `seconds` later, and within it the bucket takes `count`. What is
 * remembered is bounded per bucket, so that naming many clients grows nothing without end.
 */
export class RateLimiter {
  readonly #clock: Clock;
  readonly #limits: RateLimits;
  readonly #maxClients: number;
  /** Per bucket, the windows in the order they began: the first is the first to end. */
  readonly #windows = new Map<Bucket, Map<string, Window>>();

  constructor(options: {
    readonly clock: Clock;
    /** Left out, the defaults. */
    readonly limits?: RateLimits | undefined;
    /** In place of {@link MAX_REMEMBERED_CLIENTS}; for tests. */
    readonly maxClients?: number | undefined;
  }) {
    this.#clock = options.clock;
    this.#limits = options.limits ?? RATE_LIMIT_DEFAULTS;
    this.#maxClients = Math.max(1, options.maxClients ?? MAX_REMEMBERED_CLIENTS);
  }

  /** The window of a client that is still running, counted in or not. */
  #running(bucket: Bucket, key: string, rate: Rate, now: number): Window | undefined {
    const window = this.#windows.get(bucket)?.get(key);
    if (window === undefined) {
      return undefined;
    }
    // A window a clock that ran ahead began is over like one that ended.
    const age = now - window.start;
    return age >= 0 && age < rate.seconds * 1000 ? window : undefined;
  }

  /** Whether the next request of the bucket would be taken from the client; counts nothing. */
  check(bucket: Bucket, key: string | undefined): Verdict {
    const rate = this.#limits[bucket];
    if (rate === undefined || key === undefined) {
      return ALLOWED;
    }
    const now = this.#clock.now().getTime();
    const window = this.#running(bucket, key, rate, now);
    return window === undefined || window.count < rate.count
      ? ALLOWED
      : refusedUntil(window.start + rate.seconds * 1000, now);
  }

  /**
   * Counts one request of the bucket for the client, or refuses it and says when the next is
   * taken; a refusal counts nothing. A client without a key, and a bucket that is off, are
   * never refused.
   */
  take(bucket: Bucket, key: string | undefined): Verdict {
    const rate = this.#limits[bucket];
    if (rate === undefined || key === undefined) {
      return ALLOWED;
    }
    const now = this.#clock.now().getTime();
    let window = this.#running(bucket, key, rate, now);
    if (window === undefined) {
      let windows = this.#windows.get(bucket);
      if (windows === undefined) {
        windows = new Map();
        this.#windows.set(bucket, windows);
      }
      windows.delete(key);
      // Room is made from the front: the windows that ended, and past the bound the oldest.
      for (const [other, began] of windows) {
        const ended = now - began.start >= rate.seconds * 1000 || now < began.start;
        if (!ended && windows.size < this.#maxClients) {
          break;
        }
        windows.delete(other);
      }
      window = { start: now, count: 0 };
      windows.set(key, window);
    }
    if (window.count >= rate.count) {
      return refusedUntil(window.start + rate.seconds * 1000, now);
    }
    window.count += 1;
    return ALLOWED;
  }

  /** How many clients a bucket remembers right now; for tests. */
  remembered(bucket: Bucket): number {
    return this.#windows.get(bucket)?.size ?? 0;
  }
}

function refusedUntil(end: number, now: number): Verdict {
  return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((end - now) / 1000)) };
}

/** Who a request is counted as, as far as the route that received it could tell. */
export interface RequestClient {
  /** The client's address, as resolved behind the trusted proxies; unknown without a socket. */
  readonly address: string | undefined;
  /**
   * The id of the person the request is made by, where it carries a session: asked once, and
   * only when something is counted. A person a token names is said with {@link Limits.person}.
   */
  readonly person?: (() => Promise<string | undefined>) | undefined;
}

interface Counted {
  readonly address: string | undefined;
  person: (() => Promise<string | undefined>) | undefined;
  resolved: Promise<string | undefined> | undefined;
  /** What each bucket answered this request: a request is counted once however often it asks. */
  readonly verdicts: Map<Bucket, Verdict>;
}

/**
 * The limits of a deployment, and the request they are counted for. A route counts by a key of
 * its own choosing with {@link take} and {@link check}. What happens further in, where a request
 * turns into a question to the git host, an indexing or a search, is counted with {@link admit}
 * for whoever the request is: the request travels with the work it started, so the work of the
 * deployment's own, the worker's indexing ahead for one, has no client and is never limited.
 */
export class Limits {
  readonly #limiter: RateLimiter;
  readonly #requests = new AsyncLocalStorage<Counted | undefined>();

  constructor(options: {
    readonly clock: Clock;
    readonly limits?: RateLimits | undefined;
    readonly maxClients?: number | undefined;
  }) {
    this.#limiter = new RateLimiter(options);
  }

  /** {@link RateLimiter.take}, by a key the caller chose: {@link addressKey} or {@link personKey}. */
  take(bucket: Bucket, key: string | undefined): Verdict {
    return this.#limiter.take(bucket, key);
  }

  /** {@link RateLimiter.check}, by a key the caller chose. */
  check(bucket: Bucket, key: string | undefined): Verdict {
    return this.#limiter.check(bucket, key);
  }

  /** Runs the work of a request, so that what it starts is counted for its client. */
  run<Result>(client: RequestClient, work: () => Result): Result {
    return this.#requests.run(
      { address: client.address, person: client.person, resolved: undefined, verdicts: new Map() },
      work,
    );
  }

  /**
   * Runs work that a request set off and that is the deployment's own: what is listed for
   * everyone, or confirmed before it is shown. It is counted for nobody.
   */
  unlimited<Result>(work: () => Result): Result {
    return this.#requests.run(undefined, work);
  }

  /** Says that the request under way is this person's: a token it presented names them. */
  person(userId: string): void {
    const request = this.#requests.getStore();
    if (request !== undefined) {
      request.person = async () => userId;
      request.resolved = undefined;
    }
  }

  /**
   * Counts the request under way in a bucket: for the person it is made by, where it is one's,
   * so that the people behind one address are not one client, and for its address otherwise.
   * Rejects with a `RequestLimitedError` past what the bucket takes. A request is counted once
   * in a bucket, and answered the same every time it asks; outside a request nothing is counted.
   */
  async admit(bucket: Bucket): Promise<void> {
    const request = this.#requests.getStore();
    if (request === undefined) {
      return;
    }
    let verdict = request.verdicts.get(bucket);
    if (verdict === undefined) {
      // Who is asking could not be told: the address then, as for a request of nobody's.
      request.resolved ??= request.person?.().catch(() => undefined);
      const person = await request.resolved;
      verdict =
        request.verdicts.get(bucket) ??
        this.#limiter.take(
          bucket,
          person === undefined ? addressKey(request.address) : personKey(person),
        );
      request.verdicts.set(bucket, verdict);
    }
    if (!verdict.allowed) {
      throw new RequestLimitedError(verdict.retryAfterSeconds);
    }
  }
}
