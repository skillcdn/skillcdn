import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addAutoConnectIssuer,
  autoConnectIssuerStanding,
  autoConnectIssuerTrusted,
  autoConnectSetupStanding,
  createAutoConnectGrant,
  createAutoConnectSetup,
  createOAuthGrant,
  type Database,
  deleteAutoConnectGrant,
  deleteExpiredAutoConnect,
  deleteExpiredOAuth,
  findAutoConnectCandidates,
  findAutoConnectGrant,
  findOAuthAccess,
  forgetUserAccess,
  issueAutoConnectAccess,
  listAutoConnectGrants,
  listOAuthGrants,
  noteAssertion,
  removeAutoConnectIssuer,
  saveLogin,
  saveOAuthClient,
  setAutoConnectEnabled,
  setUpAutoConnect,
  takeAutoConnectSetup,
} from "./index.js";
import { autoConnectIssuers } from "./schema.js";
import { atOnce, overlapping, savedRepository, unique } from "./testing/fixtures.js";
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

const T0 = new Date("2026-12-01T00:00:00Z");
const minutes = (count: number) => new Date(T0.getTime() + count * 60_000);

function person() {
  return saveLogin(database, {
    host: "gh",
    user: { hostAccountId: String(unique()), login: `person-${unique()}`, name: undefined },
    now: T0,
  });
}

/** A private repository, and the address its grants are for. */
async function repository() {
  const name = `private-${unique()}`;
  const { repoId } = await savedRepository(
    database,
    { owner: "acme", repo: name },
    { name, visibility: "private" },
  );
  return { repoId, address: `/gh/acme/${name}` };
}

function client() {
  return saveOAuthClient(
    database,
    {
      clientId: `https://client-${unique()}.example/metadata.json`,
      source: "document",
      name: "An app",
      uri: undefined,
      redirectUris: ["https://client.example/callback"],
      authMethod: "none",
      secretHash: undefined,
      freshUntil: minutes(60),
    },
    T0,
    // A bound on the clients nobody uses that no test of this file reaches.
    1_000_000,
  );
}

const ISSUER = "https://identity.example/issuers/one";
const OTHER_ISSUER = "https://identity.example/issuers/two";

/** A grant of a repository for a maker, as it is before anything is turned on or trusted. */
async function createdGrant(userId: string, place: { repoId: string; address: string }) {
  const { repoId, address } = place;
  const made = await createAutoConnectGrant(
    database,
    { userId, repoId, address, tenant: `tenant-${unique()}`, now: T0 },
    20,
  );
  if (made.status !== "created") {
    throw new Error("not created");
  }
  return { userId, grantId: made.grant.id };
}

/** One maker's grant, which is how every change of it is asked for. */
type Own = Awaited<ReturnType<typeof createdGrant>>;

const trust = (own: Own, issuer: string, limit = 10) =>
  addAutoConnectIssuer(database, { ...own, issuer, now: T0 }, limit);

const turn = (own: Own, enabled: boolean) =>
  setAutoConnectEnabled(database, { ...own, enabled, now: T0 });

/** A maker's grant of a repository of its own, trusting the issuers given, turned on. */
async function grantOf(issuers: readonly string[] = [ISSUER]) {
  const maker = await person();
  const { repoId, address } = await repository();
  const own = await createdGrant(maker.id, { repoId, address });
  for (const issuer of issuers) {
    await trust(own, issuer);
  }
  await turn(own, true);
  const grant = await findAutoConnectGrant(database, own);
  if (grant === undefined) {
    throw new Error("not found");
  }
  return { maker, repoId, address, own, grant };
}

/** Express setup of a repository, as the page a person confirms it on asks for it. */
const setUp = (
  userId: string,
  { repoId, address }: { repoId: string; address: string },
  issuer: string,
  { tenant = "unused", now = T0, limit = 20 } = {},
) => setUpAutoConnect(database, { userId, repoId, address, issuer, tenant, now }, limit);

/** Stores the hash of an express setup token of a person and an app, good until `expiresAt`. */
const setupToken = (tokenHash: string, userId: string, oauthClientId: string, expiresAt: Date) =>
  createAutoConnectSetup(database, {
    tokenHash,
    userId,
    oauthClientId,
    address: "/gh/acme/skills",
    expiresAt,
  });

