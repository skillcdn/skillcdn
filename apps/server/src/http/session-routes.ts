import {
  type AccountRole,
  type AddressHost,
  AUTH_ROUTES,
  accountAvatarUrl,
  isGitHostKey,
  LOCAL_HOST_KEY,
  REST_ROUTES,
  type RestClientPlace,
  type RestMe,
  type RestSessions,
  type RestSessionsEnded,
  type RestUser,
} from "@skillcdn/core";
import type { ClientPlace, SessionListing, UserRecord } from "@skillcdn/db";
import type { Context, Hono } from "hono";
import type { Sessions, SignedIn } from "../auth/sessions.js";
import type { Logger } from "../logger.js";
import { deviceFactsOf } from "./client-device.js";
import { type AppEnv, clientPlaceOf } from "./request-context.js";
import { errorBody } from "./rest.js";

// What a signed-in person has whoever vouches for them: the route that signs them out, who is
// signed in, and their sessions (ADR-0166). The sign-in of a git host registers these, and so
// does that of the installation's own accounts (ADR-0171); each says how it shows a user.

/** The size of the pictures the pages ask the host for: 80 CSS pixels on a 2x screen. */
export const AVATAR_SIZE = 160;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A person as the pages show them. An account of the installation has a role and no picture; a
 * person of a git host has the host's picture of them and no role.
 */
export function restUser(user: UserRecord, role: AccountRole | null = null): RestUser {
  return {
    host: user.host,
    login: user.login,
    name: user.name ?? null,
    avatar: isGitHostKey(user.host)
      ? accountAvatarUrl(user.host, user.hostAccountId, AVATAR_SIZE)
      : "",
    role,
  };
}

export const restPlace = (place: ClientPlace): RestClientPlace => ({
  address: place.address ?? null,
  country: place.country ?? null,
  region: place.region ?? null,
  city: place.city ?? null,
});

/** What a session signed in with, when it is something this deployment knows: a git host, or `local`. */
function signedInWithOf(text: string | undefined): AddressHost | null {
  if (text === LOCAL_HOST_KEY) {
    return LOCAL_HOST_KEY;
  }
  return text !== undefined && isGitHostKey(text) ? text : null;
}

/**
 * What the list says of a session, living or past (ADR-0166): what its browser stated of
 * itself, read now from what was kept, and where it was seen. Never the user agent as it was
 * sent.
 */
const restSessionFacts = (session: SessionListing) => ({
  id: session.id,
  createdAt: session.createdAt.toISOString(),
  lastSeenAt: session.lastSeenAt.toISOString(),
  ...deviceFactsOf(session.browser),
  signedInWith: signedInWithOf(session.signedInWith),
  signedInFrom: restPlace(session.signedInFrom),
  lastSeenFrom: restPlace(session.lastSeenFrom),
});

export interface SessionRouteDependencies {
  /** The origin people use. Requests that change something have to come from its pages. */
  readonly origin: string;
  readonly sessions: Sessions;
  readonly logger: Logger;
  /** The person as the pages show them; nothing when the user is nobody the deployment signs in. */
  readonly shown: (user: UserRecord) => RestUser | undefined | Promise<RestUser | undefined>;
}

export function registerSessionRoutes(
  app: Hono<AppEnv>,
  dependencies: SessionRouteDependencies,
): void {
  const { origin, sessions, logger, shown } = dependencies;

  /** Who is signed in and in which of their sessions. */
  const signedIn = (c: Context<AppEnv>): Promise<SignedIn | undefined> =>
    sessions.signedIn(c.req.header("cookie"), clientPlaceOf(c));
  const signInRequired = (c: Context<AppEnv>): Response =>
    c.json(errorBody("auth.required", "Sign in to continue."), 401);
  const fromOwnPages = (c: Context<AppEnv>): boolean => c.req.header("origin") === origin;
  const foreignOrigin = (c: Context<AppEnv>): Response =>
    c.json(errorBody("auth.forbidden_origin", "This request must come from the site itself."), 403);

  app.post(AUTH_ROUTES.logout, async (c) => {
    if (!fromOwnPages(c)) {
      return foreignOrigin(c);
    }
    c.header("set-cookie", await sessions.end(c.req.header("cookie")));
    c.header("cache-control", "no-store");
    return c.body(null, 204);
  });

  // Whoever is signed in, for the pages. Nobody is an answer too.
  app.get(REST_ROUTES.me, async (c) => {
    const who = await signedIn(c);
    const body: RestMe = { user: who === undefined ? null : ((await shown(who.user)) ?? null) };
    return c.json(body);
  });

  // The browsers a person is signed in on, and their past sign-ins (ADR-0166). Only a session
  // reads or ends sessions: no token of any kind is taken here.
  app.get(`${REST_ROUTES.me}/sessions`, async (c) => {
    c.header("cache-control", "no-store");
    const who = await signedIn(c);
    if (who === undefined) {
      return signInRequired(c);
    }
    const listed = await sessions.list(who.user.id, who.sessionId);
    const body: RestSessions = {
      items: listed.live.map((session) => ({
        ...restSessionFacts(session),
        current: session.id === who.sessionId,
        expiresAt: session.expiresAt.toISOString(),
      })),
      past: listed.past.flatMap((session) =>
        session.ended === undefined
          ? []
          : [
              {
                ...restSessionFacts(session),
                endedAt: session.ended.at.toISOString(),
                endedBy: session.ended.by,
              },
            ],
      ),
      idleDays: sessions.idleDays,
      historyDays: sessions.historyDays,
    };
    return c.json(body);
  });

  // Registered before the route of one session, which would take `others` for an id.
  app.delete(`${REST_ROUTES.me}/sessions/others`, async (c) => {
    c.header("cache-control", "no-store");
    if (!fromOwnPages(c)) {
      return foreignOrigin(c);
    }
    const who = await signedIn(c);
    if (who === undefined) {
      return signInRequired(c);
    }
    const ended = await sessions.endOthers(who.user.id, who.sessionId);
    logger.info(
      { user: who.user.id, ended, requestId: c.get("requestId") },
      "other sessions ended",
    );
    const body: RestSessionsEnded = { ended };
    return c.json(body);
  });

  app.delete(`${REST_ROUTES.me}/sessions/:id`, async (c) => {
    c.header("cache-control", "no-store");
    if (!fromOwnPages(c)) {
      return foreignOrigin(c);
    }
    const who = await signedIn(c);
    if (who === undefined) {
      return signInRequired(c);
    }
    const id = c.req.param("id");
    // Another person's session and one that ended already are the same nothing.
    const ended = UUID.test(id) && (await sessions.endOne(who.user.id, id.toLowerCase()));
    logger.info(
      { user: who.user.id, ended, requestId: c.get("requestId") },
      "session ended from the list",
    );
    if (!ended) {
      return c.json(errorBody("session.not_found", "No such session."), 404);
    }
    if (id.toLowerCase() === who.sessionId) {
      // The browser that asked ended its own session: it keeps no cookie for it.
      c.header("set-cookie", sessions.clear());
    }
    return c.json({ id: id.toLowerCase(), ended: true });
  });
}
