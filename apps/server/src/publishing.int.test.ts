import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import {
  PUBLISH_OTHERS_NAMED,
  restDirectoryPacksSchema,
  restManageSummarySchema,
  restMountSchema,
  restPackSchema,
  restPacksSchema,
  restPublicationsSchema,
  restPublishedSchema,
  restPublishRefusedSchema,
  restSearchSchema,
  restWithdrawnSchema,
} from "@skillcdn/core";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { unpackTar } from "@skillcdn/indexer";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HUB_DEFAULTS } from "./config/config.js";
import { CORNER } from "./publish/store.js";
import { ADMIN, operator, operatorReads, packToken, recorded } from "./testing/accounts.js";
import { createHarness, type Harness, type HarnessOptions } from "./testing/harness.js";
import { type Files, packWithOriginal, tarOf, writePack } from "./testing/local-packs.js";
import { bearer, codeOf, HERE, limitsOf, THERE } from "./testing/requests.js";

// A deployment that takes packs published to its own directory (ADR-0173): an archive put at a
// pack's address is checked and swapped in at once, the commit it makes is what the next request
// starts from, the tree before is kept and can be put back, a pack is withdrawn, and a record
// says who did what. Who may is decided before anything of the pack is looked at: a token made to
// publish at the address, and nothing else; the operator's token is taken at the admin API alone,
// where a kept tree is put back and a pack withdrawn. Every test has a directory of its own; all
// share one database.

/** The label of the token that publishes where a test names none. */
const PUBLISHER = "the harbour's publisher";
const INDEXED_WITHIN = { timeout: 15_000, interval: 50 };
const WHEN = Date.parse("2026-05-01T00:00:00Z");

let testDatabase: TestDatabase;
const roots: string[] = [];
beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});
afterAll(async () => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
  await testDatabase?.drop();
});

function directory(): string {
  const root = mkdtempSync(join(tmpdir(), "skillcdn-publish-"));
  roots.push(root);
  return root;
}

/**
 * A harness that takes published packs into a directory of its own. Its clock moves a
 * millisecond with every look, and what the server remembers is believed for a day: nothing
 * ends by time within a test, so what a publish does not end stays.
 */
function publishing(options: HarnessOptions = {}): Harness & { readonly root: string } {
  const root = options.packsRoot ?? directory();
  let now = WHEN;
  const h = createHarness(testDatabase, {
    packsRoot: root,
    packsPublish: {},
    adminToken: ADMIN,
    ttlMs: 86_400_000,
    clock: {
      now: () => {
        now += 1;
        return new Date(now);
      },
    },
    ...options,
  });
  return { ...h, root };
}

/**
 * The token that publishes where a test names none: one that may publish anywhere in the
 * directory, made once for a harness by its operator.
 */
const publishers = new WeakMap<Harness, Promise<{ token: string; id: string }>>();
function publisher(h: Harness): Promise<{ token: string; id: string }> {
  const made =
    publishers.get(h) ??
    // Without an end, as a publisher held for every test of a harness is.
    packToken(h, { address: "/local", label: PUBLISHER, may: "publish", expiresInDays: null });
  publishers.set(h, made);
  return made;
}

async function put(
  h: Harness,
  address: string,
  body: Uint8Array | ReadableStream<Uint8Array>,
  token?: string,
): Promise<Response> {
  return h.request(`/api/v1/packs${address}`, {
    method: "PUT",
    headers: bearer(token ?? (await publisher(h)).token),
    body,
    // A body that is a stream is sent as it is read.
    ...(body instanceof ReadableStream ? { duplex: "half" } : {}),
  } as RequestInit);
}

async function published(h: Harness, address: string, files: Files, token?: string) {
  const response = await put(h, address, await tarOf(files), token);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  return restPublishedSchema.parse(await response.json());
}

async function mountOf(h: Harness, address: string, token?: string) {
  const response = await h.request(
    `/api/v1/mounts${address}`,
    token === undefined ? {} : { headers: bearer(token) },
  );
  expect(response.status).toBe(200);
  return restMountSchema.parse(await response.json());
}

/** The mount once the index of `commit` is what it is served from. */
async function served(h: Harness, address: string, commit: string, token?: string) {
  await expect
    .poll(async () => {
      const body = await mountOf(h, address, token);
      return body.index.status === "ready" && body.newest === null && body.commit === commit;
    }, INDEXED_WITHIN)
    .toBe(true);
}

async function chapter(h: Harness, address: string): Promise<string> {
  const response = await h.request(`/api/v1/files${address}?path=docs/tides.md`);
  expect(response.status).toBe(200);
  return response.text();
}

/** The operator's side: a version of a pack put back, and a pack withdrawn. */
const restore = (h: Harness, address: string, version: string | undefined) =>
  operator(h, "POST", `/packs${address}/versions/${encodeURIComponent(version ?? "")}/restore`);
const withdraw = (h: Harness, address: string) => operator(h, "DELETE", `/packs${address}`);

/** The pack as its publisher reads it back, with the token that publishes by default. */
async function readBack(h: Harness, address: string) {
  const response = await h.request(`/api/v1/packs${address}`, {
    headers: bearer((await publisher(h)).token),
  });
  expect(response.status).toBe(200);
  return restPackSchema.parse(await response.json());
}

const publications = async (h: Harness, query: string) =>
  restPublicationsSchema.parse(await operatorReads(h, `/publications?${query}`));
const recordOf = (h: Harness, address: string) =>
  publications(h, `address=${encodeURIComponent(address)}`);

/** What lies under the server's corner of a directory, at one level. */
const cornerOf = (root: string, ...parts: string[]): string[] => {
  const path = join(root, CORNER, ...parts);
  return existsSync(path) ? readdirSync(path).sort() : [];
};

/** A body that sends `first` and then waits for `finish` before it sends the rest. */
function stalled(bytes: Uint8Array): { body: ReadableStream<Uint8Array>; finish: () => void } {
  let finish: () => void = () => undefined;
  const waiting = new Promise<void>((done) => {
    finish = done;
  });
  let sent = false;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (!sent) {
        sent = true;
        controller.enqueue(bytes.subarray(0, 512));
        return;
      }
      await waiting;
      controller.enqueue(bytes.subarray(512));
      controller.close();
    },
  });
  return { body, finish };
}