/** Issues an access token for an assertion under the grant's issuer, as the token endpoint would. */
async function issued(
  made: Awaited<ReturnType<typeof grantOf>>,
  issuer = ISSUER,
  expiresAt = minutes(60),
) {
  const app = await client();
  const issuerId = made.grant.issuers.find((entry) => entry.issuer === issuer)?.id ?? "";
  const accessHash = `access-${unique()}`;
  const ok = await issueAutoConnectAccess(database, {
    userId: made.maker.id,
    oauthClientId: app.id,
    autoConnectIssuerId: issuerId,
    address: made.address,
    resource: `https://skills.example${made.address}`,
    scope: "read",
    accessHash,
    accessExpiresAt: expiresAt,
    now: T0,
  });
  return { ok, accessHash, app };
}

describe("auto-connect grants", () => {
  it("are one per maker and repository, turned off until the maker says, and bounded", async () => {
    const maker = await person();
    const { repoId, address } = await repository();
    const input = { userId: maker.id, repoId, address, tenant: `t-${unique()}`, now: T0 };
    const first = await createAutoConnectGrant(database, input, 2);
    expect(first.status).toBe("created");
    if (first.status !== "created") {
      return;
    }
    expect(first.grant).toMatchObject({ address, enabled: false, issuers: [] });
    const again = await createAutoConnectGrant(database, { ...input, tenant: `t-${unique()}` }, 2);
    expect(again).toEqual({ status: "exists", grant: first.grant });
    const second = await repository();
    expect(
      (await createAutoConnectGrant(database, { ...input, ...second, tenant: `t-${unique()}` }, 2))
        .status,
    ).toBe("created");
    const third = await repository();
    expect(
      await createAutoConnectGrant(database, { ...input, ...third, tenant: `t-${unique()}` }, 2),
    ).toEqual({ status: "limit" });
    expect((await listAutoConnectGrants(database, maker.id)).map((grant) => grant.address)).toEqual(
      [second.address, address],
    );
  });

  it("are seen, changed and removed by their maker alone", async () => {
    const { maker, own, grant } = await grantOf();
    const stranger = await person();
    const theirs = { ...own, userId: stranger.id };
    const issuerId = grant.issuers[0]?.id ?? "";
    expect(await findAutoConnectGrant(database, theirs)).toBeUndefined();
    expect(await turn(theirs, false)).toBe(false);
    expect(await trust(theirs, OTHER_ISSUER)).toBe("not_found");
    expect(await removeAutoConnectIssuer(database, { ...theirs, issuerId })).toBe(false);
    expect(await deleteAutoConnectGrant(database, theirs)).toBe(false);
    expect(await listAutoConnectGrants(database, stranger.id)).toEqual([]);
    expect(await deleteAutoConnectGrant(database, own)).toBe(true);
    expect(await listAutoConnectGrants(database, maker.id)).toEqual([]);
  });

  it("trust an issuer once per repository, whoever made the grant, and up to a bound", async () => {
    const made = await grantOf();
    expect(await trust(made.own, ISSUER)).toBe("exists");
    // Another maker of the same repository cannot trust it as well.
    const theirs = await createdGrant((await person()).id, made);
    expect(await trust(theirs, ISSUER)).toBe("in_use");
    // The grant of another repository may.
    const elsewhere = await grantOf([ISSUER]);
    expect(elsewhere.grant.issuers.map((issuer) => issuer.issuer)).toEqual([ISSUER]);
    // A path makes another issuer; the bound counts them.
    expect(await trust(made.own, `${ISSUER}/more`, 2)).toBe("added");
    expect(await trust(made.own, OTHER_ISSUER, 2)).toBe("limit");
  });

  it("say what adding an issuer would come to, before anything is added", async () => {
    const made = await grantOf([ISSUER]);
    const standing = (own: Own, issuer: string, limit = 10) =>
      autoConnectIssuerStanding(database, { ...own, issuer }, limit);
    expect(await standing(made.own, ISSUER)).toBe("exists");
    expect(await standing(made.own, OTHER_ISSUER)).toBe("free");
    expect(await standing(made.own, OTHER_ISSUER, 1)).toBe("limit");
    const colleague = await person();
    expect(await standing({ ...made.own, userId: colleague.id }, OTHER_ISSUER)).toBe("not_found");
    expect(await standing(await createdGrant(colleague.id, made), ISSUER)).toBe("in_use");
    // Nothing was added by asking.
    expect((await findAutoConnectGrant(database, made.own))?.issuers).toHaveLength(1);

    // Express setup: another maker's issuer, and a new grant past the bound, are refused; a
    // grant the person has already is not counted again.
    const setup = (userId: string, issuer: string, limit = 20) =>
      autoConnectSetupStanding(database, { userId, repoId: made.repoId, issuer }, limit);
    expect(await setup(colleague.id, ISSUER)).toBe("in_use");
    expect(await setup(made.maker.id, ISSUER)).toBe("free");
    expect(await setup(made.maker.id, OTHER_ISSUER, 1)).toBe("free");
    const newcomer = await person();
    expect(await setup(newcomer.id, OTHER_ISSUER, 0)).toBe("limit");
    expect(await setup(newcomer.id, OTHER_ISSUER)).toBe("free");
  });

  it("keep the tenant of its issuer an issuer is trusted for, which express setup clears", async () => {
    const made = await grantOf([]);
    const shared = `https://identity.example/shared-${unique()}`;
    const add = (tenant: string) =>
      addAutoConnectIssuer(database, { ...made.own, issuer: shared, tenant, now: T0 }, 10);
    expect(await add("tenant-a")).toBe("added");
    // Added again with another, it keeps the one it has.
    expect(await add("tenant-b")).toBe("exists");
    const grant = await findAutoConnectGrant(database, made.own);
    expect(grant?.issuers).toMatchObject([{ issuer: shared, tenant: "tenant-a" }]);
    expect(await findAutoConnectCandidates(database, { issuer: shared, limit: 2 })).toMatchObject([
      { grantId: made.grant.id, issuerTenant: "tenant-a" },
    ]);
    // Express setup sends an issuer alone, and the grant trusts it as sent.
    const outcome = await setUp(made.maker.id, made, shared, { now: minutes(1) });
    expect(outcome.status).toBe("set");
    expect(outcome.status === "set" && outcome.grant.issuers[0]?.tenant).toBeUndefined();
  });

  it("say whether any grant trusts an issuer, exactly as written, on or off", async () => {
    const issuer = `https://identity.example/issuers/any-${unique()}`;
    expect(await autoConnectIssuerTrusted(database, issuer)).toBe(false);
    const made = await grantOf([issuer]);
    await turn(made.own, false);
    expect(await autoConnectIssuerTrusted(database, issuer)).toBe(true);
    expect(await autoConnectIssuerTrusted(database, `${issuer}/`)).toBe(false);
  });

  it("are found by the issuer an assertion names, its tenant, and its repository", async () => {
    const one = await grantOf([ISSUER]);
    const two = await grantOf([ISSUER]);
    const lone = `https://identity.example/issuers/lone-${unique()}`;
    const three = await grantOf([lone]);
    const byIssuer = await findAutoConnectCandidates(database, { issuer: lone, limit: 2 });
    expect(byIssuer).toEqual([
      {
        grantId: three.grant.id,
        issuerId: three.grant.issuers[0]?.id,
        issuer: lone,
        repoId: three.repoId,
        address: three.address,
        issuerTenant: undefined,
        tenant: three.grant.tenant,
        enabled: true,
        user: three.maker,
      },
    ]);
    const found = async (query: { issuer: string; tenant?: string; address?: string }) =>
      (await findAutoConnectCandidates(database, { ...query, limit: 2 })).map(
        (candidate) => candidate.grantId,
      );
    expect(await found({ issuer: ISSUER })).toHaveLength(2);
    expect(await found({ issuer: ISSUER, tenant: two.grant.tenant })).toEqual([two.grant.id]);
    expect(await found({ issuer: ISSUER, address: one.address })).toEqual([one.grant.id]);
    // A tenant that does not trust the issuer, and an issuer that differs in its path, are nothing.
    expect(await found({ issuer: lone, tenant: two.grant.tenant })).toEqual([]);
    expect(await found({ issuer: `${lone}/x` })).toEqual([]);
  });
});

