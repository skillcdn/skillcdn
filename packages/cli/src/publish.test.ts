import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { FetchLike } from "@skillcdn/client";
import { PUBLISH_OTHERS_NAMED, type RestPublished } from "@skillcdn/core";
import { listPackedFiles, packFiles, unpackTar, WHAT_MAKES_A_PACK } from "@skillcdn/indexer";
import { describe, expect, it } from "vitest";
import { EXIT_CONFIG, EXIT_MISSING, EXIT_UNREADABLE, EXIT_USAGE } from "./cli.js";
import { createMemoryStore } from "./credentials.js";
import { changesLines, sizeOf } from "./publish.js";
import { type Files, newDirectory, repository, skill } from "./testing/pack.js";
import { json, run as runCommand } from "./testing/run.js";

// The commands that publish to a deployment's directory (ADR-0173), against a deployment as far
// as the command can tell: a fake fetch that takes an archive as the routes under
// /api/v1/packs do, unpacks it with the indexer's own reader into a directory of its own, and
// answers in the API's shapes. What the command sends is therefore a real archive, read as it
// comes, and what it pulls is one too. The fake answers as an installation of the bundle does:
// everything but the admin API at the address everyone reaches, and the admin API alone on a
// port of the host's loopback.

const ORIGIN = "https://packs.example";
const ADMIN_ORIGIN = "http://127.0.0.1:11187";
/** An address of the internet, spoken to without TLS. */
const FAR = "http://203.0.113.9";
// Made of one repeated character each: the secret scan of CI takes a constant named for a
// token with a varied value for a real one (docs/agreement/gotchas.md).
const PUBLISH_TOKEN = `scdn_pub_${"p".repeat(32)}`;
const ADMIN_TOKEN = `operator-${"o".repeat(32)}`;
const COMMIT_ONE = "1111111111111111111111111111111111111111";
const COMMIT_TWO = "2222222222222222222222222222222222222222";
const VERSION_ONE = "20260501T101500123Z-0000000a";
const VERSION_TWO = "20260502T101500123Z-0000000b";
const LIMITS = { maxBytes: 8_000_000, maxFileBytes: 1_000_000, maxFiles: 500 };

const directory = (files: Files, name = "handbook"): Promise<string> => repository(files, name);

const PACK: Record<string, string> = {
  "SKILLCDN.md":
    "---\nname: Harbour handbook\ndescription: How the harbour is run.\n---\nBe brief.\n",
  "tides/SKILL.md": skill(
    "tides",
    "Reads the tide tables for a berth.",
    "# Tides\n\nRead the table.\n",
  ),
  "tides/scripts/table.sh": "echo tides\n",
  "docs/berths.md": "# Berths\n\nThe east quay floods first.\n",
};

interface Request {
  readonly method: string;
  readonly path: string;
  readonly query: string;
  readonly authorization: string | undefined;
}

interface Deployment {
  readonly fetch: FetchLike;
  readonly requests: Request[];
  /** Where the tree in place lies, once something was published. */
  place: string | undefined;
  /** What the next publish is answered with, in place of taking it. */
  refuse: Response | undefined;
  /** How many looks at the mount still answer the commit before. */
  indexing: number;
  /** Whether the index of the new commit failed, so that the commit before goes on answering. */
  failing: boolean;
  /** What the archive route answers in place of the tree in place. */
  archive: Uint8Array | ReadableStream<Uint8Array> | undefined;
}

const tree = (id: string, commit: string, files: number, bytes: number) => ({
  id,
  commit,
  publishedAt: "2026-05-01T10:15:00.123Z",
  publishedBy: {
    kind: "token",
    id: "55555555-5555-4555-8555-555555555555",
    label: "the author",
    account: null,
  },
  files,
  bytes,
});

const publishedBody = (files: number, bytes: number, leftOut: string[]): RestPublished => ({
  address: "/local/harbour/handbook",
  outcome: "published",
  unchanged: false,
  commit: COMMIT_TWO,
  previousCommit: COMMIT_ONE,
  version: VERSION_TWO,
  files,
  bytes,
  leftOut,
  notes: [{ subject: "docs/berths.md", code: "long_section", message: "A long section." }],
  notesTotal: 1,
  warnings: [],
  warningsTotal: 0,
  truncated: false,
  changes: {
    first: false,
    rules: { added: [], changed: ["SKILLCDN.md"], removed: [], total: 1 },
    skills: { added: ["tides"], changed: [], removed: [], total: 1 },
    scripts: { items: ["tides/scripts/table.sh"], total: 1 },
    others: { added: [], changed: ["docs/berths.md"], removed: [], total: 1 },
  },
  index: "/api/v1/mounts/local/harbour/handbook",
});

const mount = (commit: string, newest: unknown) => ({
  address: "/local/harbour/handbook",
  repository: {
    host: "local",
    owner: "harbour",
    name: "handbook",
    defaultBranch: "",
    description: null,
    avatar: "",
  },
  ref: null,
  pinned: false,
  commit,
  path: "",
  verified: true,
  image: null,
  newest,
  index: {
    status: "ready",
    truncated: false,
    manifest: null,
    skillCount: 0,
    documentCount: 0,
    skills: [],
    documents: [],
    diagnostics: [],
  },
});

async function* chunksOf(body: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    yield value;
  }
}

async function bytesOf(chunks: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  for await (const chunk of chunks) {
    parts.push(chunk);
  }
  return new Uint8Array(Buffer.concat(parts));
}

