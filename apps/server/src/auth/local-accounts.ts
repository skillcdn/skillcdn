import {
  ACCOUNT_PASSWORD_MAX_LENGTH,
  ACCOUNT_PASSWORD_MIN_LENGTH,
  type AccountRole,
  type Clock,
  hasForbiddenCodePoint,
  LOCAL_HOST_KEY,
  localOwnerOfPath,
  localOwnerPath,
  parseAddress,
  ROOT_PATH,
} from "@skillcdn/core";
import {
  type AccountGrantRecord,
  addAccountGrant,
  changeLocalAccount,
  countLocalAccounts,
  createLocalAccount,
  type Database,
  findListedLocalAccount,
  findLocalAccess,
  findLocalCredential,
  findLocalCredentialOf,
  type GrantAbility,
  type GrantScope,
  type ListedLocalAccount,
  type LocalAccess,
  type LocalAccountCounts,
  type LocalAccountRecord,
  type LocalAccountsFilter,
  localAccountCounts,
  noteLocalSignIn,
  pageLocalAccounts,
  rehashLocalPassword,
  removeAccountGrant,
  setLocalAccountDisabled,
  setLocalPassword,
} from "@skillcdn/db";
import type { Logger } from "../logger.js";
import type { MakerReach } from "./pack-tokens.js";
import { newOneTimePassword, oneTimePasswordAsTyped, type Passwords } from "./passwords.js";
import type { SessionClient, Sessions } from "./sessions.js";

// The accounts of an installation (ADR-0171): people it was told of, who sign in with an email
// and a password. Nobody registers: an account is made for a person with a password the server
// makes and shows once, which the person replaces by their own before anything is answered to
// them. No password, of either kind, is logged, kept or returned by anything here but the one
// answer that shows a new one. What an account reads is said by its role and its grants
// (ADR-0172): an administrator reads every pack of the directory, a member what grants cover.

/** How many accounts an installation holds: far more than the people of one, and a bound. */
export const MAX_LOCAL_ACCOUNTS = 1000;
/** An address of the mail system is at most this long. */
export const ACCOUNT_EMAIL_MAX_LENGTH = 254;
export const ACCOUNT_NAME_MAX_LENGTH = 80;
/** How many grants one account holds: an owner's packs are one grant, so few are ever needed. */
export const MAX_GRANTS_PER_ACCOUNT = 100;

/** The packs a grant covers, without what it allows on them. */
export type GrantedPacks = Pick<GrantScope, "owner" | "pack">;

/**
 * Grants as one account is to hold them: one a scope, the one that publishes where the same
 * packs are named to read and to publish, since publishing reads too (ADR-0178).
 */
export function oneGrantAScope(grants: readonly GrantScope[]): GrantScope[] {
  const kept = new Map<string, GrantScope>();
  for (const grant of grants) {
    const key = JSON.stringify([grant.owner, grant.pack]);
    const held = kept.get(key);
    if (held === undefined || (held.may === "read" && grant.may === "publish")) {
      kept.set(key, grant);
    }
  }
  return [...kept.values()];
}

/**
 * The packs a grant is asked for, as an address spells them: `/local` for every pack of the
 * directory, `/local/<owner>` for an owner's, `/local/<owner>/<name>` for one. Nothing for
 * anything else: a grant says nothing of a git host's repositories, of a ref or of a folder.
 */
export function grantedPacksOf(text: string): GrantedPacks | undefined {
  if (text === `/${LOCAL_HOST_KEY}`) {
    return { owner: null, pack: null };
  }
  const owner = localOwnerOfPath(text);
  if (owner !== undefined) {
    return { owner, pack: null };
  }
  const parsed = parseAddress(text);
  return parsed.ok &&
    parsed.value.host === LOCAL_HOST_KEY &&
    parsed.value.ref === undefined &&
    parsed.value.path === ROOT_PATH
    ? { owner: parsed.value.owner, pack: parsed.value.repo }
    : undefined;
}

/** The address of what a grant covers, as {@link grantedPacksOf} reads it. */
export function addressOfGrant(grant: GrantedPacks): string {
  if (grant.owner === null) {
    return `/${LOCAL_HOST_KEY}`;
  }
  const owner = localOwnerPath(grant.owner);
  return grant.pack === null ? owner : `${owner}/${grant.pack}`;
}

/**
 * What an account reads of the directory's packs where they are not everyone's: every pack, the
 * packs its grants cover, or none.
 */
export type PackReading = "every" | readonly GrantedPacks[] | undefined;

