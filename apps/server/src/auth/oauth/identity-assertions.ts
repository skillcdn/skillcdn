import { createHash } from "node:crypto";
import type { Clock } from "@skillcdn/core";
import {
  type CompactVerifyResult,
  compactVerify,
  createLocalJWKSet,
  decodeJwt,
  decodeProtectedHeader,
  errors,
  type JSONWebKeySet,
} from "jose";
import type { Logger } from "../../logger.js";
import type { DocumentFetcher } from "./document-fetch.js";

// Identity assertions (docs/specs/permissions.md, ADR-0153): a JWT an issuer of an organization
// signs to say who one of its members is, which an app exchanges here for an access token. The
// signature is verified by the library, against keys found through the issuer's own discovery
// document; every claim is checked here, in the order the contract lists them.

/** The grant type an assertion is exchanged with (RFC 7523). */
export const JWT_BEARER_GRANT = "urn:ietf:params:oauth:grant-type:jwt-bearer";
/** The profile of that grant this server takes, as its metadata says. */
export const ID_JAG_PROFILE = "urn:ietf:params:oauth:grant-profile:id-jag";
/** The `typ` an assertion's header carries, exactly. */
export const ID_JAG_TYPE = "oauth-id-jag+jwt";
/** The only signatures taken: never `none`, never a secret shared with the issuer. */
const ALGORITHMS = ["ES256", "RS256"] as const;
/** How far two clocks may disagree. */
export const CLOCK_SKEW_MS = 60_000;
/**
 * How far ahead an assertion may end. An assertion is spent once, and remembered until it ends:
 * this bounds how long that is, and so how many are remembered at once. Assertions live for
 * seconds or minutes; an app presents a new one for each token.
 */
const MAX_ASSERTION_LIFETIME_MS = 10 * 60_000;
/** An assertion is a few hundred bytes; this is far more than any is. */
export const MAX_ASSERTION_LENGTH = 16 * 1024;
const MAX_ISSUER_LENGTH = 512;
const MAX_CLAIM_LENGTH = 1024;
const MAX_RESOURCES = 16;

/** How long keys are kept when their answer gives no age, and the least and the most it may give. */
const KEYS_TTL_MS = 5 * 60_000;
const MIN_KEYS_TTL_MS = 60_000;
const MAX_KEYS_TTL_MS = 24 * 60 * 60_000;
/** How often an issuer's documents are asked for at most, for a key not seen or after a failure. */
const REFETCH_INTERVAL_MS = 60_000;
/** How many issuers' keys are kept at once. */
const MAX_CACHED_ISSUERS = 1000;
/**
 * What an issuer's key set may cost to verify with: the first keys of it, RSA keys of the usual
 * exponent and size, and for an assertion that names no key, no more than a few to try.
 */
const MAX_KEYS = 16;
const RSA_EXPONENT = "AQAB";
const MAX_RSA_MODULUS_BITS = 4096;
const MAX_KEYS_TRIED = 2;

/**
 * Why an assertion is not taken. `verified` says whether its signature had been verified by then:
 * before that, nothing in it is the issuer's word, and the caller says nothing about why.
 */
export class AssertionError extends Error {
  readonly code: "invalid_assertion";
  readonly verified: boolean;

  constructor(description: string, verified: boolean, options?: { readonly cause?: unknown }) {
    super(description, options);
    this.name = "AssertionError";
    this.code = "invalid_assertion";
    this.verified = verified;
  }
}

/** An issuer whose documents could not be read, or do not say what they must. */
export class IssuerDocumentError extends Error {
  readonly code: "issuer_document";

  constructor(message: string, options?: { readonly cause?: unknown }) {
    super(message, options);
    this.name = "IssuerDocumentError";
    this.code = "issuer_document";
  }
}

/**
 * Whether a string can be an issuer that is trusted: an `https` URL on the default port, without
 * credentials, query or fragment, compared later exactly as it is written. Answers what is wrong,
 * or `undefined`.
 */
export function issuerProblem(issuer: string): string | undefined {
  if (issuer.length === 0 || issuer.length > MAX_ISSUER_LENGTH) {
    return `An issuer is a URL of at most ${MAX_ISSUER_LENGTH} characters.`;
  }
  const url = URL.parse(issuer);
  if (url === null || url.protocol !== "https:") {
    return "An issuer is an https URL.";
  }
  if (
    url.port !== "" ||
    url.username !== "" ||
    url.password !== "" ||
    issuer.includes("?") ||
    issuer.includes("#") ||
    /\s/.test(issuer)
  ) {
    return "An issuer is an https URL on the default port, without credentials, query or fragment.";
  }
  return undefined;
}

