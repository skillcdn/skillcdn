import { generateKeyPairSync } from "node:crypto";
import { exportJWK, generateKeyPair, type JWK, type JWTPayload, SignJWT } from "jose";
import { pino } from "pino";
import { beforeAll, describe, expect, it } from "vitest";
import type { FetchedDocument } from "./document-fetch.js";
import {
  AssertionError,
  assertionKey,
  ID_JAG_TYPE,
  IssuerDocumentError,
  IssuerKeys,
  issuerProblem,
  readUnverified,
  verifyAssertion,
} from "./identity-assertions.js";

// Assertions are signed here with keys made for the test, and the issuer's documents are served
// by a fetch that never leaves the process.

const ISSUER = "https://identity.example/issuers/acme";
const JWKS_URI = "https://keys.example/acme/jwks.json";
const AUDIENCE = "https://skillcdn.test/oauth";
const CLIENT = "https://app.example/client.json";
const NOW = new Date("2026-12-08T12:00:00Z");
const SECONDS = Math.floor(NOW.getTime() / 1000);

interface Signer {
  readonly privateKey: Parameters<SignJWT["sign"]>[0];
  readonly jwk: JWK;
}

async function signer(alg: "ES256" | "RS256", kid: string | undefined): Promise<Signer> {
  const { privateKey, publicKey } = await generateKeyPair(alg, { extractable: true });
  const jwk = { ...(await exportJWK(publicKey)), alg, use: "sig" };
  return { privateKey, jwk: kid === undefined ? jwk : { ...jwk, kid } };
}

let es256: Signer;
let rs256: Signer;
let stranger: Signer;

beforeAll(async () => {
  es256 = await signer("ES256", "key-1");
  rs256 = await signer("RS256", "key-2");
  stranger = await signer("ES256", "key-1");
});

function claims(overrides: Record<string, unknown> = {}): JWTPayload {
  return {
    iss: ISSUER,
    sub: "member-1",
    aud: AUDIENCE,
    client_id: CLIENT,
    iat: SECONDS - 5,
    exp: SECONDS + 45,
    jti: "assertion-1",
    ...overrides,
  };
}

async function sign(
  payload: JWTPayload,
  options: {
    readonly by?: Signer;
    readonly alg?: string;
    readonly header?: Record<string, unknown>;
  } = {},
): Promise<string> {
  const by = options.by ?? es256;
  const alg = options.alg ?? by.jwk.alg ?? "ES256";
  return new SignJWT(payload)
    .setProtectedHeader({
      alg,
      typ: ID_JAG_TYPE,
      ...(by.jwk.kid === undefined ? {} : { kid: by.jwk.kid }),
      ...options.header,
    })
    .sign(by.privateKey);
}

/** An issuer's documents, as a fetch that counts what it is asked. */
function documents(
  initial: {
    readonly discovery?: unknown;
    readonly keys?: readonly JWK[];
    readonly maxAgeMs?: number;
  } = {},
) {
  const state = {
    discovery: initial.discovery ?? { issuer: ISSUER, jwks_uri: JWKS_URI },
    keys: initial.keys ?? ([] as readonly JWK[]),
    maxAgeMs: initial.maxAgeMs,
    fetched: [] as string[],
    fail: false,
  };
  const fetchDocument = async (url: URL): Promise<FetchedDocument> => {
    state.fetched.push(url.href);
    if (state.fail) {
      throw new Error("unreachable");
    }
    if (url.href === `${ISSUER}/.well-known/openid-configuration`) {
      return { body: state.discovery, maxAgeMs: state.maxAgeMs };
    }
    if (url.href === JWKS_URI) {
      return { body: { keys: state.keys }, maxAgeMs: state.maxAgeMs };
    }
    throw new Error(`nothing at ${url.href}`);
  };
  return { state, fetchDocument };
}

function keysWith(
  fetchDocument: (url: URL) => Promise<FetchedDocument>,
  clock = { now: () => NOW },
) {
  return new IssuerKeys({ fetchDocument, clock, logger: pino({ level: "silent" }) });
}

