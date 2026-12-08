import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  restAuthorizationSchema,
  restAutoConnectItemSchema,
  restAutoConnectsSchema,
} from "@skillcdn/core";
import {
  findRepoByAlias,
  findUserByHostAccount,
  saveRepoPermission,
  saveRepository,
} from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  MAX_AUTO_CONNECT_GRANTS_PER_USER,
  MAX_ISSUERS_PER_AUTO_CONNECT_GRANT,
} from "./auth/auto-connect.js";
import type { FetchedDocument } from "./auth/oauth/document-fetch.js";
import { createFixtureLogin, type FixtureLogin } from "./testing/fixture-login.js";
import {
  createHarness,
  type Harness,
  type HarnessOptions,
  SIGN_IN_URL,
} from "./testing/harness.js";

// Auto-connect (docs/specs/permissions.md#auto-connect, ADR-0153), end to end: the grants a
// person makes on their pages and by express setup, and the identity assertions an app exchanges
// for tokens that read as them. The issuers' keys are made here and their documents served by a
// fetch that never leaves the process; the cases are those the app's documentation asks a server
// to check before it launches.

let testDatabase: TestDatabase;

beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});

afterAll(async () => {
  await testDatabase?.drop();
});

function movableClock() {
  let offset = 0;
  return {
    now: () => new Date(Date.now() + offset),
    advance(milliseconds: number) {
      offset += milliseconds;
    },
  };
}

const SECRET = "/gh/acme/secret-skills";
const OTHER = "/gh/acme/other-secrets";
const PUBLIC = "/gh/acme/multi-skill";
/** This deployment's issuer: the audience of every assertion it takes. */
const AUDIENCE = `${SIGN_IN_URL}/oauth`;
const JWT_BEARER = "urn:ietf:params:oauth:grant-type:jwt-bearer";
const SETUP_SCOPE = "ema_issuer:manage";
const AUTO_CONNECT = "/api/v1/me/auto-connect";
const SETUP_ENDPOINT = "/oauth/trusted-issuer";

/** The app's client, as its metadata document names it, and where its answers go. */
const APP = "https://claude.ai/oauth/mcp-oauth-client-metadata";
const APP_CALLBACK = "https://claude.ai/api/mcp/auth_callback";
/** A second redirect URI the document lists, which express setup does not go to. */
const APP_OTHER_CALLBACK = "https://claude.ai/api/mcp/other_callback";
/** Some other app that may present assertions, but may not ask for express setup. */
const OTHER_APP = "https://app.example/oauth/client.json";
const OTHER_APP_CALLBACK = "https://app.example/callback";

const CLIENT_DOCUMENTS: Readonly<Record<string, unknown>> = {
  [APP]: {
    client_id: APP,
    client_name: "Claude",
    client_uri: "https://claude.ai",
    redirect_uris: [APP_CALLBACK, APP_OTHER_CALLBACK],
    grant_types: ["authorization_code", "refresh_token", JWT_BEARER],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  },
  [OTHER_APP]: {
    client_id: OTHER_APP,
    client_name: "Another app",
    redirect_uris: [OTHER_APP_CALLBACK],
    grant_types: ["authorization_code", JWT_BEARER],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  },
};

/** The documents issuers publish, by URL: discovery documents and key sets. */
const published = new Map<string, unknown>();

interface TestIssuer {
  readonly url: string;
  readonly kid: string;
  readonly privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];
}

/**
 * An issuer of assertions nobody else in this file uses, with a key of its own: one of the app's
 * issuers of an organization, or an identity provider's issuer, whose URL has a path.
 */
async function newIssuer(kind: "app" | "idp" = "app"): Promise<TestIssuer> {
  const id = randomBytes(6).toString("hex");
  const url =
    kind === "app"
      ? `https://identity.anthropic.com/issuers/${id}`
      : `https://idp.example/oauth2/${id}`;
  const jwksUri = `https://keys.example/${id}/jwks.json`;
  const { privateKey, publicKey } = await generateKeyPair("ES256", { extractable: true });
  const kid = `key-${id}`;
  published.set(`${url}/.well-known/openid-configuration`, { issuer: url, jwks_uri: jwksUri });
  published.set(jwksUri, {
    keys: [{ ...(await exportJWK(publicKey)), alg: "ES256", use: "sig", kid }],
  });
  return { url, kid, privateKey };
}

/** An issuer at another URL that signs with the same key as one that is trusted. */
function sameKeyAt(issuer: TestIssuer, url: string): TestIssuer {
  const jwksUri = `https://keys.example/copy-${randomBytes(6).toString("hex")}/jwks.json`;
  const keys = published.get(
    (published.get(`${issuer.url}/.well-known/openid-configuration`) as { jwks_uri: string })
      .jwks_uri,
  );
  published.set(`${url.replace(/\/$/, "")}/.well-known/openid-configuration`, {
    issuer: url,
    jwks_uri: jwksUri,
  });
  published.set(jwksUri, keys);
  return { ...issuer, url };
}

const fetchIssuerDocument = async (url: URL): Promise<FetchedDocument> => {
  const body = published.get(url.href);
  if (body === undefined) {
    throw new Error(`nothing at ${url.href}`);
  }
  return { body, maxAgeMs: undefined };
};

const fetchClientDocument = async (url: URL): Promise<FetchedDocument> => {
  const body = CLIENT_DOCUMENTS[url.href];
  if (body === undefined) {
    throw new Error(`nothing at ${url.href}`);
  }
  return { body, maxAgeMs: 300_000 };
};

function harness(options: HarnessOptions = {}) {
  const login = options.login ?? createFixtureLogin();
  return {
    login,
    ...createHarness(testDatabase, {
      login,
      fetchIssuerDocument,
      fetchClientDocument,
      ...options,
    }),
  };
}

let newcomers = 0;
/**
 * A person nobody else in this file is: what a person made stays theirs from test to test. They
 * administer what they see, unless told otherwise.
 */
function newcomer(
  login: FixtureLogin,
  sees = ["secret-skills", "other-secrets"],
  administers = sees,
): string {
  newcomers += 1;
  const name = `member-maker-${newcomers}`;
  login.people[name] = {
    user: { hostAccountId: String(9000 + newcomers), login: name, name: undefined },
    sees: [...sees],
    administers: [...administers],
  };
  return name;
}

/** An assertion an issuer signs for a member, for the app, to this deployment. */
async function assertion(
  issuer: TestIssuer,
  claims: Record<string, unknown> = {},
  options: { readonly now?: number; readonly header?: Record<string, unknown> } = {},
): Promise<string> {
  const now = Math.floor((options.now ?? Date.now()) / 1000);
  return new SignJWT({
    iss: issuer.url,
    sub: "member-1",
    aud: AUDIENCE,
    client_id: APP,
    iat: now - 5,
    exp: now + 60,
    jti: randomUUID(),
    ...claims,
  })
    .setProtectedHeader({
      alg: "ES256",
      typ: "oauth-id-jag+jwt",
      kid: issuer.kid,
      ...options.header,
    })
    .sign(issuer.privateKey);
}

const form = (fields: Record<string, string>): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(fields).toString(),
});

/** What the app sends to exchange an assertion. */
const exchange = (
  h: Pick<Harness, "request">,
  signed: string,
  fields: Record<string, string> = {},
) =>
  h.request(
    "/oauth/token",
    form({ grant_type: JWT_BEARER, client_id: APP, assertion: signed, ...fields }),
  );

interface IssuedToken {
  readonly access_token: string;
  readonly token_type: string;
  readonly expires_in: number;
  readonly scope: string;
  readonly resource: string;
  readonly refresh_token?: string;
}

async function tokenOf(
  h: Pick<Harness, "request">,
  signed: string,
  fields: Record<string, string> = {},
): Promise<IssuedToken> {
  const response = await exchange(h, signed, fields);
  const body = (await response.json()) as IssuedToken;
  expect(response.status, JSON.stringify(body)).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  return body;
}

/** An exchange that is refused, as the status and the body of the refusal. */
async function refusalOf(
  h: Pick<Harness, "request">,
  signed: string,
  fields: Record<string, string> = {},
): Promise<{ status: number; error: string; description: string }> {
  const response = await exchange(h, signed, fields);
  const body = (await response.json()) as { error: string; error_description: string };
  expect(body).not.toHaveProperty("access_token");
  return { status: response.status, error: body.error, description: body.error_description };
}

