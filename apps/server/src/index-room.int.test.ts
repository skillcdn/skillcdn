import { findSnapshotOfCommit, READ_LATELY_MS } from "@skillcdn/db";
import { holdRemoval } from "@skillcdn/db/testing";
import { afterEach, describe, expect, it } from "vitest";
import {
  CAPACITY_READING_MS,
  IndexCapacity,
  IndexStoreFullError,
  READ_NOTE_MS,
  ROOM_SHARE,
} from "./indexer/capacity.js";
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
import { fixtureCommits } from "./testing/fixture-host.js";
import { createHarness } from "./testing/harness.js";
import { noLists } from "./testing/jobs.js";
import { recordingLogger } from "./testing/logs.js";
import { browseIn, mountOf, servedFrom } from "./testing/mounts.js";

// How an installation that holds as much index as it may makes room (ADR-0199), against the
// fixture git host: what nobody read for the longest goes, what was read within the hour last and
// what the operator lists never, and what went is indexed again when it is asked for and by no
// worker before; commits are let in while it is removed, a share past the bound and no further; two processes that find it full at
// once remove for both; and one that stops ends with the index it is at. What a commit is
// answered where nothing may go is in `index-bounds.int.test.ts`.

/** Longer than an index counts as read lately. */
const UNREAD_MS = READ_LATELY_MS + READ_NOTE_MS + 1000;

const { deployment, aheadOf, end } = boundedDeployments(process.env.TEST_DATABASE_URL);
afterEach(end);