/** Where an issuer's discovery document is: under the issuer, as OpenID Connect places it. */
function discoveryUrl(issuer: string): URL {
  return new URL(`${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`);
}

function lifetimeOf(...maxAges: readonly (number | undefined)[]): number {
  const said = maxAges.filter((age): age is number => age !== undefined);
  const age = said.length === 0 ? KEYS_TTL_MS : Math.min(...said);
  return Math.min(MAX_KEYS_TTL_MS, Math.max(MIN_KEYS_TTL_MS, age));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface KeysEntry {
  /** The keys, while they may be used; `undefined` when none could be read. */
  readonly keys: JSONWebKeySet | undefined;
  readonly expiresAt: number;
  /** When the documents were last asked for, whatever came of it. */
  readonly attemptedAt: number;
}

/** What the last check of an issuer that is not trusted yet came to, and when it was made. */
interface CheckEntry {
  readonly problem: IssuerDocumentError | undefined;
  readonly attemptedAt: number;
}

/** Keeps an entry as the newest of a map that holds at most `max`, forgetting the oldest. */
function keep<Value>(map: Map<string, Value>, key: string, value: Value, max: number): void {
  map.delete(key);
  map.set(key, value);
  for (const oldest of map.keys()) {
    if (map.size <= max) {
      break;
    }
    map.delete(oldest);
  }
}

export interface IssuerKeysOptions {
  /** Fetches a document from the public internet, as a client's metadata document is fetched. */
  readonly fetchDocument: DocumentFetcher;
  readonly clock: Clock;
  readonly logger: Logger;
}

/**
 * The signing keys of the issuers that are trusted, found through each issuer's discovery
 * document: its `issuer` must be the issuer, and its `jwks_uri` says where the keys are. Nothing
 * else in it is read, and no key or key URL an assertion names is ever used. Keys are kept as
 * long as their answers say, within bounds, and asked for again when an assertion names a key
 * that is not among them, at most once a minute per issuer. The documents of an issuer that is
 * checked as it is added are read as often, and its keys are not kept: only the keys of issuers
 * a grant trusts, which the exchange asks for, take room among them.
 */
export class IssuerKeys {
  readonly #options: IssuerKeysOptions;
  readonly #entries = new Map<string, KeysEntry>();
  readonly #pending = new Map<string, Promise<JSONWebKeySet>>();
  readonly #checked = new Map<string, CheckEntry>();
  readonly #checking = new Map<string, Promise<void>>();

  constructor(options: IssuerKeysOptions) {
    this.#options = options;
  }

  /**
   * Reads the issuer's documents now, as it is added to what a grant trusts, so that an issuer
   * that cannot work is refused while the person who typed it is there. Rejects with an
   * {@link IssuerDocumentError} that says what is wrong.
   */
  check(issuer: string): Promise<void> {
    const now = this.#options.clock.now().getTime();
    const entry = this.#entries.get(issuer);
    if (entry?.keys !== undefined && now < entry.expiresAt) {
      return Promise.resolve();
    }
    const checked = this.#checked.get(issuer);
    if (checked !== undefined && now - checked.attemptedAt < REFETCH_INTERVAL_MS) {
      return checked.problem === undefined ? Promise.resolve() : Promise.reject(checked.problem);
    }
    // Checks of one issuer at once share one reading.
    const pending = this.#checking.get(issuer);
    if (pending !== undefined) {
      return pending;
    }
    const checking = this.#read(issuer)
      .then(
        () =>
          keep(this.#checked, issuer, { problem: undefined, attemptedAt: now }, MAX_CACHED_ISSUERS),
        (error: unknown) => {
          const problem = documentError(error);
          keep(this.#checked, issuer, { problem, attemptedAt: now }, MAX_CACHED_ISSUERS);
          this.#options.logger.info(
            { err: problem, issuer },
            "an issuer checked could not be read",
          );
          throw problem;
        },
      )
      .finally(() => this.#checking.delete(issuer));
    this.#checking.set(issuer, checking);
    return checking;
  }

  /**
   * The issuer's keys. `refresh` asks the issuer again, for a key it does not have yet, unless it
   * was asked within the last minute. Rejects with an {@link IssuerDocumentError}.
   */
  async keysFor(
    issuer: string,
    options: { readonly refresh?: boolean } = {},
  ): Promise<JSONWebKeySet> {
    const now = this.#options.clock.now().getTime();
    const entry = this.#entries.get(issuer);
    const usable = entry?.keys !== undefined && now < entry.expiresAt ? entry.keys : undefined;
    if (usable !== undefined && options.refresh !== true) {
      return usable;
    }
    if (entry !== undefined && now - entry.attemptedAt < REFETCH_INTERVAL_MS) {
      if (usable !== undefined) {
        return usable;
      }
      throw new IssuerDocumentError("the issuer's keys could not be read a moment ago");
    }
    return this.#load(issuer);
  }

  #load(issuer: string): Promise<JSONWebKeySet> {
    // Requests for one issuer at once share one fetch.
    const pending = this.#pending.get(issuer);
    if (pending !== undefined) {
      return pending;
    }
    const loading = this.#fetch(issuer).finally(() => this.#pending.delete(issuer));
    this.#pending.set(issuer, loading);
    return loading;
  }

  async #fetch(issuer: string): Promise<JSONWebKeySet> {
    const { clock, logger } = this.#options;
    const attemptedAt = clock.now().getTime();
    const previous = this.#entries.get(issuer);
    try {
      const { keys, lifetimeMs } = await this.#read(issuer);
      keep(
        this.#entries,
        issuer,
        { keys, expiresAt: attemptedAt + lifetimeMs, attemptedAt },
        MAX_CACHED_ISSUERS,
      );
      return keys;
    } catch (error) {
      // Keys that were good are good until they expire; the issuer is not asked again for a while.
      keep(
        this.#entries,
        issuer,
        { keys: previous?.keys, expiresAt: previous?.expiresAt ?? attemptedAt, attemptedAt },
        MAX_CACHED_ISSUERS,
      );
      logger.warn({ err: error, issuer }, "an issuer's keys could not be read");
      throw documentError(error);
    }
  }

  /** Reads the issuer's discovery document and key set, and keeps nothing. */
  async #read(
    issuer: string,
  ): Promise<{ readonly keys: JSONWebKeySet; readonly lifetimeMs: number }> {
    const { fetchDocument } = this.#options;
    const discovery = await fetchDocument(discoveryUrl(issuer)).catch((error: unknown) => {
      throw new IssuerDocumentError("the issuer's discovery document could not be read", {
        cause: error,
      });
    });
    if (!isRecord(discovery.body) || discovery.body.issuer !== issuer) {
      throw new IssuerDocumentError(
        "the issuer's discovery document does not name the issuer exactly as it is written",
      );
    }
    const jwksUri =
      typeof discovery.body.jwks_uri === "string" ? URL.parse(discovery.body.jwks_uri) : null;
    if (jwksUri === null || jwksUri.protocol !== "https:") {
      throw new IssuerDocumentError("the issuer's discovery document names no https jwks_uri");
    }
    const keySet = await fetchDocument(jwksUri).catch((error: unknown) => {
      throw new IssuerDocumentError("the issuer's keys could not be read", { cause: error });
    });
    return {
      keys: readKeySet(keySet.body),
      lifetimeMs: lifetimeOf(discovery.maxAgeMs, keySet.maxAgeMs),
    };
  }
}

