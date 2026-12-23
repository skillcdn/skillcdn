import { ROOT_PATH } from "@skillcdn/core";
import {
  createDatabase,
  type Database,
  getRepoUsage,
  getServiceUsage,
  listTopRepositories,
} from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as z from "zod";
import type { Mount } from "./mounts/mount-service.js";
import { OTHER_APP, UsageRecorder } from "./stats/usage-recorder.js";
import { standingClock } from "./testing/clock.js";
import { type DatabaseLine, databaseLine } from "./testing/database-line.js";
import { createFixtureHost, fixtureCommits } from "./testing/fixture-host.js";
import { createHarness } from "./testing/harness.js";
import { recordingLogger } from "./testing/logs.js";
import { repoOf } from "./testing/mounts.js";
import { call } from "./testing/tool-text.js";

let testDatabase: TestDatabase;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});

afterAll(async () => {
  await testDatabase?.drop();
});

const DAY = "2026-07-04";
const noonOf = (day: string): string => `${day}T12:00:00Z`;

/** What counts for a deployment, on a clock that stands at noon of `day` until a test moves it. */
function recorder(day = DAY, options: { maxBuffered?: number; database?: Database } = {}) {
  const { logger, lines } = recordingLogger();
  const clock = standingClock(noonOf(day));
  const { database } = testDatabase;
  const stats = new UsageRecorder({ database, clock, logger, ...options });
  return { stats, logs: lines, nextDay: () => clock.advance(86_400_000) };
}

/** What the deployment counted on a day, of these metrics or of all. */
const serviceUsage = async (day: string, ...metrics: string[]) =>
  (await getServiceUsage(testDatabase.database, { from: day, to: day })).filter(
    (total) => metrics.length === 0 || metrics.includes(total.metric),
  );

/** What a repository of `acme` was counted for on a day, of these metrics or of all. */
async function repoUsage(name: string, day: string, ...metrics: string[]) {
  const repo = await repoOf(testDatabase.database, name);
  const scope = { accountId: repo.accountId, repoId: repo.id };
  const totals = await getRepoUsage(testDatabase.database, scope, { from: day, to: day });
  return totals.filter((total) => metrics.length === 0 || metrics.includes(total.metric));
}

/** A mount of `single-skill`, which an earlier test of this file has had written down. */
async function mountOfSingleSkill(): Promise<Mount> {
  const repo = await repoOf(testDatabase.database, "single-skill");
  return {
    address: { host: "gh", owner: "acme", repo: "single-skill", ref: undefined, path: ROOT_PATH },
    coordinates: { host: "gh", owner: "acme", repo: "single-skill" },
    repo,
    commit: "c".repeat(40),
    previousCommit: undefined,
    limits: {},
    verified: false,
    image: undefined,
    trustedUntil: undefined,
    visibility: "public",
    repository: "acme/single-skill",
    description: undefined,
    sourceUrl: (path) => `https://github.com/acme/single-skill/blob/main/${path}`,
    rawUrl: (path) => `https://raw.githubusercontent.com/acme/single-skill/main/${path}`,
  };
}

