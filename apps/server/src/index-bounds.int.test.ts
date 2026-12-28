import { findSnapshotOfCommit } from "@skillcdn/db";
import { holdRemoval, markIndexVersion } from "@skillcdn/db/testing";
import { INDEX_VERSION } from "@skillcdn/indexer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CAPACITY_READING_MS, INDEX_FULL, READ_NOTE_MS } from "./indexer/capacity.js";
import { KEEP_PASS_LIMIT } from "./indexer/snapshot-service.js";
import { HOST_PAUSE_MS } from "./jobs/index-ahead.js";
import { OperatorLists } from "./operator/lists.js";
import { ADMIN, operator, operatorReads } from "./testing/accounts.js";
import {
  boundedDeployments,
  FULL_WARNING,
  MANIFEST,
  MULTI,
  messagesOf,
  REFUSED,
  ROOM_MADE,
  SINGLE,
} from "./testing/bounds.js";
import { createFixtureHost, type FixtureHost } from "./testing/fixture-host.js";
import { createHarness } from "./testing/harness.js";
import { addressOf, browseIn, mountOf, servedFrom, skillIn } from "./testing/mounts.js";
import { call } from "./testing/tool-text.js";

// How much index a deployment keeps (ADR-0199), against the fixture git host. Of the commits no
// ref points at, a repository and an account keep only so many, the last read: however many
// commits are asked for in a row, the rest go as each new one is written, a ref's commit never,
// and a commit that went is indexed again when it is asked for. And the installation holds only
// so much: where nothing it holds may go, a commit that has no index is given none and says so, what is indexed is served and rebuilt as before, a moving ref answers from the
// commit before, and there is room again once indexes have gone. How room is made of what may go
// is in `index-room.int.test.ts`.

const ROOM_AGAIN = "the installation has room for new indexes again";

const { deployment, aheadOf, end } = boundedDeployments(process.env.TEST_DATABASE_URL);
afterEach(end);