describe("publishing a pack to the deployment's directory", () => {
  it("puts a pack that was not there in place, and serves it over REST and MCP", async () => {
    const h = publishing();
    const address = "/local/harbour/charts";
    const answer = await published(
      h,
      address,
      packWithOriginal("Charts", "The east quay floods first."),
    );
    expect(answer).toMatchObject({
      address,
      outcome: "published",
      unchanged: false,
      previousCommit: null,
      files: 4,
      leftOut: [],
      notes: [],
      warnings: [],
      truncated: false,
      index: `/api/v1/mounts${address}`,
      changes: {
        // Nothing was there before it, and what it adds is named (ADR-0174).
        first: true,
        rules: { added: ["SKILLCDN.md"], changed: [], removed: [], total: 1 },
        skills: { added: [], changed: [], removed: [], total: 0 },
        scripts: { items: [], total: 0 },
        others: {
          added: ["docs/README.md", "docs/sources/tides.pdf", "docs/tides.md"],
          changed: [],
          removed: [],
          total: 3,
        },
      },
    });
    expect(answer.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(answer.version).toMatch(/^\d{8}T\d{9}Z-[0-9a-f]{8}$/);
    // The tree is where every reader of the directory reads it, and nothing is left unpacked.
    expect(readFileSync(join(h.root, "harbour", "charts", "docs", "tides.md"), "utf8")).toContain(
      "The east quay floods first.",
    );
    expect(cornerOf(h.root, "staging")).toEqual([]);
    expect(cornerOf(h.root, "swapping", "harbour")).toEqual([]);
    expect(cornerOf(h.root, "current", "harbour")).toEqual(["charts.json"]);

    await served(h, address, answer.commit ?? "");
    expect(await chapter(h, address)).toContain("The east quay floods first.");
    const client = await h.connect(address);
    expect(client.getInstructions() ?? "").toContain(`(commit ${answer.commit?.slice(0, 7)}`);
    await client.close();

    // Read back as its publisher sees it.
    expect(await readBack(h, address)).toEqual({
      address,
      commit: answer.commit,
      published: {
        id: answer.version,
        commit: answer.commit,
        publishedAt: expect.any(String),
        publishedBy: {
          kind: "token",
          id: (await publisher(h)).id,
          label: PUBLISHER,
          account: null,
        },
        files: 4,
        bytes: answer.bytes,
      },
      versions: [],
      index: `/api/v1/mounts${address}`,
    });
  });

  it("serves the commit of a second publish at once, without waiting for the time of a ref", async () => {
    const h = publishing();
    const address = "/local/harbour/notices";
    const first = await published(
      h,
      address,
      packWithOriginal("Notices", "The lock opens at dawn."),
    );
    // The second follows at once, before the first is indexed and long before a ref's time is up.
    const second = await published(
      h,
      address,
      packWithOriginal("Notices", "The lock opens at noon."),
    );
    expect(second.outcome).toBe("published");
    expect(second.commit).not.toBe(first.commit);
    expect(second.previousCommit).toBe(first.commit);
    expect(second.changes).toMatchObject({
      first: false,
      rules: { total: 0 },
      skills: { total: 0 },
      others: { added: [], changed: ["docs/tides.md"], removed: [], total: 1 },
    });
    // The address resolves to the new commit from the next request on.
    const now = await mountOf(h, address);
    expect(now.newest?.commit ?? now.commit).toBe(second.commit);
    await served(h, address, second.commit ?? "");
    expect(await chapter(h, address)).toContain("The lock opens at noon.");
    // The tree before is kept, beside its manifest.
    expect(cornerOf(h.root, "versions", "harbour", "notices")).toEqual([first.version]);
    const record = await recordOf(h, address);
    expect(record.items.map((row) => [row.action, row.outcome, row.commitAfter])).toEqual([
      ["publish", "published", second.commit],
      ["publish", "published", first.commit],
    ]);
    expect(record.items[0]).toMatchObject({
      address,
      by: { kind: "token", id: (await publisher(h)).id, label: PUBLISHER, account: null },
      commitBefore: first.commit,
      version: second.version,
      files: 4,
      diagnostics: 0,
      reason: null,
      changes: second.changes,
    });
  });

  it("swaps nothing when every file is as it is in place, whatever times the archive gives", async () => {
    const h = publishing();
    const address = "/local/harbour/tides";
    const files = packWithOriginal("Tides", "Spring tides follow the new moon.");
    const first = await published(h, address, files);
    const again = await put(h, address, gzipSync(await tarOf(files, WHEN + 86_400_000)));
    expect(again.status).toBe(200);
    const answer = restPublishedSchema.parse(await again.json());
    expect(answer).toMatchObject({
      outcome: "unchanged",
      unchanged: true,
      commit: first.commit,
      previousCommit: first.commit,
      version: first.version,
      changes: { first: false, rules: { total: 0 }, skills: { total: 0 }, others: { total: 0 } },
    });
    expect(cornerOf(h.root, "versions", "harbour")).toEqual([]);
    expect(cornerOf(h.root, "staging")).toEqual([]);

    // A chapter changes and the original beside it does not: the original, which the reading
    // rules tell by its size and time, is the same file in the new commit, though this archive
    // gives it another time.
    const next = await put(
      h,
      address,
      await tarOf(
        packWithOriginal("Tides", "Neap tides follow the half moon."),
        WHEN + 172_800_000,
      ),
    );
    const changed = restPublishedSchema.parse(await next.json());
    expect(changed.outcome).toBe("published");
    const manifest = JSON.parse(
      readFileSync(join(h.root, CORNER, "current", "harbour", "tides.json"), "utf8"),
    ) as { files: { path: string; mtimeMs: number }[] };
    const timeOf = (path: string) => manifest.files.find((file) => file.path === path)?.mtimeMs;
    expect(timeOf("docs/sources/tides.pdf")).toBe(WHEN);
    expect(timeOf("docs/tides.md")).toBe(WHEN + 172_800_000);

    // An original whose bytes change under the same size and time is another file.
    const swapped = await published(
      h,
      address,
      packWithOriginal("Tides", "Neap tides follow the half moon.", {
        "docs/sources/tides.pdf": "%PDF-1.7 another",
      }),
    );
    expect(swapped.outcome).toBe("published");
    expect(swapped.commit).not.toBe(changed.commit);
  });

  it("refuses a pack with a diagnostic, an archive with a path of no pack and a tree that is no pack, with nothing changed", async () => {
    const h = publishing({ packsPublish: { maxFileBytes: 2048 } });
    const address = "/local/harbour/pilots";
    const first = await published(
      h,
      address,
      packWithOriginal("Pilots", "Pilots board at the fairway buoy."),
    );
    const before = readFileSync(join(h.root, "harbour", "pilots", "docs", "tides.md"), "utf8");

    const broken = await put(
      h,
      address,
      await tarOf(
        packWithOriginal("Pilots", "Pilots board at the breakwater.", {
          "docs/broken.md": "# Broken\n\nSee [the chart](charts/missing.md).\n",
          "docs/README.md": "# Pilots\n\n- tides.md\n- broken.md\n",
        }),
      ),
    );
    expect(broken.status).toBe(422);
    const refusal = restPublishRefusedSchema.parse(await broken.json());
    expect(refusal.error.code).toBe("publish.check_failed");
    expect(refusal.error.total).toBe(1);
    expect(refusal.error.failures).toEqual([
      expect.objectContaining({ path: "docs/broken.md", code: "link_missing" }),
    ]);
    // The publish and the refusal are both events of the audit record, as the token (ADR-0182).
    expect(
      (await recorded(testDatabase)).filter(
        (event) => event.target === address && event.action === "pack.published",
      ),
    ).toMatchObject([
      {
        actorKind: "token",
        actorLabel: PUBLISHER,
        outcome: "done",
        details: { version: first.version, unchanged: false },
      },
      { actorKind: "token", outcome: "refused", details: { code: "publish.check_failed" } },
    ]);

    const hostile = await put(
      h,
      address,
      await tarOf({
        ...packWithOriginal("Pilots", "x"),
        "docs/a:b.md": "# A name not every disk holds\n",
      }),
    );
    expect(hostile.status).toBe(422);
    const named = restPublishRefusedSchema.parse(await hostile.json());
    expect(named.error.code).toBe("publish.archive_refused");
    expect(named.error.failures).toEqual([
      expect.objectContaining({ path: "docs/a:b.md", code: "path_unportable" }),
    ]);

    const large = await put(
      h,
      address,
      await tarOf({
        ...packWithOriginal("Pilots", "x"),
        "docs/large.md": `# Large\n\n${"tide ".repeat(600)}\n`,
      }),
    );
    expect(large.status).toBe(422);
    expect(restPublishRefusedSchema.parse(await large.json()).error.failures).toEqual([
      expect.objectContaining({ path: "docs/large.md", code: "file_too_large" }),
    ]);

    const nothing = await put(h, address, await tarOf({ "notes.txt": "no pack at all" }));
    expect(nothing.status).toBe(422);
    expect(restPublishRefusedSchema.parse(await nothing.json()).error).toMatchObject({
      code: "publish.no_pack",
      failures: [],
      total: 0,
    });

    const garbage = await put(h, address, new TextEncoder().encode("this is no archive"));
    expect(garbage.status).toBe(422);
    expect(restPublishRefusedSchema.parse(await garbage.json()).error.code).toBe(
      "publish.archive_refused",
    );

    // Nothing changed: the tree, the commit served, the versions; nothing is left unpacked.
    expect(readFileSync(join(h.root, "harbour", "pilots", "docs", "tides.md"), "utf8")).toBe(
      before,
    );
    expect(existsSync(join(h.root, "harbour", "pilots", "docs", "broken.md"))).toBe(false);
    expect(cornerOf(h.root, "staging")).toEqual([]);
    expect(cornerOf(h.root, "versions", "harbour")).toEqual([]);
    const now = await mountOf(h, address);
    expect(now.newest?.commit ?? now.commit).toBe(first.commit);
    // Each is in the record, with why.
    const record = await recordOf(h, address);
    expect(record.items.map((row) => [row.outcome, row.reason, row.diagnostics])).toEqual([
      ["refused", "publish.archive_refused", 1],
      ["refused", "publish.no_pack", 0],
      ["refused", "publish.archive_refused", 1],
      ["refused", "publish.archive_refused", 1],
      ["refused", "publish.check_failed", 1],
      ["published", null, 0],
    ]);
  });

  it("leaves out what a reader of a directory leaves out, and says so", async () => {
    const h = publishing();
    const answer = await published(
      h,
      "/local/harbour/berths",
      packWithOriginal("Berths", "Berth nine takes the deepest draught.", {
        ".git/HEAD": "ref: refs/heads/main\n",
        "node_modules/left/index.js": "module.exports = 1;\n",
        "skills/mooring/SKILL.md":
          "---\nname: mooring\ndescription: Moors a vessel at a berth of the harbour, step by step.\n---\n# Mooring\n\nRun scripts/lines.sh.\n",
        "skills/mooring/scripts/lines.sh": "#!/bin/sh\necho lines\n",
      }),
    );
    expect(answer.leftOut).toEqual([".git", "node_modules"]);
    expect(answer.files).toBe(6);
    expect(existsSync(join(h.root, "harbour", "berths", ".git"))).toBe(false);
    expect(existsSync(join(h.root, "harbour", "berths", "node_modules"))).toBe(false);
    // What an agent would take as instructions, or run, is named apart from the other files.
    expect(answer.changes).toEqual({
      first: true,
      rules: { added: ["SKILLCDN.md"], changed: [], removed: [], total: 1 },
      skills: { added: ["skills/mooring"], changed: [], removed: [], total: 1 },
      scripts: { items: ["skills/mooring/scripts/lines.sh"], total: 1 },
      others: {
        added: ["docs/README.md", "docs/sources/tides.pdf", "docs/tides.md"],
        changed: [],
        removed: [],
        total: 3,
      },
    });
  });

  it("names the other files a publish changes as far as their bound, and counts the rest", async () => {
    const h = publishing();
    const address = "/local/harbour/buoys";
    const page = (index: number): string => `docs/buoy-${String(index).padStart(2, "0")}.md`;
    const buoys = (count: number, colour: string): Record<string, string> =>
      Object.fromEntries(
        Array.from({ length: count }, (_, index) => [
          page(index),
          `# Buoy ${index}\n\nIt is ${colour}.\n`,
        ]),
      );
    await published(
      h,
      address,
      packWithOriginal("Buoys", "Buoys mark the channel.", buoys(10, "red")),
    );
    const answer = await published(
      h,
      address,
      packWithOriginal(
        "Buoys",
        "Buoys mark the channel.",
        buoys(PUBLISH_OTHERS_NAMED + 5, "green"),
      ),
    );
    const { others } = answer.changes;
    // Ten changed and fifteen added, named in path order across both lists as far as the bound.
    expect(others.total).toBe(PUBLISH_OTHERS_NAMED + 5);
    expect(others.changed).toEqual(Array.from({ length: 10 }, (_, index) => page(index)));
    expect(others.added).toEqual(
      Array.from({ length: PUBLISH_OTHERS_NAMED - 10 }, (_, index) => page(index + 10)),
    );
    expect(others.removed).toEqual([]);
    expect(answer.changes.first).toBe(false);
  });
});

describe("who may publish", () => {
  it("is decided before anything of the pack is looked at: one answer whether or not it is there", async () => {
    const h = publishing({ packsAccess: "token" });
    const there = "/local/harbour/ledger";
    const nothing = "/local/harbour/nothing";
    await published(h, there, packWithOriginal("Ledger", "Dues are paid at the harbour office."));
    const reads = await packToken(h, { address: "/local/harbour" });
    const elsewhere = await packToken(h, { address: "/local/quay", may: "publish" });
    const other = await packToken(h, { address: "/local/harbour/other", may: "publish" });
    const archive = await tarOf(packWithOriginal("Ledger", "Dues are paid at the gate."));

    const asked = async (address: string, headers: Record<string, string>) => {
      const answers: [string, Response][] = [
        [
          "PUT",
          await h.request(`/api/v1/packs${address}`, { method: "PUT", headers, body: archive }),
        ],
        ["GET", await h.request(`/api/v1/packs${address}`, { headers })],
        ["GET archive", await h.request(`/api/v1/packs${address}/archive`, { headers })],
      ];
      return Promise.all(
        answers.map(async ([what, response]) => ({
          what,
          status: response.status,
          challenge: response.headers.get("www-authenticate"),
          cache: response.headers.get("cache-control"),
          body: await response.text(),
        })),
      );
    };

    // Nothing presented: a challenge that says a credential is needed, and nothing else.
    const anonymous = await asked(there, {});
    for (const answer of anonymous) {
      expect(answer.status).toBe(401);
      expect(answer.challenge).toBe('Bearer realm="packs"');
      expect(answer.cache).toBe("no-store");
      expect(JSON.parse(answer.body)).toMatchObject({ error: { code: "auth.required" } });
    }
    expect(await asked(nothing, {})).toEqual(anonymous);

    // Anything presented that may not: a token that reads, one of another owner, one of another
    // pack, the operator's token, which is taken at the admin API and nowhere else, a word that is
    // no token, and a credential of another kind. One answer, for a pack that is there and for a
    // name that is nothing.
    const refused = await asked(there, bearer(reads.token));
    for (const answer of refused) {
      expect(answer.status).toBe(401);
      expect(answer.challenge).toContain('error="invalid_token"');
      expect(JSON.parse(answer.body)).toMatchObject({ error: { code: "auth.invalid_token" } });
    }
    for (const headers of [
      ...[reads.token, elsewhere.token, other.token, ADMIN, "a-word"].map(bearer),
      { authorization: "Basic YS13b3Jk" },
    ]) {
      expect(await asked(there, headers)).toEqual(refused);
      expect(await asked(nothing, headers)).toEqual(refused);
    }
    // Putting a version back and withdrawing are no routes here, whatever is presented: they
    // are the operator's, at the admin API.
    const version = "20260501T000000000Z-00000000";
    for (const token of [ADMIN, (await publisher(h)).token]) {
      for (const [method, path] of [
        ["POST", `${there}/versions/${version}/restore`],
        ["DELETE", there],
      ] as const) {
        const response = await h.request(`/api/v1/packs${path}`, {
          method,
          headers: bearer(token),
        });
        const unknown = await h.request("/api/v1/nothing-at-all", {
          method,
          headers: bearer(token),
        });
        expect([method, response.status]).toEqual([method, 404]);
        expect(await response.text()).toBe(await unknown.text());
      }
    }
    expect(existsSync(join(h.root, "harbour", "ledger"))).toBe(true);
    // Nothing was changed by any of it, and none of it is in the record.
    expect(readFileSync(join(h.root, "harbour", "ledger", "docs", "tides.md"), "utf8")).toContain(
      "harbour office",
    );
    expect((await recordOf(h, there)).items).toHaveLength(1);
    expect(
      h.logs.filter((line) => line.msg === "a request to publish was refused for its credential")
        .length,
    ).toBeGreaterThan(0);
    // No log line holds a token.
    expect(JSON.stringify(h.logs)).not.toContain(reads.token);
    expect(JSON.stringify(h.logs)).not.toContain(ADMIN);
  });

  it("lets a token publish within its reach, read what it published, and nothing more", async () => {
    const h = publishing({ packsAccess: "token" });
    const owner = await packToken(h, {
      address: "/local/pier",
      label: "the pier's agent",
      may: "publish",
    });
    const one = await packToken(h, {
      address: "/local/pier/lights",
      label: "the lights' agent",
      may: "publish",
    });
    // A token of an owner publishes a pack of it that was not there.
    const address = "/local/pier/lights";
    const first = await published(
      h,
      address,
      packWithOriginal("Lights", "The pier light shows green."),
      owner.token,
    );
    // A token of one pack publishes that pack, and no other of the owner.
    const second = await published(
      h,
      address,
      packWithOriginal("Lights", "The pier light shows red."),
      one.token,
    );
    expect(second.previousCommit).toBe(first.commit);
    const beside = await put(
      h,
      "/local/pier/bells",
      await tarOf(packWithOriginal("Bells", "x")),
      one.token,
    );
    expect(beside.status).toBe(401);
    expect(existsSync(join(h.root, "pier", "bells"))).toBe(false);

    // A token that publishes reads its reach too, and fetches the tree; without one the pack
    // is a name that is nothing.
    await served(h, address, second.commit ?? "", one.token);
    expect((await h.request(`/api/v1/mounts${address}`)).status).toBe(404);
    const archive = await h.request(`/api/v1/packs${address}/archive`, {
      headers: bearer(one.token),
    });
    expect(archive.status).toBe(200);
    expect(archive.headers.get("content-type")).toBe("application/x-tar");
    await archive.arrayBuffer();
    // Putting back and withdrawing are the operator's alone, at the admin API: a token that
    // publishes is no operator's there, and the pack stays as it is.
    for (const [method, path] of [
      ["POST", `${address}/versions/${first.version}/restore`],
      ["DELETE", address],
      ["GET", address],
    ] as const) {
      const headers = bearer(owner.token);
      const refused = await h.request(`/admin/v1/packs${path}`, { method, headers });
      expect([method, refused.status]).toEqual([method, 401]);
    }
    expect((await mountOf(h, address, one.token)).commit).toBe(second.commit);
    // The record says which token, by its id and its label, and from where.
    const record = await recordOf(h, address);
    expect(record.items.map((row) => row.by)).toEqual([
      { kind: "token", id: one.id, label: "the lights' agent", account: null },
      { kind: "token", id: owner.id, label: "the pier's agent", account: null },
    ]);
  });

  it("names a pack by an address of the directory, and nothing else", async () => {
    const h = publishing();
    const archive = await tarOf(packWithOriginal("Charts", "x"));
    for (const address of [
      "/local/.skillcdn/staging",
      "/local/harbour/.hidden",
      "/local/harbour/charts@v1",
      "/local/harbour/charts.git",
      "/local/har%2Fbour/charts",
    ]) {
      const response = await put(h, address, archive);
      expect([address, response.status]).toEqual([address, 400]);
      expect(await codeOf(response)).toBe("publish.invalid_address");
    }
    // An address with a path is no route of a pack.
    expect((await put(h, "/local/harbour/charts/docs", archive)).status).toBe(404);
    expect(existsSync(join(h.root, "harbour"))).toBe(false);
    expect(cornerOf(h.root, "staging")).toEqual([]);
  });

  it("has no such routes where publishing is off, and tokens to make for a pack made private", async () => {
    const root = directory();
    writePack(root, "offshore", "charts", packWithOriginal("Charts", "The quay floods first."));
    const h = createHarness(testDatabase, { packsRoot: root, adminToken: ADMIN });
    const address = "/local/offshore/charts";
    const archive = await tarOf(packWithOriginal("Charts", "x"));
    const nothing = await h.request("/api/v1/nothing-at-all", { headers: bearer(ADMIN) });
    for (const response of [
      await put(h, address, archive, "a-word"),
      await h.request(`/api/v1/packs${address}`, { headers: bearer("a-word") }),
      await h.request(`/api/v1/packs${address}/archive`, { headers: bearer("a-word") }),
      await operator(h, "GET", "/publications"),
      await operator(h, "GET", `/packs${address}`),
      await withdraw(h, address),
      await restore(h, address, "20260501T000000000Z-00000000"),
    ]) {
      expect(response.status).toBe(nothing.status);
    }
    expect(nothing.status).toBe(404);
    expect(existsSync(join(root, CORNER))).toBe(false);
    // A pack of the directory may be made private wherever there is one, and read then with a
    // token (ADR-0180): the operator makes tokens there.
    expect((await operator(h, "GET", "/pack-tokens")).status).toBe(200);
    // The packs of the directory are the operator's to list wherever there is a directory.
    expect(restDirectoryPacksSchema.parse(await operatorReads(h, "/packs"))).toEqual({
      items: [
        {
          address,
          commit: null,
          index: null,
          embedding: null,
          published: null,
          versions: [],
          lastPublication: null,
          visibility: { own: null, owner: null, effective: "public", from: "installation" },
        },
      ],
      nextCursor: null,
      total: 1,
      visibility: { default: "public", owners: [] },
    });
  });
});

describe("what one client may ask of the routes that publish (ADR-0165)", () => {
  it("counts every request for its address before its credential is looked at, and says past the count when to ask again", async () => {
    const h = publishing({ rateLimits: limitsOf("publish=4/600") });
    const address = "/local/harbour/gauge";
    const { token } = await publisher(h);
    const from = (peer: string, path: string, init: RequestInit = {}) =>
      h.request(`/api/v1/packs${path}`, init, { peer });

    // A publish, a read back, the archive and a request refused for its credential: each is
    // one of the four the address may ask.
    const archive = await tarOf(packWithOriginal("Gauge", "The gauge reads two metres."));
    const first = await from(HERE, address, {
      method: "PUT",
      headers: bearer(token),
      body: archive,
    });
    expect(first.status).toBe(200);
    expect((await from(HERE, address, { headers: bearer(token) })).status).toBe(200);
    const fetched = await from(HERE, `${address}/archive`, { headers: bearer(token) });
    expect(fetched.status).toBe(200);
    await fetched.arrayBuffer();
    expect((await from(HERE, address, { headers: bearer("a-word") })).status).toBe(401);

    // Past the count the answer is the bucket's, whatever is presented and before it is looked
    // at: the token that may, a word that is none, nothing at all, on every route.
    const changed = await tarOf(packWithOriginal("Gauge", "The gauge reads three metres."));
    const asked: [string, RequestInit][] = [
      [address, { method: "PUT", headers: bearer(token), body: changed }],
      [address, { headers: bearer(token) }],
      [`${address}/archive`, { headers: bearer(token) }],
      [address, { headers: bearer("a-word") }],
      [address, {}],
      ["/local/harbour/nothing", { headers: bearer(token) }],
    ];
    for (const [path, init] of asked) {
      const response = await from(HERE, path, init);
      expect([path, init.method ?? "GET", response.status]).toEqual([
        path,
        init.method ?? "GET",
        429,
      ]);
      const wait = Number(response.headers.get("retry-after"));
      expect(wait).toBeGreaterThanOrEqual(1);
      expect(wait).toBeLessThanOrEqual(600);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("www-authenticate")).toBeNull();
      expect(await response.json()).toEqual({
        error: {
          code: "request.limited",
          message: `Too many requests. Try again in ${wait} seconds.`,
        },
      });
    }
    // The publish that was refused changed nothing and is in no record.
    expect(readFileSync(join(h.root, "harbour", "gauge", "docs", "tides.md"), "utf8")).toContain(
      "two metres",
    );
    expect((await recordOf(h, address)).items).toHaveLength(1);

    // Another address is counted for itself, and the operator's door has a count of its own.
    expect((await from(THERE, address, { headers: bearer(token) })).status).toBe(200);
    const operators = await h.request(
      `/admin/v1/packs${address}`,
      { headers: bearer(ADMIN) },
      { peer: HERE },
    );
    expect(operators.status).toBe(200);
  });

  it("counts nothing where the deployment turned the bucket off", async () => {
    const h = publishing({ rateLimits: limitsOf("publish=off") });
    const { token } = await publisher(h);
    for (let asked = 0; asked < 70; asked += 1) {
      const response = await h.request(
        "/api/v1/packs/local/harbour/nothing",
        { headers: bearer(token) },
        { peer: HERE },
      );
      expect(response.status).toBe(404);
    }
  });
});