/** Whether a reading covers a pack, named as the directory spells its owner and its name. */
export function readingCovers(
  reading: PackReading,
  pack: { readonly owner: string; readonly name: string },
): boolean {
  if (reading === undefined || reading === "every") {
    return reading === "every";
  }
  return reading.some(
    (grant) => grant.owner === pack.owner && (grant.pack === null || grant.pack === pack.name),
  );
}

/**
 * An email as an account is kept under: trimmed and in lower case. Nothing when it is not one
 * address of a plain shape; whether mail reaches it is nobody's question here, since none is
 * sent.
 */
export function accountEmailOf(text: string): string | undefined {
  const email = text.trim().toLowerCase();
  return email.length <= ACCOUNT_EMAIL_MAX_LENGTH &&
    /^[^\s@]+@[^\s@]+$/u.test(email) &&
    !hasForbiddenCodePoint(email)
    ? email
    : undefined;
}

/** Why a password is not one an account may set, or nothing. */
export type PasswordProblem = "length" | "email" | "same";

/** How long a password is, in characters as a person counts them, not in code units. */
const lengthOf = (text: string): number => Array.from(text).length;

export type SignInOutcome =
  /** The browser is signed in by the cookie. */
  | { readonly status: "signed_in"; readonly account: LocalAccountRecord; readonly cookie: string }
  /** The password is the one the server made: the account sets its own first, and has no session. */
  | { readonly status: "password_change_required"; readonly account: LocalAccountRecord }
  /** The email is no account's, or the password is not the account's: `account` says which. */
  | { readonly status: "refused"; readonly account: LocalAccountRecord | undefined }
  /** The password is right and the account is disabled. */
  | { readonly status: "disabled"; readonly account: LocalAccountRecord };

export type PasswordOutcome =
  | {
      readonly status: "changed";
      readonly account: LocalAccountRecord;
      /** How many other sessions of the account ended. */
      readonly ended: number;
      /** The cookie of the session that began, for an account that had none. */
      readonly cookie: string | undefined;
    }
  | { readonly status: "refused"; readonly account: LocalAccountRecord | undefined }
  | { readonly status: "disabled"; readonly account: LocalAccountRecord }
  | {
      readonly status: "unacceptable";
      readonly account: LocalAccountRecord | undefined;
      readonly problem: PasswordProblem;
    };

export interface LocalAccountsOptions {
  readonly database: Database;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly passwords: Passwords;
  readonly sessions: Sessions;
  /** Whether a session that ends stays as a past sign-in. */
  readonly keepPastSessions: boolean;
}

export class LocalAccounts {
  readonly #options: LocalAccountsOptions;

  constructor(options: LocalAccountsOptions) {
    this.#options = options;
  }

  /**
   * Checks an email and a password. An email that is no account costs what a wrong password
   * costs, so that neither the answer nor the time it takes says which it was. A disabled
   * account is told so only with its right password.
   */
  async signIn(
    input: { readonly email: string; readonly password: string },
    client: SessionClient,
  ): Promise<SignInOutcome> {
    const { database, clock, passwords, sessions, logger } = this.#options;
    const email = accountEmailOf(input.email);
    const found = email === undefined ? undefined : await findLocalCredential(database, email);
    if (found === undefined) {
      await passwords.spend(input.password);
      return { status: "refused", account: undefined };
    }
    // A password the server made is read back from a screen or a note: its case, hyphens and
    // spaces are not what is asked.
    const password = found.passwordMustChange
      ? oneTimePasswordAsTyped(input.password)
      : input.password;
    const verdict = await passwords.verify(password, found.passwordHash);
    if (!verdict.ok) {
      return { status: "refused", account: found };
    }
    if (found.disabledAt !== undefined) {
      return { status: "disabled", account: found };
    }
    if (found.passwordMustChange) {
      return { status: "password_change_required", account: found };
    }
    if (verdict.stale) {
      // The hash was made at another cost than a new one is: made again now that the password
      // is here. A sign-in does not fail for it.
      try {
        await rehashLocalPassword(database, found.user.id, {
          from: found.passwordHash,
          to: await passwords.hash(password),
        });
      } catch (error) {
        logger.warn({ err: error, user: found.user.id }, "a password was not hashed again");
      }
    }
    await noteLocalSignIn(database, found.user.id, clock.now());
    const cookie = await sessions.start(found.user, { ...client, signedInWith: LOCAL_HOST_KEY });
    return { status: "signed_in", account: found, cookie };
  }

