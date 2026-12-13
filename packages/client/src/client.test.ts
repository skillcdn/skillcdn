import { parseAddress, type RestMount, type RestSkill } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { ApiError, createClient, type FetchLike } from "./client.js";
import { skillPages, whenIndexed } from "./reads.js";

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

/** A fetch that answers from a script and remembers what it was asked. */
function fakeFetch(answers: (url: string, init: RequestInit) => Response | Promise<Response>): {
  readonly fetch: FetchLike;
  readonly calls: Call[];
} {
  const calls: Call[] = [];
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, init });
      return answers(url, init);
    },
  };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

describe("createClient", () => {
  it("reads an address with the token as the bearer, never following a redirect", async () => {
    const { fetch, calls } = fakeFetch(() => json(ready));
    const client = createClient({
      baseUrl: "https://skillcdn.example/",
      fetch,
      token: "scdn_repo_secret",
      userAgent: "skillcdn-cli/1.0.0",
    });
    const mount = await client.mount(address("/gh/acme/skills"));
    expect(mount.commit).toBe(COMMIT);
    const [call] = calls;
    expect(call?.url).toBe("https://skillcdn.example/api/v1/mounts/gh/acme/skills");
    const headers = call?.init.headers as Record<string, string>;
    expect(headers.authorization).toBe("Bearer scdn_repo_secret");
    expect(headers["user-agent"]).toBe("skillcdn-cli/1.0.0");
    expect(headers.accept).toBe("application/json");
    expect(call?.init.redirect).toBe("error");
  });

  it("writes the query of each read as the API takes it", async () => {
    const { fetch, calls } = fakeFetch((url) =>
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
    const client = createClient({ baseUrl: "https://skillcdn.example", fetch });
    const at = address("/gh/acme/skills@v1/marketing");
    await client.browse(at, { path: "marketing/ads", limit: 5 });
    await client.find(at, { query: "release notes", cursor: "c" });
    await client.skill(at, { path: "marketing/ads/SKILL.md" });
    await client.file(at, { path: "docs/a b.md", offset: 10 });
    expect(calls.map((call) => call.url.slice("https://skillcdn.example".length))).toEqual([
      "/api/v1/browse/gh/acme/skills@v1/marketing?path=marketing%2Fads&limit=5",
      "/api/v1/find/gh/acme/skills@v1/marketing?query=release+notes&cursor=c",
      "/api/v1/skills/gh/acme/skills@v1/marketing?path=marketing%2Fads%2FSKILL.md",
      "/api/v1/files/gh/acme/skills@v1/marketing?path=docs%2Fa+b.md&offset=10",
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
    const { fetch, calls } = fakeFetch(() => json(answer));
    const client = createClient({ baseUrl: "https://skillcdn.example", fetch });
    expect(await client.search("release notes", 5)).toEqual(answer);
    await client.search("release notes");
    expect(calls.map((call) => call.url.slice("https://skillcdn.example".length))).toEqual([
      "/api/v1/search?query=release+notes&limit=5",
      "/api/v1/search?query=release+notes",
    ]);
  });

  it("lists the packs of the deployment's own directory in pages, with the token (ADR-0168)", async () => {
    const answer = { items: [], nextCursor: null };
    const { fetch, calls } = fakeFetch(() => json(answer));
    const client = createClient({
      baseUrl: "https://skillcdn.example",
      fetch,
      token: "scdn_pack_x",
    });
    expect(await client.packs()).toEqual(answer);
    await client.packs({ owner: "handbook", cursor: "aGFuZGJvb2svcGVvcGxl", limit: 12 });
    expect(calls.map((call) => call.url.slice("https://skillcdn.example".length))).toEqual([
      "/api/v1/packs",
      "/api/v1/packs?owner=handbook&cursor=aGFuZGJvb2svcGVvcGxl&limit=12",
    ]);
    expect(new Headers(calls[0]?.init.headers).get("authorization")).toBe("Bearer scdn_pack_x");
  });

  it("turns an error answer into an ApiError with its code and what came with it", async () => {
    const { fetch } = fakeFetch((url) =>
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
    const client = createClient({ baseUrl: "https://skillcdn.example", fetch });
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

  it("says when the server cannot be reached, answers unexpectedly, or answers too much", async () => {
    const down = createClient({
      baseUrl: "https://skillcdn.example",
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    });
    await expect(down.mount(address("/gh/acme/skills"))).rejects.toMatchObject({
      status: 0,
      code: "network",
    });
    const odd = createClient({
      baseUrl: "https://skillcdn.example",
      fetch: async () => json({ unexpected: true }),
    });
    await expect(odd.mount(address("/gh/acme/skills"))).rejects.toMatchObject({
      code: "invalid_response",
    });
    const large = createClient({
      baseUrl: "https://skillcdn.example",
      maxBodyBytes: 16,
      fetch: async () => json(ready),
    });
    await expect(large.mount(address("/gh/acme/skills"))).rejects.toMatchObject({
      code: "invalid_response",
    });
    const notJson = createClient({
      baseUrl: "https://skillcdn.example",
      fetch: async () => new Response("<html>", { status: 502 }),
    });
    await expect(notJson.mount(address("/gh/acme/skills"))).rejects.toMatchObject({
      status: 502,
      code: "invalid_response",
    });
  });

  it("gives up a request that takes too long", async () => {
    const slow = createClient({
      baseUrl: "https://skillcdn.example",
      timeoutMs: 20,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    });
    await expect(slow.mount(address("/gh/acme/skills"))).rejects.toMatchObject({
      code: "network",
      message: "The server did not answer in time.",
    });
  });
});

describe("whenIndexed and skillPages", () => {
  it("asks again while the commit is being indexed, and stops on a failure or in time", async () => {
    let looks = 0;
    const { fetch } = fakeFetch(() => {
      looks += 1;
      return json(looks < 3 ? { ...ready, index: { status: "indexing" } } : ready);
    });
    const client = createClient({ baseUrl: "https://skillcdn.example", fetch });
    const waited = await whenIndexed(client, address("/gh/acme/skills"), {
      sleep: async () => undefined,
    });
    expect(waited.index.status).toBe("ready");
    expect(looks).toBe(3);

    const failed = createClient({
      baseUrl: "https://skillcdn.example",
      fetch: async () => json({ ...ready, index: { status: "failed", errorCode: "boom" } }),
    });
    await expect(whenIndexed(failed, address("/gh/acme/skills"))).rejects.toMatchObject({
      code: "index.failed",
    });
    const forever = createClient({
      baseUrl: "https://skillcdn.example",
      fetch: async () => json({ ...ready, index: { status: "indexing" } }),
    });
    await expect(
      whenIndexed(forever, address("/gh/acme/skills"), {
        timeoutMs: 0,
        sleep: async () => undefined,
      }),
    ).rejects.toMatchObject({ code: "index.indexing" });
  });

  it("reads a skill page after page until it is complete", async () => {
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
    const { fetch, calls } = fakeFetch((url) =>
      json(url.includes("cursor=") ? page(" two", null) : page("one", "c2")),
    );
    const client = createClient({ baseUrl: "https://skillcdn.example", fetch });
    const pages = await skillPages(client, address("/gh/acme/skills"), "ads/SKILL.md");
    expect(pages.map((item) => item.skill.body)).toEqual(["one", " two"]);
    expect(calls[1]?.url).toContain("cursor=c2");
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
    const { fetch, calls } = fakeFetch((url, init) => {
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
    const client = createClient({ baseUrl: "https://skillcdn.example", fetch });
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
    expect(
      calls.map((call) => [
        call.init.method,
        call.url.slice("https://skillcdn.example".length),
        call.init.body === undefined ? undefined : JSON.parse(String(call.init.body)),
      ]),
    ).toEqual([
      ["POST", "/api/v1/connect", { address: "/gh/acme/skills", agent: "Claude Code on a laptop" }],
      ["POST", "/api/v1/connect/claim", { secret: "scdn_cx_other" }],
      ["POST", "/api/v1/connect/claim", { secret: "scdn_cx_secret" }],
      ["GET", "/api/v1/connect/ABCD-EFGH", undefined],
      ["POST", "/api/v1/connect/ABCD-EFGH/decision", { approve: true, label: "Laptop" }],
    ]);
  });

  it("says what the server refused a claim with, and when it answered unexpectedly", async () => {
    const { fetch } = fakeFetch((url) =>
      url.endsWith("/claim")
        ? json({ error: { code: "connect.not_found", message: "Nothing waits." } }, 404)
        : json({ status: "something else" }),
    );
    const client = createClient({ baseUrl: "https://skillcdn.example", fetch });
    await expect(client.claimConnection("scdn_cx_spent")).rejects.toMatchObject({
      status: 404,
      code: "connect.not_found",
    });
    await expect(client.connect({ address: "/gh/acme/skills", agent: "x" })).rejects.toMatchObject({
      code: "invalid_response",
    });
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
    const { fetch, calls } = fakeFetch((url, init) => {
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
    const client = createClient({ baseUrl: "https://skillcdn.example", fetch });
    const listed = await client.mySessions();
    expect(listed.items[0]).toMatchObject({ current: true, browser: "Chrome" });
    expect(listed.past[0]?.endedBy).toBe("sign_out");
    await client.endSession(session.id);
    expect(await client.endOtherSessions()).toEqual({ ended: 2 });
    expect(
      calls.map((call) => [call.init.method, call.url.slice("https://skillcdn.example".length)]),
    ).toEqual([
      ["GET", "/api/v1/me/sessions"],
      ["DELETE", `/api/v1/me/sessions/${session.id}`],
      ["DELETE", "/api/v1/me/sessions/others"],
    ]);
  });

  it("says what the server refused, and when it answered unexpectedly", async () => {
    const { fetch } = fakeFetch((url) =>
      url.endsWith("/others")
        ? json({ removed: true })
        : json({ error: { code: "session.not_found", message: "No such session." } }, 404),
    );
    const client = createClient({ baseUrl: "https://skillcdn.example", fetch });
    await expect(client.endSession(session.id)).rejects.toMatchObject({
      status: 404,
      code: "session.not_found",
    });
    await expect(client.endOtherSessions()).rejects.toMatchObject({ code: "invalid_response" });
  });
});

describe("an account of the installation", () => {
  const base = "https://skillcdn.example";

  it("signs in with its email and its password, and sets its password, where the pages do", async () => {
    const { fetch, calls } = fakeFetch((url) =>
      url.endsWith("/login") ? json({ status: "password_change_required" }) : json({ ended: 1 }),
    );
    const client = createClient({ baseUrl: base, fetch });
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
    expect(
      calls.map((call) => [
        call.init.method,
        call.url.slice(base.length),
        JSON.parse(String(call.init.body)),
      ]),
    ).toEqual([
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

  it("says what was refused, and after too many tries when to try again", async () => {
    const { fetch } = fakeFetch((url) =>
      url.endsWith("/login")
        ? json({ error: { code: "request.limited", message: "Too many requests." } }, 429, {
            "retry-after": "240",
          })
        : json({ error: { code: "sign_in.refused", message: "Wrong email or password." } }, 401),
    );
    const client = createClient({ baseUrl: base, fetch });
    await expect(
      client.signInWithPassword({ email: "mina@example.test", password: "a guess" }),
    ).rejects.toMatchObject({ status: 429, code: "request.limited", retryAfterSeconds: 240 });
    await expect(
      client.setPassword({ current: "a guess", password: "one of her own making" }),
    ).rejects.toMatchObject({ status: 401, code: "sign_in.refused" });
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
    const { fetch, calls } = fakeFetch((_url, init) =>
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
    const client = createClient({ baseUrl: base, fetch });
    expect((await client.myPackTokens()).grants).toEqual([
      { address: "/local/harbour", may: "publish" },
    ]);
    const made = await client.makeMyPackToken({
      address: "/local/harbour/handbook",
      may: "publish",
      label: "the harbour's agent",
      expiresInDays: 90,
    });
    expect(made.item).toEqual(item);
    await client.endMyPackToken(item.id);
    expect(calls.map((call) => [call.init.method, call.url.slice(base.length)])).toEqual([
      ["GET", "/api/v1/me/pack-tokens"],
      ["POST", "/api/v1/me/pack-tokens"],
      ["DELETE", `/api/v1/me/pack-tokens/${item.id}`],
    ]);
    expect(JSON.parse(String(calls[1]?.init.body))).toEqual({
      address: "/local/harbour/handbook",
      may: "publish",
      label: "the harbour's agent",
      expiresInDays: 90,
    });
  });
});

describe("the listing routes", () => {
  it("asks for a page of the listing, and for one URI of it", async () => {
    const { fetch, calls } = fakeFetch(() => json({ status: "indexing" }));
    const client = createClient({ baseUrl: "https://skillcdn.example", fetch });
    const at = address("/gh/acme/skills@v1");
    await client.listing(at);
    await client.listing(at, { cursor: "c" });
    await client.listed(at, "skill://gh/acme/skills/marketing/ads/SKILL.md");
    expect(calls.map((call) => call.url.slice("https://skillcdn.example".length))).toEqual([
      "/api/v1/listing/gh/acme/skills@v1",
      "/api/v1/listing/gh/acme/skills@v1?cursor=c",
      "/api/v1/listing/gh/acme/skills@v1?uri=skill%3A%2F%2Fgh%2Facme%2Fskills%2Fmarketing%2Fads%2FSKILL.md",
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
    const { fetch, calls } = fakeFetch((url, init) => {
      if (init.method === "GET") {
        return json({ items: [grant], limit: 20, issuerLimit: 10 });
      }
      if (init.method === "DELETE" && !url.includes("/issuers/")) {
        return json({ id: grant.id, removed: true });
      }
      return json({ item: grant }, init.method === "POST" ? 201 : 200);
    });
    const client = createClient({ baseUrl: "https://skillcdn.example", fetch });
    expect((await client.myAutoConnect()).items).toEqual([grant]);
    expect(await client.makeAutoConnect({ address: "/gh/acme/skills" })).toEqual({ item: grant });
    expect((await client.changeAutoConnect(grant.id, { enabled: false })).item.id).toBe(grant.id);
    await client.addAutoConnectIssuer(grant.id, {
      issuer: "https://idp.example/oauth2/acme",
      tenant: "acme",
    });
    await client.removeAutoConnectIssuer(grant.id, "44444444-4444-4444-8444-444444444444");
    await client.removeAutoConnect(grant.id);
    const route = `/api/v1/me/auto-connect`;
    expect(
      calls.map((call) => [
        call.init.method,
        call.url.slice("https://skillcdn.example".length),
        call.init.body === undefined ? undefined : JSON.parse(String(call.init.body)),
      ]),
    ).toEqual([
      ["GET", route, undefined],
      ["POST", route, { address: "/gh/acme/skills" }],
      ["PATCH", `${route}/${grant.id}`, { enabled: false }],
      [
        "POST",
        `${route}/${grant.id}/issuers`,
        { issuer: "https://idp.example/oauth2/acme", tenant: "acme" },
      ],
      ["DELETE", `${route}/${grant.id}/issuers/44444444-4444-4444-8444-444444444444`, undefined],
      ["DELETE", `${route}/${grant.id}`, undefined],
    ]);
  });

  it("says what the server refused, and when a change answered without the grant", async () => {
    const { fetch } = fakeFetch((url) =>
      url.endsWith("/issuers")
        ? json({ error: { code: "auto_connect.issuer_in_use", message: "Another person's." } }, 409)
        : json({ removed: true }),
    );
    const client = createClient({ baseUrl: "https://skillcdn.example", fetch });
    await expect(
      client.addAutoConnectIssuer(grant.id, { issuer: "https://idp.example/oauth2/acme" }),
    ).rejects.toMatchObject({ status: 409, code: "auto_connect.issuer_in_use" });
    await expect(client.changeAutoConnect(grant.id, { enabled: true })).rejects.toMatchObject({
      code: "invalid_response",
    });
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
  const route = "https://skillcdn.example/api/v1/packs/local/acme/handbook";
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
    const { fetch, calls } = fakeFetch(() => json(published));
    const client = createClient({
      baseUrl: "https://skillcdn.example",
      fetch,
      token: "scdn_pub_secret",
    });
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
    expect(call?.url).toBe(route);
    expect(call?.init.method).toBe("PUT");
    // The stream itself is the body, sent one way, and never to where a redirect points.
    expect(call?.init.body).toBe(archive);
    expect(sentAt(calls, 0).duplex).toBe("half");
    expect(call?.init.redirect).toBe("error");
    const headers = call?.init.headers as Record<string, string>;
    expect(headers["content-type"]).toBe("application/x-tar");
    expect(headers.authorization).toBe("Bearer scdn_pub_secret");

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
    const { fetch } = fakeFetch(() =>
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
    const client = createClient({ baseUrl: "https://skillcdn.example", fetch });
    await expect(client.publishPack(pack, new Uint8Array([1]))).rejects.toMatchObject({
      status: 422,
      code: "publish.check_failed",
      failures: [{ path: "ads/SKILL.md", code: "invalid_front_matter" }],
      failuresTotal: 2,
    });
    // Any other refusal carries none.
    const other = createClient({
      baseUrl: "https://skillcdn.example",
      fetch: async () =>
        json({ error: { code: "publish.busy", message: "Busy." } }, 503, { "retry-after": "5" }),
    });
    await expect(other.publishPack(pack, new Uint8Array([1]))).rejects.toMatchObject({
      status: 503,
      code: "publish.busy",
      retryAfterSeconds: 5,
      failures: [],
      failuresTotal: 0,
    });
  });

  it("gives an upload its own time, apart from the time of an answer", async () => {
    const waited: string[] = [];
    const client = createClient({
      baseUrl: "https://skillcdn.example",
      timeoutMs: 20,
      transferTimeoutMs: 400,
      fetch: (url, init) =>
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
    });
    // An answer that takes longer than an answer may is given up; an upload that long is not.
    await expect(client.mount(address("/gh/acme/skills"))).rejects.toMatchObject({
      code: "network",
    });
    expect((await client.publishPack(pack, new Uint8Array([1]))).version).toBe(VERSION);
    expect(waited).toEqual(["https://skillcdn.example/api/v1/mounts/gh/acme/skills"]);
  });

  it("reads a pack back and fetches its archive as it comes", async () => {
    const bytes = new Uint8Array([9, 9, 9, 9]);
    const { fetch, calls } = fakeFetch((url) => {
      if (url.endsWith("/archive")) {
        return new Response(bytes, { headers: { "content-type": "application/x-tar" } });
      }
      return json(described);
    });
    const client = createClient({ baseUrl: "https://skillcdn.example", fetch, token: "t" });
    expect((await client.pack(pack)).published?.id).toBe(VERSION);
    const archive = await client.packArchive(pack);
    expect(new Uint8Array(await new Response(archive).arrayBuffer())).toEqual(bytes);
    expect(calls.map((call) => [call.init.method, call.url.slice(route.length)])).toEqual([
      ["GET", ""],
      ["GET", "/archive"],
    ]);
    expect(sentAt(calls, 1).headers).toMatchObject({ accept: "application/x-tar" });

    // An archive that is refused is refused in the API's words.
    const refusing = createClient({
      baseUrl: "https://skillcdn.example",
      fetch: async () =>
        json({ error: { code: "auth.invalid_token", message: "Not a token for this." } }, 401),
    });
    await expect(refusing.packArchive(pack)).rejects.toMatchObject({
      status: 401,
      code: "auth.invalid_token",
    });
  });

  it("reads one pack, puts a version back and withdraws at the admin routes, and nowhere else", async () => {
    const { fetch, calls } = fakeFetch((url, init) => {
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
    });
    // The admin API answers at an address of its own where the deployment gives it a port.
    const client = createClient({ baseUrl: "http://127.0.0.1:11187", fetch, token: "admin" });
    expect((await client.directoryPack(pack)).published?.id).toBe(VERSION);
    expect((await client.restorePack(pack, VERSION)).outcome).toBe("restored");
    expect((await client.withdrawPack(pack)).outcome).toBe("withdrawn");
    expect(calls.map((call) => [call.init.method, call.url])).toEqual([
      ["GET", "http://127.0.0.1:11187/admin/v1/packs/local/acme/handbook"],
      [
        "POST",
        `http://127.0.0.1:11187/admin/v1/packs/local/acme/handbook/versions/${VERSION}/restore`,
      ],
      ["DELETE", "http://127.0.0.1:11187/admin/v1/packs/local/acme/handbook"],
    ]);
    for (const call of calls) {
      expect((call.init.headers as Record<string, string>).authorization).toBe("Bearer admin");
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
    const { fetch, calls } = fakeFetch((url, init) => {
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
    });
    const client = createClient({ baseUrl: "https://skillcdn.example", fetch, token: "admin" });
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
    expect(
      calls.map((call) => [
        call.init.method,
        call.url.slice("https://skillcdn.example".length),
        call.init.body === undefined ? undefined : JSON.parse(String(call.init.body)),
      ]),
    ).toEqual([
      ["GET", "/admin/v1/pack-tokens", undefined],
      ["GET", "/admin/v1/pack-tokens?query=the+author&limit=5&cursor=next-tokens", undefined],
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
      ["DELETE", `/admin/v1/pack-tokens/${token.id}`, undefined],
      ["GET", "/admin/v1/packs?limit=10", undefined],
      ["GET", "/admin/v1/packs?query=hand&address=%2Flocal%2Facme%2Fhandbook&cursor=c", undefined],
      [
        "GET",
        "/admin/v1/publications?address=%2Flocal%2Facme%2Fhandbook&limit=5&before=c%7Ed",
        undefined,
      ],
      ["POST", "/admin/v1/embeddings/index/local/acme/handbook", undefined],
    ]);
    for (const call of calls) {
      expect((call.init.headers as Record<string, string>).authorization).toBe("Bearer admin");
    }
  });
});

describe("what an administrator of the installation manages (ADR-0175)", () => {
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
  const madePassword = "p".repeat(23);

  it("manages the accounts and reads the record under /api/v1/manage, with the page's session and no token", async () => {
    const { fetch, calls } = fakeFetch((url, init) => {
      const path = new URL(url, "https://skillcdn.example").pathname;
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
      return json({ item: account }, path.endsWith("/grants") ? 201 : 200);
    });
    // A page of the deployment: its own origin, its own session, no token.
    const { manage } = createClient({ baseUrl: "", fetch });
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
    await manage.directoryPacks(undefined).catch(() => undefined);
    const summary = await manage.summary();
    expect([summary.people?.waiting, summary.tokens, summary.attention.failed.length]).toEqual([
      1,
      null,
      1,
    ]);
    const owners = await manage.packOwners({ query: "har", limit: 5, cursor: "y" });
    expect(owners.items[0]).toEqual({ owner: "harbour", visibility: null, packs: 2, apart: 1 });
    expect(
      calls.map((call) => [
        call.init.method,
        call.url,
        call.init.body === undefined ? undefined : JSON.parse(String(call.init.body)),
      ]),
    ).toEqual([
      ["GET", "/api/v1/manage/accounts", undefined],
      [
        "GET",
        "/api/v1/manage/accounts?query=ada&role=member&disabled=false&limit=2&cursor=x",
        undefined,
      ],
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
      ["POST", `/api/v1/manage/accounts/${account.id}/password`, undefined],
      ["POST", `/api/v1/manage/accounts/${account.id}/disable`, undefined],
      ["POST", `/api/v1/manage/accounts/${account.id}/enable`, undefined],
      ["POST", `/api/v1/manage/accounts/${account.id}/grants`, { address: "/local/harbour/tides" }],
      [
        "DELETE",
        `/api/v1/manage/accounts/${account.id}/grants/11111111-1111-4111-8111-111111111111`,
        undefined,
      ],
      ["GET", "/api/v1/manage/audit?action=account.&from=2026-05-01&limit=20", undefined],
      ["GET", "/api/v1/manage/packs", undefined],
      ["GET", "/api/v1/manage/summary", undefined],
      ["GET", "/api/v1/manage/pack-owners?query=har&limit=5&cursor=y", undefined],
    ]);
    for (const call of calls) {
      expect((call.init.headers as Record<string, string>).authorization).toBeUndefined();
    }
  });

  it("sets who reads an owner's packs or one pack, at both doors (ADR-0180)", async () => {
    const { fetch, calls } = fakeFetch((url, init) => {
      const body = JSON.parse(String(init.body)) as { visibility: "public" | "private" | null };
      const address = new URL(url, "http://127.0.0.1").pathname
        .replace(/^.*\/packs/, "")
        .replace(/\/visibility$/, "");
      return json({ address, visibility: body.visibility, effective: body.visibility ?? "public" });
    });
    const page = createClient({ baseUrl: "", fetch });
    expect(await page.manage.setPackVisibility({ owner: "harbour" }, "private")).toEqual({
      address: "/local/harbour",
      visibility: "private",
      effective: "private",
    });
    expect(
      (await page.manage.setPackVisibility({ owner: "harbour", name: "tides" }, null)).effective,
    ).toBe("public");
    const operator = createClient({ baseUrl: "http://127.0.0.1:11187", fetch, token: "admin" });
    await operator.setPackVisibility({ owner: "harbour", name: "tides" }, "public");
    expect(
      calls.map((call) => [call.init.method, call.url, JSON.parse(String(call.init.body))]),
    ).toEqual([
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
    const { fetch, calls } = fakeFetch(() => json({ items: [event], nextCursor: "c" }));
    const client = createClient({ baseUrl: "http://127.0.0.1:11187", fetch, token: "admin" });
    expect((await client.auditEvents({ cursor: "c" })).nextCursor).toBe("c");
    expect(calls[0]?.url).toBe("http://127.0.0.1:11187/admin/v1/audit?cursor=c");
    // Who acted, beside the other filters.
    await client.auditEvents({ actor: "operator", action: "pack." });
    expect(calls[1]?.url).toBe("http://127.0.0.1:11187/admin/v1/audit?action=pack.&actor=operator");
  });

  it("says what the server refused, and refuses an answer that is not the contract's", async () => {
    const refusing = fakeFetch(() =>
      json(
        {
          error: {
            code: "account.last_admin",
            message: "This is the last enabled administrator. Make another one first.",
          },
        },
        409,
      ),
    );
    const refused = await createClient({ baseUrl: "", fetch: refusing.fetch })
      .manage.disableAccount(account.id)
      .catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ApiError);
    expect(refused).toMatchObject({ status: 409, code: "account.last_admin" });

    // An account without its grants, or an event whose details nest, is not read in part.
    for (const answer of [
      { items: [{ ...account, grants: undefined }], nextCursor: null, total: 1 },
      // A page that does not say how many there are, as a server before ADR-0183 answered.
      { items: [account] },
    ]) {
      const odd = fakeFetch(() => json(answer));
      await expect(
        createClient({ baseUrl: "", fetch: odd.fetch }).manage.accounts(),
      ).rejects.toMatchObject({ code: "invalid_response" });
    }
    const nested = fakeFetch(() =>
      json({ items: [{ ...event, details: { deeper: { still: 1 } } }], nextCursor: null }),
    );
    await expect(
      createClient({ baseUrl: "", fetch: nested.fetch }).manage.auditEvents({}),
    ).rejects.toMatchObject({ code: "invalid_response" });
  });
});