describe("usage statistics", () => {
  it("count connections, tool calls, skill loads and file reads of an MCP session, per repository and day", async () => {
    const { stats } = recorder();
    const commit = fixtureCommits("stats").main;
    const h = createHarness(testDatabase, { host: createFixtureHost("stats"), stats });

    const client = await h.connect(`/gh/acme/multi-skill@${commit}/skills`);
    await client.listTools();
    await call(client, "browse_repo", {});
    await call(client, "search_repo", { query: "release" });
    await call(client, "load_skill", { path: "skills/release-notes/SKILL.md" });
    await call(client, "load_skill", { path: "skills/no-such-skill/SKILL.md" });
    await call(client, "read_repo_file", { path: "skills/release-notes/SKILL.md" });
    await call(client, "read_repo_file", { path: "skills/release-notes/references/style.md" });
    // The next page of a file is the same read.
    await call(client, "read_repo_file", {
      path: "skills/release-notes/references/style.md",
      offset: 10,
      limit: 20,
    });
    // The skills extension reads from the same index and counts the same way: a skill's
    // document is a load of the skill, whichever way it is asked for, and any other file a
    // read of its path.
    const skillUri = "skill://gh/acme/multi-skill/skills/release-notes/SKILL.md";
    await client.request(
      { method: "skills/get", params: { uri: skillUri } },
      z.looseObject({ skill: z.looseObject({ uri: z.string() }) }),
    );
    await client.readResource({ uri: skillUri });
    await client.readResource({
      uri: "skill://gh/acme/multi-skill/skills/release-notes/references/style.md",
    });
    await client.close();
    const again = await h.connect("/gh/acme/multi-skill");
    await again.close();

    // A read through the REST API is counted as a tool call is, by its route.
    await h.request(`/api/v1/mounts/gh/acme/multi-skill@${commit}`);
    await h.snapshots.idle();
    await stats.flush();

    const calls = [
      { metric: "tool_call", subject: "browse_repo", count: 1 },
      { metric: "tool_call", subject: "load_skill", count: 2 },
      { metric: "tool_call", subject: "read_repo_file", count: 3 },
      { metric: "tool_call", subject: "resources/read", count: 2 },
      { metric: "tool_call", subject: "rest/mounts", count: 1 },
      { metric: "tool_call", subject: "search_repo", count: 1 },
      { metric: "tool_call", subject: "skills/get", count: 1 },
    ];
    expect(await repoUsage("multi-skill", DAY)).toEqual([
      { metric: "connection", subject: "", count: 2 },
      // By where the file and the skill live in the repository, not by how they were mounted.
      { metric: "file_read", subject: "skills/release-notes/references/style.md", count: 2 },
      { metric: "skill_load", subject: "skills/release-notes", count: 4 },
      ...calls,
    ]);
    // The deployment's totals: the same, without a path, which would name the repository.
    expect(await serviceUsage(DAY)).toEqual([
      { day: DAY, metric: "connection", subject: "", count: 2 },
      { day: DAY, metric: "file_read", subject: "", count: 2 },
      { day: DAY, metric: "skill_load", subject: "", count: 4 },
      ...calls.map((call) => ({ day: DAY, ...call })),
    ]);

    // Counting on: totals add up, they do not replace.
    const third = await h.connect("/gh/acme/multi-skill");
    await third.close();
    await stats.close();
    expect(
      await listTopRepositories(testDatabase.database, {
        metric: "connection",
        from: DAY,
        to: DAY,
        limit: 5,
      }),
    ).toEqual([{ host: "gh", owner: "Acme", name: "multi-skill", count: 3 }]);
  });

  it("count reads through the REST API as tool calls, by route, with the app the user agent names", async () => {
    const day = "2026-09-14";
    const { stats, nextDay } = recorder(day);
    const commit = fixtureCommits("stats-rest").main;
    const h = createHarness(testDatabase, { host: createFixtureHost("stats-rest"), stats });
    const read = (path: string, agent: string, peer = "203.0.113.9") =>
      h.request(path, { headers: { "user-agent": agent } }, { peer });
    const at = `/gh/acme/multi-skill@${commit}`;
    const cli = "skillcdn-cli/0.2.0 (node 24.0.0; linux)";
    await read(`/api/v1/mounts${at}`, cli);
    await h.snapshots.idle();
    await read(`/api/v1/browse${at}`, cli);
    await read(`/api/v1/find${at}?query=release`, cli);
    await read(`/api/v1/skills${at}?path=skills/release-notes/SKILL.md`, cli);
    // A skill that is not there is a call and no load.
    await read(`/api/v1/skills${at}?path=skills/no-such-skill/SKILL.md`, cli);
    await read(`/api/v1/files${at}?path=skills/release-notes/references/style.md`, cli);
    // The next page of a file is the same read; a skill's document read as a file is a load of
    // the skill, as over MCP.
    await read(
      `/api/v1/files${at}?path=skills/release-notes/references/style.md&offset=10&limit=20`,
      cli,
    );
    await read(`/api/v1/files${at}?path=skills/release-notes/SKILL.md`, cli);
    // A person looking from a browser, and another program.
    const browser =
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
    await read(`/api/v1/mounts${at}`, browser, "203.0.113.10");
    await read(`/api/v1/mounts${at}`, "curl/8.5.0", "203.0.113.11");
    await stats.flush();

    expect(await repoUsage("multi-skill", day)).toEqual([
      { metric: "file_read", subject: "skills/release-notes/references/style.md", count: 1 },
      { metric: "skill_load", subject: "skills/release-notes", count: 2 },
      { metric: "tool_call", subject: "rest/browse", count: 1 },
      { metric: "tool_call", subject: "rest/files", count: 3 },
      { metric: "tool_call", subject: "rest/find", count: 1 },
      { metric: "tool_call", subject: "rest/mounts", count: 3 },
      { metric: "tool_call", subject: "rest/skills", count: 2 },
    ]);

    // The next day, the clients of the first are a count, by the app each named.
    nextDay();
    await read(`/api/v1/mounts${at}`, cli);
    await stats.close();
    expect(await serviceUsage(day, "client", "client_app")).toEqual([
      { day, metric: "client", subject: "", count: 3 },
      { day, metric: "client_app", subject: "browser", count: 1 },
      { day, metric: "client_app", subject: "curl", count: 1 },
      { day, metric: "client_app", subject: "skillcdn-cli", count: 1 },
    ]);
  });

  it("count distinct clients by a keyed hash of their address, folded when the day is over", async () => {
    const [day, next] = ["2026-07-10", "2026-07-11"];
    const { stats, logs, nextDay } = recorder(day);
    const commit = fixtureCommits("stats-clients").main;
    const h = createHarness(testDatabase, { host: createFixtureHost("stats-clients"), stats });
    const address = `/gh/acme/multi-skill@${commit}/skills`;

    // Two clients at one address, one of them twice; a client that says nothing about itself.
    for (const peer of ["203.0.113.7", "203.0.113.7", "2001:db8::1", undefined]) {
      const client = await h.connect(address, peer === undefined ? {} : { peer });
      await call(client, "browse_repo", {});
      await client.close();
    }
    // A client of the current revision, which has no handshake and names its app in every
    // request instead.
    const modern = await h.connect(address, { peer: "198.51.100.5", revision: "current" });
    await call(modern, "browse_repo", {});
    await modern.close();
    await h.snapshots.idle();
    await stats.flush();

    const clientsOn = (on: string) => repoUsage("multi-skill", on, "client");
    // Today is still being counted: nothing to show yet, and nothing stored that names a client.
    expect(await clientsOn(day)).toEqual([]);
    expect(JSON.stringify(logs)).not.toContain("203.0.113.7");

    // The next day, the first write folds the day before into a count.
    nextDay();
    const again = await h.connect(address, { peer: "203.0.113.7" });
    await again.close();
    await stats.close();
    expect(await clientsOn(day)).toEqual([{ metric: "client", subject: "", count: 3 }]);
    expect(await clientsOn(next)).toEqual([]);
    // The deployment counts the same clients once each, whatever they used, by the app they
    // named: the one in the handshake and the one in the request alike.
    expect(await serviceUsage(day, "client", "client_app")).toEqual([
      { day, metric: "client", subject: "", count: 3 },
      { day, metric: "client_app", subject: "skillcdn-test", count: 3 },
    ]);
    expect(logs.filter((line) => line.level === 40)).toEqual([]);
  });

  it("writes early when many counters pile up, and survives a database that refuses", async () => {
    const { stats, logs } = recorder(DAY, { maxBuffered: 2 });
    const h = createHarness(testDatabase, { host: createFixtureHost("stats-early"), stats });
    const client = await h.connect(`/gh/acme/single-skill@${fixtureCommits("stats-early").main}`);
    await call(client, "browse_repo", {});
    await call(client, "read_repo_file", { path: "SKILL.md" });
    await client.close();
    await h.snapshots.idle();
    await stats.flush();
    expect(logs.filter((line) => line.level === 40)).toEqual([]);

    // A database that cannot be reached: the counts are lost, the caller never notices.
    const unreachable = createDatabase({
      connectionString: "postgres://nobody:nothing@127.0.0.1:1/nowhere",
      maxConnections: 1,
      applicationName: "skillcdn-test",
    });
    const { logger, lines } = recordingLogger();
    const lost = new UsageRecorder({
      database: unreachable,
      clock: standingClock(noonOf(DAY)),
      logger,
    });
    const mount = await mountOfSingleSkill();
    lost.count(mount, "connection");
    await expect(lost.close()).resolves.toBeUndefined();
    expect(lines.map((line) => line.msg)).toEqual(["usage counts were not written"]);
    await unreachable.close();

    // What is not public is not counted for the public; it counts for the deployment, whose
    // totals name no repository.
    const serviceConnections = async () => (await serviceUsage(DAY, "connection"))[0]?.count ?? 0;
    const before = await serviceConnections();
    const { stats: careful } = recorder();
    const { repository } = mount.repo;
    careful.count(
      { ...mount, repo: { ...mount.repo, repository: { ...repository, visibility: "private" } } },
      "connection",
    );
    await careful.close();
    expect(await repoUsage("single-skill", DAY, "connection")).toEqual([
      { metric: "connection", subject: "", count: 1 },
    ]);
    expect(await serviceConnections()).toBe(before + 1);
  });

  it("writes down the names of client apps, as many as the bound allows, and the rest as other", async () => {
    const day = "2026-07-20";
    const { stats, nextDay } = recorder(day);
    const mount = await mountOfSingleSkill();
    // 203 clients at addresses of their own: 201 apps with names of their own, of which the
    // last is past the bound; one that names nothing; one that names the first app again.
    for (let index = 0; index < 203; index += 1) {
      const app = index === 201 ? undefined : index === 202 ? "App 0" : `App ${index}`;
      stats.client(mount, `10.0.${Math.floor(index / 256)}.${index % 256}`, app);
    }
    nextDay();
    await stats.close();

    const apps = await serviceUsage(day, "client_app");
    expect(apps).toHaveLength(202);
    expect(apps.reduce((sum, total) => sum + total.count, 0)).toBe(203);
    expect(apps.find((total) => total.subject === "app 0")?.count).toBe(2);
    expect(apps.find((total) => total.subject === OTHER_APP)?.count).toBe(1);
    expect(apps.find((total) => total.subject === "")?.count).toBe(1);
    expect(apps.find((total) => total.subject === "app 200")).toBeUndefined();
  });
});