  /**
   * Sets the password of an account: for a session, another one for the account it is, which
   * ends its other sessions; for an email, the first one of an account that signs in with the
   * password the server made, which begins its session. Either way the current password is
   * asked.
   */
  async setPassword(
    input: {
      readonly who:
        | { readonly userId: string; readonly sessionId: string }
        | { readonly email: string };
      readonly current: string;
      readonly password: string;
    },
    client: SessionClient,
  ): Promise<PasswordOutcome> {
    const { database, clock, passwords, sessions, keepPastSessions } = this.#options;
    const length = lengthOf(input.password);
    if (length < ACCOUNT_PASSWORD_MIN_LENGTH || length > ACCOUNT_PASSWORD_MAX_LENGTH) {
      return { status: "unacceptable", account: undefined, problem: "length" };
    }
    let found: Awaited<ReturnType<typeof findLocalCredential>>;
    if ("email" in input.who) {
      const email = accountEmailOf(input.who.email);
      found = email === undefined ? undefined : await findLocalCredential(database, email);
    } else {
      found = await findLocalCredentialOf(database, input.who.userId);
    }
    if (found === undefined) {
      await passwords.spend(input.current);
      return { status: "refused", account: undefined };
    }
    const current = found.passwordMustChange
      ? oneTimePasswordAsTyped(input.current)
      : input.current;
    if (!(await passwords.verify(current, found.passwordHash)).ok) {
      return { status: "refused", account: found };
    }
    if (found.disabledAt !== undefined) {
      return { status: "disabled", account: found };
    }
    if (input.password.trim().toLowerCase() === found.email) {
      return { status: "unacceptable", account: found, problem: "email" };
    }
    if (input.password === input.current || input.password === current) {
      return { status: "unacceptable", account: found, problem: "same" };
    }
    const now = clock.now();
    const sessionId = "email" in input.who ? undefined : input.who.sessionId;
    const ended = await setLocalPassword(database, found.user.id, {
      passwordHash: await passwords.hash(input.password),
      mustChange: false,
      now,
      // The person's own doing, as ending a session from the list is.
      sessions: { by: "ended", keep: keepPastSessions, exceptSessionId: sessionId },
    });
    if (ended === undefined) {
      return { status: "refused", account: undefined };
    }
    let cookie: string | undefined;
    if (sessionId === undefined) {
      await noteLocalSignIn(database, found.user.id, now);
      cookie = await sessions.start(found.user, { ...client, signedInWith: LOCAL_HOST_KEY });
    }
    return { status: "changed", account: found, ended, cookie };
  }

