import { randomUUID } from "node:crypto";
import {
  type Address,
  AUTO_CONNECT_SETUP_SCOPE,
  type Clock,
  formatAddress,
  parseAddress,
  ROOT_PATH,
} from "@skillcdn/core";
import {
  type AutoConnectGrantRecord,
  addAutoConnectIssuer,
  autoConnectIssuerStanding,
  autoConnectIssuerTrusted,
  autoConnectSetupStanding,
  createAutoConnectGrant,
  createAutoConnectSetup,
  type Database,
  deleteAutoConnectGrant,
  findAutoConnectCandidates,
  findAutoConnectGrant,
  issueAutoConnectAccess,
  listAutoConnectGrants,
  noteAssertion,
  type OAuthClientRecord,
  type RepoRecord,
  removeAutoConnectIssuer,
  setAutoConnectEnabled,
  setUpAutoConnect,
  takeAutoConnectSetup,
  type UserRecord,
} from "@skillcdn/db";
import type { Logger } from "../logger.js";
import { repositoryKey } from "../mounts/mount-service.js";
import { OAUTH_ROUTES, OAUTH_SCOPE, OAuthProtocolError } from "./oauth/authorization-server.js";
import {
  AssertionError,
  assertionKey,
  CLOCK_SKEW_MS,
  IssuerDocumentError,
  type IssuerKeys,
  issuerProblem,
  readUnverified,
  verifyAssertion,
} from "./oauth/identity-assertions.js";
import { hashToken, newToken } from "./secrets.js";

// Auto-connect (docs/specs/permissions.md, ADR-0153): an administrator of a repository at the
// git host lets whoever an issuer of identity assertions vouches for read it through apps, as
// them. Its grants are the person's, made and changed on their account pages or by express
// setup; an app exchanges an assertion for a token at the token endpoint.

/** How many grants a person may hold, and how many issuers a grant may trust. */
export const MAX_AUTO_CONNECT_GRANTS_PER_USER = 20;
export const MAX_ISSUERS_PER_AUTO_CONNECT_GRANT = 10;
/** The longest tenant of an issuer a grant trusts it for. */
export const MAX_ISSUER_TENANT_LENGTH = 256;

/**
 * The one client that may ask for express setup, and where its answer goes: the client metadata
 * document and the redirect URI the app documents for it, each matched in full.
 */
export const AUTO_CONNECT_SETUP_CLIENT = {
  clientId: "https://claude.ai/oauth/mcp-oauth-client-metadata",
  redirectUri: "https://claude.ai/api/mcp/auth_callback",
} as const;

/**
 * One of the app's issuers of an organization: the only issuer express setup takes, and one
 * organization each, whose assertions may name a tenant it is not trusted for.
 */
const APP_ISSUER = /^https:\/\/identity\.anthropic\.com\/issuers\/[A-Za-z0-9_-]{1,128}$/;

/** What an express setup token begins with, and how long it is good. */
export const AUTO_CONNECT_SETUP_TOKEN_PREFIX = "scdn_setup_";
const SETUP_TOKEN_TTL_MS = 5 * 60_000;

/** Every refusal of an assertion before its signature is verified says this, and nothing else. */
const UNVERIFIED_ASSERTION = "The assertion is not valid here.";

/**
 * Whether a person can open the repository an address names, as their own request would be, and
 * whether they administer it, asked of the git host as them: the repository's id when they can
 * open it, `closed` for a repository they cannot open and a name that is nothing alike,
 * `unknown` when the host could not be asked. A host that does not say who administers a
 * repository makes nobody an administrator.
 */
export type OpenRepository = (address: Address, user: UserRecord) => Promise<OpenOutcome>;

export type OpenOutcome =
  | {
      readonly status: "open";
      readonly repoId: string;
      readonly isPublic: boolean;
      readonly administers: boolean;
    }
  | { readonly status: "closed" }
  | { readonly status: "unknown"; readonly retryAfterSeconds: number | undefined };

