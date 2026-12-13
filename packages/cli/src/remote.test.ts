import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { FetchLike } from "@skillcdn/client";
import { hubBody, parseAddress, parseRepoPath, restMountSchema } from "@skillcdn/core";
import { INDEX_LIMIT_DEFAULTS } from "@skillcdn/indexer";
import { describe, expect, it } from "vitest";
import {
  COMMIT_LINE,
  DEFAULT_ORIGIN,
  EXIT_MISSING,
  EXIT_UNREADABLE,
  EXIT_USAGE,
  runCli,
} from "./cli.js";
import { createMemoryStore, originOf } from "./credentials.js";
import { createDirectoryStore, createMemoryDirectoryStore } from "./directory.js";
import { openDirectory } from "./local.js";
import { type Pack, PackError } from "./pack.js";

// A deployment, as far as the command can tell: a fake fetch that answers the REST routes of
// an address from a pack read on this machine, in the API's own shapes. The command's reads of
// a deployment are then held against its reads of the directory.

async function repository(files: Record<string, string>, name = "skills"): Promise<string> {
  const parent = await mkdtemp(join(tmpdir(), "skillcdn-remote-"));
  const root = join(parent, name);
  for (const [file, contents] of Object.entries(files)) {
    const parts = file.split("/");
    await mkdir(join(root, ...parts.slice(0, -1)), { recursive: true });
    await writeFile(join(root, ...parts), contents);
  }
  return root;
}

const PACK: Record<string, string> = {
  "SKILLCDN.md": "---\nname: Acme skills\ndescription: The skills of Acme.\n---\nBe brief.\n",
  "marketing/ads/SKILL.md":
    "---\nname: ads\ndescription: Writes ad copy for a product page.\n---\n# Ads\n\nWrite three variants.\n",
  "docs/guide.md": "# Guide\n\nHow the skills are used.\n",
};

interface Deployment {
  readonly fetch: FetchLike;
  readonly requests: { readonly url: string; readonly authorization: string | undefined }[];
  /** How many times the index was asked for before it was ready. */
  indexing: number;
}

/** A deployment that serves `root` at `/gh/acme/skills`, indexing it for the first `indexing` looks. */
async function deploymentOf(root: string, indexing = 0): Promise<Deployment> {
  const opened = await openDirectory({
    directory: root,
    as: "local/acme/skills",
    limits: INDEX_LIMIT_DEFAULTS,
  });
  if ("error" in opened) throw new Error(opened.error);
  const pack: Pack = opened;
  const state: Deployment = {
    requests: [],
    indexing,
    fetch: async (url, init) => {
      const headers = init.headers as Record<string, string>;
      state.requests.push({ url, authorization: headers.authorization });
      const parsed = new URL(url);
      const match =
        /^\/api\/v1\/(mounts|browse|find|skills|files|rows|code)\/gh\/acme\/skills$/.exec(
          parsed.pathname,
        );
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        });
      if (match === null) {
        return json({ error: { code: "mount.repo_not_found", message: "not found" } }, 404);
      }
      const q = parsed.searchParams;
      const number = (name: string) => (q.get(name) === null ? undefined : Number(q.get(name)));
      // While the commit is indexed, a read says so as the API does: in its body, or as a refusal.
      if (state.indexing > 0 && match[1] !== "mounts") {
        return ["browse", "find", "skills"].includes(match[1] ?? "")
          ? json({ status: "indexing" })
          : json({ error: { code: "index.indexing", message: "being indexed" } }, 503);
      }
      try {
        switch (match[1]) {
          case "mounts": {
            const mount = await pack.mount();
            // As the deployment names it: the address of the repository at the host.
            const named = {
              ...mount,
              address: "/gh/acme/skills",
              repository: { ...mount.repository, host: "gh", owner: "acme", name: "skills" },
            };
            if (state.indexing > 0) {
              state.indexing -= 1;
              return json({ ...named, index: { status: "indexing" } });
            }
            return json(named);
          }
          case "browse":
            return json(
              await pack.browse({
                path: q.get("path") ?? undefined,
                cursor: q.get("cursor") ?? undefined,
                limit: number("limit"),
              }),
            );
          case "find":
            return json(
              await pack.find({
                query: q.get("query") ?? undefined,
                path: q.get("path") ?? undefined,
                cursor: q.get("cursor") ?? undefined,
                limit: number("limit"),
              }),
            );
          case "skills":
            return json(await pack.skill(q.get("path") ?? "", q.get("cursor") ?? undefined));
          case "files":
            return json(
              await pack.file({
                path: q.get("path") ?? "",
                offset: number("offset"),
                limit: number("limit"),
              }),
            );
          case "rows":
          case "code":
            return json(
              await pack[match[1]]({
                path: q.get("path") ?? undefined,
                heading: q.get("heading") ?? undefined,
                cursor: q.get("cursor") ?? undefined,
                limit: number("limit"),
              }),
            );
          default:
            return json({ error: { code: "internal", message: "no" } }, 500);
        }
      } catch (error) {
        if (error instanceof PackError) {
          return json(
            {
              error: {
                code: error.code,
                message: error.message,
                ...(error.sourceUrl === undefined ? {} : { sourceUrl: error.sourceUrl }),
              },
            },
            error.status,
          );
        }
        throw error;
      }
    },
  };
  return state;
}

async function run(
  args: string[],
  deployment: Deployment,
  options: {
    readonly environment?: Record<string, string | undefined>;
    readonly store?: ReturnType<typeof createMemoryStore>;
    readonly directory?: ReturnType<typeof createMemoryDirectoryStore>;
    readonly stdin?: string;
    readonly cwd?: string;
    /** The names the resolver knows; it knows no other, and no test asks the system's. */
    readonly addresses?: Record<string, readonly string[]>;
  } = {},
) {
  let out = "";
  let err = "";
  const resolved: string[] = [];
  const code = await runCli(args, {
    environment: options.environment ?? {},
    stdout: (text) => {
      out += text;
    },
    stderr: (text) => {
      err += text;
    },
    fetch: deployment.fetch,
    addresses: async (name) => {
      resolved.push(name);
      const addresses = options.addresses?.[name];
      if (addresses === undefined) {
        throw new Error(`getaddrinfo ENOTFOUND ${name}`);
      }
      return addresses;
    },
    store: options.store,
    directory: options.directory,
    cwd: options.cwd,
    sleep: async () => undefined,
    readStdin: async () => options.stdin ?? "",
    now: () => new Date("2026-10-18T00:00:00Z"),
    userAgent: "skillcdn-cli/test",
  });
  return { code, out, err, resolved };
}

/** The words of a read with the source line left out, which names where the pack is. */
const withoutSource = (text: string): string =>
  text.replaceAll(/^Source: .*$/gm, "Source: (elsewhere)");