async function deployment(): Promise<Deployment> {
  const scratch = await newDirectory();
  let uploads = 0;
  const state: Deployment = {
    requests: [],
    place: undefined,
    refuse: undefined,
    indexing: 0,
    failing: false,
    archive: undefined,
    fetch: async (url, init) => {
      const parsed = new URL(url);
      const headers = init.headers as Record<string, string>;
      const method = init.method ?? "GET";
      state.requests.push({
        method,
        path: parsed.pathname,
        query: parsed.search,
        authorization: headers.authorization,
      });
      const path = parsed.pathname;
      // Each listener answers its own paths; the other's are nothing there, in the words the
      // server has for a path that is nothing.
      if ((parsed.origin === ADMIN_ORIGIN) !== path.startsWith("/admin/v1/")) {
        return json(
          { error: { code: "not_found", message: "There is nothing at this path." } },
          404,
        );
      }
      const pack = "/api/v1/packs/local/harbour/handbook";
      const operated = "/admin/v1/packs/local/harbour/handbook";
      if (path === pack && method === "PUT") {
        if (state.refuse !== undefined) {
          // What is refused is still read to its end, as the deployment reads it.
          await bytesOf(chunksOf(init.body as ReadableStream<Uint8Array>));
          return state.refuse;
        }
        uploads += 1;
        const place = join(scratch, `upload-${uploads}`);
        await mkdir(place);
        const unpacked = await unpackTar({
          source: chunksOf(init.body as ReadableStream<Uint8Array>),
          directory: place,
          limits: LIMITS,
        });
        if (!unpacked.ok) {
          return json(
            {
              error: {
                code: "publish.archive_refused",
                message: "The archive was refused.",
                failures: unpacked.error.failures,
                total: unpacked.error.total,
              },
            },
            422,
          );
        }
        state.place = place;
        return json(
          publishedBody(unpacked.value.files.length, unpacked.value.bytes, [
            ...unpacked.value.leftOut,
          ]),
        );
      }
      if ((path === pack || path === operated) && method === "GET") {
        return json({
          address: "/local/harbour/handbook",
          commit: COMMIT_TWO,
          published: tree(VERSION_TWO, COMMIT_TWO, 4, 300),
          versions: [tree(VERSION_ONE, COMMIT_ONE, 3, 250)],
          index: "/api/v1/mounts/local/harbour/handbook",
        });
      }
      if (path === operated && method === "DELETE") {
        return json({
          address: "/local/harbour/handbook",
          outcome: "withdrawn",
          commit: COMMIT_TWO,
          version: VERSION_TWO,
          files: 4,
          bytes: 300,
        });
      }
      if (path === `${pack}/archive`) {
        if (state.archive !== undefined) {
          return new Response(state.archive, { headers: { "content-type": "application/x-tar" } });
        }
        if (state.place === undefined) {
          return json({ error: { code: "publish.not_found", message: "No such pack." } }, 404);
        }
        const { files } = await listPackedFiles(state.place);
        return new Response(await bytesOf(packFiles(files)), {
          headers: { "content-type": "application/x-tar" },
        });
      }
      if (path === `${operated}/versions/${VERSION_ONE}/restore`) {
        return json({
          ...publishedBody(3, 250, []),
          outcome: "restored",
          commit: COMMIT_ONE,
          previousCommit: COMMIT_TWO,
          notes: [],
          notesTotal: 0,
        });
      }
      if (path.startsWith(`${operated}/versions/`)) {
        return json({ error: { code: "publish.not_found", message: "No such version." } }, 404);
      }
      if (path === "/api/v1/mounts/local/harbour/handbook") {
        if (state.failing) {
          return json(
            mount(COMMIT_ONE, {
              commit: COMMIT_TWO,
              status: "failed",
              errorCode: "index.too_large",
            }),
          );
        }
        if (state.indexing > 0) {
          state.indexing -= 1;
          return json(
            mount(COMMIT_ONE, { commit: COMMIT_TWO, status: "indexing", errorCode: null }),
          );
        }
        return json(mount(COMMIT_TWO, null));
      }
      const token = {
        id: "55555555-5555-4555-8555-555555555555",
        address: "/local/harbour",
        may: "publish",
        madeBy: null,
        maker: null,
        label: "the author",
        createdAt: "2026-05-01T10:00:00.000Z",
        expiresAt: "2026-05-31T10:00:00.000Z",
        lastUsedAt: null,
      };
      if (path === "/admin/v1/pack-tokens") {
        return method === "POST"
          ? json({ token: PUBLISH_TOKEN, item: token }, 201)
          : json({
              items: [
                token,
                {
                  ...token,
                  id: "66666666-6666-4666-8666-666666666666",
                  address: "/local/harbour/handbook",
                  may: "read",
                  madeBy: "77777777-7777-4777-8777-777777777777",
                  maker: { email: "mina@example.test", name: "Mina" },
                  label: "rivers agent",
                },
              ],
              nextCursor:
                parsed.search === "?limit=1"
                  ? "1777629600000_55555555-5555-4555-8555-555555555555"
                  : null,
              total: 2,
            });
      }
      if (path.startsWith("/admin/v1/pack-tokens/")) {
        return path.endsWith(token.id)
          ? new Response(null, { status: 204 })
          : json({ error: { code: "token.not_found", message: "No such token." } }, 404);
      }
      if (path === "/admin/v1/packs") {
        return json({
          items: [
            {
              address: "/local/harbour/handbook",
              commit: COMMIT_TWO,
              index: { status: "ready", errorCode: null },
              embedding: { status: "under_way" },
              published: tree(VERSION_TWO, COMMIT_TWO, 4, 300),
              versions: [tree(VERSION_ONE, COMMIT_ONE, 3, 250)],
              lastPublication: null,
              visibility: { own: "private", owner: "public", effective: "private", from: "pack" },
            },
            {
              address: "/local/harbour/charts",
              commit: null,
              index: null,
              embedding: null,
              published: null,
              versions: [],
              lastPublication: null,
              visibility: { own: null, owner: "public", effective: "public", from: "owner" },
            },
          ],
          nextCursor: "aGFyYm91ci9jaGFydHM",
          total: 5,
          visibility: { default: "private", owners: [{ owner: "harbour", visibility: "public" }] },
        });
      }
      const visibilityAt = /^\/admin\/v1\/packs(\/local\/[^/]+(?:\/[^/]+)?)\/visibility$/.exec(
        path,
      );
      if (visibilityAt?.[1] !== undefined && method === "PUT") {
        const { visibility } = JSON.parse(String(init.body)) as {
          visibility: "public" | "private" | null;
        };
        return json({
          address: visibilityAt[1],
          visibility,
          effective: visibility ?? "private",
        });
      }
      if (path === "/admin/v1/publications") {
        return json({
          items: [
            {
              id: "66666666-6666-4666-8666-666666666666",
              address: "/local/harbour/handbook",
              action: "publish",
              outcome: "published",
              reason: null,
              by: {
                kind: "token",
                id: token.id,
                label: "the author",
                account: { email: "mina@example.test", name: "Mina" },
              },
              clientAddress: "192.0.2.7",
              commitBefore: COMMIT_ONE,
              commitAfter: COMMIT_TWO,
              version: VERSION_TWO,
              files: 4,
              bytes: 300,
              diagnostics: 0,
              changes: publishedBody(4, 300, []).changes,
              createdAt: "2026-05-02T10:15:00.123Z",
            },
            {
              id: "88888888-8888-4888-8888-888888888888",
              address: "/local/harbour/handbook",
              action: "withdraw",
              outcome: "withdrawn",
              reason: null,
              by: {
                kind: "account",
                id: "99999999-9999-4999-8999-999999999999",
                label: "ada@example.test",
              },
              clientAddress: "192.0.2.9",
              commitBefore: COMMIT_ONE,
              commitAfter: null,
              version: VERSION_ONE,
              files: 3,
              bytes: 250,
              diagnostics: 0,
              changes: null,
              createdAt: "2026-05-01T12:00:00.000Z",
            },
            {
              id: "77777777-7777-4777-8777-777777777777",
              address: "/local/harbour/handbook",
              action: "restore",
              outcome: "refused",
              reason: "publish.check_failed",
              by: { kind: "operator" },
              clientAddress: null,
              commitBefore: null,
              commitAfter: null,
              version: null,
              files: null,
              bytes: null,
              diagnostics: 2,
              changes: null,
              createdAt: "2026-05-01T09:00:00.000Z",
            },
          ],
          nextCursor: parsed.searchParams.has("before") ? null : "2026-05-01T09:00:00.000Z~7777",
        });
      }
      if (path === "/admin/v1/embeddings/index/local/harbour/handbook") {
        return json({ address: "/local/harbour/handbook", queued: true }, 202);
      }
      return new Response("404 Not Found", { status: 404 });
    },
  };
  return state;
}