const expected = { issuer: ISSUER, audience: AUDIENCE, clientId: CLIENT, now: NOW };

async function refusal(promise: Promise<unknown>): Promise<AssertionError> {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(AssertionError);
  return error as AssertionError;
}

describe("issuers", () => {
  it.each([
    ["https://identity.example/issuers/acme", true],
    ["https://idp.example", true],
    ["https://idp.example/oauth2/default/", true],
    ["http://idp.example", false],
    ["https://idp.example:8443", false],
    ["https://user@idp.example", false],
    ["https://idp.example/?tenant=a", false],
    ["https://idp.example/#a", false],
    ["https://idp.example/a b", false],
    ["ftp://idp.example", false],
    ["not a url", false],
    ["", false],
    [`https://idp.example/${"a".repeat(600)}`, false],
  ])("%s is one that can be trusted: %s", (issuer, ok) => {
    expect(issuerProblem(issuer) === undefined).toBe(ok);
  });
});

describe("reading an assertion before it is verified", () => {
  it("says whose it claims to be, and the tenant it names", async () => {
    expect(readUnverified(await sign(claims({ aud_tenant: "tenant-1" })))).toEqual({
      issuer: ISSUER,
      tenant: "tenant-1",
    });
    expect(readUnverified(await sign(claims()))).toEqual({ issuer: ISSUER, tenant: undefined });
  });

  it.each(["", "a.b.c", "not a jwt", "eyJhbGciOiJub25lIn0..", `${"a".repeat(20_000)}.b.c`])(
    "reads nothing from %j",
    (assertion) => {
      expect(readUnverified(assertion)).toBeUndefined();
    },
  );

  it("reads nothing from one without a string issuer or with a tenant that is not a string", async () => {
    expect(readUnverified(await sign(claims({ iss: 7 })))).toBeUndefined();
    expect(readUnverified(await sign(claims({ iss: undefined })))).toBeUndefined();
    expect(readUnverified(await sign(claims({ aud_tenant: ["a"] })))).toBeUndefined();
  });
});

