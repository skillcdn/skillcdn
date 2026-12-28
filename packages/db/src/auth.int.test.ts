import type { HostRepository, IndexEntry } from "@skillcdn/core";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { drizzleOf } from "./client.js";
import {
  approveConnectRequest,
  type ConnectRequestInput,
  createAutoConnectSetup,
  createConnectRequest,
  createOAuthGrant,
  createRepoToken,
  createSession,
  type Database,
  deleteConnectRequest,
  deleteEndedSessions,
  deleteExpiredConnectRequests,
  deleteExpiredOAuth,
  deleteExpiredRepoTokens,
  deleteOAuthGrant,
  deleteRepoPermissionsOf,
  deleteRepoToken,
  deleteStaleRepoPermissions,
  deleteUnusedOAuthClients,
  deleteUserCredentials,
  endOtherSessions,
  endSession,
  endSessionOf,
  ensureSnapshot,
  expireSessions,
  findConnectRequestByCode,
  findConnectRequestBySecret,
  findOAuthAccess,
  findOAuthClient,
  findReadableRepo,
  findRepoByAlias,
  findRepoTokenAccess,
  findSession,
  findUser,
  findUserByHostAccount,
  forgetUserAccess,
  getUserCredentials,
  listIndexedRepositories,
  listOAuthGrants,
  listRepoTokens,
  listSessions,
  markRepositoryNotPublic,
  type OAuthTokenPair,
  revokeOAuthToken,
  rotateOAuthRefresh,
  saveCachedRef,
  saveLogin,
  saveOAuthClient,
  saveOAuthCode,
  saveRepoPermission,
  saveRepository,
  saveUserCredentials,
  takeApprovedConnectRequest,
  takeOAuthCode,
  touchOAuthGrant,
  touchRepoToken,
  touchSession,
} from "./index.js";
import { LOCK_KEYS } from "./locks.js";
import { oauthCodes } from "./schema.js";
import { atOnce, entry, indexCommit, NO_ID, savedRepository, unique } from "./testing/fixtures.js";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "./testing.js";

let testDatabase: TestDatabase;
let database: Database;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  database = testDatabase.database;
});

afterAll(async () => {
  await testDatabase?.drop();
});

const T0 = new Date("2026-10-01T00:00:00Z");
const minutes = (count: number) => new Date(T0.getTime() + count * 60_000);

function signedIn(login = `person-${unique()}`) {
  return saveLogin(database, {
    host: "gh",
    user: { hostAccountId: String(unique()), login, name: "A Person" },
    now: T0,
  });
}

/** A bound on the clients nobody uses that no test of this file reaches. */
const ROOMY = 1_000_000;

/** A client that registered itself at `now`, where at most `limit` that nobody uses are kept. */
function registered(
  redirectUris = ["https://client.example/callback"],
  now = T0,
  limit = ROOMY,
  clientId = `scdn_client_${unique()}`,
) {
  return saveOAuthClient(
    database,
    {
      clientId,
      source: "registration",
      name: "A client",
      uri: undefined,
      redirectUris,
      authMethod: "none",
      secretHash: undefined,
      freshUntil: undefined,
    },
    now,
    limit,
  );
}

/** Starts a session, with a token hash of its own and ten hours to live unless said. */
const startSession = (
  userId: string,
  patch: Partial<Parameters<typeof createSession>[1]> = {},
): Promise<string> =>
  createSession(database, {
    userId,
    tokenHash: `session-${unique()}`,
    expiresAt: minutes(600),
    now: T0,
    ...patch,
  });

/** A user's sessions as they are listed: every one that lives, and every past one kept. */
const listed = (userId: string, now: Date, current?: string) =>
  listSessions(database, userId, {
    now,
    current,
    pastSince: new Date(0),
    liveLimit: 100,
    pastLimit: 50,
  });

/** A private repository, which is what a permission and a token are about. */
const privateRepo = () => savedRepository(database, {}, { visibility: "private" });

/** What a person allowed a client on the consent page, as its code keeps it. */
const allowed = (userId: string, oauthClientId: string) => ({
  oauthClientId,
  userId,
  redirectUri: "https://client.example/callback",
  codeChallenge: "challenge",
  scope: "read",
  resource: "https://skills.example/gh/acme/skills",
  address: "/gh/acme/skills",
});

const pair = (expiresInMinutes = 60): OAuthTokenPair => {
  const id = unique();
  return {
    accessHash: `access-${id}`,
    accessExpiresAt: minutes(expiresInMinutes),
    refreshHash: `refresh-${id}`,
    refreshExpiresAt: minutes(expiresInMinutes * 24),
  };
};

async function granted(tokens = pair()) {
  const user = await signedIn();
  const client = await registered();
  const grantId = await createOAuthGrant(
    database,
    {
      userId: user.id,
      oauthClientId: client.id,
      address: "/gh/acme/skills",
      resource: "https://skills.example/gh/acme/skills",
      scope: "read",
    },
    tokens,
    { grantsPerUser: 100 },
  );
  return { user, client, grantId, tokens };
}

describe("people", () => {
  it("are one user per account of the git host, whatever they are called today", async () => {
    const hostAccountId = String(unique());
    const first = await saveLogin(database, {
      host: "gh",
      user: { hostAccountId, login: "old-name", name: undefined },
      now: T0,
    });
    const renamed = await saveLogin(database, {
      host: "gh",
      user: { hostAccountId, login: "new-name", name: "Their Name" },
      now: minutes(5),
    });
    expect(renamed.id).toBe(first.id);
    expect(await findUser(database, first.id)).toEqual({
      id: first.id,
      accountId: first.accountId,
      host: "gh",
      hostAccountId,
      login: "new-name",
      name: "Their Name",
    });
    expect(await findUser(database, NO_ID)).toBeUndefined();
  });

  it("is the account a repository of theirs already hangs off", async () => {
    const hostAccountId = String(unique());
    const owner = { hostAccountId, login: "writer", kind: "user" } as const;
    const repo = await savedRepository(database, {}, { owner });
    const user = await saveLogin(database, {
      host: "gh",
      user: { hostAccountId, login: "writer", name: undefined },
      now: T0,
    });
    expect(user.accountId).toBe(repo.accountId);
  });

  it("have one credential of the git host at a time, replaced as a whole", async () => {
    const user = await signedIn();
    expect(await getUserCredentials(database, user.id)).toBeUndefined();
    await saveUserCredentials(
      database,
      user.id,
      {
        accessToken: "sealed-access-1",
        accessExpiresAt: minutes(480),
        refreshToken: "sealed-refresh-1",
        refreshExpiresAt: minutes(100_000),
      },
      T0,
    );
    await saveUserCredentials(
      database,
      user.id,
      {
        accessToken: "sealed-access-2",
        accessExpiresAt: undefined,
        refreshToken: undefined,
        refreshExpiresAt: undefined,
      },
      minutes(1),
    );
    expect(await getUserCredentials(database, user.id)).toEqual({
      accessToken: "sealed-access-2",
      accessExpiresAt: undefined,
      refreshToken: undefined,
      refreshExpiresAt: undefined,
    });
    // Forgotten only while it is still the one that was found unusable.
    expect(await deleteUserCredentials(database, user.id, { accessToken: "sealed-access-1" })).toBe(
      false,
    );
    expect(await getUserCredentials(database, user.id)).toBeDefined();
    expect(await deleteUserCredentials(database, user.id, { accessToken: "sealed-access-2" })).toBe(
      true,
    );
    expect(await getUserCredentials(database, user.id)).toBeUndefined();
  });
});

