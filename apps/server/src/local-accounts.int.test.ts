import {
  AUTH_ROUTES,
  REST_ROUTES,
  restLocalPasswordSchema,
  restLocalSignInSchema,
  restMeSchema,
  restSessionsSchema,
} from "@skillcdn/core";
import {
  type AuditEventRecord,
  deleteAuditEventsBefore,
  findLocalCredential,
  listAuditEvents,
} from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createFixtureLogin } from "./testing/fixture-login.js";
import { createHarness, type Harness, type HarnessOptions } from "./testing/harness.js";

// The accounts of an installation and their sign-in (ADR-0171): nobody registers, an account is
// made with a password the server makes and shows once, and that password signs nobody in: the
// account sets its own first. An email that is no account is answered as a wrong password is;
// wrong passwords count for the client address and never for the account; changing a password
// ends the other sessions, a reset and a disabling end every one; the last enabled
// administrator stays one; every request here comes from the deployment's own pages; and
// nothing of a password is in a log line, an event of the audit record or the database.

let testDatabase: TestDatabase;
beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});
afterAll(async () => {
  await testDatabase?.drop();
});
// The tests of this file share a database: each starts with an empty audit record.
beforeEach(async () => {
  await deleteAuditEventsBefore(testDatabase.database, new Date("2200-01-01T00:00:00Z"));
});

const ADMIN = "an-admin-token-of-at-least-thirty-two-characters";
const operator = { authorization: `Bearer ${ADMIN}`, "content-type": "application/json" };
const ACCOUNTS = "/admin/v1/accounts";
const ONE_TIME = /^[2-9A-HJ-NP-Z]{5}(-[2-9A-HJ-NP-Z]{5}){3}$/;
/** Client addresses of a network reserved for documentation: nobody's. */
const HERE = "203.0.113.50";
const ELSEWHERE = "203.0.113.51";

function harness(options: HarnessOptions = {}): Harness {
  return createHarness(testDatabase, { localAccounts: true, adminToken: ADMIN, ...options });
}

/** The whole audit record, oldest first. */
async function recorded(): Promise<AuditEventRecord[]> {
  return (await listAuditEvents(testDatabase.database, { limit: 1000 })).reverse();
}

interface Made {
  readonly id: string;
  readonly email: string;
  /** The password the server made, as the answer showed it. */
  readonly password: string;
}

/** The operator makes an account. */
async function make(
  h: Harness,
  email: string,
  more: { readonly role?: "admin" | "member"; readonly name?: string } = {},
): Promise<Made> {
  const response = await h.request(ACCOUNTS, {
    method: "POST",
    headers: operator,
    body: JSON.stringify({ email, role: more.role ?? "member", name: more.name }),
  });
  expect(response.status).toBe(201);
  const body = (await response.json()) as { password: string; item: { id: string } };
  return { id: body.item.id, email, password: body.password };
}

/** A POST from the deployment's own pages, as the sign-in dialog sends it. */
function post(
  h: Harness,
  path: string,
  body: unknown,
  from: {
    readonly cookie?: string;
    readonly origin?: string | null;
    readonly peer?: string;
  } = {},
): Promise<Response> {
  const origin = from.origin === undefined ? h.origin : from.origin;
  return h.request(
    path,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(origin === null ? {} : { origin }),
        ...(from.cookie === undefined ? {} : { cookie: from.cookie }),
      },
      body: JSON.stringify(body),
    },
    from.peer === undefined ? undefined : { peer: from.peer },
  );
}

const signIn = (h: Harness, email: string, password: string, peer?: string) =>
  post(h, AUTH_ROUTES.localLogin, { email, password }, peer === undefined ? {} : { peer });

/** The session cookie a response set, as a Cookie header carries it. */
function cookieOf(response: Response): string | undefined {
  return response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0] ?? "")
    .find((pair) => pair.split("=")[0]?.endsWith("skillcdn_session") === true);
}

const passwordOf = (email: string): string => `a password of ${email}`;

/** An account that has set its own password, {@link passwordOf}, and the session that did. */
async function ready(
  h: Harness,
  email: string,
  more: { readonly role?: "admin" | "member"; readonly name?: string } = {},
): Promise<Made & { readonly cookie: string }> {
  const made = await make(h, email, more);
  const set = await post(h, AUTH_ROUTES.localPassword, {
    email,
    current: made.password,
    password: passwordOf(email),
  });
  expect(set.status).toBe(200);
  const cookie = cookieOf(set);
  if (cookie === undefined) {
    throw new Error("setting the first password began no session");
  }
  return { ...made, cookie };
}