describe("verifying an assertion", () => {
  it("takes one signed with a key of the issuer, ES256 or RS256", async () => {
    const { fetchDocument, state } = documents({ keys: [es256.jwk, rs256.jwk] });
    const keys = keysWith(fetchDocument);
    const verified = await verifyAssertion(await sign(claims()), keys, expected);
    expect(verified).toEqual({
      issuer: ISSUER,
      subject: "member-1",
      jti: "assertion-1",
      expiresAt: new Date((SECONDS + 45) * 1000),
      resources: undefined,
    });
    await verifyAssertion(await sign(claims({ jti: "2" }), { by: rs256 }), keys, expected);
    // The documents were read once, the discovery document first.
    expect(state.fetched).toEqual([`${ISSUER}/.well-known/openid-configuration`, JWKS_URI]);
  });

  it("reads the resources an assertion names, one or several", async () => {
    const keys = keysWith(documents({ keys: [es256.jwk] }).fetchDocument);
    const one = await verifyAssertion(
      await sign(claims({ resource: "https://skillcdn.test/gh/acme/skills" })),
      keys,
      expected,
    );
    expect(one.resources).toEqual(["https://skillcdn.test/gh/acme/skills"]);
    const two = await verifyAssertion(
      await sign(claims({ resource: ["https://a.test/x", "https://b.test/y"] })),
      keys,
      expected,
    );
    expect(two.resources).toEqual(["https://a.test/x", "https://b.test/y"]);
    for (const resource of [[], [7], "", Array.from({ length: 20 }, (_, i) => `https://a/${i}`)]) {
      const error = await refusal(
        verifyAssertion(await sign(claims({ resource })), keys, expected),
      );
      expect(error.message).toMatch(/resource/);
    }
  });

  it("checks the issuer exactly, before fetching any key", async () => {
    const { fetchDocument, state } = documents({ keys: [es256.jwk] });
    const keys = keysWith(fetchDocument);
    for (const iss of [
      "https://identity.example/issuers/acme-other",
      "https://identity.example/issuers",
      "https://identity.example/issuers/acme/",
      "https://IDENTITY.example/issuers/acme",
      "https://identity.example",
    ]) {
      const error = await refusal(verifyAssertion(await sign(claims({ iss })), keys, expected));
      expect(error.verified).toBe(false);
    }
    expect(state.fetched).toEqual([]);
  });

  it("refuses an issuer whose discovery document names another issuer, or no https key set", async () => {
    for (const discovery of [
      { issuer: `${ISSUER}/`, jwks_uri: JWKS_URI },
      { issuer: "https://identity.example", jwks_uri: JWKS_URI },
      { jwks_uri: JWKS_URI },
      { issuer: ISSUER, jwks_uri: "http://keys.example/acme/jwks.json" },
      { issuer: ISSUER },
      [ISSUER],
    ]) {
      const keys = keysWith(documents({ discovery, keys: [es256.jwk] }).fetchDocument);
      const error = await refusal(verifyAssertion(await sign(claims()), keys, expected));
      expect(error.verified).toBe(false);
    }
  });

  it("refuses a signature by any key the issuer does not publish", async () => {
    const keys = keysWith(documents({ keys: [es256.jwk] }).fetchDocument);
    const error = await refusal(
      verifyAssertion(await sign(claims(), { by: stranger }), keys, expected),
    );
    expect(error.verified).toBe(false);
  });

  it("ignores a key or a key URL the assertion names itself", async () => {
    const keys = keysWith(documents({ keys: [es256.jwk] }).fetchDocument);
    for (const header of [
      { jwk: stranger.jwk },
      { jku: "https://attacker.example/jwks.json" },
      { x5u: "https://attacker.example/cert.pem" },
    ]) {
      const error = await refusal(
        verifyAssertion(await sign(claims(), { by: stranger, header }), keys, expected),
      );
      expect(error.verified).toBe(false);
    }
  });

  it("refuses none, HMAC and every algorithm but ES256 and RS256", async () => {
    const keys = keysWith(
      documents({ keys: [es256.jwk, { kty: "oct", k: "c2VjcmV0", kid: "key-3" }] }).fetchDocument,
    );
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const unsecured = `${encode({ alg: "none", typ: ID_JAG_TYPE })}.${encode(claims())}.`;
    expect((await refusal(verifyAssertion(unsecured, keys, expected))).verified).toBe(false);
    const hmac = await new SignJWT(claims())
      .setProtectedHeader({ alg: "HS256", typ: ID_JAG_TYPE, kid: "key-3" })
      .sign(new TextEncoder().encode("secret"));
    expect((await refusal(verifyAssertion(hmac, keys, expected))).verified).toBe(false);
    const es384 = await signer("ES384" as "ES256", "key-1");
    const other = await new SignJWT(claims())
      .setProtectedHeader({ alg: "ES384", typ: ID_JAG_TYPE, kid: "key-1" })
      .sign(es384.privateKey);
    expect((await refusal(verifyAssertion(other, keys, expected))).verified).toBe(false);
  });

  it.each([[undefined], ["JWT"], ["application/oauth-id-jag+jwt"], ["OAUTH-ID-JAG+JWT"]])(
    "refuses the typ %s",
    async (typ) => {
      const keys = keysWith(documents({ keys: [es256.jwk] }).fetchDocument);
      const assertion = await new SignJWT(claims())
        .setProtectedHeader({ alg: "ES256", kid: "key-1", ...(typ === undefined ? {} : { typ }) })
        .sign(es256.privateKey);
      const error = await refusal(verifyAssertion(assertion, keys, expected));
      expect(error.verified).toBe(true);
      expect(error.message).toMatch(/typ/);
    },
  );

  it("takes this server as the audience, alone, as a string or an array of one", async () => {
    const keys = keysWith(documents({ keys: [es256.jwk] }).fetchDocument);
    await verifyAssertion(await sign(claims({ aud: [AUDIENCE] })), keys, expected);
    for (const aud of [
      "https://skillcdn.test",
      `${AUDIENCE}/`,
      "https://other.example/oauth",
      [AUDIENCE, "https://other.example/oauth"],
      [],
      undefined,
    ]) {
      const error = await refusal(verifyAssertion(await sign(claims({ aud })), keys, expected));
      expect(error.verified).toBe(true);
      expect(error.message).toMatch(/aud/);
    }
  });

  it("refuses an assertion for another client, without a subject or without a jti", async () => {
    const keys = keysWith(documents({ keys: [es256.jwk] }).fetchDocument);
    for (const [overrides, message] of [
      [{ client_id: "https://other.example/client.json" }, /client_id/],
      [{ client_id: undefined }, /client_id/],
      [{ sub: undefined }, /subject/],
      [{ sub: "" }, /subject/],
      [{ jti: undefined }, /jti/],
      [{ jti: 7 }, /jti/],
      [{ cnf: { jkt: "thumbprint" } }, /bound to a key/],
    ] as const) {
      const error = await refusal(verifyAssertion(await sign(claims(overrides)), keys, expected));
      expect(error.verified).toBe(true);
      expect(error.message).toMatch(message);
    }
  });

  it("allows a minute of skew between the clocks, and no more", async () => {
    const keys = keysWith(documents({ keys: [es256.jwk] }).fetchDocument);
    await verifyAssertion(await sign(claims({ exp: SECONDS - 50 })), keys, expected);
    await verifyAssertion(await sign(claims({ iat: SECONDS + 50 })), keys, expected);
    await verifyAssertion(await sign(claims({ nbf: SECONDS + 50 })), keys, expected);
    await verifyAssertion(await sign(claims({ exp: SECONDS + 600 })), keys, expected);
    for (const [overrides, message] of [
      [{ exp: SECONDS - 61 }, /expired/],
      [{ exp: undefined }, /expired/],
      [{ exp: "soon" }, /expired/],
      [{ iat: SECONDS + 61 }, /future/],
      [{ iat: undefined }, /future/],
      [{ nbf: SECONDS + 61 }, /not valid yet/],
      [{ nbf: "now" }, /not valid yet/],
      [{ exp: SECONDS + 601 }, /too far/],
      [{ exp: SECONDS + 2 * 86_400 }, /too far/],
    ] as const) {
      const error = await refusal(verifyAssertion(await sign(claims(overrides)), keys, expected));
      expect(error.verified).toBe(true);
      expect(error.message).toMatch(message);
    }
  });
});

