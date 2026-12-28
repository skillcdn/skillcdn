import { randomInt } from "node:crypto";
import {
  type Address,
  type Clock,
  CONNECT_CODE_ALPHABET,
  CONNECT_CODE_LENGTH,
  CONNECT_SECRET_PREFIX,
  connectPagePath,
} from "@skillcdn/core";
import {
  approveConnectRequest,
  type ClientPlace,
  type ConnectRequestRecord,
  createConnectRequest,
  type Database,
  deleteConnectRequest,
  findConnectRequestByCode,
  findConnectRequestBySecret,
  findUser,
  type PackTokenMay,
  type RepoRecord,
  type RepoTokenRecord,
  takeApprovedConnectRequest,
  type UserRecord,
} from "@skillcdn/db";
import { networkOf } from "../limits/limits.js";
import type { Logger } from "../logger.js";
import type { RepoTokens } from "./repo-tokens.js";
import { hashToken, newToken } from "./secrets.js";

// A command connecting without a token to copy (docs/specs/permissions.md, ADR-0059): it asks
// as nobody and is given a code for a person and a secret for itself; the person approves on
// the deployment's own pages, signed in; the command claims with its secret, and the repository
// token is made then, as the person, and handed over once. The database holds the hash of the
// secret and never a token. A request keeps where it came from, for the person who approves to
// tell their own command from another's (ADR-0167). Where the installation keeps accounts of its
// own, a command asks the same for the packs of the deployment's directory, to read or to
// publish, and the token made then is a pack token of the account that approved (ADR-0179).

/** How long a person has to approve. */
export const CONNECT_REQUEST_TTL_MS = 15 * 60_000;
/** How much of the `user-agent` a request to connect carried is kept. */
export const MAX_CONNECT_USER_AGENT_LENGTH = 200;
/** How many seconds the command waits between claims. */
export const CONNECT_CLAIM_INTERVAL_SECONDS = 5;
/** How many requests a deployment holds at once: an unauthenticated route is bounded. */
export const MAX_WAITING_CONNECT_REQUESTS = 500;
/**
 * How many of them may have come from one client address, an IPv6 address counted as its /64
 * (ADR-0202): the square root of what the deployment holds, rounded down. One address then holds
 * as many places as it takes addresses like it to hold them all, which favours neither the many
 * commands behind one address nor the many addresses of whoever would fill the table.
 */
export const MAX_WAITING_CONNECT_REQUESTS_PER_ADDRESS = Math.floor(
  Math.sqrt(MAX_WAITING_CONNECT_REQUESTS),
);
const GROUP = CONNECT_CODE_LENGTH / 2;

/** A code as the alphabet spells one: two groups, from the system's randomness. */
function newCode(): string {
  const letters = Array.from(
    { length: CONNECT_CODE_LENGTH },
    () => CONNECT_CODE_ALPHABET[randomInt(CONNECT_CODE_ALPHABET.length)] ?? "A",
  ).join("");
  return `${letters.slice(0, GROUP)}-${letters.slice(GROUP)}`;
}

/** PostgreSQL's word for a row that would repeat a unique key. */
const isUniqueViolation = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "code" in error && error.code === "23505";

/**
 * No place for one more request: the deployment holds as many as it will (`full`), or as many
 * of them came from the address of this one as one address may hold (`share`). Whoever waits
 * already keeps their place either way.
 */
export class ConnectLimitError extends Error {
  readonly code: "connect.busy" | "connect.limit";
  readonly status: 503 | 429;
  readonly retryAfterSeconds = 60;
  constructor(held: "full" | "share") {
    super(
      held === "share"
        ? "Too many commands from your address are waiting to connect. Approve or decline one, or try again in a minute."
        : "Too many commands are waiting to connect right now. Try again in a minute.",
    );
    this.name = "ConnectLimitError";
    this.code = held === "share" ? "connect.limit" : "connect.busy";
    this.status = held === "share" ? 429 : 503;
  }
}

/**
 * What the `skillcdn` command calls itself in its `user-agent`: its version, the runtime's and
 * the system it runs on, as the runtime names it.
 */