async function me(h: Harness, cookie?: string) {
  const response = await h.request(
    REST_ROUTES.me,
    cookie === undefined ? {} : { headers: { cookie } },
  );
  return restMeSchema.parse(await response.json()).user;
}

describe("an account of the installation", () => {
  it("is made with a password shown once, which signs nobody in until it is replaced", async () => {
    const h = harness();
    const made = await make(h, "Mina@Example.test", { name: "Mina Example" });
    expect(made.password).toMatch(ONE_TIME);

    // The password is in that one answer: not in a log line, an event or the database.
    expect(JSON.stringify(h.logs)).not.toContain(made.password);
    const events = await recorded();
    expect(JSON.stringify(events)).not.toContain(made.password);
    expect(events).toMatchObject([
      {
        action: "account.made",
        actorKind: "operator",
        target: "mina@example.test",
        outcome: "done",
        details: { role: "member", id: made.id },
      },
    ]);
    const kept = await findLocalCredential(testDatabase.database, "mina@example.test");
    expect(kept?.passwordHash.startsWith("$scrypt$")).toBe(true);
    expect(kept?.passwordHash).not.toContain(made.password);
    const listed = (await (await h.request(ACCOUNTS, { headers: operator })).json()) as {
      items: Record<string, unknown>[];
    };
    const item = listed.items.find((account) => account.id === made.id);
    expect(item).toMatchObject({
      email: "mina@example.test",
      name: "Mina Example",
      role: "member",
      disabledAt: null,
      passwordMustChange: true,
    });
    expect(JSON.stringify(listed)).not.toContain("$scrypt$");

    // It signs nobody in: the answer says to set a password, and begins no session.
    const first = await signIn(h, "mina@example.test", made.password);
    expect(first.status).toBe(200);
    expect(restLocalSignInSchema.parse(await first.json())).toEqual({
      status: "password_change_required",
    });
    expect(first.headers.getSetCookie()).toEqual([]);
    expect(first.headers.get("cache-control")).toBe("no-store");
    // Read back from a note: in lower case, without the hyphens, with the email as it was typed.
    const typed = await signIn(
      h,
      " MINA@example.test ",
      made.password.replaceAll("-", "").toLowerCase(),
    );
    expect(await typed.json()).toEqual({ status: "password_change_required" });

    // Setting the first password asks for the one that was given.
    const guessed = await post(h, AUTH_ROUTES.localPassword, {
      email: "mina@example.test",
      current: "ABCDE-FGHJK-LMNPQ-RSTUV",
      password: "one of her own making",
    });
    expect(guessed.status).toBe(401);
    const set = await post(h, AUTH_ROUTES.localPassword, {
      email: "mina@example.test",
      current: made.password,
      password: "one of her own making",
    });
    expect(set.status).toBe(200);
    expect(restLocalPasswordSchema.parse(await set.json())).toEqual({ ended: 0 });
    const cookie = cookieOf(set);
    expect(cookie).toBeDefined();
    expect(await me(h, cookie)).toEqual({
      host: "local",
      login: "mina@example.test",
      name: "Mina Example",
      avatar: "",
      role: "member",
    });

    // The password that was given is good for nothing any more.
    expect((await signIn(h, "mina@example.test", made.password)).status).toBe(401);
    const again = await post(h, AUTH_ROUTES.localPassword, {
      email: "mina@example.test",
      current: made.password,
      password: "yet another of her own",
    });
    expect(again.status).toBe(401);
    const own = await signIn(h, "mina@example.test", "one of her own making");
    expect(await own.json()).toEqual({ status: "signed_in" });
    expect(cookieOf(own)).toBeDefined();
    expect(JSON.stringify(h.logs)).not.toContain("one of her own making");
    expect(JSON.stringify(await recorded())).not.toContain("one of her own making");
  });

  it("is told what its email and its password may be", async () => {
    const h = harness();
    for (const body of [
      { email: "not an address", role: "member" },
      { email: "two@@example.test", role: "member" },
      { email: "spaced out@example.test", role: "member" },
      { email: "nobody@example.test", role: "owner" },
      { email: "nobody@example.test" },
      { email: "nobody@example.test", role: "member", name: "" },
      { email: "nobody@example.test", role: "member", name: "x".repeat(81) },
    ]) {
      const response = await h.request(ACCOUNTS, {
        method: "POST",
        headers: operator,
        body: JSON.stringify(body),
      });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: { code: "account.invalid" } });
    }
    const made = await make(h, "rules@example.test");
    const twice = await h.request(ACCOUNTS, {
      method: "POST",
      headers: operator,
      body: JSON.stringify({ email: "RULES@example.test", role: "admin" }),
    });
    expect(twice.status).toBe(409);
    expect(await twice.json()).toMatchObject({ error: { code: "account.exists" } });

    const set = (password: string) =>
      post(h, AUTH_ROUTES.localPassword, {
        email: "rules@example.test",
        current: made.password,
        password,
      });
    for (const [password, code] of [
      ["too short", "password.length"],
      ["x".repeat(257), "password.length"],
      ["Rules@Example.test", "password.is_email"],
      [made.password, "password.unchanged"],
    ] as const) {
      const response = await set(password);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: { code } });
    }
    // Ten characters, counted as people count them, and no rule about which.
    expect((await set("ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊ")).status).toBe(200);
  });

  it("is shown to itself as what it is, with its sessions", async () => {
    const h = harness();
    const account = await ready(h, "sessions@example.test", { role: "admin" });
    expect(await me(h, account.cookie)).toMatchObject({ host: "local", role: "admin", name: null });
    expect(await me(h)).toBeNull();
    const listed = await h.request(`${REST_ROUTES.me}/sessions`, {
      headers: { cookie: account.cookie },
    });
    const sessions = restSessionsSchema.parse(await listed.json());
    expect(sessions.items).toHaveLength(1);
    expect(sessions.items[0]).toMatchObject({ current: true, signedInWith: "local" });

    // Signing out is what it is for anyone.
    const out = await h.request(AUTH_ROUTES.logout, {
      method: "POST",
      headers: { cookie: account.cookie, origin: h.origin },
    });
    expect(out.status).toBe(204);
    expect(await me(h, account.cookie)).toBeNull();
  });
});

