import { answersAt, CORS_MAX_AGE_SECONDS, localNames } from "@skillcdn/serve";
import type { MiddlewareHandler } from "hono";
import { cors } from "hono/cors";
import type { CorsOrigins } from "./browser-rules.js";

// What a browser may be used for, as the server enforces it (ADR-0177). The one place that
// says anything of CORS: a route names its methods and headers, and whether a page of another
// origin is told any of it is decided here, for every route alike. And the one place that says
// under which names the deployment answers.

/** What a route lets a page of another origin do, where the deployment lets that page read. */
export interface CorsRoute {
  readonly allowMethods: readonly string[];
  /** The request headers such a page may send; left out, those its preflight asks for. */
  readonly allowHeaders?: readonly string[];
  readonly exposeHeaders?: readonly string[];
}

/** The CORS of a route, for the origins the deployment lets read. */
export type CrossOrigin = (route: CorsRoute) => MiddlewareHandler;

/**
 * The CORS of the deployment's routes. With `*` a page of any origin is answered, as a public
 * deployment answers it. With a list, a page of a listed origin is answered with its origin, and
 * the answer says it varies by it. To every other page nothing of CORS is said, to its
 * preflight neither, which a browser takes as a no: with an empty list, to every page of another
 * origin. Credentials are never allowed.
 */
export function corsOf(origins: CorsOrigins): CrossOrigin {
  return (route) => {
    const answering = (origin: "*" | string[]): MiddlewareHandler =>
      cors({
        origin,
        allowMethods: [...route.allowMethods],
        allowHeaders: [...(route.allowHeaders ?? [])],
        exposeHeaders: [...(route.exposeHeaders ?? [])],
        maxAge: CORS_MAX_AGE_SECONDS,
      });
    if (origins === "*") {
      return answering("*");
    }
    const listed = new Set(origins);
    const allowed = answering([...origins]);
    return async (c, next) => {
      const origin = c.req.header("origin");
      if (origin !== undefined && listed.has(origin)) {
        return allowed(c, next);
      }
      // Where some origin is listed, what is answered depends on the origin that asks.
      const varies = listed.size > 0;
      if (c.req.method === "OPTIONS") {
        return varies ? c.body(null, 204, { vary: "Origin" }) : c.body(null, 204);
      }
      await next();
      if (varies) {
        c.header("vary", "Origin", { append: true });
      }
    };
  };
}

/** The host an authority names, where it is spelled as a name is, to say back to who asked. */
function spelledName(authority: string): string | undefined {
  const name = authority.toLowerCase().replace(/:\d{1,5}$/, "");
  return /^[a-z0-9.-]{1,253}$/.test(name) ? name : undefined;
}

/**
 * Answers a request only when the host it is addressed to is `localhost`, an IP address, which
 * resolves to nothing else, or one of `hostNames`; any other is refused with `421` before
 * anything is read. A page whose host name is made to resolve to the deployment has the
 * deployment as its own origin, which no rule of CORS keeps from reading: the name is what
 * tells it from a page of the deployment's own. The host is the one the request names, in its
 * URL and in its `Host` header; a proxy in front passes on the one it was asked under.
 *
 * The refusal says what the operator sets, as text or as JSON by what the request accepts, so
 * that whoever reaches a new installation by a name it was not told learns what to add. It says
 * back the name asked for and nothing else.
 */
export function answeredUnder(hostNames: readonly string[]): MiddlewareHandler {
  const names = new Set(localNames({ names: hostNames }));
  return async (c, next) => {
    const refused = [new URL(c.req.url).host, c.req.header("host")].find(
      (authority) => authority !== undefined && !answersAt(names, authority),
    );
    if (refused === undefined) {
      await next();
      return;
    }
    const name = spelledName(refused);
    const sentences = [
      name === undefined
        ? "This server is not set to answer under this name."
        : `This server is not set to answer under the name ${name}.`,
      "To have it answer, add the name to ALLOWED_HOSTS, or set PUBLIC_URL to the address people use, and start the server again. It answers under an IP address and under localhost as it is.",
    ];
    c.header("cache-control", "no-store");
    c.header("x-content-type-options", "nosniff");
    return (c.req.header("accept") ?? "").toLowerCase().includes("application/json")
      ? c.json({ error: { code: "request.misdirected", message: sentences.join(" ") } }, 421)
      : c.text(`${sentences.join("\n")}\n`, 421);
  };
}
