import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addAccountGrant,
  changeLocalAccount,
  containing,
  countLocalAccounts,
  countPackTokens,
  createLocalAccount,
  createPackToken,
  createSession,
  type Database,
  deletePackToken,
  findListedLocalAccount,
  findLocalAccess,
  findLocalCredential,
  findLocalCredentialOf,
  findPackToken,
  findPackTokenAuthors,
  findSession,
  findUser,
  type GrantScope,
  listEndingPackTokens,
  listPackTokensMadeBy,
  listSessions,
  localAccountCounts,
  packTokenCounts,
  pageLocalAccounts,
  pagePackTokens,
  rehashLocalPassword,
  removeAccountGrant,
  setLocalAccountDisabled,
  setLocalPassword,
} from "./index.js";
import { atOnce, NO_ID } from "./testing/fixtures.js";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "./testing.js";

// Accounts of the installation (ADR-0171) and what they may read (ADR-0172): an account is a
// user with an account of the host `local` and a row of its own; the email is one account's;
// the last enabled administrator stays one; disabling an account and replacing its password end
// its sessions in the same transaction.

let testDatabase: TestDatabase;
let database: Database;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  database = testDatabase.database;
});
afterAll(async () => {
  await testDatabase?.drop();
});

const now = new Date("2026-12-13T09:00:00Z");
const later = new Date("2026-12-13T10:00:00Z");
const LIMIT = 1000;

/** Asks for an account, a member without grants unless said, whose password hash says whose it is. */
const attempt = (
  email: string,
  patch: Partial<Parameters<typeof createLocalAccount>[1]> = {},
  limit = LIMIT,
  of = database,
) =>
  createLocalAccount(
    of,
    {
      email,
      name: undefined,
      role: "member",
      passwordHash: `hash of ${email}`,
      createdBy: undefined,
      grants: [],
      now,
      ...patch,
    },
    limit,
  );

async function make(...asked: Parameters<typeof attempt>) {
  const made = await attempt(...asked);
  if (made.status !== "made") {
    throw new Error(`the account was not made: ${made.status}`);
  }
  return made.account;
}

/** Disables an account or enables it again, keeping its ended sessions unless said. */
const setDisabled = (
  userId: string,
  disabled: boolean,
  patch: { now?: Date; keepSessions?: boolean } = {},
  of = database,
) => setLocalAccountDisabled(of, userId, { disabled, now, keepSessions: true, ...patch });

/** Grants an account what the scope says, where it may hold two grants unless said. */
const grant = (userId: string, scope: GrantScope, limit = 2) =>
  addAccountGrant(database, { ...scope, userId, createdBy: undefined, now }, limit);

/** A living session of a user, by the hash of its token. */
async function session(userId: string, tokenHash: string): Promise<string> {
  return createSession(database, {
    userId,
    tokenHash,
    expiresAt: new Date(now.getTime() + 86_400_000),
    now,
    signedInWith: "local",
  });
}