describe("a sign-in", () => {
  it("answers an email that is no account as it answers a wrong password", async () => {
    const h = harness();
    await ready(h, "known@example.test");
    const shape = async (response: Response) => ({
      status: response.status,
      body: await response.json(),
      headers: [...response.headers.keys()].filter((name) => name !== "x-request-id").sort(),
    });
    const wrong = await shape(await signIn(h, "known@example.test", "not her password"));
    const unknown = await shape(await signIn(h, "nobody@example.test", "not her password"));
    const noAddress = await shape(await signIn(h, "not an address", "not her password"));
    expect(wrong.status).toBe(401);
    expect(wrong.body).toEqual({
      error: { code: "sign_in.refused", message: "The email or the password is wrong." },
    });
    expect(unknown).toEqual(wrong);
    expect(noAddress).toEqual(wrong);

    // The record says which it was to whoever reads it, and keeps nothing of an email that is
    // no account's.
    const events = (await recorded()).filter((event) => event.action === "account.sign_in_refused");
    expect(events).toMatchObject([
      { target: "known@example.test", outcome: "refused", actorKind: "nobody" },
      { target: null, outcome: "refused", details: { reason: "credentials", known: false } },
      { target: null, outcome: "refused", details: { reason: "credentials", known: false } },
    ]);
    expect(events[0]?.details).toEqual({ reason: "credentials", known: true });
    expect(JSON.stringify(events)).not.toContain("nobody@example.test");
    expect(JSON.stringify(events)).not.toContain("not her password");
    expect(JSON.stringify(h.logs)).not.toContain("not her password");
  });

  it("is recorded when it succeeds, with who signed in and from where", async () => {
    const h = harness();
    const account = await ready(h, "recorded@example.test");
    await deleteAuditEventsBefore(testDatabase.database, new Date("2200-01-01T00:00:00Z"));
    const done = await signIn(h, account.email, passwordOf(account.email), HERE);
    expect(done.status).toBe(200);
    expect(await recorded()).toMatchObject([
      {
        action: "account.signed_in",
        actorKind: "account",
        actorId: account.id,
        actorLabel: "recorded@example.test",
        clientAddress: HERE,
        target: "recorded@example.test",
        outcome: "done",
      },
    ]);
  });

  it("counts wrong passwords for the client address, and never for the account", async () => {
    const h = harness();
    const account = await ready(h, "counted@example.test");
    await deleteAuditEventsBefore(testDatabase.database, new Date("2200-01-01T00:00:00Z"));
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const wrong = await signIn(h, account.email, `guess ${attempt}`, HERE);
      expect(wrong.status).toBe(401);
    }
    // Past the count nothing is compared for that address, the right password with it.
    const limited = await signIn(h, account.email, passwordOf(account.email), HERE);
    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({ error: { code: "request.limited" } });
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(Number(limited.headers.get("retry-after"))).toBeLessThanOrEqual(600);
    expect(limited.headers.getSetCookie()).toEqual([]);
    const also = await post(
      h,
      AUTH_ROUTES.localPassword,
      { email: account.email, current: "a guess", password: "something long enough" },
      { peer: HERE },
    );
    expect(also.status).toBe(429);

    // The account is nobody's to lock: from another address it signs in at once.
    const elsewhere = await signIn(h, account.email, passwordOf(account.email), ELSEWHERE);
    expect(await elsewhere.json()).toEqual({ status: "signed_in" });

    // What was refused for the count is neither an event nor a line: both are bounded by it.
    const refused = (await recorded()).filter(
      (event) => event.action === "account.sign_in_refused",
    );
    expect(refused).toHaveLength(10);
    expect(refused.every((event) => event.clientAddress === HERE)).toBe(true);
    expect(
      h.logs.filter((line) => line.msg === "a sign-in with a wrong email or password"),
    ).toHaveLength(10);
  });

  it("is refused from another site's page, and so is a password change and signing out", async () => {
    const h = harness();
    const account = await ready(h, "origin@example.test");
    for (const origin of ["https://elsewhere.example", null]) {
      const login = await post(
        h,
        AUTH_ROUTES.localLogin,
        { email: account.email, password: passwordOf(account.email) },
        { origin },
      );
      expect(login.status).toBe(403);
      expect(await login.json()).toMatchObject({ error: { code: "auth.forbidden_origin" } });
      expect(login.headers.getSetCookie()).toEqual([]);
      const change = await post(
        h,
        AUTH_ROUTES.localPassword,
        { current: passwordOf(account.email), password: "another one of hers" },
        { origin, cookie: account.cookie },
      );
      expect(change.status).toBe(403);
      const out = await post(h, AUTH_ROUTES.logout, {}, { origin, cookie: account.cookie });
      expect(out.status).toBe(403);
    }
    // Nothing changed: the password is the one it was, and the session lives.
    expect(await me(h, account.cookie)).not.toBeNull();
    expect((await signIn(h, account.email, passwordOf(account.email))).status).toBe(200);
  });

  it("takes an email and a password and nothing else", async () => {
    const h = harness();
    for (const body of [{}, { email: "a@example.test" }, { email: 1, password: 2 }, "text"]) {
      const response = await post(h, AUTH_ROUTES.localLogin, body);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: { code: "sign_in.invalid" } });
    }
    const large = await post(h, AUTH_ROUTES.localLogin, {
      email: "a@example.test",
      password: "x".repeat(20_000),
    });
    expect(large.status).toBe(413);
  });

  it("hashes a password again when it was hashed at another cost", async () => {
    const cheap = harness({ passwordCost: { ln: 4, r: 8, p: 1 } });
    const account = await ready(cheap, "rehash@example.test");
    const before = await findLocalCredential(testDatabase.database, account.email);
    expect(before?.passwordHash.startsWith("$scrypt$ln=4,")).toBe(true);

    const dearer = harness({ passwordCost: { ln: 5, r: 8, p: 1 } });
    expect((await signIn(dearer, account.email, "not her password")).status).toBe(401);
    expect((await findLocalCredential(testDatabase.database, account.email))?.passwordHash).toBe(
      before?.passwordHash,
    );
    expect((await signIn(dearer, account.email, passwordOf(account.email))).status).toBe(200);
    const after = await findLocalCredential(testDatabase.database, account.email);
    expect(after?.passwordHash.startsWith("$scrypt$ln=5,")).toBe(true);
    // The same password, kept another way.
    expect((await signIn(dearer, account.email, passwordOf(account.email))).status).toBe(200);
  });
});

