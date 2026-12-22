import { parseAddress, type RestMount, type RestSkill } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { ApiError, type ClientOptions, createClient, type SkillCdnClient } from "./client.js";
import { MAX_SKILL_PAGES, skillPages, whenIndexed } from "./reads.js";

function address(input: string) {
  const parsed = parseAddress(input);
  if (!parsed.ok) throw new Error(`invalid test address ${input}`);
  return parsed.value;
}

const COMMIT = "0123456789abcdef0123456789abcdef01234567";

const ready: RestMount = {
  address: "/gh/acme/skills",
  repository: {
    host: "gh",
    owner: "acme",
    name: "skills",
    defaultBranch: "main",
    description: null,
    avatar: "https://avatars.example/acme",
  },
  ref: null,
  pinned: false,
  commit: COMMIT,
  path: "",
  verified: false,
  image: null,
  index: {
    status: "ready",
    truncated: false,
    manifest: null,
    skillCount: 1,
    documentCount: 0,
    skills: [
      {
        name: "ads",
        path: "ads/SKILL.md",
        directory: "ads",
        description: "Ads.",
        warnings: [],
        translations: {},
      },
    ],
    documents: [],
    diagnostics: [],
  },
};

interface Call {
  readonly url: string;
  readonly init: RequestInit;
}

const BASE = "https://skillcdn.example";

/** A client whose fetch answers from a script, and what it was asked. */
function clientOver(
  answers: (url: string, init: RequestInit) => Response | Promise<Response>,
  options: Partial<ClientOptions> = {},
): { readonly client: SkillCdnClient; readonly calls: Call[] } {
  const calls: Call[] = [];
  const client = createClient({
    baseUrl: BASE,
    fetch: async (url, init) => {
      calls.push({ url, init });
      return answers(url, init);
    },
    ...options,
  });
  return { client, calls };
}

/** Each request as its method, where it went from the origin on, and the JSON it carried, if any. */
const asked = (calls: readonly Call[]): readonly unknown[] =>
  calls.map(({ url, init }) => [
    init.method,
    url.startsWith(BASE) ? url.slice(BASE.length) : url,
    ...(init.body === undefined ? [] : [JSON.parse(String(init.body))]),
  ]);

const headersOf = (call: Call | undefined) => call?.init.headers as Record<string, string>;

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