/**
 * The refusal of an assertion whose grant's maker no longer administers the repository, or
 * cannot open it at all: the two are not told apart.
 */
const NO_LONGER = {
  status: 400,
  error: "access_denied",
  description:
    "The person who allowed auto-connect for this repository no longer administers it at the git host.",
};

/** Every refusal before an assertion's signature is verified is this one, whatever its cause. */
const NOT_HERE = {
  status: 400,
  error: "invalid_grant",
  description: "The assertion is not valid here.",
};

const MCP_HEADERS = {
  accept: "application/json, text/event-stream",
  "content-type": "application/json",
};
const LIST_TOOLS = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });

const mcp = (h: Pick<Harness, "request">, address: string, token: string) =>
  h.request(address, {
    method: "POST",
    headers: { ...MCP_HEADERS, authorization: `Bearer ${token}` },
    body: LIST_TOOLS,
  });

/** What the person's own pages send: from the deployment's origin, with the session. */
const own = (
  h: Pick<Harness, "request" | "origin">,
  cookie: string,
  method: string,
  path: string,
  body?: unknown,
) =>
  h.request(path, {
    method,
    headers: {
      cookie,
      origin: h.origin,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

async function grantOf(h: Pick<Harness, "request" | "origin">, cookie: string, address = SECRET) {
  const response = await own(h, cookie, "POST", AUTO_CONNECT, { address });
  expect(response.status).toBe(201);
  return restAutoConnectItemSchema.parse(await response.json()).item;
}

async function trust(
  h: Pick<Harness, "request" | "origin">,
  cookie: string,
  grantId: string,
  issuer: string,
) {
  const response = await own(h, cookie, "POST", `${AUTO_CONNECT}/${grantId}/issuers`, { issuer });
  expect(response.status, issuer).toBe(201);
  return restAutoConnectItemSchema.parse(await response.json()).item;
}

async function turn(
  h: Pick<Harness, "request" | "origin">,
  cookie: string,
  grantId: string,
  enabled: boolean,
) {
  const response = await own(h, cookie, "PATCH", `${AUTO_CONNECT}/${grantId}`, { enabled });
  expect(response.status).toBe(200);
  return restAutoConnectItemSchema.parse(await response.json()).item;
}

/** A person allows auto-connect for an address on their pages: made, trusting an issuer, on. */
async function allow(
  h: Pick<Harness, "request" | "origin" | "signIn">,
  person: string,
  issuer: TestIssuer,
  address = SECRET,
) {
  const cookie = await h.signIn(person);
  const made = await grantOf(h, cookie, address);
  await trust(h, cookie, made.id, issuer.url);
  const grant = await turn(h, cookie, made.id, true);
  return { cookie, grant };
}

const listOf = async (h: Pick<Harness, "request">, cookie: string) =>
  restAutoConnectsSchema.parse(
    await (await h.request(AUTO_CONNECT, { headers: { cookie } })).json(),
  );

function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

function setupUrl(
  h: Pick<Harness, "origin">,
  challenge: string,
  parameters: Record<string, string> = {},
): string {
  return `/oauth/authorize?${new URLSearchParams({
    response_type: "code",
    client_id: APP,
    redirect_uri: APP_CALLBACK,
    scope: SETUP_SCOPE,
    resource: `${h.origin}${SECRET}`,
    state: "opaque-value",
    code_challenge: challenge,
    code_challenge_method: "S256",
    ...parameters,
  })}`;
}

/** Where the browser is sent for an authorization request: the consent page, or an error. */
async function consentPage(h: Pick<Harness, "request" | "origin">, url: string, cookie: string) {
  const started = await h.request(url, { headers: { cookie } });
  expect(started.status).toBe(302);
  return new URL(started.headers.get("location") ?? "", h.origin);
}

const decide = (
  h: Pick<Harness, "request" | "origin">,
  cookie: string,
  request: string,
  approve = true,
) =>
  h.request("/api/v1/oauth/decision", {
    method: "POST",
    headers: { cookie, origin: h.origin, "content-type": "application/json" },
    body: JSON.stringify({ request, approve }),
  });

interface SetupToken {
  readonly access_token: string;
  readonly token_type: string;
  readonly expires_in: number;
  readonly scope: string;
  readonly ema_setup_endpoint: string;
  readonly refresh_token?: string;
}

/**
 * Express setup as the app runs it, up to the token for the setup endpoint: the person approves
 * one consent page, and the app exchanges the code it is sent back with.
 */
async function setupToken(
  h: Pick<Harness, "request" | "origin">,
  cookie: string,
  address = SECRET,
): Promise<SetupToken> {
  const { verifier, challenge } = pkce();
  const resource = `${h.origin}${address}`;
  const page = await consentPage(h, setupUrl(h, challenge, { resource }), cookie);
  expect(page.pathname).toBe("/oauth/consent");
  const decided = await decide(h, cookie, page.searchParams.get("request") ?? "");
  expect(decided.status).toBe(200);
  const back = new URL(((await decided.json()) as { redirect: string }).redirect);
  expect(`${back.origin}${back.pathname}`).toBe(APP_CALLBACK);
  expect(back.searchParams.get("iss")).toBe(AUDIENCE);
  const response = await h.request(
    "/oauth/token",
    form({
      grant_type: "authorization_code",
      client_id: APP,
      code: back.searchParams.get("code") ?? "",
      code_verifier: verifier,
      redirect_uri: APP_CALLBACK,
      resource,
    }),
  );
  expect(response.status).toBe(200);
  return (await response.json()) as SetupToken;
}

/** The app's one call to the setup endpoint. */
const putIssuer = (h: Pick<Harness, "request">, token: string, issuer: unknown) =>
  h.request(SETUP_ENDPOINT, {
    method: "PUT",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ ema_issuer: issuer }),
  });

async function setUp(h: Harness, cookie: string, issuer: string, address = SECRET) {
  const { access_token } = await setupToken(h, cookie, address);
  const response = await putIssuer(h, access_token, issuer);
  const body = (await response.json()) as Record<string, string>;
  return { status: response.status, body };
}

describe("an assertion from an issuer a grant trusts", () => {
  it("reads the repository as the person who allowed it, with resource and without", async () => {
    const h = harness();
    const maker = newcomer(h.login);
    const issuer = await newIssuer();
    const { cookie, grant } = await allow(h, maker, issuer);

    // Without a resource the token is for the repository the grant is for.
    const plain = await tokenOf(h, await assertion(issuer));
    expect(plain).toMatchObject({
      token_type: "Bearer",
      scope: "read",
      resource: `${h.origin}${SECRET}`,
    });
    expect(plain.access_token).toMatch(/^scdn_at_/);
    expect(plain.expires_in).toBeGreaterThan(0);
    // An assertion is exchanged again when the token runs out: there is nothing to refresh.
    expect(plain).not.toHaveProperty("refresh_token");
    expect((await mcp(h, SECRET, plain.access_token)).status).toBe(200);

    // With one, for an address of the repository, spelled as a client may spell it.
    const named = await tokenOf(h, await assertion(issuer), {
      resource: `${h.origin}/gh/Acme/Secret-Skills@main/skills/`,
    });
    expect(named.resource).toBe(`${h.origin}/gh/acme/secret-skills@main/skills`);
    expect((await mcp(h, "/gh/acme/secret-skills@main/skills", named.access_token)).status).toBe(
      200,
    );
    // The assertion's own resource claim names the address when the request does not.
    const claimed = await tokenOf(
      h,
      await assertion(issuer, { resource: `${h.origin}${SECRET}@main` }),
    );
    expect(claimed.resource).toBe(`${h.origin}${SECRET}@main`);

    // The grant was used, and says when; tokens it issued are not apps its maker connected.
    const listed = await listOf(h, cookie);
    expect(listed.items.find((item) => item.id === grant.id)?.lastUsedAt).not.toBeNull();
    const connected = await h.request("/api/v1/me/grants", { headers: { cookie } });
    expect(JSON.stringify(await connected.json())).not.toContain(APP);
  });

  it("takes an identity provider's issuer, whose URL has a path, and an audience as an array", async () => {
    const h = harness();
    const issuer = await newIssuer("idp");
    await allow(h, newcomer(h.login), issuer);
    const issued = await tokenOf(h, await assertion(issuer, { aud: [AUDIENCE] }));
    expect((await mcp(h, SECRET, issued.access_token)).status).toBe(200);
  });

  it("reads as the person who allowed it whoever the assertion names, and looks nobody up", async () => {
    const h = harness();
    const maker = newcomer(h.login, ["secret-skills"]);
    const issuer = await newIssuer();
    await allow(h, maker, issuer);
    // A member at a domain nobody verified, and one that bears the name and address of a person
    // here who can open nothing: neither is looked up as anyone here, and each token reads what
    // its maker reads.
    await h.signIn("carol");
    for (const claims of [
      { sub: "someone@unverified.example", email: "someone@unverified.example" },
      { sub: "1003", email: "carol@git.test", preferred_username: "carol" },
    ]) {
      const issued = await tokenOf(h, await assertion(issuer, claims));
      expect((await mcp(h, SECRET, issued.access_token)).status).toBe(200);
    }
  });

  it("refuses an issuer no grant trusts, one that differs from a trusted one only in its path too", async () => {
    const h = harness();
    const trusted = await newIssuer("idp");
    await allow(h, newcomer(h.login), trusted);
    // The trusted issuer itself, for comparison.
    await tokenOf(h, await assertion(trusted));
    const unknown = await newIssuer("idp");
    expect(await refusalOf(h, await assertion(unknown))).toEqual(NOT_HERE);
    // The same key, published by an issuer whose URL is the trusted one's but for its path.
    for (const url of [
      `${trusted.url}/`,
      `${trusted.url}/more`,
      trusted.url.replace(/oauth2\/[0-9a-f]+$/, "oauth2/default"),
      trusted.url.toUpperCase().replace("HTTPS://", "https://"),
    ]) {
      expect(await refusalOf(h, await assertion(sameKeyAt(trusted, url))), url).toEqual(NOT_HERE);
    }
  });

  it("refuses an issuer that was removed from the grant, and one that express setup replaced", async () => {
    const h = harness();
    const maker = newcomer(h.login);
    const first = await newIssuer();
    const second = await newIssuer();
    const { cookie, grant } = await allow(h, maker, first);
    const withSecond = await trust(h, cookie, grant.id, second.url);
    const issued = await tokenOf(h, await assertion(first));
    expect((await mcp(h, SECRET, issued.access_token)).status).toBe(200);

    // Removed: its assertions are refused, and what was issued for them ends.
    const removed = withSecond.issuers.find((entry) => entry.issuer === first.url);
    const response = await own(
      h,
      cookie,
      "DELETE",
      `${AUTO_CONNECT}/${grant.id}/issuers/${removed?.id}`,
    );
    expect(response.status).toBe(200);
    expect(await refusalOf(h, await assertion(first))).toEqual(NOT_HERE);
    expect((await mcp(h, SECRET, issued.access_token)).status).toBe(401);
    const kept = await tokenOf(h, await assertion(second));

    // Replaced by express setup with another issuer: only that one is trusted afterwards.
    const third = await newIssuer();
    expect((await setUp(h, cookie, third.url)).status).toBe(200);
    expect(await refusalOf(h, await assertion(second))).toEqual(NOT_HERE);
    expect((await mcp(h, SECRET, kept.access_token)).status).toBe(401);
    await tokenOf(h, await assertion(third));
  });

  it("refuses an issuer several grants trust when no aud_tenant picks one", async () => {
    const h = harness();
    const maker = newcomer(h.login);
    const issuer = await newIssuer();
    const { cookie, grant: secret } = await allow(h, maker, issuer, SECRET);
    const { grant: other } = await allow(h, maker, issuer, OTHER);

    expect(await refusalOf(h, await assertion(issuer))).toEqual(NOT_HERE);
    // The tenant id picks one, and so does a resource of one of the repositories.
    const picked = await tokenOf(h, await assertion(issuer, { aud_tenant: secret.tenant }));
    expect(picked.resource).toBe(`${h.origin}${SECRET}`);
    const byTenant = await tokenOf(h, await assertion(issuer, { aud_tenant: other.tenant }));
    expect(byTenant.resource).toBe(`${h.origin}${OTHER}`);
    const byResource = await tokenOf(h, await assertion(issuer), {
      resource: `${h.origin}${OTHER}`,
    });
    expect(byResource.resource).toBe(`${h.origin}${OTHER}`);
    // A grant that is turned off still trusts the issuer: which grant is meant is no clearer.
    await turn(h, cookie, other.id, false);
    expect(await refusalOf(h, await assertion(issuer))).toEqual(NOT_HERE);
    // And the one it picks is off.
    expect(await refusalOf(h, await assertion(issuer, { aud_tenant: other.tenant }))).toEqual({
      status: 400,
      error: "invalid_grant",
      description: "Auto-connect is turned off for this repository.",
    });
  });

  it("verifies the signature before it looks for a grant, so that each costs the same", async () => {
    const asked: string[] = [];
    const h = harness({
      fetchIssuerDocument: (url) => {
        asked.push(url.href);
        return fetchIssuerDocument(url);
      },
    });
    const issuer = await newIssuer("idp");
    const maker = newcomer(h.login);
    await allow(h, maker, issuer);
    const before = asked.length;
    // A tenant id of no grant, and a resource of a repository no grant is for: the keys are
    // read and the signature verified, as for the grant itself.
    expect(await refusalOf(h, await assertion(issuer, { aud_tenant: randomUUID() }))).toEqual(
      NOT_HERE,
    );
    expect(asked).toHaveLength(before + 2);
    expect(
      await refusalOf(h, await assertion(issuer), { resource: `${h.origin}${PUBLIC}` }),
    ).toEqual(NOT_HERE);
    // A signature by another key, for the grant's own tenant id, is the same refusal.
    const forger = await newIssuer("idp");
    const [grant] = (await listOf(h, await h.signIn(maker))).items;
    expect(
      await refusalOf(
        h,
        await assertion(
          { ...forger, url: issuer.url, kid: issuer.kid },
          { aud_tenant: grant?.tenant },
        ),
      ),
    ).toEqual(NOT_HERE);
    // An issuer no grant trusts is refused before anything of it is read.
    const stranger = await newIssuer("idp");
    expect(await refusalOf(h, await assertion(stranger))).toEqual(NOT_HERE);
    expect(asked.filter((url) => url.startsWith(stranger.url))).toEqual([]);
  });

  it("refuses an aud_tenant that names a grant which does not trust the issuer", async () => {
    const h = harness();
    const issuer = await newIssuer();
    const elsewhere = await newIssuer();
    const { grant: mine } = await allow(h, newcomer(h.login), issuer);
    const { grant: theirs } = await allow(h, newcomer(h.login), elsewhere);
    expect(await refusalOf(h, await assertion(issuer, { aud_tenant: theirs.tenant }))).toEqual(
      NOT_HERE,
    );
    expect(await refusalOf(h, await assertion(issuer, { aud_tenant: randomUUID() }))).toEqual(
      NOT_HERE,
    );
    await tokenOf(h, await assertion(issuer, { aud_tenant: mine.tenant }));
  });

  it("refuses an assertion presented a second time", async () => {
    const h = harness();
    const issuer = await newIssuer();
    await allow(h, newcomer(h.login), issuer);
    const once = await assertion(issuer);
    await tokenOf(h, once);
    expect(await refusalOf(h, once)).toEqual({
      status: 400,
      error: "invalid_grant",
      description: "The assertion was presented before: an assertion is taken once.",
    });
    // Asking for another resource with it changes nothing.
    expect((await refusalOf(h, once, { resource: `${h.origin}${SECRET}@main` })).error).toBe(
      "invalid_grant",
    );
  });

  it("refuses an audience that is not this deployment's issuer", async () => {
    const h = harness();
    const issuer = await newIssuer();
    await allow(h, newcomer(h.login), issuer);
    for (const aud of [
      SIGN_IN_URL,
      `${AUDIENCE}/`,
      `${h.origin}${SECRET}`,
      "https://elsewhere.example/oauth",
      [AUDIENCE, "https://elsewhere.example/oauth"],
    ]) {
      expect(await refusalOf(h, await assertion(issuer, { aud })), JSON.stringify(aud)).toEqual({
        status: 400,
        error: "invalid_grant",
        description: `The assertion's aud must be ${AUDIENCE}.`,
      });
    }
  });

  it("refuses a resource that is not one of this deployment's addresses of the repository", async () => {
    const h = harness();
    const issuer = await newIssuer();
    // Its maker can open the other private repository as well: the grant is for one.
    const { grant } = await allow(h, newcomer(h.login), issuer);
    for (const resource of [
      "https://elsewhere.example/gh/acme/secret-skills",
      `${h.origin}/api/v1/mounts${SECRET}`,
    ]) {
      const refused = await refusalOf(h, await assertion(issuer), { resource });
      expect(refused.status, resource).toBe(400);
      expect(refused.error, resource).toBe("invalid_target");
    }
    // An address of another repository picks the grant of that repository, and there is none;
    // once the tenant id has picked this grant, the address is not one it is for.
    for (const resource of [`${h.origin}${OTHER}`, `${h.origin}${PUBLIC}`]) {
      expect(await refusalOf(h, await assertion(issuer), { resource }), resource).toEqual(NOT_HERE);
      const picked = await refusalOf(h, await assertion(issuer, { aud_tenant: grant.tenant }), {
        resource,
      });
      expect(picked.status, resource).toBe(400);
      expect(picked.error, resource).toBe("invalid_target");
    }
    // The resource the assertion names binds it: to another server, or to another address.
    for (const [claim, fields] of [
      ["https://elsewhere.example/mcp", {}],
      [`${h.origin}${OTHER}`, {}],
      [`${h.origin}${SECRET}@main`, { resource: `${h.origin}${SECRET}` }],
    ] as const) {
      const refused = await refusalOf(h, await assertion(issuer, { resource: claim }), fields);
      expect(refused.error, claim).toBe("invalid_target");
    }
  });

  it("refuses what is not an assertion of the profile, for this client, now", async () => {
    const h = harness();
    const issuer = await newIssuer();
    await allow(h, newcomer(h.login), issuer);
    const seconds = Math.floor(Date.now() / 1000);
    const refusals: [string, string][] = [
      [
        await assertion(issuer, { client_id: OTHER_APP }),
        "The assertion's client_id is not the client that presents it.",
      ],
      [
        await assertion(issuer, {}, { header: { typ: "JWT" } }),
        "The assertion's typ must be oauth-id-jag+jwt.",
      ],
      [await assertion(issuer, { sub: undefined }), "The assertion names no subject."],
      [await assertion(issuer, { jti: undefined }), "The assertion has no jti."],
      [await assertion(issuer, { exp: seconds - 120 }), "The assertion has expired."],
      [await assertion(issuer, { exp: seconds + 2 * 86_400 }), "The assertion ends too far ahead."],
      [
        await assertion(issuer, { cnf: { jkt: "thumbprint" } }),
        "The assertion is bound to a key, which is not supported here.",
      ],
    ];
    for (const [signed, description] of refusals) {
      expect(await refusalOf(h, signed)).toEqual({
        status: 400,
        error: "invalid_grant",
        description,
      });
    }
    // Signed by a key the issuer does not publish: refused before anything is said of it.
    const stranger = { ...issuer, privateKey: (await generateKeyPair("ES256")).privateKey };
    expect(await refusalOf(h, await assertion(stranger))).toEqual(NOT_HERE);
    expect(await refusalOf(h, "not.a.jwt")).toEqual(NOT_HERE);
    // Presented by another client than the one it names.
    const other = await exchange(h, await assertion(issuer), { client_id: OTHER_APP });
    expect(((await other.json()) as { error: string }).error).toBe("invalid_grant");
    // No assertion at all.
    const none = await h.request("/oauth/token", form({ grant_type: JWT_BEARER, client_id: APP }));
    expect(((await none.json()) as { error: string }).error).toBe("invalid_request");
  });

  it("is refused while auto-connect is off, and before it trusts anyone", async () => {
    const h = harness();
    const issuer = await newIssuer();
    const cookie = await h.signIn(newcomer(h.login));
    const made = await grantOf(h, cookie);
    expect(made).toMatchObject({ enabled: false, issuers: [] });
    expect(await refusalOf(h, await assertion(issuer, { aud_tenant: made.tenant }))).toEqual(
      NOT_HERE,
    );
    await trust(h, cookie, made.id, issuer.url);
    expect((await refusalOf(h, await assertion(issuer))).description).toBe(
      "Auto-connect is turned off for this repository.",
    );
    await turn(h, cookie, made.id, true);
    await tokenOf(h, await assertion(issuer));
  });
});

describe("a token issued for an assertion", () => {
  it("reads its address over MCP and the REST API, and nothing else", async () => {
    const h = harness();
    const issuer = await newIssuer();
    await allow(h, newcomer(h.login), issuer);
    const { access_token } = await tokenOf(h, await assertion(issuer));
    expect((await mcp(h, SECRET, access_token)).status).toBe(200);
    const rest = await h.request(`/api/v1/mounts${SECRET}`, {
      headers: { authorization: `Bearer ${access_token}` },
    });
    expect(rest.status).toBe(200);
    // The maker's other private repository, and an address of its own repository it was not
    // issued for: a token issued at the token endpoint is good at its one address.
    for (const address of [OTHER, `${SECRET}@main`]) {
      expect((await mcp(h, address, access_token)).status, address).toBe(401);
    }
    // It is not a session of its maker's, and changes nothing of theirs.
    const pages = await h.request(AUTO_CONNECT, {
      headers: { authorization: `Bearer ${access_token}` },
    });
    expect(pages.status).toBe(401);
  });

  it("ends when auto-connect is turned off or removed", async () => {
    const h = harness();
    const issuer = await newIssuer();
    const { cookie, grant } = await allow(h, newcomer(h.login), issuer);
    const first = await tokenOf(h, await assertion(issuer));
    await turn(h, cookie, grant.id, false);
    expect((await mcp(h, SECRET, first.access_token)).status).toBe(401);
    // Turned on again, what it issued before reads again until it expires; it was not revoked
    // by being paused, only refused while it was.
    await turn(h, cookie, grant.id, true);
    expect((await mcp(h, SECRET, first.access_token)).status).toBe(200);
    const second = await tokenOf(h, await assertion(issuer));

    const removed = await own(h, cookie, "DELETE", `${AUTO_CONNECT}/${grant.id}`);
    expect(removed.status).toBe(200);
    expect((await mcp(h, SECRET, second.access_token)).status).toBe(401);
    expect(await refusalOf(h, await assertion(issuer))).toEqual(NOT_HERE);
  });

  it("reads only what the git host still shows the person who allowed it", async () => {
    const login = createFixtureLogin();
    const h = harness({ login, permissionTtlMs: 0 });
    const maker = newcomer(login, ["secret-skills"]);
    const issuer = await newIssuer();
    await allow(h, maker, issuer);
    const { access_token } = await tokenOf(h, await assertion(issuer));

    login.people[maker]?.sees.splice(0);
    const gone = await mcp(h, SECRET, access_token);
    expect(gone.status).toBe(404);
    expect(await gone.json()).toMatchObject({ error: { code: "mount.repo_not_found" } });
    // A member who comes now is told why, for whoever tests the connection to see.
    expect(await refusalOf(h, await assertion(issuer))).toEqual(NO_LONGER);
    // While the host cannot be asked there is no answer, and no token.
    login.people[maker]?.sees.push("secret-skills");
    login.unreachable(true);
    const unknown = await refusalOf(h, await assertion(issuer));
    expect(unknown).toMatchObject({ status: 503, error: "temporarily_unavailable" });
    login.unreachable(false);
    await tokenOf(h, await assertion(issuer));
    // Turning it on asks too: a grant of a repository its maker cannot open stays off.
    const cookie = await h.signIn(maker);
    const [grant] = (await listOf(h, cookie)).items;
    await turn(h, cookie, grant?.id ?? "", false);
    login.people[maker]?.sees.splice(0);
    const refused = await own(h, cookie, "PATCH", `${AUTO_CONNECT}/${grant?.id}`, {
      enabled: true,
    });
    expect(refused.status).toBe(404);
  });

  it("is lost with everything of its maker's when the git host stops vouching for them", async () => {
    const login = createFixtureLogin();
    const h = harness({ login, permissionTtlMs: 0 });
    const maker = newcomer(login);
    const issuer = await newIssuer();
    await allow(h, maker, issuer);
    const { access_token } = await tokenOf(h, await assertion(issuer));

    login.revoke(maker);
    expect((await refusalOf(h, await assertion(issuer))).error).toBe("access_denied");
    expect((await mcp(h, SECRET, access_token)).status).toBe(401);
    // Signing in again brings none of it back: it stood on the credential that was lost.
    const again = await h.signIn(maker);
    expect((await listOf(h, again)).items).toEqual([]);
    expect(await refusalOf(h, await assertion(issuer))).toEqual(NOT_HERE);
  });

  it("is not good for another repository that was given the name it was issued under", async () => {
    const login = createFixtureLogin();
    const h = harness({ login });
    const maker = newcomer(login);
    const issuer = await newIssuer();
    await allow(h, maker, issuer);
    const { access_token } = await tokenOf(h, await assertion(issuer));
    expect((await mcp(h, SECRET, access_token)).status).toBe(200);

    const { database } = testDatabase;
    const alias = { host: "gh", owner: "acme", repo: "secret-skills" } as const;
    const original = await findRepoByAlias(database, alias);
    const user = await findUserByHostAccount(database, {
      host: "gh",
      hostAccountId: login.people[maker]?.user.hostAccountId ?? "",
    });
    if (original === undefined || user === undefined) {
      throw new Error("the repository and its reader were not saved");
    }
    const other = await saveRepository(
      database,
      alias,
      { ...original.repository, hostRepoId: "434343" },
      new Date(),
    );
    await saveRepoPermission(database, { userId: user.id, repoId: other.id }, true, new Date());
    try {
      expect((await mcp(h, SECRET, access_token)).status).toBe(401);
      // Nor does the grant issue one for it: the name is not the repository it was made for.
      expect((await refusalOf(h, await assertion(issuer))).error).toBe("access_denied");
    } finally {
      await saveRepository(database, alias, original.repository, new Date());
    }
    expect((await mcp(h, SECRET, access_token)).status).toBe(200);
  });
});

describe("express setup", () => {
  it("sets auto-connect up with one approval, and the app's assertions read at once", async () => {
    const h = harness();
    const maker = newcomer(h.login);
    const cookie = await h.signIn(maker);
    const issuer = await newIssuer();

    // The consent page is told what is asked: express setup, for the repository.
    const { verifier, challenge } = pkce();
    const page = await consentPage(h, setupUrl(h, challenge), cookie);
    expect(page.pathname).toBe("/oauth/consent");
    const request = page.searchParams.get("request") ?? "";
    const shown = restAuthorizationSchema.parse(
      await (
        await h.request(`/api/v1/oauth/request?request=${encodeURIComponent(request)}`)
      ).json(),
    );
    expect(shown).toMatchObject({ address: SECRET, scope: [SETUP_SCOPE] });
    // A refusal goes back to the app too, and says who answers.
    const declined = await decide(h, cookie, request, false);
    const no = new URL(((await declined.json()) as { redirect: string }).redirect);
    expect(no.searchParams.get("error")).toBe("access_denied");
    expect(no.searchParams.get("iss")).toBe(AUDIENCE);

    const again = await consentPage(h, setupUrl(h, challenge), cookie);
    const approved = await decide(h, cookie, again.searchParams.get("request") ?? "");
    const back = new URL(((await approved.json()) as { redirect: string }).redirect);
    expect(back.searchParams.get("iss")).toBe(AUDIENCE);
    expect(back.searchParams.get("state")).toBe("opaque-value");
    const exchanged = await h.request(
      "/oauth/token",
      form({
        grant_type: "authorization_code",
        client_id: APP,
        code: back.searchParams.get("code") ?? "",
        code_verifier: verifier,
        redirect_uri: APP_CALLBACK,
        resource: `${h.origin}${SECRET}`,
      }),
    );
    expect(exchanged.status).toBe(200);
    const setup = (await exchanged.json()) as SetupToken;
    expect(setup).toMatchObject({
      token_type: "Bearer",
      expires_in: 300,
      scope: SETUP_SCOPE,
      ema_setup_endpoint: `${h.origin}${SETUP_ENDPOINT}`,
    });
    expect(setup.access_token).toMatch(/^scdn_setup_/);
    expect(setup).not.toHaveProperty("refresh_token");
    // It is good at the setup endpoint and nowhere else.
    expect((await mcp(h, SECRET, setup.access_token)).status).toBe(401);

    const put = await putIssuer(h, setup.access_token, issuer.url);
    expect(put.status).toBe(200);
    const { aud_tenant } = (await put.json()) as { aud_tenant: string };
    const [grant] = (await listOf(h, cookie)).items;
    expect(grant).toMatchObject({
      address: SECRET,
      tenant: aud_tenant,
      enabled: true,
      issuers: [{ issuer: issuer.url }],
    });
    // The connection test: the app's assertion, with the tenant id it was given.
    const issued = await tokenOf(h, await assertion(issuer, { aud_tenant }));
    expect((await mcp(h, SECRET, issued.access_token)).status).toBe(200);
    // The token is taken by being used: Claude uses it once.
    const twice = await putIssuer(h, setup.access_token, issuer.url);
    expect(twice.status).toBe(401);
    expect(twice.headers.get("www-authenticate")).toContain('error="invalid_token"');
  });

  it("replaces the issuers a grant trusts when it runs again, and keeps its tenant id", async () => {
    const h = harness();
    const maker = newcomer(h.login);
    const first = await newIssuer();
    const { cookie, grant } = await allow(h, maker, first);
    const added = await newIssuer("idp");
    await trust(h, cookie, grant.id, added.url);
    await turn(h, cookie, grant.id, false);

    // From an address under the repository: what is set up is the repository's grant.
    const replacing = await newIssuer();
    const run = await setUp(h, cookie, replacing.url, `${SECRET}@main/skills`);
    expect(run).toEqual({ status: 200, body: { aud_tenant: grant.tenant } });
    const [after] = (await listOf(h, cookie)).items;
    expect(after).toMatchObject({
      id: grant.id,
      enabled: true,
      issuers: [{ issuer: replacing.url }],
    });
    for (const replaced of [first, added]) {
      expect(await refusalOf(h, await assertion(replaced))).toEqual(NOT_HERE);
    }
    await tokenOf(h, await assertion(replacing));
  });

  it("refuses the scope when the person approving cannot open the repository", async () => {
    const h = harness();
    const outsider = newcomer(h.login, []);
    const cookie = await h.signIn(outsider);
    const page = await consentPage(h, setupUrl(h, pkce().challenge), cookie);
    const decided = await decide(h, cookie, page.searchParams.get("request") ?? "");
    expect(decided.status).toBe(403);
    expect(await decided.json()).toMatchObject({ error: { code: "oauth.not_visible" } });

    // One who could when they approved, and cannot by the time the issuer arrives.
    const login = createFixtureLogin();
    const strict = harness({ login, permissionTtlMs: 0 });
    const maker = newcomer(login, ["secret-skills"]);
    const theirs = await strict.signIn(maker);
    const { access_token } = await setupToken(strict, theirs);
    login.people[maker]?.sees.splice(0);
    const put = await putIssuer(strict, access_token, (await newIssuer()).url);
    expect(put.status).toBe(403);
    expect(await put.json()).toMatchObject({ error: "access_denied" });
    expect((await listOf(strict, theirs)).items).toEqual([]);
  });

  it("refuses the scope for another client, and for a redirect URI that does not match in full", async () => {
    const h = harness();
    const cookie = await h.signIn(newcomer(h.login));
    const { challenge } = pkce();
    const asked: Record<string, string>[] = [
      { client_id: OTHER_APP, redirect_uri: OTHER_APP_CALLBACK },
      { redirect_uri: APP_OTHER_CALLBACK },
    ];
    for (const parameters of asked) {
      const page = await consentPage(h, setupUrl(h, challenge, parameters), cookie);
      expect(`${page.pathname}${page.search}`, JSON.stringify(parameters)).toBe(
        "/oauth/consent?error=invalid_scope",
      );
    }
    // A client that registered itself is another client too, whatever it calls itself.
    const registered = await h.request("/oauth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ client_name: "Claude", redirect_uris: [APP_CALLBACK] }),
    });
    const { client_id } = (await registered.json()) as { client_id: string };
    const page = await consentPage(h, setupUrl(h, challenge, { client_id }), cookie);
    expect(page.searchParams.get("error")).toBe("invalid_scope");
  });

  it("refuses the scope in an ordinary sign-in, and an ordinary sign-in's token at the setup endpoint", async () => {
    const h = harness();
    const cookie = await h.signIn(newcomer(h.login));
    const { verifier, challenge } = pkce();
    // Asked for with reading, the scope is refused: express setup asks for it alone.
    for (const scope of [`read ${SETUP_SCOPE}`, `${SETUP_SCOPE} ${SETUP_SCOPE} other`]) {
      const page = await consentPage(h, setupUrl(h, challenge, { scope }), cookie);
      expect(page.searchParams.get("error"), scope).toBe("invalid_scope");
    }
    // An ordinary sign-in of the same app: its token reads, and sets nothing up.
    const page = await consentPage(h, setupUrl(h, challenge, { scope: "read" }), cookie);
    const decided = await decide(h, cookie, page.searchParams.get("request") ?? "");
    const back = new URL(((await decided.json()) as { redirect: string }).redirect);
    expect(back.searchParams.get("iss")).toBe(AUDIENCE);
    const exchanged = await h.request(
      "/oauth/token",
      form({
        grant_type: "authorization_code",
        client_id: APP,
        code: back.searchParams.get("code") ?? "",
        code_verifier: verifier,
        redirect_uri: APP_CALLBACK,
        resource: `${h.origin}${SECRET}`,
      }),
    );
    const ordinary = (await exchanged.json()) as Record<string, string>;
    expect(ordinary).toMatchObject({ scope: "read" });
    expect(ordinary).not.toHaveProperty("ema_setup_endpoint");
    for (const token of [ordinary.access_token ?? "", ordinary.refresh_token ?? ""]) {
      const put = await putIssuer(h, token, (await newIssuer()).url);
      expect(put.status).toBe(401);
      expect(await put.json()).toMatchObject({ error: "invalid_token" });
    }
    expect((await listOf(h, cookie)).items).toEqual([]);
  });

  it("refuses an issuer another person's grant of the repository trusts", async () => {
    const h = harness();
    const issuer = await newIssuer();
    await allow(h, newcomer(h.login), issuer);
    const second = newcomer(h.login);
    const cookie = await h.signIn(second);
    expect(await setUp(h, cookie, issuer.url)).toEqual({
      status: 409,
      body: {
        error: "issuer_in_use",
        error_description: "Another person's auto-connect for this repository trusts this issuer.",
      },
    });
    expect((await listOf(h, cookie)).items).toEqual([]);
    // On the pages as well.
    const made = await grantOf(h, cookie);
    const refused = await own(h, cookie, "POST", `${AUTO_CONNECT}/${made.id}/issuers`, {
      issuer: issuer.url,
    });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: { code: "auto_connect.issuer_in_use" } });
    // The same person's grant of another repository may trust it.
    const firstOther = await newIssuer();
    const maker = newcomer(h.login);
    await allow(h, maker, firstOther, SECRET);
    await allow(h, maker, firstOther, OTHER);
  });

  it("refuses an issuer that is not one of the app's issuer URLs, and changes nothing", async () => {
    const h = harness();
    const maker = newcomer(h.login);
    const trusted = await newIssuer();
    const { cookie, grant } = await allow(h, maker, trusted);
    const idp = await newIssuer("idp");
    const lookalike = `https://identity.anthropic.com.idp.example/issuers/${randomBytes(4).toString("hex")}`;
    sameKeyAt(trusted, lookalike);
    for (const issuer of [
      idp.url,
      lookalike,
      `${trusted.url}/more`,
      trusted.url.replace("https://", "http://"),
      `${trusted.url}?x=1`,
      "https://identity.anthropic.com/issuers/",
      "https://identity.anthropic.com/other/abc",
      42,
    ]) {
      const run = await setUp(h, cookie, issuer as string);
      expect(run.status, String(issuer)).toBe(400);
      expect(run.body.error, String(issuer)).toBe("invalid_request");
    }
    // An app issuer whose documents cannot be read is refused as well.
    const unpublished = `https://identity.anthropic.com/issuers/${randomBytes(6).toString("hex")}`;
    const unreadable = await setUp(h, cookie, unpublished);
    expect(unreadable.status).toBe(400);
    expect(unreadable.body.error_description).toMatch(/^The issuer cannot be used: /);
    const [after] = (await listOf(h, cookie)).items;
    expect(after).toMatchObject({
      id: grant.id,
      enabled: true,
      issuers: [{ issuer: trusted.url }],
    });
  });

  it("is refused for a public repository, and once its token has expired", async () => {
    const clock = movableClock();
    const h = harness({ clock });
    const cookie = await h.signIn(newcomer(h.login));
    const page = await consentPage(
      h,
      setupUrl(h, pkce().challenge, { resource: `${h.origin}${PUBLIC}` }),
      cookie,
    );
    const decided = await decide(h, cookie, page.searchParams.get("request") ?? "");
    expect(decided.status).toBe(400);
    expect(await decided.json()).toMatchObject({ error: { code: "oauth.public_repository" } });

    const { access_token } = await setupToken(h, cookie);
    clock.advance(5 * 60_000 + 1_000);
    const late = await putIssuer(h, access_token, (await newIssuer()).url);
    expect(late.status).toBe(401);
    // Without a token, or without an issuer.
    const bare = await h.request(SETUP_ENDPOINT, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ema_issuer: (await newIssuer()).url }),
    });
    expect(bare.status).toBe(401);
    const fresh = await setupToken(h, cookie);
    const empty = await h.request(SETUP_ENDPOINT, {
      method: "PUT",
      headers: {
        authorization: `Bearer ${fresh.access_token}`,
        "content-type": "application/json",
      },
      body: "{}",
    });
    expect(empty.status).toBe(400);
    expect(await empty.json()).toMatchObject({ error: "invalid_request" });
  });
});

