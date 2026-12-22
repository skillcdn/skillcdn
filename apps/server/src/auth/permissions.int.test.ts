import type { RepoCoordinates } from "@skillcdn/core";
import { getUserCredentials, saveLogin, saveRepository, type UserRecord } from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFixtureLogin, type FixtureLogin } from "../testing/fixture-login.js";
import { CredentialsLostError, UserCredentials } from "./credentials.js";
import { Permissions } from "./permissions.js";
import { createSecrets, pkceChallenge } from "./secrets.js";

// Who may see a private repository where it is decided: what the git host is asked, how long its
// answer is believed, and that no answer is never a yes. What a visitor is told is in
// auth.int.test.ts.

let testDatabase: TestDatabase;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});

afterAll(async () => {
  await testDatabase?.drop();
});

const TTL_MS = 60_000;
const T0 = new Date("2026-03-01T12:00:00.000Z");
const SECRET: RepoCoordinates = { host: "gh", owner: "acme", repo: "secret-skills" };

function permissionsOf(login: FixtureLogin = createFixtureLogin()) {
  let now = T0;
  const clock = { now: () => now };
  const { database } = testDatabase;
  const credentials = new UserCredentials({
    database,
    login,
    secrets: createSecrets("s".repeat(32)),
    clock,
    logger: pino({ level: "silent" }),
    keepPastSessions: false,
  });
  const permissions = new Permissions({ database, login, credentials, clock, ttlMs: TTL_MS });
  let states = 0;
  /** A person of the fixture host, who signed in there. */
  const signedIn = async (person: string): Promise<UserRecord> => {
    states += 1;
    const state = `state-${states}`;
    login.authorizationUrl({
      state,
      redirectUri: "https://skills.example/auth/callback",
      codeChallenge: pkceChallenge("verifier"),
    });
    const issued = await login.exchangeCode({
      code: login.codeFor(person, state),
      redirectUri: "https://skills.example/auth/callback",
      codeVerifier: "verifier",
    });
    const user = await saveLogin(database, {
      host: "gh",
      user: await login.getUser(issued.accessToken),
      now,
    });
    await credentials.store(user.id, issued);
    return user;
  };
  return {
    login,
    permissions,
    signedIn,
    at: (milliseconds: number) => {
      now = new Date(T0.getTime() + milliseconds);
    },
  };
}

describe("whether a person can see a repository", () => {
  it("is believed for as long as it is said to be, and not at all when it is from the future", async () => {
    const { permissions, signedIn, at } = permissionsOf();
    const alice = await signedIn("alice");
    const repo = await saveRepository(
      testDatabase.database,
      SECRET,
      {
        hostRepoId: "501",
        name: "secret-skills",
        defaultBranch: "main",
        description: undefined,
        visibility: "private",
        owner: { hostAccountId: "42", login: "Acme", kind: "organization" },
      },
      T0,
    );
    expect(await permissions.readable(alice, SECRET)).toBeUndefined();
    await permissions.remember(alice, repo, true);
    for (const [passed, fresh] of [
      [0, true],
      [TTL_MS - 1, true],
      [TTL_MS, false],
      // Written by a process whose clock runs ahead of this one's.
      [-1, false],
    ] as const) {
      at(passed);
      expect((await permissions.readable(alice, SECRET))?.fresh, String(passed)).toBe(fresh);
    }

    // A no takes the place of the yes, and what one person may see is nobody else's answer.
    at(0);
    expect(await permissions.readable(await signedIn("bob"), SECRET)).toBeUndefined();
    await permissions.remember(alice, repo, false);
    expect(await permissions.readable(alice, SECRET)).toBeUndefined();
  });

  it("is one question to the git host for the requests that arrive together, and one for each person", async () => {
    const { login, permissions, signedIn } = permissionsOf();
    const [bob, carol] = [await signedIn("bob"), await signedIn("carol")];
    const answers = await Promise.all(
      [bob, bob, carol, bob].map((person) => permissions.visibleRepository(person, SECRET)),
    );
    expect(answers).toEqual([answers[0], answers[0], undefined, answers[0]]);
    expect(answers[0]).toEqual(expect.any(String));
    expect(login.calls.visibleRepository).toBe(2);
  });

  it("is never asked of the git host about a pack of the deployment's own directory", async () => {
    const { login, permissions, signedIn } = permissionsOf();
    const alice = await signedIn("alice");
    // The very name she administers at the git host, at an address that is not the host's.
    const pack: RepoCoordinates = { ...SECRET, host: "local" };
    expect(await permissions.visibleRepository(alice, pack)).toBeUndefined();
    expect(await permissions.administers(alice, pack)).toBe(false);
    expect(login.calls).toMatchObject({ visibleRepository: 0, repositoryPermission: 0 });
    expect(await permissions.administers(alice, SECRET)).toBe(true);
  });

  it("is no answer, never a no or a yes, while the git host cannot be reached", async () => {
    const { login, permissions, signedIn } = permissionsOf();
    const alice = await signedIn("alice");
    login.unreachable(true);
    for (const asked of [
      () => permissions.visibleRepository(alice, SECRET),
      () => permissions.administers(alice, SECRET),
    ]) {
      await expect(asked()).rejects.toMatchObject({ kind: "transient" });
    }
    expect(await getUserCredentials(testDatabase.database, alice.id)).toBeDefined();
  });

  it.each(["visibleRepository", "administers"] as const)(
    "ends the credential the git host refuses, whichever question finds it out: %s",
    async (question) => {
      const { login, permissions, signedIn } = permissionsOf();
      const alice = await signedIn("alice");
      login.revoke("alice");
      await expect(permissions[question](alice, SECRET)).rejects.toBeInstanceOf(
        CredentialsLostError,
      );
      expect(await getUserCredentials(testDatabase.database, alice.id)).toBeUndefined();
    },
  );

  it("remembers a name that was nothing for the person who asked, for as long as an answer", async () => {
    const { permissions, signedIn, at } = permissionsOf();
    const [alice, bob] = [await signedIn("alice"), await signedIn("bob")];
    const nothing: RepoCoordinates = { ...SECRET, repo: "nothing" };
    permissions.noteMiss(alice, nothing);
    expect(permissions.missed(alice, nothing)).toBe(true);
    expect(permissions.missed(alice, SECRET)).toBe(false);
    expect(permissions.missed(bob, nothing)).toBe(false);
    at(TTL_MS - 1);
    expect(permissions.missed(alice, nothing)).toBe(true);
    at(TTL_MS);
    expect(permissions.missed(alice, nothing)).toBe(false);
  });

  it("remembers ten thousand such names and no more, and forgets the oldest first", async () => {
    const { permissions, signedIn } = permissionsOf();
    const alice = await signedIn("alice");
    const named = (index: number): RepoCoordinates => ({ ...SECRET, repo: `nothing-${index}` });
    for (let index = 0; index < 10_000; index += 1) {
      permissions.noteMiss(alice, named(index));
    }
    // Asked about again, a name is the newest of them.
    permissions.noteMiss(alice, named(0));
    permissions.noteMiss(alice, named(10_000));
    expect([0, 1, 2, 10_000].map((index) => permissions.missed(alice, named(index)))).toEqual([
      true,
      false,
      true,
      true,
    ]);
  });
});