describe("createClient", () => {
  it("reads an address with the token as the bearer, never following a redirect", async () => {
    const { client, calls } = clientOver(() => json(ready), {
      baseUrl: `${BASE}/`,
      token: "scdn_repo_secret",
      userAgent: "skillcdn-cli/1.0.0",
    });
    const mount = await client.mount(address("/gh/acme/skills"));
    expect(mount.commit).toBe(COMMIT);
    const [call] = calls;
    expect(call?.url).toBe("https://skillcdn.example/api/v1/mounts/gh/acme/skills");
    expect(headersOf(call)).toMatchObject({
      authorization: "Bearer scdn_repo_secret",
      "user-agent": "skillcdn-cli/1.0.0",
      accept: "application/json",
    });
    expect(call?.init.redirect).toBe("error");
  });

  it("writes the query of each read as the API takes it", async () => {
    const { client, calls } = clientOver((url) =>
      url.includes("/files/")
        ? json({
            kind: "file",
            path: "docs/a b.md",
            content: "",
            offset: 10,
            nextOffset: null,
            totalLength: 10,
          })
        : json({ status: "indexing" }),
    );
    const at = address("/gh/acme/skills@v1/marketing");
    await client.browse(at, { path: "marketing/ads", limit: 5 });
    await client.find(at, { query: "release notes", cursor: "c" });
    await client.skill(at, { path: "marketing/ads/SKILL.md" });
    await client.file(at, { path: "docs/a b.md", offset: 10 });
    expect(asked(calls)).toEqual([
      ["GET", "/api/v1/browse/gh/acme/skills@v1/marketing?path=marketing%2Fads&limit=5"],
      ["GET", "/api/v1/find/gh/acme/skills@v1/marketing?query=release+notes&cursor=c"],
      ["GET", "/api/v1/skills/gh/acme/skills@v1/marketing?path=marketing%2Fads%2FSKILL.md"],
      ["GET", "/api/v1/files/gh/acme/skills@v1/marketing?path=docs%2Fa+b.md&offset=10"],
    ]);
  });

  it("searches across every pack of the deployment at its route (ADR-0070)", async () => {
    const answer = {
      status: "ready",
      query: "release notes",
      packs: 2,
      items: [
        {
          address: "/gh/acme/skills",
          repository: "Acme/skills",
          item: {
            kind: "skill",
            name: "release-notes",
            path: "skills/release-notes/SKILL.md",
            directory: "skills/release-notes",
            description: "Writes the notes of a release.",
            translations: {},
            files: [],
            moreFiles: 0,
          },
        },
      ],
    };
    const { client, calls } = clientOver(() => json(answer));
    expect(await client.search("release notes", 5)).toEqual(answer);
    await client.search("release notes");
    expect(asked(calls)).toEqual([
      ["GET", "/api/v1/search?query=release+notes&limit=5"],
      ["GET", "/api/v1/search?query=release+notes"],
    ]);
  });

  it("lists the packs of the deployment's own directory in pages, with the token (ADR-0168)", async () => {
    const answer = { items: [], nextCursor: null };
    const { client, calls } = clientOver(() => json(answer), { token: "scdn_pack_x" });
    expect(await client.packs()).toEqual(answer);
    await client.packs({ owner: "handbook", cursor: "aGFuZGJvb2svcGVvcGxl", limit: 12 });
    expect(asked(calls)).toEqual([
      ["GET", "/api/v1/packs"],
      ["GET", "/api/v1/packs?owner=handbook&cursor=aGFuZGJvb2svcGVvcGxl&limit=12"],
    ]);
    expect(headersOf(calls[0]).authorization).toBe("Bearer scdn_pack_x");
  });

  it("turns an error answer into an ApiError with its code and what came with it", async () => {
    const { client } = clientOver((url) =>
      url.includes("/files/")
        ? json(
            {
              error: {
                code: "file.too_large",
                message: "Too large.",
                sourceUrl: "https://raw.example/big.pdf",
              },
            },
            413,
          )
        : json({ error: { code: "mount.rate_limited", message: "Later." } }, 503, {
            "retry-after": "7",
          }),
    );
    const at = address("/gh/acme/skills");
    await expect(client.file(at, { path: "big.pdf" })).rejects.toMatchObject({
      status: 413,
      code: "file.too_large",
      sourceUrl: "https://raw.example/big.pdf",
    });
    await expect(client.mount(at)).rejects.toMatchObject({
      status: 503,
      code: "mount.rate_limited",
      retryAfterSeconds: 7,
    });
  });

  it("says when the server cannot be reached, answers too much, or answers what is not the API's", async () => {
    const at = address("/gh/acme/skills");
    const down = clientOver(() => {
      throw new TypeError("fetch failed");
    });
    await expect(down.client.mount(at)).rejects.toMatchObject({ status: 0, code: "network" });
    const large = clientOver(() => json(ready), { maxBodyBytes: 16 });
    await expect(large.client.mount(at)).rejects.toMatchObject({ code: "invalid_response" });
    const page = clientOver(() => new Response("<html>", { status: 502 }));
    await expect(page.client.mount(at)).rejects.toMatchObject({
      status: 502,
      code: "invalid_response",
    });
  });

  it("reads nothing of an answer that says it is longer than what is read", async () => {
    let read = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          read += 1;
          controller.enqueue(new Uint8Array(8));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const { client } = clientOver(
      () => new Response(body, { headers: { "content-length": "17" } }),
      { maxBodyBytes: 16 },
    );
    await expect(client.mount(address("/gh/acme/skills"))).rejects.toMatchObject({
      code: "invalid_response",
      message: "The server answered more than is read.",
    });
    expect(read).toBe(0);
  });

  it("says a server that goes away halfway through its answer stopped answering", async () => {
    const { client } = clientOver(
      () =>
        new Response(
          new ReadableStream({
            pull: (controller) => controller.error(new TypeError("terminated")),
          }),
        ),
    );
    await expect(client.mount(address("/gh/acme/skills"))).rejects.toMatchObject({
      status: 0,
      code: "network",
      message: "The server stopped answering.",
    });
  });

  it("ends as its caller ended it, and as no failure of the network", async () => {
    const at = address("/gh/acme/skills");
    // Before the server answers, and while its answer is read.
    for (const answer of [
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
      (_url: string, init: RequestInit) =>
        new Response(
          new ReadableStream({
            start: (controller) => {
              init.signal?.addEventListener("abort", () => controller.error(init.signal?.reason));
            },
          }),
        ),
    ]) {
      const { client } = clientOver(answer);
      const leaving = new AbortController();
      const left = client.mount(at, leaving.signal);
      setTimeout(() => leaving.abort(new Error("the person went to another page")), 5);
      await expect(left).rejects.toThrow("the person went to another page");
    }
  });

  it("gives up a request that takes too long", async () => {
    const { client } = clientOver(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
      { timeoutMs: 20 },
    );
    await expect(client.mount(address("/gh/acme/skills"))).rejects.toMatchObject({
      code: "network",
      message: "The server did not answer in time.",
    });
  });
});

describe("whenIndexed and skillPages", () => {
  it("asks again while the commit is being indexed, and stops on a failure or in time", async () => {
    const at = address("/gh/acme/skills");
    const sleep = async () => undefined;
    const indexed = clientOver(() =>
      json(indexed.calls.length < 3 ? { ...ready, index: { status: "indexing" } } : ready),
    );
    const waited = await whenIndexed(indexed.client, at, { sleep });
    expect(waited.index.status).toBe("ready");
    expect(indexed.calls).toHaveLength(3);

    const failed = clientOver(() =>
      json({ ...ready, index: { status: "failed", errorCode: "boom" } }),
    );
    await expect(whenIndexed(failed.client, at)).rejects.toMatchObject({ code: "index.failed" });
    const forever = clientOver(() => json({ ...ready, index: { status: "indexing" } }));
    await expect(whenIndexed(forever.client, at, { timeoutMs: 0, sleep })).rejects.toMatchObject({
      code: "index.indexing",
    });
  });

  /** One page of a skill, the last where no other follows it. */
  const page = (body: string, nextCursor: string | null): RestSkill => ({
    status: "ready",
    commit: COMMIT,
    skill: {
      path: "ads/SKILL.md",
      name: "ads",
      directory: "ads",
      description: "Ads.",
      license: null,
      compatibility: null,
      allowedTools: null,
      metadata: {},
      body,
      files: [],
      filesTruncated: false,
      included: [],
      warnings: [],
      translations: {},
      rules: null,
      complete: nextCursor === null,
      nextCursor,
    },
  });

  it("reads a skill page after page until it is complete", async () => {
    const { client, calls } = clientOver((url) =>
      json(url.includes("cursor=") ? page(" two", null) : page("one", "c2")),
    );
    const pages = await skillPages(client, address("/gh/acme/skills"), "ads/SKILL.md");
    expect(pages.map((item) => item.skill.body)).toEqual(["one", " two"]);
    expect(calls[1]?.url).toContain("cursor=c2");
  });

  it("gives no part of a skill for the whole: not without its index, nor without an end", async () => {
    const at = address("/gh/acme/skills");
    for (const [state, code] of [
      [{ status: "indexing" }, "index.indexing"],
      [{ status: "failed", errorCode: "boom" }, "index.failed"],
    ] as const) {
      const lost = clientOver((url) => json(url.includes("cursor=") ? state : page("one", "c2")));
      await expect(skillPages(lost.client, at, "ads/SKILL.md")).rejects.toMatchObject({ code });
    }
    const endless = clientOver(() => json(page("again", "c2")));
    await expect(skillPages(endless.client, at, "ads/SKILL.md")).rejects.toMatchObject({
      code: "invalid_response",
    });
    expect(endless.calls).toHaveLength(MAX_SKILL_PAGES);
  });
});