describe("sessions", () => {
  const signOut = (now: Date) => ({ now, by: "sign_out", keep: true }) as const;

  it("name their user until they expire or are ended, and an ended one opens nothing again", async () => {
    const user = await signedIn("session-person");
    const id = await startSession(user.id, {
      tokenHash: "session-hash-1",
      expiresAt: minutes(60),
    });
    const found = await findSession(database, "session-hash-1", minutes(59));
    expect(found).toMatchObject({ id, user: { id: user.id, login: "session-person" } });
    expect(found?.lastSeenAt).toEqual(T0);
    expect(await findSession(database, "session-hash-1", minutes(60))).toBeUndefined();
    expect(await findSession(database, "another-hash", T0)).toBeUndefined();

    // Used again, it lives on.
    await touchSession(database, id, { now: minutes(30), expiresAt: minutes(90) });
    expect((await findSession(database, "session-hash-1", minutes(61)))?.lastSeenAt).toEqual(
      minutes(30),
    );
    expect(await endSession(database, "session-hash-1", signOut(minutes(62)))).toBe(true);
    expect(await endSession(database, "session-hash-1", signOut(minutes(63)))).toBe(false);
    expect(await findSession(database, "session-hash-1", minutes(62))).toBeUndefined();
    // It stays as a past sign-in, and a note that it was used does not bring it back.
    await touchSession(database, id, { now: minutes(64), expiresAt: minutes(200) });
    expect(await findSession(database, "session-hash-1", minutes(65))).toBeUndefined();
    const { live, past } = await listed(user.id, minutes(65));
    expect(live).toEqual([]);
    expect(past).toMatchObject([{ id, ended: { at: minutes(62), by: "sign_out" } }]);
    // The hash is free again: nothing of an ended session names a cookie.
    await startSession(user.id, { tokenHash: "session-hash-1", now: minutes(66) });
    expect((await findSession(database, "session-hash-1", minutes(67)))?.id).not.toBe(id);
  });

  it("keep what the browser said and where it was seen, and list the current one first", async () => {
    const user = await signedIn();
    const browser = {
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0",
      brands: '"Chromium";v="130", "Google Chrome";v="130"',
      mobile: false,
      platform: '"Windows"',
    };
    const seoul = { address: "203.0.113.7", country: "KR", region: "Seoul", city: "Seoul" };
    const first = await startSession(user.id, { signedInWith: "gh", browser, from: seoul });
    // A session from before any of this was kept says nothing of its browser.
    const second = await startSession(user.id, { now: minutes(5) });
    const nowhere = { address: undefined, country: undefined, region: undefined, city: undefined };
    expect((await listed(user.id, minutes(6))).live).toEqual([
      {
        id: second,
        createdAt: minutes(5),
        lastSeenAt: minutes(5),
        expiresAt: minutes(600),
        signedInWith: undefined,
        browser: {
          userAgent: undefined,
          brands: undefined,
          mobile: undefined,
          platform: undefined,
        },
        signedInFrom: nowhere,
        lastSeenFrom: nowhere,
        ended: undefined,
      },
      {
        id: first,
        createdAt: T0,
        lastSeenAt: T0,
        expiresAt: minutes(600),
        signedInWith: "gh",
        browser,
        signedInFrom: seoul,
        lastSeenFrom: seoul,
        ended: undefined,
      },
    ]);
    // The current one comes first however long ago it was used.
    expect((await listed(user.id, minutes(6), first)).live.map((session) => session.id)).toEqual([
      first,
      second,
    ]);
    // Where it was last seen moves with the note that it was used; where it signed in stays.
    const busan = { address: "198.51.100.4", country: "KR", region: undefined, city: "Busan" };
    await touchSession(database, first, { now: minutes(70), expiresAt: minutes(700), from: busan });
    expect((await listed(user.id, minutes(71))).live[0]).toMatchObject({
      id: first,
      lastSeenAt: minutes(70),
      signedInFrom: seoul,
      lastSeenFrom: busan,
    });
    expect((await listed(user.id, minutes(71))).past).toEqual([]);
    // A list is cut at its limit.
    const cut = await listSessions(database, user.id, {
      now: minutes(71),
      pastSince: undefined,
      liveLimit: 1,
      pastLimit: 50,
    });
    expect(cut.live.map((session) => session.id)).toEqual([first]);
  });

  it("are ended by their id for their owner only, and all the others at once", async () => {
    const [owner, stranger] = [await signedIn(), await signedIn()];
    const [mine, other, third] = [
      await startSession(owner.id),
      await startSession(owner.id, { now: minutes(1) }),
      await startSession(owner.id, { now: minutes(2) }),
    ];
    const theirs = await startSession(stranger.id);
    const end = (sessionId: string, now: Date) =>
      endSessionOf(database, { userId: owner.id, sessionId }, { now, by: "ended", keep: true });
    const endOthers = (now: Date) =>
      endOtherSessions(
        database,
        { userId: owner.id, exceptSessionId: mine },
        { now, by: "ended", keep: true },
      );
    // Somebody else's session, one that is no session and one that ended are the same no.
    expect(await end(theirs, minutes(3))).toBe(false);
    expect(await end(owner.id, minutes(3))).toBe(false);
    expect(await end(other, minutes(3))).toBe(true);
    expect(await end(other, minutes(4))).toBe(false);
    expect((await listed(stranger.id, minutes(5))).live.map((session) => session.id)).toEqual([
      theirs,
    ]);
    // Every other one, and never the one kept or anybody else's.
    expect(await endOthers(minutes(6))).toBe(1);
    expect(await endOthers(minutes(7))).toBe(0);
    const { live, past } = await listed(owner.id, minutes(8));
    expect(live.map((session) => session.id)).toEqual([mine]);
    // Newest first, each with when and how it ended.
    expect(past.map((session) => [session.id, session.ended])).toEqual([
      [third, { at: minutes(6), by: "ended" }],
      [other, { at: minutes(3), by: "ended" }],
    ]);
    expect((await listed(stranger.id, minutes(8))).live).toHaveLength(1);
  });

  it("end when their idle time is up, stay for the history time, and are removed after it", async () => {
    const user = await signedIn();
    const hash = `expiring-${unique()}`;
    const brief = await startSession(user.id, { tokenHash: hash, expiresAt: minutes(10) });
    const lasting = await startSession(user.id, { expiresAt: minutes(20) });
    // Past its time it is a past sign-in already, before any sweep wrote that down.
    const before = await listed(user.id, minutes(12));
    expect(before.live.map((session) => session.id)).toEqual([lasting]);
    expect(before.past).toMatchObject([{ id: brief, ended: { at: minutes(10), by: "expired" } }]);
    expect(await expireSessions(database, minutes(12), { keep: true })).toBeGreaterThanOrEqual(1);
    expect(await expireSessions(database, minutes(12), { keep: true })).toBe(0);
    const after = await listed(user.id, minutes(12));
    expect(after.live.map((session) => session.id)).toEqual([lasting]);
    expect(after.past).toMatchObject([{ id: brief, ended: { at: minutes(10), by: "expired" } }]);
    expect(await findSession(database, hash, minutes(5))).toBeUndefined();
    // Only what ended after the history began is listed, and at most so many.
    const since = (pastSince: Date | undefined, pastLimit = 50) =>
      listSessions(database, user.id, { now: minutes(30), pastSince, liveLimit: 100, pastLimit });
    expect((await since(minutes(15))).past.map((session) => session.id)).toEqual([lasting]);
    expect((await since(minutes(5))).past.map((session) => session.id)).toEqual([lasting, brief]);
    expect((await since(minutes(5), 1)).past.map((session) => session.id)).toEqual([lasting]);
    expect((await since(undefined)).past).toEqual([]);
    // A past sign-in goes once it ended longer ago than is kept; one that lives never does.
    await expireSessions(database, minutes(30), { keep: true });
    expect(await deleteEndedSessions(database, minutes(10))).toBeGreaterThanOrEqual(1);
    expect((await since(new Date(0))).past.map((session) => session.id)).toEqual([lasting]);
  });

  it("go at once where no past sign-in is kept", async () => {
    const user = await signedIn();
    const [signedOut, expired] = [`unkept-${unique()}`, `unkept-${unique()}`];
    await startSession(user.id, { tokenHash: signedOut });
    const two = await startSession(user.id);
    const three = await startSession(user.id);
    await startSession(user.id, { tokenHash: expired, expiresAt: minutes(10) });
    const gone = { now: minutes(1), by: "sign_out", keep: false } as const;
    expect(await endSession(database, signedOut, gone)).toBe(true);
    expect(await endSession(database, signedOut, gone)).toBe(false);
    expect(
      await endSessionOf(database, { userId: user.id, sessionId: two }, { ...gone, by: "ended" }),
    ).toBe(true);
    expect(await expireSessions(database, minutes(11), { keep: false })).toBeGreaterThanOrEqual(1);
    const { live, past } = await listed(user.id, minutes(12));
    expect(live.map((session) => session.id)).toEqual([three]);
    expect(past).toEqual([]);
    expect(await findSession(database, expired, minutes(5))).toBeUndefined();
  });
});

