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

async function make(
  email: string,
  options: {
    readonly role?: "admin" | "member";
    readonly grants?: readonly GrantScope[];
    readonly createdBy?: string;
  } = {},
) {
  const made = await createLocalAccount(
    database,
    {
      email,
      name: undefined,
      role: options.role ?? "member",
      passwordHash: `hash of ${email}`,
      createdBy: options.createdBy,
      grants: options.grants ?? [],
      now,
    },
    LIMIT,
  );
  if (made.status !== "made") {
    throw new Error(`the account was not made: ${made.status}`);
  }
  return made.account;
}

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
    const made = await createLocalAccount(
      database,
      {
        email: "mina@example.test",
        name: "Mina Seo",
        role: "member",
        passwordHash: "hash-1",
        createdBy: undefined,
        grants: [
          { owner: "acme", pack: "handbook", may: "read" },
          { owner: "acme", pack: "handbook", may: "read" },
        ],
        now,
      },
      LIMIT,
    );
    expect(made.status).toBe("made");
    if (made.status !== "made") {
      return;
    }
    expect(made.account).toMatchObject({
      email: "mina@example.test",
      role: "member",
      passwordMustChange: true,
      passwordSetAt: now,
      disabledAt: undefined,
      user: { host: "local", login: "mina@example.test", name: "Mina Seo" },
    });
    // The same scope named twice is one grant.
    expect(made.account.grants).toMatchObject([{ owner: "acme", pack: "handbook", may: "read" }]);
    expect(made.account).not.toHaveProperty("passwordHash");

    const user = await findUser(database, made.account.user.id);
    expect(user).toEqual(made.account.user);
    const credential = await findLocalCredential(database, "mina@example.test");
    expect(credential).toMatchObject({ passwordHash: "hash-1", user: { id: user?.id } });
    expect(await findLocalCredentialOf(database, made.account.user.id)).toEqual(credential);
    expect(await findLocalCredential(database, "nobody@example.test")).toBeUndefined();
  });

  it("refuses an email that is an account's already, and leaves nothing behind", async () => {
    await make("twice@example.test");
    const before = await countLocalAccounts(database);
    const again = await createLocalAccount(
      database,
      {
        email: "twice@example.test",
        name: "Someone else",
        role: "admin",
        passwordHash: "another",
        createdBy: undefined,
        grants: [],
        now,
      },
      LIMIT,
    );
    expect(again).toEqual({ status: "email_taken" });
    expect(await countLocalAccounts(database)).toBe(before);
    expect(await findLocalCredential(database, "twice@example.test")).toMatchObject({
      role: "member",
      passwordHash: "hash of twice@example.test",
    });
  });

  it("refuses an account past the bound", async () => {
    const held = await countLocalAccounts(database);
    const refused = await createLocalAccount(
      database,
      {
        email: "over@example.test",
        name: undefined,
        role: "member",
        passwordHash: "hash",
        createdBy: undefined,
        grants: [],
        now,
      },
      held,
    );
    expect(refused).toEqual({ status: "limit" });
    expect(await findLocalCredential(database, "over@example.test")).toBeUndefined();
  });

  it("stores an email in lower case only", async () => {
    await expect(
      createLocalAccount(
        database,
        {
          email: "Upper@example.test",
          name: undefined,
          role: "member",
          passwordHash: "hash",
          createdBy: undefined,
          grants: [],
          now,
        },
        LIMIT,
      ),
    ).rejects.toThrow();
  });

  it("lists the accounts by email, each with its grants", async () => {
    const zoe = await make("zoe@example.test", {
      grants: [{ owner: null, pack: null, may: "read" }],
    });
    await make("abe@example.test");
    const listed = await pageLocalAccounts(database, { limit: LIMIT });
    const emails = listed.map((account) => account.email);
    expect(emails).toEqual([...emails].sort());
    expect(listed.find((account) => account.email === "zoe@example.test")?.grants).toMatchObject([
      { owner: null, pack: null, may: "read" },
    ]);
    expect(listed.find((account) => account.email === "abe@example.test")?.grants).toEqual([]);
    expect(await findListedLocalAccount(database, zoe.user.id)).toMatchObject({
      email: "zoe@example.test",
      grants: [{ owner: null, pack: null }],
    });
  });

  it("are a page at a time by email, after the email a page ended at, as a filter holds them", async () => {
    const prefix = "paged";
    const ada = await make(`${prefix}-ada@example.test`, { role: "admin" });
    await make(`${prefix}-ben@example.test`, {
      grants: [{ owner: "acme", pack: null, may: "read" }],
    });
    const cora = await make(`${prefix}-cora@example.test`);
    await make(`${prefix}-dan_x@example.test`);
    await changeLocalAccount(database, ada.user.id, { name: "Ada Lovelace", now });
    await setLocalAccountDisabled(database, cora.user.id, {
      disabled: true,
      now,
      keepSessions: false,
    });

    const first = await pageLocalAccounts(database, { query: prefix, limit: 2 });
    expect(first.map((account) => account.email)).toEqual([
      `${prefix}-ada@example.test`,
      `${prefix}-ben@example.test`,
    ]);
    expect(first[1]?.grants).toMatchObject([{ owner: "acme", pack: null, may: "read" }]);
    const second = await pageLocalAccounts(database, {
      query: prefix,
      after: first.at(-1)?.email,
      limit: 2,
    });
    expect(second.map((account) => account.email)).toEqual([
      `${prefix}-cora@example.test`,
      `${prefix}-dan_x@example.test`,
    ]);
    expect(await countLocalAccounts(database, { query: prefix })).toBe(4);

    // The name is searched too, in any case; a wildcard is a character like any other.
    expect(
      (await pageLocalAccounts(database, { query: "LOVELACE", limit: 10 })).map((a) => a.email),
    ).toEqual([`${prefix}-ada@example.test`]);
    expect(
      (await pageLocalAccounts(database, { query: "n_x", limit: 10 })).map((a) => a.email),
    ).toEqual([`${prefix}-dan_x@example.test`]);
    expect(await countLocalAccounts(database, { query: "%" })).toBe(0);
    expect(containing("50%_\\")).toBe("%50\\%\\_\\\\%");

    expect(await countLocalAccounts(database, { query: prefix, role: "admin" })).toBe(1);
    expect(
      (await pageLocalAccounts(database, { query: prefix, disabled: true, limit: 10 })).map(
        (account) => account.email,
      ),
    ).toEqual([`${prefix}-cora@example.test`]);
    expect(
      await countLocalAccounts(database, { query: prefix, role: "member", disabled: false }),
    ).toBe(2);
    // Waiting: enabled, with the password the server made. Cora is disabled, so she is not.
    expect(
      (await pageLocalAccounts(database, { query: prefix, waiting: true, limit: 10 })).map(
        (account) => account.email,
      ),
    ).toEqual([
      `${prefix}-ada@example.test`,
      `${prefix}-ben@example.test`,
      `${prefix}-dan_x@example.test`,
    ]);
  });

  it("are counted in one read: administrators, the disabled and those waiting among them", async () => {
    const before = await localAccountCounts(database);
    await make("counted-ada@example.test", { role: "admin" });
    const ben = await make("counted-ben@example.test");
    await setLocalAccountDisabled(database, ben.user.id, {
      disabled: true,
      now,
      keepSessions: false,
    });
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
      await setLocalPassword(database, "0198a1b2-0000-7000-8000-000000000001", {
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
    expect(
      await setLocalAccountDisabled(database, account.user.id, {
        disabled: true,
        now: later,
        keepSessions: true,
      }),
    ).toBe("changed");
    expect(await findSession(database, "off-1", later)).toBeUndefined();
    expect(await findLocalCredential(database, "off@example.test")).toMatchObject({
      disabledAt: later,
    });
    expect(await findLocalAccess(database, account.user.id)).toEqual({
      role: "member",
      disabled: true,
      grants: [],
    });
    expect(
      await setLocalAccountDisabled(database, account.user.id, {
        disabled: true,
        now: later,
        keepSessions: true,
      }),
    ).toBe("unchanged");
    expect(
      await setLocalAccountDisabled(database, account.user.id, {
        disabled: false,
        now: later,
        keepSessions: true,
      }),
    ).toBe("changed");
    expect(await findSession(database, "off-1", later)).toBeUndefined();
    expect(
      await setLocalAccountDisabled(database, "0198a1b2-0000-7000-8000-000000000001", {
        disabled: true,
        now,
        keepSessions: true,
      }),
    ).toBe("not_found");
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
    const create = (email: string, role: "admin" | "member") =>
      createLocalAccount(
        own.database,
        {
          email,
          name: undefined,
          role,
          passwordHash: "hash",
          createdBy: undefined,
          grants: [],
          now,
        },
        LIMIT,
      );
    const first = await create("first@example.test", "admin");
    const member = await create("member@example.test", "member");
    if (first.status !== "made" || member.status !== "made") {
      throw new Error("the accounts were not made");
    }
    const firstId = first.account.user.id;
    const memberId = member.account.user.id;

    expect(await changeLocalAccount(own.database, firstId, { role: "member", now })).toBe(
      "last_admin",
    );
    expect(
      await setLocalAccountDisabled(own.database, firstId, {
        disabled: true,
        now,
        keepSessions: true,
      }),
    ).toBe("last_admin");
    // A name changes all the same, and so does anything of a member.
    expect(await changeLocalAccount(own.database, firstId, { name: "First", now })).toBe("changed");
    expect((await findListedLocalAccount(own.database, firstId))?.user.name).toBe("First");

    // A disabled administrator is none: the first is still the last.
    expect(await changeLocalAccount(own.database, memberId, { role: "admin", now })).toBe(
      "changed",
    );
    await setLocalAccountDisabled(own.database, memberId, {
      disabled: true,
      now,
      keepSessions: true,
    });
    expect(await changeLocalAccount(own.database, firstId, { role: "member", now })).toBe(
      "last_admin",
    );

    await setLocalAccountDisabled(own.database, memberId, {
      disabled: false,
      now,
      keepSessions: true,
    });
    expect(await changeLocalAccount(own.database, firstId, { role: "member", now })).toBe(
      "changed",
    );
    // Now the other one is the last.
    expect(
      await setLocalAccountDisabled(own.database, memberId, {
        disabled: true,
        now,
        keepSessions: true,
      }),
    ).toBe("last_admin");

    // Two administrators demoting each other at once leave one.
    await changeLocalAccount(own.database, firstId, { role: "admin", now });
    const outcomes = await Promise.all([
      changeLocalAccount(own.database, firstId, { role: "member", now }),
      changeLocalAccount(own.database, memberId, { role: "member", now }),
    ]);
    expect([...outcomes].sort()).toEqual(["changed", "last_admin"]);
  });

  it("answers not_found for a change of a user that is no account", async () => {
    expect(
      await changeLocalAccount(database, "0198a1b2-0000-7000-8000-000000000001", {
        name: "Nobody",
        now,
      }),
    ).toBe("not_found");
  });
});