const COMMAND_AGENT =
  /^skillcdn-cli\/(\d{1,4}(?:\.\d{1,4}){0,3}(?:[-+][0-9A-Za-z.-]{1,32})?) \(node [^;()]{1,32}; ([a-z0-9]{1,16})\)$/;

/** The systems the runtime names, as people call them. */
const COMMAND_PLATFORMS: ReadonlyMap<string, string> = new Map([
  ["win32", "Windows"],
  ["darwin", "macOS"],
  ["linux", "Linux"],
  ["android", "Android"],
  ["freebsd", "FreeBSD"],
  ["openbsd", "OpenBSD"],
]);

/** The command a request to connect named itself as, where it named itself as one. */
export interface ConnectCommand {
  /** `null` for a build that knows no version of its own. */
  readonly version: string | null;
  /** `null` for a system nobody listed. */
  readonly platform: string | null;
}

/**
 * What a request's `user-agent` says of the command that sent it, or `null` when it is not the
 * command's. It is the request's own word: shown to the person who approves, and proof of
 * nothing.
 */
export function connectCommandOf(userAgent: string | undefined): ConnectCommand | null {
  const match = userAgent === undefined ? null : COMMAND_AGENT.exec(userAgent);
  if (match === null) {
    return null;
  }
  const [, version, platform] = match;
  return {
    version: version === undefined || version === "0" ? null : version,
    platform: COMMAND_PLATFORMS.get(platform ?? "") ?? null,
  };
}

/** Where a request to connect came from, as the route that received it saw. */
export interface ConnectOrigin {
  readonly from?: ClientPlace | undefined;
  readonly userAgent?: string | undefined;
}

/**
 * Whether two addresses are the same one, as the server saw each: `null` when either is not
 * known. Addresses are compared as written, without their case: two machines behind one router
 * are the same address, and one machine at two addresses is not.
 */
export function sameAddress(one: string | undefined, other: string | undefined): boolean | null {
  return one === undefined || other === undefined
    ? null
    : one.toLowerCase() === other.toLowerCase();
}

/**
 * What a token made for a command is listed as, from what the command called itself and where
 * it runs: one line, its runs of spaces made one, cut to `max` characters as people count them.
 * Nothing in it is the deployment's word; the person reads it as the command's.
 */
export function connectLabelOf(agent: string, max: number): string {
  const characters = Array.from(agent.replace(/\s+/gu, " ").trim());
  return characters.length <= max
    ? characters.join("")
    : characters.slice(0, max).join("").trimEnd();
}

/** What the command is answered when it begins. */
export interface ConnectionStart {
  readonly code: string;
  /** The deployment's own page for the code, for the person to open. */
  readonly url: string;
  readonly secret: string;
  readonly expiresAt: Date;
  readonly intervalSeconds: number;
}

/** What a claim finds: nothing, a request still waiting, or one a person approved. */
export type Claim =
  | { readonly status: "none" }
  | { readonly status: "pending"; readonly expiresAt: Date }
  | {
      readonly status: "approved";
      readonly request: ConnectRequestRecord;
      readonly user: UserRecord;
    };

export interface ConnectionsOptions {
  readonly database: Database;
  readonly clock: Clock;
  readonly logger: Logger;
  /**
   * The repository tokens an approved request ends in, where people sign in at a git host;
   * left out where the token is a pack token, which the routes make themselves.
   */
  readonly tokens?: RepoTokens | undefined;
  /** The origin people use: where the page of a code is. */
  readonly origin: string;
}

export class Connections {
  readonly #options: ConnectionsOptions;

  constructor(options: ConnectionsOptions) {
    this.#options = options;
  }