describe("one publish of a pack at a time", () => {
  it("answers a second with 409, and more uploads than it unpacks at once with 503", async () => {
    const h = publishing();
    const archive = await tarOf(packWithOriginal("Charts", "The east quay floods first."));
    const first = stalled(archive);
    const second = stalled(archive);
    const one = put(h, "/local/dock/one", first.body);
    const two = put(h, "/local/dock/two", second.body);
    // Both are being unpacked: a second publish of one of them, and a third upload.
    await expect.poll(() => cornerOf(h.root, "staging").length, INDEXED_WITHIN).toBe(2);
    const same = await put(h, "/local/dock/one", archive);
    expect(same.status).toBe(409);
    expect(await codeOf(same)).toBe("publish.in_progress");
    const third = await put(h, "/local/dock/three", archive);
    expect(third.status).toBe(503);
    expect(third.headers.get("retry-after")).toBe("5");
    expect(await codeOf(third)).toBe("publish.busy");
    first.finish();
    second.finish();
    expect((await one).status).toBe(200);
    expect((await two).status).toBe(200);
    // Neither refusal is in the record, and the pack is free again.
    expect((await recordOf(h, "/local/dock/one")).items).toHaveLength(1);
    expect((await recordOf(h, "/local/dock/three")).items).toHaveLength(0);
    expect((await put(h, "/local/dock/three", archive)).status).toBe(200);
  });

  it("changes nothing while another process exchanges the tree, and says when to ask again", async () => {
    const h = publishing();
    const address = "/local/dock/shared";
    const first = await published(h, address, packWithOriginal("Charts", "The lock is shut."));
    // The note another process leaves for as long as its two moves take.
    const note = join(h.root, CORNER, "swapping", "dock", "shared.json");
    writeFileSync(note, '{"version":null}');
    const next = await tarOf(packWithOriginal("Charts", "The lock is open."));
    for (const refused of [await put(h, address, next), await withdraw(h, address)]) {
      expect(refused.status).toBe(503);
      expect(refused.headers.get("retry-after")).toBe("5");
      expect(await codeOf(refused)).toBe("publish.busy");
    }
    expect(cornerOf(h.root, "staging")).toEqual([]);
    expect(await readBack(h, address)).toMatchObject({
      published: { id: first.version },
      versions: [],
    });
    rmSync(note);
    expect((await put(h, address, next)).status).toBe(200);
    expect((await withdraw(h, address)).status).toBe(200);
  });

  it("changes nothing when an upload stops arriving", async () => {
    const h = publishing();
    const archive = await tarOf(packWithOriginal("Charts", "The east quay floods first."));
    let sent = false;
    const failing = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent) {
          controller.error(new Error("the connection was lost"));
          return;
        }
        sent = true;
        controller.enqueue(archive.subarray(0, 700));
      },
    });
    const response = await put(h, "/local/dock/lost", failing);
    expect(response.status).toBe(500);
    expect(await codeOf(response)).toBe("publish.failed");
    expect(existsSync(join(h.root, "dock", "lost"))).toBe(false);
    expect(cornerOf(h.root, "staging")).toEqual([]);
  });

  it("reads on what a refused upload still sends, as far as an upload may go, so that its answer arrives", async () => {
    const h = publishing({ packsPublish: { maxBytes: 100_000 } });
    // No archive from its first block on. A client that is still sending reads no answer.
    const upload = async (chunks: number) => {
      const sent = { chunks: 0, cancelled: false };
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent.chunks === chunks) {
            controller.close();
            return;
          }
          sent.chunks += 1;
          controller.enqueue(new Uint8Array(10_000).fill(0x61));
        },
        cancel() {
          sent.cancelled = true;
        },
      });
      const response = await put(h, "/local/dock/endless", body);
      expect(response.status).toBe(422);
      expect(await codeOf(response)).toBe("publish.archive_refused");
      return { ...sent, connection: response.headers.get("connection") };
    };
    expect(await upload(9)).toEqual({ chunks: 9, cancelled: false, connection: null });
    const endless = await upload(Number.POSITIVE_INFINITY);
    expect(endless).toMatchObject({ cancelled: true, connection: "close" });
    expect(endless.chunks).toBeLessThan(15);
  });
});