describe("auto-connect on a person's own pages", () => {
  it("makes, lists, changes and removes a grant, only from the deployment's pages", async () => {
    const h = harness();
    const cookie = await h.signIn(newcomer(h.login));
    // Not signed in, and from another origin.
    expect((await h.request(AUTO_CONNECT)).status).toBe(401);
    const foreign = await h.request(AUTO_CONNECT, {
      method: "POST",
      headers: { cookie, origin: "https://elsewhere.example", "content-type": "application/json" },
      body: JSON.stringify({ address: SECRET }),
    });
    expect(foreign.status).toBe(403);

    const empty = await listOf(h, cookie);
    expect(empty).toEqual({
      items: [],
      limit: MAX_AUTO_CONNECT_GRANTS_PER_USER,
      issuerLimit: MAX_ISSUERS_PER_AUTO_CONNECT_GRANT,
    });
    const made = await grantOf(h, cookie, "/gh/Acme/Secret-Skills");
    expect(made).toMatchObject({ address: SECRET, enabled: false, issuers: [], lastUsedAt: null });
    expect(made.tenant).toMatch(/^[0-9a-f-]{36}$/);
    // Asked again, the same grant.
    const same = await own(h, cookie, "POST", AUTO_CONNECT, { address: SECRET });
    expect(same.status).toBe(200);
    expect(restAutoConnectItemSchema.parse(await same.json()).item.id).toBe(made.id);
    expect((await listOf(h, cookie)).items.map((item) => item.id)).toEqual([made.id]);

    // Another person sees none of it, and changes none of it.
    const other = await h.signIn(newcomer(h.login));
    expect((await listOf(h, other)).items).toEqual([]);
    for (const [method, path, body] of [
      ["PATCH", `${AUTO_CONNECT}/${made.id}`, { enabled: true }],
      ["DELETE", `${AUTO_CONNECT}/${made.id}`, undefined],
      ["POST", `${AUTO_CONNECT}/${made.id}/issuers`, { issuer: "https://idp.example/x" }],
      ["PATCH", `${AUTO_CONNECT}/not-an-id`, { enabled: true }],
    ] as const) {
      const response = await own(h, other, method, path, body);
      expect(response.status, `${method} ${path}`).toBe(404);
      expect(await response.json()).toMatchObject({ error: { code: "auto_connect.not_found" } });
    }

    const bad = await own(h, cookie, "PATCH", `${AUTO_CONNECT}/${made.id}`, { enabled: "yes" });
    expect(bad.status).toBe(400);
    expect((await turn(h, cookie, made.id, true)).enabled).toBe(true);
    expect((await turn(h, cookie, made.id, false)).enabled).toBe(false);
    const removed = await own(h, cookie, "DELETE", `${AUTO_CONNECT}/${made.id}`);
    expect(await removed.json()).toEqual({ id: made.id, removed: true });
    expect((await own(h, cookie, "DELETE", `${AUTO_CONNECT}/${made.id}`)).status).toBe(404);
    expect((await listOf(h, cookie)).items).toEqual([]);
  });

  it("is made for a private repository the person administers, named alone", async () => {
    const h = harness();
    const cookie = await h.signIn(newcomer(h.login, ["secret-skills"]));
    for (const [address, status, code] of [
      [`${SECRET}@main`, 400, "auto_connect.not_a_repository"],
      [`${SECRET}/skills`, 400, "auto_connect.not_a_repository"],
      [PUBLIC, 400, "auto_connect.public_repository"],
      [OTHER, 404, "mount.repo_not_found"],
      ["/gh/acme/no-such-repository", 404, "mount.repo_not_found"],
      ["not an address", 400, "auto_connect.invalid"],
      ["/local/pack", 400, "auto_connect.invalid"],
    ] as const) {
      const response = await own(h, cookie, "POST", AUTO_CONNECT, { address });
      expect(response.status, address).toBe(status);
      expect(await response.json(), address).toMatchObject({ error: { code } });
    }
    expect((await listOf(h, cookie)).items).toEqual([]);
  });

  it("trusts issuers whose documents can be read, up to its bound", async () => {
    const h = harness();
    const cookie = await h.signIn(newcomer(h.login));
    const made = await grantOf(h, cookie);
    const issuer = await newIssuer("idp");
    await trust(h, cookie, made.id, ` ${issuer.url} `);
    // Again, the same issuer: nothing changes.
    const again = await own(h, cookie, "POST", `${AUTO_CONNECT}/${made.id}/issuers`, {
      issuer: issuer.url,
    });
    expect(again.status).toBe(200);
    expect(restAutoConnectItemSchema.parse(await again.json()).item.issuers).toHaveLength(1);

    for (const [value, code] of [
      ["http://idp.example/oauth2/x", "auto_connect.invalid_issuer"],
      ["https://idp.example/oauth2/x?tenant=1", "auto_connect.invalid_issuer"],
      ["https://idp.example:8443/oauth2/x", "auto_connect.invalid_issuer"],
      ["https://idp.example/oauth2/unpublished", "auto_connect.issuer_unreadable"],
      [42, "auto_connect.invalid_issuer"],
    ] as const) {
      const response = await own(h, cookie, "POST", `${AUTO_CONNECT}/${made.id}/issuers`, {
        issuer: value,
      });
      expect(response.status, String(value)).toBe(400);
      expect(await response.json(), String(value)).toMatchObject({ error: { code } });
    }
    // A discovery document that names another issuer is no document of this one.
    const liar = await newIssuer("idp");
    published.set(`${liar.url}/.well-known/openid-configuration`, {
      issuer: "https://idp.example/oauth2/someone-else",
      jwks_uri: "https://keys.example/liar.json",
    });
    const lied = await own(h, cookie, "POST", `${AUTO_CONNECT}/${made.id}/issuers`, {
      issuer: liar.url,
    });
    expect(await lied.json()).toMatchObject({ error: { code: "auto_connect.issuer_unreadable" } });

    for (let count = 1; count < MAX_ISSUERS_PER_AUTO_CONNECT_GRANT; count += 1) {
      await trust(h, cookie, made.id, (await newIssuer()).url);
    }
    const over = await own(h, cookie, "POST", `${AUTO_CONNECT}/${made.id}/issuers`, {
      issuer: (await newIssuer()).url,
    });
    expect(over.status).toBe(409);
    expect(await over.json()).toMatchObject({ error: { code: "auto_connect.issuer_limit" } });

    // Removed, one at a time; one it does not trust is not found.
    const [first] = (await listOf(h, cookie)).items[0]?.issuers ?? [];
    const path = `${AUTO_CONNECT}/${made.id}/issuers/${first?.id}`;
    const removed = await own(h, cookie, "DELETE", path);
    expect(removed.status).toBe(200);
    expect(restAutoConnectItemSchema.parse(await removed.json()).item.issuers).toHaveLength(
      MAX_ISSUERS_PER_AUTO_CONNECT_GRANT - 1,
    );
    const twice = await own(h, cookie, "DELETE", path);
    expect(twice.status).toBe(404);
    expect(await twice.json()).toMatchObject({ error: { code: "auto_connect.issuer_not_found" } });
  });

  it("reads nothing of an issuer it would refuse anyway", async () => {
    const asked: string[] = [];
    const h = harness({
      fetchIssuerDocument: (url) => {
        asked.push(url.href);
        return fetchIssuerDocument(url);
      },
    });
    const maker = newcomer(h.login, ["secret-skills"]);
    const cookie = await h.signIn(maker);
    const made = await grantOf(h, cookie);
    const issuer = await newIssuer();
    await trust(h, cookie, made.id, issuer.url);
    expect(asked).toHaveLength(2);
    const add = (who: string, grantId: string, url: string) =>
      own(h, who, "POST", `${AUTO_CONNECT}/${grantId}/issuers`, { issuer: url });

    // Trusted already.
    expect((await add(cookie, made.id, issuer.url)).status).toBe(200);
    // Trusted by another administrator's grant of the repository, here and by express setup.
    const colleague = await h.signIn(newcomer(h.login, ["secret-skills"]));
    const theirs = await grantOf(h, colleague);
    expect((await add(colleague, theirs.id, issuer.url)).status).toBe(409);
    expect((await setUp(h, colleague, issuer.url)).status).toBe(409);
    // At the bound.
    for (let count = 1; count < MAX_ISSUERS_PER_AUTO_CONNECT_GRANT; count += 1) {
      await trust(h, cookie, made.id, (await newIssuer()).url);
    }
    const fetched = asked.length;
    expect((await add(cookie, made.id, (await newIssuer()).url)).status).toBe(409);
    expect(asked).toHaveLength(fetched);
    expect(asked.filter((url) => url.startsWith(issuer.url))).toHaveLength(1);
  });

  it("asks the git host before an issuer is trusted, as before a grant is turned on", async () => {
    const login = createFixtureLogin();
    const h = harness({ login, permissionTtlMs: 0 });
    const maker = newcomer(login, ["secret-skills"]);
    const cookie = await h.signIn(maker);
    const made = await grantOf(h, cookie);
    login.people[maker]?.sees.splice(0);
    const refused = await own(h, cookie, "POST", `${AUTO_CONNECT}/${made.id}/issuers`, {
      issuer: (await newIssuer()).url,
    });
    expect(refused.status).toBe(404);
    expect(await refused.json()).toMatchObject({ error: { code: "mount.repo_not_found" } });
    // Turning it off needs nothing of the host, and removing it neither.
    expect((await turn(h, cookie, made.id, false)).enabled).toBe(false);
    expect((await own(h, cookie, "DELETE", `${AUTO_CONNECT}/${made.id}`)).status).toBe(200);
  });
});

