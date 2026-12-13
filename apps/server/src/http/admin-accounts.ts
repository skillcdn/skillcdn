import {
  ACCOUNT_ROLES,
  hasForbiddenCodePoint,
  LOCAL_HOST_KEY,
  MANAGE_PAGE_MAX,
  MANAGE_QUERY_MAX_LENGTH,
} from "@skillcdn/core";
import type { AccountGrantRecord, ListedLocalAccount } from "@skillcdn/db";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import * as z from "zod";
import {
  ACCOUNT_EMAIL_MAX_LENGTH,
  ACCOUNT_NAME_MAX_LENGTH,
  accountEmailOf,
  addressOfGrant,
  grantedPacksOf,
  type LocalAccounts,
  MAX_GRANTS_PER_ACCOUNT,
  MAX_LOCAL_ACCOUNTS,
} from "../auth/local-accounts.js";
import { PasswordsBusyError } from "../auth/passwords.js";
import type { Logger } from "../logger.js";
import { noted, records } from "./audited.js";
import { keyOfTextCursor, pageLimit, pageSearch, textCursor } from "./list-pages.js";
import type { AppEnv } from "./request-context.js";
import { errorBody } from "./rest.js";

// The accounts of the installation as whoever manages them sees them (ADR-0171): made, listed,
// renamed, given another role, given a new password, disabled and enabled, and given and taken
// what they may read (ADR-0172). Nobody registers; these operations are how an account comes to
// be. They check no credential themselves: the operator reaches them on the admin API, behind
// the operator's door, and an administrator under another prefix, behind a session's.

/** A few short texts; far more than any body here is. */
const MAX_BODY_BYTES = 16 * 1024;

const nameSchema = z
  .string()
  .transform((value) => value.trim())
  .pipe(z.string().min(1).max(ACCOUNT_NAME_MAX_LENGTH))
  .refine((value) => !hasForbiddenCodePoint(value));
const roleSchema = z.enum(ACCOUNT_ROLES);
/**
 * The packs a grant covers, as an address, and what it allows there: reading unless said, or
 * publishing, which reads too (ADR-0178).
 */
const grantSchema = z.object({
  address: z.string().max(1024),
  may: z.enum(["read", "publish"]).default("read"),
});
const newAccountSchema = z.object({
  email: z.string().max(ACCOUNT_EMAIL_MAX_LENGTH * 2),
  name: nameSchema.optional(),
  role: roleSchema,
  grants: z.array(grantSchema).max(MAX_GRANTS_PER_ACCOUNT).optional(),
});
const changeSchema = z
  .object({ name: nameSchema.nullable().optional(), role: roleSchema.optional() })
  .refine((change) => change.name !== undefined || change.role !== undefined);

/** What a page of the accounts is asked for with (ADR-0183). */
const accountsQuery = z.object({
  limit: pageLimit,
  cursor: z.string().optional(),
  query: pageSearch.optional(),
  role: roleSchema.optional(),
  disabled: z.enum(["true", "false"]).optional(),
});

const GRANT_SHAPE = `A grant takes an address, /${LOCAL_HOST_KEY} for every pack of the directory, /${LOCAL_HOST_KEY}/<owner> for the packs of an owner or /${LOCAL_HOST_KEY}/<owner>/<name> for one, and optionally may, read or publish, read when left out`;

function shownGrant(grant: AccountGrantRecord) {
  return {
    id: grant.id,
    address: addressOfGrant(grant),
    may: grant.may,
    createdAt: grant.createdAt.toISOString(),
  };
}

/** An account as the list shows it: everything but what it signs in with. */
export function shownAccount(account: ListedLocalAccount) {
  return {
    id: account.user.id,
    email: account.email,
    name: account.user.name ?? null,
    role: account.role,
    disabledAt: account.disabledAt?.toISOString() ?? null,
    /** True while the password is one the server made, which the account has yet to replace. */
    passwordMustChange: account.passwordMustChange,
    passwordSetAt: account.passwordSetAt.toISOString(),
    createdAt: account.createdAt.toISOString(),
    /** What a member may read; an administrator reads everything, whatever is here. */
    grants: account.grants.map(shownGrant),
  };
}

