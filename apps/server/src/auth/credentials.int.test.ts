import { type Clock, GitHostError, type HostCredentials } from "@skillcdn/core";
import {
  createSession,
  findSession,
  getUserCredentials,
  saveLogin,
  saveUserCredentials,
} from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createFixtureLogin } from "../testing/fixture-login.js";
import { CredentialsLostError, UserCredentials } from "./credentials.js";
import { createSecrets } from "./secrets.js";

// The git host's credential of a person where it is kept and renewed: when it is used, who
// renews it, and what is an end and what is only a host that did not answer. What a person sees
// of it is in auth.int.test.ts.

let testDatabase: TestDatabase;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});

afterAll(async () => {
  await testDatabase?.drop();
});

const T0 = new Date("2026-03-01T12:00:00.000Z");
const HOUR_MS = 3_600_000;
const at = (milliseconds: number) => new Date(T0.getTime() + milliseconds);

/** What the host issues: a token that ends in an hour, renewed for a day. */
const issued = (name: string, patch: Partial<HostCredentials> = {}): HostCredentials => ({
  accessToken: `access-${name}`,
  accessExpiresAt: at(HOUR_MS),
  refreshToken: `refresh-${name}`,
  refreshExpiresAt: at(24 * HOUR_MS),
  ...patch,
});

/** One process's credentials, by a clock that stands, over a host that renews as it is told. */
function processOf(
  refresh: (refreshToken: string) => Promise<HostCredentials>,
  options: { readonly now?: Date; readonly secret?: string } = {},
) {
  const asked: string[] = [];
  const clock: Clock = { now: () => options.now ?? T0 };
  const credentials = new UserCredentials({
    database: testDatabase.database,
    login: {
      ...createFixtureLogin(),
      refresh: (refreshToken) => {
        asked.push(refreshToken);
        return refresh(refreshToken);
      },
    },
    secrets: createSecrets(options.secret ?? "s".repeat(32)),
    clock,
    logger: pino({ level: "silent" }),
    keepPastSessions: false,
  });
  return { credentials, asked };
}

const refuses = async (): Promise<HostCredentials> => {
  throw new GitHostError("unauthorized", "the git host refused the token request");
};
const isNotAsked = async (): Promise<HostCredentials> => {
  throw new Error("the git host is not asked here");
};

let people = 0;

/** Somebody who signed in just now, with a session, and whether they still have it. */
async function signedIn(credential: HostCredentials) {
  people += 1;
  const { database } = testDatabase;
  const login = `person-${people}`;
  const user = await saveLogin(database, {
    host: "gh",
    user: { hostAccountId: String(7000 + people), login, name: undefined },
    now: T0,
  });
  await processOf(isNotAsked).credentials.store(user.id, credential);
  const tokenHash = `session-of-${login}`;
  await createSession(database, {
    userId: user.id,
    tokenHash,
    expiresAt: at(48 * HOUR_MS),
    now: T0,
  });
  return {
    id: user.id,
    stands: async () => ({
      credential: (await getUserCredentials(database, user.id)) !== undefined,
      session: (await findSession(database, tokenHash, T0)) !== undefined,
    }),
  };
}

const STANDS = { credential: true, session: true };
const GONE = { credential: false, session: false };