describe("only an administrator of the repository", () => {
  it("makes a grant, turns it on and adds its issuers", async () => {
    const h = harness();
    const reader = newcomer(h.login, ["secret-skills"], []);
    const cookie = await h.signIn(reader);
    const refused = await own(h, cookie, "POST", AUTO_CONNECT, { address: SECRET });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({
      error: { code: "auto_connect.not_administrator" },
    });
    expect((await listOf(h, cookie)).items).toEqual([]);

    // One who administered the repository when they made the grant, and no longer does.
    const maker = newcomer(h.login, ["secret-skills"]);
    const theirs = await h.signIn(maker);
    const grant = await grantOf(h, theirs);
    h.login.people[maker]?.administers?.splice(0);
    const asked: [string, string, unknown][] = [
      ["POST", `${AUTO_CONNECT}/${grant.id}/issuers`, { issuer: (await newIssuer()).url }],
      ["PATCH", `${AUTO_CONNECT}/${grant.id}`, { enabled: true }],
    ];
    for (const [method, path, body] of asked) {
      const response = await own(h, theirs, method, path, body);
      expect(response.status, path).toBe(403);
      expect(await response.json(), path).toMatchObject({
        error: { code: "auto_connect.not_administrator" },
      });
    }
    // Turning it off and removing it take nothing from anyone, and need nothing of the host.
    expect((await turn(h, theirs, grant.id, false)).enabled).toBe(false);
    expect((await own(h, theirs, "DELETE", `${AUTO_CONNECT}/${grant.id}`)).status).toBe(200);
  });

  it("approves express setup, and is who the setup endpoint sets it up for", async () => {
    const h = harness();
    const reader = newcomer(h.login, ["secret-skills"], []);
    const cookie = await h.signIn(reader);
    const page = await consentPage(h, setupUrl(h, pkce().challenge), cookie);
    const decided = await decide(h, cookie, page.searchParams.get("request") ?? "");
    expect(decided.status).toBe(403);
    expect(await decided.json()).toMatchObject({ error: { code: "oauth.not_administrator" } });
    expect((await listOf(h, cookie)).items).toEqual([]);

    // One who administered it when they approved, and no longer does when the issuer arrives.
    const maker = newcomer(h.login, ["secret-skills"]);
    const theirs = await h.signIn(maker);
    const { access_token } = await setupToken(h, theirs);
    h.login.people[maker]?.administers?.splice(0);
    const put = await putIssuer(h, access_token, (await newIssuer()).url);
    expect(put.status).toBe(403);
    expect(await put.json()).toMatchObject({ error: "access_denied" });
    expect((await listOf(h, theirs)).items).toEqual([]);
  });

  it("is what the maker of an assertion's grant still is, asked of the host once", async () => {
    const h = harness();
    const maker = newcomer(h.login, ["secret-skills"]);
    const issuer = await newIssuer();
    await allow(h, maker, issuer);
    await tokenOf(h, await assertion(issuer));
    const before = { ...h.login.calls };
    await tokenOf(h, await assertion(issuer));
    expect(h.login.calls.repositoryPermission - before.repositoryPermission).toBe(1);
    expect(h.login.calls.visibleRepository - before.visibleRepository).toBe(0);

    // Still reading it, and no longer administering it: refused as one who cannot open it is.
    h.login.people[maker]?.administers?.splice(0);
    expect(await refusalOf(h, await assertion(issuer))).toEqual(NO_LONGER);
    h.login.people[maker]?.administers?.push("secret-skills");
    await tokenOf(h, await assertion(issuer));
  });

  it("is nobody where the git host does not say who administers a repository", async () => {
    const login = createFixtureLogin();
    const h = harness({ login });
    const maker = newcomer(login);
    const issuer = await newIssuer();
    const { cookie } = await allow(h, maker, issuer);
    await tokenOf(h, await assertion(issuer));

    delete login.repositoryPermission;
    expect(await refusalOf(h, await assertion(issuer))).toEqual(NO_LONGER);
    const refused = await own(h, cookie, "POST", AUTO_CONNECT, { address: OTHER });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({
      error: { code: "auto_connect.not_administrator" },
    });
    const page = await consentPage(h, setupUrl(h, pkce().challenge), cookie);
    const decided = await decide(h, cookie, page.searchParams.get("request") ?? "");
    expect(decided.status).toBe(403);
    expect(await decided.json()).toMatchObject({ error: { code: "oauth.not_administrator" } });
  });
});