describe("auto-connect changed twice at once", () => {
  it("holds the bound of a maker's grants, and of a grant's issuers", async () => {
    const maker = await person();
    const places = await Promise.all(Array.from({ length: 4 }, () => repository()));
    const created = await atOnce(database, places, (place) =>
      createAutoConnectGrant(
        database,
        { userId: maker.id, ...place, tenant: `t-${unique()}`, now: T0 },
        1,
      ),
    );
    expect(created.map((outcome) => outcome.status).sort()).toEqual([
      "created",
      "limit",
      "limit",
      "limit",
    ]);
    const { own } = await grantOf([]);
    const added = await atOnce(database, [1, 2, 3, 4], (at) => trust(own, `${ISSUER}/${at}`, 1));
    expect(added.sort()).toEqual(["added", "limit", "limit", "limit"]);
  });

  it("gives an issuer to the maker who came first, and changes nothing for the other", async () => {
    const theirs = await grantOf([]);
    const { repoId, address } = theirs;
    /** What the first of two makers has written of the issuer when the second asks for it. */
    const takes = (issuer: string) => (tx: Parameters<Parameters<typeof overlapping>[1]>[0]) =>
      tx.insert(autoConnectIssuers).values({ grantId: theirs.grant.id, repoId, issuer });
    const own = await createdGrant((await person()).id, { repoId, address });
    await trust(own, `${ISSUER}/kept`);

    const [added, setUpAgain, setUpAnew] = ["added", "again", "anew"].map(
      (name) => `${ISSUER}/${name}`,
    ) as [string, string, string];
    expect(await overlapping(database, takes(added), () => trust(own, added))).toBe("in_use");
    // Express setup would have turned the grant on and taken every other issuer from it.
    expect(
      await overlapping(database, takes(setUpAgain), () =>
        setUp(own.userId, { repoId, address }, setUpAgain),
      ),
    ).toEqual({ status: "in_use" });
    expect(await findAutoConnectGrant(database, own)).toMatchObject({
      enabled: false,
      issuers: [{ issuer: `${ISSUER}/kept` }],
    });
    const newcomer = await person();
    expect(
      await overlapping(database, takes(setUpAnew), () =>
        setUp(newcomer.id, { repoId, address }, setUpAnew),
      ),
    ).toEqual({ status: "in_use" });
    expect(await listAutoConnectGrants(database, newcomer.id)).toEqual([]);
  });
});