describe("clients", () => {
  it("are stored under their identifier, and a document's copy is replaced in place", async () => {
    const id = `https://client.example/${unique()}/client.json`;
    const document = {
      clientId: id,
      source: "document",
      name: "Before",
      uri: "https://client.example/",
      redirectUris: ["https://client.example/a"],
      authMethod: "none",
      secretHash: undefined,
      freshUntil: minutes(60),
    } as const;
    const replaced = {
      ...document,
      name: "After",
      uri: undefined,
      redirectUris: ["https://client.example/b"],
      freshUntil: minutes(120),
    };
    const first = await saveOAuthClient(database, document, T0, ROOMY);
    const second = await saveOAuthClient(database, replaced, minutes(61), ROOMY);
    // The row keeps its id, so what was granted before the document changed still names it.
    expect(second.id).toBe(first.id);
    expect(await findOAuthClient(database, id)).toEqual({ id: first.id, ...replaced });
    expect(await findOAuthClient(database, "scdn_client_nobody")).toBeUndefined();
  });

  it("are removed when nobody ever allowed them anything, and kept when somebody did", async () => {
    const unused = await registered();
    const { client: used } = await granted();
    const pending = await registered();
    const user = await signedIn();
    await saveOAuthCode(database, {
      ...allowed(user.id, pending.id),
      codeHash: `code-${unique()}`,
      expiresAt: minutes(1),
    });
    // Too young to be given up on.
    await deleteUnusedOAuthClients(database, new Date(T0.getTime() - 1));
    expect(await findOAuthClient(database, unused.clientId)).toBeDefined();
    expect(await deleteUnusedOAuthClients(database, minutes(1))).toBeGreaterThanOrEqual(1);
    expect(await findOAuthClient(database, unused.clientId)).toBeUndefined();
    expect(await findOAuthClient(database, used.clientId)).toBeDefined();
    expect(await findOAuthClient(database, pending.clientId)).toBeDefined();
  });

  /** Which of these clients are still stored, in their order. */
  const stored = async (...clients: readonly { readonly clientId: string }[]) =>
    Promise.all(
      clients.map(
        async ({ clientId }) => (await findOAuthClient(database, clientId)) !== undefined,
      ),
    );
  /**
   * A time later than any other client of this file was stored at, so that the clients of a
   * test are the newest of the database, in the order of `count`.
   */
  const later = (count: number) => minutes(1_000_000 + count);

  it("make room where as many are stored as nobody uses: the one stored longest ago goes", async () => {
    const add = (at: number, clientId?: string) => registered(undefined, later(at), 3, clientId);
    const [a, b, c] = [await add(1), await add(2), await add(3)];
    expect(await stored(a, b, c)).toEqual([true, true, true]);
    const d = await add(4);
    expect(await stored(a, b, c, d)).toEqual([false, true, true, true]);
    // A client stored again is the row it was: nothing is added, so nobody makes room for it,
    // and it is the newest from then on.
    expect((await add(5, b.clientId)).id).toBe(b.id);
    expect(await stored(b, c, d)).toEqual([true, true, true]);
    const e = await add(6);
    expect(await stored(b, c, d, e)).toEqual([true, false, true, true]);
    // A smaller bound is reached by the next one stored, which stays itself.
    const f = await registered(undefined, later(7), 1);
    expect(await stored(b, d, e, f)).toEqual([false, false, false, true]);
  });

  it("never make room by giving up a client somebody uses", async () => {
    // Stored before the ones nobody uses, so that by age each of these would be the first to go.
    const { client: allowedOnce } = await granted();
    const user = await signedIn();
    const withCode = await registered();
    const codeHash = `code-${unique()}`;
    await saveOAuthCode(database, {
      ...allowed(user.id, withCode.id),
      codeHash,
      expiresAt: minutes(1),
    });
    const withSetup = await registered();
    await createAutoConnectSetup(database, {
      tokenHash: `setup-${unique()}`,
      userId: user.id,
      oauthClientId: withSetup.id,
      address: "/gh/acme/skills",
      expiresAt: minutes(5),
    });
    const first = await registered(undefined, later(11), 1);
    const second = await registered(undefined, later(12), 1);
    expect(await stored(first, second)).toEqual([false, true]);
    expect(await stored(allowedOnce, withCode, withSetup)).toEqual([true, true, true]);
    // What hangs off a client goes with its row, so the code is there to be taken still.
    expect(await takeOAuthCode(database, codeHash, T0)).toBeDefined();
  });

  /** Many at once, in the order of the times they are stored at. */
  const many = Array.from({ length: 12 }, (_, at) => at);

  it("are stored without a wait while room is made for another, beside whatever else is read", async () => {
    const bound = 4;
    // Room is being made elsewhere, for as long as this transaction lasts. The registrations are
    // more than the connections the pool has left, and each is over before it: none waits for it
    // with a connection that a read would have had.
    const { added, read } = await drizzleOf(database).transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${LOCK_KEYS.oauthClients})`);
      const storing = Promise.all(many.map((at) => registered(undefined, later(100 + at), bound)));
      const read = await findOAuthClient(database, "scdn_client_nobody");
      return { added: await storing, read };
    });
    expect(read).toBeUndefined();
    // They passed the bound together, and the next one brings what is stored back to it.
    expect(await stored(...added)).toEqual(many.map(() => true));
    const next = await registered(undefined, later(200), bound);
    expect(await stored(...added, next)).toEqual([...many.map((at) => at > 8), true]);
  });

  it("are each stored when many come at once, and are as many as the bound holds after the next", async () => {
    const bound = 4;
    const added = await atOnce(database, many, (at) =>
      registered(undefined, later(300 + at), bound),
    );
    expect(new Set(added.map((client) => client.id)).size).toBe(many.length);
    const next = await registered(undefined, later(400), bound);
    expect((await stored(...added, next)).filter((kept) => kept)).toHaveLength(bound);
  });

  it("never make room by giving up one a person is allowing at that moment, nor wait for them", async () => {
    const user = await signedIn();
    // The one stored longest ago of those the bound has no room for.
    const allowing = await registered(undefined, later(500));
    const passed = await registered(undefined, later(501));
    const codeHash = `code-${unique()}`;
    const stays = await drizzleOf(database).transaction(async (tx) => {
      // The code is written and not committed: nobody else sees yet that the client is used.
      await tx
        .insert(oauthCodes)
        .values({ ...allowed(user.id, allowing.id), codeHash, expiresAt: minutes(1) });
      return registered(undefined, later(502), 1);
    });
    expect(await stored(allowing, passed, stays)).toEqual([true, false, true]);
    expect(await takeOAuthCode(database, codeHash, T0)).toBeDefined();
  });
});

describe("authorization codes", () => {
  it("are taken once, and not at all once expired", async () => {
    const code = allowed((await signedIn()).id, (await registered()).id);
    await saveOAuthCode(database, { ...code, codeHash: "code-once", expiresAt: minutes(1) });
    expect(await takeOAuthCode(database, "code-once", T0)).toEqual(code);
    expect(await takeOAuthCode(database, "code-once", T0)).toBeUndefined();

    await saveOAuthCode(database, { ...code, codeHash: "code-late", expiresAt: minutes(1) });
    expect(await takeOAuthCode(database, "code-late", minutes(1))).toBeUndefined();
    // Presenting it spent it, late as it was.
    expect(await takeOAuthCode(database, "code-late", T0)).toBeUndefined();
    expect(await takeOAuthCode(database, "code-never", T0)).toBeUndefined();
  });

  it("go two ways at once to exactly one of them", async () => {
    const code = allowed((await signedIn()).id, (await registered()).id);
    await saveOAuthCode(database, { ...code, codeHash: "code-raced", expiresAt: minutes(1) });
    const taken = await Promise.all(
      Array.from({ length: 5 }, () => takeOAuthCode(database, "code-raced", T0)),
    );
    expect(taken.filter((result) => result !== undefined)).toHaveLength(1);
  });
});

describe("grants and their tokens", () => {
  /** Presents a refresh token for the next pair, as the token endpoint does for a client. */
  const rotate = (
    refreshHash: string,
    oauthClientId: string,
    now: Date,
    next = pair(),
    keepPairs = 8,
  ) =>
    rotateOAuthRefresh(database, {
      refreshHash,
      oauthClientId,
      next,
      now,
      reuseGraceMs: 60_000,
      keepPairs,
    });

  it("answer for their access token while it lasts, at the address they are for", async () => {
    const { user, grantId, tokens } = await granted(pair(60));
    expect(await findOAuthAccess(database, tokens.accessHash, minutes(59))).toEqual({
      grantId,
      user,
      address: "/gh/acme/skills",
      scope: "read",
      expiresAt: tokens.accessExpiresAt,
      lastUsedAt: undefined,
    });
    expect(await findOAuthAccess(database, tokens.accessHash, minutes(60))).toBeUndefined();
    expect(await findOAuthAccess(database, tokens.refreshHash, T0)).toBeUndefined();
    await touchOAuthGrant(database, grantId, minutes(3));
    expect((await findOAuthAccess(database, tokens.accessHash, T0))?.lastUsedAt).toEqual(
      minutes(3),
    );
  });

  it("give the next pair for a refresh token, once, to the client it was issued to", async () => {
    const { client, grantId, tokens } = await granted();
    const stranger = await registered();
    const next = pair();
    expect(await rotate(tokens.refreshHash, stranger.id, T0)).toEqual({ status: "invalid" });
    expect(await rotate("refresh-never", client.id, T0)).toEqual({ status: "invalid" });
    expect(await rotate(tokens.refreshHash, client.id, minutes(1), next)).toEqual({
      status: "rotated",
      grant: { id: grantId, resource: "https://skills.example/gh/acme/skills", scope: "read" },
    });
    expect(await findOAuthAccess(database, next.accessHash, minutes(1))).toBeDefined();
    // The pair that came before keeps its access token until it runs out.
    expect(await findOAuthAccess(database, tokens.accessHash, minutes(1))).toBeDefined();

    // Again within the grace: a retry, which gets a pair of its own.
    const retried = pair();
    expect((await rotate(tokens.refreshHash, client.id, minutes(1.5), retried)).status).toBe(
      "rotated",
    );
    // Again after it: somebody else has the token, and the whole grant goes.
    expect(await rotate(tokens.refreshHash, client.id, minutes(3))).toEqual({ status: "reused" });
    for (const hash of [tokens.accessHash, next.accessHash, retried.accessHash]) {
      expect(await findOAuthAccess(database, hash, minutes(3))).toBeUndefined();
    }
    expect(await rotate(next.refreshHash, client.id, minutes(3))).toEqual({ status: "invalid" });
  });

  it("refuse a refresh token that has expired", async () => {
    const { client, tokens } = await granted(pair(1));
    expect(await rotate(tokens.refreshHash, client.id, minutes(24))).toEqual({ status: "invalid" });
  });

  it("hand one token to two exchanges at once without losing either", async () => {
    const { client, tokens } = await granted();
    const outcomes = await Promise.all(
      [1, 2, 3].map(() => rotate(tokens.refreshHash, client.id, minutes(1))),
    );
    expect(outcomes.map((outcome) => outcome.status)).toEqual(["rotated", "rotated", "rotated"]);
  });

  it("keep a handful of pairs each, however often a token is presented again", async () => {
    const { client, tokens } = await granted();
    const present = (refreshHash: string, next: OAuthTokenPair, at: Date) =>
      rotate(refreshHash, client.id, at, next, 4);
    // The same refresh token again and again within the grace: a pair of its own each time,
    // until the grant holds four pairs and the token presented is no longer one of them.
    const issued: OAuthTokenPair[] = [];
    const outcomes: string[] = [];
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const next = pair();
      issued.push(next);
      outcomes.push((await present(tokens.refreshHash, next, minutes(1))).status);
    }
    expect(outcomes).toEqual([
      ...Array.from({ length: 4 }, () => "rotated"),
      ...Array.from({ length: 8 }, () => "invalid"),
    ]);
    const alive: boolean[] = [];
    for (const one of [tokens, ...issued]) {
      alive.push((await findOAuthAccess(database, one.accessHash, minutes(1))) !== undefined);
    }
    // Thirteen pairs were asked for. The four issued last are all there is.
    expect(alive).toEqual([
      false,
      true,
      true,
      true,
      true,
      ...Array.from({ length: 8 }, () => false),
    ]);
    // The newest still renews, and the oldest makes room for what it gets.
    expect((await present(issued[3]?.refreshHash ?? "", pair(), minutes(2))).status).toBe(
      "rotated",
    );
    expect(
      await findOAuthAccess(database, issued[0]?.accessHash ?? "", minutes(2)),
    ).toBeUndefined();
    expect(await findOAuthAccess(database, issued[3]?.accessHash ?? "", minutes(2))).toBeDefined();
  });

  it("are bounded per user: allowing one more ends the one used longest ago", async () => {
    const user = await signedIn();
    const client = await registered();
    const grant = (address: string, tokens: OAuthTokenPair) =>
      createOAuthGrant(
        database,
        {
          userId: user.id,
          oauthClientId: client.id,
          address,
          resource: `https://skills.example${address}`,
          scope: "read",
        },
        tokens,
        { grantsPerUser: 3 },
      );
    const first = pair();
    const firstId = await grant("/gh/acme/one", first);
    const second = pair();
    await grant("/gh/acme/two", second);
    await grant("/gh/acme/three", pair());
    // The oldest is the one in use, so it is not the one that goes.
    await touchOAuthGrant(database, firstId, new Date(Date.now() + 60_000));
    await grant("/gh/acme/four", pair());

    const addresses = (await listOAuthGrants(database, user.id, T0)).map((entry) => entry.address);
    expect(addresses.sort()).toEqual(["/gh/acme/four", "/gh/acme/one", "/gh/acme/three"]);
    expect(await findOAuthAccess(database, first.accessHash, T0)).toBeDefined();
    expect(await findOAuthAccess(database, second.accessHash, T0)).toBeUndefined();
    // Somebody else's grants are their own.
    const { tokens: others } = await granted();
    await grant("/gh/acme/five", pair());
    expect(await findOAuthAccess(database, others.accessHash, T0)).toBeDefined();
  });

  it("keep to the bound of their user when several are allowed at once", async () => {
    const user = await signedIn();
    const client = await registered();
    await atOnce(database, ["one", "two", "three", "four"], (repo) =>
      createOAuthGrant(
        database,
        {
          userId: user.id,
          oauthClientId: client.id,
          address: `/gh/acme/${repo}`,
          resource: `https://skills.example/gh/acme/${repo}`,
          scope: "read",
        },
        pair(),
        { grantsPerUser: 1 },
      ),
    );
    expect(await listOAuthGrants(database, user.id, T0)).toHaveLength(1);
  });

  it("are listed for their user, newest first, and taken back by nobody else", async () => {
    const { user, client, grantId, tokens } = await granted();
    const other = await signedIn();
    expect(await listOAuthGrants(database, other.id, T0)).toEqual([]);
    const listed = await listOAuthGrants(database, user.id, T0);
    expect(listed).toEqual([
      {
        id: grantId,
        client: { name: "A client", uri: undefined },
        address: "/gh/acme/skills",
        createdAt: expect.any(Date),
        lastUsedAt: undefined,
      },
    ]);
    // Past the end of its refresh token there is nothing left to list.
    expect(await listOAuthGrants(database, user.id, tokens.refreshExpiresAt)).toEqual([]);

    expect(await deleteOAuthGrant(database, { userId: other.id, grantId })).toBe(false);
    expect(
      await revokeOAuthToken(database, {
        tokenHash: tokens.accessHash,
        oauthClientId: NO_ID,
      }),
    ).toBe(false);
    expect(await findOAuthAccess(database, tokens.accessHash, T0)).toBeDefined();
    expect(await deleteOAuthGrant(database, { userId: user.id, grantId })).toBe(true);
    expect(await findOAuthAccess(database, tokens.accessHash, T0)).toBeUndefined();
    expect(await findOAuthClient(database, client.clientId)).toBeDefined();
  });

  it("are revoked by either of their tokens, by the client that holds them", async () => {
    for (const which of ["accessHash", "refreshHash"] as const) {
      const { client, tokens } = await granted();
      expect(
        await revokeOAuthToken(database, { tokenHash: tokens[which], oauthClientId: client.id }),
      ).toBe(true);
      expect(await findOAuthAccess(database, tokens.accessHash, T0)).toBeUndefined();
      expect(
        await revokeOAuthToken(database, { tokenHash: tokens[which], oauthClientId: client.id }),
      ).toBe(false);
    }
  });

  it("go with everything else a user had when the git host stops vouching for them", async () => {
    const { user, tokens } = await granted();
    const tokenHash = `session-${unique()}`;
    const session = await startSession(user.id, { tokenHash });
    await forgetUserAccess(database, user.id, { now: minutes(1), keepSessions: true });
    expect(await findOAuthAccess(database, tokens.accessHash, T0)).toBeUndefined();
    expect(await listOAuthGrants(database, user.id, T0)).toEqual([]);
    // Their session ended with the rest, and says how.
    expect(await findSession(database, tokenHash, minutes(2))).toBeUndefined();
    const kept = await listed(user.id, minutes(2));
    expect(kept.live).toEqual([]);
    expect(kept.past).toMatchObject([{ id: session, ended: { at: minutes(1), by: "access" } }]);
    // Where no past sign-in is kept, a session goes with the rest and leaves nothing.
    const unkept = `session-${unique()}`;
    await startSession(user.id, { tokenHash: unkept, now: minutes(3) });
    await forgetUserAccess(database, user.id, { now: minutes(4), keepSessions: false });
    expect(await findSession(database, unkept, minutes(5))).toBeUndefined();
    expect((await listed(user.id, minutes(5))).past.map((past) => past.id)).toEqual([session]);
    // The user is still who they are, for the next time they sign in.
    expect(await findUser(database, user.id)).toBeDefined();
  });

  it("are removed once nothing can renew them", async () => {
    const { tokens } = await granted(pair(1));
    const removed = await deleteExpiredOAuth(database, minutes(25));
    expect(removed.grants).toBeGreaterThanOrEqual(1);
    expect(await findOAuthAccess(database, tokens.accessHash, T0)).toBeUndefined();
  });
});