describe("a pack at a deployment", () => {
  it("reads the same words as from the directory it was read from", async () => {
    const root = await repository(PACK);
    const deployment = await deploymentOf(root);
    const local = await run(
      ["skill", root, "marketing/ads/SKILL.md", "--as", "local/acme/skills"],
      deployment,
    );
    const remote = await run(
      ["skill", "gh/acme/skills", "marketing/ads/SKILL.md", "--url", "https://skillcdn.example"],
      deployment,
    );
    expect(remote.err).toBe("");
    expect(remote.code).toBe(0);
    expect(withoutSource(remote.out)).toBe(withoutSource(local.out));
    expect(remote.out).toContain("Source: acme/skills (commit 0000000)");
    const browsed = await run(
      ["browse", "gh/acme/skills", "--url", "https://skillcdn.example"],
      deployment,
    );
    const listed = await run(["skills", "https://skillcdn.example/gh/acme/skills"], deployment);
    const found = await run(
      ["find", "gh/acme/skills", "ad", "copy", "--url", "https://skillcdn.example"],
      deployment,
    );
    const read = await run(
      ["file", "gh/acme/skills", "docs/guide.md", "--url", "https://skillcdn.example"],
      deployment,
    );
    expect(browsed.out).toContain("- directory: marketing; 1 skill");
    expect(listed.out).toContain("Acme skills: The skills of Acme.");
    expect(listed.out).toContain("skill: ads (marketing/ads/SKILL.md)");
    expect(found.out).toContain("1. skill: ads (marketing/ads/SKILL.md)");
    expect(read.out).toContain("--- content ---\n# Guide");
    const byUri = await run(
      [
        "skill",
        "skill://gh/acme/skills/marketing/ads/SKILL.md",
        "--url",
        "https://skillcdn.example",
      ],
      deployment,
    );
    expect(withoutSource(byUri.out)).toBe(withoutSource(local.out));
  });

  it("waits while the deployment indexes a commit it sees for the first time", async () => {
    const root = await repository(PACK);
    const deployment = await deploymentOf(root, 2);
    const { code, out } = await run(
      ["skills", "gh/acme/skills", "--url", "https://skillcdn.example", "--json"],
      deployment,
    );
    expect(code).toBe(0);
    const mount = restMountSchema.parse(JSON.parse(out));
    expect(mount.index.status).toBe("ready");
    expect(deployment.requests.filter((request) => request.url.includes("/mounts/")).length).toBe(
      3,
    );
  });

  it("asks for the mount once where a read prints from it, and not at all where it does not", async () => {
    const root = await repository({
      ...PACK,
      "docs/codes.md": "# Codes\n\n| Code | Meaning |\n|---|---|\n| A1 | Open |\n",
    });
    const deployment = await deploymentOf(root);
    const asked = async (args: string[]): Promise<string[]> => {
      deployment.requests.length = 0;
      const { code } = await run([...args, "--url", "https://skillcdn.example"], deployment);
      expect(code).toBe(0);
      return deployment.requests.map(
        (request) => new URL(request.url).pathname.split("/")[3] ?? "",
      );
    };
    // The words an agent is given name the pack and its commit: one look at the mount, then the read.
    expect(await asked(["find", "gh/acme/skills", "ads"])).toEqual(["mounts", "find"]);
    expect(await asked(["skill", "gh/acme/skills", "marketing/ads/SKILL.md"])).toEqual([
      "mounts",
      "skills",
    ]);
    expect(await asked(["file", "gh/acme/skills", "docs/guide.md"])).toEqual(["mounts", "files"]);
    expect(await asked(["browse", "gh/acme/skills", "docs"])).toEqual(["mounts", "browse"]);
    // The API's JSON and the data of a document are the read's own answer.
    expect(await asked(["find", "gh/acme/skills", "ads", "--json"])).toEqual(["find"]);
    expect(await asked(["file", "gh/acme/skills", "docs/guide.md", "--json"])).toEqual(["files"]);
    expect(await asked(["rows", "gh/acme/skills", "docs/codes.md"])).toEqual(["rows"]);
    expect(await asked(["code", "gh/acme/skills", "docs"])).toEqual(["code"]);
  });

  it("waits for the index where a read that asks for no mount finds the commit being indexed", async () => {
    const root = await repository({
      ...PACK,
      "docs/codes.md": "# Codes\n\n| Code | Meaning |\n|---|---|\n| A1 | Open |\n",
    });
    for (const args of [
      ["rows", "gh/acme/skills", "docs/codes.md"],
      ["find", "gh/acme/skills", "ads", "--json"],
    ]) {
      const deployment = await deploymentOf(root, 2);
      const { code, out } = await run([...args, "--url", "https://skillcdn.example"], deployment);
      expect(code).toBe(0);
      expect(out).toContain(args[0] === "rows" ? "A1" : "marketing/ads/SKILL.md");
      // The read, the mount until its index is there, and the read again.
      expect(
        deployment.requests.map((request) => new URL(request.url).pathname.split("/")[3]),
      ).toEqual([args[0], "mounts", "mounts", "mounts", args[0]]);
    }
  });

  it("presents the token kept for the deployment, and no other", async () => {
    const root = await repository(PACK);
    const deployment = await deploymentOf(root);
    const store = createMemoryStore({
      logins: [
        { url: "https://skillcdn.example", token: "scdn_repo_kept", since: undefined },
        { url: "https://other.example", token: "scdn_repo_other", since: undefined },
      ],
    });
    await run(["skills", "gh/acme/skills", "--url", "https://skillcdn.example"], deployment, {
      store,
    });
    expect(
      deployment.requests.every((request) => request.authorization === "Bearer scdn_repo_kept"),
    ).toBe(true);
    deployment.requests.length = 0;
    await run(["skills", "gh/acme/skills", "--url", "https://skillcdn.example"], deployment, {
      store,
      environment: { SKILLCDN_URL: "https://skillcdn.example", SKILLCDN_TOKEN: "scdn_repo_env" },
    });
    expect(
      deployment.requests.every((request) => request.authorization === "Bearer scdn_repo_env"),
    ).toBe(true);
    deployment.requests.length = 0;
    await run(["skills", "gh/acme/skills", "--url", "https://skillcdn.example"], deployment, {
      store,
      environment: { SKILLCDN_URL: "https://elsewhere.example", SKILLCDN_TOKEN: "scdn_repo_env" },
    });
    // The environment's pair is for another deployment: the login kept for this one is sent.
    expect(
      deployment.requests.every((request) => request.authorization === "Bearer scdn_repo_kept"),
    ).toBe(true);
    const half = await run(["skills", "gh/acme/skills"], deployment, {
      environment: { SKILLCDN_TOKEN: "scdn_repo_env" },
    });
    expect(half.code).toBe(EXIT_USAGE);
    expect(half.err).toContain("taken together or not at all");
    expect(half.err).not.toContain("scdn_repo_env");
  });

  it("reads the pack the directory is bound to, where it is bound to", async () => {
    const root = await repository(PACK);
    const deployment = await deploymentOf(root);
    const directory = createMemoryDirectoryStore();
    const bound = await run(
      ["use", "gh/acme/skills", "--url", "https://skillcdn.example"],
      deployment,
      {
        directory,
      },
    );
    expect(bound.code).toBe(0);
    expect(bound.out).toContain("This directory reads /gh/acme/skills at https://skillcdn.example");
    // Whether the file is committed, before anything commits it: not in a public repository
    // when it names a deployment of one's own, as this one does.
    expect(bound.out).toContain(`\n${COMMIT_LINE}\n`);
    expect(COMMIT_LINE).toContain(
      "unless the repository is public and the file names a deployment of your own or a private pack",
    );
    // And how the agents that work here learn of it: the sentence for the checkout's agreement.
    expect(bound.out).toContain("AGENTS.md, or CLAUDE.md where that is the file agents read");
    expect(bound.out).toContain(
      "**Bound to a pack?** Before the first step, run `skillcdn status`: when it names a pack",
    );
    const { code, out } = await run(["skill", "marketing/ads/SKILL.md"], deployment, { directory });
    expect(code).toBe(0);
    expect(out).toContain("Skill: ads");
    expect(deployment.requests[0]?.url.startsWith("https://skillcdn.example/")).toBe(true);
    const nowhere = await run(["skills"], deployment);
    expect(nowhere.code).toBe(EXIT_USAGE);
    expect(nowhere.err).toContain("skillcdn use <address>");
    const wrong = await run(["use", "local/packs/acme"], deployment, { directory });
    expect(wrong.code).toBe(EXIT_USAGE);
  });

  it("keeps a token read from standard input, names the deployments, and forgets one", async () => {
    const root = await repository(PACK);
    const deployment = await deploymentOf(root);
    const store = createMemoryStore();
    const kept = await run(
      ["login", "--url", "https://skillcdn.example", "--token-stdin"],
      deployment,
      {
        store,
        stdin: "scdn_repo_secret\n",
      },
    );
    expect(kept.code).toBe(0);
    expect(kept.out).toContain("A token is kept for every repository at https://skillcdn.example");
    expect(kept.out).not.toContain("scdn_repo_secret");
    const listed = await run(["logins"], deployment, { store });
    expect(listed.out).toBe(
      "https://skillcdn.example  every repository  since 2026-10-18T00:00:00.000Z\n",
    );
    // Without a repository to connect to, and without a token to read, there is nothing to do.
    const fromArgument = await run(["login", "--url", "https://skillcdn.example"], deployment, {
      store,
    });
    expect(fromArgument.code).toBe(EXIT_USAGE);
    expect(fromArgument.err).toContain("Say which repository or packs to connect to");
    // A token given for one repository is kept beside the one for every repository.
    const forOne = await run(
      ["login", "--url", "https://skillcdn.example", "gh/acme/skills", "--token-stdin"],
      deployment,
      { store, stdin: "scdn_repo_one" },
    );
    expect(forOne.out).toContain("A token is kept for /gh/acme/skills at https://skillcdn.example");
    expect((await run(["logins"], deployment, { store })).out.split("\n")).toEqual([
      "https://skillcdn.example  every repository  since 2026-10-18T00:00:00.000Z",
      "https://skillcdn.example  /gh/acme/skills  since 2026-10-18T00:00:00.000Z",
      "",
    ]);
    const forgotOne = await run(
      ["logout", "--url", "https://skillcdn.example", "gh/acme/skills"],
      deployment,
      { store },
    );
    // The account page says Disconnect for what an agent holds, and the command sends the person
    // there in the same word.
    expect(forgotOne.out).toBe(
      "The token kept for /gh/acme/skills at https://skillcdn.example is forgotten here; disconnect it on the account page as well.\n",
    );
    expect((await run(["logins"], deployment, { store })).out).toBe(
      "https://skillcdn.example  every repository  since 2026-10-18T00:00:00.000Z\n",
    );
    // Over plain HTTP a token is kept for this machine and a private network alone (ADR-0176).
    const insecure = await run(
      ["login", "--url", "http://skillcdn.example", "--token-stdin"],
      deployment,
      {
        store,
        stdin: "x",
        addresses: { "skillcdn.example": ["203.0.113.9"] },
      },
    );
    expect(insecure.code).toBe(EXIT_USAGE);
    expect(insecure.err).toContain("http://skillcdn.example is not reached over plain HTTP");
    const forgotten = await run(["logout", "--url", "https://skillcdn.example"], deployment, {
      store,
    });
    expect(forgotten.out).toContain("is forgotten here");
    expect((await run(["logins"], deployment, { store })).out).toBe(
      "No token is kept for any deployment.\n",
    );
  });

  it("connects with a code a person approves, and keeps the token for that repository", async () => {
    const root = await repository(PACK);
    const deployment = await deploymentOf(root);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    const item = {
      id: "11111111-1111-4111-8111-111111111111",
      address: "/gh/acme/skills",
      label: "Claude Code on a laptop",
      createdAt: "2026-10-18T00:00:00.000Z",
      expiresAt: "2027-01-16T00:00:00.000Z",
      lastUsedAt: null,
    };
    let claims = 0;
    let approved = true;
    /** The deployment, connecting commands as well: pending twice, then the token. */
    const connecting: Deployment = {
      ...deployment,
      fetch: async (url, init) => {
        const { pathname } = new URL(url);
        if (pathname === "/api/v1/connect") {
          expect(init.method).toBe("POST");
          expect(JSON.parse(String(init.body))).toEqual({
            address: "/gh/acme/skills",
            agent: "Claude Code on a laptop",
          });
          return json(
            {
              code: "ABCD-EFGH",
              url: "https://skillcdn.example/connect/ABCD-EFGH",
              secret: "scdn_cx_secret",
              expiresAt: "2026-10-18T00:10:00.000Z",
              intervalSeconds: 5,
            },
            201,
          );
        }
        if (pathname === "/api/v1/connect/claim") {
          claims += 1;
          expect(JSON.parse(String(init.body))).toEqual({ secret: "scdn_cx_secret" });
          if (!approved) {
            return json({ error: { code: "connect.not_found", message: "Nothing waits." } }, 404);
          }
          return claims < 3
            ? json({ status: "pending", expiresAt: "2026-10-18T00:10:00.000Z" })
            : json({ status: "connected", token: "scdn_repo_connected", item });
        }
        return deployment.fetch(url, init);
      },
    };
    const store = createMemoryStore();
    const connected = await run(
      [
        "login",
        "--url",
        "https://skillcdn.example",
        "gh/acme/skills",
        "--agent",
        "Claude Code on a laptop",
      ],
      connecting,
      { store },
    );
    expect(connected.code).toBe(0);
    expect(connected.out).toContain("open https://skillcdn.example/connect/ABCD-EFGH signed in");
    expect(connected.out).toContain("the code ABCD-EFGH");
    expect(connected.out).toContain(
      "Connected: a token for /gh/acme/skills at https://skillcdn.example is kept",
    );
    expect(connected.out).toContain('"Claude Code on a laptop" until 2027-01-16');
    expect(connected.out).not.toContain("scdn_");
    expect(connected.out).not.toContain("replaced");
    expect(claims).toBe(3);

    // Kept for the repository: presented there, and nowhere else at the deployment.
    deployment.requests.length = 0;
    await run(["skills", "gh/acme/skills", "--url", "https://skillcdn.example"], deployment, {
      store,
    });
    expect(deployment.requests.length).toBeGreaterThan(0);
    expect(
      deployment.requests.every(
        (request) => request.authorization === "Bearer scdn_repo_connected",
      ),
    ).toBe(true);
    deployment.requests.length = 0;
    await run(["skills", "gh/acme/other", "--url", "https://skillcdn.example"], deployment, {
      store,
    });
    expect(deployment.requests.every((request) => request.authorization === undefined)).toBe(true);
    expect((await run(["logins"], deployment, { store })).out).toBe(
      "https://skillcdn.example  /gh/acme/skills  since 2026-10-18T00:00:00.000Z\n",
    );

    // The pack the directory is bound to is the repository, when none is said.
    const directory = createMemoryDirectoryStore({
      pack: "/gh/acme/skills",
      url: "https://skillcdn.example",
    });
    claims = 0;
    const again = await run(
      ["login", "--url", "https://skillcdn.example", "--agent", "Claude Code on a laptop"],
      connecting,
      { store, directory },
    );
    expect(again.code).toBe(0);
    // It replaces the token kept for the same repository, which lives on at the deployment.
    expect(again.out).toContain(
      "the person ends it on their account page. The token kept before, since 2026-10-18, is replaced here; disconnect it on the account page.\n",
    );
    expect((await run(["logins"], deployment, { store })).out.split("\n")).toHaveLength(2);
    // And so does a token made by hand, kept for the same place.
    const byHand = await run(
      ["login", "--url", "https://skillcdn.example", "gh/acme/skills", "--token-stdin"],
      deployment,
      { store, stdin: `scdn_repo_${"h".repeat(24)}\n` },
    );
    expect(byHand.out).toContain(
      "Reads there present it. The token kept before, since 2026-10-18, is replaced here; disconnect it on the account page.\n",
    );
    expect(byHand.out).not.toContain("hhhh");

    // Declined, or not approved in time: the command says so and keeps nothing.
    approved = false;
    const declined = await run(
      [
        "login",
        "--url",
        "https://skillcdn.example",
        "gh/acme/skills",
        "--agent",
        "Claude Code on a laptop",
      ],
      connecting,
      { store: createMemoryStore() },
    );
    expect(declined.code).toBe(EXIT_MISSING);
    expect(declined.err).toContain("not approved in time, or the person said it was not theirs");

    // A deployment where nobody signs in connects no command, and says what to do instead.
    const nobody = await run(
      ["login", "--url", "https://skillcdn.example", "gh/acme/skills"],
      deployment,
      { store: createMemoryStore() },
    );
    expect(nobody.code).toBe(EXIT_MISSING);
    expect(nobody.err).toContain("connects no command");
    expect(nobody.err).toContain("--token-stdin");
  });

  it("binds a directory on this machine, and reads it with no deployment and no token", async () => {
    const root = await repository(PACK, "acme");
    const deployment = await deploymentOf(root);
    const directory = createMemoryDirectoryStore();
    const cwd = dirname(root);
    const bound = await run(["use", "acme"], deployment, { directory, cwd });
    expect(bound.code).toBe(0);
    expect(bound.out).toMatch(
      /This directory reads \/local\/[^/]+\/acme from acme, on this machine/,
    );
    expect(bound.out).toContain(`\n${COMMIT_LINE}\n`);
    expect(bound.out).toContain("**Bound to a pack?**");
    const read = await run(["skills"], deployment, { directory, cwd });
    expect(read.code).toBe(0);
    expect(read.out).toContain("marketing/ads/SKILL.md");
    expect(deployment.requests).toEqual([]);
    const status = await run(["status"], deployment, { directory, cwd });
    expect(status.code).toBe(0);
    expect(status.out).toContain("a directory on this machine: no deployment and no token");
    expect(status.out).toContain("Next: skillcdn skills.");
    // A directory that is not there, and a deployment named for one.
    expect((await run(["use", "./nowhere"], deployment, { directory, cwd })).code).toBe(
      EXIT_UNREADABLE,
    );
    expect(
      (
        await run(["use", "acme", "--url", "https://skillcdn.example"], deployment, {
          directory,
          cwd,
        })
      ).code,
    ).toBe(EXIT_USAGE);
  });

  it("reads a folder of the bound pack, and not the directory of that name here", async () => {
    // A checkout bound to its own pack: every folder of the pack is a directory here as well.
    const root = await repository(PACK, "acme");
    const deployment = await deploymentOf(root);
    const directory = createMemoryDirectoryStore();
    const here = { directory, cwd: root };
    expect((await run(["use", "."], deployment, here)).code).toBe(0);
    const folder = await run(["browse", "marketing/ads"], deployment, here);
    expect(folder.code).toBe(0);
    expect(folder.out).toContain("Folder: marketing/ads\n");
    expect(folder.out).toContain("- skill: marketing/ads/SKILL.md (ads)");
    const listed = await run(["file", "docs"], deployment, here);
    expect(listed.code).toBe(0);
    expect(listed.out).toContain("docs/guide.md");
    // The words of a search are all words, the name of a folder among them.
    const found = await run(["find", "docs", "guide"], deployment, here);
    expect(found.code).toBe(0);
    expect(found.out).toContain('for "docs guide" in ');
    // A directory written as a path is a pack of its own, here as anywhere.
    const other = await run(["browse", "./marketing/ads"], deployment, here);
    expect(other.code).toBe(0);
    expect(other.out).toContain("Folder: repository root\n");
    expect(other.out).toContain("- skill: SKILL.md (ads)");
    // And where nothing is bound, a directory named first is the pack, as it was.
    const unbound = await run(["browse", "marketing/ads"], deployment, { cwd: root });
    expect(unbound.code).toBe(0);
    expect(unbound.out).toContain("Folder: repository root\n");
  });

  it("names the page to start from by a line that runs where the read ran, bound or not", async () => {
    const root = await repository(
      {
        ...PACK,
        "SKILLCDN.md":
          "---\nname: Acme skills\ndescription: The skills of Acme.\nstart: guide/finding-a-skill.md\n---\nBe brief.\n",
        "README.md": "# Acme skills\n\nFor the people who open the repository.\n",
        "guide/finding-a-skill.md": "# Finding a skill\n\nSearch by the task.\n",
      },
      "acme",
    );
    const deployment = await deploymentOf(root);
    // A directory bound to no pack: the pack is given, and what reads a file names it as it
    // was given. The line without it ended as a usage error there.
    const unbound = { cwd: root };
    const told = await run(["skills", "."], deployment, unbound);
    expect(told.code).toBe(0);
    expect(told.out).toContain(
      "\nStart here, before a task: skillcdn file . guide/finding-a-skill.md\nManifest: skillcdn file . SKILLCDN.md for the pack's metadata and rules.\n",
    );
    const page = await run(["file", ".", "guide/finding-a-skill.md"], deployment, unbound);
    expect(page.code).toBe(0);
    expect(page.out).toContain("Search by the task.");
    const manifest = await run(["file", ".", "SKILLCDN.md"], deployment, unbound);
    expect(manifest.code).toBe(0);
    const bare = await run(["file", "guide/finding-a-skill.md"], deployment, unbound);
    expect(bare.code).toBe(EXIT_USAGE);
    expect(bare.err).toContain("Say which pack");
    // Where the pack is read under another name, the line says so as the read did.
    const named = await run(["skills", ".", "--as", "local/acme/skills"], deployment, unbound);
    expect(named.out).toContain(
      "\nStart here, before a task: skillcdn file . guide/finding-a-skill.md --as local/acme/skills\n",
    );
    // The overview of the root is named the same way by the read that lists the root.
    const listed = await run(["browse", "."], deployment, unbound);
    expect(listed.out).toContain("\nOptional overview: skillcdn file . README.md\n");
    expect((await run(["file", ".", "README.md"], deployment, unbound)).code).toBe(0);

    // A directory bound to the pack: none is given, the line names none, and it runs there.
    const here = { directory: createMemoryDirectoryStore(), cwd: root };
    expect((await run(["use", "."], deployment, here)).code).toBe(0);
    const bound = await run(["skills"], deployment, here);
    expect(bound.out).toContain(
      "\nStart here, before a task: skillcdn file guide/finding-a-skill.md\nManifest: skillcdn file SKILLCDN.md for the pack's metadata and rules.\n",
    );
    expect((await run(["file", "guide/finding-a-skill.md"], deployment, here)).code).toBe(0);

    // A path a shell would split is one word of the line, as in the other lines to run.
    const spaced = await repository(
      {
        ...PACK,
        "SKILLCDN.md":
          "---\nname: Acme skills\ndescription: The skills of Acme.\nstart: guide/finding a skill.md\n---\n",
        "guide/finding a skill.md": "# Finding a skill\n\nSearch by the task.\n",
      },
      "spaced",
    );
    const quoted = await run(["skills", "."], await deploymentOf(spaced), { cwd: spaced });
    expect(quoted.out).toContain(
      "\nStart here, before a task: skillcdn file . 'guide/finding a skill.md'\n",
    );
  });

  it("ends the kinds with the lines that go on where the read ran, bound or not", async () => {
    const root = await repository(
      {
        ...PACK,
        "marketing/SKILLCDN.md":
          "---\nname: Marketing\ndescription: Ad copy for a product page. Use when a campaign starts.\n---\n",
      },
      "acme",
    );
    const deployment = await deploymentOf(root);
    const closing = (out: string): string[] => out.trimEnd().split("\n").slice(-3);
    // A directory bound to no pack: the search of a kind's folder and the load name the pack
    // as it was given. The commands without it ended as usage errors there.
    const unbound = { cwd: root };
    const told = await run(["skills", ".", "--kinds"], deployment, unbound);
    expect(told.code).toBe(0);
    expect(closing(told.out)).toEqual([
      "A job of one of these kinds begins with its skill. Find it by two or three nouns of the job, kept to the kind's folder: skillcdn find . <words> --path <the kind's folder>",
      "Load it by the path of its SKILL.md: skillcdn skill . <its path>",
      "A job of none of these kinds needs no search.",
    ]);
    const found = await run(
      ["find", ".", "ad", "copy", "--path", "marketing/"],
      deployment,
      unbound,
    );
    expect(found.code).toBe(0);
    expect(found.out).toContain("1. skill: ads (marketing/ads/SKILL.md)");
    const bare = await run(["find", "ad", "copy", "--path", "marketing/"], deployment, unbound);
    expect(bare.code).toBe(EXIT_USAGE);
    expect(bare.err).toContain("Say which pack");
    // Where the pack is read under another name, or at a deployment, the lines say so as the
    // read did, after what its reader puts in.
    const named = await run(
      ["skills", ".", "--kinds", "--as", "local/acme/skills"],
      deployment,
      unbound,
    );
    expect(closing(named.out).slice(0, 2)).toEqual([
      "A job of one of these kinds begins with its skill. Find it by two or three nouns of the job, kept to the kind's folder: skillcdn find . <words> --path <the kind's folder> --as local/acme/skills",
      "Load it by the path of its SKILL.md: skillcdn skill . <its path> --as local/acme/skills",
    ]);
    const remote = await run(
      ["skills", "gh/acme/skills", "--kinds", "--url", "https://skillcdn.example"],
      deployment,
    );
    expect(closing(remote.out).slice(0, 2)).toEqual([
      "A job of one of these kinds begins with its skill. Find it by two or three nouns of the job, kept to the kind's folder: skillcdn find gh/acme/skills <words> --path <the kind's folder> --url https://skillcdn.example",
      "Load it by the path of its SKILL.md: skillcdn skill gh/acme/skills <its path> --url https://skillcdn.example",
    ]);
    // The folder is asked of the deployment as a read takes it, without the slash it was typed with.
    const before = deployment.requests.length;
    const there = await run(
      [
        "find",
        "gh/acme/skills",
        "ad",
        "copy",
        "--path",
        "marketing/",
        "--url",
        "https://skillcdn.example",
      ],
      deployment,
    );
    expect(there.code).toBe(0);
    expect(there.out).toContain("1. skill: ads (marketing/ads/SKILL.md)");
    const asked = deployment.requests
      .slice(before)
      .map((request) => new URL(request.url))
      .find((url) => url.pathname.startsWith("/api/v1/find/"));
    expect(asked?.searchParams.get("path")).toBe("marketing");

    // A directory bound to the pack: none is given, the lines name none, and they run there.
    const here = { directory: createMemoryDirectoryStore(), cwd: root };
    expect((await run(["use", "."], deployment, here)).code).toBe(0);
    const bound = await run(["skills", "--kinds"], deployment, here);
    expect(closing(bound.out).slice(0, 2)).toEqual([
      "A job of one of these kinds begins with its skill. Find it by two or three nouns of the job, kept to the kind's folder: skillcdn find <words> --path <the kind's folder>",
      "Load it by the path of its SKILL.md: skillcdn skill <its path>",
    ]);
    expect((await run(["find", "ad", "copy", "--path", "marketing/"], deployment, here)).code).toBe(
      0,
    );

    // A pack whose name has no spelling every shell takes: a sentence says what to give the
    // command, the flag for the folder with it, and no line is printed (ADR-0135).
    const odd = await repository(PACK, "it's $HOME");
    const unspelled = await run(
      ["skills", odd, "--kinds", "--as", "local/acme/skills"],
      await deploymentOf(odd),
    );
    expect(unspelled.err).toBe("");
    expect(unspelled.code).toBe(0);
    const why =
      "no line is printed to run: a word of it has no one spelling that bash, zsh and PowerShell all take whole";
    expect(unspelled.out).toContain(
      `kept to the kind's folder: skillcdn find with the pack, the words and the kind's folder after --path, each quoted for your shell (${why})\n`,
    );
    expect(unspelled.out).toContain(
      `\nLoad it by the path of its SKILL.md: skillcdn skill with the pack and the path of its SKILL.md, each quoted for your shell (${why})\n`,
    );
    expect(unspelled.out).not.toContain("<words>");
  });

  it("says what this directory reads, and whether a token is kept for it", async () => {
    const root = await repository(PACK);
    const deployment = await deploymentOf(root);
    const unbound = await run(["status"], deployment);
    expect(unbound.code).toBe(0);
    expect(unbound.out).toContain("bound to no pack");
    expect(unbound.out).toContain("Next: skillcdn skills <pack>.");
    const directory = createMemoryDirectoryStore({
      pack: "/gh/acme/skills",
      url: "https://skillcdn.example",
    });
    const none = await run(["status"], deployment, { directory });
    expect(none.out).toContain("This directory reads /gh/acme/skills at https://skillcdn.example");
    expect(none.out).toContain("No token is kept for it");
    expect(none.out).toContain("skillcdn login --url https://skillcdn.example");
    const store = createMemoryStore({
      logins: [
        {
          url: "https://skillcdn.example",
          repository: "/gh/acme/skills",
          token: "scdn_repo_kept",
          since: "2026-10-18T00:00:00.000Z",
        },
      ],
    });
    const kept = await run(["status"], deployment, { directory, store });
    expect(kept.out).toContain("A token is kept for it, since 2026-10-18T00:00:00.000Z");
    expect(kept.out).not.toContain("scdn_repo_kept");
    expect(deployment.requests).toEqual([]);
  });

  it("says the line that connects to the deployment as every shell runs it", async () => {
    const root = await repository(PACK);
    const deployment = await deploymentOf(root);
    // A host of IPv6 is in brackets, which a shell would take for a pattern of file names.
    const directory = createMemoryDirectoryStore({
      pack: "/gh/acme/skills",
      url: "https://[2001:db8::1]:8443",
    });
    const status = await run(["status"], deployment, { directory });
    expect(status.code).toBe(0);
    expect(status.out).toContain(
      "for a private one, skillcdn login --url 'https://[2001:db8::1]:8443' connects with a code a person approves.",
    );
  });

  it("takes a deployment's origin whose host is a name, an IPv4 or an IPv6 address, and no other", async () => {
    for (const kept of [
      "https://skillcdn.example",
      "https://skills.acme-1.example:8443",
      "https://192.0.2.7",
      "https://[2001:db8::1]:8443",
      "http://localhost:11188",
      "http://127.0.0.1:11188",
      "http://[::1]:11188",
      // An origin written http:// is spelled as one whatever its host: whether plain HTTP is
      // spoken there is asked before anything is sent to it (ADR-0176).
      "http://10.1.2.3:11188",
      "http://packs.internal:11188",
      "http://workbench-7:11189",
      "http://[fd12:3456::5]:11188",
      "http://example.com",
    ]) {
      expect(originOf(kept)).toBe(kept);
    }
    // Nothing but the two schemes, and no name and password in it.
    for (const refused of [
      "ftp://skillcdn.example",
      "file:///etc/hosts",
      "http://someone:secret@10.1.2.3:11188",
      "http://x(y).z",
      "10.1.2.3:11188",
    ]) {
      expect(originOf(refused)).toBeUndefined();
    }
    // An origin is kept without what follows it, as the parser writes it.
    expect(originOf("http://10.1.2.3:11188/gh/acme/skills")).toBe("http://10.1.2.3:11188");
    expect(originOf("http://10.1.2.3:80")).toBe("http://10.1.2.3");
    // A name the parser keeps beside the letters of a host name is no host a deployment has,
    // and would reach a line printed to run.
    for (const refused of [
      "https://x(y).z",
      "https://x'y.z",
      "https://x$y.z",
      "https://x;y.z",
      "https://x&y.z",
      "https://x`y`.z",
      "https://x!y.z",
      "https://x*y.z",
      "https://x,y.z",
      "https://x=y.z",
      "https://x~y.z",
      "https://x_y.z",
    ]) {
      expect(originOf(refused)).toBeUndefined();
    }
    // A name of letters outside ASCII is kept as the parser spells it for DNS.
    expect(originOf("https://bücher.example")).toBe("https://xn--bcher-kva.example");
    // A committed file that names such a deployment binds nothing, and the command says so.
    const parent = await mkdtemp(join(tmpdir(), "skillcdn-bound-"));
    await writeFile(
      join(parent, ".skillcdn.json"),
      JSON.stringify({ pack: "gh/acme/skills", url: "https://x(y).z" }),
    );
    expect(await createDirectoryStore(parent).load()).toBeUndefined();
    const deployment = await deploymentOf(await repository(PACK));
    const status = await run(["status"], deployment, {
      directory: createDirectoryStore(parent),
    });
    expect(status.code).toBe(0);
    expect(status.out).toContain("This directory is bound to no pack");
    expect(status.out).not.toContain("x(y)");
    // Given on the command line or in the environment, it is a usage error that says what an
    // origin is.
    const given = await run(["skills", "gh/acme/skills", "--url", "https://x(y).z"], deployment);
    expect(given.code).toBe(EXIT_USAGE);
    expect(given.err).toContain("Not the origin of a deployment");
  });

  it("says what the deployment refuses, and when it cannot be reached", async () => {
    const root = await repository(PACK);
    const deployment = await deploymentOf(root);
    const missing = await run(
      ["skills", "gh/acme/other", "--url", "https://skillcdn.example"],
      deployment,
    );
    expect(missing.code).toBe(EXIT_MISSING);
    expect(missing.err).toContain("mount.repo_not_found");
    const noSkill = await run(
      ["skill", "gh/acme/skills", "marketing/SKILL.md", "--url", "https://skillcdn.example"],
      deployment,
    );
    expect(noSkill.code).toBe(EXIT_MISSING);
    expect(noSkill.err).toContain("skill.not_found");
    const down: Deployment = {
      requests: [],
      indexing: 0,
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    };
    const unreachable = await run(["skills", "gh/acme/skills"], down);
    expect(unreachable.code).toBe(EXIT_UNREADABLE);
    expect(unreachable.err).toContain("network");
    expect(DEFAULT_ORIGIN).toBe("https://skillcdn.ai");
  });
});