describe("how many commits no ref points at are kept", () => {
  it("keeps the last read of a repository however many are asked for in a row, and a ref's commit whatever its age", async () => {
    const d = await deployment("bounds-row", { indexKeep: { perRepository: 2, perAccount: 0 } });
    // The default branch is read first: the longest unread of all, and what its ref points at.
    await servedFrom(d.h, SINGLE, d.commits.main);
    const pinned: string[] = [];
    for (let n = 0; n < 6; n += 1) {
      const commit = d.host.push();
      pinned.push(commit);
      await d.readPinned(SINGLE, commit);
      expect((await d.held()).snapshots).toBeLessThanOrEqual(3);
    }

    expect(await d.stateOf("single-skill", d.commits.main)).toBe("ready");
    expect(await Promise.all(pinned.map((commit) => d.stateOf("single-skill", commit)))).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      "ready",
      "ready",
    ]);
    expect(
      messagesOf(
        d.h,
        "indexes no ref points at were removed, over what a repository and an account keep",
      ),
    ).toHaveLength(4);
    // The branch, asked again, is at the last of them.
    await servedFrom(d.h, SINGLE, pinned[5] ?? "");
  });

  it("keeps the last read across the repositories of an account", async () => {
    const d = await deployment("bounds-account", {
      indexKeep: { perRepository: 0, perAccount: 2 },
    });
    const { release } = d.commits;
    await d.readPinned(SINGLE, release);
    await d.readPinned(MULTI, release);
    expect((await d.held()).snapshots).toBe(2);
    await d.readPinned(MANIFEST, release);

    expect((await d.held()).snapshots).toBe(2);
    expect(await d.stateOf("single-skill", release)).toBeUndefined();
    expect(await d.stateOf("multi-skill", release)).toBe("ready");
    expect(await d.stateOf("with-manifest", release)).toBe("ready");
  });

  it("indexes a commit that went again when it is asked for, and reads the same of it", async () => {
    const d = await deployment("bounds-again", { indexKeep: { perRepository: 1, perAccount: 0 } });
    const { release } = d.commits;
    const address = `${MULTI}@${release}`;
    await d.readPinned(MULTI, release);
    const before = await browseIn(d.h, address);
    await d.readPinned(MULTI, d.host.push());
    expect(await d.stateOf("multi-skill", release)).toBeUndefined();

    const trees = d.host.calls.getTree;
    await d.readPinned(MULTI, release);

    expect(d.host.calls.getTree).toBe(trees + 1);
    expect(await d.stateOf("multi-skill", release)).toBe("ready");
    expect(await browseIn(d.h, address)).toEqual(before);
    // One is kept, as before: the commit read in between went in its turn.
    expect((await d.held()).snapshots).toBe(1);
  });

  it("finishes no index whose files went with another meanwhile, and builds it again at once", async () => {
    const variant = "bounds-meanwhile";
    const fixture = createFixtureHost(variant);
    let hold: { readonly reached: () => void; readonly until: Promise<void> } | undefined;
    const host: FixtureHost = {
      ...fixture,
      async readBlob(...args: Parameters<FixtureHost["readBlob"]>) {
        if (hold !== undefined && args[0].repo === "multi-skill") {
          hold.reached();
          await hold.until;
        }
        return fixture.readBlob(...args);
      },
    };
    const d = await deployment(variant, { host, indexKeep: { perRepository: 0, perAccount: 1 } });
    const { release } = d.commits;
    const skill = async (commit: string): Promise<string> =>
      (await skillIn(d.h, `${MULTI}@${commit}`, "skills/incident-review/SKILL.md")).body;
    await d.readPinned(MULTI, release);
    const before = await skill(release);

    // The next commit has every file of that one and one more, which the host is slow to give.
    fixture.addFile("docs/new.md", "# New\n\nA page of the next commit.\n");
    const next = fixture.push();
    const held = Promise.withResolvers<void>();
    const reached = Promise.withResolvers<void>();
    hold = { reached: reached.resolve, until: held.promise };
    expect((await mountOf(d.h, `${MULTI}@${next}`)).index.status).toBe("indexing");
    await reached.promise;
    // Meanwhile the index of the first goes, over what the account keeps, and its files with it.
    d.clock.advance(1000);
    await servedFrom(d.h, `${SINGLE}@${release}`, release);
    await vi.waitFor(async () => {
      expect(await d.stateOf("multi-skill", release)).toBeUndefined();
    });
    held.resolve();
    hold = undefined;
    await d.h.snapshots.idle();

    // Indexed again at once, with what went fetched again: nobody is told of a failure.
    expect((await mountOf(d.h, `${MULTI}@${next}`)).index.status).toBe("ready");
    expect(
      messagesOf(d.h, "a stored file went while the commit was indexed; it is indexed again"),
    ).toHaveLength(1);
    expect(await skill(next)).toBe(before);
  });

  it("answers a read that meets the removal of its index as one of a commit that has none", async () => {
    const d = await deployment("bounds-read", {});
    const { main } = d.commits;
    await servedFrom(d.h, MULTI, main);
    await d.h.snapshots.idle();
    const page = await browseIn(d.h, MULTI);
    d.clock.advance(READ_NOTE_MS);

    // Looked up while its removal is not over: the read notes that it reads it, and waits.
    const removal = await holdRemoval(d.database, main);
    const asked = mountOf(d.h, MULTI);
    await vi.waitFor(async () => {
      expect(await removal.waitedFor()).toBe(true);
    });
    await removal.finish();
    expect((await asked).index.status).toBe("indexing");
    await servedFrom(d.h, MULTI, main);
    expect(await browseIn(d.h, MULTI)).toEqual(page);
  });

  it("removes a backlog a few at a time, so that no indexing removes without end", async () => {
    // Read while every index was kept: more than one indexing removes.
    const d = await deployment("bounds-backlog", {});
    const backlog = KEEP_PASS_LIMIT + 3;
    for (let n = 0; n < backlog; n += 1) {
      await d.readPinned(SINGLE, d.host.push());
    }
    expect((await d.held()).snapshots).toBe(backlog);

    // The deployment starts again, told to keep one: each index it writes takes a few of them.
    const h = createHarness(d.testDatabase, {
      host: d.host,
      clock: d.clock,
      ttlMs: 0,
      indexKeep: { perRepository: 1, perAccount: 0 },
    });
    const read = async (): Promise<string> => {
      d.clock.advance(1000);
      const commit = d.host.push();
      await servedFrom(h, `${SINGLE}@${commit}`, commit);
      await h.snapshots.idle();
      return commit;
    };
    await read();
    expect((await d.held()).snapshots).toBe(backlog + 1 - KEEP_PASS_LIMIT);
    const last = await read();
    expect((await d.held()).snapshots).toBe(1);
    expect(await d.stateOf("single-skill", last)).toBe("ready");
  });
});