describe("an issuer's keys", () => {
  it("are kept as their answer says, and asked for again after", async () => {
    let now = NOW.getTime();
    const { fetchDocument, state } = documents({ keys: [es256.jwk], maxAgeMs: 10 * 60_000 });
    const keys = keysWith(fetchDocument, { now: () => new Date(now) });
    await keys.keysFor(ISSUER);
    now += 9 * 60_000;
    await keys.keysFor(ISSUER);
    expect(state.fetched).toHaveLength(2);
    now += 2 * 60_000;
    await keys.keysFor(ISSUER);
    expect(state.fetched).toHaveLength(4);
  });

  it("are asked for again for a key not seen yet, once a minute at most", async () => {
    let now = NOW.getTime();
    const clock = { now: () => new Date(now) };
    const { fetchDocument, state } = documents({ keys: [es256.jwk] });
    const keys = keysWith(fetchDocument, clock);
    await verifyAssertion(await sign(claims()), keys, { ...expected, now: clock.now() });
    // The issuer rotates its keys.
    const rotated = await signer("ES256", "key-9");
    state.keys = [es256.jwk, rotated.jwk];
    now += 61_000;
    await verifyAssertion(await sign(claims({ jti: "2" }), { by: rotated }), keys, {
      ...expected,
      now: clock.now(),
    });
    expect(state.fetched).toHaveLength(4);
    // A key nobody publishes does not send for the keys again within the minute.
    const unknown = await signer("ES256", "key-10");
    await refusal(
      verifyAssertion(await sign(claims({ jti: "3" }), { by: unknown }), keys, {
        ...expected,
        now: clock.now(),
      }),
    );
    expect(state.fetched).toHaveLength(4);
  });

  it("try every key that fits an assertion without a kid", async () => {
    const first = await signer("ES256", undefined);
    const second = await signer("ES256", undefined);
    const keys = keysWith(documents({ keys: [first.jwk, second.jwk] }).fetchDocument);
    await verifyAssertion(await sign(claims(), { by: second }), keys, expected);
    // One that none of them signed is refused for its signature, as with a kid.
    const third = await signer("ES256", undefined);
    const forged = await sign(claims(), { by: third });
    const error = await refusal(verifyAssertion(forged, keys, expected));
    expect(error.verified).toBe(false);
    expect(error.message).toMatch(/signature/);
  });

  it("refuse an assertion without a kid that more than two keys of its algorithm fit", async () => {
    const [first, second, third] = await Promise.all([
      signer("ES256", undefined),
      signer("ES256", undefined),
      signer("ES256", undefined),
    ]);
    const crowded = keysWith(documents({ keys: [first.jwk, second.jwk, third.jwk] }).fetchDocument);
    const error = await refusal(
      verifyAssertion(await sign(claims(), { by: third }), crowded, expected),
    );
    expect(error.verified).toBe(false);
    expect(error.message).toMatch(/kid/);
    // Keys of another algorithm do not count, and a kid picks one key among any number.
    const rsa = { ...rs256.jwk, kid: undefined };
    const mixed = keysWith(documents({ keys: [first.jwk, rsa, second.jwk] }).fetchDocument);
    await verifyAssertion(await sign(claims(), { by: second }), mixed, expected);
    const named = await signer("ES256", "named");
    const many = keysWith(
      documents({ keys: [first.jwk, second.jwk, third.jwk, named.jwk] }).fetchDocument,
    );
    await verifyAssertion(await sign(claims(), { by: named }), many, expected);
  });

  it("are sixteen at most, the first the issuer publishes", async () => {
    const others = Array.from({ length: 16 }, (_, index) => ({
      ...stranger.jwk,
      kid: `other-${index}`,
    }));
    const late = keysWith(documents({ keys: [...others, es256.jwk] }).fetchDocument);
    expect((await refusal(verifyAssertion(await sign(claims()), late, expected))).verified).toBe(
      false,
    );
    const inTime = keysWith(documents({ keys: [...others.slice(1), es256.jwk] }).fetchDocument);
    await verifyAssertion(await sign(claims()), inTime, expected);
  });

  it("take RSA keys with the exponent 65537 and a modulus of at most 4096 bits", async () => {
    const modulus = (bytes: number, lead = 0x80) =>
      Buffer.concat([Buffer.from([lead]), Buffer.alloc(bytes - 1, 1)]).toString("base64url");
    const rsa = (n: string, e = "AQAB") => ({ ...rs256.jwk, kid: "rsa", n, e });
    for (const key of [rsa(modulus(512)), rsa(modulus(513, 0x00))]) {
      await keysWith(documents({ keys: [key] }).fetchDocument).check(ISSUER);
    }
    for (const key of [rsa(modulus(513)), rsa(modulus(512), "AwAB"), rsa(modulus(512), "AQAAAQ")]) {
      await expect(
        keysWith(documents({ keys: [key] }).fetchDocument).check(ISSUER),
      ).rejects.toBeInstanceOf(IssuerDocumentError);
    }
    // A key with another exponent is left out of the set, and verifies nothing.
    const { privateKey, publicKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicExponent: 3,
    });
    const three = { privateKey, jwk: { ...(await exportJWK(publicKey)), alg: "RS256", kid: "e3" } };
    const keys = keysWith(documents({ keys: [three.jwk, es256.jwk] }).fetchDocument);
    expect(
      (await refusal(verifyAssertion(await sign(claims(), { by: three }), keys, expected)))
        .verified,
    ).toBe(false);
  });

  it("are read for a check once a minute at most, and kept for no exchange", async () => {
    let now = NOW.getTime();
    const clock = { now: () => new Date(now) };
    const { fetchDocument, state } = documents({ keys: [es256.jwk] });
    const keys = keysWith(fetchDocument, clock);
    await Promise.all([keys.check(ISSUER), keys.check(ISSUER)]);
    await keys.check(ISSUER);
    expect(state.fetched).toHaveLength(2);
    // What a check read takes no room among the keys of the issuers that are trusted.
    await keys.keysFor(ISSUER);
    expect(state.fetched).toHaveLength(4);
    // Those answer a check while they are fresh.
    now += 61_000;
    await keys.check(ISSUER);
    expect(state.fetched).toHaveLength(4);

    const failing = documents({ keys: [es256.jwk] });
    failing.state.fail = true;
    const unread = keysWith(failing.fetchDocument, clock);
    await expect(unread.check(ISSUER)).rejects.toBeInstanceOf(IssuerDocumentError);
    await expect(unread.check(ISSUER)).rejects.toBeInstanceOf(IssuerDocumentError);
    expect(failing.state.fetched).toHaveLength(1);
    failing.state.fail = false;
    now += 61_000;
    await unread.check(ISSUER);
    expect(failing.state.fetched).toHaveLength(3);
  });

  it("are asked for once by requests that come at once", async () => {
    const { fetchDocument, state } = documents({ keys: [es256.jwk] });
    const keys = keysWith(fetchDocument);
    await Promise.all([keys.keysFor(ISSUER), keys.keysFor(ISSUER), keys.keysFor(ISSUER)]);
    expect(state.fetched).toHaveLength(2);
  });

  it("are not asked for again within a minute of a failure", async () => {
    let now = NOW.getTime();
    const { fetchDocument, state } = documents({ keys: [es256.jwk] });
    state.fail = true;
    const keys = keysWith(fetchDocument, { now: () => new Date(now) });
    await expect(keys.keysFor(ISSUER)).rejects.toBeInstanceOf(IssuerDocumentError);
    await expect(keys.keysFor(ISSUER)).rejects.toBeInstanceOf(IssuerDocumentError);
    expect(state.fetched).toHaveLength(1);
    state.fail = false;
    now += 61_000;
    await keys.keysFor(ISSUER);
    expect(state.fetched).toHaveLength(3);
  });

  it("are checked when an issuer is added: its documents must say what they must", async () => {
    await keysWith(documents({ keys: [es256.jwk] }).fetchDocument).check(ISSUER);
    for (const initial of [
      { keys: [] },
      { keys: [{ ...es256.jwk, d: "private" }] },
      { discovery: { issuer: "https://identity.example/issuers/other", jwks_uri: JWKS_URI } },
    ]) {
      await expect(keysWith(documents(initial).fetchDocument).check(ISSUER)).rejects.toBeInstanceOf(
        IssuerDocumentError,
      );
    }
  });

  it("are found under an issuer written with a closing slash", async () => {
    const issuer = "https://idp.example/oauth2/default/";
    const fetched: string[] = [];
    const keys = keysWith(async (url) => {
      fetched.push(url.href);
      return url.href.endsWith("openid-configuration")
        ? { body: { issuer, jwks_uri: JWKS_URI }, maxAgeMs: undefined }
        : { body: { keys: [es256.jwk] }, maxAgeMs: undefined };
    });
    await keys.check(issuer);
    expect(fetched[0]).toBe("https://idp.example/oauth2/default/.well-known/openid-configuration");
  });
});

describe("what an assertion is remembered by", () => {
  it("is its issuer and jti together, and says neither", () => {
    const key = assertionKey({ issuer: ISSUER, jti: "assertion-1" });
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).not.toBe(assertionKey({ issuer: `${ISSUER}-other`, jti: "assertion-1" }));
    expect(key).not.toBe(assertionKey({ issuer: ISSUER, jti: "assertion-2" }));
    expect(assertionKey({ issuer: "a\nb", jti: "c" })).not.toBe(
      assertionKey({ issuer: "a", jti: "b\nc" }),
    );
  });
});