describe("the permission cache", () => {
  it("keeps the host's last answer for a user and a repository, with when it was given", async () => {
    const user = await signedIn();
    const repo = await privateRepo();
    const scope = { userId: user.id, repoId: repo.repoId };
    const saidYesAt = async () =>
      (await findReadableRepo(database, { userId: user.id, alias: repo.alias }))?.checkedAt;
    expect(await saidYesAt()).toBeUndefined();
    await saveRepoPermission(database, scope, true, T0);
    expect(await saidYesAt()).toEqual(T0);
    await saveRepoPermission(database, scope, false, minutes(1));
    expect(await saidYesAt()).toBeUndefined();
    await saveRepoPermission(database, scope, true, minutes(2));
    expect(await saidYesAt()).toEqual(minutes(2));

    expect(await deleteStaleRepoPermissions(database, minutes(2))).toBe(0);
    expect(await saidYesAt()).toEqual(minutes(2));
    expect(await deleteStaleRepoPermissions(database, minutes(3))).toBeGreaterThanOrEqual(1);
    expect(await saidYesAt()).toBeUndefined();
  });
});

describe("a repository read by its name", () => {
  it("is found by the person the host let see it, and is nothing to anyone else, as a name that is nothing is", async () => {
    const [reader, refused, stranger] = [await signedIn(), await signedIn(), await signedIn()];
    const { alias, repoId, accountId } = await savedRepository(
      database,
      {},
      { visibility: "private" },
      T0,
    );
    const readable = (userId: string, patch: Partial<typeof alias> = {}) =>
      findReadableRepo(database, { userId, alias: { ...alias, ...patch } });
    await saveRepoPermission(database, { userId: reader.id, repoId }, true, minutes(1));
    await saveRepoPermission(database, { userId: refused.id, repoId }, false, minutes(1));

    expect(await readable(reader.id)).toMatchObject({
      checkedAt: minutes(1),
      repo: { id: repoId, accountId, checkedAt: T0, repository: { visibility: "private" } },
    });
    expect(await readable(refused.id)).toBeUndefined();
    expect(await readable(stranger.id)).toBeUndefined();
    expect(await readable(reader.id, { repo: "no-such-name" })).toBeUndefined();
    expect(await readable(reader.id, { host: "local" })).toBeUndefined();

    // The host says no from now on: what it said before opens nothing.
    await saveRepoPermission(database, { userId: reader.id, repoId }, false, minutes(2));
    expect(await readable(reader.id)).toBeUndefined();
  });

  it("is the repository the name means now: a yes about the one before opens no other", async () => {
    const reader = await signedIn();
    const before = await privateRepo();
    await saveRepoPermission(database, { userId: reader.id, repoId: before.repoId }, true, T0);
    const renamed = { ...before.alias, repo: "renamed" };
    const { repository } = (await findRepoByAlias(database, before.alias)) ?? {};
    if (repository === undefined) throw new Error("the repository was not saved");
    await saveRepository(database, renamed, repository, minutes(1));
    // Someone else's repository takes the name the host freed.
    await savedRepository(database, before.alias, { visibility: "private" }, minutes(2));
    const readable = (alias: typeof renamed) =>
      findReadableRepo(database, { userId: reader.id, alias });
    expect(await readable(before.alias)).toBeUndefined();
    expect((await readable(renamed))?.repo.id).toBe(before.repoId);
  });
});