describe("tokens issued under auto-connect", () => {
  it("are issued for the maker of the grant alone", async () => {
    const made = await grantOf();
    const stranger = await person();
    expect((await issued({ ...made, maker: stranger })).ok).toBe(false);
    expect((await issued(made)).ok).toBe(true);
  });

  it("read as the maker, at the repository of the grant, and are not the maker's apps", async () => {
    const made = await grantOf();
    const { ok, accessHash } = await issued(made);
    expect(ok).toBe(true);
    const access = await findOAuthAccess(database, accessHash, minutes(1));
    expect(access).toMatchObject({
      user: made.maker,
      address: made.address,
      scope: "read",
      autoConnectRepoId: made.repoId,
    });
    expect(await listOAuthGrants(database, made.maker.id, minutes(1))).toEqual([]);
    expect((await findAutoConnectGrant(database, made.own))?.lastUsedAt).toEqual(T0);
    expect(await findOAuthAccess(database, accessHash, minutes(61))).toBeUndefined();
  });

  it("stand for nothing while the grant is off, and are ended with an issuer or the grant", async () => {
    const made = await grantOf([ISSUER, OTHER_ISSUER]);
    const first = await issued(made, ISSUER);
    const second = await issued(made, OTHER_ISSUER);
    await turn(made.own, false);
    expect(await findOAuthAccess(database, first.accessHash, minutes(1))).toBeUndefined();
    expect((await issued(made, ISSUER)).ok).toBe(false);
    await turn(made.own, true);
    expect(await findOAuthAccess(database, first.accessHash, minutes(1))).toBeDefined();

    const issuerId = made.grant.issuers.find((issuer) => issuer.issuer === ISSUER)?.id ?? "";
    expect(await removeAutoConnectIssuer(database, { ...made.own, issuerId })).toBe(true);
    expect(await findOAuthAccess(database, first.accessHash, minutes(1))).toBeUndefined();
    expect(await findOAuthAccess(database, second.accessHash, minutes(1))).toBeDefined();

    await deleteAutoConnectGrant(database, made.own);
    expect(await findOAuthAccess(database, second.accessHash, minutes(1))).toBeUndefined();
  });

  it("neither count towards the maker's apps nor end them", async () => {
    const made = await grantOf();
    const app = await client();
    /** Allows the app on the consent page, where one grant is all a person may have. */
    const allow = async () => {
      const id = unique();
      await createOAuthGrant(
        database,
        {
          userId: made.maker.id,
          oauthClientId: app.id,
          address: made.address,
          resource: `https://skills.example${made.address}`,
          scope: "read",
        },
        {
          accessHash: `own-access-${id}`,
          accessExpiresAt: minutes(60),
          refreshHash: `own-refresh-${id}`,
          refreshExpiresAt: minutes(600),
        },
        { grantsPerUser: 1 },
      );
      return `own-access-${id}`;
    };
    const before = await allow();
    const member = await issued(made);
    const next = await allow();
    // The app grant before is ended by the bound; the member's token is not.
    expect(await findOAuthAccess(database, before, minutes(1))).toBeUndefined();
    expect(await findOAuthAccess(database, next, minutes(1))).toBeDefined();
    expect(await findOAuthAccess(database, member.accessHash, minutes(1))).toBeDefined();
  });

  it("end with their access token, and go with the maker", async () => {
    const made = await grantOf();
    const short = await issued(made, ISSUER, minutes(5));
    const long = await issued(made, ISSUER, minutes(600));
    const removed = await deleteExpiredOAuth(database, minutes(10));
    expect(removed.grants).toBeGreaterThanOrEqual(1);
    expect(await findOAuthAccess(database, short.accessHash, minutes(1))).toBeUndefined();
    expect(await findOAuthAccess(database, long.accessHash, minutes(11))).toBeDefined();
    await forgetUserAccess(database, made.maker.id, { now: minutes(11), keepSessions: true });
    expect(await findOAuthAccess(database, long.accessHash, minutes(11))).toBeUndefined();
    expect(await listAutoConnectGrants(database, made.maker.id)).toEqual([]);
  });
});

