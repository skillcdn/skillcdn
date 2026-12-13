import type { HostRepository } from "@skillcdn/core";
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
  saveRepository,
  setAutoConnectEnabled,
  setUpAutoConnect,
  takeAutoConnectSetup,
} from "./index.js";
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

let nextId = 9000;
const unique = () => {
  nextId += 1;
  return nextId;
};

function person() {
  return saveLogin(database, {
    host: "gh",
    user: { hostAccountId: String(unique()), login: `person-${unique()}`, name: undefined },
    now: T0,
  });
}

async function repository() {
  const name = `private-${unique()}`;
  const host: HostRepository = {
    hostRepoId: String(unique()),
    name,
    defaultBranch: "main",
    description: undefined,
    visibility: "private",
    owner: { hostAccountId: String(unique()), login: "acme", kind: "organization" },
  };
  const repo = await saveRepository(database, { host: "gh", owner: "acme", repo: name }, host, T0);
  return { repo, address: `/gh/acme/${name}` };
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
  );
}

const ISSUER = "https://identity.example/issuers/one";
const OTHER_ISSUER = "https://identity.example/issuers/two";

/** A maker's grant of a repository of its own, trusting the issuers given, turned on. */
async function grantOf(issuers: readonly string[] = [ISSUER]) {
  const maker = await person();
  const { repo, address } = await repository();
  const made = await createAutoConnectGrant(
    database,
    { userId: maker.id, repoId: repo.id, address, tenant: `tenant-${unique()}`, now: T0 },
    20,
  );
  if (made.status !== "created") {
    throw new Error("not created");
  }
  for (const issuer of issuers) {
    await addAutoConnectIssuer(
      database,
      { userId: maker.id, grantId: made.grant.id, issuer, now: T0 },
      10,
    );
  }
  await setAutoConnectEnabled(database, {
    userId: maker.id,
    grantId: made.grant.id,
    enabled: true,
    now: T0,
  });
  const grant = await findAutoConnectGrant(database, { userId: maker.id, grantId: made.grant.id });
  if (grant === undefined) {
    throw new Error("not found");
  }
  return { maker, repo, address, grant };
}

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
    const { repo, address } = await repository();
    const input = { userId: maker.id, repoId: repo.id, address, tenant: `t-${unique()}`, now: T0 };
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
      (
        await createAutoConnectGrant(
          database,
          { ...input, repoId: second.repo.id, address: second.address, tenant: `t-${unique()}` },
          2,
        )
      ).status,
    ).toBe("created");
    const third = await repository();
    expect(
      await createAutoConnectGrant(
        database,
        { ...input, repoId: third.repo.id, address: third.address, tenant: `t-${unique()}` },
        2,
      ),
    ).toEqual({ status: "limit" });
    expect((await listAutoConnectGrants(database, maker.id)).map((grant) => grant.address)).toEqual(
      [second.address, address],
    );
  });

  it("are seen, changed and removed by their maker alone", async () => {
    const { maker, grant } = await grantOf();
    const stranger = await person();
    expect(await findAutoConnectGrant(database, { userId: stranger.id, grantId: grant.id })).toBe(
      undefined,
    );
    expect(
      await setAutoConnectEnabled(database, {
        userId: stranger.id,
        grantId: grant.id,
        enabled: false,
        now: T0,
      }),
    ).toBe(false);
    expect(
      await addAutoConnectIssuer(
        database,
        { userId: stranger.id, grantId: grant.id, issuer: OTHER_ISSUER, now: T0 },
        10,
      ),
    ).toBe("not_found");
    expect(
      await removeAutoConnectIssuer(database, {
        userId: stranger.id,
        grantId: grant.id,
        issuerId: grant.issuers[0]?.id ?? "",
      }),
    ).toBe(false);
    expect(await deleteAutoConnectGrant(database, { userId: stranger.id, grantId: grant.id })).toBe(
      false,
    );
    expect(await listAutoConnectGrants(database, stranger.id)).toEqual([]);
    expect(await deleteAutoConnectGrant(database, { userId: maker.id, grantId: grant.id })).toBe(
      true,
    );
    expect(await listAutoConnectGrants(database, maker.id)).toEqual([]);
  });

  it("trust an issuer once per repository, whoever made the grant, and up to a bound", async () => {
    const made = await grantOf();
    expect(
      await addAutoConnectIssuer(
        database,
        { userId: made.maker.id, grantId: made.grant.id, issuer: ISSUER, now: T0 },
        10,
      ),
    ).toBe("exists");
    // Another maker of the same repository cannot trust it as well.
    const colleague = await person();
    const theirs = await createAutoConnectGrant(
      database,
      {
        userId: colleague.id,
        repoId: made.repo.id,
        address: made.address,
        tenant: `t-${unique()}`,
        now: T0,
      },
      20,
    );
    if (theirs.status !== "created") {
      throw new Error("not created");
    }
    expect(
      await addAutoConnectIssuer(
        database,
        { userId: colleague.id, grantId: theirs.grant.id, issuer: ISSUER, now: T0 },
        10,
      ),
    ).toBe("in_use");
    // The grant of another repository may.
    const elsewhere = await grantOf([ISSUER]);
    expect(elsewhere.grant.issuers.map((issuer) => issuer.issuer)).toEqual([ISSUER]);
    // A path makes another issuer; the bound counts them.
    expect(
      await addAutoConnectIssuer(
        database,
        { userId: made.maker.id, grantId: made.grant.id, issuer: `${ISSUER}/more`, now: T0 },
        2,
      ),
    ).toBe("added");
    expect(
      await addAutoConnectIssuer(
        database,
        { userId: made.maker.id, grantId: made.grant.id, issuer: OTHER_ISSUER, now: T0 },
        2,
      ),
    ).toBe("limit");
  });

  it("say what adding an issuer would come to, before anything is added", async () => {
    const made = await grantOf([ISSUER]);
    const standing = (userId: string, grantId: string, issuer: string, limit = 10) =>
      autoConnectIssuerStanding(database, { userId, grantId, issuer }, limit);
    expect(await standing(made.maker.id, made.grant.id, ISSUER)).toBe("exists");
    expect(await standing(made.maker.id, made.grant.id, OTHER_ISSUER)).toBe("free");
    expect(await standing(made.maker.id, made.grant.id, OTHER_ISSUER, 1)).toBe("limit");
    const colleague = await person();
    expect(await standing(colleague.id, made.grant.id, OTHER_ISSUER)).toBe("not_found");
    const theirs = await createAutoConnectGrant(
      database,
      {
        userId: colleague.id,
        repoId: made.repo.id,
        address: made.address,
        tenant: `t-${unique()}`,
        now: T0,
      },
      20,
    );
    if (theirs.status !== "created") {
      throw new Error("not created");
    }
    expect(await standing(colleague.id, theirs.grant.id, ISSUER)).toBe("in_use");
    // Nothing was added by asking.
    expect(
      (await findAutoConnectGrant(database, { userId: made.maker.id, grantId: made.grant.id }))
        ?.issuers,
    ).toHaveLength(1);

    // Express setup: another maker's issuer, and a new grant past the bound, are refused; a
    // grant the person has already is not counted again.
    const setup = (userId: string, issuer: string, limit = 20) =>
      autoConnectSetupStanding(database, { userId, repoId: made.repo.id, issuer }, limit);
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
      addAutoConnectIssuer(
        database,
        { userId: made.maker.id, grantId: made.grant.id, issuer: shared, tenant, now: T0 },
        10,
      );
    expect(await add("tenant-a")).toBe("added");
    // Added again with another, it keeps the one it has.
    expect(await add("tenant-b")).toBe("exists");
    const grant = await findAutoConnectGrant(database, {
      userId: made.maker.id,
      grantId: made.grant.id,
    });
    expect(grant?.issuers).toMatchObject([{ issuer: shared, tenant: "tenant-a" }]);
    expect(await findAutoConnectCandidates(database, { issuer: shared, limit: 2 })).toMatchObject([
      { grantId: made.grant.id, issuerTenant: "tenant-a" },
    ]);
    // Express setup sends an issuer alone, and the grant trusts it as sent.
    const outcome = await setUpAutoConnect(
      database,
      {
        userId: made.maker.id,
        repoId: made.repo.id,
        address: made.address,
        issuer: shared,
        tenant: "unused",
        now: minutes(1),
      },
      20,
    );
    expect(outcome.status).toBe("set");
    expect(outcome.status === "set" && outcome.grant.issuers[0]?.tenant).toBeUndefined();
  });

  it("say whether any grant trusts an issuer, exactly as written, on or off", async () => {
    const issuer = `https://identity.example/issuers/any-${unique()}`;
    expect(await autoConnectIssuerTrusted(database, issuer)).toBe(false);
    const made = await grantOf([issuer]);
    await setAutoConnectEnabled(database, {
      userId: made.maker.id,
      grantId: made.grant.id,
      enabled: false,
      now: T0,
    });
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
        repoId: three.repo.id,
        address: three.address,
        issuerTenant: undefined,
        tenant: three.grant.tenant,
        enabled: true,
        user: three.maker,
      },
    ]);
    expect((await findAutoConnectCandidates(database, { issuer: ISSUER, limit: 2 })).length).toBe(
      2,
    );
    expect(
      (
        await findAutoConnectCandidates(database, {
          issuer: ISSUER,
          tenant: two.grant.tenant,
          limit: 2,
        })
      ).map((candidate) => candidate.grantId),
    ).toEqual([two.grant.id]);
    expect(
      (
        await findAutoConnectCandidates(database, {
          issuer: ISSUER,
          address: one.address,
          limit: 2,
        })
      ).map((candidate) => candidate.grantId),
    ).toEqual([one.grant.id]);
    // A tenant that does not trust the issuer, and an issuer that differs in its path, are nothing.
    expect(
      await findAutoConnectCandidates(database, {
        issuer: lone,
        tenant: two.grant.tenant,
        limit: 2,
      }),
    ).toEqual([]);
    expect(await findAutoConnectCandidates(database, { issuer: `${lone}/x`, limit: 2 })).toEqual(
      [],
    );
  });
});

