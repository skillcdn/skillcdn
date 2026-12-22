import { AUTH_ROUTES } from "@skillcdn/core";
import { type AuditEventRecord, deleteAuditEventsBefore, listAuditEvents } from "@skillcdn/db";
import type { TestDatabase } from "@skillcdn/db/testing";
import type { Harness } from "./harness.js";

// Test support: the operator of an installation, the accounts it makes (ADR-0171), and the audit
// record of what they did.

/** The token of the admin API, for a harness and for whoever asks as its operator. */
export const ADMIN = "an-admin-token-of-at-least-thirty-two-characters";
export const operatorHeaders = {
  authorization: `Bearer ${ADMIN}`,
  "content-type": "application/json",
};

let made = 0;
/** An email nobody has yet: the tests of a file share a database. */
export const fresh = (name: string): string => `${name}-${++made}@example.test`;
/** The password an account of {@link account} has set. */
export const passwordOf = (email: string): string => `a password of ${email}`;

export interface SignedIn {
  readonly id: string;
  readonly email: string;
  /** The Cookie header that carries its session. */
  readonly cookie: string;
}

/** The operator makes an account, which sets its own password; answers with its session. */
export async function account(
  h: Harness,
  email: string,
  more: {
    readonly role?: "admin" | "member";
    readonly grants?: readonly { readonly address: string; readonly may?: "read" | "publish" }[];
  } = {},
): Promise<SignedIn> {
  // The operator asks on the admin API's own listener where it has one (ADR-0169).
  const asked = h.operator === undefined ? h.request : h.operatorRequest;
  const response = await asked("/admin/v1/accounts", {
    method: "POST",
    headers: operatorHeaders,
    body: JSON.stringify({ email, role: "member", ...more }),
  });
  if (response.status !== 201) {
    throw new Error(`the account was answered ${response.status}: ${await response.text()}`);
  }
  const body = (await response.json()) as { password: string; item: { id: string } };
  const set = await h.request(AUTH_ROUTES.localPassword, {
    method: "POST",
    headers: { origin: h.origin, "content-type": "application/json" },
    body: JSON.stringify({ email, current: body.password, password: passwordOf(email) }),
  });
  if (set.status !== 200) {
    throw new Error(`the first password was answered ${set.status}: ${await set.text()}`);
  }
  return { id: body.item.id, email, cookie: await h.signInAccount(email, passwordOf(email)) };
}

/** The whole audit record, oldest first. */
export async function recorded({ database }: TestDatabase): Promise<AuditEventRecord[]> {
  return (await listAuditEvents(database, { limit: 1000 })).reverse();
}

/** Empties the audit record: the tests of a file share a database, and each reads its own. */
export async function forgetRecord({ database }: TestDatabase): Promise<void> {
  await deleteAuditEventsBefore(database, new Date("2200-01-01T00:00:00Z"));
}