describe("express setup", () => {
  it("makes a grant that trusts the issuer alone, turned on", async () => {
    const maker = await person();
    const place = await repository();
    const tenant = `t-${unique()}`;
    expect(await setUp(maker.id, place, ISSUER, { tenant })).toMatchObject({
      status: "set",
      grant: { address: place.address, tenant, enabled: true, issuers: [{ issuer: ISSUER }] },
    });
  });

  it("replaces the issuers a grant trusted, ending their tokens, and keeps one it trusts again", async () => {
    const made = await grantOf([ISSUER, OTHER_ISSUER]);
    const kept = await issued(made, ISSUER);
    const ended = await issued(made, OTHER_ISSUER);
    const outcome = await setUp(made.maker.id, made, ISSUER, { now: minutes(1) });
    expect(outcome).toMatchObject({
      status: "set",
      grant: { id: made.grant.id, tenant: made.grant.tenant, issuers: [{ issuer: ISSUER }] },
    });
    expect(await findOAuthAccess(database, kept.accessHash, minutes(2))).toBeDefined();
    expect(await findOAuthAccess(database, ended.accessHash, minutes(2))).toBeUndefined();

    const third = "https://identity.example/issuers/three";
    const replaced = await setUp(made.maker.id, made, third, { now: minutes(2) });
    expect(replaced).toMatchObject({ status: "set", grant: { issuers: [{ issuer: third }] } });
    expect(await findOAuthAccess(database, kept.accessHash, minutes(3))).toBeUndefined();
  });

  it("changes nothing for an issuer another maker's grant of the repository trusts", async () => {
    const made = await grantOf([ISSUER]);
    const colleague = await person();
    expect(await setUp(colleague.id, made, ISSUER)).toEqual({ status: "in_use" });
    expect(await listAutoConnectGrants(database, colleague.id)).toEqual([]);
  });

  it("changes nothing at the bound", async () => {
    const maker = await person();
    expect(await setUp(maker.id, await repository(), ISSUER, { limit: 0 })).toEqual({
      status: "limit",
    });
  });

  it("tokens are good once, and not after their time", async () => {
    const maker = await person();
    const app = await client();
    await setupToken("setup-1", maker.id, app.id, minutes(5));
    expect(await takeAutoConnectSetup(database, "setup-1", minutes(1))).toEqual({
      user: maker,
      oauthClientId: app.id,
      address: "/gh/acme/skills",
    });
    expect(await takeAutoConnectSetup(database, "setup-1", minutes(1))).toBeUndefined();
    await setupToken("setup-2", maker.id, app.id, minutes(5));
    expect(await takeAutoConnectSetup(database, "setup-2", minutes(5))).toBeUndefined();
  });
});

describe("assertions", () => {
  it("are accepted once, and forgotten when their time is up", async () => {
    const key = `assertion-${unique()}`;
    expect(await noteAssertion(database, { key, expiresAt: minutes(2) })).toBe(true);
    expect(await noteAssertion(database, { key, expiresAt: minutes(2) })).toBe(false);
    const maker = await person();
    const app = await client();
    await setupToken(`setup-${unique()}`, maker.id, app.id, minutes(1));
    const removed = await deleteExpiredAutoConnect(database, minutes(3));
    expect(removed.assertions).toBeGreaterThanOrEqual(1);
    expect(removed.setups).toBeGreaterThanOrEqual(1);
    expect(await noteAssertion(database, { key, expiresAt: minutes(5) })).toBe(true);
  });
});
