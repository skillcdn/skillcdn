import { type Clock, LOCAL_HOST_KEY } from "@skillcdn/core";
import {
  type ClientPlace,
  createSession,
  type Database,
  endOtherSessions,
  endSession,
  endSessionOf,
  findSession,
  listSessions,
  type SessionBrowser,
  type SessionListing,
  touchSession,
  type UserRecord,
} from "@skillcdn/db";
import type { Logger } from "../logger.js";
import { hashToken, newToken } from "./secrets.js";

// A browser a person is signed in on (docs/specs/permissions.md). The cookie holds a random
// token and the database its hash, so the `api` role keeps no session of its own and any
// replica answers any request. A session keeps what its browser said of itself and where it
// was seen, for the person's own list, and stays as a past sign-in for a while once it ended
// (ADR-0166).

/** How often a session in use is noted as used, and its end moved: not on every request. */
const TOUCH_INTERVAL_MS = 60 * 60_000;
const COOKIE_NAME = "skillcdn_session";
const DAY_MS = 86_400_000;
/** How many living sessions and past sign-ins a list shows at most. */
const MAX_LISTED_SESSIONS = 100;
const MAX_LISTED_PAST = 50;

/** The value of the cookie `name` in a Cookie header, or nothing. */
export function readCookie(header: string | null | undefined, name: string): string | undefined {
  if (header === null || header === undefined) {
    return undefined;
  }
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator > 0 && part.slice(0, separator).trim() === name) {
      const value = part.slice(separator + 1).trim();
      return value.length === 0 ? undefined : value;
    }
  }
  return undefined;
}

/**
 * A Set-Cookie value for a cookie only this server reads: not for scripts, not for other sites'
 * requests, and only over TLS when the deployment is served over it. A `maxAgeSeconds` of zero
 * takes the cookie away.
 */
export function writeCookie(
  name: string,
  value: string,
  options: { readonly path: string; readonly maxAgeSeconds: number; readonly secure: boolean },
): string {
  return [
    `${name}=${value}`,
    `Path=${options.path}`,
    `Max-Age=${options.maxAgeSeconds}`,
    "HttpOnly",
    "SameSite=Lax",
    ...(options.secure ? ["Secure"] : []),
  ].join("; ");
}

export interface SessionsOptions {
  readonly database: Database;
  readonly clock: Clock;
  readonly logger: Logger;
  /** How long a session lasts without being used. */
  readonly ttlMs: number;
  /** How long a session that ended stays listed as a past sign-in. 0: none is kept. */
  readonly historyMs: number;
  /** Whether the deployment is served over TLS, which is what the cookie is then bound to. */
  readonly secure: boolean;
  /**
   * Who signs in on this deployment: people of a git host, or the accounts of the installation
   * (ADR-0171). A session of the other kind, begun before the deployment was configured as it
   * is, is nobody's.
   */
  readonly accounts: "git-host" | "local";
}

/** What is known of the browser a session starts in. */
export interface SessionClient {
  /** The git host the person signed in with, or `local` for an email and a password. */
  readonly signedInWith?: string | undefined;
  readonly browser?: SessionBrowser | undefined;
  readonly from?: ClientPlace | undefined;
}

/** Who a request's cookie says is signed in, and which of their sessions it is. */
export interface SignedIn {
  readonly user: UserRecord;
  readonly sessionId: string;
}

export class Sessions {
  readonly #options: SessionsOptions;
  /** With the `__Host-` prefix a browser only accepts the cookie from this very host, over TLS. */
  readonly #cookie: string;

  constructor(options: SessionsOptions) {
    this.#options = options;
    this.#cookie = options.secure ? `__Host-${COOKIE_NAME}` : COOKIE_NAME;
  }