describe("making room for a commit that has no index", () => {
  it("removes what nobody read for the longest and lets the commit in, and indexes again what went when it is asked for", async () => {
    const d = await deployment("room-made", {});
    const { main, release } = d.commits;
    await servedFrom(d.h, MULTI, main);
    await d.h.snapshots.idle();
    const page = await browseIn(d.h, MULTI);
    d.clock.advance(60_000);
    await servedFrom(d.h, SINGLE, main);
    await d.h.snapshots.idle();
    const { size } = await d.held();

    // The deployment starts again, told that it holds as much as it may.
    const h = createHarness(d.testDatabase, {
      host: d.host,
      clock: d.clock,
      ttlMs: 0,
      indexCapacityBytes: size,
    });
    d.clock.advance(UNREAD_MS);
    await servedFrom(h, `${MANIFEST}@${release}`, release);
    await h.snapshots.idle();

    expect(await d.stateOf("multi-skill", main)).toBeUndefined();
    expect(await d.stateOf("single-skill", main)).toBe("ready");
    expect(messagesOf(h, FULL_WARNING)).toEqual([]);
    // The operator reads how much went, and of nobody whose it was.
    const said = messagesOf(h, ROOM_MADE);
    expect(said).toHaveLength(1);
    expect(said[0]).toMatchObject({ level: 30, snapshots: 1, size, capacity: size });
    expect(said[0]?.removed).toBeGreaterThan(0);
    expect(JSON.stringify(said)).not.toMatch(/acme|multi-skill/);

    const trees = d.host.calls.getTree;
    await servedFrom(h, MULTI, main);
    expect(d.host.calls.getTree).toBe(trees + 1);
    expect(await browseIn(h, MULTI)).toEqual(page);
  });

  it("brings an installation that holds more than it may down to it", async () => {
    const d = await deployment("room-lowered", {});
    for (let n = 0; n < 4; n += 1) {
      await d.readPinned(SINGLE, d.host.push());
    }
    const { size } = await d.held();
    const h = createHarness(d.testDatabase, {
      host: d.host,
      clock: d.clock,
      ttlMs: 0,
      // Room for two of the four, with what is to be free once room was made.
      indexCapacityBytes: Math.ceil(size / 2 / (1 - ROOM_SHARE)),
    });
    d.clock.advance(UNREAD_MS);
    const last = d.host.push();
    await servedFrom(h, `${SINGLE}@${last}`, last);
    await h.snapshots.idle();
    expect((await d.held()).snapshots).toBe(3);
    expect(messagesOf(h, ROOM_MADE)).toMatchObject([{ snapshots: 2, size }]);
  });

  it("gives every new commit an index while everything it holds is read again within the hour", async () => {
    const d = await deployment("room-again", {});
    await d.readPinned(SINGLE, d.host.push());
    const { size } = await d.held();
    // The deployment starts again, with room for four.
    const h = createHarness(d.testDatabase, {
      host: d.host,
      clock: d.clock,
      ttlMs: 0,
      indexCapacityBytes: 4 * size,
    });
    const read = async (commit: string): Promise<void> => {
      d.clock.advance(1000);
      await servedFrom(h, `${SINGLE}@${commit}`, commit);
      await h.snapshots.idle();
    };
    // One reader comes back before the hour is over, for all it has read and one commit more
    // each time; another asks for a commit of its own, once.
    const readAgain: string[] = [];
    for (let round = 0; round < 6; round += 1) {
      d.clock.advance(READ_LATELY_MS - 5 * 60_000);
      readAgain.push(d.host.push());
      for (const commit of readAgain) {
        await read(commit);
      }
      await read(d.host.push());
      expect((await d.held()).size).toBeLessThanOrEqual(4 * size);
    }
    expect(messagesOf(h, FULL_WARNING)).toEqual([]);
    expect(messagesOf(h, ROOM_MADE).length).toBeGreaterThan(0);
  });

  it("answers a branch from no commit whose index went", async () => {
    const d = await deployment("room-branch", { indexCapacityBytes: 1 });
    const { main: first, release } = d.commits;
    await servedFrom(d.h, MULTI, first);
    await d.h.snapshots.idle();
    const newest = d.host.push();
    // Its index goes for another repository, though it was read a moment ago: there is no other.
    await servedFrom(d.h, `${SINGLE}@${release}`, release);
    await d.h.snapshots.idle();
    expect(await d.stateOf("multi-skill", first)).toBeUndefined();
    expect(await d.stateOf("single-skill", release)).toBe("ready");

    expect(await mountOf(d.h, MULTI)).toMatchObject({ commit: newest, newest: null });
    await servedFrom(d.h, MULTI, newest);
    expect(messagesOf(d.h, FULL_WARNING)).toEqual([]);
  });

  it("keeps what answers for a repository the operator lists, however long nobody read it", async () => {
    const d = await deployment("room-listed", { indexCapacityBytes: 1 });
    const { main, release } = d.commits;
    await servedFrom(d.h, MULTI, main);
    await d.h.snapshots.idle();
    await d.h.lists.add("verified", MULTI);
    await d.h.lists.add("featured", `${SINGLE}@main/skills`);
    expect(await d.h.lists.listedRefs()).toEqual([
      { repository: MULTI, ref: "" },
      { repository: SINGLE, ref: "main" },
    ]);
    d.clock.advance(UNREAD_MS);
    expect((await mountOf(d.h, `${MANIFEST}@${release}`)).index).toEqual(REFUSED);
    // The operator reads that nothing of what is held may go.
    expect(messagesOf(d.h, FULL_WARNING)).toMatchObject([{ removable: 0 }]);
    expect(await d.stateOf("multi-skill", main)).toBe("ready");

    await d.h.lists.remove("verified", MULTI);
    d.clock.advance(CAPACITY_READING_MS);
    await servedFrom(d.h, `${MANIFEST}@${release}`, release);
    await d.h.snapshots.idle();
    expect(await d.stateOf("multi-skill", main)).toBeUndefined();
    expect(messagesOf(d.h, ROOM_MADE)).toMatchObject([{ snapshots: 1 }]);
  });

  it("is not undone by a worker: it looks at no ref whose index went, until somebody asks for it", async () => {
    const { made, clock, host, read, looked } = await aheadOf("room-ahead");
    const { main, release } = fixtureCommits("room-ahead");
    const pack = await read(MANIFEST);
    clock.advance(UNREAD_MS);
    // Its time is up, and with its index there the worker looks at it.
    expect(await looked()).toEqual([MANIFEST]);

    // Another commit of it is asked for, and the index of its branch goes: by the index it has,
    // it is a pack still.
    await read(`${MANIFEST}@${release}`);
    expect(await findSnapshotOfCommit(made.database, pack, main)).toBeUndefined();
    clock.advance(UNREAD_MS);
    expect(await looked()).toEqual([]);

    // Whoever asks for it has it indexed as the first time, at the commit it is at by then.
    const pushed = host.push();
    await read(MANIFEST);
    expect(await findSnapshotOfCommit(made.database, pack, pushed)).toMatchObject({
      status: "ready",
    });
    clock.advance(UNREAD_MS);
    expect(await looked()).toEqual([MANIFEST]);
  });
});