describe("repository tokens", () => {
  const input = (userId: string, repoId: string, patch: { expiresAt?: Date; now?: Date } = {}) => ({
    userId,
    repoId,
    address: "/gh/acme/tokens",
    label: "The nightly job",
    tokenHash: `hash-${unique()}`,
    expiresAt: patch.expiresAt ?? minutes(60),
    now: patch.now ?? T0,
  });

  it("answer for their hash while they last, with who made them and where they are good", async () => {
    const user = await signedIn();
    const repo = await privateRepo();
    const made = input(user.id, repo.repoId);
    const record = await createRepoToken(database, made, 10);
    expect(record).toEqual({
      id: expect.any(String),
      repoId: repo.repoId,
      address: "/gh/acme/tokens",
      label: "The nightly job",
      createdAt: T0,
      expiresAt: minutes(60),
      lastUsedAt: undefined,
    });
    expect(await findRepoTokenAccess(database, made.tokenHash, minutes(59))).toEqual({
      tokenId: record?.id,
      user,
      repoId: repo.repoId,
      address: "/gh/acme/tokens",
      lastUsedAt: undefined,
    });
    expect(await findRepoTokenAccess(database, made.tokenHash, minutes(60))).toBeUndefined();
    expect(await findRepoTokenAccess(database, "another-hash", T0)).toBeUndefined();

    await touchRepoToken(database, record?.id ?? "", minutes(5));
    expect((await findRepoTokenAccess(database, made.tokenHash, minutes(6)))?.lastUsedAt).toEqual(
      minutes(5),
    );
    expect((await listRepoTokens(database, user.id, minutes(6)))[0]?.lastUsedAt).toEqual(
      minutes(5),
    );
  });

  it("are listed for their maker, newest first, and taken back by nobody else", async () => {
    const [user, other] = [await signedIn(), await signedIn()];
    const repo = await privateRepo();
    const first = await createRepoToken(database, input(user.id, repo.repoId), 10);
    const second = await createRepoToken(
      database,
      input(user.id, repo.repoId, { now: minutes(1), expiresAt: minutes(30) }),
      10,
    );
    expect((await listRepoTokens(database, user.id, minutes(2))).map((token) => token.id)).toEqual([
      second?.id,
      first?.id,
    ]);
    // One that has expired is on no list.
    expect((await listRepoTokens(database, user.id, minutes(30))).map((token) => token.id)).toEqual(
      [first?.id],
    );
    expect(await listRepoTokens(database, other.id, minutes(2))).toEqual([]);

    const tokenId = first?.id ?? "";
    expect(await deleteRepoToken(database, { userId: other.id, tokenId })).toBe(false);
    expect(await deleteRepoToken(database, { userId: user.id, tokenId })).toBe(true);
    expect(await deleteRepoToken(database, { userId: user.id, tokenId })).toBe(false);
    expect((await listRepoTokens(database, user.id, minutes(2))).map((token) => token.id)).toEqual([
      second?.id,
    ]);
  });

  it("may have no end: good whenever, never swept, and counted like any other", async () => {
    const user = await signedIn();
    const repo = await privateRepo();
    const later = minutes(60 * 24 * 400);
    const made = { ...input(user.id, repo.repoId), expiresAt: undefined };
    const record = await createRepoToken(database, made, 10);
    expect(record?.expiresAt).toBeUndefined();
    expect(await findRepoTokenAccess(database, made.tokenHash, later)).toBeDefined();
    expect((await listRepoTokens(database, user.id, later)).map((token) => token.id)).toEqual([
      record?.id,
    ]);
    await deleteExpiredRepoTokens(database, later);
    expect(await findRepoTokenAccess(database, made.tokenHash, later)).toBeDefined();
    // It counts against its maker like any other, and ends when they end it.
    expect(await createRepoToken(database, input(user.id, repo.repoId), 1)).toBeUndefined();
    expect(await deleteRepoToken(database, { userId: user.id, tokenId: record?.id ?? "" })).toBe(
      true,
    );
    expect(await findRepoTokenAccess(database, made.tokenHash, later)).toBeUndefined();
  });

  it("are bounded per user: one more than the limit is not stored, and none is ended for it", async () => {
    const user = await signedIn();
    const repo = await privateRepo();
    const short = input(user.id, repo.repoId, { expiresAt: minutes(10) });
    expect(await createRepoToken(database, short, 2)).toBeDefined();
    expect(await createRepoToken(database, input(user.id, repo.repoId), 2)).toBeDefined();
    expect(await createRepoToken(database, input(user.id, repo.repoId), 2)).toBeUndefined();
    expect(await listRepoTokens(database, user.id, minutes(1))).toHaveLength(2);
    expect(await findRepoTokenAccess(database, short.tokenHash, minutes(1))).toBeDefined();
    // One that has expired does not count against its maker, and another user's never does.
    expect(
      await createRepoToken(database, input(user.id, repo.repoId, { now: minutes(10) }), 2),
    ).toBeDefined();
    const other = await signedIn();
    expect(await createRepoToken(database, input(other.id, repo.repoId), 1)).toBeDefined();
  });

  it("keep to the bound of their maker when several are made at once", async () => {
    const user = await signedIn();
    const repo = await privateRepo();
    const made = await atOnce(database, [1, 2, 3, 4], () =>
      createRepoToken(database, input(user.id, repo.repoId), 1),
    );
    expect(made.filter((record) => record !== undefined)).toHaveLength(1);
    expect(await listRepoTokens(database, user.id, T0)).toHaveLength(1);
  });

  it("are removed once they have expired, and go with everything else their maker had", async () => {
    const user = await signedIn();
    const repo = await privateRepo();
    const brief = input(user.id, repo.repoId, { expiresAt: minutes(5) });
    const lasting = input(user.id, repo.repoId);
    await createRepoToken(database, brief, 10);
    await createRepoToken(database, lasting, 10);
    expect(await deleteExpiredRepoTokens(database, minutes(4))).toBe(0);
    expect(await deleteExpiredRepoTokens(database, minutes(5))).toBeGreaterThanOrEqual(1);
    expect(await findRepoTokenAccess(database, lasting.tokenHash, minutes(6))).toBeDefined();

    await forgetUserAccess(database, user.id, { now: minutes(6), keepSessions: true });
    expect(await findRepoTokenAccess(database, lasting.tokenHash, minutes(6))).toBeUndefined();
    expect(await listRepoTokens(database, user.id, minutes(6))).toEqual([]);
  });
});