describe("the password of an account", () => {
  it("is changed with the current one, which ends the account's other sessions", async () => {
    const h = harness();
    const account = await ready(h, "change@example.test");
    const other = cookieOf(await signIn(h, account.email, passwordOf(account.email)));
    expect(await me(h, other)).not.toBeNull();
    await deleteAuditEventsBefore(testDatabase.database, new Date("2200-01-01T00:00:00Z"));

    const wrong = await post(
      h,
      AUTH_ROUTES.localPassword,
      { current: "not the current one", password: "another one of hers" },
      { cookie: account.cookie },
    );
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toMatchObject({ error: { code: "sign_in.refused" } });
    expect(await me(h, other)).not.toBeNull();

    // A session says whose password it is: an email sent beside it names nobody else.
    await ready(h, "bystander@example.test");
    const changed = await post(
      h,
      AUTH_ROUTES.localPassword,
      {
        email: "bystander@example.test",
        current: passwordOf(account.email),
        password: "another one of hers",
      },
      { cookie: account.cookie },
    );
    expect(changed.status).toBe(200);
    expect(await changed.json()).toEqual({ ended: 1 });
    // The session that changed it stays, and is given no other cookie.
    expect(changed.headers.getSetCookie()).toEqual([]);
    expect(await me(h, account.cookie)).not.toBeNull();
    expect(await me(h, other)).toBeNull();
    expect((await signIn(h, account.email, passwordOf(account.email))).status).toBe(401);
    expect((await signIn(h, account.email, "another one of hers")).status).toBe(200);
    expect(
      (await signIn(h, "bystander@example.test", passwordOf("bystander@example.test"))).status,
    ).toBe(200);

    const events = (await recorded()).filter(
      (event) => event.action === "account.password_changed" && event.actorId === account.id,
    );
    expect(events).toMatchObject([
      { outcome: "refused", target: account.email, details: { reason: "current" } },
      { outcome: "done", target: account.email, details: { first: false, ended: 1 } },
    ]);
    // The ended session is a past sign-in the person ended.
    const listed = restSessionsSchema.parse(
      await (
        await h.request(`${REST_ROUTES.me}/sessions`, { headers: { cookie: account.cookie } })
      ).json(),
    );
    expect(listed.past.map((session) => session.endedBy)).toEqual(["ended"]);
  });

  it("is asked of a session or of an email, and of nobody", async () => {
    const h = harness();
    const response = await post(h, AUTH_ROUTES.localPassword, {
      current: "whatever it was",
      password: "something long enough",
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: { code: "auth.required" } });
    const invalid = await post(h, AUTH_ROUTES.localPassword, { password: "only the new one" });
    expect(invalid.status).toBe(400);
  });

  it("is made anew by whoever manages the accounts, which ends every session", async () => {
    const h = harness();
    const account = await ready(h, "reset@example.test");
    await deleteAuditEventsBefore(testDatabase.database, new Date("2200-01-01T00:00:00Z"));
    const reset = await h.request(`${ACCOUNTS}/${account.id}/password`, {
      method: "POST",
      headers: operator,
    });
    expect(reset.status).toBe(200);
    const body = (await reset.json()) as { password: string; item: Record<string, unknown> };
    expect(body.password).toMatch(ONE_TIME);
    expect(body.password).not.toBe(account.password);
    expect(body.item).toMatchObject({ id: account.id, passwordMustChange: true });
    expect(await me(h, account.cookie)).toBeNull();
    expect((await signIn(h, account.email, passwordOf(account.email))).status).toBe(401);
    expect(await (await signIn(h, account.email, body.password)).json()).toEqual({
      status: "password_change_required",
    });
    const events = await recorded();
    expect(events[0]).toMatchObject({
      action: "account.password_reset",
      actorKind: "operator",
      target: account.email,
      outcome: "done",
      details: { id: account.id },
    });
    expect(JSON.stringify(events)).not.toContain(body.password);
    expect(JSON.stringify(h.logs)).not.toContain(body.password);

    const nobody = await h.request(`${ACCOUNTS}/0198a1b2-0000-7000-8000-000000000001/password`, {
      method: "POST",
      headers: operator,
    });
    expect(nobody.status).toBe(404);
    expect(
      (await h.request(`${ACCOUNTS}/not-an-id/password`, { method: "POST", headers: operator }))
        .status,
    ).toBe(404);
  });
});