  /**
   * Begins a connection for a command that says what it wants and what it calls itself: a
   * repository, as `repositoryKey` writes it, or the packs of the directory, as a grant's
   * address writes them, and whether to read or to publish; `origin` is where its request came
   * from.
   */
  async begin(
    asked: { readonly address: string; readonly may: PackTokenMay },
    agent: string,
    origin: ConnectOrigin = {},
  ): Promise<ConnectionStart> {
    const userAgent = origin.userAgent?.slice(0, MAX_CONNECT_USER_AGENT_LENGTH);
    const { database, clock, origin: site } = this.#options;
    const now = clock.now();
    const expiresAt = new Date(now.getTime() + CONNECT_REQUEST_TTL_MS);
    const secret = newToken(CONNECT_SECRET_PREFIX);
    // A code a live request holds already fails the insert; the space is large, so another try is enough.
    for (let attempt = 0; ; attempt += 1) {
      const code = newCode();
      try {
        const made = await createConnectRequest(
          database,
          {
            code,
            secretHash: hashToken(secret),
            address: asked.address,
            may: asked.may,
            agent,
            from: origin.from,
            // What the share of one address is counted by: the rule the limits count a client
            // address by, so that the two never disagree about who is one client.
            network: networkOf(origin.from?.address),
            userAgent: userAgent === "" ? undefined : userAgent,
            expiresAt,
            now,
          },
          {
            waiting: MAX_WAITING_CONNECT_REQUESTS,
            perNetwork: MAX_WAITING_CONNECT_REQUESTS_PER_ADDRESS,
          },
        );
        if (made.status !== "made") {
          throw new ConnectLimitError(made.status);
        }
        const { request } = made;
        return {
          code: request.code,
          url: `${site}${connectPagePath(request.code)}`,
          secret,
          expiresAt: request.expiresAt,
          intervalSeconds: CONNECT_CLAIM_INTERVAL_SECONDS,
        };
      } catch (error) {
        if (attempt < 2 && isUniqueViolation(error)) {
          continue;
        }
        throw error;
      }
    }
  }

  /** What asks to connect under a code, for the person who would approve it, or nothing. */
  look(code: string): Promise<ConnectRequestRecord | undefined> {
    const { database, clock } = this.#options;
    return findConnectRequestByCode(database, code, clock.now());
  }

  /** Records the person's yes. False when there is nothing left to approve under the code. */
  approve(
    code: string,
    user: UserRecord,
    choice: { readonly label: string; readonly expiresInDays: number | null },
  ): Promise<boolean> {
    const { database, clock } = this.#options;
    return approveConnectRequest(database, {
      code,
      userId: user.id,
      label: choice.label,
      expiresInDays: choice.expiresInDays,
      now: clock.now(),
    });
  }

  /** Ends a request: the person said no, or what was approved cannot be given. */
  end(id: string): Promise<boolean> {
    return deleteConnectRequest(this.#options.database, id);
  }

  /**
   * What a secret finds, with the request left where it is: the caller resolves the repository
   * for the person who approved before anything is spent, since the git host may not answer.
   */
  async claim(secret: string): Promise<Claim> {
    const { database, clock } = this.#options;
    const found = await findConnectRequestBySecret(database, hashToken(secret), clock.now());
    if (found === undefined) {
      return { status: "none" };
    }
    if (found.approval === undefined) {
      return { status: "pending", expiresAt: found.expiresAt };
    }
    const user = await findUser(database, found.approval.userId);
    return user === undefined ? { status: "none" } : { status: "approved", request: found, user };
  }

  /**
   * Takes an approved request out of the table, so that the token is made for it once: whoever
   * presents the secret second finds nothing. `undefined` when it is gone already.
   */
  take(secret: string): Promise<ConnectRequestRecord | undefined> {
    const { database, clock } = this.#options;
    return takeApprovedConnectRequest(database, hashToken(secret), clock.now());
  }

  /**
   * Makes the token an approved request asked for, as the person who approved it, for the
   * repository the caller resolved for them a moment ago. `undefined` when they hold as many as
   * one may.
   */
  async issue(
    request: ConnectRequestRecord,
    user: UserRecord,
    repo: RepoRecord,
    address: Address,
  ): Promise<{ readonly token: string; readonly record: RepoTokenRecord } | undefined> {
    const { approval } = request;
    if (approval === undefined) {
      throw new Error("an approved request has an approval");
    }
    const { tokens } = this.#options;
    if (tokens === undefined) {
      throw new Error("a repository token is made where people sign in at a git host");
    }
    const made = await tokens.create(user, repo, address, {
      label: approval.label,
      expiresInDays: approval.expiresInDays,
    });
    if (made !== undefined) {
      this.#options.logger.info(
        { user: user.id, token: made.record.id, agent: request.agent },
        "repository token made for a command that connected",
      );
    }
    return made;
  }
}