describe("a command connecting with a code", () => {
  const item = {
    id: "11111111-1111-4111-8111-111111111111",
    address: "/gh/acme/skills",
    label: "Claude Code on a laptop",
    createdAt: "2026-10-18T00:00:00.000Z",
    expiresAt: "2027-01-16T00:00:00.000Z",
    lastUsedAt: null,
  };

  it("begins, claims, looks and decides at the routes of the API, with their bodies", async () => {
    const { client, calls } = clientOver((url, init) => {
      if (url.endsWith("/api/v1/connect")) {
        return json(
          {
            code: "ABCD-EFGH",
            url: "https://skillcdn.example/connect/ABCD-EFGH",
            secret: "scdn_cx_secret",
            expiresAt: "2026-10-18T00:15:00.000Z",
            intervalSeconds: 5,
          },
          201,
        );
      }
      if (url.endsWith("/connect/claim")) {
        const body = JSON.parse(String(init.body)) as { secret: string };
        return json(
          body.secret === "scdn_cx_secret"
            ? { status: "connected", token: "scdn_repo_token", item }
            : { status: "pending", expiresAt: "2026-10-18T00:15:00.000Z" },
        );
      }
      if (url.endsWith("/decision")) {
        return json({ status: "approved" });
      }
      return json({
        code: "ABCD-EFGH",
        agent: "Claude Code on a laptop",
        address: "/gh/acme/skills",
        may: "read",
        createdAt: "2026-10-18T00:00:00.000Z",
        expiresAt: "2026-10-18T00:15:00.000Z",
        from: { address: "203.0.113.7", country: "KR", region: null, city: "Seoul" },
        command: { version: "0.7.0", platform: "Linux" },
        sameAddress: false,
        approved: false,
        user: {
          host: "gh",
          login: "alice",
          name: null,
          avatar: "https://avatars.example/a",
          role: null,
        },
        visible: true,
        installUrl: null,
      });
    });
    const begun = await client.connect({
      address: "/gh/acme/skills",
      agent: "Claude Code on a laptop",
    });
    expect(begun.code).toBe("ABCD-EFGH");
    expect(await client.claimConnection("scdn_cx_other")).toEqual({
      status: "pending",
      expiresAt: "2026-10-18T00:15:00.000Z",
    });
    expect(await client.claimConnection(begun.secret)).toEqual({
      status: "connected",
      token: "scdn_repo_token",
      item,
    });
    expect((await client.connection("ABCD-EFGH")).agent).toBe("Claude Code on a laptop");
    expect(await client.decideConnection("ABCD-EFGH", { approve: true, label: "Laptop" })).toEqual({
      status: "approved",
    });
    expect(asked(calls)).toEqual([
      ["POST", "/api/v1/connect", { address: "/gh/acme/skills", agent: "Claude Code on a laptop" }],
      ["POST", "/api/v1/connect/claim", { secret: "scdn_cx_other" }],
      ["POST", "/api/v1/connect/claim", { secret: "scdn_cx_secret" }],
      ["GET", "/api/v1/connect/ABCD-EFGH"],
      ["POST", "/api/v1/connect/ABCD-EFGH/decision", { approve: true, label: "Laptop" }],
    ]);
  });
});

describe("the sessions of whoever is signed in", () => {
  const session = {
    id: "55555555-5555-4555-8555-555555555555",
    createdAt: "2026-12-01T00:00:00.000Z",
    lastSeenAt: "2026-12-12T00:00:00.000Z",
    device: "desktop",
    browser: "Chrome",
    browserVersion: "131",
    platform: "Windows",
    platformVersion: null,
    model: null,
    signedInWith: "gh",
    signedInFrom: { address: "203.0.113.7", country: "KR", region: null, city: "Seoul" },
    lastSeenFrom: { address: "203.0.113.7", country: "KR", region: null, city: "Seoul" },
  };

  it("lists them, ends one and ends the others at the routes of the API", async () => {
    const { client, calls } = clientOver((url, init) => {
      if (init.method === "GET") {
        return json({
          items: [{ ...session, current: true, expiresAt: "2027-01-11T00:00:00.000Z" }],
          past: [{ ...session, endedAt: "2026-12-10T00:00:00.000Z", endedBy: "sign_out" }],
          idleDays: 30,
          historyDays: 90,
        });
      }
      return url.endsWith("/others") ? json({ ended: 2 }) : json({ id: session.id, ended: true });
    });
    const listed = await client.mySessions();
    expect(listed.items[0]).toMatchObject({ current: true, browser: "Chrome" });
    expect(listed.past[0]?.endedBy).toBe("sign_out");
    await client.endSession(session.id);
    expect(await client.endOtherSessions()).toEqual({ ended: 2 });
    expect(asked(calls)).toEqual([
      ["GET", "/api/v1/me/sessions"],
      ["DELETE", `/api/v1/me/sessions/${session.id}`],
      ["DELETE", "/api/v1/me/sessions/others"],
    ]);
  });
});