describe("what an event of the git host ends", () => {
  it("every answer about a repository, for everyone, and nothing about any other", async () => {
    const [alice, bob] = [await signedIn(), await signedIn()];
    const [first, second, third] = [await privateRepo(), await privateRepo(), await privateRepo()];
    for (const user of [alice, bob]) {
      for (const repo of [first, second, third]) {
        await saveRepoPermission(database, { userId: user.id, repoId: repo.repoId }, true, T0);
      }
    }
    expect(await deleteRepoPermissionsOf(database, [])).toBe(0);
    expect(await deleteRepoPermissionsOf(database, [first.repoId, second.repoId])).toBe(4);
    for (const user of [alice, bob]) {
      const answer = ({ alias }: Awaited<ReturnType<typeof privateRepo>>) =>
        findReadableRepo(database, { userId: user.id, alias });
      expect(await answer(first)).toBeUndefined();
      expect(await answer(second)).toBeUndefined();
      expect(await answer(third)).toMatchObject({ checkedAt: T0 });
    }
  });

  it("finds the person an account of the host is here, when it ever signed in", async () => {
    const user = await signedIn();
    expect(
      await findUserByHostAccount(database, { host: "gh", hostAccountId: user.hostAccountId }),
    ).toEqual(user);
    expect(
      await findUserByHostAccount(database, { host: "gh", hostAccountId: "no-such-account" }),
    ).toBeUndefined();
    // An account that owns repositories and never signed in is nobody here.
    const hostAccountId = String(unique());
    const owner = { hostAccountId, login: "acme", kind: "organization" } as const;
    await savedRepository(database, {}, { owner });
    expect(await findUserByHostAccount(database, { host: "gh", hostAccountId })).toBeUndefined();
  });
});

