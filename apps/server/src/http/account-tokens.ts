import {
  hasForbiddenCodePoint,
  LOCAL_HOST_KEY,
  PACK_TOKEN_ABILITIES,
  PACK_TOKEN_DEFAULT_DAYS,
  PACK_TOKEN_MAX_DAYS,
  PACK_TOKEN_MAX_LABEL_LENGTH,
  REST_ROUTES,
  type RestAccountToken,
  type RestAccountTokens,
  type RestNewAccountToken,
} from "@skillcdn/core";
import type { PackTokenRecord } from "@skillcdn/db";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import * as z from "zod";
import type { Audit } from "../audit/audit.js";
import {
  addressOfGrant,
  type GrantedPacks,
  grantedPacksOf,
  type LocalAccounts,
} from "../auth/local-accounts.js";
import {
  endedTokenDetails,
  MAX_PACK_TOKENS_PER_ACCOUNT,
  type MakerReach,
  type PackTokenReach,
  type PackTokens,
  reachWithin,
} from "../auth/pack-tokens.js";
import type { Sessions } from "../auth/sessions.js";
import type { Logger } from "../logger.js";
import { auditing, noted, records } from "./audited.js";
import { type AppEnv, clientPlaceOf } from "./request-context.js";
import { errorBody } from "./rest.js";

// The tokens an account of the installation makes for its own agents (ADR-0178): listed, made
// and ended by the account itself, signed in, beside its sessions. A token reaches no more than
// a grant of the account and does no more than that grant allows; an administrator, who reads
// and publishes everything, makes any. It is the same kind of token the operator makes, and it
// holds only while its maker still may do what it asks, which the token's own check asks at
// every use. Each token made and ended is an event of the audit record, as that account.

/** Where an account lists, makes and ends the tokens of its agents. */
export const ACCOUNT_TOKENS_ROUTE = `${REST_ROUTES.me}/pack-tokens`;

/** A few short texts; far more than any body here is. */
const MAX_BODY_BYTES = 16 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const requestSchema = z.object({
  address: z.string().min(1).max(300),
  may: z.enum(PACK_TOKEN_ABILITIES).optional(),
  label: z
    .string()
    .transform((value) => value.replace(/\s+/gu, " ").trim())
    .pipe(z.string().min(1).max(PACK_TOKEN_MAX_LABEL_LENGTH))
    .refine((value) => !hasForbiddenCodePoint(value)),
  // A lifetime in days, or null for a token without an end (ADR-0181), which the maker's grants
  // still bound at every use; the pages' default when left out.
  expiresInDays: z.number().int().min(1).max(PACK_TOKEN_MAX_DAYS).nullable().optional(),
});

/** A grant's packs as a token's reach: every pack, an owner's, or one. */
export const reachOfGranted = (packs: GrantedPacks): PackTokenReach =>
  packs.owner === null
    ? undefined
    : packs.pack === null
      ? { owner: packs.owner }
      : { owner: packs.owner, name: packs.pack };

/** Whether what a maker may hand out holds a token of this reach that may do this. */
export function makerMayGive(
  allowed: MakerReach,
  reach: PackTokenReach,
  may: (typeof PACK_TOKEN_ABILITIES)[number],
): boolean {
  if (allowed === "every") {
    return true;
  }
  return (
    allowed?.some(
      (grant) => reachWithin(reach, grant) && (may === "read" || grant.may === "publish"),
    ) === true
  );
}

/** What a maker may hand out, as the answer lists it: each grant as an address with what it allows. */
export function grantsShown(allowed: MakerReach): RestAccountTokens["grants"] {
  if (allowed === "every") {
    return [{ address: `/${LOCAL_HOST_KEY}`, may: "publish" }];
  }
  return (allowed ?? []).map((grant) => ({ address: addressOfGrant(grant), may: grant.may }));
}

/** A token as its maker's list shows it. */
export function accountTokenOf(record: PackTokenRecord): RestAccountToken {
  return {
    id: record.id,
    address: record.pack === null ? `/${LOCAL_HOST_KEY}` : `/${LOCAL_HOST_KEY}/${record.pack}`,
    may: record.may,
    label: record.label,
    createdAt: record.createdAt.toISOString(),
    expiresAt: record.expiresAt?.toISOString() ?? null,
    lastUsedAt: record.lastUsedAt?.toISOString() ?? null,
  };
}

export interface AccountTokenDependencies {
  /** The origin of the installation's own pages, which a request that changes something comes from. */
  readonly origin: string;
  readonly sessions: Sessions;
  readonly accounts: LocalAccounts;
  readonly tokens: PackTokens;
  /** Whether the deployment takes packs published to it, which the page says beside the choice to publish. */
  readonly publishing: boolean;
  readonly audit: Audit;
  readonly logger: Logger;
}