describe("grants", () => {
  it("are made once per scope, bounded, and removed by their own account alone", async () => {
    const account = await make("grants@example.test");
    const other = await make("other-grants@example.test");
    const scope: GrantScope = { owner: "acme", pack: null, may: "read" };

    const made = await addAccountGrant(
      database,
      { ...scope, userId: account.user.id, createdBy: undefined, now },
      2,
    );
    expect(made).toMatchObject({ status: "made", grant: scope });
    const again = await addAccountGrant(
      database,
      { ...scope, userId: account.user.id, createdBy: undefined, now },
      2,
    );
    expect(again).toMatchObject({ status: "exists" });
    if (made.status !== "made" || again.status !== "exists") {
      throw new Error("the grant was not made");
    }
    expect(again.grant.id).toBe(made.grant.id);

    await addAccountGrant(
      database,
      { owner: null, pack: null, may: "read", userId: account.user.id, createdBy: undefined, now },
      2,
    );
    expect(
      await addAccountGrant(
        database,
        {
          owner: "acme",
          pack: "handbook",
          may: "read",
          userId: account.user.id,
          createdBy: undefined,
          now,
        },
        2,
      ),
    ).toEqual({ status: "limit" });
    expect(
      await addAccountGrant(
        database,
        {
          ...scope,
          userId: "0198a1b2-0000-7000-8000-000000000001",
          createdBy: undefined,
          now,
        },
        2,
      ),
    ).toEqual({ status: "not_found" });

    expect(await findLocalAccess(database, account.user.id)).toMatchObject({
      role: "member",
      disabled: false,
    });
    expect((await findLocalAccess(database, account.user.id))?.grants).toHaveLength(2);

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
    expect(await findLocalAccess(database, "0198a1b2-0000-7000-8000-000000000001")).toBeUndefined();
  });
});

