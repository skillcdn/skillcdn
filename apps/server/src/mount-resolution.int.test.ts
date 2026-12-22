import { type GitHost, GitHostError, type HostRepository } from "@skillcdn/core";
import {
  findMissingRepo,
  findRepoByAlias,
  markRepositoryNotPublic,
  type RepoAliasRecord,
  saveLogin,
  type UserRecord,
} from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HostEvents } from "./events/host-events.js";
import type { MountServiceOptions, RepoPermissions } from "./mounts/mount-service.js";
import { standingClock } from "./testing/clock.js";
import { createFixtureHost, fixtureRepoId } from "./testing/fixture-host.js";
import { addressOf, mountService, repoOf } from "./testing/mounts.js";

// How the mount service answers a name (docs/specs/permissions.md), seen from inside: what one
// question leaves behind for the next, which questions share one answer, and what it believes
// of what another process wrote down.

let testDatabase: TestDatabase;
let person: UserRecord;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
  person = await saveLogin(testDatabase.database, {
    host: "gh",
    user: { hostAccountId: "7001", login: "dana", name: undefined },
    now: new Date(),
  });
});

afterAll(async () => {
  await testDatabase?.drop();
});

/** Someone the git host shows nothing that is not public. */
const seesNothing: RepoPermissions = {
  missed: () => false,
  noteMiss: () => {},
  readable: async () => undefined,
  visibleRepository: async () => undefined,
  remember: async () => {},
};

const mountsOf = (gitHost: GitHost, options: Partial<MountServiceOptions> = {}) =>
  mountService(testDatabase.database, gitHost, { permissions: seesNothing, ...options });

/** A git host whose answers about repositories wait until the test lets them through. */
function heldHost(variant: string) {
  const fixture = createFixtureHost(variant);
  const held = Promise.withResolvers<void>();
  const asked = Promise.withResolvers<void>();
  let questions = 0;
  const host: GitHost = {
    ...fixture,
    async getRepository(coordinates) {
      questions += 1;
      asked.resolve();
      await held.promise;
      return fixture.getRepository(coordinates);
    },
  };
  return { host, release: held.resolve, asked: asked.promise, questions: () => questions };
}

describe("a question from nobody in particular", () => {
  it("finds out for itself that a name is nothing, even while a person's question about it is out", async () => {
    const { host, release, asked, questions } = heldHost("resolution-shared-flight");
    const mounts = mountsOf(host);
    const name = { host: "gh", owner: "acme", repo: "nothing-asked-together" } as const;
    const address = addressOf("/gh/acme/nothing-asked-together");

    // A person asks first, and the host has not answered yet when nobody in particular asks.
    const theirs = mounts.resolve(address, async () => person);
    await asked;
    const anyones = mounts.resolve(address);
    release();
    await expect(theirs).rejects.toMatchObject({ reason: "repo_not_found" });
    await expect(anyones).rejects.toMatchObject({ reason: "repo_not_found" });

    // The person's question leaves nothing for strangers. The stranger's own question leaves
    // what any question from nobody leaves, so that its next one is answered as quickly as
    // after a name nobody uses: had it waited on the person's answer instead, the note would
    // be missing, and that would say that somebody uses the name.
    expect(questions()).toBe(2);
    expect(await findMissingRepo(testDatabase.database, name)).toBeInstanceOf(Date);
  });
});