describe("usage statistics over a database that was away for a moment", () => {
  let line: DatabaseLine;
  beforeAll(async () => {
    line = await databaseLine(testDatabase);
  });
  afterAll(async () => {
    await line?.close();
  });
  /** What is written while the database is away, which is then back. */
  const lose = async (stats: UsageRecorder): Promise<void> => {
    await line.cut();
    await stats.flush();
    await line.restore();
  };

  it("fold the clients of a day that is over once it is back", async () => {
    const day = "2026-08-01";
    const { stats, nextDay } = recorder(day, { database: line.database });
    stats.client(await mountOfSingleSkill(), "10.0.0.1");
    await stats.flush();
    nextDay();
    await lose(stats);
    expect(await serviceUsage(day)).toEqual([]);
    await stats.flush();
    expect(await serviceUsage(day, "client")).toMatchObject([{ count: 1 }]);
    expect(await repoUsage("single-skill", day)).toMatchObject([{ metric: "client", count: 1 }]);
    await stats.close();
  });

  it("count a client that comes back after what was written of it was lost", async () => {
    const day = "2026-08-10";
    const { stats, nextDay } = recorder(day, { database: line.database });
    const mount = await mountOfSingleSkill();
    await stats.flush();
    stats.client(mount, "10.0.0.2", "an app");
    await lose(stats);
    // Once it is written, a client that comes again is not a new one.
    for (const _again of [1, 2]) {
      stats.client(mount, "10.0.0.2", "an app");
      await stats.flush();
    }
    nextDay();
    await stats.close();
    expect(await serviceUsage(day, "client", "client_app")).toMatchObject([
      { metric: "client", count: 1 },
      { metric: "client_app", subject: "an app", count: 1 },
    ]);
    expect(await repoUsage("single-skill", day)).toMatchObject([{ metric: "client", count: 1 }]);
  });
});