  /** What a signed-in user is as an account of the installation: its role, and whether it is disabled. */
  access(userId: string): Promise<LocalAccess | undefined> {
    return findLocalAccess(this.#options.database, userId);
  }

  /**
   * What a signed-in user reads of the directory's packs (ADR-0172): an administrator every
   * pack, a member what its grants cover, a grant that publishes as one that reads, and a
   * disabled account or a user that is no account of the installation nothing.
   */
  async reading(userId: string): Promise<PackReading> {
    const access = await this.access(userId);
    if (access === undefined || access.disabled) {
      return undefined;
    }
    if (access.role === "admin") {
      return "every";
    }
    const { grants } = access;
    if (grants.some((grant) => grant.owner === null)) {
      return "every";
    }
    return grants.length === 0 ? undefined : grants;
  }

  /**
   * What a signed-in user may hand an agent as a token (ADR-0178): every pack, to read or to
   * publish, for an enabled administrator; what its grants cover and allow, for an enabled
   * member; nothing for a disabled account and for a user that is no account of the
   * installation.
   */
  async makerReach(userId: string): Promise<MakerReach> {
    const access = await this.access(userId);
    if (access === undefined || access.disabled) {
      return undefined;
    }
    return access.role === "admin" ? "every" : access.grants;
  }

  /**
   * A page of the accounts a filter holds, by email (ADR-0183): at most `limit`, after the
   * account of the email `after`; the email the next page starts after, where there is one; and
   * how many accounts the filter holds in all.
   */
  async page(
    filter: LocalAccountsFilter,
    page: { readonly after?: string | undefined; readonly limit: number },
  ): Promise<{
    readonly items: readonly ListedLocalAccount[];
    readonly next: string | undefined;
    readonly total: number;
  }> {
    const { database } = this.#options;
    // One more than the page holds says whether another follows.
    const [found, total] = await Promise.all([
      pageLocalAccounts(database, { ...filter, after: page.after, limit: page.limit + 1 }),
      countLocalAccounts(database, filter),
    ]);
    const items = found.slice(0, page.limit);
    return {
      items,
      next: found.length > page.limit ? items.at(-1)?.email : undefined,
      total,
    };
  }

  /**
   * The accounts at a glance (ADR-0183): how many there are, administrators, disabled and
   * waiting for their own password, and the first `limit` of those waiting, by email.
   */
  async summary(limit: number): Promise<{
    readonly counts: LocalAccountCounts;
    readonly waiting: readonly ListedLocalAccount[];
  }> {
    const { database } = this.#options;
    const [counts, waiting] = await Promise.all([
      localAccountCounts(database),
      pageLocalAccounts(database, { waiting: true, limit }),
    ]);
    return { counts, waiting };
  }

  find(userId: string): Promise<ListedLocalAccount | undefined> {
    return findListedLocalAccount(this.#options.database, userId);
  }

  /**
   * Makes an account for a person, with a password made here that the answer holds and nothing
   * else does: the account replaces it when it first signs in.
   */
  async make(input: {
    /** As {@link accountEmailOf} gave it. */
    readonly email: string;
    readonly name: string | undefined;
    readonly role: AccountRole;
    /** What the account may read from the start; none unless said. */
    readonly grants?: readonly GrantScope[] | undefined;
    /** The administrator who makes it; left out for the operator. */
    readonly by: string | undefined;
  }): Promise<
    | {
        readonly status: "made";
        readonly account: ListedLocalAccount;
        readonly password: string;
      }
    | { readonly status: "email_taken" | "limit" }
  > {
    const { database, clock, passwords } = this.#options;
    const password = newOneTimePassword();
    const made = await createLocalAccount(
      database,
      {
        email: input.email,
        name: input.name,
        role: input.role,
        passwordHash: await passwords.hash(password),
        createdBy: input.by,
        grants: oneGrantAScope(input.grants ?? []),
        now: clock.now(),
      },
      MAX_LOCAL_ACCOUNTS,
    );
    return made.status === "made" ? { ...made, password } : made;
  }

  /** Changes what an account is called, or its role; the last enabled administrator stays one. */
  change(
    userId: string,
    change: { readonly name?: string | null | undefined; readonly role?: AccountRole | undefined },
  ): Promise<"changed" | "not_found" | "last_admin"> {
    const { database, clock } = this.#options;
    return changeLocalAccount(database, userId, { ...change, now: clock.now() });
  }

  /**
   * Replaces the password of an account by one made here, which the answer holds and nothing
   * else does, and ends every session of the account. Nothing for an id that names no account.
   */
  async resetPassword(userId: string): Promise<string | undefined> {
    const { database, clock, passwords, keepPastSessions } = this.#options;
    const password = newOneTimePassword();
    const ended = await setLocalPassword(database, userId, {
      passwordHash: await passwords.hash(password),
      mustChange: true,
      now: clock.now(),
      // Not the person's doing: what the sessions stood on is gone.
      sessions: { by: "access", keep: keepPastSessions },
    });
    return ended === undefined ? undefined : password;
  }

  /**
   * Gives an account a grant: what it may do on every pack, on an owner's or on one. `exists`
   * with the grant it has for the same packs already, which changes nothing; `changed` where
   * that grant allowed another thing, which it allows now in place of the other.
   */
  addGrant(
    userId: string,
    grant: GrantedPacks & { readonly may: GrantAbility; readonly by: string | undefined },
  ): Promise<
    | { readonly status: "made" | "exists"; readonly grant: AccountGrantRecord }
    | {
        readonly status: "changed";
        readonly grant: AccountGrantRecord;
        readonly was: GrantAbility;
      }
    | { readonly status: "not_found" | "limit" }
  > {
    const { database, clock } = this.#options;
    return addAccountGrant(
      database,
      {
        userId,
        owner: grant.owner,
        pack: grant.pack,
        may: grant.may,
        createdBy: grant.by,
        now: clock.now(),
      },
      MAX_GRANTS_PER_ACCOUNT,
    );
  }

  /** Takes a grant from an account, and answers with it; nothing when the account holds none such. */
  removeGrant(userId: string, grantId: string): Promise<AccountGrantRecord | undefined> {
    return removeAccountGrant(this.#options.database, { userId, grantId });
  }

  /** Disables an account, which ends its sessions at once, or enables it again. */
  setDisabled(
    userId: string,
    disabled: boolean,
  ): Promise<"changed" | "unchanged" | "not_found" | "last_admin"> {
    const { database, clock, keepPastSessions } = this.#options;
    return setLocalAccountDisabled(database, userId, {
      disabled,
      now: clock.now(),
      keepSessions: keepPastSessions,
    });
  }
}