async function run(
  args: string[],
  at: Deployment,
  options: {
    readonly environment?: Record<string, string | undefined>;
    readonly store?: ReturnType<typeof createMemoryStore>;
    readonly stdin?: string;
    readonly cwd?: string;
  } = {},
) {
  const sleeps: number[] = [];
  const ran = await runCommand(args, {
    environment: options.environment ?? {},
    fetch: at.fetch,
    store: options.store,
    cwd: options.cwd,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    readStdin: async () => options.stdin ?? "",
    userAgent: "skillcdn-cli/test",
  });
  return { ...ran, sleeps };
}

const AUTHOR = { SKILLCDN_URL: ORIGIN, SKILLCDN_TOKEN: PUBLISH_TOKEN };
const OPERATOR = { SKILLCDN_ADMIN_TOKEN: ADMIN_TOKEN };

/** The files under a directory, by path, with what each holds. */
function filesOf(root: string, prefix = ""): Record<string, string> {
  const files: Record<string, string> = {};
  for (const entry of readdirSync(join(root, prefix), { withFileTypes: true })) {
    const path = prefix.length === 0 ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      Object.assign(files, filesOf(root, path));
    } else {
      files[path] = readFileSync(join(root, path), "utf8");
    }
  }
  return files;
}

describe("skillcdn publish", () => {
  it("checks the directory, sends it as one archive and says what was done", async () => {
    const at = await deployment();
    const root = await directory({
      ...PACK,
      ".git/config": "[core]\n",
      "node_modules/left/index.js": "module.exports = 1;\n",
    });
    const { code, out, err } = await run(["publish", root, "local/harbour/handbook"], at, {
      environment: AUTHOR,
    });
    expect(err).toBe("");
    expect(code).toBe(0);
    // One request, to the pack's own path, with the token as its bearer.
    expect(at.requests).toEqual([
      {
        method: "PUT",
        path: "/api/v1/packs/local/harbour/handbook",
        query: "",
        authorization: `Bearer ${PUBLISH_TOKEN}`,
      },
    ]);
    // What arrived is what a reader of the directory reads, and nothing else of it.
    expect(filesOf(at.place ?? "")).toEqual(PACK);
    const bytes = Object.values(PACK).reduce((sum, text) => sum + Buffer.byteLength(text), 0);
    expect(out).toBe(
      [
        `Published local/harbour/handbook at ${ORIGIN}: commit ${COMMIT_TWO}, 4 files, ${sizeOf(bytes)}, version ${VERSION_TWO}. The commit before was ${COMMIT_ONE}.`,
        "What changes for the agents that read it:",
        "  rule files changed: SKILLCDN.md",
        "  skills added: tides",
        "  scripts added or changed: tides/scripts/table.sh",
        "  other files changed: docs/berths.md",
        "Notes, which fail nothing (1):",
        "- docs/berths.md (long_section): A long section.",
        "It is served once indexed, usually within seconds (--wait waits for it). Read it: skillcdn skills local/harbour/handbook",
        "",
      ].join("\n"),
    );
    // The token is the deployment's and is said nowhere.
    expect(out + err).not.toContain(PUBLISH_TOKEN);
  });

  it("says a publish of what is in place without a wait for an index that is there", async () => {
    const at = await deployment();
    const root = await directory(PACK);
    at.refuse = json({
      ...publishedBody(4, 300, []),
      outcome: "unchanged",
      unchanged: true,
      previousCommit: COMMIT_TWO,
      notes: [],
      notesTotal: 0,
    });
    const { code, out, err } = await run(["publish", root, "local/harbour/handbook"], at, {
      environment: AUTHOR,
    });
    expect(err).toBe("");
    expect(code).toBe(0);
    expect(out).toBe(
      [
        `Unchanged: every file of local/harbour/handbook at ${ORIGIN} is as it is in place, commit ${COMMIT_TWO} (4 files, 300 bytes).`,
        "Read it: skillcdn skills local/harbour/handbook",
        "",
      ].join("\n"),
    );
  });

  it("stops on what the deployment would refuse, before anything is sent", async () => {
    const at = await deployment();
    const broken = await directory({
      "tides/SKILL.md": "---\nname: tides\ndescription: Says: hello.\n---\n# Tides\n",
    });
    const refused = await run(["publish", broken, "local/harbour/handbook"], at, {
      environment: AUTHOR,
    });
    expect(refused.code).toBe(EXIT_MISSING);
    expect(refused.out).toBe("");
    expect(refused.err).toContain("Not published: 1 index diagnostic in ");
    expect(refused.err).toContain("- tides/SKILL.md (invalid_front_matter): ");
    // A directory that holds no pack, and one that is not there.
    const empty = await directory({ "notes.txt": "nothing an agent reads\n" });
    const none = await run(["publish", empty, "local/harbour/handbook"], at, {
      environment: AUTHOR,
    });
    expect(none.code).toBe(EXIT_MISSING);
    // As check says it, by the same judgement, with what makes a pack and where the rest is.
    expect(none.err).toBe(
      `Not published: ${empty} holds no pack: no SKILLCDN.md at its root, no skill and no document.\n${WHAT_MAKES_A_PACK.join("\n")}\nskillcdn help pack says what a pack is made of.\n`,
    );
    const missing = await run(["publish", join(empty, "gone"), "local/harbour/handbook"], at, {
      environment: AUTHOR,
    });
    expect(missing.code).toBe(EXIT_UNREADABLE);
    expect(missing.err).toContain("not a directory that can be read");
    // An address that is no pack of a directory, and words that are missing.
    const root = await directory(PACK);
    for (const address of ["gh/acme/skills", "local/harbour", "local/harbour/handbook/docs"]) {
      const wrong = await run(["publish", root, address], at, { environment: AUTHOR });
      expect(wrong.code).toBe(EXIT_USAGE);
      expect(wrong.err).toContain(
        `Not the address of a pack of a deployment's directory: ${address}. Say local/<owner>/<name>.`,
      );
    }
    expect((await run(["publish", root], at, { environment: AUTHOR })).code).toBe(EXIT_USAGE);
    expect(at.requests).toEqual([]);
  });

  it("presents the token kept for the deployment, or one from standard input, and never goes without", async () => {
    const at = await deployment();
    const root = await directory(PACK);
    // Nothing kept, nothing in the environment: nothing is sent.
    const without = await run(["publish", root, "local/harbour/handbook", "--url", ORIGIN], at, {
      store: createMemoryStore(),
    });
    expect(without.code).toBe(EXIT_MISSING);
    expect(without.err).toBe(
      `auth.required: No token kept for ${ORIGIN} may publish at local/harbour/handbook: skillcdn login --url ${ORIGIN} local/harbour/handbook --publish connects with a code a person approves where a grant lets them publish; or keep one made by hand with skillcdn login --url ${ORIGIN} --token-stdin, or set SKILLCDN_URL and SKILLCDN_TOKEN.\n`,
    );
    expect(at.requests).toEqual([]);
    // A token kept there for another pack, or another owner's packs, is no token for this one.
    for (const repository of ["/local/harbour/charts", "/local/dock"]) {
      const elsewhere = await run(
        ["publish", root, "local/harbour/handbook", "--url", ORIGIN],
        at,
        {
          store: createMemoryStore({
            logins: [
              { url: ORIGIN, repository, may: "publish", token: PUBLISH_TOKEN, since: undefined },
            ],
          }),
        },
      );
      expect(elsewhere.code, repository).toBe(EXIT_MISSING);
      expect(elsewhere.err, repository).toBe(without.err);
    }
    expect(at.requests).toEqual([]);

    // A token kept by `login --token-stdin` for the deployment is the one presented there.
    const store = createMemoryStore();
    const kept = await run(["login", "--url", ORIGIN, "--token-stdin"], at, {
      store,
      stdin: `${PUBLISH_TOKEN}\n`,
    });
    expect(kept.code).toBe(0);
    const stored = await run(["publish", root, "local/harbour/handbook", "--url", ORIGIN], at, {
      store,
    });
    expect(stored.code).toBe(0);
    expect(at.requests.at(-1)?.authorization).toBe(`Bearer ${PUBLISH_TOKEN}`);
    // The line that reads it names the deployment as the publish did.
    expect(stored.out).toContain(`Read it: skillcdn skills local/harbour/handbook --url ${ORIGIN}`);

    // A token from standard input goes to the deployment --url names, and needs it named.
    const piped = await run(
      ["publish", root, "local/harbour/handbook", "--url", ORIGIN, "--token-stdin"],
      at,
      { stdin: "scdn_pub_fromstandardinput0123456789abcdef\n" },
    );
    expect(piped.code).toBe(0);
    expect(at.requests.at(-1)?.authorization).toBe(
      "Bearer scdn_pub_fromstandardinput0123456789abcdef",
    );
    expect(piped.out + piped.err).not.toContain("fromstandardinput");
    const sent = at.requests.length;
    const nowhere = await run(["publish", root, "local/harbour/handbook", "--token-stdin"], at, {
      stdin: `${PUBLISH_TOKEN}\n`,
    });
    expect(nowhere.code).toBe(EXIT_USAGE);
    expect(nowhere.err).toContain("--token-stdin goes with --url");
    expect(at.requests.length).toBe(sent);
  });

  it.each<readonly [what: string, args: (root: string) => string[], stdin: string | undefined]>([
    ["publish", (root) => ["publish", root, "local/harbour/handbook"], undefined],
    [
      "publish with one from standard input",
      (root) => ["publish", root, "local/harbour/handbook", "--url", FAR, "--token-stdin"],
      PUBLISH_TOKEN,
    ],
    ["pull", (root) => ["pull", "local/harbour/handbook", join(root, "copy")], undefined],
    ["list the versions", () => ["versions", "local/harbour/handbook"], undefined],
    ["administer", () => ["admin", "tokens", "--url", FAR], undefined],
    [
      "administer with one from standard input",
      () => ["admin", "tokens", "--url", FAR, "--token-stdin"],
      ADMIN_TOKEN,
    ],
  ])(
    "sends no token over plain HTTP beyond a private network to %s (ADR-0176)",
    async (_what, args, stdin) => {
      const at = await deployment();
      const root = await directory(PACK);
      const { code, out, err } = await run(args(root), at, {
        environment: { ...AUTHOR, SKILLCDN_URL: FAR, ...(stdin === undefined ? OPERATOR : {}) },
        ...(stdin === undefined ? {} : { stdin: `${stdin}\n` }),
      });
      expect(code).toBe(EXIT_USAGE);
      expect(err).toContain(`${FAR} is not reached over plain HTTP`);
      expect(at.requests).toEqual([]);
      for (const token of [PUBLISH_TOKEN, ADMIN_TOKEN]) expect(out + err).not.toContain(token);
    },
  );

  it("connects with --publish for the packs of the directory, and publishes with the token it keeps", async () => {
    const at = await deployment();
    const root = await directory(PACK);
    const asked: unknown[] = [];
    const READ_TOKEN = `scdn_pack_${"r".repeat(32)}`;
    /** The deployment, connecting commands as well: each claim is answered with a token at once. */
    const connecting: Deployment = {
      ...at,
      fetch: async (url, init) => {
        const { pathname } = new URL(url);
        if (pathname === "/api/v1/connect") {
          const body = JSON.parse(String(init.body)) as { may?: string };
          asked.push(body);
          return json(
            {
              code: "ABCD-EFGH",
              url: `${ORIGIN}/connect/ABCD-EFGH`,
              secret: `scdn_cx_${"c".repeat(32)}`,
              expiresAt: "2026-05-01T10:15:00.000Z",
              intervalSeconds: 5,
            },
            201,
          );
        }
        if (pathname === "/api/v1/connect/claim") {
          const publishes = (asked.at(-1) as { may?: string }).may === "publish";
          return json({
            status: "connected",
            token: publishes ? PUBLISH_TOKEN : READ_TOKEN,
            item: {
              id: "77777777-7777-4777-8777-777777777777",
              address: "/local/harbour",
              label: "the harbour's agent",
              createdAt: "2026-05-01T10:00:00.000Z",
              expiresAt: "2026-07-30T10:00:00.000Z",
              lastUsedAt: null,
            },
          });
        }
        return at.fetch(url, init);
      },
    };
    const store = createMemoryStore();
    const reading = await run(
      ["login", "--url", ORIGIN, "local/harbour", "--agent", "the harbour's agent"],
      connecting,
      { store },
    );
    expect(reading.code).toBe(0);
    const connected = await run(
      ["login", "--url", ORIGIN, "local/harbour/handbook", "--publish", "--agent", "the agent"],
      connecting,
      { store },
    );
    expect(connected.code).toBe(0);
    expect(asked).toEqual([
      { address: "/local/harbour", agent: "the harbour's agent" },
      { address: "/local/harbour/handbook", agent: "the agent", may: "publish" },
    ]);
    expect(connected.out).toContain(
      `Connected: a token for /local/harbour/handbook at ${ORIGIN} is kept`,
    );
    expect(connected.out).toContain("Publishing and reads of /local/harbour/handbook there");
    expect(connected.out + connected.err).not.toContain(PUBLISH_TOKEN);
    expect((await run(["logins"], at, { store })).out).toBe(
      [
        `${ORIGIN}  /local/harbour  since ${(await store.load())?.logins[0]?.since}`,
        `${ORIGIN}  /local/harbour/handbook  to publish  since ${(await store.load())?.logins[1]?.since}`,
        "",
      ].join("\n"),
    );

    // Publishing presents the token kept to publish, with no flag; a read of another pack of the
    // owner presents the one kept for the owner's packs.
    const published = await run(["publish", root, "local/harbour/handbook", "--url", ORIGIN], at, {
      store,
    });
    expect(published.code).toBe(0);
    expect(at.requests.find((request) => request.method === "PUT")?.authorization).toBe(
      `Bearer ${PUBLISH_TOKEN}`,
    );
    at.requests.length = 0;
    await run(["skills", "local/harbour/charts", "--url", ORIGIN], at, { store });
    expect(at.requests[0]?.authorization).toBe(`Bearer ${READ_TOKEN}`);

    // Publishing is asked of the packs of a directory alone, and of a person, not of a token by hand.
    for (const args of [
      ["login", "--url", ORIGIN, "gh/acme/skills", "--publish"],
      ["login", "--url", ORIGIN, "local/harbour", "--publish", "--token-stdin"],
      ["login", "--url", ORIGIN, "local/harbour/handbook/docs", "--publish"],
    ]) {
      const refused = await run(args, connecting, { store: createMemoryStore() });
      expect([args.join(" "), refused.code]).toEqual([args.join(" "), EXIT_USAGE]);
    }
  });

  it("says what the deployment refused, entry by entry, and what an answer that is none means", async () => {
    const at = await deployment();
    const root = await directory(PACK);
    at.refuse = json(
      {
        error: {
          code: "publish.check_failed",
          message: "The pack has 3 index diagnostics.",
          failures: [
            { path: "tides/SKILL.md", code: "invalid_front_matter", message: "No description." },
            { path: "", code: "archive_too_large", message: "Over the size taken." },
          ],
          total: 3,
        },
      },
      422,
    );
    const refused = await run(["publish", root, "local/harbour/handbook"], at, {
      environment: AUTHOR,
    });
    expect(refused.code).toBe(EXIT_MISSING);
    expect(refused.out).toBe("");
    expect(refused.err).toBe(
      [
        "publish.check_failed: The pack has 3 index diagnostics.",
        "- tides/SKILL.md (invalid_front_matter): No description.",
        "- the archive (archive_too_large): Over the size taken.",
        "- and 1 more",
        `Nothing changed at ${ORIGIN}.`,
        "",
      ].join("\n"),
    );

    at.refuse = new Response("404 Not Found", { status: 404 });
    const off = await run(["publish", root, "local/harbour/handbook"], at, { environment: AUTHOR });
    expect(off.code).toBe(EXIT_MISSING);
    expect(off.err).toContain(`${ORIGIN} takes no published packs`);

    at.refuse = json(
      { error: { code: "auth.invalid_token", message: "Not a token for this." } },
      401,
    );
    const denied = await run(["publish", root, "local/harbour/handbook"], at, {
      environment: AUTHOR,
    });
    expect(denied.code).toBe(EXIT_MISSING);
    expect(denied.err).toBe(
      `auth.invalid_token: Not a token for this. The token has to be one that may publish at this address, made by the operator of ${ORIGIN} or by an account a grant still lets publish there.\n`,
    );

    at.refuse = json({ error: { code: "publish.in_progress", message: "Being published." } }, 409);
    const busy = await run(["publish", root, "local/harbour/handbook"], at, {
      environment: AUTHOR,
    });
    expect(busy.code).toBe(EXIT_MISSING);
    expect(busy.err).toBe("publish.in_progress: Being published.\n");
  });

  it("waits with --wait until the new commit is the one served, and prints the API's answer with --json", async () => {
    const at = await deployment();
    const root = await directory(PACK);
    at.indexing = 2;
    const waited = await run(["publish", root, "local/harbour/handbook", "--wait"], at, {
      environment: AUTHOR,
    });
    expect(waited.code).toBe(0);
    // Two looks found the commit before still answering; the third found the new one.
    expect(at.requests.map((request) => request.method)).toEqual(["PUT", "GET", "GET", "GET"]);
    expect(waited.sleeps).toEqual([1000, 1000]);
    expect(waited.out).toContain("It is served. Read it: skillcdn skills local/harbour/handbook\n");

    // An index that failed is said, after what was done: the pack is in place all the same.
    at.failing = true;
    const failed = await run(["publish", root, "local/harbour/handbook", "--wait"], at, {
      environment: AUTHOR,
    });
    expect(failed.code).toBe(EXIT_UNREADABLE);
    expect(failed.out).toContain(`Published local/harbour/handbook at ${ORIGIN}`);
    expect(failed.err).toBe(
      "The new commit could not be indexed (index.too_large); the commit before answers. skillcdn skills local/harbour/handbook says what is served.\n",
    );
    at.failing = false;

    const data = await run(["publish", root, "local/harbour/handbook", "--json"], at, {
      environment: AUTHOR,
    });
    expect(data.code).toBe(0);
    expect(JSON.parse(data.out)).toMatchObject({
      address: "/local/harbour/handbook",
      commit: COMMIT_TWO,
      changes: { skills: { added: ["tides"] } },
    });
  });
});