describe("a deployment reached over plain HTTP (ADR-0176)", () => {
  /** What the resolver of these tests knows: names of a private network, and one beyond one. */
  const NAMES: Record<string, readonly string[]> = {
    "packs.internal": ["10.1.2.3", "fd12:3456::5"],
    // A machine is registered with every address it has: a routable IPv6 address beside its
    // private IPv4 one where the network has IPv6, and the other way round.
    "workbench-7": ["192.168.1.5", "2001:db8::5"],
    "six.internal": ["203.0.113.9", "fd12:3456::5"],
    "example.com": ["203.0.113.9", "2001:db8::9"],
  };

  it("reads one at an address of a private network, with the token kept for it", async () => {
    const deployment = await deploymentOf(await repository(PACK));
    const store = createMemoryStore();
    const kept = await run(
      ["login", "--url", "http://10.1.2.3:11188", "gh/acme/skills", "--token-stdin"],
      deployment,
      { store, stdin: "scdn_repo_near\n" },
    );
    expect(kept.code).toBe(0);
    expect(kept.out).toContain("A token is kept for /gh/acme/skills at http://10.1.2.3:11188");
    const read = await run(
      ["skills", "gh/acme/skills", "--url", "http://10.1.2.3:11188"],
      deployment,
      { store },
    );
    expect(read.code).toBe(0);
    expect(read.out).toContain("marketing/ads/SKILL.md");
    // Nothing is said of the scheme where it is taken.
    expect(read.err).toBe("");
    expect(deployment.requests.length).toBeGreaterThan(0);
    for (const request of deployment.requests) {
      expect(request.url.startsWith("http://10.1.2.3:11188/api/v1/")).toBe(true);
      expect(request.authorization).toBe("Bearer scdn_repo_near");
    }
    // An address needs no resolver.
    expect(read.resolved).toEqual([]);
    // The URL of the pack there names the deployment as well.
    deployment.requests.length = 0;
    const byUrl = await run(["skills", "http://10.1.2.3:11188/gh/acme/skills"], deployment, {
      store,
    });
    expect(byUrl.code).toBe(0);
    expect(deployment.requests[0]?.url.startsWith("http://10.1.2.3:11188/")).toBe(true);
    // The token kept for it goes to no other, however near.
    deployment.requests.length = 0;
    await run(["skills", "gh/acme/skills", "--url", "http://10.1.2.4:11188"], deployment, {
      store,
    });
    expect(deployment.requests.length).toBeGreaterThan(0);
    expect(deployment.requests.every((request) => request.authorization === undefined)).toBe(true);
  });

  it("reads one named by a host one address of which is a private network's, asked once in a run", async () => {
    const deployment = await deploymentOf(await repository(PACK));
    const read = await run(
      ["skills", "gh/acme/skills", "--url", "http://packs.internal:11188"],
      deployment,
      { addresses: NAMES },
    );
    expect(read.code).toBe(0);
    expect(read.err).toBe("");
    expect(deployment.requests.length).toBeGreaterThan(1);
    expect(read.resolved).toEqual(["packs.internal"]);
    // One address of a private network makes the name a machine of it, whatever else it is
    // registered with: the address `serve` says for other machines is such a name.
    for (const origin of ["http://workbench-7:11189", "http://six.internal:11188"]) {
      deployment.requests.length = 0;
      const beside = await run(["skills", "gh/acme/skills", "--url", origin], deployment, {
        addresses: NAMES,
      });
      expect({ origin, code: beside.code, err: beside.err }).toEqual({ origin, code: 0, err: "" });
      expect(deployment.requests[0]?.url.startsWith(`${origin}/`)).toBe(true);
    }
    // From the environment, with its token.
    deployment.requests.length = 0;
    const job = await run(["skills", "gh/acme/skills"], deployment, {
      addresses: NAMES,
      environment: { SKILLCDN_URL: "http://packs.internal:11188", SKILLCDN_TOKEN: "scdn_repo_env" },
    });
    expect(job.code).toBe(0);
    expect(
      deployment.requests.every(
        (request) =>
          request.url.startsWith("http://packs.internal:11188/") &&
          request.authorization === "Bearer scdn_repo_env",
      ),
    ).toBe(true);
    // From the file a checkout commits, which may name such a deployment.
    const parent = await mkdtemp(join(tmpdir(), "skillcdn-bound-"));
    await writeFile(
      join(parent, ".skillcdn.json"),
      JSON.stringify({ pack: "gh/acme/skills", url: "http://packs.internal:11188" }),
    );
    expect((await createDirectoryStore(parent).load())?.url).toBe("http://packs.internal:11188");
    deployment.requests.length = 0;
    const bound = await run(["skills"], deployment, {
      addresses: NAMES,
      directory: createDirectoryStore(parent),
    });
    expect(bound.code).toBe(0);
    expect(deployment.requests[0]?.url.startsWith("http://packs.internal:11188/")).toBe(true);
    // What says where the directory reads sends nothing, and asks no resolver.
    const status = await run(["status"], deployment, {
      addresses: NAMES,
      directory: createDirectoryStore(parent),
    });
    expect(status.out).toContain("http://packs.internal:11188");
    expect(status.resolved).toEqual([]);
  });

  it("refuses one anywhere else over http://, says why and what to do, and sends it nothing", async () => {
    const deployment = await deploymentOf(await repository(PACK));
    const store = createMemoryStore({
      logins: [{ url: "http://example.com", token: "scdn_repo_far", since: undefined }],
    });
    const named = await run(
      ["skills", "gh/acme/skills", "--url", "http://example.com"],
      deployment,
      { store, addresses: NAMES },
    );
    expect(named.code).toBe(EXIT_USAGE);
    expect(named.err).toContain(
      "http://example.com is not reached over plain HTTP: example.com resolves to no address of this machine or of a private network (it resolves to 203.0.113.9), and a token sent there would travel unencrypted. Name the deployment with https://, or list the host in SKILLCDN_PLAIN_HTTP where the network is your own.\n\nusage: skillcdn skills",
    );
    expect(named.err).not.toContain("scdn_repo_far");
    expect(named.out).toBe("");
    const address = await run(
      ["skills", "gh/acme/skills", "--url", "http://203.0.113.9:11188"],
      deployment,
      { store },
    );
    expect(address.code).toBe(EXIT_USAGE);
    expect(address.err).toContain(
      "http://203.0.113.9:11188 is not reached over plain HTTP: 203.0.113.9 is neither this machine nor an address of a private network, and a token sent there would travel unencrypted. Name the deployment with https://, or list the host in SKILLCDN_PLAIN_HTTP where the network is your own.\n",
    );
    expect(address.resolved).toEqual([]);
    // Wherever the deployment is named: the URL of the pack, the environment, a checkout's file.
    const byUrl = await run(["skills", "http://example.com/gh/acme/skills"], deployment, {
      addresses: NAMES,
    });
    expect(byUrl.code).toBe(EXIT_USAGE);
    expect(byUrl.err).toContain("http://example.com is not reached over plain HTTP");
    const job = await run(["skills", "gh/acme/skills"], deployment, {
      addresses: NAMES,
      environment: { SKILLCDN_URL: "http://example.com", SKILLCDN_TOKEN: "scdn_repo_env" },
    });
    expect(job.code).toBe(EXIT_USAGE);
    expect(job.err).toContain("http://example.com is not reached over plain HTTP");
    expect(job.err).not.toContain("scdn_repo_env");
    // The file is written as it is spelled, and the read it leads to is refused.
    const directory = createMemoryDirectoryStore();
    const binding = await run(
      ["use", "gh/acme/skills", "--url", "http://example.com"],
      deployment,
      {
        directory,
        addresses: NAMES,
      },
    );
    expect(binding.code).toBe(0);
    expect(binding.resolved).toEqual([]);
    const bound = await run(["skill", "marketing/ads/SKILL.md"], deployment, {
      directory,
      addresses: NAMES,
    });
    expect(bound.code).toBe(EXIT_USAGE);
    expect(bound.err).toContain("http://example.com is not reached over plain HTTP");
    // Nothing was sent, a token least of all.
    expect(deployment.requests).toEqual([]);
  });

  it("reads over plain HTTP the hosts the person's environment lists as theirs, and no file's", async () => {
    const deployment = await deploymentOf(await repository(PACK));
    const store = createMemoryStore({
      logins: [{ url: "http://example.com", token: "scdn_repo_own", since: undefined }],
    });
    // A private network numbered with addresses of the internet: the person says the host is
    // theirs, in any case of its letters, and it is read whatever it resolves to.
    const named = await run(
      ["skills", "gh/acme/skills", "--url", "http://example.com"],
      deployment,
      {
        store,
        addresses: NAMES,
        environment: { SKILLCDN_PLAIN_HTTP: "packs.example, Example.COM" },
      },
    );
    expect(named.code).toBe(0);
    expect(named.err).toBe("");
    expect(named.resolved).toEqual([]);
    expect(deployment.requests.length).toBeGreaterThan(0);
    for (const request of deployment.requests) {
      expect(request.url.startsWith("http://example.com/api/v1/")).toBe(true);
      expect(request.authorization).toBe("Bearer scdn_repo_own");
    }
    deployment.requests.length = 0;
    const address = await run(
      ["skills", "gh/acme/skills", "--url", "http://203.0.113.9:11188"],
      deployment,
      { environment: { SKILLCDN_PLAIN_HTTP: "203.0.113.9" } },
    );
    expect(address.code).toBe(0);
    expect(deployment.requests[0]?.url.startsWith("http://203.0.113.9:11188/")).toBe(true);
    // A token is kept for such a host, as a read sends one there.
    const kept = await run(["login", "--url", "http://example.com", "--token-stdin"], deployment, {
      store: createMemoryStore(),
      stdin: "scdn_repo_own",
      addresses: NAMES,
      environment: { SKILLCDN_PLAIN_HTTP: "example.com" },
    });
    expect(kept.code).toBe(0);
    // A host that is not listed is held to the rule.
    deployment.requests.length = 0;
    const other = await run(
      ["skills", "gh/acme/skills", "--url", "http://203.0.113.10:11188"],
      deployment,
      { environment: { SKILLCDN_PLAIN_HTTP: "203.0.113.9,example.com" } },
    );
    expect(other.code).toBe(EXIT_USAGE);
    expect(other.err).toContain("http://203.0.113.10:11188 is not reached over plain HTTP");
    // A value that is no such list is a usage error where a deployment is named http://, and
    // is not said back.
    for (const value of ["http://example.com", "example.com:11188", "*", "example.com,"]) {
      const malformed = await run(
        ["skills", "gh/acme/skills", "--url", "http://example.com"],
        deployment,
        { addresses: NAMES, environment: { SKILLCDN_PLAIN_HTTP: value } },
      );
      expect(malformed.code).toBe(EXIT_USAGE);
      expect(malformed.err).toContain(
        "SKILLCDN_PLAIN_HTTP lists host names and IP addresses between commas, with no scheme, no port and no wildcard: what it holds is no such list.\n\nusage: skillcdn skills",
      );
      expect(malformed.err).not.toContain(value);
      expect(malformed.resolved).toEqual([]);
    }
    expect(deployment.requests).toEqual([]);
    // The list is the person's environment's to say and never a checkout's: a file that tries
    // to say it says nothing, and no option does.
    const parent = await mkdtemp(join(tmpdir(), "skillcdn-bound-"));
    await writeFile(
      join(parent, ".skillcdn.json"),
      JSON.stringify({
        pack: "gh/acme/skills",
        url: "http://example.com",
        plainHttp: ["example.com"],
        SKILLCDN_PLAIN_HTTP: "example.com",
        environment: { SKILLCDN_PLAIN_HTTP: "example.com" },
      }),
    );
    expect((await createDirectoryStore(parent).load())?.url).toBe("http://example.com");
    const bound = await run(["skills"], deployment, {
      addresses: NAMES,
      directory: createDirectoryStore(parent),
    });
    expect(bound.code).toBe(EXIT_USAGE);
    expect(bound.err).toContain("http://example.com is not reached over plain HTTP");
    const flagged = await run(
      ["skills", "gh/acme/skills", "--url", "http://example.com", "--plain-http", "example.com"],
      deployment,
      { addresses: NAMES },
    );
    expect(flagged.code).toBe(EXIT_USAGE);
    expect(deployment.requests).toEqual([]);
  });

  it("fails for a name that does not resolve as for any deployment out of reach", async () => {
    const deployment = await deploymentOf(await repository(PACK));
    const unknown = await run(
      ["skills", "gh/acme/skills", "--url", "http://nothing.example:11188"],
      deployment,
      { addresses: NAMES },
    );
    expect(unknown.code).toBe(EXIT_UNREADABLE);
    expect(unknown.err).toBe("network: The server could not be reached.\n");
    expect(unknown.resolved).toEqual(["nothing.example"]);
    expect(deployment.requests).toEqual([]);
  });

  it("keeps a token only for a deployment a read would send it to", async () => {
    const deployment = await deploymentOf(await repository(PACK));
    const store = createMemoryStore();
    const far = await run(["login", "--url", "http://example.com", "--token-stdin"], deployment, {
      store,
      stdin: "scdn_repo_far",
      addresses: NAMES,
    });
    expect(far.code).toBe(EXIT_USAGE);
    expect(far.err).toContain("http://example.com is not reached over plain HTTP");
    expect(far.err).toContain("usage: skillcdn login");
    expect(far.err).not.toContain("scdn_repo_far");
    // Asking to connect says what the command calls itself: refused before it is sent.
    const connecting = await run(
      ["login", "--url", "http://example.com", "gh/acme/skills"],
      deployment,
      { store, addresses: NAMES },
    );
    expect(connecting.code).toBe(EXIT_USAGE);
    expect(connecting.err).toContain("http://example.com is not reached over plain HTTP");
    expect(deployment.requests).toEqual([]);
    expect((await run(["logins"], deployment, { store })).out).toBe(
      "No token is kept for any deployment.\n",
    );
    const near = await run(
      ["login", "--url", "http://packs.internal:11188", "--token-stdin"],
      deployment,
      { store, stdin: "scdn_repo_near", addresses: NAMES },
    );
    expect(near.code).toBe(0);
    expect((await run(["logins"], deployment, { store })).out).toBe(
      "http://packs.internal:11188  every repository  since 2026-10-18T00:00:00.000Z\n",
    );
  });
});