describe("what an account lets others read for it", () => {
  const id = "66666666-6666-4666-8666-666666666666";
  const token = {
    id,
    address: "/gh/acme/skills",
    label: "the nightly job",
    createdAt: "2026-12-01T00:00:00.000Z",
    expiresAt: null,
    lastUsedAt: null,
  };
  const grant = {
    id,
    client: { name: "An agent", uri: null },
    address: "/gh/acme/skills",
    createdAt: "2026-12-01T00:00:00.000Z",
    lastUsedAt: null,
  };

  it("lists, makes and ends repository tokens, and ends what a client was let read, at the routes of the API", async () => {
    const { client, calls } = clientOver((url, init) => {
      if (init.method === "DELETE") return new Response(null, { status: 204 });
      if (init.method === "POST") return json({ token: "scdn_repo_new", item: token }, 201);
      return url.endsWith("/grants")
        ? json({ items: [grant] })
        : json({ items: [token], limit: 50 });
    });
    const request = { address: "/gh/acme/skills", label: "the nightly job", expiresInDays: null };
    expect((await client.myTokens()).items).toEqual([token]);
    expect(await client.makeToken(request)).toEqual({ token: "scdn_repo_new", item: token });
    await client.removeToken(id);
    expect((await client.myGrants()).items).toEqual([grant]);
    await client.removeGrant(id);
    expect(asked(calls)).toEqual([
      ["GET", "/api/v1/me/tokens"],
      ["POST", "/api/v1/me/tokens", request],
      ["DELETE", `/api/v1/me/tokens/${id}`],
      ["GET", "/api/v1/me/grants"],
      ["DELETE", `/api/v1/me/grants/${id}`],
    ]);
  });
});

describe("an account of the installation", () => {
  it("signs in with its email and its password, and sets its password, where the pages do", async () => {
    const { client, calls } = clientOver((url) =>
      url.endsWith("/login") ? json({ status: "password_change_required" }) : json({ ended: 1 }),
    );
    expect(
      await client.signInWithPassword({
        email: "mina@example.test",
        password: "what she was given",
      }),
    ).toEqual({ status: "password_change_required" });
    expect(
      await client.setPassword({
        email: "mina@example.test",
        current: "what she was given",
        password: "one of her own making",
      }),
    ).toEqual({ ended: 1 });
    expect(asked(calls)).toEqual([
      ["POST", "/auth/local/login", { email: "mina@example.test", password: "what she was given" }],
      [
        "POST",
        "/auth/local/password",
        {
          email: "mina@example.test",
          current: "what she was given",
          password: "one of her own making",
        },
      ],
    ]);
  });

  it("lists, makes and ends the tokens of its agents at the routes of the API", async () => {
    const item = {
      id: "77777777-7777-4777-8777-777777777777",
      address: "/local/harbour/handbook",
      may: "publish",
      label: "the harbour's agent",
      createdAt: "2026-12-13T00:00:00.000Z",
      expiresAt: "2027-03-13T00:00:00.000Z",
      lastUsedAt: null,
    };
    const { client, calls } = clientOver((_url, init) =>
      init.method === "GET"
        ? json({
            items: [item],
            limit: 50,
            grants: [{ address: "/local/harbour", may: "publish" }],
            publishing: true,
          })
        : init.method === "POST"
          ? json({ token: `scdn_pub_${"p".repeat(32)}`, item }, 201)
          : new Response(null, { status: 204 }),
    );
    expect((await client.myPackTokens()).grants).toEqual([
      { address: "/local/harbour", may: "publish" },
    ]);
    const request = {
      address: "/local/harbour/handbook",
      may: "publish",
      label: "the harbour's agent",
      expiresInDays: 90,
    } as const;
    const made = await client.makeMyPackToken(request);
    expect(made.item).toEqual(item);
    await client.endMyPackToken(item.id);
    expect(asked(calls)).toEqual([
      ["GET", "/api/v1/me/pack-tokens"],
      ["POST", "/api/v1/me/pack-tokens", request],
      ["DELETE", `/api/v1/me/pack-tokens/${item.id}`],
    ]);
  });
});

describe("the listing routes", () => {
  it("asks for a page of the listing, and for one URI of it", async () => {
    const { client, calls } = clientOver(() => json({ status: "indexing" }));
    const at = address("/gh/acme/skills@v1");
    await client.listing(at);
    await client.listing(at, { cursor: "c" });
    await client.listed(at, "skill://gh/acme/skills/marketing/ads/SKILL.md");
    expect(asked(calls)).toEqual([
      ["GET", "/api/v1/listing/gh/acme/skills@v1"],
      ["GET", "/api/v1/listing/gh/acme/skills@v1?cursor=c"],
      [
        "GET",
        "/api/v1/listing/gh/acme/skills@v1?uri=skill%3A%2F%2Fgh%2Facme%2Fskills%2Fmarketing%2Fads%2FSKILL.md",
      ],
    ]);
  });
});