describe("what a publish says it changes (ADR-0174)", () => {
  const none = { added: [], changed: [], removed: [], total: 0 };
  const changes = {
    first: false,
    rules: none,
    skills: none,
    scripts: { items: [], total: 0 },
    others: none,
  };

  it("names the other files, says where no instruction changes, and counts past the bound", () => {
    expect(
      changesLines({
        ...changes,
        others: { added: ["docs/new.md"], changed: ["docs/kiln log.md"], removed: [], total: 2 },
      }),
    ).toEqual([
      "What changes for the agents that read it:",
      "  no rule file, skill or script",
      "  other files added: docs/new.md",
      "  other files changed: docs/kiln log.md",
    ]);
    const added = Array.from({ length: PUBLISH_OTHERS_NAMED }, (_, index) => `docs/p${index}.md`);
    expect(
      changesLines({
        ...changes,
        others: { added, changed: [], removed: [], total: PUBLISH_OTHERS_NAMED + 7 },
      }).slice(-2),
    ).toEqual([
      `  other files added: ${added.join(", ")}`,
      "  and 7 more other files than are named",
    ]);
    expect(changesLines(changes)).toEqual(["Nothing changes in its files."]);
  });

  it("says a first publish is the first, instead of what changes", () => {
    expect(
      changesLines({
        ...changes,
        first: true,
        rules: { added: ["SKILLCDN.md"], changed: [], removed: [], total: 1 },
        others: {
          added: ["docs/glazes.md", "docs/kiln log.md"],
          changed: [],
          removed: [],
          total: 2,
        },
      }),
    ).toEqual([
      "The first tree in place: nothing was there before it, so every file is added:",
      "  rule files added: SKILLCDN.md",
      "  other files added: docs/glazes.md, docs/kiln log.md",
    ]);
  });
});