describe("a process that makes room", () => {
  /** One process of a deployment that may hold so much, apart from what asks it. */
  function processOf(d: Awaited<ReturnType<typeof deployment>>, maxBytes: number) {
    const { logger, lines } = recordingLogger();
    const { database, clock } = d;
    const capacity = new IndexCapacity({ database, clock, logger, lists: noLists, maxBytes });
    return { capacity, lines };
  }

  /** A deployment that holds so many indexes nobody read lately. */
  async function unread(variant: string, count: number) {
    const d = await deployment(variant, {});
    const commits: string[] = [];
    for (let n = 0; n < count; n += 1) {
      const commit = d.host.push();
      commits.push(commit);
      await d.readPinned(SINGLE, commit);
    }
    d.clock.advance(UNREAD_MS);
    return { d, commits, size: (await d.held()).size };
  }

  it("lets commits in while it removes, a share past the bound and no further", async () => {
    const { d, size } = await unread("room-share", 2);
    const { capacity, lines } = processOf(d, size);
    await capacity.admit();
    // The removal has begun, and what is written meanwhile is held beside what is not gone yet.
    capacity.wrote({ entries: 0, bytes: Math.floor(size * ROOM_SHARE) - 1 });
    await capacity.admit();
    capacity.wrote({ entries: 0, bytes: 2 });
    await expect(capacity.admit()).rejects.toThrow(IndexStoreFullError);
    await expect(capacity.admit()).rejects.toThrow(IndexStoreFullError);
    // Once there is room, which it reads again and does not reckon, the next is let in.
    await capacity.idle();
    await capacity.admit();
    expect((await d.held()).snapshots).toBe(1);
    expect(lines.map(({ level, msg }) => [level, msg])).toEqual([
      [
        40,
        "new indexes came faster than room was made for them, so a commit that has no index is given none for now",
      ],
      [30, ROOM_MADE],
    ]);
  });

  it("lets every commit in where another finds it full at once, and one of them removes for both", async () => {
    const { d, size } = await unread("room-two", 4);
    const [one, other] = [processOf(d, size), processOf(d, size)];
    await Promise.all([one.capacity.admit(), other.capacity.admit()]);
    await Promise.all([one.capacity.idle(), other.capacity.idle()]);
    // Both found the same index, and one of them removed it.
    expect((await d.held()).snapshots).toBe(3);
    expect([...one.lines, ...other.lines]).toMatchObject([{ msg: ROOM_MADE, snapshots: 1 }]);
    await Promise.all([one.capacity.admit(), other.capacity.admit()]);
    expect((await d.held()).snapshots).toBe(3);
    expect([...one.lines, ...other.lines]).toHaveLength(1);
  });

  it("goes on letting commits in where another is removing what it found", async () => {
    const { d, commits, size } = await unread("room-other", 2);
    const { capacity, lines } = processOf(d, size);
    const removal = await holdRemoval(d.database, commits[0] ?? "");
    try {
      // What it finds is in the hands of the other, so nothing goes by this process: that is no
      // sign that nothing may, for the commit after this one.
      await capacity.admit();
      await capacity.idle();
      await capacity.admit();
      await capacity.idle();
    } finally {
      await removal.finish();
    }
    await capacity.admit();
    expect((await d.held()).snapshots).toBe(1);
    expect(lines).toEqual([]);
  });

  it("ends with the index it is at when it stops", async () => {
    const { d } = await unread("room-stops", 4);
    const { capacity } = processOf(d, 1);
    await capacity.admit();
    await capacity.close();
    const { snapshots } = await d.held();
    expect(snapshots).toBeGreaterThanOrEqual(3);
    await capacity.admit();
    await capacity.idle();
    expect((await d.held()).snapshots).toBe(snapshots);
  });
});