describe("what another process wrote down about a name", () => {
  it("is not believed longer for having been written by a clock that runs ahead", async () => {
    const host = createFixtureHost("resolution-clock-ahead");
    const address = addressOf("/gh/acme/single-skill");
    // A replica whose clock runs an hour ahead writes that the repository is public, an hour
    // from now as this process tells time.
    const ahead = mountsOf(host, { clock: { now: () => new Date(Date.now() + 3_600_000) } });
    const here = mountsOf(host);
    await ahead.resolve(address);

    // Nobody in particular asks here: the fact is as good as one written now, no better, and
    // once its time is up it is asked again. Here that is at once, since its age is unknown.
    let asked = host.calls.getRepository;
    await here.resolve(address);
    expect(host.calls.getRepository).toBe(asked + 1);

    // A person asks here: what is known to be public answers them before anyone asks who they
    // are, and a fact from the future is not known that way. The host is asked about it again.
    await ahead.resolve(address);
    asked = host.calls.getRepository;
    let who = 0;
    const mount = await here.resolve(address, async () => {
      who += 1;
      return person;
    });
    expect(mount.repo.repository.visibility).toBe("public");
    expect(who).toBe(1);
    expect(host.calls.getRepository).toBe(asked + 1);
  });

  it("says where a ref points no longer than it may for a clock that runs ahead", async () => {
    const fixture = createFixtureHost("resolution-ref-clock-ahead");
    let unreachable = false;
    const host: GitHost = {
      ...fixture,
      async resolveRef(coordinates, ref) {
        if (unreachable) {
          throw new GitHostError("transient", "the git host could not be reached");
        }
        return fixture.resolveRef(coordinates, ref);
      },
    };
    const address = addressOf("/gh/acme/multi-skill@release/1.2:");
    const ahead = mountsOf(host, { clock: { now: () => new Date(Date.now() + 3_600_000) } });
    const here = mountsOf(host);
    await ahead.resolve(address);

    // Where the ref points was written an hour from now: here its age is unknown, so the host
    // is asked again, as for a ref whose time is up.
    const asked = fixture.calls.resolveRef;
    await here.resolve(address);
    expect(fixture.calls.resolveRef).toBe(asked + 1);

    // Nor does it stand in while the host cannot be asked: an age that is unknown is no age
    // within the grace.
    await ahead.resolve(address);
    unreachable = true;
    await expect(here.resolve(address)).rejects.toMatchObject({ reason: "unavailable" });
  });

  it("asks the host as the person again when what they were let read is from a clock ahead", async () => {
    const host = createFixtureHost("resolution-person-clock-ahead");
    // What a replica an hour ahead wrote down: the person read this repository, an hour from
    // now as this process tells time, and the answer about them is as fresh as can be.
    const ahead = new Date(Date.now() + 3_600_000);
    const theirs = mountsOf(host, {
      clock: { now: () => ahead },
      permissions: {
        ...seesNothing,
        visibleRepository: async () => fixtureRepoId("secret-skills"),
      },
    });
    await theirs.resolve(addressOf("/gh/acme/secret-skills"), async () => person);
    const known = await repoOf(testDatabase.database, "secret-skills");
    const here = mountsOf(host, {
      permissions: {
        ...seesNothing,
        readable: async () => ({ repo: known, fresh: true }),
        visibleRepository: async () => fixtureRepoId("secret-skills"),
      },
    });

    // Its age here is unknown: the host is asked again through the app, before anything is
    // served from what was written down.
    const before = host.asked.filter((call) => call.method === "getRepository").length;
    await here.resolve(addressOf("/gh/acme/secret-skills"), async () => person);
    const after = host.asked.filter((call) => call.method === "getRepository");
    expect(after.length).toBe(before + 1);
    expect(after.at(-1)?.credential).toBe("installation");
  });
});

