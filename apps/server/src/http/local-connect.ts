import {
  CONNECT_AGENT_MAX_LENGTH,
  hasForbiddenCodePoint,
  LOCAL_HOST_KEY,
  PACK_TOKEN_DEFAULT_DAYS,
  PACK_TOKEN_MAX_DAYS,
  PACK_TOKEN_MAX_LABEL_LENGTH,
  parseConnectCode,
  REST_ROUTES,
  type RestConnectClaimed,
  type RestConnectDecided,
  type RestConnectStarted,
  type RestConnectView,
} from "@skillcdn/core";
import type { ConnectRequestRecord, UserRecord } from "@skillcdn/db";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import * as z from "zod";
import type { Audit } from "../audit/audit.js";
import {
  type Connections,
  ConnectLimitError,
  connectCommandOf,
  connectLabelOf,
  sameAddress,
} from "../auth/connections.js";
import { addressOfGrant, grantedPacksOf, type LocalAccounts } from "../auth/local-accounts.js";
import { MAX_PACK_TOKENS_PER_ACCOUNT, type PackTokens } from "../auth/pack-tokens.js";
import type { Sessions } from "../auth/sessions.js";
import { type Limits, personKey } from "../limits/limits.js";
import type { Logger } from "../logger.js";
import { makerMayGive, reachOfGranted } from "./account-tokens.js";
import { clientOf } from "./audited.js";
import { refusalOf } from "./limited.js";
import { type AppEnv, clientPlaceOf } from "./request-context.js";
import { errorBody } from "./rest.js";
import { restPlace, restUser } from "./session-routes.js";

// A command connecting with a code an account of the installation approves (ADR-0179), for the
// packs of the deployment's own directory: what ADR-0059 is for a repository of a git host. The
// command asks as nobody, for one pack, an owner's packs or every pack, to read or to publish,
// and is given a code for a person and a secret for itself; the person approves on the
// installation's own pages, signed in with an email and a password, and only what a grant of
// theirs covers, naming the token and choosing how long it lasts, or that it has no end, as a
// person of a git host does (ADR-0181); the command claims with its secret, and a pack token of that account is made
// then, bounded by its grants as every token an account makes is (ADR-0178), and handed over
// once. The limits of connecting and the record apply as they do for a git host's person.

export interface LocalConnectDependencies {
  /** The origin people use: a decision comes from its pages. */
  readonly origin: string;
  readonly sessions: Sessions;
  readonly accounts: LocalAccounts;
  readonly connections: Connections;
  readonly tokens: PackTokens;
  /** Whether the deployment takes packs published to it: a command asks to publish only where it does. */
  readonly publishing: boolean;
  readonly rateLimits: Limits;
  readonly audit: Audit;
  readonly logger: Logger;
}

/** A request is a few short fields. */
const MAX_BODY_BYTES = 16 * 1024;

const plainText = (max: number) =>
  z
    .string()
    .transform((value) => value.trim())
    .pipe(z.string().min(1).max(max))
    .refine((value) => !hasForbiddenCodePoint(value));

const requestSchema = z.object({
  address: z.string().min(1).max(2048),
  agent: plainText(CONNECT_AGENT_MAX_LENGTH),
  may: z.enum(["read", "publish"]).optional(),
});
/**
 * Yes or no; with a yes, what the token is listed under and how long it is good for, as a
 * person of a git host answers (ADR-0181): the command's own name and the pages' default when
 * left out, and null for a token without an end.
 */
const decisionSchema = z.object({
  approve: z.boolean(),
  label: z
    .string()
    .transform((value) => value.replace(/\s+/gu, " ").trim())
    .pipe(z.string().min(1).max(PACK_TOKEN_MAX_LABEL_LENGTH))
    .refine((value) => !hasForbiddenCodePoint(value))
    .optional(),
  expiresInDays: z.number().int().min(1).max(PACK_TOKEN_MAX_DAYS).nullable().optional(),
});
/** A secret is a prefix and a few dozen characters; this is far more than any is. */
const claimSchema = z.object({ secret: z.string().min(1).max(256) });