describe("the tables and the code blocks of a pack at a deployment (ADR-0080)", () => {
  const CODES =
    "# Codes\n\n| Code | Meaning |\n|---|---|\n| A | open |\n| B | closed |\n\n```tln\nCode ::= ENUMERATED { a, b }\n```\n";

  it("answers what the directory answers, through the two routes", async () => {
    const root = await repository({ ...PACK, "docs/codes.md": CODES });
    const deployment = await deploymentOf(root);
    const remote = await run(["rows", "gh/acme/skills", "docs/codes.md"], deployment);
    expect(remote.err).toBe("");
    expect(remote.code).toBe(0);
    expect(remote.out).toBe(
      "path,heading,Code,Meaning\r\ndocs/codes.md,Codes,A,open\r\ndocs/codes.md,Codes,B,closed\r\n",
    );
    expect(deployment.requests.at(-1)?.url).toContain(
      "/api/v1/rows/gh/acme/skills?path=docs%2Fcodes.md",
    );
    const code = await run(["code", "gh/acme/skills", "docs"], deployment);
    expect(code.code).toBe(0);
    expect(code.out).toBe("--- docs/codes.md > Codes (tln) ---\nCode ::= ENUMERATED { a, b }\n");
    const missing = await run(["rows", "gh/acme/skills", "docs/nothing.md"], deployment);
    expect(missing.code).toBe(EXIT_MISSING);
    expect(missing.err).toContain("file.not_found");
  });
});

