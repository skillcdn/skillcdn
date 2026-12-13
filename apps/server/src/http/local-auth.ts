import {
  ACCOUNT_PASSWORD_MAX_LENGTH,
  ACCOUNT_PASSWORD_MIN_LENGTH,
  AUTH_ROUTES,
  type RestLocalPassword,
  type RestLocalSignIn,
} from "@skillcdn/core";
import type { LocalAccountRecord } from "@skillcdn/db";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import * as z from "zod";
import { type Audit, type AuditActor, NOBODY } from "../audit/audit.js";
import type { LocalAccounts, PasswordProblem } from "../auth/local-accounts.js";
import { PasswordsBusyError } from "../auth/passwords.js";
import type { SessionClient, Sessions } from "../auth/sessions.js";
import { addressKey, type Limits } from "../limits/limits.js";
import type { Logger } from "../logger.js";
import { clientOf } from "./audited.js";
import { browserSaidOf } from "./client-device.js";
import { refusalOf } from "./limited.js";
import { type AppEnv, clientPlaceOf } from "./request-context.js";
import { errorBody } from "./rest.js";
import { registerSessionRoutes, restUser } from "./session-routes.js";

/**
 * Signing in as an account of the installation (ADR-0171): an email and a password posted from
 * the sign-in dialog, the password an account sets for itself, and what any signed-in person
 * has, their sessions and the route that signs them out. It exists only where the deployment
 * keeps accounts of its own; elsewhere these paths are nothing.
 */
export interface LocalAuthDependencies {
  /** The origin people use. Every request here has to come from its pages. */
  readonly origin: string;
  readonly sessions: Sessions;
  readonly accounts: LocalAccounts;
  /** A password that was not the account's counts for its client address in `sign-in` (ADR-0165). */
  readonly rateLimits: Limits;
  readonly audit: Audit;
  readonly logger: Logger;
}

/** Two short texts; far more than any pair of them is. */
const MAX_BODY_BYTES = 16 * 1024;
/** A password is hashed whatever its length, but nothing longer than this is one. */
const MAX_FIELD_LENGTH = 1024;

const signInSchema = z.object({
  email: z.string().max(MAX_FIELD_LENGTH),
  password: z.string().max(MAX_FIELD_LENGTH),
});
const passwordSchema = z.object({
  email: z.string().max(MAX_FIELD_LENGTH).optional(),
  current: z.string().max(MAX_FIELD_LENGTH),
  password: z.string().max(MAX_FIELD_LENGTH),
});

const PASSWORD_PROBLEMS: Record<PasswordProblem, { code: string; message: string }> = {
  length: {
    code: "password.length",
    message: `A password is ${ACCOUNT_PASSWORD_MIN_LENGTH} to ${ACCOUNT_PASSWORD_MAX_LENGTH} characters long.`,
  },
  email: { code: "password.is_email", message: "A password is not the account's email." },
  same: { code: "password.unchanged", message: "The new password is the current one." },
};

const actorOf = (account: LocalAccountRecord): AuditActor => ({
  kind: "account",
  id: account.user.id,
  label: account.email,
});

