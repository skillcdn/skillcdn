import { createHash, randomBytes } from "node:crypto";
import { restAuthorizationSchema } from "@skillcdn/core";
import type { Harness } from "./harness.js";
import { fromPage, get } from "./requests.js";

// Test support: an app asking a person for access, step by step, as the app and the person's
// browser take them: the authorization request, the consent page, the answer, and the code
// exchanged for tokens.

export const form = (fields: Record<string, string>): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(fields).toString(),
});

export function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

/** The authorization URL an app would open, as a path of the deployment. */
export const authorizePath = (parameters: Record<string, string>): string =>
  `/oauth/authorize?${new URLSearchParams({
    response_type: "code",
    code_challenge_method: "S256",
    ...parameters,
  })}`;

/**
 * Where a browser is sent for an authorization request: the consent page, or that page with an
 * error in its address.
 */
export async function consentPage(
  h: Pick<Harness, "request" | "origin">,
  path: string,
  cookie?: string,
): Promise<URL> {
  const started = await get(h, path, cookie);
  if (started.status !== 302) {
    throw new Error(`the authorization request was answered ${started.status}`);
  }
  return new URL(started.headers.get("location") ?? "", h.origin);
}

/** What the consent page was opened with: the request, sealed. */
export async function sealedOf(
  h: Pick<Harness, "request" | "origin">,
  path: string,
  cookie?: string,
): Promise<string> {
  const page = await consentPage(h, path, cookie);
  const sealed = page.searchParams.get("request");
  if (sealed === null) {
    throw new Error(`nobody was asked: ${page.pathname}${page.search}`);
  }
  return sealed;
}

export const shownPath = (sealed: string): string =>
  `/api/v1/oauth/request?request=${encodeURIComponent(sealed)}`;

/** What the consent page shows a person, or a visitor, of a request. */
export const shownOf = async (h: Pick<Harness, "request">, sealed: string, cookie?: string) =>
  restAuthorizationSchema.parse(await (await get(h, shownPath(sealed), cookie)).json());

/** The person's answer on the consent page. */
export const decide = (
  h: Pick<Harness, "request" | "origin">,
  cookie: string | undefined,
  sealed: string,
  approve = true,
  origin?: string | null,
): Promise<Response> =>
  fromPage(h, cookie, "POST", "/api/v1/oauth/decision", { request: sealed, approve }, origin);

/** Where an answer that was taken sends the browser: back to the app. */
export async function backOf(decided: Response): Promise<URL> {
  if (decided.status !== 200) {
    throw new Error(`the answer was answered ${decided.status}: ${await decided.text()}`);
  }
  return new URL(((await decided.json()) as { redirect: string }).redirect);
}

/** The whole way of a person's browser: to the consent page, their answer, and back to the app. */
export const consent = async (
  h: Pick<Harness, "request" | "origin">,
  path: string,
  cookie: string,
  approve = true,
): Promise<URL> => backOf(await decide(h, cookie, await sealedOf(h, path, cookie), approve));

/** The app exchanges the code its person came back with. */
export const redeem = (
  h: Pick<Harness, "request">,
  back: URL,
  fields: Record<string, string>,
): Promise<Response> =>
  h.request(
    "/oauth/token",
    form({
      grant_type: "authorization_code",
      code: back.searchParams.get("code") ?? "",
      ...fields,
    }),
  );