describe("managing the accounts", () => {
  it("renames one and gives it another role", async () => {
    const h = harness();
    const account = await ready(h, "renamed@example.test", { name: "Before" });
    await ready(h, "another-admin@example.test", { role: "admin" });
    const patch = (body: unknown) =>
      h.request(`${ACCOUNTS}/${account.id}`, {
        method: "PATCH",
        headers: operator,
        body: JSON.stringify(body),
      });
    const renamed = await patch({ name: " After ", role: "admin" });
    expect(renamed.status).toBe(200);
    expect(await renamed.json()).toMatchObject({ item: { name: "After", role: "admin" } });
    expect(await me(h, account.cookie)).toMatchObject({ name: "After", role: "admin" });
    expect(await (await patch({ name: null })).json()).toMatchObject({ item: { name: null } });
    expect(await (await patch({ role: "member" })).json()).toMatchObject({
      item: { role: "member" },
    });
    for (const body of [{}, { role: "owner" }, { name: "" }, { email: "other@example.test" }]) {
      expect((await patch(body)).status).toBe(400);
    }
    expect(
      (await recorded())
        .filter((event) => event.action === "account.changed" && event.outcome === "done")
        .at(-1),
    ).toMatchObject({
      target: account.email,
      outcome: "done",
      details: { role: "member", was: "admin", id: account.id },
    });
  });

  it("disables one, which ends its sessions at once, and enables it again", async () => {
    const h = harness();
    const account = await ready(h, "disabled@example.test");
    const second = cookieOf(await signIn(h, account.email, passwordOf(account.email)));
    const act = (verb: "disable" | "enable") =>
      h.request(`${ACCOUNTS}/${account.id}/${verb}`, { method: "POST", headers: operator });

    const disabled = await act("disable");
    expect(disabled.status).toBe(200);
    const shown = (await disabled.json()) as { item: { disabledAt: string | null } };
    expect(shown.item.disabledAt).not.toBeNull();
    expect(await me(h, account.cookie)).toBeNull();
    expect(await me(h, second)).toBeNull();

    // With its right password the account is told so; with a wrong one, what anyone is told.
    const right = await signIn(h, account.email, passwordOf(account.email));
    expect(right.status).toBe(403);
    expect(await right.json()).toMatchObject({ error: { code: "account.disabled" } });
    expect(right.headers.getSetCookie()).toEqual([]);
    const wrong = await signIn(h, account.email, "not her password");
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toMatchObject({ error: { code: "sign_in.refused" } });
    const change = await post(h, AUTH_ROUTES.localPassword, {
      email: account.email,
      current: passwordOf(account.email),
      password: "another one of hers",
    });
    expect(change.status).toBe(403);

    // Again changes nothing and says so in the record.
    expect((await act("disable")).status).toBe(200);
    expect((await act("enable")).status).toBe(200);
    expect((await signIn(h, account.email, passwordOf(account.email))).status).toBe(200);
    // The sessions that ended stay ended.
    expect(await me(h, account.cookie)).toBeNull();

    const events = await recorded();
    expect(
      events
        .filter((event) => event.action.startsWith("account.") && event.actorKind === "operator")
        .map((event) => [event.action, event.details.changed]),
    ).toEqual([
      ["account.made", undefined],
      ["account.disabled", true],
      ["account.disabled", false],
      ["account.enabled", true],
    ]);
    expect(
      events.filter((event) => event.action === "account.sign_in_refused").map((e) => e.details),
    ).toEqual([
      { reason: "disabled" },
      { reason: "credentials", known: true },
      { reason: "disabled" },
    ]);
  });

  it("is not there on a deployment that keeps no accounts", async () => {
    const h = createHarness(testDatabase, { adminToken: ADMIN });
    expect((await h.request(ACCOUNTS, { headers: operator })).status).toBe(404);
    const made = await h.request(ACCOUNTS, {
      method: "POST",
      headers: operator,
      body: JSON.stringify({ email: "nobody@example.test", role: "admin" }),
    });
    expect(made.status).toBe(404);
    const login = await post(h, AUTH_ROUTES.localLogin, { email: "a@example.test", password: "x" });
    expect(login.status).toBe(404);
    expect((await post(h, AUTH_ROUTES.localPassword, {})).status).toBe(404);
  });
});