describe("auto-connect", () => {
  const grant = {
    id: "22222222-2222-4222-8222-222222222222",
    address: "/gh/acme/skills",
    tenant: "33333333-3333-4333-8333-333333333333",
    enabled: true,
    createdAt: "2026-12-08T00:00:00.000Z",
    lastUsedAt: null,
    issuers: [
      {
        id: "44444444-4444-4444-8444-444444444444",
        issuer: "https://idp.example/oauth2/acme",
        tenant: "acme",
        createdAt: "2026-12-08T00:00:00.000Z",
      },
    ],
  };

  it("lists, makes, changes and removes grants and their issuers at the routes of the API", async () => {
    const { client, calls } = clientOver((url, init) => {
      if (init.method === "GET") {
        return json({ items: [grant], limit: 20, issuerLimit: 10 });
      }
      if (init.method === "DELETE" && !url.includes("/issuers/")) {
        return json({ id: grant.id, removed: true });
      }
      return json({ item: grant }, init.method === "POST" ? 201 : 200);
    });
    expect((await client.myAutoConnect()).items).toEqual([grant]);
    expect(await client.makeAutoConnect({ address: "/gh/acme/skills" })).toEqual({ item: grant });
    expect((await client.changeAutoConnect(grant.id, { enabled: false })).item.id).toBe(grant.id);
    await client.addAutoConnectIssuer(grant.id, {
      issuer: "https://idp.example/oauth2/acme",
      tenant: "acme",
    });
    await client.removeAutoConnectIssuer(grant.id, "44444444-4444-4444-8444-444444444444");
    await client.removeAutoConnect(grant.id);
    const route = "/api/v1/me/auto-connect";
    expect(asked(calls)).toEqual([
      ["GET", route],
      ["POST", route, { address: "/gh/acme/skills" }],
      ["PATCH", `${route}/${grant.id}`, { enabled: false }],
      [
        "POST",
        `${route}/${grant.id}/issuers`,
        { issuer: "https://idp.example/oauth2/acme", tenant: "acme" },
      ],
      ["DELETE", `${route}/${grant.id}/issuers/44444444-4444-4444-8444-444444444444`],
      ["DELETE", `${route}/${grant.id}`],
    ]);
  });
});