describe("the trees before, going back, and withdrawing", () => {
  it("keeps the newest trees before, sends the tree in place as an archive, and puts a kept one back", async () => {
    const h = publishing({ packsPublish: { keep: 2 } });
    const address = "/local/harbour/signals";
    const versions: string[] = [];
    const commits: (string | null)[] = [];
    for (const sentence of ["One flag.", "Two flags.", "Three flags.", "Four flags."]) {
      const answer = await published(h, address, packWithOriginal("Signals", sentence));
      versions.push(answer.version);
      commits.push(answer.commit);
    }
    // Three trees were replaced; the newest two of them are kept.
    expect(cornerOf(h.root, "versions", "harbour", "signals")).toEqual([versions[1], versions[2]]);
    // The operator reads the pack with its kept versions at the admin API, as its publisher
    // reads it back where it was published.
    // The operator's read says besides who reads it (ADR-0180), which the publisher's does not.
    const { visibility, ...back } = restPackSchema.parse(
      await operatorReads(h, `/packs${address}`),
    );
    expect(visibility).toEqual({
      own: null,
      owner: null,
      effective: "public",
      from: "installation",
    });
    expect(back).toEqual(await readBack(h, address));
    expect(back.published?.id).toBe(versions[3]);
    expect(back.versions.map((version) => [version.id, version.commit])).toEqual([
      [versions[2], commits[2]],
      [versions[1], commits[1]],
    ]);

    // The tree in place, as an archive: what a publish of it would send, compressed when asked.
    const { token } = await publisher(h);
    const plain = await h.request(`/api/v1/packs${address}/archive`, {
      headers: { ...bearer(token), "accept-encoding": "identity" },
    });
    expect(plain.status).toBe(200);
    expect(plain.headers.get("content-encoding")).toBeNull();
    expect(plain.headers.get("content-disposition")).toBe('attachment; filename="signals.tar"');
    expect(plain.headers.get("cache-control")).toBe("no-store");
    const pulled = join(directory(), "pulled");
    mkdirSync(pulled);
    const unpacked = await unpackTar({
      source: (async function* () {
        yield new Uint8Array(await plain.arrayBuffer());
      })(),
      directory: pulled,
      limits: { maxBytes: 1_000_000, maxFileBytes: 1_000_000, maxFiles: 100 },
    });
    expect(unpacked.ok && unpacked.value.files.map((file) => file.path)).toEqual([
      "SKILLCDN.md",
      "docs/README.md",
      "docs/sources/tides.pdf",
      "docs/tides.md",
    ]);
    expect(readFileSync(join(pulled, "docs", "tides.md"), "utf8")).toContain("Four flags.");
    const compressed = await h.request(`/api/v1/packs${address}/archive`, {
      headers: { ...bearer(token), "accept-encoding": "gzip" },
    });
    expect(compressed.headers.get("content-encoding")).toBe("gzip");
    await compressed.arrayBuffer();
    // What is pulled, published again as it is, changes nothing.
    const same = await put(
      h,
      address,
      new Uint8Array(
        await (
          await h.request(`/api/v1/packs${address}/archive`, {
            headers: { ...bearer(token), "accept-encoding": "identity" },
          })
        ).arrayBuffer(),
      ),
    );
    expect(restPublishedSchema.parse(await same.json()).outcome).toBe("unchanged");

    // A kept tree is put back as a publish of it: the tree it replaces is kept in its turn.
    const putBack = await restore(h, address, versions[1]);
    expect(putBack.status).toBe(200);
    expect(putBack.headers.get("cache-control")).toBe("no-store");
    const restored = restPublishedSchema.parse(await putBack.json());
    expect(restored).toMatchObject({
      outcome: "restored",
      commit: commits[1],
      previousCommit: commits[3],
      changes: { first: false, others: { changed: ["docs/tides.md"], total: 1 } },
    });
    expect(restored.version).not.toBe(versions[1]);
    await served(h, address, commits[1] ?? "");
    expect(await chapter(h, address)).toContain("Two flags.");
    expect(cornerOf(h.root, "versions", "harbour", "signals")).toEqual([versions[2], versions[3]]);
    // A version that is not kept, or no version's name at all, is nothing.
    for (const version of [
      versions[0],
      versions[1],
      "no-version",
      "20260501T000000000Z-0000000g",
    ]) {
      const response = await restore(h, address, version);
      expect(response.status).toBe(404);
      expect(await codeOf(response)).toBe("publish.not_found");
    }
    // A name that is no pack's is said so, here as where a pack is published.
    const unnamed = await restore(h, "/local/harbour/.hidden", versions[2]);
    expect(unnamed.status).toBe(400);
    expect(await codeOf(unnamed)).toBe("publish.invalid_address");
    const record = await recordOf(h, address);
    expect(record.items[0]).toMatchObject({
      action: "restore",
      outcome: "restored",
      by: { kind: "operator" },
      commitBefore: commits[3],
      commitAfter: commits[1],
      version: restored.version,
    });
  });

  it("puts a kept tree back once, and only while it passes the check a publish of it would", async () => {
    const h = publishing();
    const address = "/local/harbour/bells";
    const first = await published(h, address, packWithOriginal("Bells", "One bell."));
    const second = await published(h, address, packWithOriginal("Bells", "Two bells."));
    // The rules may read a kept tree otherwise than when it was published; so may its files.
    const kept = join(h.root, CORNER, "versions", "harbour", "bells", first.version);
    const page = join(kept, "tree", "docs", "README.md");
    const written = readFileSync(page, "utf8");
    writeFileSync(page, `${written}\nSee [the chart](missing.md).\n`);
    const refused = await restore(h, address, first.version);
    expect(refused.status).toBe(422);
    expect(await codeOf(refused)).toBe("publish.check_failed");
    expect(await readBack(h, address)).toMatchObject({
      published: { id: second.version },
      versions: [{ id: first.version }],
    });

    writeFileSync(page, written);
    expect((await restore(h, address, first.version)).status).toBe(200);
    // It is in place and no longer kept, so that there is nothing to put back a second time.
    expect(cornerOf(h.root, "versions", "harbour", "bells")).toEqual([second.version]);
    expect((await restore(h, address, first.version)).status).toBe(404);
  });

  it("withdraws a pack: its tree leaves the directory, and the server forgets it at once", async () => {
    // On the machine's own clock: what a withdrawal writes down is told from what was known before by its time.
    const h = publishing({
      clock: { now: () => new Date() },
      // An answer of the search is kept for longer than this test runs, unless a pack goes.
      hub: { ...HUB_DEFAULTS, cacheMs: 60_000 },
    });
    const address = "/local/harbour/wrecks";
    const found = async () =>
      restSearchSchema
        .parse(await (await h.request("/api/v1/search?query=wreck+lifted")).json())
        .items.map((item) => item.address);
    const first = await published(
      h,
      address,
      packWithOriginal("Wrecks", "The wreck lies north of the bar."),
    );
    const second = await published(
      h,
      address,
      packWithOriginal("Wrecks", "The wreck was lifted in spring."),
    );
    await served(h, address, second.commit ?? "");
    expect(await found()).toContain(address);

    const response = await withdraw(h, address);
    expect(response.status).toBe(200);
    const withdrawn = restWithdrawnSchema.parse(await response.json());
    expect(withdrawn).toEqual({
      address,
      outcome: "withdrawn",
      commit: second.commit,
      version: second.version,
      files: 4,
      bytes: second.bytes,
    });
    // Gone from where it was served, kept where the operator finds it, with the tree before it.
    expect(existsSync(join(h.root, "harbour", "wrecks"))).toBe(false);
    expect(cornerOf(h.root, "removed", "harbour", "wrecks")).toEqual([second.version]);
    expect(cornerOf(h.root, "versions", "harbour", "wrecks")).toEqual([first.version]);
    // The address is nothing from the next request on, and nothing of its index is left.
    expect((await h.request(`/api/v1/mounts${address}`)).status).toBe(404);
    expect((await h.request(`/api/v1/files${address}?path=docs/tides.md`)).status).toBe(404);
    expect(await found()).not.toContain(address);
    const packs = restDirectoryPacksSchema.parse(await operatorReads(h, "/packs"));
    expect(packs.items.map((item) => item.address)).not.toContain(address);
    // Withdrawing what is not there is nothing; reading it back shows what is kept, to the
    // operator and to whoever publishes there.
    const again = await withdraw(h, address);
    expect(again.status).toBe(404);
    expect(await codeOf(again)).toBe("publish.not_found");
    const { visibility: _, ...back } = restPackSchema.parse(
      await operatorReads(h, `/packs${address}`),
    );
    expect(back).toMatchObject({ commit: null, published: null });
    expect(back.versions.map((version) => version.id)).toEqual([first.version]);
    expect(await readBack(h, address)).toEqual(back);
    // It has no archive, and a name the directory never held is nothing to read.
    const headers = bearer((await publisher(h)).token);
    for (const nothing of [
      await h.request(`/api/v1/packs${address}/archive`, { headers }),
      await operator(h, "GET", "/packs/local/harbour/never"),
    ]) {
      expect(nothing.status).toBe(404);
      expect(await codeOf(nothing)).toBe("publish.not_found");
    }
    expect((await recordOf(h, address)).items[0]).toMatchObject({
      action: "withdraw",
      outcome: "withdrawn",
      by: { kind: "operator" },
      commitBefore: second.commit,
      commitAfter: null,
      version: second.version,
    });

    // The name is free: a pack published there again is served as any other.
    const anew = await published(
      h,
      address,
      packWithOriginal("Wrecks", "A new wreck lies south of the bar."),
    );
    expect(anew.outcome).toBe("published");
    // Nothing was in place before it, so that it is the first again.
    expect(anew.changes).toMatchObject({
      first: true,
      others: { added: ["docs/README.md", "docs/sources/tides.pdf", "docs/tides.md"] },
    });
    await served(h, address, anew.commit ?? "");
    expect(await chapter(h, address)).toContain("A new wreck lies south of the bar.");
  });

  it("publishes over a pack that came into the directory by other means, and keeps it", async () => {
    const root = directory();
    const address = "/local/harbour/byhand";
    writePack(root, "harbour", "byhand", packWithOriginal("By hand", "Copied here by hand."));
    const h = publishing({ packsRoot: root });
    const before = await mountOf(h, address);
    const answer = await published(h, address, packWithOriginal("By hand", "Published over it."));
    expect(answer.previousCommit).toBe(before.newest?.commit ?? before.commit);
    expect(answer.changes).toMatchObject({
      first: false,
      rules: { total: 0 },
      others: { changed: ["docs/tides.md"], total: 1 },
    });
    const back = await readBack(h, address);
    // The tree that was there is a version like any other, published by nobody.
    expect(back.versions).toHaveLength(1);
    expect(back.versions[0]).toMatchObject({ publishedAt: null, publishedBy: null, files: 4 });
    // Named only as it was replaced, it still sorts before the tree that replaced it.
    expect((back.versions[0]?.id ?? "") < answer.version).toBe(true);
    const kept = join(root, CORNER, "versions", "harbour", "byhand", back.versions[0]?.id ?? "");
    expect(readFileSync(join(kept, "tree", "docs", "tides.md"), "utf8")).toContain(
      "Copied here by hand.",
    );
  });
});