  /** How many days a session lasts without being used. */
  get idleDays(): number {
    return Math.round(this.#options.ttlMs / DAY_MS);
  }

  /** How many days a session that ended stays listed; 0 when none is kept. */
  get historyDays(): number {
    return Math.round(this.#options.historyMs / DAY_MS);
  }

  /** Starts a session for the user and answers with the cookie that carries it. */
  async start(user: UserRecord, client: SessionClient = {}): Promise<string> {
    const { database, clock, ttlMs, secure } = this.#options;
    const token = newToken("scdn_s_");
    const now = clock.now();
    await createSession(database, {
      userId: user.id,
      tokenHash: hashToken(token),
      expiresAt: new Date(now.getTime() + ttlMs),
      now,
      signedInWith: client.signedInWith,
      browser: client.browser,
      from: client.from,
    });
    return writeCookie(this.#cookie, token, {
      path: "/",
      maxAgeSeconds: Math.floor(ttlMs / 1000),
      secure,
    });
  }

  /** Whether a request carries a session at all, which costs nothing to tell. */
  carriedBy(cookieHeader: string | null | undefined): boolean {
    return readCookie(cookieHeader, this.#cookie) !== undefined;
  }

  /** Who the request's cookie says is signed in, or nobody. */
  async resolve(
    cookieHeader: string | null | undefined,
    from?: ClientPlace,
  ): Promise<UserRecord | undefined> {
    return (await this.signedIn(cookieHeader, from))?.user;
  }

  /**
   * Who the request's cookie says is signed in and in which session, or nobody. `from` is where
   * the request came from, noted with the session when its use is.
   */
  async signedIn(
    cookieHeader: string | null | undefined,
    from?: ClientPlace,
  ): Promise<SignedIn | undefined> {
    const token = readCookie(cookieHeader, this.#cookie);
    if (token === undefined) {
      return undefined;
    }
    const { database, clock, ttlMs, logger } = this.#options;
    const now = clock.now();
    const session = await findSession(database, hashToken(token), now);
    if (
      session === undefined ||
      (session.user.host === LOCAL_HOST_KEY) !== (this.#options.accounts === "local")
    ) {
      return undefined;
    }
    if (now.getTime() - session.lastSeenAt.getTime() >= TOUCH_INTERVAL_MS) {
      // A session lives as long as it is used. The answer does not wait for the note.
      touchSession(database, session.id, {
        now,
        expiresAt: new Date(now.getTime() + ttlMs),
        from,
      }).catch((error: unknown) => {
        logger.warn({ err: error }, "a session could not be noted as used");
      });
    }
    return { user: session.user, sessionId: session.id };
  }

  /**
   * A person's sessions: those that live, `current` first, and the past sign-ins still kept.
   */
  list(
    userId: string,
    current: string | undefined,
  ): Promise<{
    readonly live: readonly SessionListing[];
    readonly past: readonly SessionListing[];
  }> {
    const { database, clock, historyMs } = this.#options;
    const now = clock.now();
    return listSessions(database, userId, {
      now,
      current,
      pastSince: historyMs > 0 ? new Date(now.getTime() - historyMs) : undefined,
      liveLimit: MAX_LISTED_SESSIONS,
      pastLimit: MAX_LISTED_PAST,
    });
  }

  /** Ends one living session of a person from another of theirs. False when it is not theirs. */
  endOne(userId: string, sessionId: string): Promise<boolean> {
    const { database, clock } = this.#options;
    return endSessionOf(
      database,
      { userId, sessionId },
      { now: clock.now(), by: "ended", keep: this.#keeps },
    );
  }

  /** Ends every living session of a person but one, and answers with how many ended. */
  endOthers(userId: string, exceptSessionId: string): Promise<number> {
    const { database, clock } = this.#options;
    return endOtherSessions(
      database,
      { userId, exceptSessionId },
      { now: clock.now(), by: "ended", keep: this.#keeps },
    );
  }

  /** Whether a session that ends is kept as a past sign-in. */
  get #keeps(): boolean {
    return this.#options.historyMs > 0;
  }

  /** Ends the session the cookie names, and answers with the cookie that takes it away. */
  async end(cookieHeader: string | null | undefined): Promise<string> {
    const token = readCookie(cookieHeader, this.#cookie);
    if (token !== undefined) {
      const { database, clock } = this.#options;
      await endSession(database, hashToken(token), {
        now: clock.now(),
        by: "sign_out",
        keep: this.#keeps,
      });
    }
    return this.clear();
  }

  /** The cookie that takes a session away from the browser, whatever it was. */
  clear(): string {
    return writeCookie(this.#cookie, "", {
      path: "/",
      maxAgeSeconds: 0,
      secure: this.#options.secure,
    });
  }
}
