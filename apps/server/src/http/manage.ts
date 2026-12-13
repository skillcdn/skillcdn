import { LOCAL_HOST_KEY } from "@skillcdn/core";
import type { Context, Hono } from "hono";
import { createMiddleware } from "hono/factory";
import type { LocalAccounts } from "../auth/local-accounts.js";
import type { Sessions } from "../auth/sessions.js";
import { type AdminDependencies, registerAdminOperations } from "./admin.js";
import { type AppEnv, clientPlaceOf } from "./request-context.js";
import { errorBody } from "./rest.js";

// What an administrator of the installation does (ADR-0172): a chosen part of the admin API,
// under a prefix of its own on the listener everyone reaches, for whoever is signed in as an
// administrator. The operations are the admin API's own, registered a second time; what lets a
// request reach them here is a session, where on the admin API it is the operator's token.
// Nothing here answers to that token, and `/admin/v1` answers to no session.

/** Where an administrator reaches the operations given to them. */
export const MANAGE_PREFIX = "/api/v1/manage";

/** A name of the directory, as an address spells an owner or a pack: no escape, no dot first. */
const NAME = "[A-Za-z0-9_][A-Za-z0-9._-]*";

interface Given {
  readonly methods: readonly string[];
  /** The path after the prefix, as the request wrote it. */
  readonly path: RegExp;
  /** What else the request has to say, where a route holds more than is given. */
  readonly when?: (c: Context<AppEnv>) => boolean;
}

/**
 * The operations of the admin API an administrator is given, by method and path. Everything
 * else stays the operator's: a path that is not here is nothing to an administrator, whatever
 * the admin API holds under it, so that an operation added there is not given by being added.
 */
const GIVEN: readonly Given[] = [
  // The accounts, and what each may read.
  { methods: ["GET", "POST"], path: /^\/accounts$/ },
  { methods: ["PATCH"], path: /^\/accounts\/[^/]+$/ },
  { methods: ["POST"], path: /^\/accounts\/[^/]+\/(?:password|disable|enable|grants)$/ },
  { methods: ["DELETE"], path: /^\/accounts\/[^/]+\/grants\/[^/]+$/ },
  // The tokens of the directory's packs.
  { methods: ["GET", "POST"], path: /^\/pack-tokens$/ },
  { methods: ["DELETE"], path: /^\/pack-tokens\/[^/]+$/ },
  // The featured list, and none of the operator's other lists.
  {
    methods: ["GET"],
    path: /^\/repositories$/,
    when: (c) => c.req.query("kind") === "featured",
  },
  { methods: ["PUT", "DELETE"], path: /^\/repositories\/featured\/.+$/ },
  // The packs of the directory, listed; and a published one with its kept versions, a version
  // put back, the pack withdrawn, and the record of publications (ADR-0175).
  { methods: ["GET"], path: /^\/packs$/ },
  // The owners of those packs, for who reads each owner's (ADR-0180, ADR-0183).
  { methods: ["GET"], path: /^\/pack-owners$/ },
  { methods: ["GET", "DELETE"], path: new RegExp(`^/packs/${LOCAL_HOST_KEY}/${NAME}/${NAME}$`) },
  {
    methods: ["POST"],
    path: new RegExp(`^/packs/${LOCAL_HOST_KEY}/${NAME}/${NAME}/versions/[^/]+/restore$`),
  },
  { methods: ["GET"], path: /^\/publications$/ },
  // Who reads an owner's packs, or one pack (ADR-0180).
  {
    methods: ["PUT"],
    path: new RegExp(`^/packs/${LOCAL_HOST_KEY}/${NAME}(?:/${NAME})?/visibility$`),
  },
  // A pack of the directory, read now and not at the worker's next look.
  {
    methods: ["POST"],
    path: new RegExp(`^/embeddings/index/${LOCAL_HOST_KEY}/${NAME}/${NAME}$`),
  },
  // The audit record, which nothing here changes.
  { methods: ["GET"], path: /^\/audit$/ },
  // The installation at a glance, for the overview (ADR-0183).
  { methods: ["GET"], path: /^\/summary$/ },
];

const READS = new Set(["GET", "HEAD", "OPTIONS"]);

/** A path with its escapes read, or nothing where they are not text. */
function decoded(pathname: string): string | undefined {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return undefined;
  }
}

export interface ManageDependencies extends Omit<AdminDependencies, "token" | "rateLimits"> {
  /** The origin of the installation's own pages, which a request that changes something comes from. */
  readonly origin: string;
  readonly sessions: Sessions;
  readonly accounts: LocalAccounts;
}

/**
 * The administrators' door: a request passes with the session of an enabled administrator, and
 * with nothing else. A bearer token is not looked at, the operator's included. One that changes
 * something comes from the installation's own pages, as every request does that a session
 * authorizes; and a path that is not given is nothing, to an administrator too.
 */
function administratorOnly(
  dependencies: Pick<ManageDependencies, "origin" | "sessions" | "accounts" | "logger">,
) {
  const { origin, sessions, accounts, logger } = dependencies;
  return createMiddleware<AppEnv>(async (c, next) => {
    c.header("cache-control", "no-store");
    const signedIn = await sessions.signedIn(c.req.header("cookie"), clientPlaceOf(c));
    if (signedIn === undefined) {
      return c.json(errorBody("auth.required", "Sign in to continue."), 401);
    }
    const access = await accounts.access(signedIn.user.id);
    if (access === undefined || access.disabled || access.role !== "admin") {
      logger.warn(
        {
          requestId: c.get("requestId"),
          account: signedIn.user.id,
          method: c.req.method,
        },
        "a request to an administrator's operation by an account that is none",
      );
      return c.json(
        errorBody("manage.forbidden", "Only an administrator of the installation does this."),
        403,
      );
    }
    if (!READS.has(c.req.method) && c.req.header("origin") !== origin) {
      return c.json(
        errorBody("auth.forbidden_origin", "This request must come from the site itself."),
        403,
      );
    }
    // What is given is decided on the path as the request wrote it, with its dot segments
    // resolved, which is how an operation reads the address in it. The router matches the path
    // decoded: where the two would not be one path, an escaped slash or a dot segment say,
    // the request names nothing here, so that no route is reached under another's name.
    const pathname = new URL(c.req.url).pathname;
    const tail = pathname.slice(MANAGE_PREFIX.length);
    const given =
      pathname.startsWith(`${MANAGE_PREFIX}/`) &&
      decoded(pathname) === c.req.path &&
      GIVEN.some(
        (one) =>
          one.methods.includes(c.req.method) &&
          one.path.test(tail) &&
          (one.when === undefined || one.when(c)),
      );
    if (!given) {
      return c.notFound();
    }
    // What is done here is done by this account, and the audit record says so (ADR-0170).
    c.set("actor", { kind: "account", id: signedIn.user.id, label: signedIn.user.login });
    await next();
  });
}

/**
 * The part of the admin API an administrator is given, under {@link MANAGE_PREFIX}, behind the
 * administrators' door. Registered where the installation keeps accounts of its own, on the
 * listener everyone reaches.
 */
export function registerManage(app: Hono<AppEnv>, dependencies: ManageDependencies): void {
  app.use(`${MANAGE_PREFIX}/*`, administratorOnly(dependencies));
  registerAdminOperations(app, MANAGE_PREFIX, dependencies);
}