describe("the last enabled administrator", () => {
  let own: TestDatabase;
  beforeAll(async () => {
    // A database of its own: the rule is about every account there is.
    own = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  });
  afterAll(async () => {
    await own?.drop();
  });

  it("is neither disabled nor made a member, until there is another", async () => {
    const h = createHarness(own, { localAccounts: true, adminToken: ADMIN });
    const first = await make(h, "first-admin@example.test", { role: "admin" });
    await make(h, "a-member@example.test");
    const act = (id: string, verb: "disable" | "enable") =>
      h.request(`${ACCOUNTS}/${id}/${verb}`, { method: "POST", headers: operator });
    const demote = (id: string) =>
      h.request(`${ACCOUNTS}/${id}`, {
        method: "PATCH",
        headers: operator,
        body: JSON.stringify({ role: "member" }),
      });

    for (const refused of [await act(first.id, "disable"), await demote(first.id)]) {
      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({ error: { code: "account.last_admin" } });
    }

    // A disabled administrator is none to count on.
    const second = await make(h, "second-admin@example.test", { role: "admin" });
    expect((await act(second.id, "disable")).status).toBe(200);
    expect((await demote(first.id)).status).toBe(409);
    expect((await act(second.id, "enable")).status).toBe(200);

    expect((await demote(first.id)).status).toBe(200);
    expect((await act(second.id, "disable")).status).toBe(409);
    expect((await demote(second.id)).status).toBe(409);
    const refusals = (await listAuditEvents(own.database, { limit: 100 })).filter(
      (event) => event.outcome === "refused",
    );
    expect(refusals.length).toBe(5);
    expect(refusals.every((event) => event.details.status === 409)).toBe(true);
  });
});