describe("a private repository, to someone the git host lets see it", () => {
  const SECRET = addressOf("/gh/acme/other-secrets");

  it("is nothing where the app finds another repository under the name than they do", async () => {
    const host = createFixtureHost("resolution-private-renamed");
    const remembered: boolean[] = [];
    const permissions: RepoPermissions = {
      ...seesNothing,
      visibleRepository: async () => fixtureRepoId("other-secrets"),
      remember: async (_user, _repo, allowed) => {
        remembered.push(allowed);
      },
    };
    // Between the question asked as them and the one asked as the app, the name went to another
    // private repository: one nobody asked about whether they may see it.
    host.replace("other-secrets");
    await expect(
      mountsOf(host, { permissions }).resolve(SECRET, async () => person),
    ).rejects.toMatchObject({ reason: "repo_not_found" });
    expect(host.asked.at(-1)).toMatchObject({ credential: "installation" });
    expect(remembered).toEqual([false]);
  });

  it("stands in while the app cannot ask, no longer than the grace and only while the name is still its own", async () => {
    // Ahead of what the tests before wrote down of the repository.
    const clock = standingClock(Date.now() + 86_400_000);
    const host = createFixtureHost("resolution-private-outage");
    let visible = fixtureRepoId("other-secrets");
    let known: RepoAliasRecord | undefined;
    const mounts = mountsOf(host, {
      clock,
      permissions: {
        ...seesNothing,
        readable: async () => (known === undefined ? undefined : { repo: known, fresh: false }),
        visibleRepository: async () => visible,
      },
    });
    const ask = () => mounts.resolve(SECRET, async () => person);
    await ask();
    known = await repoOf(testDatabase.database, "other-secrets");

    // The host still says as them which repository the name is, and nothing to the app.
    host.fail("getRepository");
    clock.advance(60_000 + 60_000 - 1);
    expect((await ask()).repo.id).toBe(known.id);
    visible = "the repository that has the name now";
    await expect(ask()).rejects.toMatchObject({ reason: "unavailable" });
    visible = fixtureRepoId("other-secrets");
    clock.advance(1);
    await expect(ask()).rejects.toMatchObject({ reason: "unavailable" });
  });
});

describe("a public repository while the git host cannot be asked", () => {
  it("stands in as it was, unless it has since been written down as public no longer", async () => {
    const clock = standingClock();
    const fixture = createFixtureHost("resolution-closed-meanwhile");
    let unreachable = false;
    let closedMeanwhile = false;
    const host: GitHost = {
      ...fixture,
      async getRepository(coordinates) {
        if (closedMeanwhile) {
          // While the host does not answer, the repository is written down as private: an event
          // of the host said it went private, or another request found it gone.
          const known = await findRepoByAlias(testDatabase.database, coordinates);
          if (known !== undefined) {
            await markRepositoryNotPublic(
              testDatabase.database,
              { accountId: known.accountId, repoId: known.id },
              clock.now(),
            );
          }
        }
        if (unreachable || closedMeanwhile) {
          throw new GitHostError("transient", "the git host could not be reached");
        }
        return fixture.getRepository(coordinates);
      },
    };
    const mounts = mountsOf(host, { clock });
    const address = addressOf("/gh/acme/licensed");
    expect((await mounts.resolve(address)).repo.repository.visibility).toBe("public");

    // Older than it is believed for, and young enough to stand in while the host cannot say.
    clock.advance(61_000);
    unreachable = true;
    expect((await mounts.resolve(address)).repo.repository.visibility).toBe("public");

    // What was written meanwhile wins over what was read before the host was asked.
    closedMeanwhile = true;
    await expect(mounts.resolve(address)).rejects.toMatchObject({ reason: "unavailable" });
  });
});

describe("an answer of the git host that lands after a newer word", () => {
  it("does not write a repository down as public again once it was closed meanwhile", async () => {
    const clock = standingClock();
    const fixture = createFixtureHost("resolution-late-answer");
    let holding = false;
    const held = Promise.withResolvers<void>();
    const asked = Promise.withResolvers<void>();
    const host: GitHost = {
      ...fixture,
      async getRepository(coordinates) {
        // What the host says is what it said when it was asked, however late it arrives.
        const answer = await fixture.getRepository(coordinates);
        if (holding) {
          asked.resolve();
          await held.promise;
        }
        return answer;
      },
    };
    const mounts = mountsOf(host, { clock });
    const address = addressOf("/gh/acme/with-manifest");
    await mounts.resolve(address);

    // Its time is up, and nobody in particular asks: the host says public, and the answer is
    // on its way when the repository is closed, as an event of the host closes it.
    clock.advance(61_000);
    holding = true;
    const late = mounts.resolve(address);
    await asked.promise;
    clock.advance(1_000);
    const known = await repoOf(testDatabase.database, "with-manifest");
    await markRepositoryNotPublic(
      testDatabase.database,
      { accountId: known.accountId, repoId: known.id },
      clock.now(),
    );
    held.resolve();

    // The answer was asked before the word that closed it, and is the older of the two.
    await expect(late).rejects.toMatchObject({ reason: "repo_not_found" });
    const after = await repoOf(testDatabase.database, "with-manifest");
    expect(after.repository.visibility).not.toBe("public");
  });
});