describe("an account of the installation", () => {
  it("is a user of the host local, known by its email, with a password to replace", async () => {
    const account = await make("mina@example.test", {
      name: "Mina Seo",
      passwordHash: "hash-1",
      grants: [
        { owner: "acme", pack: "handbook", may: "read" },
        { owner: "acme", pack: "handbook", may: "read" },
      ],
    });
    expect(account).toMatchObject({
      email: "mina@example.test",
      role: "member",
      passwordMustChange: true,
      passwordSetAt: now,
      disabledAt: undefined,
      user: { host: "local", login: "mina@example.test", name: "Mina Seo" },
    });
    // The same scope named twice is one grant.
    expect(account.grants).toMatchObject([{ owner: "acme", pack: "handbook", may: "read" }]);
    expect(account).not.toHaveProperty("passwordHash");

    expect(await findUser(database, account.user.id)).toEqual(account.user);
    const credential = await findLocalCredential(database, "mina@example.test");
    expect(credential).toMatchObject({ passwordHash: "hash-1", user: { id: account.user.id } });
    expect(await findLocalCredentialOf(database, account.user.id)).toEqual(credential);
    expect(await findLocalCredential(database, "nobody@example.test")).toBeUndefined();
  });

  it("refuses an email that is an account's already, and leaves nothing behind", async () => {
    await make("twice@example.test");
    const before = await countLocalAccounts(database);
    expect(
      await attempt("twice@example.test", {
        name: "Someone else",
        role: "admin",
        passwordHash: "another",
      }),
    ).toEqual({ status: "email_taken" });
    expect(await countLocalAccounts(database)).toBe(before);
    expect(await findLocalCredential(database, "twice@example.test")).toMatchObject({
      role: "member",
      passwordHash: "hash of twice@example.test",
    });
  });

  it("refuses an account past the bound", async () => {
    const held = await countLocalAccounts(database);
    expect(await attempt("over@example.test", {}, held)).toEqual({ status: "limit" });
    expect(await findLocalCredential(database, "over@example.test")).toBeUndefined();
  });

  it("keeps to the bound when several are made at once", async () => {
    const held = await countLocalAccounts(database);
    const made = await atOnce(database, [1, 2, 3, 4], (number) =>
      attempt(`at-once-${number}@example.test`, {}, held + 1),
    );
    expect(made.filter(({ status }) => status === "limit")).toHaveLength(3);
    expect(await countLocalAccounts(database)).toBe(held + 1);
  });

  it("stores an email in lower case only", async () => {
    await expect(attempt("Upper@example.test")).rejects.toThrow();
  });

  it("are a page at a time by email, after the email a page ended at, as a filter holds them", async () => {
    const prefix = "paged";
    const ada = await make(`${prefix}-ada@example.test`, { role: "admin" });
    const ben = await make(`${prefix}-ben@example.test`, {
      grants: [{ owner: "acme", pack: null, may: "read" }],
    });
    const cora = await make(`${prefix}-cora@example.test`);
    await make(`${prefix}-dan_x@example.test`);
    await changeLocalAccount(database, ada.user.id, { name: "Ada Lovelace", now });
    await setDisabled(cora.user.id, true, { keepSessions: false });

    const emailsOf = async (query: Partial<Parameters<typeof pageLocalAccounts>[1]>) =>
      (await pageLocalAccounts(database, { query: prefix, limit: 10, ...query })).map(
        (account) => account.email,
      );
    const first = await pageLocalAccounts(database, { query: prefix, limit: 2 });
    expect(first.map((account) => account.email)).toEqual([
      `${prefix}-ada@example.test`,
      `${prefix}-ben@example.test`,
    ]);
    // Each with its grants, as the account alone is answered.
    expect(first.map((account) => account.grants)).toMatchObject([
      [],
      [{ owner: "acme", pack: null, may: "read" }],
    ]);
    expect(await findListedLocalAccount(database, ben.user.id)).toEqual(first[1]);
    expect(await emailsOf({ after: first.at(-1)?.email, limit: 2 })).toEqual([
      `${prefix}-cora@example.test`,
      `${prefix}-dan_x@example.test`,
    ]);
    expect(await countLocalAccounts(database, { query: prefix })).toBe(4);

    // The name is searched too, in any case; a wildcard is a character like any other.
    expect(await emailsOf({ query: "LOVELACE" })).toEqual([`${prefix}-ada@example.test`]);
    expect(await emailsOf({ query: "n_x" })).toEqual([`${prefix}-dan_x@example.test`]);
    expect(await countLocalAccounts(database, { query: "%" })).toBe(0);
    expect(containing("50%_\\")).toBe("%50\\%\\_\\\\%");

    expect(await countLocalAccounts(database, { query: prefix, role: "admin" })).toBe(1);
    expect(await emailsOf({ disabled: true })).toEqual([`${prefix}-cora@example.test`]);
    expect(
      await countLocalAccounts(database, { query: prefix, role: "member", disabled: false }),
    ).toBe(2);
    // Waiting: enabled, with the password the server made. Cora is disabled, so she is not.
    expect(await emailsOf({ waiting: true })).toEqual([
      `${prefix}-ada@example.test`,
      `${prefix}-ben@example.test`,
      `${prefix}-dan_x@example.test`,
    ]);
  });

  it("are counted in one read: administrators, the disabled and those waiting among them", async () => {
    const before = await localAccountCounts(database);
    await make("counted-ada@example.test", { role: "admin" });
    const ben = await make("counted-ben@example.test");
    await setDisabled(ben.user.id, true, { keepSessions: false });
    const after = await localAccountCounts(database);
    expect({
      total: after.total - before.total,
      admins: after.admins - before.admins,
      disabled: after.disabled - before.disabled,
      waiting: after.waiting - before.waiting,
    }).toEqual({ total: 2, admins: 1, disabled: 1, waiting: 1 });
  });
});