describe("the operator's token, at the admin API alone", () => {
  it("puts back and withdraws on the operator's own listener, and leaves each in the audit record", async () => {
    // The admin API on a port of its own (ADR-0169): the listener everyone reaches holds none
    // of it, and takes the operator's token for nothing.
    const h = publishing({ adminPort: 11187, clock: { now: () => new Date() } });
    const address = "/local/lighthouse/watch";
    const made = await publisher(h);
    const first = await published(
      h,
      address,
      packWithOriginal("Watch", "The lamp is lit at dusk."),
    );
    const second = await published(
      h,
      address,
      packWithOriginal("Watch", "The lamp is lit at four."),
    );
    await served(h, address, second.commit ?? "");

    // On the listener everyone reaches: the operator's token publishes nothing and reads
    // nothing, and the operator's operations are paths that are nothing.
    const archive = await tarOf(packWithOriginal("Watch", "The lamp is out."));
    expect((await put(h, address, archive, ADMIN)).status).toBe(401);
    expect((await h.request(`/api/v1/packs${address}`, { headers: bearer(ADMIN) })).status).toBe(
      401,
    );
    for (const [method, path] of [
      ["GET", `/admin/v1/packs${address}`],
      ["POST", `/admin/v1/packs${address}/versions/${first.version}/restore`],
      ["DELETE", `/admin/v1/packs${address}`],
    ] as const) {
      const response = await h.request(path, { method, headers: bearer(ADMIN) });
      expect([method, response.status]).toEqual([method, 404]);
    }
    expect((await mountOf(h, address)).commit).toBe(second.commit);

    // On the operator's: the pack with its kept versions, a version put back, the pack withdrawn.
    const back = restPackSchema.parse(await operatorReads(h, `/packs${address}`));
    expect(back.versions.map((version) => version.id)).toEqual([first.version]);
    expect((await restore(h, address, "20260501T000000000Z-00000000")).status).toBe(404);
    const putBack = await restore(h, address, first.version);
    expect(putBack.status).toBe(200);
    const restored = restPublishedSchema.parse(await putBack.json());
    expect(restored).toMatchObject({ outcome: "restored", commit: first.commit });
    await served(h, address, first.commit ?? "");
    const taken = await withdraw(h, address);
    expect(taken.status).toBe(200);
    const withdrawn = restWithdrawnSchema.parse(await taken.json());
    expect((await h.request(`/api/v1/mounts${address}`)).status).toBe(404);

    // The audit record holds what the operator did, on what and how it ended; the pack's own
    // record holds the same as the pack's history.
    const operators = { actorKind: "operator", actorId: null, actorLabel: null };
    const events = await recorded(testDatabase);
    // The publishes before were the token's (ADR-0182).
    expect(
      events
        .filter((event) => event.target === address && event.action === "pack.published")
        .map((event) => [event.actorKind, event.actorId, event.outcome]),
    ).toEqual([
      ["token", made.id, "done"],
      ["token", made.id, "done"],
    ]);
    expect(
      events.filter((event) => event.target === address && event.actorKind === "operator"),
    ).toMatchObject([
      {
        ...operators,
        action: "pack.restored",
        outcome: "refused",
        details: { version: "20260501T000000000Z-00000000", status: 404 },
      },
      {
        ...operators,
        action: "pack.restored",
        outcome: "done",
        details: { version: first.version, commit: first.commit, keptAs: restored.version },
      },
      {
        ...operators,
        action: "pack.withdrawn",
        outcome: "done",
        details: { commit: first.commit, keptAs: withdrawn.version },
      },
    ]);
    // The token that published was the operator's to make: the event says what it reaches and
    // what it may do, and never the token.
    expect(events.filter((event) => event.target === made.id)).toMatchObject([
      {
        ...operators,
        action: "pack_token.made",
        outcome: "done",
        details: { address: "/local", label: PUBLISHER, may: "publish", expiresAt: null },
      },
    ]);
    const written = JSON.stringify(events);
    expect(written).not.toContain(made.token);
    expect(written).not.toContain(ADMIN);
    expect((await recordOf(h, address)).items.map((row) => [row.action, row.by.kind])).toEqual([
      ["withdraw", "operator"],
      ["restore", "operator"],
      ["publish", "token"],
      ["publish", "token"],
    ]);
  });
});