describe("the indexed repositories of an account", () => {
  const skill = (directory: string, name: string, patch: Partial<IndexEntry> = {}) =>
    entry({
      path: `${directory}/SKILL.md`,
      kind: "skill",
      skillDir: directory,
      name,
      description: `What ${name} does.`,
      ...patch,
    });

  /** A repository with an index of its default branch, as if somebody had opened it. */
  async function indexed(
    owner: HostRepository["owner"],
    name: string,
    entries: IndexEntry[],
    options: { visibility?: "public" | "private"; status?: "ready" | "pending" } = {},
  ) {
    const hostRepoId = String(unique());
    const repo = await savedRepository(
      database,
      { owner: owner.login.toLowerCase(), repo: name },
      {
        hostRepoId,
        name,
        description: `About ${name}.`,
        visibility: options.visibility ?? "public",
        owner,
      },
    );
    const commit = `${unique()}`.padStart(40, "a");
    await saveCachedRef(database, repo, "", commit, T0);
    if (options.status === "pending") {
      await ensureSnapshot(database, repo, commit, 1, T0);
    } else {
      await indexCommit(database, repo, commit, entries);
    }
    return { repo, hostRepoId, commit };
  }

  /** What an account's page lists: its indexed repositories and the first of their skills. */
  const listedOf = (hostAccountId: string, repositories = 10, skillNames = 5) =>
    listIndexedRepositories(database, { host: "gh", hostAccountId }, { repositories, skillNames });

  it("are the public ones whose default branch holds skills, most skills first", async () => {
    const owner = { hostAccountId: String(unique()), login: "Maker", kind: "user" as const };
    const big = await indexed(owner, "toolbox", [
      skill("skills/b", "bravo"),
      skill("skills/a", "alpha"),
      skill("skills/c", "charlie"),
      // A copy that is listed nowhere is not a skill anyone can find.
      skill(".agents/a", "alpha", { searchable: false }),
      // One the manifest leaves out is known to the index and served by nothing.
      skill("drafts/d", "delta", { visible: false }),
      entry({
        path: "SKILLCDN.md",
        kind: "manifest",
        name: "The Toolbox",
        description: "Tools for the job.",
        frontMatter: {
          metadata: {},
          warnings: [],
          image: "art/cover.png",
          translations: { ko: { name: "도구 상자" } },
        },
      }),
      entry({ path: "docs/guide.md" }),
    ]);
    await indexed(owner, "one-skill", [skill("skill", "solo")]);
    await indexed(owner, "docs-only", [entry({ path: "README.md" })]);
    await indexed(owner, "hidden", [skill("s", "secret")], { visibility: "private" });
    await indexed(owner, "unfinished", [skill("s", "later")], { status: "pending" });
    // Another account's repositories are another account's.
    await indexed({ hostAccountId: String(unique()), login: "Other", kind: "user" }, "elsewhere", [
      skill("s", "theirs"),
    ]);

    const listed = await listedOf(owner.hostAccountId, 10, 2);
    expect(listed.map((repository) => repository.name)).toEqual(["toolbox", "one-skill"]);
    expect(listed[0]).toEqual({
      host: "gh",
      owner: "Maker",
      name: "toolbox",
      hostRepoId: big.hostRepoId,
      defaultBranch: "main",
      description: "About toolbox.",
      commit: big.commit,
      skillCount: 3,
      // By path, and only as many as were asked for.
      skills: ["alpha", "bravo"],
      manifest: {
        name: "The Toolbox",
        description: "Tools for the job.",
        translations: { ko: { name: "도구 상자" } },
        image: "art/cover.png",
      },
    });
    expect(listed[1]).toMatchObject({ skillCount: 1, skills: ["solo"], manifest: undefined });

    expect(await listedOf(owner.hostAccountId, 1)).toHaveLength(1);
    expect(await listedOf("1")).toEqual([]);
  });

  it("no longer include a repository the host stopped showing to everyone", async () => {
    const owner = { hostAccountId: String(unique()), login: "Keeper", kind: "user" as const };
    const kept = await indexed(owner, "kept", [skill("s", "stays")]);
    const gone = await indexed(owner, "gone", [skill("s", "leaves")]);
    const names = async () =>
      (await listedOf(owner.hostAccountId)).map((repository) => repository.name);
    expect((await names()).sort()).toEqual(["gone", "kept"]);

    // Only within its account, like every write on tenant data.
    const stranger = await indexed(
      { hostAccountId: String(unique()), login: "Stranger", kind: "user" },
      "theirs",
      [skill("s", "other")],
    );
    await markRepositoryNotPublic(
      database,
      { accountId: stranger.repo.accountId, repoId: gone.repo.repoId },
      T0,
    );
    expect((await names()).sort()).toEqual(["gone", "kept"]);
    expect(kept.repo.accountId).toBe(gone.repo.accountId);
    await markRepositoryNotPublic(database, gone.repo, T0);
    expect(await names()).toEqual(["kept"]);
    // Its index stays for whoever may still see it; what it is to them is written when they ask.
    const alias = await findRepoByAlias(database, { host: "gh", owner: "keeper", repo: "gone" });
    expect(alias?.repository.visibility).toBe("private");
  });
});