describe("the password of an account", () => {
  it("is replaced with the sessions of the account ended, all or all but one", async () => {
    const account = await make("pass@example.test");
    const kept = await session(account.user.id, "pass-kept");
    await session(account.user.id, "pass-other");

    expect(
      await setLocalPassword(database, account.user.id, {
        passwordHash: "own-hash",
        mustChange: false,
        now: later,
        sessions: { by: "ended", keep: true, exceptSessionId: kept },
      }),
    ).toBe(1);
    expect(await findLocalCredential(database, "pass@example.test")).toMatchObject({
      passwordHash: "own-hash",
      passwordMustChange: false,
      passwordSetAt: later,
    });
    expect(await findSession(database, "pass-kept", later)).toBeDefined();
    expect(await findSession(database, "pass-other", later)).toBeUndefined();

    // A reset ends every session, and is a password to replace again.
    expect(
      await setLocalPassword(database, account.user.id, {
        passwordHash: "one-time-hash",
        mustChange: true,
        now: later,
        sessions: { by: "access", keep: true },
      }),
    ).toBe(1);
    expect(await findSession(database, "pass-kept", later)).toBeUndefined();
    const listed = await listSessions(database, account.user.id, {
      now: later,
      pastSince: now,
      liveLimit: 10,
      pastLimit: 10,
    });
    expect(listed.live).toEqual([]);
    expect(listed.past.map((past) => past.ended?.by).sort()).toEqual(["access", "ended"]);
    expect(await findLocalCredential(database, "pass@example.test")).toMatchObject({
      passwordMustChange: true,
    });
  });

  it("answers nothing for a user that is no account", async () => {
    expect(
      await setLocalPassword(database, NO_ID, {
        passwordHash: "hash",
        mustChange: false,
        now,
        sessions: { by: "ended", keep: true },
      }),
    ).toBeUndefined();
  });

  it("is hashed again only while the row holds the hash that was compared", async () => {
    const account = await make("rehash@example.test");
    await rehashLocalPassword(database, account.user.id, {
      from: "another hash",
      to: "never written",
    });
    expect((await findLocalCredential(database, "rehash@example.test"))?.passwordHash).toBe(
      "hash of rehash@example.test",
    );
    await rehashLocalPassword(database, account.user.id, {
      from: "hash of rehash@example.test",
      to: "the same password at another cost",
    });
    const stored = await findLocalCredential(database, "rehash@example.test");
    expect(stored?.passwordHash).toBe("the same password at another cost");
    // The password did not change: it was not set again.
    expect(stored?.passwordSetAt).toEqual(now);
  });
});

describe("disabling an account", () => {
  it("ends its sessions at once, and enabling it brings none back", async () => {
    const account = await make("off@example.test");
    await session(account.user.id, "off-1");
    expect(await setDisabled(account.user.id, true, { now: later })).toBe("changed");
    expect(await findSession(database, "off-1", later)).toBeUndefined();
    expect(await findLocalCredential(database, "off@example.test")).toMatchObject({
      disabledAt: later,
    });
    expect(await findLocalAccess(database, account.user.id)).toEqual({
      role: "member",
      disabled: true,
      grants: [],
    });
    expect(await setDisabled(account.user.id, true, { now: later })).toBe("unchanged");
    expect(await setDisabled(account.user.id, false, { now: later })).toBe("changed");
    expect(await findSession(database, "off-1", later)).toBeUndefined();
    expect(await setDisabled(NO_ID, true)).toBe("not_found");
  });
});