export function registerAccountOperations(
  app: Hono<AppEnv>,
  prefix: string,
  dependencies: { readonly accounts: LocalAccounts; readonly logger: Logger },
): void {
  const { accounts, logger } = dependencies;
  const smallJson = bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: (c) => c.json(errorBody("request.too_large", "The request body is too large."), 413),
  });
  const idOf = (c: Context<AppEnv>) => c.req.param("id");
  /** The account a path names, or nothing: an id that is no id names none. */
  const found = async (c: Context<AppEnv>): Promise<ListedLocalAccount | undefined> => {
    const id = z.uuid().safeParse(c.req.param("id"));
    const account = id.success ? await accounts.find(id.data.toLowerCase()) : undefined;
    if (account !== undefined) {
      // People know an account by its email; the event names it so, and keeps the id beside.
      noted(c, { target: account.email, details: { id: account.user.id } });
    }
    return account;
  };
  const noSuchAccount = (c: Context<AppEnv>): Response =>
    c.json(errorBody("account.not_found", "No such account."), 404);
  const lastAdministrator = (c: Context<AppEnv>): Response =>
    c.json(
      errorBody(
        "account.last_admin",
        "This is the last enabled administrator. Make another one first.",
      ),
      409,
    );
  const busy = (c: Context<AppEnv>): Response => {
    c.header("retry-after", "2");
    return c.json(errorBody("account.busy", "Too many passwords are being made at once."), 503);
  };
  /** Who makes an account, when it is an administrator: the operator is nobody of the accounts. */
  const madeBy = (c: Context<AppEnv>): string | undefined => {
    const actor = c.get("actor");
    return actor?.kind === "account" ? actor.id : undefined;
  };
  const shownAgain = async (c: Context<AppEnv>, id: string): Promise<Response> => {
    const account = await accounts.find(id);
    return account === undefined ? noSuchAccount(c) : c.json({ item: shownAccount(account) });
  };

  // A page of the accounts, by email, and how many the filters hold (ADR-0183).
  app.get(`${prefix}/accounts`, async (c) => {
    const parsed = accountsQuery.safeParse(c.req.query());
    const cursor = parsed.data?.cursor;
    const after = cursor === undefined ? undefined : keyOfTextCursor(cursor);
    if (!parsed.success || (cursor !== undefined && after === undefined)) {
      return c.json(
        errorBody(
          "account.invalid_query",
          `limit is a number from 1 to ${MANAGE_PAGE_MAX}; cursor is the nextCursor of the page before; query is a text of up to ${MANAGE_QUERY_MAX_LENGTH} characters in an email or a name; role is ${ACCOUNT_ROLES.join(" or ")}; disabled is true or false.`,
        ),
        400,
      );
    }
    const { limit, query, role, disabled } = parsed.data;
    const page = await accounts.page(
      { query, role, disabled: disabled === undefined ? undefined : disabled === "true" },
      { after, limit },
    );
    return c.json({
      items: page.items.map(shownAccount),
      nextCursor: page.next === undefined ? null : textCursor(page.next),
      total: page.total,
    });
  });

  app.post(`${prefix}/accounts`, records("account.made"), smallJson, async (c) => {
    const parsed = newAccountSchema.safeParse(await c.req.json().catch(() => undefined));
    const email = parsed.success ? accountEmailOf(parsed.data.email) : undefined;
    const grants = parsed.success
      ? (parsed.data.grants ?? []).map((grant) => {
          const packs = grantedPacksOf(grant.address);
          return packs === undefined ? undefined : { ...packs, may: grant.may };
        })
      : [];
    const granted = grants.filter((grant) => grant !== undefined);
    if (!parsed.success || email === undefined || granted.length < grants.length) {
      return c.json(
        errorBody(
          "account.invalid",
          `An account takes an email, a role (${ACCOUNT_ROLES.join(" or ")}), optionally a name of up to ${ACCOUNT_NAME_MAX_LENGTH} characters, and optionally grants, ${MAX_GRANTS_PER_ACCOUNT} at most. ${GRANT_SHAPE}.`,
        ),
        400,
      );
    }
    noted(c, { target: email, details: { role: parsed.data.role, grants: granted.length } });
    let made: Awaited<ReturnType<LocalAccounts["make"]>>;
    try {
      made = await accounts.make({
        email,
        name: parsed.data.name,
        role: parsed.data.role,
        grants: granted,
        by: madeBy(c),
      });
    } catch (error) {
      if (error instanceof PasswordsBusyError) {
        return busy(c);
      }
      throw error;
    }
    if (made.status !== "made") {
      return made.status === "email_taken"
        ? c.json(errorBody("account.exists", "An account has this email already."), 409)
        : c.json(
            errorBody(
              "account.limit",
              `The installation holds as many accounts as it may, ${MAX_LOCAL_ACCOUNTS}.`,
            ),
            409,
          );
    }
    noted(c, { details: { id: made.account.user.id } });
    logger.info(
      { account: made.account.user.id, role: made.account.role, requestId: c.get("requestId") },
      "account made",
    );
    // The password is in this answer and nowhere else: not in a log line, not in an event, and
    // the database holds only what it was hashed to.
    return c.json({ password: made.password, item: shownAccount(made.account) }, 201);
  });

  app.patch(`${prefix}/accounts/:id`, records("account.changed", idOf), smallJson, async (c) => {
    const parsed = changeSchema.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) {
      return c.json(
        errorBody(
          "account.invalid",
          `A change takes a name of up to ${ACCOUNT_NAME_MAX_LENGTH} characters, or null for none, a role (${ACCOUNT_ROLES.join(" or ")}), or both.`,
        ),
        400,
      );
    }
    const account = await found(c);
    if (account === undefined) {
      return noSuchAccount(c);
    }
    const { name, role } = parsed.data;
    noted(c, {
      details: {
        ...(name === undefined ? {} : { name: name !== null }),
        ...(role === undefined ? {} : { role, was: account.role }),
      },
    });
    const outcome = await accounts.change(account.user.id, { name, role });
    if (outcome === "last_admin") {
      return lastAdministrator(c);
    }
    if (outcome === "not_found") {
      return noSuchAccount(c);
    }
    logger.info({ account: account.user.id, requestId: c.get("requestId") }, "account changed");
    return shownAgain(c, account.user.id);
  });

  app.post(
    `${prefix}/accounts/:id/password`,
    records("account.password_reset", idOf),
    async (c) => {
      const account = await found(c);
      if (account === undefined) {
        return noSuchAccount(c);
      }
      let password: string | undefined;
      try {
        password = await accounts.resetPassword(account.user.id);
      } catch (error) {
        if (error instanceof PasswordsBusyError) {
          return busy(c);
        }
        throw error;
      }
      const after = password === undefined ? undefined : await accounts.find(account.user.id);
      if (password === undefined || after === undefined) {
        return noSuchAccount(c);
      }
      logger.info(
        { account: account.user.id, requestId: c.get("requestId") },
        "account password reset",
      );
      // As with a new account: the password is in this answer and nowhere else.
      return c.json({ password, item: shownAccount(after) });
    },
  );

  app.post(`${prefix}/accounts/:id/grants`, records("grant.made", idOf), smallJson, async (c) => {
    const parsed = grantSchema.safeParse(await c.req.json().catch(() => undefined));
    const packs = parsed.success ? grantedPacksOf(parsed.data.address) : undefined;
    if (!parsed.success || packs === undefined) {
      return c.json(errorBody("grant.invalid", `${GRANT_SHAPE}.`), 400);
    }
    const account = await found(c);
    if (account === undefined) {
      return noSuchAccount(c);
    }
    noted(c, { details: { address: addressOfGrant(packs), may: parsed.data.may } });
    const outcome = await accounts.addGrant(account.user.id, {
      ...packs,
      may: parsed.data.may,
      by: madeBy(c),
    });
    if (!("grant" in outcome)) {
      return outcome.status === "not_found"
        ? noSuchAccount(c)
        : c.json(
            errorBody(
              "grant.limit",
              `The account holds as many grants as it may, ${MAX_GRANTS_PER_ACCOUNT}. Remove one, or grant the packs of an owner at once.`,
            ),
            409,
          );
    }
    // Asking for what the account has already changes nothing, and says so; a grant of the
    // same packs that allowed another thing allows this now, and the event says what it was.
    noted(c, {
      details: {
        grant: outcome.grant.id,
        changed: outcome.status !== "exists",
        ...(outcome.status === "changed" ? { was: outcome.was } : {}),
      },
    });
    logger.info(
      { account: account.user.id, grant: outcome.grant.id, requestId: c.get("requestId") },
      "grant made",
    );
    const after = await accounts.find(account.user.id);
    return after === undefined
      ? noSuchAccount(c)
      : c.json({ item: shownAccount(after) }, outcome.status === "made" ? 201 : 200);
  });

  app.delete(`${prefix}/accounts/:id/grants/:grant`, records("grant.removed", idOf), async (c) => {
    const account = await found(c);
    if (account === undefined) {
      return noSuchAccount(c);
    }
    const id = z.uuid().safeParse(c.req.param("grant"));
    const removed = id.success
      ? await accounts.removeGrant(account.user.id, id.data.toLowerCase())
      : undefined;
    if (removed === undefined) {
      return c.json(errorBody("grant.not_found", "The account holds no such grant."), 404);
    }
    noted(c, {
      details: { grant: removed.id, address: addressOfGrant(removed), may: removed.may },
    });
    logger.info(
      { account: account.user.id, grant: removed.id, requestId: c.get("requestId") },
      "grant removed",
    );
    return shownAgain(c, account.user.id);
  });

  for (const [verb, action] of [
    ["disable", "account.disabled"],
    ["enable", "account.enabled"],
  ] as const) {
    app.post(`${prefix}/accounts/:id/${verb}`, records(action, idOf), async (c) => {
      const account = await found(c);
      if (account === undefined) {
        return noSuchAccount(c);
      }
      const outcome = await accounts.setDisabled(account.user.id, verb === "disable");
      if (outcome === "last_admin") {
        return lastAdministrator(c);
      }
      if (outcome === "not_found") {
        return noSuchAccount(c);
      }
      noted(c, { details: { changed: outcome === "changed" } });
      logger.info(
        { account: account.user.id, outcome, requestId: c.get("requestId") },
        verb === "disable" ? "account disabled" : "account enabled",
      );
      return shownAgain(c, account.user.id);
    });
  }
}