describe("how much index an installation holds", () => {
  it("gives a commit that has no index none once it is full, says so, and serves and rebuilds what it holds", async () => {
    // Room for anything while it holds nothing, and for nothing more once it holds an index.
    // What it holds is of a repository the operator lists, and never goes for another.
    const d = await deployment("bounds-full", { indexCapacityBytes: 1, adminToken: ADMIN });
    await d.h.lists.add("verified", MULTI);
    const { main: first, release } = d.commits;
    await servedFrom(d.h, MULTI, first);
    await d.h.snapshots.idle();
    const one = await d.held();
    expect(one).toMatchObject({ snapshots: 1 });
    expect(one.size).toBeGreaterThan(0);
    const page = await browseIn(d.h, MULTI);
    const trees = d.host.calls.getTree;

    // A commit of the same repository that has no index, and one of another: neither is given
    // one, nothing is written of either, and the git host is not asked for their files.
    for (const address of [`${MULTI}@${release}`, `${SINGLE}@${release}`]) {
      const refused = await mountOf(d.h, address);
      expect(refused.commit).toBe(release);
      expect(refused.index).toEqual({ status: "failed", errorCode: INDEX_FULL });
    }
    expect(await d.stateOf("multi-skill", release)).toBeUndefined();
    expect(await d.stateOf("single-skill", release)).toBeUndefined();
    expect(d.host.calls.getTree).toBe(trees);
    const client = await d.h.connect(`${SINGLE}@${release}`);
    expect((await call(client, "browse_repo")).text).toContain(
      "This commit could not be indexed (index.full). Try again later.",
    );
    await client.close();

    // What is indexed is served as before, and read again under newer rules in its place.
    expect(await browseIn(d.h, MULTI)).toEqual(page);
    await markIndexVersion(d.database, first, INDEX_VERSION - 1);
    await servedFrom(d.h, MULTI, first);
    await d.h.snapshots.idle();
    expect(d.host.calls.getTree).toBe(trees + 1);
    expect(await d.held()).toEqual(one);

    // The branch moves on: it answers from the commit before, and says why.
    const newest = d.host.push();
    const moved = await mountOf(d.h, MULTI);
    expect(moved.commit).toBe(first);
    expect(moved.index.status).toBe("ready");
    expect(moved.newest).toEqual({ commit: newest, status: "failed", errorCode: INDEX_FULL });
    expect(await d.stateOf("multi-skill", newest)).toBeUndefined();

    // The operator reads it in the log, once for all of these, and in the listing of the indexes.
    const said = messagesOf(d.h, FULL_WARNING);
    expect(said).toHaveLength(1);
    expect(said[0]).toMatchObject({ level: 40, size: one.size, capacity: 1 });
    const listing = await operatorReads<{ items: unknown[]; total: unknown }>(
      d.h,
      "/indexes/repositories",
    );
    expect(listing.items).toHaveLength(1);
    expect(listing.total).toEqual({ ...one, capacity: 1 });
  });

  it("counts what it writes between two readings, and an index written again once", async () => {
    // What one index of the repository comes to, read while any amount is held.
    const d = await deployment("bounds-count", {});
    const { main, release } = d.commits;
    await servedFrom(d.h, MULTI, main);
    await d.h.snapshots.idle();
    const { size } = await d.held();

    // The deployment starts again with room for two of them, and no more.
    const h = createHarness(d.testDatabase, {
      host: d.host,
      clock: d.clock,
      ttlMs: 0,
      indexCapacityBytes: 2 * size + 1,
    });
    await servedFrom(h, `${MULTI}@${release}`, release);
    // The first is read again under newer rules, in its own place: there is as much as before.
    await markIndexVersion(d.database, main, INDEX_VERSION - 1);
    await servedFrom(h, MULTI, main);
    await h.snapshots.idle();
    expect((await d.held()).size).toBe(2 * size);
    await servedFrom(h, `${SINGLE}@${release}`, release);
    await h.snapshots.idle();

    expect((await d.held()).snapshots).toBe(3);
    expect(messagesOf(h, ROOM_MADE)).toEqual([]);

    // With the third it holds more than it may, which it knows without reading again.
    await servedFrom(h, `${MANIFEST}@${release}`, release);
    await h.snapshots.idle();
    expect(messagesOf(h, ROOM_MADE)).toHaveLength(1);
  });

  it("has room again once indexes have gone, a reading later", async () => {
    const d = await deployment("bounds-room", { indexCapacityBytes: 1, adminToken: ADMIN });
    await d.h.lists.add("verified", MULTI);
    const { main, release } = d.commits;
    await servedFrom(d.h, MULTI, main);
    await d.h.snapshots.idle();
    expect((await mountOf(d.h, `${SINGLE}@${release}`)).index).toEqual({
      status: "failed",
      errorCode: INDEX_FULL,
    });

    // The operator removes what the installation holds of the repository.
    expect((await operator(d.h, "POST", "/purge/gh/acme/multi-skill")).status).toBe(200);
    expect((await d.held()).snapshots).toBe(0);
    // A process believes what it read for a while: until then the answer is the same.
    expect((await mountOf(d.h, `${SINGLE}@${release}`)).index.status).toBe("failed");
    d.clock.advance(CAPACITY_READING_MS);
    await servedFrom(d.h, `${SINGLE}@${release}`, release);

    expect(messagesOf(d.h, ROOM_AGAIN)).toHaveLength(1);
    expect(await d.stateOf("single-skill", release)).toBe("ready");
  });

  it("holds any amount where it is told no bound, and says so in the listing", async () => {
    const d = await deployment("bounds-none", { adminToken: ADMIN });
    const { release } = d.commits;
    await d.readPinned(SINGLE, release);
    await d.readPinned(MULTI, release);
    const listing = await operatorReads<{ total: unknown }>(d.h, "/indexes/repositories");
    expect(listing.total).toEqual({ ...(await d.held()), capacity: null });
    expect(messagesOf(d.h, FULL_WARNING)).toEqual([]);
  });

  it("starts nothing for a worker either: a look ahead leaves the repository alone for a while", async () => {
    const { made, clock, host, sent, lines, worker, ahead, read, looked } =
      await aheadOf("bounds-ahead");
    // A pack the operator lists is read while there is room: its index is all there is, and stays.
    await new OperatorLists({ database: made.database, clock, gitHosts: true }).add(
      "verified",
      MANIFEST,
    );
    const repo = await read(MANIFEST);
    expect(await looked()).toEqual([]);

    // Its branch moves on, and its time is up: the look finds the new commit, which is given no
    // index and of which nothing is written.
    const pushed = host.push();
    clock.advance(61_000);
    expect(await looked()).toEqual([MANIFEST]);
    const job = sent[0]?.job;
    if (job === undefined) throw new Error("no look was queued");
    expect(await ahead.run(job)).toEqual({
      refs: 1,
      indexed: 0,
      failed: 1,
      gone: 0,
      unanswered: false,
    });
    expect(await findSnapshotOfCommit(made.database, repo, pushed)).toBeUndefined();
    expect(lines.filter((line) => line.msg === FULL_WARNING)).toHaveLength(1);

    // Its ref stays due, and the passes that follow leave it alone for a while.
    clock.advance(61_000);
    expect(await looked()).toEqual([]);
    clock.advance(HOST_PAUSE_MS);
    expect(await looked()).toEqual([MANIFEST]);

    // Indexing that is only made sure of, and waited for by nobody, starts nothing and fails nothing.
    const moved = await worker.mounts.resolve(addressOf(MANIFEST));
    expect(moved.commit).toBe(pushed);
    await expect(worker.snapshots.warm(moved)).resolves.toBeUndefined();
    expect(await worker.snapshots.ready(moved, 0)).toEqual(REFUSED);
    expect(await findSnapshotOfCommit(made.database, repo, pushed)).toBeUndefined();
  });
});