describe("publishing to the deployment's directory (ADR-0173)", () => {
  const VERSION = "20260501T101500123Z-ab12cd34";
  const published = {
    address: "/local/acme/handbook",
    outcome: "published",
    unchanged: false,
    commit: COMMIT,
    previousCommit: null,
    version: VERSION,
    files: 3,
    bytes: 420,
    leftOut: [],
    notes: [],
    notesTotal: 0,
    warnings: [],
    warningsTotal: 0,
    truncated: false,
    changes: {
      first: true,
      rules: { added: ["SKILLCDN.md"], changed: [], removed: [], total: 1 },
      skills: { added: [], changed: [], removed: [], total: 0 },
      scripts: { items: [], total: 0 },
      others: { added: ["docs/berths.md", "docs/tides.md"], changed: [], removed: [], total: 2 },
    },
    index: "/api/v1/mounts/local/acme/handbook",
  };
  const tree = {
    id: VERSION,
    commit: COMMIT,
    publishedAt: "2026-05-01T10:15:00.123Z",
    publishedBy: { kind: "operator" },
    files: 3,
    bytes: 420,
  };
  const pack = address("/local/acme/handbook");
  const route = "/api/v1/packs/local/acme/handbook";
  /** The pack as it is read back, by whoever publishes it and by the operator. */
  const described = {
    address: "/local/acme/handbook",
    commit: COMMIT,
    published: tree,
    versions: [],
    index: "/api/v1/mounts/local/acme/handbook",
  };
  /** What the request at `index` was sent with. */
  const sentAt = (calls: readonly Call[], index: number): RequestInit & { duplex?: string } => {
    const call = calls[index];
    if (call === undefined) throw new Error(`no request ${index}`);
    return call.init;
  };

  it("sends an archive as it comes, to the pack's own path, and reads what was done", async () => {
    const { client, calls } = clientOver(() => json(published), { token: "scdn_pub_secret" });
    const chunks = [new Uint8Array([1, 2, 3]), new Uint8Array([4])];
    const archive = new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = chunks.shift();
        if (chunk === undefined) {
          controller.close();
        } else {
          controller.enqueue(chunk);
        }
      },
    });
    const answer = await client.publishPack(pack, archive);
    expect(answer.commit).toBe(COMMIT);
    expect(answer.changes.rules.added).toEqual(["SKILLCDN.md"]);
    // A first publish says so, and names the other files it adds.
    expect(answer.changes).toMatchObject({
      first: true,
      others: { added: ["docs/berths.md", "docs/tides.md"], total: 2 },
    });
    const [call] = calls;
    expect(call?.url).toBe(`${BASE}${route}`);
    expect(call?.init.method).toBe("PUT");
    // The stream itself is the body, sent one way, and never to where a redirect points.
    expect(call?.init.body).toBe(archive);
    expect(sentAt(calls, 0).duplex).toBe("half");
    expect(call?.init.redirect).toBe("error");
    expect(headersOf(call)).toMatchObject({
      "content-type": "application/x-tar",
      authorization: "Bearer scdn_pub_secret",
    });

    // Bytes that are whole are a body of their own, with no stream to say so of.
    await client.publishPack(pack, new Uint8Array([7, 8]));
    const whole = sentAt(calls, 1);
    expect(whole.body).toBeInstanceOf(Blob);
    expect(new Uint8Array(await new Response(whole.body).arrayBuffer())).toEqual(
      new Uint8Array([7, 8]),
    );
    expect(whole.duplex).toBeUndefined();
  });

  it("says what a refused publish held, entry by entry", async () => {
    const { client } = clientOver(() =>
      json(
        {
          error: {
            code: "publish.check_failed",
            message: "The pack has 2 index diagnostics.",
            failures: [
              { path: "ads/SKILL.md", code: "invalid_front_matter", message: "No description." },
            ],
            total: 2,
          },
        },
        422,
      ),
    );
    await expect(client.publishPack(pack, new Uint8Array([1]))).rejects.toMatchObject({
      status: 422,
      code: "publish.check_failed",
      failures: [{ path: "ads/SKILL.md", code: "invalid_front_matter" }],
      failuresTotal: 2,
    });
    // Any other refusal carries none.
    const other = clientOver(() =>
      json({ error: { code: "publish.busy", message: "Busy." } }, 503, { "retry-after": "5" }),
    );
    await expect(other.client.publishPack(pack, new Uint8Array([1]))).rejects.toMatchObject({
      status: 503,
      code: "publish.busy",
      retryAfterSeconds: 5,
      failures: [],
      failuresTotal: 0,
    });
  });

  it("gives an upload its own time, apart from the time of an answer", async () => {
    const waited: string[] = [];
    const { client } = clientOver(
      (url, init) =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(
            () => resolve(url.includes("/packs/") ? json(published) : json(ready)),
            80,
          );
          init.signal?.addEventListener("abort", () => {
            clearTimeout(timer);
            waited.push(url);
            reject(new Error("aborted"));
          });
        }),
      { timeoutMs: 20, transferTimeoutMs: 400 },
    );
    // An answer that takes longer than an answer may is given up; an upload that long is not.
    await expect(client.mount(address("/gh/acme/skills"))).rejects.toMatchObject({
      code: "network",
    });
    expect((await client.publishPack(pack, new Uint8Array([1]))).version).toBe(VERSION);
    expect(waited).toEqual([`${BASE}/api/v1/mounts/gh/acme/skills`]);
  });

  it("reads a pack back and fetches its archive as it comes", async () => {
    const bytes = new Uint8Array([9, 9, 9, 9]);
    const { client, calls } = clientOver((url) =>
      url.endsWith("/archive")
        ? new Response(bytes, { headers: { "content-type": "application/x-tar" } })
        : json(described),
    );
    expect((await client.pack(pack)).published?.id).toBe(VERSION);
    const archive = await client.packArchive(pack);
    expect(new Uint8Array(await new Response(archive).arrayBuffer())).toEqual(bytes);
    expect(asked(calls)).toEqual([
      ["GET", route],
      ["GET", `${route}/archive`],
    ]);
    expect(headersOf(calls[1]).accept).toBe("application/x-tar");
  });

  it("reads one pack, puts a version back and withdraws at the admin routes, and nowhere else", async () => {
    // The admin API answers at an address of its own where the deployment gives it a port.
    const operator = { baseUrl: "http://127.0.0.1:11187", token: "admin" };
    const { client, calls } = clientOver((url, init) => {
      if (url.endsWith("/restore")) {
        return json({ ...published, outcome: "restored" });
      }
      if (init.method === "DELETE") {
        return json({
          address: "/local/acme/handbook",
          outcome: "withdrawn",
          commit: COMMIT,
          version: VERSION,
          files: 3,
          bytes: 420,
        });
      }
      return json(described);
    }, operator);
    expect((await client.directoryPack(pack)).published?.id).toBe(VERSION);
    expect((await client.restorePack(pack, VERSION)).outcome).toBe("restored");
    expect((await client.withdrawPack(pack)).outcome).toBe("withdrawn");
    expect(asked(calls)).toEqual([
      ["GET", "http://127.0.0.1:11187/admin/v1/packs/local/acme/handbook"],
      [
        "POST",
        `http://127.0.0.1:11187/admin/v1/packs/local/acme/handbook/versions/${VERSION}/restore`,
      ],
      ["DELETE", "http://127.0.0.1:11187/admin/v1/packs/local/acme/handbook"],
    ]);
    for (const call of calls) {
      expect(headersOf(call).authorization).toBe("Bearer admin");
    }
  });

  it("reads the operator's lists and makes and ends a token at the admin routes", async () => {
    const token = {
      id: "55555555-5555-4555-8555-555555555555",
      address: "/local/acme/handbook",
      may: "publish",
      madeBy: null,
      maker: null,
      label: "the author's agent",
      createdAt: "2026-05-01T10:00:00.000Z",
      expiresAt: null,
      lastUsedAt: null,
    };
    const answers = (url: string, init: RequestInit) => {
      const path = new URL(url).pathname;
      if (path === "/admin/v1/pack-tokens") {
        return init.method === "POST"
          ? json({ token: "scdn_pub_secret", item: token }, 201)
          : json({ items: [token], nextCursor: "next-tokens", total: 21 });
      }
      if (path.startsWith("/admin/v1/pack-tokens/")) {
        return new Response(null, { status: 204 });
      }
      if (path === "/admin/v1/packs") {
        return json({
          items: [],
          nextCursor: null,
          total: 0,
          visibility: { default: "public", owners: [{ owner: "acme", visibility: "private" }] },
        });
      }
      if (path === "/admin/v1/publications") {
        return json({ items: [], nextCursor: null });
      }
      return json({ address: "/local/acme/handbook", queued: true }, 202);
    };
    const { client, calls } = clientOver(answers, { token: "admin" });
    expect(await client.packTokens()).toEqual({
      items: [token],
      nextCursor: "next-tokens",
      total: 21,
    });
    await client.packTokens({ query: "the author", limit: 5, cursor: "next-tokens" });
    const made = await client.makePackToken({
      address: "/local/acme/handbook",
      label: "the author's agent",
      may: "publish",
      expiresInDays: 30,
    });
    expect(made.token).toBe("scdn_pub_secret");
    await client.endPackToken(token.id);
    expect((await client.directoryPacks({ limit: 10 })).total).toBe(0);
    await client.directoryPacks({ query: "hand", address: "/local/acme/handbook", cursor: "c" });
    expect(
      (await client.publications({ address: "/local/acme/handbook", limit: 5, before: "c~d" }))
        .nextCursor,
    ).toBeNull();
    expect((await client.indexAddressNow(pack)).queued).toBe(true);
    expect(asked(calls)).toEqual([
      ["GET", "/admin/v1/pack-tokens"],
      ["GET", "/admin/v1/pack-tokens?query=the+author&limit=5&cursor=next-tokens"],
      [
        "POST",
        "/admin/v1/pack-tokens",
        {
          address: "/local/acme/handbook",
          label: "the author's agent",
          may: "publish",
          expiresInDays: 30,
        },
      ],
      ["DELETE", `/admin/v1/pack-tokens/${token.id}`],
      ["GET", "/admin/v1/packs?limit=10"],
      ["GET", "/admin/v1/packs?query=hand&address=%2Flocal%2Facme%2Fhandbook&cursor=c"],
      ["GET", "/admin/v1/publications?address=%2Flocal%2Facme%2Fhandbook&limit=5&before=c%7Ed"],
      ["POST", "/admin/v1/embeddings/index/local/acme/handbook"],
    ]);
    for (const call of calls) {
      expect(headersOf(call).authorization).toBe("Bearer admin");
    }
  });
});