describe("where the installation keeps accounts of its own", () => {
  it("offers no authorization server, and no connecting with a code where it holds no packs", async () => {
    const h = harness();
    const without = createHarness(testDatabase, {});
    for (const path of [
      "/.well-known/oauth-authorization-server",
      "/.well-known/oauth-protected-resource/local/harbour/charts",
      "/oauth/authorize?client_id=x&response_type=code",
      "/api/v1/connect/ABCD2345",
      "/api/v1/me/tokens",
      "/api/v1/me/repositories",
      "/auth/gh/login",
    ]) {
      const here = await h.request(path);
      const there = await without.request(path);
      expect([path, here.status]).toEqual([path, there.status]);
      expect([path, await here.text()]).toEqual([path, await there.text()]);
    }
    const token = await h.request("/oauth/token", { method: "POST", body: "grant_type=x" });
    expect(token.status).toBe(404);
  });

  it("never shows an account a private repository of the git host", async () => {
    const h = harness();
    const account = await ready(h, "curious@example.test", { role: "admin" });
    const asked = { ...h.host.calls };
    for (const path of [
      "/api/v1/mounts/gh/acme/secret-skills",
      "/api/v1/browse/gh/acme/secret-skills",
      "/api/v1/files/gh/acme/secret-skills?path=README.md",
    ]) {
      const anonymous = await h.request(path);
      const signedIn = await h.request(path, { headers: { cookie: account.cookie } });
      expect([path, anonymous.status]).toEqual([path, 404]);
      expect([path, signedIn.status]).toEqual([path, 404]);
      expect(await signedIn.json()).toEqual(await anonymous.json());
    }
    // And the host was asked nothing as that account: there is nobody to ask as.
    expect(h.host.calls.readBlob).toBe(asked.readBlob);
    expect(h.host.calls.getTree).toBe(asked.getTree);
  });

  it("takes a session of a person of a git host for nobody's, and the reverse", async () => {
    const login = createFixtureLogin();
    const gitHost = createHarness(testDatabase, { login });
    const local = harness();
    const alice = await gitHost.signIn("alice");
    expect(await me(gitHost, alice)).toMatchObject({ host: "gh", login: "Alice", role: null });
    expect(await me(local, alice)).toBeNull();

    const account = await ready(local, "switched@example.test");
    expect(await me(local, account.cookie)).not.toBeNull();
    expect(await me(gitHost, account.cookie)).toBeNull();
    const repositories = await gitHost.request(`${REST_ROUTES.me}/repositories`, {
      headers: { cookie: account.cookie },
    });
    expect(repositories.status).toBe(401);
  });
});
