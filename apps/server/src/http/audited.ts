import type { AuditDetails, AuditOutcome } from "@skillcdn/db";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { matchedRoutes } from "hono/route";
import { type Audit, type AuditAction, type AuditClient, NOBODY } from "../audit/audit.js";
import type { AppEnv } from "./request-context.js";

// How a route writes to the audit record (ADR-0170). A route that is one event by itself, a
// sign-in say, calls `Audit.record` with `clientOf`. The routes of a group that all change
// something are recorded by `auditing` over the group, one event a request, and each says what
// it is with `records` and what it found out with `noted`.

/** Where the request came from, as an event holds it. */
export function clientOf(c: Context<AppEnv>): AuditClient {
  return { address: c.get("clientAddress"), country: c.get("clientCountry") };
}

/**
 * The first handler of a route that changes something: names the event the request leaves,
 * before anything of the route can refuse it, and what it is done on where the path says so.
 */
export function records(action: AuditAction, target?: (c: Context<AppEnv>) => string | undefined) {
  return createMiddleware<AppEnv>(async (c, next) => {
    let on: string | undefined;
    try {
      on = target?.(c);
    } catch {
      // A path that cannot be read names nothing; the route says what is wrong with it.
    }
    c.set("audited", { action, target: on });
    await next();
  });
}

/** What a route found out about its event on the way: the target as it was stored, a few facts. */
export function noted(
  c: Context<AppEnv>,
  more: { readonly target?: string | undefined; readonly details?: AuditDetails | undefined },
): void {
  const note = c.get("audited");
  if (note !== undefined) {
    c.set("audited", {
      action: note.action,
      target: more.target ?? note.target,
      details: { ...note.details, ...more.details },
    });
  }
}

/** The methods that only read: a request of one leaves no event. */
const READS = new Set(["GET", "HEAD", "OPTIONS"]);
const MAX_UNNAMED_PATH = 200;

/**
 * Over the group of routes under `prefix`: every request that reached a route of the group, of
 * another method than a read's, leaves one event when it is answered, with how it ended: done,
 * refused for what the caller sent (a status from 400), or failed on the deployment's side (an
 * error, a status from 500). The actor is whoever the authorization in front of the group
 * named, or nobody. A route that did not say what it is leaves `operation.unnamed`, so that
 * nothing changes without an event because a line was forgotten.
 */
export function auditing(audit: Pick<Audit, "record">, prefix: string) {
  return createMiddleware<AppEnv>(async (c, next) => {
    await next();
    if (READS.has(c.req.method)) {
      return;
    }
    // A handler of the group for the request's own method: not the middleware every path of
    // the group passes, and not a route of the rest of the app whose pattern the path happens
    // to fit. A path that is nothing of the group's was not an operation.
    const route = matchedRoutes(c).find(
      (matched) => matched.method !== "ALL" && matched.path.startsWith(`${prefix}/`),
    );
    if (route === undefined) {
      return;
    }
    const note = c.get("audited") ?? {
      action: "operation.unnamed" as const,
      target: c.req.path.slice(0, MAX_UNNAMED_PATH),
      details: { method: c.req.method, route: route.path },
    };
    const status = c.res.status;
    const outcome: AuditOutcome =
      c.error !== undefined || status >= 500 ? "failed" : status >= 400 ? "refused" : "done";
    await audit.record({
      actor: c.get("actor") ?? NOBODY,
      client: clientOf(c),
      action: note.action,
      target: note.target,
      outcome,
      details: outcome === "done" ? note.details : { ...note.details, status },
    });
  });
}