const account = {
  id: "99999999-9999-4999-8999-999999999999",
  email: "ada@example.test",
  name: "Ada",
  role: "member",
  disabledAt: null,
  passwordMustChange: true,
  passwordSetAt: "2026-05-01T10:00:00.000Z",
  createdAt: "2026-05-01T10:00:00.000Z",
  grants: [],
};
const event = {
  id: "22222222-2222-4222-8222-222222222222",
  createdAt: "2026-05-01T10:00:00.000Z",
  actor: { kind: "account", id: account.id, label: account.email },
  client: { address: "192.0.2.7", country: null },
  action: "account.made",
  target: account.email,
  outcome: "done",
  details: { role: "member", grants: 0 },
};
describe("what an administrator of the installation manages (ADR-0175)", () => {
  const madePassword = "p".repeat(23);

  it("manages the accounts and reads the record under /api/v1/manage, with the page's session and no token", async () => {
    const answers = (url: string, init: RequestInit) => {
      const path = new URL(url, BASE).pathname;
      if (path === "/api/v1/manage/audit") {
        return json({ items: [event], nextCursor: null });
      }
      if (path === "/api/v1/manage/summary") {
        return json({
          people: { total: 1, admins: 0, disabled: 0, waiting: 1 },
          tokens: null,
          packs: { total: 2, ready: 1, indexing: 0, failed: 1 },
          attention: {
            waiting: [account],
            ending: [],
            failed: [{ address: "/local/harbour/tides", errorCode: "index.too_large" }],
          },
        });
      }
      if (path === "/api/v1/manage/pack-owners") {
        return json({
          items: [{ owner: "harbour", visibility: null, packs: 2, apart: 1 }],
          nextCursor: null,
          total: 1,
          default: "public",
        });
      }
      if (path === "/api/v1/manage/accounts") {
        return init.method === "POST"
          ? json({ password: madePassword, item: account }, 201)
          : json({ items: [account], nextCursor: null, total: 1 });
      }
      if (path.endsWith("/password")) {
        return json({ password: madePassword, item: account });
      }
      if (path === "/api/v1/manage/packs") {
        return json({
          items: [],
          nextCursor: null,
          total: 0,
          visibility: { default: "public", owners: [] },
        });
      }
      return json({ item: account }, path.endsWith("/grants") ? 201 : 200);
    };
    // A page of the deployment: its own origin, its own session, no token.
    const { client, calls } = clientOver(answers, { baseUrl: "" });
    const { manage } = client;
    expect((await manage.accounts()).items).toEqual([account]);
    await manage.accounts({ query: "ada", role: "member", disabled: false, limit: 2, cursor: "x" });
    const made = await manage.makeAccount({
      email: account.email,
      role: "member",
      name: "Ada",
      grants: [{ address: "/local/harbour" }],
    });
    expect(made.password).toBe(madePassword);
    await manage.changeAccount(account.id, { name: null, role: "admin" });
    expect((await manage.resetAccountPassword(account.id)).password).toBe(madePassword);
    await manage.disableAccount(account.id);
    await manage.enableAccount(account.id);
    await manage.addAccountGrant(account.id, { address: "/local/harbour/tides" });
    await manage.removeAccountGrant(account.id, "11111111-1111-4111-8111-111111111111");
    const page = await manage.auditEvents({ action: "account.", from: "2026-05-01", limit: 20 });
    expect(page.items[0]?.actor).toEqual(event.actor);
    expect((await manage.directoryPacks()).total).toBe(0);
    const summary = await manage.summary();
    expect([summary.people?.waiting, summary.tokens, summary.attention.failed.length]).toEqual([
      1,
      null,
      1,
    ]);
    const owners = await manage.packOwners({ query: "har", limit: 5, cursor: "y" });
    expect(owners.items[0]).toEqual({ owner: "harbour", visibility: null, packs: 2, apart: 1 });
    expect(asked(calls)).toEqual([
      ["GET", "/api/v1/manage/accounts"],
      ["GET", "/api/v1/manage/accounts?query=ada&role=member&disabled=false&limit=2&cursor=x"],
      [
        "POST",
        "/api/v1/manage/accounts",
        {
          email: account.email,
          role: "member",
          name: "Ada",
          grants: [{ address: "/local/harbour" }],
        },
      ],
      ["PATCH", `/api/v1/manage/accounts/${account.id}`, { name: null, role: "admin" }],
      ["POST", `/api/v1/manage/accounts/${account.id}/password`],
      ["POST", `/api/v1/manage/accounts/${account.id}/disable`],
      ["POST", `/api/v1/manage/accounts/${account.id}/enable`],
      ["POST", `/api/v1/manage/accounts/${account.id}/grants`, { address: "/local/harbour/tides" }],
      [
        "DELETE",
        `/api/v1/manage/accounts/${account.id}/grants/11111111-1111-4111-8111-111111111111`,
      ],
      ["GET", "/api/v1/manage/audit?action=account.&from=2026-05-01&limit=20"],
      ["GET", "/api/v1/manage/packs"],
      ["GET", "/api/v1/manage/summary"],
      ["GET", "/api/v1/manage/pack-owners?query=har&limit=5&cursor=y"],
    ]);
    for (const call of calls) {
      expect(headersOf(call).authorization).toBeUndefined();
    }
  });

  it("sets who reads an owner's packs or one pack, at both doors (ADR-0180)", async () => {
    const answers = (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { visibility: "public" | "private" | null };
      const address = new URL(url, "http://127.0.0.1").pathname
        .replace(/^.*\/packs/, "")
        .replace(/\/visibility$/, "");
      return json({ address, visibility: body.visibility, effective: body.visibility ?? "public" });
    };
    const page = clientOver(answers, { baseUrl: "" });
    const { manage } = page.client;
    expect(await manage.setPackVisibility({ owner: "harbour" }, "private")).toEqual({
      address: "/local/harbour",
      visibility: "private",
      effective: "private",
    });
    expect(
      (await manage.setPackVisibility({ owner: "harbour", name: "tides" }, null)).effective,
    ).toBe("public");
    const operator = clientOver(answers, { baseUrl: "http://127.0.0.1:11187", token: "admin" });
    await operator.client.setPackVisibility({ owner: "harbour", name: "tides" }, "public");
    expect(asked([...page.calls, ...operator.calls])).toEqual([
      ["PUT", "/api/v1/manage/packs/local/harbour/visibility", { visibility: "private" }],
      ["PUT", "/api/v1/manage/packs/local/harbour/tides/visibility", { visibility: null }],
      [
        "PUT",
        "http://127.0.0.1:11187/admin/v1/packs/local/harbour/tides/visibility",
        { visibility: "public" },
      ],
    ]);
  });

  it("has the same operations at the admin API, with the operator's token", async () => {
    const { client, calls } = clientOver(() => json({ items: [event], nextCursor: "c" }), {
      baseUrl: "http://127.0.0.1:11187",
      token: "admin",
    });
    expect((await client.auditEvents({ cursor: "c" })).nextCursor).toBe("c");
    expect(calls[0]?.url).toBe("http://127.0.0.1:11187/admin/v1/audit?cursor=c");
    // Who acted, beside the other filters.
    await client.auditEvents({ actor: "operator", action: "pack." });
    expect(calls[1]?.url).toBe("http://127.0.0.1:11187/admin/v1/audit?action=pack.&actor=operator");
  });
});