describe("a published pack in the listing of the directory (ADR-0168)", () => {
  /** The addresses `GET /api/v1/packs` names to a request, with a token or without. */
  async function listed(h: Harness, token?: string, query = ""): Promise<string[]> {
    const response = await h.request(
      `/api/v1/packs${query}`,
      token === undefined ? {} : { headers: bearer(token) },
    );
    expect(response.status).toBe(200);
    return restPacksSchema.parse(await response.json()).items.map((item) => item.address);
  }
  const reader = async (h: Harness, address: string): Promise<string> =>
    (await packToken(h, { address })).token;

  it("is listed from its publish on to every token that reads it, and no more once withdrawn, without a git host", async () => {
    // The names of the directory are believed for a day here, so only the publish itself can be
    // what shows a new one. On the machine's own clock: a withdrawal is told by its time.
    const h = publishing({
      gitHosts: "none",
      packsAccess: "token",
      clock: { now: () => new Date() },
    });
    const berths = "/local/quay/berths";
    const cranes = "/local/quay/cranes";
    const every = await reader(h, "/local");
    const owner = await reader(h, "/local/quay");
    const one = await reader(h, cranes);
    const elsewhere = await reader(h, "/local/mole");
    await published(h, berths, packWithOriginal("Berths", "Berth four is dredged to nine metres."));
    // Asked before the second pack is there: what the listing holds of the directory is this.
    expect(await listed(h, every)).toEqual([berths]);
    expect(await listed(h, owner)).toEqual([berths]);
    expect(await listed(h, one)).toEqual([]);

    const first = await published(
      h,
      cranes,
      packWithOriginal("Cranes", "Crane two lifts forty tonnes."),
    );
    expect(await listed(h, every)).toEqual([berths, cranes]);
    expect(await listed(h, owner)).toEqual([berths, cranes]);
    expect(await listed(h, owner, "?owner=quay")).toEqual([berths, cranes]);
    expect(await listed(h, one)).toEqual([cranes]);
    // A token that publishes reads what it reaches, the listing with it.
    expect(await listed(h, (await publisher(h)).token)).toEqual([berths, cranes]);
    // Whoever reads neither learns of neither.
    expect(await listed(h, elsewhere)).toEqual([]);
    expect(await listed(h)).toEqual([]);

    await published(h, cranes, packWithOriginal("Cranes", "Crane two lifts forty-five tonnes."));
    expect((await withdraw(h, cranes)).status).toBe(200);
    expect(await listed(h, every)).toEqual([berths]);
    expect(await listed(h, owner)).toEqual([berths]);
    expect(await listed(h, one)).toEqual([]);
    // A kept version put back brings the pack back, and its name with it.
    expect((await restore(h, cranes, first.version)).status).toBe(200);
    expect(await listed(h, every)).toEqual([berths, cranes]);
    expect(await listed(h, one)).toEqual([cranes]);
  });

  it("is listed to everyone at once where everyone reads the packs, whatever page was kept", async () => {
    const h = publishing({ clock: { now: () => new Date() } });
    const lamps = "/local/pier/lamps";
    const bells = "/local/pier/bells";
    // A page of the listing is kept for a moment where it is the same for everyone.
    expect(await listed(h)).toEqual([]);
    await published(h, lamps, packWithOriginal("Lamps", "The pier lamps are lit at dusk."));
    expect(await listed(h)).toEqual([lamps]);
    await published(h, bells, packWithOriginal("Bells", "The fog bell sounds twice a minute."));
    expect(await listed(h)).toEqual([bells, lamps]);
    expect(await listed(h, undefined, "?owner=pier")).toEqual([bells, lamps]);

    expect((await withdraw(h, lamps)).status).toBe(200);
    expect(await listed(h)).toEqual([bells]);
    expect(await listed(h, undefined, "?owner=pier")).toEqual([bells]);
  });
});