export type AddIssuerOutcome =
  | { readonly status: "added" | "exists"; readonly grant: AutoConnectGrantRecord }
  | { readonly status: "in_use" | "limit" | "not_found" }
  /** The issuer cannot be trusted, or its documents could not be read: `description` says why. */
  | { readonly status: "invalid" | "unreadable"; readonly description: string };

/** What express setup answers: a status and the body Claude's protocol asks for. */
export interface SetupAnswer {
  readonly status: 200 | 400 | 401 | 403 | 409 | 503;
  readonly body: Record<string, string>;
}

export interface AutoConnectOptions {
  readonly database: Database;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly keys: IssuerKeys;
  /** The origin people and clients use: where the setup endpoint and every address are. */
  readonly origin: string;
  readonly accessTokenTtlMs: number;
}

function repositoryOf(address: string): Address {
  const parsed = parseAddress(address);
  if (!parsed.ok) {
    throw new Error("a stored address parses");
  }
  return { ...parsed.value, ref: undefined, path: ROOT_PATH };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function failure(status: SetupAnswer["status"], error: string, description: string): SetupAnswer {
  return { status, body: { error, error_description: description } };
}

export class AutoConnect {
  readonly #options: AutoConnectOptions;

  constructor(options: AutoConnectOptions) {
    this.#options = options;
  }

  list(user: UserRecord): Promise<AutoConnectGrantRecord[]> {
    return listAutoConnectGrants(this.#options.database, user.id);
  }

  find(user: UserRecord, grantId: string): Promise<AutoConnectGrantRecord | undefined> {
    return findAutoConnectGrant(this.#options.database, { userId: user.id, grantId });
  }

  /**
   * Makes the person's grant for a repository the caller resolved for them a moment ago: off, and
   * trusting nobody yet. The grant they have for it already, when they have one.
   */
  create(user: UserRecord, repo: RepoRecord, address: Address) {
    const { database, clock } = this.#options;
    return createAutoConnectGrant(
      database,
      {
        userId: user.id,
        repoId: repo.id,
        address: repositoryKey(address),
        tenant: randomUUID(),
        now: clock.now(),
      },
      MAX_AUTO_CONNECT_GRANTS_PER_USER,
    );
  }

  setEnabled(user: UserRecord, grantId: string, enabled: boolean): Promise<boolean> {
    const { database, clock } = this.#options;
    return setAutoConnectEnabled(database, {
      userId: user.id,
      grantId,
      enabled,
      now: clock.now(),
    });
  }

  remove(user: UserRecord, grantId: string): Promise<boolean> {
    return deleteAutoConnectGrant(this.#options.database, { userId: user.id, grantId });
  }

  /**
   * Adds an issuer the person's grant trusts, for one tenant of it or for none, after reading its
   * documents, so that one that cannot work is refused while they are there. An issuer that would
   * be refused anyway is refused before anything is read.
   */
  async addIssuer(
    user: UserRecord,
    grantId: string,
    issuer: string,
    tenant?: string,
  ): Promise<AddIssuerOutcome> {
    const { database, clock, keys } = this.#options;
    const problem = issuerProblem(issuer);
    if (problem !== undefined) {
      return { status: "invalid", description: problem };
    }
    const standing = await autoConnectIssuerStanding(
      database,
      { userId: user.id, grantId, issuer },
      MAX_ISSUERS_PER_AUTO_CONNECT_GRANT,
    );
    if (standing === "exists") {
      const grant = await this.find(user, grantId);
      return grant === undefined ? { status: "not_found" } : { status: "exists", grant };
    }
    if (standing !== "free") {
      return { status: standing };
    }
    try {
      await keys.check(issuer);
    } catch (error) {
      if (error instanceof IssuerDocumentError) {
        return { status: "unreadable", description: `${error.message}.` };
      }
      throw error;
    }
    const status = await addAutoConnectIssuer(
      database,
      { userId: user.id, grantId, issuer, tenant, now: clock.now() },
      MAX_ISSUERS_PER_AUTO_CONNECT_GRANT,
    );
    if (status !== "added" && status !== "exists") {
      return { status };
    }
    const grant = await this.find(user, grantId);
    return grant === undefined ? { status: "not_found" } : { status, grant };
  }

  removeIssuer(user: UserRecord, grantId: string, issuerId: string): Promise<boolean> {
    return removeAutoConnectIssuer(this.#options.database, {
      userId: user.id,
      grantId,
      issuerId,
    });
  }

  /**
   * The JWT bearer grant (RFC 7523) with an identity assertion: finds the one grant the assertion
   * is for, checks it in the order the contract lists, asks the git host whether the grant's
   * maker still administers the repository, and issues an access token that reads as them at one
   * address.
   * Rejects with an {@link OAuthProtocolError}.
   */
  async exchange(input: {
    readonly form: Readonly<Record<string, string | undefined>>;
    /** The client that presents the assertion, authenticated. */
    readonly client: OAuthClientRecord;
    /** This server's issuer, as its metadata publishes it. */
    readonly audience: string;
    /** The address a resource names here, or `undefined` for one that names none. */
    readonly targetOf: (resource: string) => Address | undefined;
    readonly open: OpenRepository;
  }): Promise<Record<string, unknown>> {
    const { database, clock, logger, keys, origin, accessTokenTtlMs } = this.#options;
    const { form, client, targetOf } = input;
    const assertion = form.assertion;
    if (assertion === undefined || assertion.length === 0) {
      throw new OAuthProtocolError("invalid_request", "assertion is required.");
    }
    const unverified = () => new OAuthProtocolError("invalid_grant", UNVERIFIED_ASSERTION);
    const refused = (description: string) => new OAuthProtocolError("invalid_grant", description);
    const offTarget = (description: string) =>
      new OAuthProtocolError("invalid_target", description);

    const claimed = readUnverified(assertion);
    if (claimed === undefined) {
      throw unverified();
    }
    // The address the request names, when it names one of this deployment's.
    const requested = form.resource === undefined ? undefined : targetOf(form.resource);

    // Before any key is fetched, only whether a grant trusts the issuer at all: which grant the
    // assertion is for is looked for once its signature is verified, so that the work done until
    // then is the same whichever grant, or none, it names.
    if (!(await autoConnectIssuerTrusted(database, claimed.issuer))) {
      logger.info(
        { client: client.id, issuer: claimed.issuer },
        "an assertion's issuer is trusted by no grant",
      );
      throw unverified();
    }
    const now = clock.now();
    let verified: Awaited<ReturnType<typeof verifyAssertion>>;
    try {
      verified = await verifyAssertion(assertion, keys, {
        issuer: claimed.issuer,
        audience: input.audience,
        clientId: client.clientId,
        now,
      });
    } catch (error) {
      if (error instanceof AssertionError) {
        logger.info(
          { client: client.id, issuer: claimed.issuer, reason: error.message },
          "an assertion was refused",
        );
        throw error.verified ? refused(error.message) : unverified();
      }
      throw error;
    }

    // The one grant the assertion is for: by its tenant id, else by the repository of the
    // resource, else the one that trusts its issuer. Two found tell one from several, and none
    // and several are refused in the words of an assertion that is not valid here.
    const candidates = await findAutoConnectCandidates(database, {
      issuer: verified.issuer,
      tenant: claimed.tenant,
      address:
        claimed.tenant === undefined && requested !== undefined
          ? repositoryKey(requested)
          : undefined,
      limit: 2,
    });
    const [grant] = candidates;
    if (grant === undefined || candidates.length > 1) {
      logger.info(
        { client: client.id, issuer: verified.issuer, grants: candidates.length },
        "an assertion was for no one grant",
      );
      throw unverified();
    }
    // The tenant of the issuer: the one it is trusted for, or none, as an issuer several
    // tenants share would let every one of them in. The app's issuers are one organization each.
    // A tenant the grant does not trust is nobody it vouches for: refused in the words of an
    // assertion that is not valid here, so that it learns nothing of the grant.
    if (
      grant.issuerTenant !== undefined
        ? verified.tenant !== grant.issuerTenant
        : verified.tenant !== undefined && !APP_ISSUER.test(grant.issuer)
    ) {
      logger.info(
        { client: client.id, issuer: verified.issuer },
        "an assertion was for a tenant its grant does not trust",
      );
      throw unverified();
    }
    if (!grant.enabled) {
      throw refused("Auto-connect is turned off for this repository.");
    }
    if (
      !(await noteAssertion(database, {
        key: assertionKey(verified),
        expiresAt: new Date(verified.expiresAt.getTime() + CLOCK_SKEW_MS),
      }))
    ) {
      throw refused("The assertion was presented before: an assertion is taken once.");
    }

    // Where the token will be good: an address of the grant's repository, and one the assertion
    // names when it names any.
    const repository = repositoryOf(grant.address);
    if (form.resource !== undefined && requested === undefined) {
      throw offTarget("resource is not an address of this deployment.");
    }
    const named = verified.resources?.map((resource) => targetOf(resource));
    let target: Address;
    if (requested !== undefined) {
      if (
        named !== undefined &&
        !named.some(
          (address) => address !== undefined && formatAddress(address) === formatAddress(requested),
        )
      ) {
        throw offTarget("resource is not one the assertion was issued for.");
      }
      target = requested;
    } else if (named !== undefined) {
      const [only] = named;
      if (named.length !== 1 || only === undefined) {
        throw offTarget(
          "The assertion names a resource that is not an address of this deployment, or several: name one with resource.",
        );
      }
      target = only;
    } else {
      target = repository;
    }
    if (repositoryKey(target) !== grant.address) {
      throw offTarget("resource is not an address of the repository auto-connect was set up for.");
    }

    // Read as its maker, who must administer the repository still: the git host is asked as
    // them, as for any request of theirs.
    const opened = await input.open(repository, grant.user);
    if (opened.status === "unknown") {
      throw new OAuthProtocolError(
        "temporarily_unavailable",
        "The git host could not be asked. Try again in a moment.",
        503,
      );
    }
    if (opened.status === "closed" || opened.repoId !== grant.repoId || !opened.administers) {
      logger.info(
        { grant: grant.grantId },
        "an assertion's grant's maker no longer administers it",
      );
      throw new OAuthProtocolError(
        "access_denied",
        "The person who allowed auto-connect for this repository no longer administers it at the git host.",
      );
    }

    const access = newToken("scdn_at_");
    const address = formatAddress(target);
    const resource = `${origin}${address}`;
    const issued = await issueAutoConnectAccess(database, {
      userId: grant.user.id,
      oauthClientId: client.id,
      autoConnectIssuerId: grant.issuerId,
      address,
      resource,
      scope: OAUTH_SCOPE,
      accessHash: hashToken(access),
      accessExpiresAt: new Date(now.getTime() + accessTokenTtlMs),
      now,
    });
    if (!issued) {
      // Turned off, or the issuer removed, since the grant was found.
      throw refused(
        "Auto-connect is turned off for this repository, or no longer trusts the issuer.",
      );
    }
    logger.info({ grant: grant.grantId, client: client.id }, "auto-connect token issued");
    return {
      access_token: access,
      token_type: "Bearer",
      expires_in: Math.floor(accessTokenTtlMs / 1000),
      scope: OAUTH_SCOPE,
      resource,
    };
  }

  /**
   * The answer to the exchange of an express setup code: a token good once, for five minutes, at
   * the setup endpoint alone, and where that is.
   */
  async issueSetup(input: {
    readonly userId: string;
    readonly client: OAuthClientRecord;
    readonly address: string;
  }): Promise<Record<string, unknown>> {
    const { database, clock, origin } = this.#options;
    const token = newToken(AUTO_CONNECT_SETUP_TOKEN_PREFIX);
    await createAutoConnectSetup(database, {
      tokenHash: hashToken(token),
      userId: input.userId,
      oauthClientId: input.client.id,
      address: input.address,
      expiresAt: new Date(clock.now().getTime() + SETUP_TOKEN_TTL_MS),
    });
    return {
      access_token: token,
      token_type: "Bearer",
      expires_in: Math.floor(SETUP_TOKEN_TTL_MS / 1000),
      scope: AUTO_CONNECT_SETUP_SCOPE,
      ema_setup_endpoint: `${origin}${OAUTH_ROUTES.trustedIssuer}`,
    };
  }

  /**
   * The setup endpoint: with an express setup token, makes the issuer the one the person's grant
   * of the repository trusts, and turns the grant on. Every check is made on every call; the
   * token is spent by being presented.
   */
  async setUp(input: {
    readonly authorization: string | undefined;
    readonly body: unknown;
    readonly open: OpenRepository;
  }): Promise<SetupAnswer> {
    const { database, clock, logger, keys } = this.#options;
    const token = /^Bearer\s+(\S+)$/i.exec(input.authorization?.trim() ?? "")?.[1];
    const setup =
      token === undefined
        ? undefined
        : await takeAutoConnectSetup(database, hashToken(token), clock.now());
    if (setup === undefined) {
      return failure(
        401,
        "invalid_token",
        "The setup token is not valid: it is unknown, used or expired.",
      );
    }
    const issuer =
      isRecord(input.body) && typeof input.body.ema_issuer === "string"
        ? input.body.ema_issuer
        : undefined;
    if (issuer === undefined) {
      return failure(400, "invalid_request", "ema_issuer is required.");
    }
    const repository = repositoryOf(setup.address);
    const opened = await input.open(repository, setup.user);
    if (opened.status === "unknown") {
      return failure(
        503,
        "temporarily_unavailable",
        "The git host could not be asked. Try again in a moment.",
      );
    }
    const notAdministrator = failure(
      403,
      "access_denied",
      "This account does not administer the repository: only an administrator of it at the git host sets up auto-connect for it.",
    );
    if (opened.status === "closed") {
      return notAdministrator;
    }
    if (opened.isPublic) {
      return failure(
        400,
        "invalid_request",
        "The repository is public: anyone reads it, without auto-connect.",
      );
    }
    if (!opened.administers) {
      return notAdministrator;
    }
    if (!APP_ISSUER.test(issuer)) {
      return failure(
        400,
        "invalid_request",
        "The issuer must be an issuer URL of an organization: https://identity.anthropic.com/issuers/<issuer-id>.",
      );
    }
    const inUse = failure(
      409,
      "issuer_in_use",
      "Another person's auto-connect for this repository trusts this issuer.",
    );
    const atLimit = failure(
      409,
      "invalid_request",
      `This account holds as many auto-connect grants as one may (${MAX_AUTO_CONNECT_GRANTS_PER_USER}). Remove one that is no longer used.`,
    );
    // What would be refused anyway is refused before anything of the issuer is read.
    const standing = await autoConnectSetupStanding(
      database,
      { userId: setup.user.id, repoId: opened.repoId, issuer },
      MAX_AUTO_CONNECT_GRANTS_PER_USER,
    );
    if (standing !== "free") {
      return standing === "in_use" ? inUse : atLimit;
    }
    try {
      await keys.check(issuer);
    } catch (error) {
      if (error instanceof IssuerDocumentError) {
        return failure(400, "invalid_request", `The issuer cannot be used: ${error.message}.`);
      }
      throw error;
    }
    const outcome = await setUpAutoConnect(
      database,
      {
        userId: setup.user.id,
        repoId: opened.repoId,
        address: repositoryKey(repository),
        issuer,
        tenant: randomUUID(),
        now: clock.now(),
      },
      MAX_AUTO_CONNECT_GRANTS_PER_USER,
    );
    if (outcome.status !== "set") {
      return outcome.status === "in_use" ? inUse : atLimit;
    }
    logger.info({ user: setup.user.id, grant: outcome.grant.id }, "auto-connect set up");
    return { status: 200, body: { aud_tenant: outcome.grant.tenant } };
  }
}