function documentError(error: unknown): IssuerDocumentError {
  return error instanceof IssuerDocumentError
    ? error
    : new IssuerDocumentError("the issuer's keys could not be read", { cause: error });
}

/** The size of an RSA modulus, from its base64url form, without leading zeros. */
function modulusBits(modulus: string): number {
  const bytes = Buffer.from(modulus, "base64url");
  const first = bytes.findIndex((byte) => byte !== 0);
  if (first === -1) {
    return 0;
  }
  return (bytes.length - first - 1) * 8 + (32 - Math.clz32(bytes[first] ?? 0));
}

/**
 * Whether a key is one to verify with: only what a public key is made of, so that a private part
 * an issuer published by mistake is not taken, and an RSA key of the usual exponent and at most
 * 4096 bits, which bounds what a verification costs.
 */
function usableKey(key: Record<string, unknown>): boolean {
  if ("d" in key || "k" in key) {
    return false;
  }
  if (key.kty === "RSA") {
    return (
      key.e === RSA_EXPONENT &&
      typeof key.n === "string" &&
      modulusBits(key.n) <= MAX_RSA_MODULUS_BITS
    );
  }
  return true;
}

/** A key set fit to verify with: public keys only, a bounded number of them. */
function readKeySet(body: unknown): JSONWebKeySet {
  if (!isRecord(body) || !Array.isArray(body.keys)) {
    throw new IssuerDocumentError("the issuer's jwks_uri does not answer a key set");
  }
  const keys = body.keys.filter(isRecord);
  if (keys.length === 0) {
    throw new IssuerDocumentError("the issuer's key set holds no key");
  }
  const usable = keys.filter(usableKey).slice(0, MAX_KEYS);
  if (usable.length === 0) {
    throw new IssuerDocumentError(
      "the issuer's key set holds no public key to verify with: RSA keys need the exponent 65537 and at most 4096 bits",
    );
  }
  return { keys: usable } as JSONWebKeySet;
}