// Every call reads what is not the answer it wants in the same way, so each group of them has a
// row here and no test of its own.
describe("an answer that says no, and one that is not the contract's", () => {
  it.each<readonly [string, number, string, (client: SkillCdnClient) => Promise<unknown>]>([
    [
      "a claim nothing waits for",
      404,
      "connect.not_found",
      (client) => client.claimConnection("scdn_cx_spent"),
    ],
    [
      "the end of a session it does not have",
      404,
      "session.not_found",
      (client) => client.endSession(account.id),
    ],
    [
      "one try too many to sign in",
      429,
      "request.limited",
      (client) => client.signInWithPassword({ email: "mina@example.test", password: "a guess" }),
    ],
    [
      "a new password for a wrong one",
      401,
      "sign_in.refused",
      (client) => client.setPassword({ current: "a guess", password: "one of her own making" }),
    ],
    [
      "an issuer another person has",
      409,
      "auto_connect.issuer_in_use",
      (client) =>
        client.addAutoConnectIssuer(account.id, { issuer: "https://idp.example/oauth2/acme" }),
    ],
    [
      "an archive to a token that is not for it",
      401,
      "auth.invalid_token",
      (client) => client.packArchive(address("/local/acme/handbook")),
    ],
    [
      "to disable the last administrator",
      409,
      "account.last_admin",
      (client) => client.manage.disableAccount(account.id),
    ],
  ])(
    "says that the server refused %s: its status, its code, its words and when to try again",
    async (_what, status, code, call) => {
      const { client } = clientOver(() =>
        json({ error: { code, message: "In the server's words." } }, status, {
          "retry-after": "240",
        }),
      );
      const refused = await call(client).catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(ApiError);
      expect(refused).toMatchObject({
        status,
        code,
        message: "In the server's words.",
        retryAfterSeconds: 240,
      });
    },
  );

  it.each<readonly [string, unknown, (client: SkillCdnClient) => Promise<unknown>]>([
    ["a mount", { unexpected: true }, (client) => client.mount(address("/gh/acme/skills"))],
    [
      "a code to connect with",
      { status: "something else" },
      (client) => client.connect({ address: "/gh/acme/skills", agent: "x" }),
    ],
    ["how many sessions ended", { removed: true }, (client) => client.endOtherSessions()],
    [
      "a grant that was changed",
      { removed: true },
      (client) => client.changeAutoConnect(account.id, { enabled: true }),
    ],
    [
      "an account without its grants",
      { items: [{ ...account, grants: undefined }], nextCursor: null, total: 1 },
      (client) => client.manage.accounts(),
    ],
    [
      // As a server before ADR-0183 answered.
      "a page that does not say how many there are",
      { items: [account] },
      (client) => client.manage.accounts(),
    ],
    [
      "an event whose details nest",
      { items: [{ ...event, details: { deeper: { still: 1 } } }], nextCursor: null },
      (client) => client.manage.auditEvents({}),
    ],
  ])(
    "does not read %s in part where the answer is not the contract's",
    async (_what, answer, call) => {
      const { client } = clientOver(() => json(answer));
      await expect(call(client)).rejects.toMatchObject({ code: "invalid_response" });
    },
  );
});
