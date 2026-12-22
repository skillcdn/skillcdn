import { AUTH_ROUTES } from "@skillcdn/core";
import { type AuditEventRecord, deleteAuditEventsBefore, listAuditEvents } from "@skillcdn/db";
import type { TestDatabase } from "@skillcdn/db/testing";
import type { Harness } from "./harness.js";
import { fromPage } from "./requests.js";

// Test support: the operator of an installation, the accounts it makes (ADR-0171), what they are
// given, and the audit record of what they did.

/** The token of the admin API, for a harness and for whoever asks as its operator. */
export const ADMIN = "an-admin-token-of-at-least-thirty-two-characters";
export const operatorHeaders = {
  authorization: `Bearer ${ADMIN}`,
  "content-type": "application/json",
};

/** What the operator asks of the admin API, on the listener that has it (ADR-0169). */
export function operator(
  h: Pick<Harness, "request" | "operator" | "operatorRequest">,
  method: string,
  path: string,
  body?: unknown,
): Promise<Response> {
  const asked = h.operator === undefined ? h.request : h.operatorRequest;
  return asked(`/admin/v1${path}`, {
    method,
    headers: operatorHeaders,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

/** What the operator reads of the admin API. */
export async function operatorReads<T>(
  h: Parameters<typeof operator>[0],
  path: string,
): Promise<T> {
  const response = await operator(h, "GET", path);
  if (response.status !== 200) {
    throw new Error(`${path} was answered ${response.status}: ${await response.text()}`);
  }
  return (await response.json()) as T;
}

/** The operator makes a pack token (ADR-0088), which reads unless told otherwise. */
export async function packToken(
  h: Harness,
  of: {
    readonly address: string;
    readonly label?: string;
    readonly may?: "read" | "publish";
    readonly expiresInDays?: number | null;
  },
): Promise<{ readonly token: string; readonly id: string }> {
  const response = await operator(h, "POST", "/pack-tokens", { label: "an agent", ...of });
  if (response.status !== 201) {
    throw new Error(`the token was answered ${response.status}: ${await response.text()}`);
  }
  const { token, item } = (await response.json()) as { token: string; item: { id: string } };
  return { token, id: item.id };
}

/** The operator gives an account a grant, or changes what the grant of those packs allows. */
export const grant = (h: Harness, id: string, address: string, may?: string): Promise<Response> =>
  operator(h, "POST", `/accounts/${id}/grants`, { address, may });

/** The operator takes a grant of an account away, by the address it is for. */
export async function ungrant(
  h: Harness,
  { id, email }: Pick<SignedIn, "id" | "email">,
  address: string,
): Promise<void> {
  const { items } = await operatorReads<{
    items: { grants: { id: string; address: string }[] }[];
  }>(h, `/accounts?query=${encodeURIComponent(email)}`);
  const held = items[0]?.grants.find((one) => one.address === address);
  const taken = await operator(h, "DELETE", `/accounts/${id}/grants/${held?.id}`);
  if (taken.status !== 200) {
    throw new Error(`the grant of ${address} was answered ${taken.status}: ${await taken.text()}`);
  }
}

let made = 0;
/** An email nobody has yet: the tests of a file share a database. */
export const fresh = (name: string): string => `${name}-${++made}@example.test`;
/** The password an account of {@link account} has set. */
export const passwordOf = (email: string): string => `a password of ${email}`;

/** The session a response began, as a Cookie header carries it. */
export const sessionOf = (response: Response): string | undefined =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0] ?? "")
    .find((pair) => pair.split("=")[0]?.endsWith("skillcdn_session"));

export interface SignedIn {
  readonly id: string;
  readonly email: string;
  /** The password the server made and showed once: good for nothing any more. */
  readonly oneTime: string;
  /** The Cookie header that carries its session. */
  readonly cookie: string;
}

/** The operator makes an account, which sets its own password; answers with the session it began. */
export async function account(
  h: Harness,
  email: string,
  more: {
    readonly role?: "admin" | "member";
    readonly name?: string;
    readonly grants?: readonly { readonly address: string; readonly may?: "read" | "publish" }[];
  } = {},
): Promise<SignedIn> {
  const response = await operator(h, "POST", "/accounts", { email, role: "member", ...more });
  if (response.status !== 201) {
    throw new Error(`the account was answered ${response.status}: ${await response.text()}`);
  }
  const body = (await response.json()) as { password: string; item: { id: string } };
  const set = await fromPage(h, undefined, "POST", AUTH_ROUTES.localPassword, {
    email,
    current: body.password,
    password: passwordOf(email),
  });
  const cookie = sessionOf(set);
  if (set.status !== 200 || cookie === undefined) {
    throw new Error(`the first password was answered ${set.status}: ${await set.text()}`);
  }
  return { id: body.item.id, email, oneTime: body.password, cookie };
}

/** The whole audit record, oldest first. */
export async function recorded({ database }: TestDatabase): Promise<AuditEventRecord[]> {
  return (await listAuditEvents(database, { limit: 1000 })).reverse();
}

/** Empties the audit record: the tests of a file share a database, and each reads its own. */
export async function forgetRecord({ database }: TestDatabase): Promise<void> {
  await deleteAuditEventsBefore(database, new Date("2200-01-01T00:00:00Z"));
}