describe("tokens issued under auto-connect", () => {
  it("read as the maker, at the repository of the grant, and are not the maker's apps", async () => {
    const made = await grantOf();
    const { ok, accessHash } = await issued(made);
    expect(ok).toBe(true);
    const access = await findOAuthAccess(database, accessHash, minutes(1));
    expect(access).toMatchObject({
      user: made.maker,
      address: made.address,
      scope: "read",
      autoConnectRepoId: made.repo.id,
    });
    expect(await listOAuthGrants(database, made.maker.id, minutes(1))).toEqual([]);
    expect(
      (await findAutoConnectGrant(database, { userId: made.maker.id, grantId: made.grant.id }))
        ?.lastUsedAt,
    ).toEqual(T0);
    expect(await findOAuthAccess(database, accessHash, minutes(61))).toBeUndefined();
  });

  it("stand for nothing while the grant is off, and are ended with an issuer or the grant", async () => {
    const made = await grantOf([ISSUER, OTHER_ISSUER]);
    const first = await issued(made, ISSUER);
    const second = await issued(made, OTHER_ISSUER);
    await setAutoConnectEnabled(database, {
      userId: made.maker.id,
      grantId: made.grant.id,
      enabled: false,
      now: T0,
    });
    expect(await findOAuthAccess(database, first.accessHash, minutes(1))).toBeUndefined();
    expect((await issued(made, ISSUER)).ok).toBe(false);
    await setAutoConnectEnabled(database, {
      userId: made.maker.id,
      grantId: made.grant.id,
      enabled: true,
      now: T0,
    });
    expect(await findOAuthAccess(database, first.accessHash, minutes(1))).toBeDefined();

    const removed = made.grant.issuers.find((issuer) => issuer.issuer === ISSUER)?.id ?? "";
    expect(
      await removeAutoConnectIssuer(database, {
        userId: made.maker.id,
        grantId: made.grant.id,
        issuerId: removed,
      }),
    ).toBe(true);
    expect(await findOAuthAccess(database, first.accessHash, minutes(1))).toBeUndefined();
    expect(await findOAuthAccess(database, second.accessHash, minutes(1))).toBeDefined();

    await deleteAutoConnectGrant(database, { userId: made.maker.id, grantId: made.grant.id });
    expect(await findOAuthAccess(database, second.accessHash, minutes(1))).toBeUndefined();
  });

  it("neither count towards the maker's apps nor end them", async () => {
    const made = await grantOf();
    const app = await client();
    const pair = (id: number) => ({
      accessHash: `own-access-${id}`,
      accessExpiresAt: minutes(60),
      refreshHash: `own-refresh-${id}`,
      refreshExpiresAt: minutes(600),
    });
    const own = unique();
    await createOAuthGrant(
      database,
      {
        userId: made.maker.id,
        oauthClientId: app.id,
        address: made.address,
        resource: `https://skills.example${made.address}`,
        scope: "read",
      },
      pair(own),
      { grantsPerUser: 1 },
    );
    const member = await issued(made);
    const next = unique();
    await createOAuthGrant(
      database,
      {
        userId: made.maker.id,
        oauthClientId: app.id,
        address: made.address,
        resource: `https://skills.example${made.address}`,
        scope: "read",
      },
      pair(next),
      { grantsPerUser: 1 },
    );
    // The app grant before is ended by the bound; the member's token is not.
    expect(await findOAuthAccess(database, `own-access-${own}`, minutes(1))).toBeUndefined();
    expect(await findOAuthAccess(database, `own-access-${next}`, minutes(1))).toBeDefined();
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
    const { repo, address } = await repository();
    const tenant = `t-${unique()}`;
    const outcome = await setUpAutoConnect(
      database,
      { userId: maker.id, repoId: repo.id, address, issuer: ISSUER, tenant, now: T0 },
      20,
    );
    expect(outcome).toMatchObject({
      status: "set",
      grant: { address, tenant, enabled: true, issuers: [{ issuer: ISSUER }] },
    });
  });

  it("replaces the issuers a grant trusted, ending their tokens, and keeps one it trusts again", async () => {
    const made = await grantOf([ISSUER, OTHER_ISSUER]);
    await setAutoConnectEnabled(database, {
      userId: made.maker.id,
      grantId: made.grant.id,
      enabled: false,
      now: T0,
    });
    await setAutoConnectEnabled(database, {
      userId: made.maker.id,
      grantId: made.grant.id,
      enabled: true,
      now: T0,
    });
    const kept = await issued(made, ISSUER);
    const ended = await issued(made, OTHER_ISSUER);
    const outcome = await setUpAutoConnect(
      database,
      {
        userId: made.maker.id,
        repoId: made.repo.id,
        address: made.address,
        issuer: ISSUER,
        tenant: "unused",
        now: minutes(1),
      },
      20,
    );
    expect(outcome).toMatchObject({
      status: "set",
      grant: { id: made.grant.id, tenant: made.grant.tenant, issuers: [{ issuer: ISSUER }] },
    });
    expect(await findOAuthAccess(database, kept.accessHash, minutes(2))).toBeDefined();
    expect(await findOAuthAccess(database, ended.accessHash, minutes(2))).toBeUndefined();

    const third = "https://identity.example/issuers/three";
    const replaced = await setUpAutoConnect(
      database,
      {
        userId: made.maker.id,
        repoId: made.repo.id,
        address: made.address,
        issuer: third,
        tenant: "unused",
        now: minutes(2),
      },
      20,
    );
    expect(replaced).toMatchObject({ status: "set", grant: { issuers: [{ issuer: third }] } });
    expect(await findOAuthAccess(database, kept.accessHash, minutes(3))).toBeUndefined();
  });

  it("changes nothing for an issuer another maker's grant of the repository trusts", async () => {
    const made = await grantOf([ISSUER]);
    const colleague = await person();
    expect(
      await setUpAutoConnect(
        database,
        {
          userId: colleague.id,
          repoId: made.repo.id,
          address: made.address,
          issuer: ISSUER,
          tenant: `t-${unique()}`,
          now: T0,
        },
        20,
      ),
    ).toEqual({ status: "in_use" });
    expect(await listAutoConnectGrants(database, colleague.id)).toEqual([]);
  });

  it("changes nothing at the bound", async () => {
    const maker = await person();
    const { repo, address } = await repository();
    expect(
      await setUpAutoConnect(
        database,
        { userId: maker.id, repoId: repo.id, address, issuer: ISSUER, tenant: "x", now: T0 },
        0,
      ),
    ).toEqual({ status: "limit" });
  });

  it("tokens are good once, and not after their time", async () => {
    const maker = await person();
    const app = await client();
    await createAutoConnectSetup(database, {
      tokenHash: "setup-1",
      userId: maker.id,
      oauthClientId: app.id,
      address: "/gh/acme/skills",
      expiresAt: minutes(5),
    });
    expect(await takeAutoConnectSetup(database, "setup-1", minutes(1))).toEqual({
      user: maker,
      oauthClientId: app.id,
      address: "/gh/acme/skills",
    });
    expect(await takeAutoConnectSetup(database, "setup-1", minutes(1))).toBeUndefined();
    await createAutoConnectSetup(database, {
      tokenHash: "setup-2",
      userId: maker.id,
      oauthClientId: app.id,
      address: "/gh/acme/skills",
      expiresAt: minutes(5),
    });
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
    await createAutoConnectSetup(database, {
      tokenHash: `setup-${unique()}`,
      userId: maker.id,
      oauthClientId: app.id,
      address: "/gh/acme/skills",
      expiresAt: minutes(1),
    });
    const removed = await deleteExpiredAutoConnect(database, minutes(3));
    expect(removed.assertions).toBeGreaterThanOrEqual(1);
    expect(removed.setups).toBeGreaterThanOrEqual(1);
    expect(await noteAssertion(database, { key, expiresAt: minutes(5) })).toBe(true);
  });
});