export function registerAccountTokens(
  app: Hono<AppEnv>,
  dependencies: AccountTokenDependencies,
): void {
  const { origin, sessions, accounts, tokens, publishing, audit, logger } = dependencies;
  const smallJson = bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: (c) => c.json(errorBody("request.too_large", "The request body is too large."), 413),
  });

  /**
   * Only a session reaches these routes, and one that changes something comes from the
   * installation's own pages; no token of any kind is taken here. What passes is done by the
   * account, as the audit record says. A request refused here leaves no event: anyone can send
   * one, and the record is not for whoever wants to fill it.
   */
  const signedIn = createMiddleware<AppEnv>(async (c, next) => {
    c.header("cache-control", "no-store");
    const who = await sessions.signedIn(c.req.header("cookie"), clientPlaceOf(c));
    if (who === undefined) {
      return c.json(errorBody("auth.required", "Sign in to continue."), 401);
    }
    if (c.req.method !== "GET" && c.req.method !== "HEAD" && c.req.header("origin") !== origin) {
      return c.json(
        errorBody("auth.forbidden_origin", "This request must come from the site itself."),
        403,
      );
    }
    c.set("actor", { kind: "account", id: who.user.id, label: who.user.login });
    await next();
  });
  // The pattern takes the list itself as well as each token under it.
  app.use(`${ACCOUNT_TOKENS_ROUTE}/*`, signedIn, auditing(audit, REST_ROUTES.me));
  /** The account the door let through. */
  const accountOf = (c: Context<AppEnv>): string => {
    const actor = c.get("actor");
    if (actor?.kind !== "account") {
      throw new Error("the door names the account");
    }
    return actor.id;
  };

  app.get(ACCOUNT_TOKENS_ROUTE, async (c) => {
    const userId = accountOf(c);
    const [items, allowed] = await Promise.all([
      tokens.madeBy(userId),
      accounts.makerReach(userId),
    ]);
    const body: RestAccountTokens = {
      items: items.map(accountTokenOf),
      limit: MAX_PACK_TOKENS_PER_ACCOUNT,
      grants: grantsShown(allowed),
      publishing,
    };
    return c.json(body);
  });

  app.post(ACCOUNT_TOKENS_ROUTE, records("pack_token.made"), smallJson, async (c) => {
    const userId = accountOf(c);
    const parsed = requestSchema.safeParse(await c.req.json().catch(() => undefined));
    const packs = parsed.success ? grantedPacksOf(parsed.data.address) : undefined;
    if (!parsed.success || packs === undefined) {
      return c.json(
        errorBody(
          "token.invalid",
          `A token takes an address, /${LOCAL_HOST_KEY}/<owner>/<name> for one pack, /${LOCAL_HOST_KEY}/<owner> for the packs of an owner or /${LOCAL_HOST_KEY} for every pack; a label of up to ${PACK_TOKEN_MAX_LABEL_LENGTH} characters; optionally may, read or publish; and optionally expiresInDays, 1 to ${PACK_TOKEN_MAX_DAYS} or null for no end, ${PACK_TOKEN_DEFAULT_DAYS} when left out.`,
        ),
        400,
      );
    }
    const reach = reachOfGranted(packs);
    const may = parsed.data.may ?? "read";
    // The address, the label and what it may do are the account's words for the token; its
    // secret is none.
    noted(c, { details: { address: addressOfGrant(packs), label: parsed.data.label, may } });
    if (!makerMayGive(await accounts.makerReach(userId), reach, may)) {
      return c.json(
        errorBody(
          "token.beyond_grants",
          "A token reaches no more than a grant of yours, and publishes only where a grant lets you publish. An administrator of this server decides what you are granted.",
        ),
        403,
      );
    }
    const made = await tokens.create({
      reach,
      may,
      label: parsed.data.label,
      expiresInDays:
        parsed.data.expiresInDays === undefined
          ? PACK_TOKEN_DEFAULT_DAYS
          : parsed.data.expiresInDays,
      madeBy: userId,
      ownAgents: true,
    });
    if (typeof made === "string") {
      return c.json(
        made === "maker_limit"
          ? errorBody(
              "token.limit",
              `An account holds at most ${MAX_PACK_TOKENS_PER_ACCOUNT} tokens. End one that is no longer used.`,
            )
          : errorBody(
              "token.limit",
              "The server holds as many tokens as it may. Ask an administrator.",
            ),
        409,
      );
    }
    // The secret is in the answer and nowhere else: never in a log line or an event.
    noted(c, {
      target: made.record.id,
      details: { expiresAt: made.record.expiresAt?.toISOString() ?? null },
    });
    logger.info(
      {
        account: userId,
        token: made.record.id,
        pack: made.record.pack,
        may: made.record.may,
        requestId: c.get("requestId"),
      },
      "pack token made by an account",
    );
    const body: RestNewAccountToken = { token: made.token, item: accountTokenOf(made.record) };
    return c.json(body, 201);
  });

  app.delete(
    `${ACCOUNT_TOKENS_ROUTE}/:id`,
    records("pack_token.ended", (c) => (c.req.param("id") ?? "").slice(0, 64)),
    async (c) => {
      const userId = accountOf(c);
      const id = c.req.param("id");
      // Another account's token and one that is gone are the same nothing.
      const removed = UUID.test(id) ? await tokens.remove(id.toLowerCase(), userId) : undefined;
      logger.info(
        { account: userId, removed: removed !== undefined, requestId: c.get("requestId") },
        "pack token ended by its account",
      );
      if (removed === undefined) {
        return c.json(errorBody("token.not_found", "No such token."), 404);
      }
      noted(c, { details: endedTokenDetails(removed) });
      return c.body(null, 204);
    },
  );
}