describe("the git host's credential of a person", () => {
  it("is used until a minute before it ends, and renewed from then on", async () => {
    const person = await signedIn(issued("first"));
    const before = processOf(isNotAsked, { now: at(HOUR_MS - 60_001) });
    expect(await before.credentials.accessToken(person.id)).toBe("access-first");

    const renewed = issued("second", { accessExpiresAt: at(9 * HOUR_MS) });
    const after = processOf(async () => renewed, { now: at(HOUR_MS - 60_000) });
    expect(await after.credentials.accessToken(person.id)).toBe("access-second");
    // The host's answer is what is kept: nobody asks for it a second time.
    expect(await after.credentials.accessToken(person.id)).toBe("access-second");
    expect(after.asked).toEqual(["refresh-first"]);
  });

  it("is renewed once for the requests that find it ended together", async () => {
    const person = await signedIn(issued("shared"));
    let answer: (renewed: HostCredentials) => void = () => {};
    const { credentials, asked } = processOf(() => new Promise((resolve) => (answer = resolve)), {
      now: at(2 * HOUR_MS),
    });
    const together = [1, 2, 3].map(() => credentials.accessToken(person.id));
    // The host answers once each of them has read what is stored and found it ended.
    await vi.waitFor(() => expect(asked).not.toEqual([]));
    await Promise.all(together.map(() => getUserCredentials(testDatabase.database, person.id)));
    expect(asked).toHaveLength(1);
    answer(issued("anew", { accessExpiresAt: at(9 * HOUR_MS) }));
    expect(await Promise.all(together)).toEqual(["access-anew", "access-anew", "access-anew"]);
  });

  it("is the one another process renewed a moment before, not lost to it", async () => {
    const person = await signedIn(issued("raced"));
    const now = at(2 * HOUR_MS);
    const winner = processOf(async () => issued("won", { accessExpiresAt: at(9 * HOUR_MS) }), {
      now,
    });
    // A refresh token is good once, and the other process used it while this one was asking.
    const loser = processOf(
      async () => {
        await winner.credentials.accessToken(person.id);
        return refuses();
      },
      { now },
    );
    expect(await loser.credentials.accessToken(person.id)).toBe("access-won");
    expect(await person.stands()).toEqual(STANDS);
  });

  it("stands when the host cannot be asked to renew it, and is renewed once it can", async () => {
    const person = await signedIn(issued("patient"));
    let down = true;
    const { credentials } = processOf(
      async () => {
        if (down) {
          throw new GitHostError("transient", "the git host could not be reached");
        }
        return issued("later", { accessExpiresAt: at(9 * HOUR_MS) });
      },
      { now: at(2 * HOUR_MS) },
    );
    await expect(credentials.accessToken(person.id)).rejects.toMatchObject({ kind: "transient" });
    expect(await person.stands()).toEqual(STANDS);
    down = false;
    expect(await credentials.accessToken(person.id)).toBe("access-later");
  });

  it("is lost, with the sessions that stood on it, when the host refuses to renew it", async () => {
    const person = await signedIn(issued("refused"));
    const { credentials, asked } = processOf(refuses, { now: at(2 * HOUR_MS) });
    await expect(credentials.accessToken(person.id)).rejects.toBeInstanceOf(CredentialsLostError);
    expect(asked).toEqual(["refresh-refused"]);
    expect(await person.stands()).toEqual(GONE);
    // There is nothing left to ask with, and nobody is asked.
    await expect(credentials.accessToken(person.id)).rejects.toBeInstanceOf(CredentialsLostError);
    expect(asked).toHaveLength(1);
  });

  it.each([
    ["came without a way to renew it", { refreshToken: undefined }, {}],
    ["is past the time it could be renewed in", { refreshExpiresAt: at(2 * HOUR_MS) }, {}],
    ["was written under another secret", {}, { secret: "o".repeat(32) }],
  ])("is lost without a question to the host when it ended and %s", async (_, patch, options) => {
    const person = await signedIn(issued("ended", patch));
    const { credentials } = processOf(isNotAsked, { now: at(2 * HOUR_MS), ...options });
    await expect(credentials.accessToken(person.id)).rejects.toBeInstanceOf(CredentialsLostError);
    expect(await person.stands()).toEqual(GONE);
  });

  it("is lost while it lasts too where it cannot be read, under another secret or in another person's place", async () => {
    const person = await signedIn(issued("unread"));
    const elsewhere = processOf(isNotAsked, { secret: "o".repeat(32) });
    await expect(elsewhere.credentials.accessToken(person.id)).rejects.toBeInstanceOf(
      CredentialsLostError,
    );
    expect(await person.stands()).toEqual(GONE);

    const { database } = testDatabase;
    const [owner, other] = [await signedIn(issued("owner")), await signedIn(issued("other"))];
    const copied = await getUserCredentials(database, owner.id);
    if (copied === undefined) {
      throw new Error("expected a stored credential");
    }
    await saveUserCredentials(database, other.id, copied, T0);
    const { credentials } = processOf(isNotAsked);
    await expect(credentials.accessToken(other.id)).rejects.toBeInstanceOf(CredentialsLostError);
    expect(await credentials.accessToken(owner.id)).toBe("access-owner");
  });
});