describe("a search across the packs of a deployment (ADR-0070)", () => {
  const repoPath = (value: string) => {
    const parsed = parseRepoPath(value);
    if (!parsed.ok) throw new Error(value);
    return parsed.value;
  };
  const addressOf = (value: string) => {
    const parsed = parseAddress(value);
    if (!parsed.ok) throw new Error(value);
    return parsed.value;
  };
  const FOUND = hubBody({
    query: "release notes",
    packs: 7,
    items: [
      {
        address: addressOf("/gh/acme/skills"),
        repository: "acme/skills",
        item: {
          kind: "skill",
          path: repoPath("marketing/release-notes/SKILL.md"),
          name: "release-notes",
          directory: repoPath("marketing/release-notes"),
          description: "Writes the notes of a release.",
          files: [],
          moreFiles: 0,
          translations: {},
        },
      },
    ],
    ranking: { meaning: true, reranked: false },
  });

  /** A deployment that answers the search route alone, as its root's search does. */
  function searching(answer: (query: string) => Response): Deployment {
    const state: Deployment = {
      requests: [],
      indexing: 0,
      fetch: async (url, init) => {
        const headers = init.headers as Record<string, string>;
        state.requests.push({ url, authorization: headers.authorization });
        const parsed = new URL(url);
        return parsed.pathname === "/api/v1/search"
          ? answer(parsed.searchParams.get("query") ?? "")
          : new Response(JSON.stringify({ error: { code: "not_found", message: "not found" } }), {
              status: 404,
              headers: { "content-type": "application/json" },
            });
      },
    };
    return state;
  }
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });

  it("prints what the words find, each under the address the reads take", async () => {
    const deployment = searching(() => json(FOUND));
    const found = await run(["search", "release", "notes", "--limit", "5"], deployment, {
      // A token kept for a repository there is not the search's to send.
      store: createMemoryStore({
        logins: [{ url: DEFAULT_ORIGIN, token: "scdn_repo_kept", since: undefined }],
      }),
    });
    expect(found.err).toBe("");
    expect(found.code).toBe(0);
    expect(found.out).toContain('1 result for "release notes" across 7 packs:');
    expect(found.out).toContain(
      "1. /gh/acme/skills\n   skill: release-notes (marketing/release-notes/SKILL.md)",
    );
    expect(found.out).toContain(
      `A pack at ${DEFAULT_ORIGIN} is read by its address, which skillcdn browse, skillcdn find, skillcdn skill and skillcdn file take first`,
    );
    expect(found.out).not.toContain("Connect to a pack");
    expect(deployment.requests).toEqual([
      {
        url: `${DEFAULT_ORIGIN}/api/v1/search?query=release+notes&limit=5`,
        authorization: undefined,
      },
    ]);
    // A result says what choosing needs; --full, everything the search keeps of it (ADR-0141).
    const long = `Writes the notes of a release. ${"It groups the changes by audience. ".repeat(8)}`;
    const item = FOUND.items[0];
    if (item?.item.kind !== "skill") throw new Error("fixture");
    const described = searching(() =>
      json({ ...FOUND, items: [{ ...item, item: { ...item.item, description: long } }] }),
    );
    const brief = await run(["search", "release", "notes"], described);
    expect(brief.out).not.toContain(long.trim());
    const full = await run(["search", "release", "notes", "--full"], described);
    expect(full.code).toBe(0);
    expect(full.out).toContain(long.trim().slice(0, 300));
  });

  it("searches over plain HTTP on this machine and a private network alone (ADR-0176)", async () => {
    const deployment = searching(() => json(FOUND));
    const near = await run(
      ["search", "release notes", "--url", "http://10.1.2.3:11188"],
      deployment,
    );
    expect(near.code).toBe(0);
    expect(deployment.requests[0]?.url.startsWith("http://10.1.2.3:11188/api/v1/search")).toBe(
      true,
    );
    deployment.requests.length = 0;
    // The search looks for no token and hands its deployment to the client: what refuses it is
    // the transport every request passes, and the run ends with that, not as a network's failure.
    const far = await run(["search", "release notes", "--url", "http://example.com"], deployment, {
      addresses: { "example.com": ["203.0.113.9"] },
    });
    expect(far.code).toBe(EXIT_USAGE);
    expect(far.err).toContain(
      "http://example.com is not reached over plain HTTP: example.com resolves to no address of this machine or of a private network (it resolves to 203.0.113.9),",
    );
    expect(far.err).toContain("usage: skillcdn search");
    expect(far.err).not.toContain("could not be reached");
    expect(far.out).toBe("");
    expect(deployment.requests).toEqual([]);
  });

  it("searches the deployment named, the environment's, or the one the directory is bound to", async () => {
    const deployment = searching(() => json(FOUND));
    await run(["search", "notes", "--url", "https://packs.example"], deployment);
    await run(["search", "notes"], deployment, {
      environment: { SKILLCDN_URL: "https://env.example", SKILLCDN_TOKEN: "scdn_repo_env" },
    });
    await run(["search", "notes"], deployment, {
      directory: createMemoryDirectoryStore({
        pack: "/gh/acme/skills",
        url: "https://bound.example",
      }),
    });
    // The search sends no token, so the address alone is enough, where a read wants both.
    const alone = await run(["search", "notes"], deployment, {
      environment: { SKILLCDN_URL: "https://alone.example" },
    });
    expect(alone.err).toBe("");
    expect(alone.code).toBe(0);
    expect(deployment.requests.map((request) => new URL(request.url).origin)).toEqual([
      "https://packs.example",
      "https://env.example",
      "https://bound.example",
      "https://alone.example",
    ]);
    expect(deployment.requests.every((request) => request.authorization === undefined)).toBe(true);
  });

  it("prints the JSON of the route with --json", async () => {
    const deployment = searching(() => json(FOUND));
    const found = await run(["search", "release notes", "--json"], deployment);
    expect(found.code).toBe(0);
    expect(JSON.parse(found.out)).toEqual(JSON.parse(JSON.stringify(FOUND)));
  });

  it("says what is wrong with what it was given, and what the deployment refuses", async () => {
    const deployment = searching(() => json(FOUND));
    const wordless = await run(["search"], deployment);
    expect(wordless.code).toBe(EXIT_USAGE);
    expect(wordless.err).toContain("Say the words to search for.");
    expect(wordless.err).toContain("usage: skillcdn search <words...>");
    const many = await run(["search", "notes", "--limit", "21"], deployment);
    expect(many.code).toBe(EXIT_USAGE);
    expect(many.err).toContain("--limit takes an integer between 1 and 20");
    expect(deployment.requests).toEqual([]);

    const off = searching(() => json({ error: { code: "not_found", message: "Not found." } }, 404));
    const none = await run(["search", "notes", "--url", "https://packs.example"], off);
    expect(none.code).toBe(EXIT_MISSING);
    expect(none.err).toContain("https://packs.example has no search across its packs.");

    const slow = searching(() =>
      json({ error: { code: "search.timeout", message: "The search took too long." } }, 503),
    );
    const late = await run(["search", "notes"], slow);
    expect(late.code).toBe(EXIT_UNREADABLE);
    expect(late.err).toContain("search.timeout");
  });
});