describe("skillcdn pull and skillcdn versions", () => {
  it("fetches what is published into a directory that is not there, to change and publish again", async () => {
    const at = await deployment();
    const root = await directory(PACK);
    await run(["publish", root, "local/harbour/handbook"], at, { environment: AUTHOR });
    const target = join(await newDirectory(), "copy");
    const pulled = await run(["pull", "local/harbour/handbook", target], at, {
      environment: AUTHOR,
    });
    expect(pulled.err).toBe("");
    expect(pulled.code).toBe(0);
    expect(filesOf(target)).toEqual(PACK);
    expect(at.requests.at(-1)).toMatchObject({
      method: "GET",
      path: "/api/v1/packs/local/harbour/handbook/archive",
      authorization: `Bearer ${PUBLISH_TOKEN}`,
    });
    expect(pulled.out).toContain(
      `Pulled local/harbour/handbook from ${ORIGIN} into ${target}: 4 files, `,
    );
    expect(pulled.out).toContain("Change the files there, then publish them: skillcdn publish ");
    // What was pulled, changed, is published from where it lies.
    await writeFile(join(target, "docs", "berths.md"), "# Berths\n\nThe west quay floods last.\n");
    const again = await run(["publish", target, "local/harbour/handbook"], at, {
      environment: AUTHOR,
    });
    expect(again.code).toBe(0);
    expect(filesOf(at.place ?? "")["docs/berths.md"]).toContain("west quay");
  });

  it("writes nothing into a directory that holds something, and leaves nothing of an archive that fails", async () => {
    const at = await deployment();
    const root = await directory(PACK);
    await run(["publish", root, "local/harbour/handbook"], at, { environment: AUTHOR });
    const asked = at.requests.length;
    // A directory with a file in it is not written into, and nothing is asked.
    const full = await run(["pull", "local/harbour/handbook", root], at, { environment: AUTHOR });
    expect(full.code).toBe(EXIT_USAGE);
    expect(full.err).toContain("is there and not empty");
    expect(at.requests.length).toBe(asked);

    // An archive cut off before its end is refused whole: the directory is not made, and
    // nothing lies beside it.
    const whole = await bytesOf(packFiles((await listPackedFiles(at.place ?? "")).files));
    at.archive = whole.subarray(0, 700);
    const parent = await newDirectory();
    const cut = await run(["pull", "local/harbour/handbook", join(parent, "copy")], at, {
      environment: AUTHOR,
    });
    expect(cut.code).toBe(EXIT_UNREADABLE);
    expect(cut.err).toContain("is not unpacked:");
    expect(cut.err).toContain("(archive_truncated)");
    expect(readdirSync(parent)).toEqual([]);

    // One that stops arriving is told from one that is damaged: asking again may do.
    at.archive = new ReadableStream({
      start: (stream) => stream.enqueue(whole.subarray(0, 700)),
      pull: (stream) => stream.error(new Error("the connection was closed")),
    });
    const stopped = await run(["pull", "local/harbour/handbook", join(parent, "copy")], at, {
      environment: AUTHOR,
    });
    expect(stopped.code).toBe(EXIT_UNREADABLE);
    expect(stopped.err).toBe(
      `The archive of /local/harbour/handbook stopped arriving from ${ORIGIN}. Nothing was written; run the command again.\n`,
    );
    expect(readdirSync(parent)).toEqual([]);

    // More than the command takes of an archive is refused the same way.
    at.archive = whole;
    const small = await run(["pull", "local/harbour/handbook", join(parent, "copy")], at, {
      environment: { ...AUTHOR, PACKS_PUBLISH_MAX_FILES: "2" },
    });
    expect(small.code).toBe(EXIT_UNREADABLE);
    expect(small.err).toContain("(too_many_files)");
    expect(readdirSync(parent)).toEqual([]);
    const unread = await run(["pull", "local/harbour/handbook", join(parent, "copy")], at, {
      environment: { ...AUTHOR, PACKS_PUBLISH_MAX_FILES: "many" },
    });
    expect(unread.code).toBe(EXIT_CONFIG);
    expect(unread.err).toContain(
      "PACKS_PUBLISH_MAX_FILES: must be an integer between 1 and 1000000",
    );

    // A pack the deployment does not have is said in its own words.
    at.archive = undefined;
    at.place = undefined;
    const nothing = await run(["pull", "local/harbour/handbook", join(parent, "copy")], at, {
      environment: AUTHOR,
    });
    expect(nothing.code).toBe(EXIT_MISSING);
    expect(nothing.err).toBe("publish.not_found: No such pack.\n");
    expect(existsSync(join(parent, "copy"))).toBe(false);
  });

  it("lists the tree in place and the ones kept from before", async () => {
    const at = await deployment();
    const { code, out } = await run(["versions", "local/harbour/handbook"], at, {
      environment: AUTHOR,
    });
    expect(code).toBe(0);
    expect(out).toBe(
      [
        `local/harbour/handbook at ${ORIGIN}, served as commit ${COMMIT_TWO}. In place:`,
        `  ${VERSION_TWO}  commit ${COMMIT_TWO}  2026-05-01 10:15 by the token "the author"  4 files, 300 bytes`,
        "Kept from before, newest first (1):",
        `  ${VERSION_ONE}  commit ${COMMIT_ONE}  2026-05-01 10:15 by the token "the author"  3 files, 250 bytes`,
        "",
      ].join("\n"),
    );
    const data = await run(["versions", "local/harbour/handbook", "--json"], at, {
      environment: AUTHOR,
    });
    expect(JSON.parse(data.out).versions).toHaveLength(1);
  });
});