describe("a grant of the same packs", () => {
  it("is changed to allow what is asked now, and says what it allowed", async () => {
    const account = await make("grant-changed@example.test");
    const input = { userId: account.user.id, createdBy: undefined, now };
    const made = await addAccountGrant(
      database,
      { ...input, owner: "acme", pack: null, may: "read" },
      LIMIT,
    );
    const changed = await addAccountGrant(
      database,
      { ...input, owner: "acme", pack: null, may: "publish" },
      LIMIT,
    );
    expect(changed).toMatchObject({ status: "changed", was: "read", grant: { may: "publish" } });
    if (made.status !== "made" || changed.status !== "changed") {
      throw new Error("the grant was not changed");
    }
    expect(changed.grant.id).toBe(made.grant.id);
    expect(
      await addAccountGrant(database, { ...input, owner: "acme", pack: null, may: "publish" }, 1),
    ).toMatchObject({ status: "exists" });
    expect((await findLocalAccess(database, account.user.id))?.grants).toEqual([
      { owner: "acme", pack: null, may: "publish" },
    ]);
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

    await setLocalAccountDisabled(database, account.user.id, {
      disabled: true,
      now: later,
      keepSessions: false,
    });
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
    await createPackToken(database, token("0198a1b2-0000-7000-8000-000000000001", "c".repeat(64)), {
      all: LIMIT,
    });
    const orphan = await findPackToken(database, "c".repeat(64), now);
    expect(orphan?.madeBy).toBe("0198a1b2-0000-7000-8000-000000000001");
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