export function registerLocalConnect(
  app: Hono<AppEnv>,
  dependencies: LocalConnectDependencies,
): void {
  const { origin, sessions, accounts, connections, tokens, publishing, rateLimits, logger } =
    dependencies;
  const smallJson = bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: (c) => c.json(errorBody("request.too_large", "The request body is too large."), 413),
  });
  const sessionUser = (c: Context<AppEnv>): Promise<UserRecord | undefined> =>
    sessions.resolve(c.req.header("cookie"), clientPlaceOf(c));
  const signInRequired = (c: Context<AppEnv>): Response =>
    c.json(errorBody("auth.required", "Sign in to continue."), 401);
  const noSuchConnection = (c: Context<AppEnv>): Response =>
    c.json(
      errorBody("connect.not_found", "No command is waiting under this code, or its time is up."),
      404,
    );
  const beyondGrants = (c: Context<AppEnv>): Response =>
    c.json(
      errorBody(
        "connect.beyond_grants",
        "No grant of yours covers what the command asks for. An administrator of this server decides that.",
      ),
      403,
    );

  /**
   * Whether a person may give what a request asks, now: an enabled administrator anything, an
   * enabled member what a grant of theirs covers and allows. A request whose address no grant
   * could name is given to nobody.
   */
  const mayGive = async (user: UserRecord, request: ConnectRequestRecord): Promise<boolean> => {
    const packs = grantedPacksOf(request.address);
    return (
      packs !== undefined &&
      makerMayGive(await accounts.makerReach(user.id), reachOfGranted(packs), request.may)
    );
  };

  app.post(REST_ROUTES.connect, smallJson, async (c) => {
    const limited = refusalOf(rateLimits, c, "connect");
    if (limited !== undefined) {
      return limited;
    }
    c.header("cache-control", "no-store");
    const parsed = requestSchema.safeParse(await c.req.json().catch(() => undefined));
    const packs = parsed.success ? grantedPacksOf(parsed.data.address) : undefined;
    if (!parsed.success || packs === undefined) {
      return c.json(
        errorBody(
          "connect.invalid",
          `A connection names the packs of this server, as /${LOCAL_HOST_KEY}/<owner>/<name>, /${LOCAL_HOST_KEY}/<owner> or /${LOCAL_HOST_KEY}, what the command calls itself, in at most ${CONNECT_AGENT_MAX_LENGTH} characters, and optionally may, read or publish.`,
        ),
        400,
      );
    }
    const may = parsed.data.may ?? "read";
    if (may === "publish" && !publishing) {
      return c.json(
        errorBody(
          "connect.not_published",
          "This server takes no packs published to it: connect to read.",
        ),
        400,
      );
    }
    try {
      // Nothing is asked about the packs or the people here: a request is anyone's, and
      // whether a grant covers it is for the person who approves to learn.
      const started = await connections.begin(
        // As a grant writes it, so that the page and the token name it one way.
        { address: addressOfGrant(packs), may },
        parsed.data.agent,
        // Where the request came from, for the person who approves (ADR-0167).
        { from: clientPlaceOf(c), userAgent: c.req.header("user-agent") },
      );
      const body: RestConnectStarted = {
        code: started.code,
        url: started.url,
        secret: started.secret,
        expiresAt: started.expiresAt.toISOString(),
        intervalSeconds: started.intervalSeconds,
      };
      return c.json(body, 201);
    } catch (error) {
      if (error instanceof ConnectLimitError) {
        c.header("retry-after", String(error.retryAfterSeconds));
        return c.json(errorBody(error.code, error.message), error.status);
      }
      throw error;
    }
  });

  app.get(`${REST_ROUTES.connect}/:code`, async (c) => {
    c.header("cache-control", "no-store");
    const user = await sessionUser(c);
    if (user === undefined) {
      return signInRequired(c);
    }
    // Codes are not to be searched for (ADR-0165): past the count nothing is looked up.
    const searching = refusalOf(rateLimits, c, "connect-code", { person: user, count: false });
    if (searching !== undefined) {
      return searching;
    }
    const code = parseConnectCode(c.req.param("code"));
    const request = code === undefined ? undefined : await connections.look(code);
    if (request === undefined) {
      rateLimits.take("connect-code", personKey(user.id));
      return noSuchConnection(c);
    }
    const access = await accounts.access(user.id);
    const body: RestConnectView = {
      code: request.code,
      agent: request.agent,
      address: request.address,
      may: request.may,
      createdAt: request.createdAt.toISOString(),
      expiresAt: request.expiresAt.toISOString(),
      from: restPlace(request.from),
      command: connectCommandOf(request.userAgent),
      sameAddress: sameAddress(request.from.address, c.get("clientAddress")),
      approved: request.approval !== undefined,
      user: restUser(user, access?.role ?? null),
      visible: await mayGive(user, request),
      installUrl: null,
    };
    return c.json(body);
  });

  app.post(`${REST_ROUTES.connect}/:code/decision`, smallJson, async (c) => {
    c.header("cache-control", "no-store");
    if (c.req.header("origin") !== origin) {
      return c.json(
        errorBody("auth.forbidden_origin", "This request must come from the site itself."),
        403,
      );
    }
    const user = await sessionUser(c);
    if (user === undefined) {
      return signInRequired(c);
    }
    const parsed = decisionSchema.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) {
      return c.json(
        errorBody(
          "connect.invalid",
          `The answer is yes or no; a yes may name the token, in up to ${PACK_TOKEN_MAX_LABEL_LENGTH} characters, and give expiresInDays, 1 to ${PACK_TOKEN_MAX_DAYS} or null for no end.`,
        ),
        400,
      );
    }
    const searching = refusalOf(rateLimits, c, "connect-code", { person: user, count: false });
    if (searching !== undefined) {
      return searching;
    }
    const code = parseConnectCode(c.req.param("code"));
    const request = code === undefined ? undefined : await connections.look(code);
    if (request === undefined || request.approval !== undefined) {
      if (request === undefined) {
        rateLimits.take("connect-code", personKey(user.id));
      }
      return noSuchConnection(c);
    }
    if (!parsed.data.approve) {
      await connections.end(request.id);
      logger.info({ user: user.id, requestId: c.get("requestId") }, "connection declined");
      const body: RestConnectDecided = { status: "denied" };
      return c.json(body);
    }
    // Only what a grant of the person covers is approved: what the command asked, read or
    // publish, and never more, since the request says it and nothing here widens it.
    if (!(await mayGive(user, request))) {
      return beyondGrants(c);
    }
    const approved = await connections.approve(request.code, user, {
      // The person's name for the token, else the command and the machine as the request named
      // them, so that the person knows it in their list; and the lifetime they chose, else the
      // pages' default.
      label: parsed.data.label ?? connectLabelOf(request.agent, PACK_TOKEN_MAX_LABEL_LENGTH),
      expiresInDays:
        parsed.data.expiresInDays === undefined
          ? PACK_TOKEN_DEFAULT_DAYS
          : parsed.data.expiresInDays,
    });
    if (!approved) {
      return noSuchConnection(c);
    }
    logger.info({ user: user.id, requestId: c.get("requestId") }, "connection approved");
    const body: RestConnectDecided = { status: "approved" };
    return c.json(body);
  });

  app.post(`${REST_ROUTES.connect}/claim`, smallJson, async (c) => {
    c.header("cache-control", "no-store");
    const parsed = claimSchema.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) {
      return c.json(
        errorBody("connect.invalid", "A claim carries the secret the command was given."),
        400,
      );
    }
    const claim = await connections.claim(parsed.data.secret);
    if (claim.status === "none") {
      return noSuchConnection(c);
    }
    if (claim.status === "pending") {
      const body: RestConnectClaimed = {
        status: "pending",
        expiresAt: claim.expiresAt.toISOString(),
      };
      return c.json(body);
    }
    // As the person who approved may give now: a grant taken away, a role changed or the
    // account disabled since ends the request, and nothing is made.
    const { request, user } = claim;
    if (!(await mayGive(user, request))) {
      await connections.end(request.id);
      return beyondGrants(c);
    }
    // Taken here, so that the token is made once however many claims arrive at once.
    const taken = await connections.take(parsed.data.secret);
    const packs = taken === undefined ? undefined : grantedPacksOf(taken.address);
    if (taken?.approval === undefined || packs === undefined) {
      return noSuchConnection(c);
    }
    const made = await tokens.create({
      reach: reachOfGranted(packs),
      may: taken.may,
      label: taken.approval.label,
      expiresInDays: taken.approval.expiresInDays,
      madeBy: user.id,
      ownAgents: true,
    });
    if (typeof made === "string") {
      return c.json(
        errorBody(
          "token.limit",
          made === "maker_limit"
            ? `An account holds at most ${MAX_PACK_TOKENS_PER_ACCOUNT} tokens. End one that is no longer used.`
            : "The server holds as many tokens as it may. Ask an administrator.",
        ),
        409,
      );
    }
    // A token of the account's, made by its yes: an event of the record as that account, with
    // where the claim came from. Never the secret.
    await dependencies.audit.record({
      actor: { kind: "account", id: user.id, label: user.login },
      client: clientOf(c),
      action: "pack_token.made",
      target: made.record.id,
      outcome: "done",
      details: {
        address: taken.address,
        label: made.record.label,
        may: made.record.may,
        expiresAt: made.record.expiresAt?.toISOString() ?? null,
        connected: true,
      },
    });
    logger.info(
      { user: user.id, token: made.record.id, agent: taken.agent, may: made.record.may },
      "pack token made for a command that connected",
    );
    const body: RestConnectClaimed = {
      status: "connected",
      token: made.token,
      item: {
        id: made.record.id,
        address: taken.address,
        label: made.record.label,
        createdAt: made.record.createdAt.toISOString(),
        expiresAt: made.record.expiresAt?.toISOString() ?? null,
        lastUsedAt: null,
      },
    };
    return c.json(body);
  });
}