describe("the last enabled administrator", () => {
  // A database of its own, so that the administrators there are all there are. Made in a hook,
  // which may take as long as making one takes on a machine that is busy.
  let own: TestDatabase;
  beforeAll(async () => {
    own = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  });
  afterAll(async () => {
    await own?.drop();
  });

  it("is neither demoted nor disabled, and another administrator frees it", async () => {
    const first = await make("first@example.test", { role: "admin" }, LIMIT, own.database);
    const member = await make("member@example.test", {}, LIMIT, own.database);
    const firstId = first.user.id;
    const memberId = member.user.id;
    const change = (userId: string, to: { role?: "admin" | "member"; name?: string }) =>
      changeLocalAccount(own.database, userId, { ...to, now });
    const disable = (userId: string) => setDisabled(userId, true, {}, own.database);

    expect(await change(firstId, { role: "member" })).toBe("last_admin");
    expect(await disable(firstId)).toBe("last_admin");
    // A name changes all the same, and so does anything of a member.
    expect(await change(firstId, { name: "First" })).toBe("changed");
    expect((await findListedLocalAccount(own.database, firstId))?.user.name).toBe("First");

    // A disabled administrator is none: the first is still the last.
    expect(await change(memberId, { role: "admin" })).toBe("changed");
    await disable(memberId);
    expect(await change(firstId, { role: "member" })).toBe("last_admin");

    await setDisabled(memberId, false, {}, own.database);
    expect(await change(firstId, { role: "member" })).toBe("changed");
    // Now the other one is the last.
    expect(await disable(memberId)).toBe("last_admin");

    // Two administrators demoting each other at once leave one.
    await change(firstId, { role: "admin" });
    const outcomes = await Promise.all([
      change(firstId, { role: "member" }),
      change(memberId, { role: "member" }),
    ]);
    expect([...outcomes].sort()).toEqual(["changed", "last_admin"]);
  });

  it("answers not_found for a change of a user that is no account", async () => {
    expect(await changeLocalAccount(database, NO_ID, { name: "Nobody", now })).toBe("not_found");
  });
});

describe("grants", () => {
  it("are made once per scope, bounded, and removed by their own account alone", async () => {
    const account = await make("grants@example.test");
    const other = await make("other-grants@example.test");
    const scope: GrantScope = { owner: "acme", pack: null, may: "read" };

    const made = await grant(account.user.id, scope);
    expect(made).toMatchObject({ status: "made", grant: scope });
    const again = await grant(account.user.id, scope);
    expect(again).toMatchObject({ status: "exists" });
    if (made.status !== "made" || again.status !== "exists") {
      throw new Error("the grant was not made");
    }
    expect(again.grant.id).toBe(made.grant.id);

    const everything: GrantScope = { owner: null, pack: null, may: "read" };
    await grant(account.user.id, everything);
    expect(await grant(account.user.id, { owner: "acme", pack: "handbook", may: "read" })).toEqual({
      status: "limit",
    });
    expect(await grant(NO_ID, scope)).toEqual({ status: "not_found" });

    const access = await findLocalAccess(database, account.user.id);
    expect(access).toMatchObject({ role: "member", disabled: false });
    expect(new Set(access?.grants)).toEqual(new Set([scope, everything]));

    expect(
      await removeAccountGrant(database, { userId: other.user.id, grantId: made.grant.id }),
    ).toBeUndefined();
    expect(
      await removeAccountGrant(database, { userId: account.user.id, grantId: made.grant.id }),
    ).toMatchObject(scope);
    expect(
      await removeAccountGrant(database, { userId: account.user.id, grantId: made.grant.id }),
    ).toBeUndefined();
  });

  it("are not asked for an administrator, who needs none", async () => {
    const admin = await make("grants-admin@example.test", {
      role: "admin",
      grants: [{ owner: "acme", pack: null, may: "read" }],
    });
    expect(await findLocalAccess(database, admin.user.id)).toEqual({
      role: "admin",
      disabled: false,
      grants: [],
    });
    expect(await findLocalAccess(database, NO_ID)).toBeUndefined();
  });
});

describe("a grant of the same packs", () => {
  it("is changed to allow what is asked now, and says what it allowed", async () => {
    const account = await make("grant-changed@example.test");
    const made = await grant(account.user.id, { owner: "acme", pack: null, may: "read" });
    const publish: GrantScope = { owner: "acme", pack: null, may: "publish" };
    const changed = await grant(account.user.id, publish);
    expect(changed).toMatchObject({ status: "changed", was: "read", grant: { may: "publish" } });
    if (made.status !== "made" || changed.status !== "changed") {
      throw new Error("the grant was not changed");
    }
    expect(changed.grant.id).toBe(made.grant.id);
    expect(await grant(account.user.id, publish, 1)).toMatchObject({ status: "exists" });
    expect((await findLocalAccess(database, account.user.id))?.grants).toEqual([publish]);
  });
});