/** What is read of an assertion before anything in it is verified: whose it says it is. */
export interface UnverifiedAssertion {
  readonly issuer: string;
  /** The tenant it names here (`aud_tenant`), when it names one. */
  readonly tenant: string | undefined;
}

/**
 * Reads whose an assertion says it is: its issuer, to ask whether a grant trusts it at all before
 * any key is fetched, and the tenant id that finds its grant once it is verified. `undefined` for
 * anything that is not a JWT with a string `iss`, and a string `aud_tenant` when there is one.
 */
export function readUnverified(assertion: string): UnverifiedAssertion | undefined {
  if (assertion.length === 0 || assertion.length > MAX_ASSERTION_LENGTH) {
    return undefined;
  }
  let claims: Record<string, unknown>;
  try {
    claims = decodeJwt(assertion);
  } catch {
    return undefined;
  }
  const { iss, aud_tenant: tenant } = claims;
  if (typeof iss !== "string" || iss.length === 0 || iss.length > MAX_ISSUER_LENGTH) {
    return undefined;
  }
  if (tenant !== undefined && (typeof tenant !== "string" || tenant.length > MAX_CLAIM_LENGTH)) {
    return undefined;
  }
  return { issuer: iss, tenant };
}

/** An assertion whose signature and claims were checked. */
export interface VerifiedAssertion {
  readonly issuer: string;
  readonly subject: string;
  readonly jti: string;
  readonly expiresAt: Date;
  /** The resources it was issued for, when it names any (ID-JAG section 3.1). */
  readonly resources: readonly string[] | undefined;
  /** The tenant of its issuer it names (`tenant`, ID-JAG section 6.1), when it names one. */
  readonly tenant: string | undefined;
}

export interface AssertionExpectations {
  /** An issuer a grant trusts: the assertion's `iss` must be it exactly. */
  readonly issuer: string;
  /** This server's issuer, exactly as its metadata publishes it. */
  readonly audience: string;
  /** The client that presents the assertion, as it authenticated. */
  readonly clientId: string;
  readonly now: Date;
}

function stringClaim(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_CLAIM_LENGTH;
}

/** An assertion without a kid that more keys fit than are tried. */
class TooManyKeys extends Error {}

async function verifySignature(
  assertion: string,
  keys: JSONWebKeySet,
): Promise<CompactVerifyResult> {
  const options = { algorithms: [...ALGORITHMS] };
  try {
    return await compactVerify(assertion, createLocalJWKSet(keys), options);
  } catch (error) {
    // Several keys fit a header without a kid: the one that verifies is the one, among a few.
    if (error instanceof errors.JWKSMultipleMatchingKeys) {
      const fitting = [];
      for await (const key of error) {
        fitting.push(key);
        if (fitting.length > MAX_KEYS_TRIED) {
          throw new TooManyKeys();
        }
      }
      for (const key of fitting) {
        try {
          return await compactVerify(assertion, key, options);
        } catch {
          // The next key.
        }
      }
      throw new errors.JWSSignatureVerificationFailed();
    }
    throw error;
  }
}

/**
 * Checks an assertion in the order the contract lists (docs/specs/permissions.md): its issuer,
 * its keys, its signature, its type, its audience, its client, its subject and its time. Whether
 * it was seen before and what it may be used for are the caller's. Rejects with an
 * {@link AssertionError}.
 */