describe("what the operator reads of what was published", () => {
  it("lists the record newest first, a page at a time, and the packs with what is known of each", async () => {
    const h = publishing();
    const address = "/local/ferry/timetable";
    const answers = [];
    for (const sentence of ["Six sailings.", "Seven sailings.", "Eight sailings."]) {
      answers.push(await published(h, address, packWithOriginal("Timetable", sentence)));
    }
    const last = answers.at(-1);
    await served(h, address, last?.commit ?? "");
    const filter = `address=${encodeURIComponent(address)}`;
    const first = await publications(h, `${filter}&limit=2`);
    expect(first.items.map((row) => row.commitAfter)).toEqual([
      answers[2]?.commit,
      answers[1]?.commit,
    ]);
    expect(first.nextCursor).not.toBeNull();
    const second = await publications(
      h,
      `${filter}&limit=2&before=${encodeURIComponent(first.nextCursor ?? "")}`,
    );
    expect(second.items.map((row) => row.commitAfter)).toEqual([answers[0]?.commit]);
    expect(second.nextCursor).toBeNull();
    for (const query of [
      "limit=0",
      "address=/gh/acme/skills",
      "address=/local/ferry",
      "before=x",
    ]) {
      const response = await operator(h, "GET", `/publications?${query}`);
      expect([query, response.status]).toEqual([query, 400]);
    }
    expect((await h.request("/admin/v1/publications")).status).toBe(401);

    const listed = async (query: string) =>
      restDirectoryPacksSchema.parse(await operatorReads(h, `/packs?${query}`));
    const packs = await listed("");
    expect([packs.total, packs.nextCursor]).toEqual([1, null]);
    // The summary of the overview counts the pack by the state of its index, read for every pack
    // at once (ADR-0183); an installation without accounts has no people to count.
    const summary = restManageSummarySchema.parse(await operatorReads(h, "/summary"));
    expect([summary.people, summary.packs, summary.attention.failed]).toEqual([
      null,
      { total: 1, ready: 1, indexing: 0, failed: 0 },
      [],
    ]);
    expect(summary.attention.waiting).toEqual([]);
    expect(packs.items).toEqual([
      {
        address,
        commit: last?.commit,
        index: { status: "ready", errorCode: null },
        embedding: null,
        published: {
          id: last?.version,
          commit: last?.commit,
          publishedAt: expect.any(String),
          publishedBy: {
            kind: "token",
            id: (await publisher(h)).id,
            label: PUBLISHER,
            account: null,
          },
          files: 4,
          bytes: last?.bytes,
        },
        versions: [
          expect.objectContaining({ id: answers[1]?.version, commit: answers[1]?.commit }),
          expect.objectContaining({ id: answers[0]?.version, commit: answers[0]?.commit }),
        ],
        lastPublication: expect.objectContaining({
          action: "publish",
          outcome: "published",
          commitAfter: last?.commit,
        }),
        visibility: { own: null, owner: null, effective: "public", from: "installation" },
      },
    ]);

    // A page at a time, by owner and then by name, searched by <owner>/<name> in any case, or
    // one pack by its address, which is a page of it alone (ADR-0183).
    const other = "/local/barge/manifest";
    await published(h, other, packWithOriginal("Manifest", "Cargo."));
    const firstPage = await listed("limit=1");
    expect([firstPage.total, firstPage.items.map((item) => item.address)]).toEqual([2, [other]]);
    const secondPage = await listed(
      `limit=1&cursor=${encodeURIComponent(firstPage.nextCursor ?? "")}`,
    );
    expect([secondPage.nextCursor, secondPage.items.map((item) => item.address)]).toEqual([
      null,
      [address],
    ]);
    const found = await listed("query=FERRY%2F");
    expect([found.total, found.items.map((item) => item.address)]).toEqual([1, [address]]);
    const alone = await listed(`address=${encodeURIComponent(address)}`);
    expect([alone.total, alone.items.map((item) => item.address)]).toEqual([1, [address]]);
    expect((await listed(`address=${encodeURIComponent("/local/ferry/nothing")}`)).total).toBe(0);
    for (const query of [
      "limit=0",
      "limit=101",
      "cursor=x",
      `cursor=${Buffer.from("ferry").toString("base64url")}`,
      "address=%2Fgh%2Facme%2Fskills",
      "address=%2Flocal%2Fferry",
      `query=${"x".repeat(201)}`,
    ]) {
      expect([query, (await operator(h, "GET", `/packs?${query}`)).status]).toEqual([query, 400]);
    }
  });
});