describe("the tokens an account makes (ADR-0178)", () => {
  const token = (madeBy: string | null, tokenHash: string) => ({
    pack: "acme/handbook",
    may: "read" as const,
    label: "an agent",
    tokenHash,
    madeBy,
    expiresAt: undefined,
    now,
  });

  it("are found with what their maker may do now, in the same answer", async () => {
    const account = await make("token-maker@example.test", {
      grants: [{ owner: "acme", pack: null, may: "publish" }],
    });
    const made = await createPackToken(database, token(account.user.id, "a".repeat(64)), {
      all: LIMIT,
    });
    expect(made).toMatchObject({ madeBy: account.user.id, pack: "acme/handbook" });
    expect(await findPackToken(database, "a".repeat(64), now)).toMatchObject({
      madeBy: account.user.id,
      maker: {
        role: "member",
        disabled: false,
        grants: [{ owner: "acme", pack: null, may: "publish" }],
      },
    });

    await setDisabled(account.user.id, true, { now: later, keepSessions: false });
    expect((await findPackToken(database, "a".repeat(64), later))?.maker).toMatchObject({
      disabled: true,
    });
    const listed = await findListedLocalAccount(database, account.user.id);
    await removeAccountGrant(database, {
      userId: account.user.id,
      grantId: listed?.grants[0]?.id ?? "",
    });
    expect((await findPackToken(database, "a".repeat(64), later))?.maker?.grants).toEqual([]);

    // The operator's has no maker; neither has one whose maker is no account.
    await createPackToken(database, token(null, "b".repeat(64)), { all: LIMIT });
    expect((await findPackToken(database, "b".repeat(64), now))?.maker).toBeUndefined();
    await createPackToken(database, token(NO_ID, "c".repeat(64)), {
      all: LIMIT,
    });
    const orphan = await findPackToken(database, "c".repeat(64), now);
    expect(orphan?.madeBy).toBe(NO_ID);
    expect(orphan?.maker).toBeUndefined();
  });

  it("are counted for their maker, listed, named and ended by their maker alone", async () => {
    const account = await make("token-counted@example.test");
    const other = await make("token-other@example.test");
    const first = await createPackToken(database, token(account.user.id, "d".repeat(64)), {
      all: LIMIT,
      perMaker: 2,
    });
    await createPackToken(database, token(account.user.id, "e".repeat(64)), {
      all: LIMIT,
      perMaker: 2,
    });
    expect(
      await createPackToken(database, token(account.user.id, "f".repeat(64)), {
        all: LIMIT,
        perMaker: 2,
      }),
    ).toBe("maker_limit");
    // Another account's count is its own; the deployment's bound is everyone's.
    expect(
      await createPackToken(database, token(other.user.id, "f".repeat(64)), {
        all: LIMIT,
        perMaker: 2,
      }),
    ).toMatchObject({ madeBy: other.user.id });
    expect(
      await createPackToken(database, token(other.user.id, "g".repeat(64)), {
        all: 1,
        perMaker: 2,
      }),
    ).toBe("limit");
    if (typeof first === "string") {
      throw new Error("the token was not made");
    }

    expect((await listPackTokensMadeBy(database, account.user.id, now)).length).toBe(2);
    const authors = await findPackTokenAuthors(database, [first.id, first.id]);
    expect(authors.get(first.id)).toEqual({
      id: account.user.id,
      email: "token-counted@example.test",
      name: null,
    });
    const everyone = await pagePackTokens(database, now, { limit: LIMIT });
    expect(everyone.find((one) => one.id === first.id)?.author?.email).toBe(
      "token-counted@example.test",
    );

    expect(await deletePackToken(database, first.id, other.user.id)).toBeUndefined();
    // What ended it is answered the token as it was, which names it in the audit record.
    expect(await deletePackToken(database, first.id, account.user.id)).toMatchObject({
      id: first.id,
      label: first.label,
      may: first.may,
      pack: first.pack,
    });
    expect(await findPackTokenAuthors(database, [first.id])).toEqual(new Map());
  });

  it("stand for nothing from their end on, and leave their place to another", async () => {
    const account = await make("token-ended@example.test");
    const limits = { all: LIMIT, perMaker: 1 };
    const ending = { ...token(account.user.id, "h".repeat(64)), expiresAt: later };
    expect(await createPackToken(database, ending, limits)).toMatchObject({ expiresAt: later });
    const justBefore = new Date(later.getTime() - 1);
    expect(await findPackToken(database, "h".repeat(64), justBefore)).toBeDefined();
    expect(await findPackToken(database, "h".repeat(64), later)).toBeUndefined();
    expect(await listPackTokensMadeBy(database, account.user.id, justBefore)).toHaveLength(1);
    expect(await listPackTokensMadeBy(database, account.user.id, later)).toEqual([]);

    const next = token(account.user.id, "i".repeat(64));
    expect(await createPackToken(database, { ...next, now: justBefore }, limits)).toBe(
      "maker_limit",
    );
    expect(await createPackToken(database, { ...next, now: later }, limits)).toMatchObject({
      madeBy: account.user.id,
    });
  });

  it("keep to the bound of their maker when several are made at once", async () => {
    const account = await make("token-at-once@example.test");
    const made = await atOnce(database, [..."jklmn"], (letter) =>
      createPackToken(database, token(account.user.id, letter.repeat(64)), {
        all: LIMIT,
        perMaker: 1,
      }),
    );
    expect(made.filter((outcome) => outcome === "maker_limit")).toHaveLength(4);
    expect(await listPackTokensMadeBy(database, account.user.id, now)).toHaveLength(1);
  });

  it("keep to the bound of the installation, whoever makes them at once", async () => {
    const makers = [
      null,
      (await make("maker-at-once@example.test")).user.id,
      (await make("another-at-once@example.test")).user.id,
    ];
    const held = await countPackTokens(database, now);
    const made = await atOnce(database, makers, (maker) =>
      createPackToken(database, token(maker, `at once by ${maker}`), { all: held + 1 }),
    );
    expect(made.filter((outcome) => outcome === "limit")).toHaveLength(2);
    expect(await countPackTokens(database, now)).toBe(held + 1);
  });

  it("are a page at a time, newest first, after the one a page ended at, by their label", async () => {
    const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
    const made: string[] = [];
    for (const [index, label] of [
      "paged one",
      "paged two",
      "paged three",
      "PAGED four",
    ].entries()) {
      const one = await createPackToken(
        database,
        { ...token(null, String(index).repeat(64)), label, now: at(index) },
        { all: LIMIT },
      );
      if (typeof one === "string") {
        throw new Error("the token was not made");
      }
      made.push(one.id);
    }
    // One that ended is in no page and counted nowhere.
    await createPackToken(
      database,
      { ...token(null, "9".repeat(64)), label: "paged ended", expiresAt: now, now: at(-5) },
      { all: LIMIT },
    );
    const seen = at(10);
    const first = await pagePackTokens(database, seen, { query: "paged", limit: 3 });
    expect(first.map((one) => one.label)).toEqual(["PAGED four", "paged three", "paged two"]);
    const last = first.at(-1);
    const second = await pagePackTokens(database, seen, {
      query: "paged",
      after: last === undefined ? undefined : { createdAt: last.createdAt, id: last.id },
      limit: 3,
    });
    expect(second.map((one) => one.label)).toEqual(["paged one"]);
    expect(await countPackTokens(database, seen, "paged")).toBe(4);
    expect(await countPackTokens(database, seen, "_")).toBe(0);
    expect(made).toHaveLength(4);
  });

  it("that end soon are listed soonest first, and counted with those that publish", async () => {
    const day = (days: number) => new Date(now.getTime() + days * 86_400_000);
    const seen = day(100);
    const before = await packTokenCounts(database, seen, day(107));
    for (const [index, [label, ends, may]] of (
      [
        ["ending later", day(106), "read"],
        ["ending sooner", day(101), "publish"],
        ["ending past the week", day(120), "read"],
        ["ending never", undefined, "read"],
        ["ending already", day(99), "read"],
      ] as const
    ).entries()) {
      const one = await createPackToken(
        database,
        {
          ...token(null, String.fromCharCode(112 + index).repeat(64)),
          label,
          may,
          expiresAt: ends,
        },
        { all: LIMIT },
      );
      expect(typeof one).not.toBe("string");
    }
    const ending = await listEndingPackTokens(database, seen, day(107), 10);
    expect(ending.filter((one) => one.label.startsWith("ending ")).map((one) => one.label)).toEqual(
      ["ending sooner", "ending later"],
    );
    expect(await listEndingPackTokens(database, seen, day(107), 1)).toHaveLength(1);
    const after = await packTokenCounts(database, seen, day(107));
    expect({
      total: after.total - before.total,
      publish: after.publish - before.publish,
      ending: after.ending - before.ending,
    }).toEqual({ total: 4, publish: 1, ending: 2 });
  });
});