export async function verifyAssertion(
  assertion: string,
  keys: IssuerKeys,
  expected: AssertionExpectations,
): Promise<VerifiedAssertion> {
  const unverified = readUnverified(assertion);
  // 1. The issuer, exactly as a grant trusts it, before any key is fetched.
  if (unverified === undefined || unverified.issuer !== expected.issuer) {
    throw new AssertionError("The assertion's issuer is not trusted here.", false);
  }
  let header: ReturnType<typeof decodeProtectedHeader>;
  try {
    header = decodeProtectedHeader(assertion);
  } catch (error) {
    throw new AssertionError("The assertion is not a signed JWT.", false, { cause: error });
  }
  if (!ALGORITHMS.some((alg) => alg === header.alg) || header.crit !== undefined) {
    throw new AssertionError("The assertion is not signed with ES256 or RS256.", false);
  }
  // 2 and 3. The keys the issuer publishes, and a signature one of them made; a key the
  // assertion names that is not among them yet sends for them once more.
  let verified: CompactVerifyResult;
  try {
    try {
      verified = await verifySignature(assertion, await keys.keysFor(expected.issuer));
    } catch (error) {
      if (!(error instanceof errors.JWKSNoMatchingKey)) {
        throw error;
      }
      verified = await verifySignature(
        assertion,
        await keys.keysFor(expected.issuer, { refresh: true }),
      );
    }
  } catch (error) {
    if (error instanceof TooManyKeys) {
      throw new AssertionError(
        `The assertion names no kid, and more than ${MAX_KEYS_TRIED} of its issuer's keys fit it.`,
        false,
      );
    }
    throw new AssertionError("The assertion's signature could not be verified.", false, {
      cause: error,
    });
  }
  // 4. The type, exactly.
  if (verified.protectedHeader.typ !== ID_JAG_TYPE) {
    throw new AssertionError(`The assertion's typ must be ${ID_JAG_TYPE}.`, true);
  }
  let claims: unknown;
  try {
    claims = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(verified.payload));
  } catch (error) {
    throw new AssertionError("The assertion's claims are not JSON.", true, { cause: error });
  }
  if (!isRecord(claims) || claims.iss !== expected.issuer) {
    throw new AssertionError("The assertion's issuer is not trusted here.", true);
  }
  // 5. The audience: this server, as a string or as the one element of an array.
  const { aud } = claims;
  const audience = Array.isArray(aud) && aud.length === 1 ? aud[0] : aud;
  if (audience !== expected.audience) {
    throw new AssertionError(`The assertion's aud must be ${expected.audience}.`, true);
  }
  // 6. The client that presents it.
  if (claims.client_id !== expected.clientId) {
    throw new AssertionError("The assertion's client_id is not the client that presents it.", true);
  }
  // 7. Somebody.
  if (!stringClaim(claims.sub)) {
    throw new AssertionError("The assertion names no subject.", true);
  }
  // 8. Its time, within the clocks' skew.
  const now = expected.now.getTime();
  const { exp, iat } = claims;
  if (typeof exp !== "number" || !Number.isFinite(exp) || exp * 1000 <= now - CLOCK_SKEW_MS) {
    throw new AssertionError("The assertion has expired.", true);
  }
  if (typeof iat !== "number" || !Number.isFinite(iat) || iat * 1000 > now + CLOCK_SKEW_MS) {
    throw new AssertionError("The assertion was issued in the future.", true);
  }
  const { nbf } = claims;
  if (
    nbf !== undefined &&
    (typeof nbf !== "number" || !Number.isFinite(nbf) || nbf * 1000 > now + CLOCK_SKEW_MS)
  ) {
    throw new AssertionError("The assertion is not valid yet.", true);
  }
  if (exp * 1000 - now > MAX_ASSERTION_LIFETIME_MS) {
    throw new AssertionError("The assertion ends too far ahead.", true);
  }
  if (!stringClaim(claims.jti)) {
    throw new AssertionError("The assertion has no jti.", true);
  }
  // A token bound to a key is not issued here: the binding would be dropped on the way.
  if (claims.cnf !== undefined) {
    throw new AssertionError("The assertion is bound to a key, which is not supported here.", true);
  }
  const { resource } = claims;
  const resources =
    resource === undefined ? undefined : Array.isArray(resource) ? resource : [resource];
  if (
    resources !== undefined &&
    (resources.length === 0 ||
      resources.length > MAX_RESOURCES ||
      !resources.every((entry) => stringClaim(entry)))
  ) {
    throw new AssertionError("The assertion's resource claim is malformed.", true);
  }
  const { tenant } = claims;
  if (tenant !== undefined && !stringClaim(tenant)) {
    throw new AssertionError("The assertion's tenant claim is malformed.", true);
  }
  return {
    issuer: expected.issuer,
    subject: claims.sub,
    jti: claims.jti,
    expiresAt: new Date(exp * 1000),
    resources: resources as readonly string[] | undefined,
    tenant,
  };
}

/**
 * What an assertion is remembered by until it ends: its issuer and `jti` together, hashed, since
 * the two say nothing that needs keeping.
 */
export function assertionKey(assertion: Pick<VerifiedAssertion, "issuer" | "jti">): string {
  return createHash("sha256")
    .update(JSON.stringify([assertion.issuer, assertion.jti]))
    .digest("hex");
}