describe("a tenant of an issuer", () => {
  it("is stored with the issuer, and an assertion must name it", async () => {
    const h = harness();
    const cookie = await h.signIn(newcomer(h.login, ["secret-skills"]));
    const made = await grantOf(h, cookie);
    const issuer = await newIssuer("idp");
    const added = await own(h, cookie, "POST", `${AUTO_CONNECT}/${made.id}/issuers`, {
      issuer: issuer.url,
      tenant: " tenant-a ",
    });
    expect(added.status).toBe(201);
    expect(restAutoConnectItemSchema.parse(await added.json()).item.issuers).toMatchObject([
      { issuer: issuer.url, tenant: "tenant-a" },
    ]);
    // Added again with another tenant, it keeps the one it has: removed and added, it changes.
    const again = await own(h, cookie, "POST", `${AUTO_CONNECT}/${made.id}/issuers`, {
      issuer: issuer.url,
      tenant: "tenant-b",
    });
    expect(again.status).toBe(200);
    expect(restAutoConnectItemSchema.parse(await again.json()).item.issuers).toMatchObject([
      { tenant: "tenant-a" },
    ]);
    await turn(h, cookie, made.id, true);

    await tokenOf(h, await assertion(issuer, { tenant: "tenant-a" }));
    for (const claims of [{ tenant: "tenant-b" }, { tenant: "TENANT-A" }, {}]) {
      expect(await refusalOf(h, await assertion(issuer, claims)), JSON.stringify(claims)).toEqual({
        status: 400,
        error: "invalid_grant",
        description: "The assertion is not for the tenant of its issuer that auto-connect trusts.",
      });
    }
    expect(await refusalOf(h, await assertion(issuer, { tenant: 7 }))).toEqual({
      status: 400,
      error: "invalid_grant",
      description: "The assertion's tenant claim is malformed.",
    });
  });

  it("is named by no assertion of an issuer trusted without one, but the app's own", async () => {
    const h = harness();
    const cookie = await h.signIn(newcomer(h.login));
    const made = await grantOf(h, cookie);
    const provider = await newIssuer("idp");
    const app = await newIssuer("app");
    const trusted = await trust(h, cookie, made.id, provider.url);
    expect(trusted.issuers).toMatchObject([{ issuer: provider.url, tenant: null }]);
    await trust(h, cookie, made.id, app.url);
    await turn(h, cookie, made.id, true);

    await tokenOf(h, await assertion(provider));
    // An issuer several tenants share would let every one of them in.
    expect(await refusalOf(h, await assertion(provider, { tenant: "tenant-a" }))).toEqual({
      status: 400,
      error: "invalid_grant",
      description:
        "The assertion names a tenant of its issuer, and auto-connect trusts the issuer for none.",
    });
    // An issuer URL of the app is one organization's alone.
    await tokenOf(h, await assertion(app, { tenant: "tenant-a" }));
  });

  it("is a short string without spaces", async () => {
    const h = harness();
    const cookie = await h.signIn(newcomer(h.login));
    const made = await grantOf(h, cookie);
    const issuer = await newIssuer("idp");
    for (const tenant of ["two words", "x".repeat(257), 42, ["tenant-a"]]) {
      const response = await own(h, cookie, "POST", `${AUTO_CONNECT}/${made.id}/issuers`, {
        issuer: issuer.url,
        tenant,
      });
      expect(response.status, String(tenant)).toBe(400);
      expect(await response.json(), String(tenant)).toMatchObject({
        error: { code: "auto_connect.invalid_tenant" },
      });
    }
    // An empty one is none.
    const none = await own(h, cookie, "POST", `${AUTO_CONNECT}/${made.id}/issuers`, {
      issuer: issuer.url,
      tenant: "  ",
    });
    expect(none.status).toBe(201);
    expect(restAutoConnectItemSchema.parse(await none.json()).item.issuers).toMatchObject([
      { tenant: null },
    ]);
  });
});