describe("where a ref points", () => {
  it("is asked with the credential each mount reads with, and one never answers the other", async () => {
    const fixture = createFixtureHost("resolution-ref-credential");
    let visibility: HostRepository["visibility"] = "private";
    const held = Promise.withResolvers<void>();
    const asked = Promise.withResolvers<void>();
    const refAsked: (string | undefined)[] = [];
    const host: GitHost = {
      ...fixture,
      async getRepository() {
        return {
          hostRepoId: "resolution-turning",
          owner: { hostAccountId: "42", login: "Acme", kind: "organization" },
          name: "turning-skills",
          defaultBranch: "main",
          description: undefined,
          visibility,
        };
      },
      async resolveRef(coordinates) {
        refAsked.push(coordinates.credential);
        asked.resolve();
        await held.promise;
        return "a".repeat(40);
      },
    };
    const mounts = mountsOf(host, {
      permissions: { ...seesNothing, visibleRepository: async () => "resolution-turning" },
    });
    const address = addressOf("/gh/acme/turning-skills");

    // A person who may see the private repository asks, and the app is asked where its default
    // branch points. Before it answers, the owner makes the repository public, and nobody in
    // particular asks: that is asked as the public asks, not answered from the app's question.
    const theirs = mounts.resolve(address, async () => person);
    await asked.promise;
    visibility = "public";
    const anyones = mounts.resolve(address);
    // Both questions are out before either is answered.
    await expect.poll(() => refAsked.length).toBe(2);
    held.resolve();
    expect((await theirs).coordinates.credential).toBe("installation");
    expect((await anyones).coordinates.credential).toBeUndefined();
    expect(refAsked).toEqual(["installation", undefined]);
  });
});

describe("a ref or a commit that is nothing", () => {
  it("is nothing again without asking the host, in any process, for as long as a ref is believed", async () => {
    const clock = standingClock();
    const host = createFixtureHost("resolution-ref-missing");
    const mounts = mountsOf(host, { clock });
    const elsewhere = mountsOf(host, { clock });
    const branch = addressOf("/gh/acme/document-pack@no-such-branch");
    const commit = addressOf(`/gh/acme/document-pack@${"e".repeat(40)}`);
    for (const address of [branch, commit]) {
      await expect(mounts.resolve(address)).rejects.toMatchObject({ reason: "ref_not_found" });
    }

    // Asked again here and in another process: the same answer, and the host is not asked.
    const asked = host.calls.resolveRef;
    for (const service of [mounts, elsewhere]) {
      for (const address of [branch, commit]) {
        await expect(service.resolve(address)).rejects.toMatchObject({ reason: "ref_not_found" });
      }
    }
    expect(host.calls.resolveRef).toBe(asked);

    // Once a ref's time is up, the host is asked again.
    clock.advance(61_000);
    await expect(mounts.resolve(branch)).rejects.toMatchObject({ reason: "ref_not_found" });
    expect(host.calls.resolveRef).toBe(asked + 1);
  });

  it("is asked about again as soon as the host announces that the refs moved", async () => {
    const host = createFixtureHost("resolution-ref-announced");
    const mounts = mountsOf(host);
    const branch = addressOf("/gh/acme/specification-pack@no-such-branch");
    await expect(mounts.resolve(branch)).rejects.toMatchObject({ reason: "ref_not_found" });
    const events = new HostEvents({
      database: testDatabase.database,
      clock: { now: () => new Date() },
      host: "gh",
      repoTtlMs: 60_000,
      refTtlMs: 60_000,
    });
    await events.apply({ kind: "refs_changed", hostRepoId: fixtureRepoId("specification-pack") });

    // A push may have made the branch: the next request asks.
    const asked = host.calls.resolveRef;
    await expect(mounts.resolve(branch)).rejects.toMatchObject({ reason: "ref_not_found" });
    expect(host.calls.resolveRef).toBe(asked + 1);
  });
});
