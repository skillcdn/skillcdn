import { RequestLimitedError } from "@skillcdn/core";
import { errorBody } from "@skillcdn/serve";
import type { Context } from "hono";
import { addressKey, type Bucket, type Limits, personKey } from "../limits/limits.js";
import type { AppEnv } from "./request-context.js";

// What a route answers a request past what its client may ask in a time (ADR-0165), and how a
// route counts one by a key of its own choosing.

/**
 * The refusal: `429` with `retry-after`, kept by nothing, in the form the REST API gives its
 * errors, or in the form the OAuth endpoints give theirs.
 */
export function limitedResponse(
  c: Context<AppEnv>,
  error: RequestLimitedError,
  form: "rest" | "oauth" = "rest",
): Response {
  c.header("retry-after", String(error.retryAfterSeconds));
  c.header("cache-control", "no-store");
  return form === "oauth"
    ? c.json({ error: "temporarily_unavailable", error_description: error.message }, 429)
    : c.json(errorBody(error.code, error.message), 429);
}

/**
 * Counts the request in a bucket and answers nothing, or the refusal past what the bucket
 * takes. It is counted for the client address, or for `person` where the route says whose the
 * request is; a request whose address is unknown is not limited. With `count: false` nothing is
 * counted and the answer says whether the next would be refused: for a bucket that counts what
 * failed, which a route knows only afterwards and then counts with `Limits.take`.
 */
export function refusalOf(
  limits: Limits,
  c: Context<AppEnv>,
  bucket: Bucket,
  options: {
    readonly person?: { readonly id: string } | undefined;
    readonly count?: boolean | undefined;
    readonly form?: "rest" | "oauth" | undefined;
  } = {},
): Response | undefined {
  const key =
    options.person === undefined
      ? addressKey(c.get("clientAddress"))
      : personKey(options.person.id);
  const verdict = options.count === false ? limits.check(bucket, key) : limits.take(bucket, key);
  return verdict.allowed
    ? undefined
    : limitedResponse(c, new RequestLimitedError(verdict.retryAfterSeconds), options.form);
}