describe("connect requests", () => {
  const request = (patch: { expiresAt?: Date; now?: Date } = {}) => {
    const id = unique();
    return {
      code: `CODE-${String(id).padStart(4, "0")}`,
      secretHash: `secret-${id}`,
      address: "/gh/acme/secret",
      agent: "Claude Code on a laptop",
      expiresAt: patch.expiresAt ?? minutes(10),
      now: patch.now ?? T0,
    };
  };

  /** Stores a request where `waiting` wait at most, and `perNetwork` of one network. */
  const begin = async (input: ConnectRequestInput, waiting = 100, perNetwork = 100) =>
    createConnectRequest(database, input, { waiting, perNetwork });
  /** The request that was stored, or nothing where it was refused. */
  const made = async (input: ConnectRequestInput, waiting?: number, perNetwork?: number) => {
    const outcome = await begin(input, waiting, perNetwork);
    return outcome.status === "made" ? outcome.request : undefined;
  };

  it("are found by their code and by their secret while they last, and approved once", async () => {
    const user = await signedIn();
    const asked = request();
    const record = await made(asked);
    expect(record).toEqual({
      id: expect.any(String),
      code: asked.code,
      address: "/gh/acme/secret",
      agent: "Claude Code on a laptop",
      may: "read",
      from: { address: undefined, country: undefined, region: undefined, city: undefined },
      userAgent: undefined,
      createdAt: T0,
      expiresAt: minutes(10),
      approval: undefined,
    });
    // Where a request came from is kept with it, for the person who approves.
    const from = { address: "203.0.113.7", country: "KR", region: undefined, city: "Seoul" };
    const placed = await made({
      ...request(),
      from,
      userAgent: "skillcdn-cli/0.7.0 (node 24.1.0; linux)",
    });
    expect(placed).toMatchObject({ from, userAgent: "skillcdn-cli/0.7.0 (node 24.1.0; linux)" });
    // What a request asks to do is kept with it: reading unless it says publishing (ADR-0179).
    expect(await made({ ...request(), address: "/local/harbour", may: "publish" })).toMatchObject({
      address: "/local/harbour",
      may: "publish",
    });
    expect(await findConnectRequestByCode(database, placed?.code ?? "", minutes(1))).toEqual(
      placed,
    );
    expect(await findConnectRequestByCode(database, asked.code, minutes(9))).toEqual(record);
    expect(await findConnectRequestBySecret(database, asked.secretHash, minutes(9))).toEqual(
      record,
    );
    expect(await findConnectRequestByCode(database, asked.code, minutes(10))).toBeUndefined();
    expect(await findConnectRequestBySecret(database, "another", T0)).toBeUndefined();
    // Nothing approved is taken, and nothing expired is approved.
    expect(
      await takeApprovedConnectRequest(database, asked.secretHash, minutes(1)),
    ).toBeUndefined();
    const approval = { code: asked.code, userId: user.id, label: "The laptop", expiresInDays: 30 };
    expect(await approveConnectRequest(database, { ...approval, now: minutes(10) })).toBe(false);
    expect(await approveConnectRequest(database, { ...approval, now: minutes(1) })).toBe(true);
    expect(await approveConnectRequest(database, { ...approval, now: minutes(2) })).toBe(false);
    expect(
      (await findConnectRequestBySecret(database, asked.secretHash, minutes(2)))?.approval,
    ).toEqual({
      userId: user.id,
      label: "The laptop",
      expiresInDays: 30,
      at: minutes(1),
    });
    // Taken once, by its secret: the second taker finds nothing.
    expect(
      (await takeApprovedConnectRequest(database, asked.secretHash, minutes(3)))?.approval?.userId,
    ).toBe(user.id);
    expect(
      await takeApprovedConnectRequest(database, asked.secretHash, minutes(3)),
    ).toBeUndefined();
    expect(await findConnectRequestByCode(database, asked.code, minutes(3))).toBeUndefined();
  });

  it("repeat no code and no secret, are bounded in number, and end with their time", async () => {
    const first = request();
    expect(await made(first)).toBeDefined();
    await expect(begin({ ...request(), code: first.code })).rejects.toThrow();
    await expect(begin({ ...request(), secretHash: first.secretHash })).rejects.toThrow();
    // The bound counts what has not expired, across everyone: this file made one above already.
    const waiting = await waitingCount();
    expect(waiting).toBeGreaterThanOrEqual(1);
    expect(await begin(request(), waiting)).toEqual({ status: "full" });
    const short = request({ expiresAt: minutes(1) });
    expect(await made(short, waiting + 1)).toBeDefined();
    expect(await made(request({ now: minutes(2) }), waiting + 1)).toBeDefined();
    expect(await deleteExpiredConnectRequests(database, minutes(1))).toBeGreaterThanOrEqual(1);
    expect(await findConnectRequestByCode(database, short.code, T0)).toBeUndefined();
    const record = await findConnectRequestByCode(database, first.code, T0);
    expect(await deleteConnectRequest(database, record?.id ?? "")).toBe(true);
    expect(await deleteConnectRequest(database, record?.id ?? "")).toBe(false);
  });

  it("leave one network a share of the places, and put out nobody who waits", async () => {
    // At a time of its own, by which every other request of this file is over.
    const [at, until] = [minutes(5000), minutes(5010)];
    const from = (address: string, network: string | undefined, now = at) => ({
      ...request({ now, expiresAt: new Date(now.getTime() + 600_000) }),
      from: { address, country: undefined, region: undefined, city: undefined },
      network,
    });
    const statusOf = async (input: ConnectRequestInput, waiting = 100) =>
      (await begin(input, waiting, 2)).status;

    const first = await made(from("203.0.113.7", "203.0.113.7"), 100, 2);
    expect(await statusOf(from("203.0.113.7", "203.0.113.7"))).toBe("made");
    expect(await statusOf(from("203.0.113.7", "203.0.113.7"))).toBe("share");
    // Another address has a share of its own.
    expect(await statusOf(from("203.0.113.8", "203.0.113.8"))).toBe("made");
    // A network is every address of it, however one is written.
    const network = "2001:db8:1:2::/64";
    expect(await statusOf(from("2001:db8:1:2::1", network))).toBe("made");
    expect(await statusOf(from("2001:DB8:1:2:ffff:0:0:9%eth0", network))).toBe("made");
    expect(await statusOf(from("2001:db8:1:2:aaaa::7", network))).toBe("share");
    expect(await statusOf(from("2001:db8:1:3::1", "2001:db8:1:3::/64"))).toBe("made");
    // A request counted for no network is held to the bound on all of them alone, and so is
    // one from what the database does not read as an address: neither is anybody's share.
    for (const address of ["unknown", "unknown", "unknown"]) {
      expect(await statusOf(from(address, undefined))).toBe("made");
      expect(await statusOf(from(address, "198.51.100.1"))).toBe("made");
    }
    // A network that holds its share is told so, also where every place is taken; any other
    // is told that.
    expect(await statusOf(from("203.0.113.7", "203.0.113.7"), 1)).toBe("share");
    expect(await statusOf(from("203.0.113.9", "203.0.113.9"), 1)).toBe("full");

    // Whoever waits keeps their place, whatever came after.
    expect(await findConnectRequestByCode(database, first?.code ?? "", at)).toEqual(first);
    // A place is free again when its request has ended, and when its time is up.
    expect(await deleteConnectRequest(database, first?.id ?? "")).toBe(true);
    expect(await statusOf(from("203.0.113.7", "203.0.113.7"))).toBe("made");
    expect(await statusOf(from("203.0.113.7", "203.0.113.7"))).toBe("share");
    expect(await statusOf(from("203.0.113.7", "203.0.113.7", until))).toBe("made");
    await deleteExpiredConnectRequests(database, minutes(6000));
  });

  /**
   * How many requests have not expired at T0, which the bound is measured against: the smallest
   * bound an insert passes, less the one inserted, which is taken out again.
   */
  async function waitingCount(): Promise<number> {
    for (let probe = 0; probe < 1000; probe += 1) {
      const stored = await made(request({ now: T0 }), probe + 1);
      if (stored !== undefined) {
        await deleteConnectRequest(database, stored.id);
        return probe;
      }
    }
    throw new Error("more than a thousand requests wait");
  }
});