export function registerLocalAuth(app: Hono<AppEnv>, dependencies: LocalAuthDependencies): void {
  const { origin, sessions, accounts, rateLimits, audit, logger } = dependencies;

  const smallJson = bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: (c) => c.json(errorBody("request.too_large", "The request body is too large."), 413),
  });
  /**
   * A browser names the origin of every request that posts, and these come from the
   * deployment's own pages or from nowhere: another site's page signs nobody in and changes
   * nobody's password.
   */
  const fromOwnPages = (c: Context<AppEnv>): boolean => c.req.header("origin") === origin;
  const foreignOrigin = (c: Context<AppEnv>): Response =>
    c.json(errorBody("auth.forbidden_origin", "This request must come from the site itself."), 403);
  /** What the browser says it is and where it is, for the person's list of sessions. */
  const clientAt = (c: Context<AppEnv>): SessionClient => ({
    browser: browserSaidOf(c.req.raw.headers),
    from: clientPlaceOf(c),
  });
  const busy = (c: Context<AppEnv>): Response => {
    c.header("retry-after", "2");
    return c.json(
      errorBody("sign_in.busy", "Too many people are signing in at once. Try again in a moment."),
      503,
    );
  };

  /**
   * A password that was not the account's: counted for the client address, never for the
   * account, so that nobody is locked out of their account by somebody else's guesses; written
   * to the log and to the audit record; and answered the same whether the email is an account's
   * or not. Of an email that is no account's nothing is kept: people type other things into
   * that field than addresses.
   */
  const wrong = async (
    c: Context<AppEnv>,
    account: LocalAccountRecord | undefined,
  ): Promise<Response> => {
    rateLimits.take("sign-in", addressKey(c.get("clientAddress")));
    logger.warn(
      {
        requestId: c.get("requestId"),
        clientAddress: c.get("clientAddress"),
        user: account?.user.id,
      },
      "a sign-in with a wrong email or password",
    );
    await audit.record({
      actor: NOBODY,
      client: clientOf(c),
      action: "account.sign_in_refused",
      target: account?.email,
      outcome: "refused",
      details: { reason: "credentials", known: account !== undefined },
    });
    return c.json(errorBody("sign_in.refused", "The email or the password is wrong."), 401);
  };

  /** The right password of an account that is disabled: said to whoever has it, and to nobody else. */
  const disabled = async (c: Context<AppEnv>, account: LocalAccountRecord): Promise<Response> => {
    logger.warn(
      { requestId: c.get("requestId"), user: account.user.id },
      "a sign-in to a disabled account",
    );
    await audit.record({
      actor: NOBODY,
      client: clientOf(c),
      action: "account.sign_in_refused",
      target: account.email,
      outcome: "refused",
      details: { reason: "disabled" },
    });
    return c.json(
      errorBody("account.disabled", "This account is disabled. Ask an administrator."),
      403,
    );
  };

  const signedIn = async (c: Context<AppEnv>, account: LocalAccountRecord): Promise<void> => {
    logger.info({ requestId: c.get("requestId"), user: account.user.id }, "account signed in");
    await audit.record({
      actor: actorOf(account),
      client: clientOf(c),
      action: "account.signed_in",
      target: account.email,
      outcome: "done",
    });
  };

  app.post(AUTH_ROUTES.localLogin, smallJson, async (c) => {
    c.header("cache-control", "no-store");
    if (!fromOwnPages(c)) {
      return foreignOrigin(c);
    }
    // Past the count nothing is compared, the right password with it, until the time is over:
    // a password is guessed no faster than the bucket takes, and a refusal costs no hash.
    const over = refusalOf(rateLimits, c, "sign-in", { count: false });
    if (over !== undefined) {
      return over;
    }
    const parsed = signInSchema.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) {
      return c.json(errorBody("sign_in.invalid", "A sign-in takes an email and a password."), 400);
    }
    let outcome: Awaited<ReturnType<LocalAccounts["signIn"]>>;
    try {
      outcome = await accounts.signIn(parsed.data, clientAt(c));
    } catch (error) {
      if (error instanceof PasswordsBusyError) {
        return busy(c);
      }
      throw error;
    }
    switch (outcome.status) {
      case "refused":
        return wrong(c, outcome.account);
      case "disabled":
        return disabled(c, outcome.account);
      case "password_change_required": {
        // No session: an account answers for nothing before it has a password of its own.
        const body: RestLocalSignIn = { status: "password_change_required" };
        return c.json(body);
      }
      case "signed_in": {
        await signedIn(c, outcome.account);
        c.header("set-cookie", outcome.cookie);
        const body: RestLocalSignIn = { status: "signed_in" };
        return c.json(body);
      }
    }
  });

  app.post(AUTH_ROUTES.localPassword, smallJson, async (c) => {
    c.header("cache-control", "no-store");
    if (!fromOwnPages(c)) {
      return foreignOrigin(c);
    }
    const over = refusalOf(rateLimits, c, "sign-in", { count: false });
    if (over !== undefined) {
      return over;
    }
    const parsed = passwordSchema.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) {
      return c.json(
        errorBody(
          "password.invalid",
          "A password change takes the current password and a new one.",
        ),
        400,
      );
    }
    // A session says whose password it is; without one the email does, and the current
    // password is the one the server made.
    const session = await sessions.signedIn(c.req.header("cookie"), clientPlaceOf(c));
    const { email } = parsed.data;
    if (session === undefined && email === undefined) {
      return c.json(errorBody("auth.required", "Sign in to continue."), 401);
    }
    const who =
      session !== undefined
        ? { userId: session.user.id, sessionId: session.sessionId }
        : { email: email ?? "" };
    let outcome: Awaited<ReturnType<LocalAccounts["setPassword"]>>;
    try {
      outcome = await accounts.setPassword(
        { who, current: parsed.data.current, password: parsed.data.password },
        clientAt(c),
      );
    } catch (error) {
      if (error instanceof PasswordsBusyError) {
        return busy(c);
      }
      throw error;
    }
    switch (outcome.status) {
      case "unacceptable": {
        const problem = PASSWORD_PROBLEMS[outcome.problem];
        return c.json(errorBody(problem.code, problem.message), 400);
      }
      case "refused": {
        if (session === undefined || outcome.account === undefined) {
          return wrong(c, outcome.account);
        }
        // The current password of whoever is signed in, wrong: counted like any wrong
        // password, and recorded as what it was, a change that was refused.
        rateLimits.take("sign-in", addressKey(c.get("clientAddress")));
        await audit.record({
          actor: actorOf(outcome.account),
          client: clientOf(c),
          action: "account.password_changed",
          target: outcome.account.email,
          outcome: "refused",
          details: { reason: "current" },
        });
        return c.json(errorBody("sign_in.refused", "The current password is wrong."), 401);
      }
      case "disabled":
        return disabled(c, outcome.account);
      case "changed": {
        logger.info(
          { requestId: c.get("requestId"), user: outcome.account.user.id, ended: outcome.ended },
          "account password changed",
        );
        await audit.record({
          actor: actorOf(outcome.account),
          client: clientOf(c),
          action: "account.password_changed",
          target: outcome.account.email,
          outcome: "done",
          details: { first: outcome.cookie !== undefined, ended: outcome.ended },
        });
        if (outcome.cookie !== undefined) {
          await signedIn(c, outcome.account);
          c.header("set-cookie", outcome.cookie);
        }
        const body: RestLocalPassword = { ended: outcome.ended };
        return c.json(body);
      }
    }
  });

  // Signing out, who is signed in, and their sessions: as for anyone who signs in anywhere.
  registerSessionRoutes(app, {
    origin,
    sessions,
    logger,
    shown: async (user) => {
      const access = await accounts.access(user.id);
      return access === undefined || access.disabled ? undefined : restUser(user, access.role);
    },
  });
}