describe("skillcdn admin", () => {
  const admin = (
    args: string[],
    at: Deployment,
    environment: Record<string, string | undefined> = OPERATOR,
    stdin?: string,
  ) => run(["admin", ...args, "--url", ADMIN_ORIGIN], at, { environment, stdin });

  it("takes the address of the admin API by name and the operator's token from its variable or standard input", async () => {
    const at = await deployment();
    const unnamed = await run(["admin", "tokens"], at, { environment: OPERATOR });
    expect(unnamed.code).toBe(EXIT_USAGE);
    expect(unnamed.err).toContain("Say where the deployment's admin API answers: --url <origin>.");
    // The address reads go to is not where the operator's token goes unasked.
    const elsewhere = await run(["admin", "tokens"], at, {
      environment: { ...OPERATOR, SKILLCDN_URL: ORIGIN },
    });
    expect(elsewhere.code).toBe(EXIT_USAGE);
    const without = await admin(["tokens"], at, {});
    expect(without.code).toBe(EXIT_CONFIG);
    expect(without.err).toBe(
      "invalid configuration:\n  - SKILLCDN_ADMIN_TOKEN: required: the operator's token of the deployment, or --token-stdin reads it from standard input\n",
    );
    expect(at.requests).toEqual([]);

    const listed = await admin(["tokens"], at);
    expect(listed.code).toBe(0);
    expect(at.requests.at(-1)).toEqual({
      method: "GET",
      path: "/admin/v1/pack-tokens",
      query: "",
      authorization: `Bearer ${ADMIN_TOKEN}`,
    });
    expect(listed.out).toBe(
      '55555555-5555-4555-8555-555555555555  publish  local/harbour  "the author"  made 2026-05-01  ends 2026-05-31  never used\n' +
        '66666666-6666-4666-8666-666666666666  read     local/harbour/handbook  "rivers agent"  made 2026-05-01 by Mina  ends 2026-05-31  never used\n',
    );
    const piped = await admin(
      ["tokens", "--token-stdin"],
      at,
      {},
      "operator-from-stdin-0123456789abcdef\n",
    );
    expect(piped.code).toBe(0);
    expect(at.requests.at(-1)?.authorization).toBe("Bearer operator-from-stdin-0123456789abcdef");
    expect(listed.out + piped.out + piped.err).not.toContain(ADMIN_TOKEN);
    // A page ends with the line that lists the next, as it was asked for.
    const paged = await admin(["tokens", "--limit", "1"], at);
    expect(at.requests.at(-1)).toMatchObject({ path: "/admin/v1/pack-tokens", query: "?limit=1" });
    expect(paged.out.split("\n").at(-2)).toBe(
      `2 tokens in all; the next: skillcdn admin tokens --limit 1 --cursor 1777629600000_55555555-5555-4555-8555-555555555555 --url ${ADMIN_ORIGIN}`,
    );
    await admin(["tokens", "--limit", "1", "--cursor", "1777629600000_x"], at);
    expect(at.requests.at(-1)).toMatchObject({ query: "?limit=1&cursor=1777629600000_x" });
  });

  it("makes a token with its reach, label, right and days, prints it once, and ends one", async () => {
    const at = await deployment();
    const sent: unknown[] = [];
    const recording: Deployment = {
      ...at,
      fetch: (url, init) => {
        if (init.method === "POST") {
          sent.push(JSON.parse(String(init.body)));
        }
        return at.fetch(url, init);
      },
    };
    const made = await admin(
      [
        "tokens",
        "new",
        "local/harbour",
        "--label",
        "the author",
        "--may",
        "publish",
        "--days",
        "30",
      ],
      recording,
    );
    expect(made.code).toBe(0);
    expect(sent).toEqual([
      { address: "/local/harbour", label: "the author", may: "publish", expiresInDays: 30 },
    ]);
    // never asks for a token without an end; nothing said leaves the lifetime to the server.
    await admin(["tokens", "new", "local/harbour", "--label", "a", "--days", "never"], recording);
    await admin(["tokens", "new", "local/harbour", "--label", "b"], recording);
    expect(sent.slice(1)).toEqual([
      { address: "/local/harbour", label: "a", expiresInDays: null },
      { address: "/local/harbour", label: "b" },
    ]);
    sent.length = 1;
    expect(made.out).toBe(
      [
        'A token that may publish and read at local/harbour, labeled "the author", until 2026-05-31 (id 55555555-5555-4555-8555-555555555555). It is shown this once:',
        PUBLISH_TOKEN,
        "Its holder keeps it with skillcdn login --url <this deployment, as they reach it> --token-stdin.",
        "",
      ].join("\n"),
    );
    // What a token is made from is checked before anything is asked.
    const asked = at.requests.length;
    for (const [args, said] of [
      [["tokens", "new", "local/harbour"], "Say whose the token is: --label <label>."],
      [["tokens", "new", "gh/acme/skills", "--label", "x"], "Say what the token reaches"],
      [["tokens", "new", "--label", "x"], "Say what the token reaches"],
      [
        ["tokens", "new", "local", "--label", "x", "--may", "write"],
        "--may takes read or publish.",
      ],
      [
        ["tokens", "new", "local", "--label", "x", "--days", "0"],
        "--days takes an integer between 1 and 366",
      ],
      [["tokens", "end"], "Say which token"],
      [["tokens", "mend", "x"], "skillcdn admin tokens takes new or end"],
      [["tokens", "--label", "x"], "skillcdn admin tokens takes no --label."],
      [["packs", "--before", "x"], "skillcdn admin packs takes no --before."],
      [["packs", "extra"], 'skillcdn admin packs takes no "extra".'],
      [["versions"], "Say the address of the pack: local/<owner>/<name>."],
      [["versions", "gh/acme/skills"], "local/<owner>/<name>"],
      [["restore", "local/harbour/handbook"], "as skillcdn admin versions lists it."],
      [["visibility", "local/harbour"], "Say who reads them: public, private, or inherit"],
      [["visibility", "local/harbour", "hidden"], "Say who reads them"],
      [["visibility", "gh/acme/skills", "public"], "Say which packs: local/<owner>/<name>"],
      [["visibility", "local", "public"], "Say which packs"],
      [["visibility", "local/harbour/handbook/docs", "public"], "Say which packs"],
      [["visibility", "local/harbour", "public", "extra"], 'takes no "extra".'],
      [["visibility", "local/harbour", "public", "--limit", "2"], "takes no --limit."],
      [
        ["grant"],
        "Not a verb of skillcdn admin: grant. The verbs are tokens, packs, visibility, publications, index, versions, restore, withdraw.",
      ],
      [[], "Say what to do. The verbs are tokens"],
    ] as const) {
      const refused = await admin([...args], at);
      expect({ args, code: refused.code }).toEqual({ args, code: EXIT_USAGE });
      expect(refused.err).toContain(said);
    }
    expect(at.requests.length).toBe(asked);

    const ended = await admin(["tokens", "end", "55555555-5555-4555-8555-555555555555"], at);
    expect(ended.code).toBe(0);
    expect(ended.out).toBe("The token 55555555-5555-4555-8555-555555555555 is ended.\n");
    expect(at.requests.at(-1)?.method).toBe("DELETE");
    const gone = await admin(["tokens", "end", "00000000-0000-4000-8000-000000000000"], at);
    expect(gone.code).toBe(EXIT_MISSING);
    expect(gone.err).toBe("token.not_found: No such token.\n");
  });

  it("lists the packs and the record, a page with the line that reads the next", async () => {
    const at = await deployment();
    const packs = await admin(["packs", "--limit", "2"], at);
    expect(packs.code).toBe(0);
    expect(at.requests.at(-1)).toMatchObject({ path: "/admin/v1/packs", query: "?limit=2" });
    expect(packs.out).toBe(
      [
        `local/harbour/handbook  private  commit ${COMMIT_TWO}  index ready, embedding under way  published 2026-05-01 10:15 by the token "the author"  1 version kept`,
        "local/harbour/charts  public (owner's)  not read yet  no index  placed by other means  0 versions kept",
        "A pack with no setting of its own is private, or as its owner is set: harbour public.",
        `5 packs in all; the next: skillcdn admin packs --limit 2 --cursor aGFyYm91ci9jaGFydHM --url ${ADMIN_ORIGIN}`,
        "",
      ].join("\n"),
    );

    const record = await admin(["publications", "local/harbour/handbook", "--limit", "2"], at);
    expect(record.code).toBe(0);
    expect(at.requests.at(-1)).toMatchObject({
      path: "/admin/v1/publications",
      query: "?address=%2Flocal%2Fharbour%2Fhandbook&limit=2",
    });
    expect(record.out).toBe(
      [
        `2026-05-02 10:15  local/harbour/handbook  published  by the token "the author" of Mina from 192.0.2.7  commit ${COMMIT_TWO}  rule files 1, skills 1, scripts 1, other files 1`,
        '2026-05-01 12:00  local/harbour/handbook  withdrawn  by the administrator "ada@example.test" from 192.0.2.9',
        "2026-05-01 09:00  local/harbour/handbook  refused (publish.check_failed, 2)  by the operator",
        `The rows before these: skillcdn admin publications local/harbour/handbook --limit 2 --before '2026-05-01T09:00:00.000Z~7777' --url ${ADMIN_ORIGIN}`,
        "",
      ].join("\n"),
    );
    const last = await admin(["publications", "--before", "2026-05-01T09:00:00.000Z~7777"], at);
    expect(last.out).not.toContain("The rows before these");
    expect(JSON.parse((await admin(["packs", "--json"], at)).out)).toMatchObject({
      total: 5,
      nextCursor: "aGFyYm91ci9jaGFydHM",
    });
    const onward = await admin(["packs", "--cursor", "aGFyYm91ci9jaGFydHM"], at);
    expect(at.requests.at(-1)).toMatchObject({
      path: "/admin/v1/packs",
      query: "?cursor=aGFyYm91ci9jaGFydHM",
    });
    expect(onward.out).toContain("5 packs in all; the next: skillcdn admin packs --cursor");
    const tooLong = await admin(["packs", "--limit", "101"], at);
    expect(tooLong.code).toBe(EXIT_USAGE);
  });

  it("sets who reads an owner's packs or one pack, and takes a setting back (ADR-0180)", async () => {
    const at = await deployment();
    const owner = await admin(["visibility", "local/harbour", "private"], at);
    expect(owner.code).toBe(0);
    expect(owner.out).toBe(
      "The packs of local/harbour are private, where a pack has no setting of its own.\n",
    );
    expect(at.requests.at(-1)).toEqual({
      method: "PUT",
      path: "/admin/v1/packs/local/harbour/visibility",
      query: "",
      authorization: `Bearer ${ADMIN_TOKEN}`,
    });
    const pack = await admin(["visibility", "/local/harbour/handbook", "public"], at);
    expect(pack.out).toBe("local/harbour/handbook is public.\n");
    expect(at.requests.at(-1)?.path).toBe("/admin/v1/packs/local/harbour/handbook/visibility");
    const back = await admin(["visibility", "local/harbour/handbook", "inherit"], at);
    expect(back.out).toBe("local/harbour/handbook is private now, from the level above.\n");
    const json = JSON.parse(
      (await admin(["visibility", "local/harbour", "inherit", "--json"], at)).out,
    );
    expect(json).toEqual({ address: "/local/harbour", visibility: null, effective: "private" });
  });

  it("indexes an address now, shows a pack's versions, puts one back and withdraws a pack", async () => {
    const at = await deployment();
    const indexed = await admin(["index", "local/harbour/handbook"], at);
    expect(indexed.code).toBe(0);
    expect(indexed.out).toBe(
      "/local/harbour/handbook is queued: the worker indexes it ahead of everything else.\n",
    );
    expect(at.requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/admin/v1/embeddings/index/local/harbour/handbook",
    });

    // The pack with its kept versions, read with the operator's token alone.
    const versions = await admin(["versions", "local/harbour/handbook"], at);
    expect(versions.code).toBe(0);
    expect(at.requests.at(-1)).toEqual({
      method: "GET",
      path: "/admin/v1/packs/local/harbour/handbook",
      query: "",
      authorization: `Bearer ${ADMIN_TOKEN}`,
    });
    expect(versions.out).toBe(
      [
        `local/harbour/handbook at ${ADMIN_ORIGIN}, served as commit ${COMMIT_TWO}. In place:`,
        `  ${VERSION_TWO}  commit ${COMMIT_TWO}  2026-05-01 10:15 by the token "the author"  4 files, 300 bytes`,
        "Kept from before, newest first (1):",
        `  ${VERSION_ONE}  commit ${COMMIT_ONE}  2026-05-01 10:15 by the token "the author"  3 files, 250 bytes`,
        "",
      ].join("\n"),
    );
    expect(
      JSON.parse((await admin(["versions", "local/harbour/handbook", "--json"], at)).out).versions,
    ).toHaveLength(1);

    const restored = await admin(["restore", "local/harbour/handbook", VERSION_ONE], at);
    expect(restored.code).toBe(0);
    expect(at.requests.at(-1)).toEqual({
      method: "POST",
      path: `/admin/v1/packs/local/harbour/handbook/versions/${VERSION_ONE}/restore`,
      query: "",
      authorization: `Bearer ${ADMIN_TOKEN}`,
    });
    expect(restored.out).toContain(
      `Restored local/harbour/handbook at ${ADMIN_ORIGIN}: commit ${COMMIT_ONE}, 3 files, 250 bytes, version ${VERSION_TWO}. The commit before was ${COMMIT_TWO}.`,
    );
    const unkept = await admin(
      ["restore", "local/harbour/handbook", "20260101T000000000Z-00000000"],
      at,
    );
    expect(unkept.code).toBe(EXIT_MISSING);
    expect(unkept.err).toBe("publish.not_found: No such version.\n");

    const withdrawn = await admin(["withdraw", "local/harbour/handbook"], at);
    expect(withdrawn.code).toBe(0);
    expect(at.requests.at(-1)).toMatchObject({
      method: "DELETE",
      path: "/admin/v1/packs/local/harbour/handbook",
      authorization: `Bearer ${ADMIN_TOKEN}`,
    });
    expect(withdrawn.out).toBe(
      `Withdrawn: local/harbour/handbook at ${ADMIN_ORIGIN} is nothing from now on, and what was indexed of it is removed. Its tree (4 files, 300 bytes) lies with the withdrawn packs as ${VERSION_TWO}; the versions kept before it stay.\n`,
    );

    // The operator's token went to the admin API and to nothing else.
    expect(at.requests.every((request) => request.path.startsWith("/admin/v1/"))).toBe(true);

    // The address everyone reaches answers none of it where the admin API has a port of its
    // own, and a deployment that takes no published packs answers no such operation.
    for (const verb of [["tokens"], ["versions", "local/harbour/handbook"]]) {
      const elsewhere = await run(["admin", ...verb, "--url", ORIGIN], at, {
        environment: OPERATOR,
      });
      expect(elsewhere.code).toBe(EXIT_MISSING);
      expect(elsewhere.err).toContain(
        `${ORIGIN} does not answer that: the admin API is not at this address (where ADMIN_PORT is set it answers on that port alone)`,
      );
    }
    const absent = await admin(["withdraw", "local/harbour/elsewhere"], at);
    expect(absent.code).toBe(EXIT_MISSING);
    expect(absent.err).toContain(`${ADMIN_ORIGIN} does not answer that`);
  });
});
