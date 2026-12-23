import { randomUUID } from "node:crypto";
import { type GitHost, GitHostError } from "@skillcdn/core";
import { createBlobStore } from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SnapshotService } from "./indexer/snapshot-service.js";
import { standingClock } from "./testing/clock.js";
import { createFixtureHost, type FixtureHost, fixtureCommits } from "./testing/fixture-host.js";
import { INDEX_LIMITS } from "./testing/jobs.js";
import { addressOf, mountService } from "./testing/mounts.js";

// What indexing does when it fails (ADR-0158): a failure no retry mends is not tried again for
// the same commit under the same reading rules, however long after; one that passes with time
// is tried again when its backoff is up; and one that runs past its time is ended, its slot
// given back, and tried again as one that may pass with time. And what a process does that stops,
// or is asked for more than it may index at once, while an indexing is only about to start.

let testDatabase: TestDatabase;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});

afterAll(async () => {
  await testDatabase?.drop();
});

/** Mounts and indexing over `gitHost`, on a clock the test moves. */
function setup(
  gitHost: GitHost,
  options: { readonly timeoutMs?: number; readonly newLeaseOwner?: () => string } = {},
) {
  const clock = standingClock();
  const { database } = testDatabase;
  const mounts = mountService(database, gitHost, { clock });
  const snapshots = new SnapshotService({
    database,
    gitHost,
    blobStore: createBlobStore(database),
    clock,
    usage: { record: () => {} },
    logger: pino({ level: "silent" }),
    limits: INDEX_LIMITS,
    concurrency: 1,
    leaseMs: 60_000,
    newLeaseOwner: options.newLeaseOwner ?? randomUUID,
    pollMs: 20,
    timeoutMs: options.timeoutMs,
  });
  return {
    snapshots,
    mountOf: (address: string) => mounts.resolve(addressOf(address)),
    later: clock.advance,
  };
}

describe("an indexing that fails", () => {
  it("is not tried again for the same commit when no retry can mend it", async () => {
    const fixture: FixtureHost = createFixtureHost("fails-for-good");
    // A listing the host could not give whole: the same for this commit every time it is asked.
    const host: GitHost = {
      ...fixture,
      async getTree(...args: Parameters<GitHost["getTree"]>) {
        return { ...(await fixture.getTree(...args)), truncated: true };
      },
    };
    const s = setup(host);
    const mount = await s.mountOf(`/gh/acme/single-skill@${fixtureCommits("fails-for-good").main}`);
    expect(await s.snapshots.ready(mount, 10_000)).toEqual({
      status: "failed",
      errorCode: "indexer.tree_truncated",
    });
    const trees = fixture.calls.getTree;

    // A week later, under the same rules: the same answer, and nothing is asked of the host.
    s.later(7 * 24 * 3_600_000);
    expect(await s.snapshots.ready(mount, 1000)).toEqual({
      status: "failed",
      errorCode: "indexer.tree_truncated",
    });
    await s.snapshots.idle();
    expect(fixture.calls.getTree).toBe(trees);
  });

  // `invalid` too: an adapter reports it for a credential the deployment was given wrong as well,
  // which an operator mends without a new commit.
  it.each([
    ["transient", "the git host answered 502"],
    ["invalid", "the git host answered 422"],
  ] as const)(
    "is tried again once its backoff is up when a %s failure may pass",
    async (kind, message) => {
      const fixture: FixtureHost = createFixtureHost(`fails-for-now-${kind}`);
      let failures = 1;
      const host: GitHost = {
        ...fixture,
        async getTree(...args: Parameters<GitHost["getTree"]>) {
          if (failures > 0) {
            failures -= 1;
            throw new GitHostError(kind, message);
          }
          return fixture.getTree(...args);
        },
      };
      const s = setup(host);
      const mount = await s.mountOf(
        `/gh/acme/single-skill@${fixtureCommits(`fails-for-now-${kind}`).main}`,
      );
      expect(await s.snapshots.ready(mount, 10_000)).toEqual({
        status: "failed",
        errorCode: `git_host.${kind}`,
      });
      // Not due yet: reported as it is.
      expect((await s.snapshots.ready(mount, 0)).status).toBe("failed");
      s.later(60_000);
      expect((await s.snapshots.ready(mount, 10_000)).status).toBe("ready");
    },
  );

  it("is ended when it runs past its time, gives its slot back, and is tried again later", async () => {
    const fixture: FixtureHost = createFixtureHost("runs-too-long");
    // The host does not answer for the tree until the test lets it.
    const release = fixture.holdTrees();
    const s = setup(fixture, { timeoutMs: 200 });
    const mount = await s.mountOf(`/gh/acme/single-skill@${fixtureCommits("runs-too-long").main}`);
    const started = Date.now();
    expect(await s.snapshots.ready(mount, 10_000)).toEqual({
      status: "failed",
      errorCode: "indexer.timeout",
    });
    expect(Date.now() - started).toBeLessThan(5000);
    await s.snapshots.idle();

    // The one slot of this process is free again, and the commit is tried again when due.
    release();
    expect((await s.snapshots.ready(mount, 0)).status).toBe("failed");
    s.later(60_000);
    expect((await s.snapshots.ready(mount, 10_000)).status).toBe("ready");
  });
});

describe("an indexing that is only about to start", () => {
  it("is handed back by a process that stops while it claims the commit", async () => {
    const host = createFixtureHost("stops-at-the-claim");
    let closed: Promise<void> | undefined;
    const stopping = setup(host, {
      newLeaseOwner: () => {
        // The signal arrives once the claim is on its way.
        queueMicrotask(() => {
          closed = stopping.snapshots.close();
        });
        return "the process that stops";
      },
    });
    const mount = await stopping.mountOf(
      `/gh/acme/single-skill@${fixtureCommits("stops-at-the-claim").main}`,
    );
    await stopping.snapshots.warm(mount);
    await closed;
    // Nothing goes on once it is closed, over a database that is closed next.
    expect(host.calls.getTree).toBe(0);
    // The claim would have held for a minute; another process indexes the commit at once.
    expect((await setup(host).snapshots.ready(mount, 5000)).status).toBe("ready");
  });

  it("is waited for by a process that stops before the claim, and starts nothing", async () => {
    const host = createFixtureHost("stops-before-the-claim");
    const { snapshots, mountOf } = setup(host);
    const mount = await mountOf(
      `/gh/acme/single-skill@${fixtureCommits("stops-before-the-claim").main}`,
    );
    let over = false;
    void snapshots.warm(mount).then(() => {
      over = true;
    });
    await snapshots.close();
    await new Promise((resolve) => setImmediate(resolve));
    expect(over).toBe(true);
    expect(host.calls.getTree).toBe(0);
  });

  it("takes its slot before it claims, so that starts at once keep to the bound", async () => {
    const host = createFixtureHost("starts-at-once");
    const release = host.holdTrees();
    const { snapshots, mountOf } = setup(host);
    const commit = fixtureCommits("starts-at-once").main;
    const mounts = await Promise.all(
      ["single-skill", "multi-skill", "hostile"].map((repo) =>
        mountOf(`/gh/acme/${repo}@${commit}`),
      ),
    );
    await Promise.all(mounts.map((mount) => snapshots.warm(mount)));
    release();
    await snapshots.idle();
    expect(host.calls.getTree).toBe(1);
  });
});
