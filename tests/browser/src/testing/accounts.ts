import type { Locator, Page } from "playwright-core";
import { inject } from "vitest";
import { OPERATOR_TOKEN } from "./deployment.js";

// People of the deployment that keeps accounts of its own: made by its operator, as whoever
// runs one makes them, and signed in on its pages, as they do it.

export interface Person {
  readonly id: string;
  readonly email: string;
  readonly password: string;
  /** What they were given to read, by the ids of the grants. */
  readonly grants: readonly string[];
}

/** What a request answered, or an error that says what it was answered with. */
async function answered(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${response.url} was answered ${response.status}: ${text}`);
  }
  return text === "" ? undefined : JSON.parse(text);
}

/** What the operator asks of the admin API. */
export async function operator(method: string, path: string, body?: unknown): Promise<unknown> {
  return answered(
    await fetch(`${inject("accounts")}/admin/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${OPERATOR_TOKEN}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
}

let made = 0;

/** Someone with an account, who has chosen a password already and reads what `more` says. */
export async function person(
  more: { readonly role?: "admin" | "member"; readonly reads?: readonly string[] } = {},
): Promise<Person> {
  made += 1;
  const email = `person-${process.pid}-${made}@example.test`;
  const password = `a password of ${email}`;
  const { password: handed, item } = (await operator("POST", "/accounts", {
    email,
    role: more.role ?? "member",
    grants: (more.reads ?? []).map((address) => ({ address, may: "read" })),
  })) as {
    readonly password: string;
    readonly item: { readonly id: string; readonly grants: readonly { readonly id: string }[] };
  };
  const origin = inject("accounts");
  await answered(
    await fetch(`${origin}/auth/local/password`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ email, current: handed, password }),
    }),
  );
  return { id: item.id, email, password, grants: item.grants.map((grant) => grant.id) };
}

/** Takes away what `who` may read, as an administrator does: their session goes on. */
export async function takeGrants(who: Person): Promise<void> {
  for (const grant of who.grants) {
    await operator("DELETE", `/accounts/${who.id}/grants/${grant}`);
  }
}

/** Fills in and sends the form to sign in with that `place` holds. */
export async function fillIn(place: Locator, who: Person): Promise<void> {
  await place.getByLabel("Email").fill(who.email);
  await place.getByLabel("Password").fill(who.password);
  await place.getByRole("button", { name: "Sign in" }).click();
}

/** Signs `who` in over the page that is open, from its header. */
export async function signIn(page: Page, who: Person): Promise<void> {
  await page.getByRole("banner").getByRole("button", { name: "Sign in" }).click();
  await fillIn(page.getByRole("dialog"), who);
  await menuOf(page, who).waitFor();
}

/** The menu in the header of whoever is signed in. */
export const menuOf = (page: Page, who: Person) =>
  page.getByRole("banner").getByLabel(`Account menu for ${who.email}`);

export async function signOut(page: Page, who: Person): Promise<void> {
  await menuOf(page, who).click();
  await page.getByRole("banner").getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("banner").getByRole("button", { name: "Sign in" }).waitFor();
}