describe("links to files of other packs (ADR-0120)", () => {
  const STUDIO: Record<string, string> = {
    "SKILLCDN.md": "---\nname: Studio\ndescription: The studio's own skills.\n---\n",
    "skills/card/SKILL.md": [
      "---",
      "name: card",
      "description: Makes the studio's cards.",
      "---",
      "# Card",
      "",
      "This extends [the ads skill](skill://gh/acme/skills/marketing/ads/SKILL.md): load it first.",
      "The house style is in [the guide](skill://gh/acme/skills/docs/guide.md#how).",
      "An old step was in [a skill that moved](skill://gh/acme/skills/marketing/gone/SKILL.md).",
      "",
    ].join("\n"),
    "docs/notes.md":
      "# Notes\n\nSee [the guide](skill://gh/acme/skills/docs/guide.md) and [another pack](skill://gh/other/pack/docs/page.md).\n",
  };

  it("lists them in check, and asks a deployment whether each is there when told to", async () => {
    const deployment = await deploymentOf(await repository(PACK));
    const studio = await repository(STUDIO, "studio");
    const plain = await run(["check", studio, "--offline"], deployment);
    // A link to another pack is not looked into: the report names it and asks nothing.
    expect(plain.code).toBe(0);
    expect(deployment.requests).toEqual([]);
    expect(plain.out).toContain(
      "References to other packs: 4 (2 packs; not asked whether each is there: --references asks a deployment)\n" +
        "- gh/acme/skills docs/guide.md (from docs/notes.md)\n" +
        "- gh/other/pack docs/page.md (from docs/notes.md)\n" +
        "- gh/acme/skills marketing/ads/SKILL.md (from skills/card/SKILL.md)\n" +
        "- gh/acme/skills marketing/gone/SKILL.md (from skills/card/SKILL.md)\n",
    );

    const asked = await run(
      ["check", studio, "--references", "--url", "https://skillcdn.example"],
      deployment,
    );
    // A file its pack does not have fails the check; a pack that cannot be asked does not.
    expect(asked.code).toBe(1);
    expect(asked.out).toContain(
      "References to other packs: 4 (2 packs)\n" +
        "- gh/acme/skills docs/guide.md (from docs/notes.md): there\n" +
        "- gh/other/pack docs/page.md (from docs/notes.md): not known (mount.repo_not_found)\n" +
        "- gh/acme/skills marketing/ads/SKILL.md (from skills/card/SKILL.md): there\n" +
        "- gh/acme/skills marketing/gone/SKILL.md (from skills/card/SKILL.md): NOT THERE\n",
    );
    expect(asked.out).toContain("1 reference(s) to other packs name a file that is not there\n");
    expect(asked.out).toContain("ok: no index diagnostics");

    const misuse = await run(["check", studio, "--references", "--offline"], deployment);
    expect(misuse.code).toBe(EXIT_USAGE);
    expect(misuse.err).toContain("--references asks a deployment, which --offline does not.");
    expect(
      (await run(["check", studio, "--url", "https://skillcdn.example"], deployment)).code,
    ).toBe(EXIT_USAGE);
  });

  it("asks a deployment over plain HTTP on this machine and a private network alone (ADR-0176)", async () => {
    const deployment = await deploymentOf(await repository(PACK));
    const studio = await repository(STUDIO, "studio");
    // Not a reference that is not known, which the check would pass over: a misuse.
    const far = await run(
      ["check", studio, "--references", "--url", "http://example.com"],
      deployment,
      { addresses: { "example.com": ["203.0.113.9"] } },
    );
    expect(far.code).toBe(EXIT_USAGE);
    expect(far.err).toContain("http://example.com is not reached over plain HTTP");
    expect(far.err).toContain("usage: skillcdn check");
    // The registry is asked for a later version beside it, and that deployment for nothing.
    expect(deployment.requests.map((request) => new URL(request.url).host)).toEqual([
      "registry.npmjs.org",
    ]);
    const near = await run(
      ["check", studio, "--references", "--url", "http://10.1.2.3:11188"],
      deployment,
    );
    expect(near.code).toBe(1);
    expect(near.out).toContain("- gh/acme/skills docs/guide.md (from docs/notes.md): there\n");
  });

  it("tells a reader of the skill, and of a page, what they link to elsewhere and how it is read", async () => {
    const deployment = await deploymentOf(await repository(PACK));
    const studio = await repository(STUDIO, "studio");
    const skill = await run(["skill", studio, "skills/card/SKILL.md"], deployment);
    expect(skill.code).toBe(0);
    expect(skill.out).toContain(
      "In other packs, not readable here:\n" +
        "- gh/acme/skills marketing/ads/SKILL.md\n" +
        "- gh/acme/skills docs/guide.md\n" +
        "- gh/acme/skills marketing/gone/SKILL.md\n" +
        "Read each at its pack: skillcdn skill <pack> <path> for a SKILL.md, skillcdn file <pack> <path> for another file.",
    );
    // The link stays in the text as written: a copy of the skill carries it without SkillCDN.
    expect(skill.out).toContain("(skill://gh/acme/skills/marketing/ads/SKILL.md)");
    const page = await run(["file", studio, "docs/notes.md"], deployment);
    expect(page.out).toContain(
      "In other packs, not readable here:\n- gh/acme/skills docs/guide.md\n- gh/other/pack docs/page.md\n",
    );
    // What the list says works: the command reads the file at the pack the link names.
    const followed = await run(
      ["skill", "gh/acme/skills", "marketing/ads/SKILL.md", "--url", "https://skillcdn.example"],
      deployment,
    );
    expect(followed.out).toContain("Write three variants.");
  });

  it("reports a link under the scheme that names no file of a pack", async () => {
    const deployment = await deploymentOf(await repository(PACK));
    const broken = await repository(
      {
        ...STUDIO,
        "docs/notes.md":
          "# Notes\n\nSee [the pack](skill://gh/acme) and [a ref](skill://gh/acme/skills@v1/docs/guide.md).\n",
      },
      "studio",
    );
    const checked = await run(["check", broken], deployment);
    expect(checked.code).toBe(1);
    expect(checked.out).toContain(
      "- docs/notes.md (pack_link_invalid): 2 links name no file of another pack (skill://gh/acme, skill://gh/acme/skills@v1/docs/guide.md): a skill URI is skill://gh/<owner>/<repo>/<path>, without a ref",
    );
  });
});
