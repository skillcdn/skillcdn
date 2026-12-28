import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import {
  AUTH_ROUTES,
  allowEverything,
  type Clock,
  type Entitlements,
  type GitHostEventSource,
  type UsageEvent,
} from "@skillcdn/core";
import type { KeepBounds } from "@skillcdn/db";
import type { TestDatabase } from "@skillcdn/db/testing";
import type { Hono } from "hono";
import type { Audit } from "../audit/audit.js";
import type { LocalAccounts } from "../auth/local-accounts.js";
import type { DocumentFetcher } from "../auth/oauth/document-fetch.js";
import type { PasswordCost } from "../auth/passwords.js";
import type { HubConfig, PublishConfig } from "../config/config.js";
import type { AppAuth } from "../http/app.js";
import { browserRulesOf, type CorsOrigins } from "../http/browser-rules.js";
import { parseCidr } from "../http/client-address.js";
import type { AppEnv } from "../http/request-context.js";
import type { SecurityContact } from "../http/security-txt.js";
import type { WebBundle } from "../http/web.js";
import type { SnapshotService } from "../indexer/snapshot-service.js";
import type { RateLimits } from "../limits/limits.js";
import type { OperatorImages } from "../operator/images.js";
import type { LegalDocuments } from "../operator/legal.js";
import type { OperatorLists } from "../operator/lists.js";
import type { Showcase } from "../operator/showcase.js";
import { type ApiPorts, createApi } from "../roles/api.js";
import type { UsageStats } from "../stats/usage-recorder.js";
import { createFixtureHost, type FixtureHost } from "./fixture-host.js";
import type { FixtureLogin } from "./fixture-login.js";
import { recordingLogger } from "./logs.js";

// Test support: the `api` role wired to a fixture git host and a test database.

export const BASE_URL = "http://skillcdn.test";
/** The origin of a harness where people can sign in: signing in wants one origin, and a secure one. */
export const SIGN_IN_URL = "https://skillcdn.test";
/** The protocol revision without a handshake or a session, which a client has to ask for. */
export const CURRENT_REVISION = "2026-07-28";

export interface Harness {
  readonly app: Hono<AppEnv>;
  /** The app of the operator's own listener; `undefined` where the admin API has no port of its own. */
  readonly operator: Hono<AppEnv> | undefined;
  /** The audit record, for a test to read what a request left there. */
  readonly audit: Audit;
  readonly host: FixtureHost;
  /** The origin requests are made to: {@link SIGN_IN_URL} where people can sign in. */
  readonly origin: string;
  /** Access-log lines and everything else the server logged, as parsed JSON. */
  readonly logs: Record<string, unknown>[];
  readonly snapshots: SnapshotService;
  /** The operator's lists, for a test to vouch for, feature or block a repository. */
  readonly lists: OperatorLists;
  /** The landing showcase, for a test to write entries and uploads without the admin API. */
  readonly showcase: Showcase;
  /** The pictures of addresses, for a test to write them without the admin API. */
  readonly images: OperatorImages;
  /** The deployment's own pages, for a test to write them without the admin API. */
  readonly legal: LegalDocuments;
  /** What signing in is made of; `undefined` in a harness without it. */
  readonly auth: AppAuth | undefined;
  /** The accounts of the installation; `undefined` in a harness that keeps none. */
  readonly accounts: LocalAccounts | undefined;
  readonly usage: UsageEvent[];
  /**
   * An MCP client connected to an address, from `peer` (the socket address) when given. It
   * speaks the previous protocol era, as the SDK's client does unless told otherwise, and
   * {@link CURRENT_REVISION} when `revision` asks for it.
   */
  connect(
    address: string,
    options?: { readonly peer?: string; readonly revision?: "current" },
  ): Promise<Client>;
  /**
   * A request to the app, from `peer` (the socket address) when given. Without one the request
   * has no client address: nothing places it, and nothing limits it (ADR-0165). Given `host`,
   * a name or an address with or without a port, the request is addressed there in place of
   * the harness's own name, in its URL and in its `Host` header, as a client told that name
   * sends it (ADR-0177).
   */
  request(
    path: string,
    init?: RequestInit,
    options?: { readonly peer?: string; readonly host?: string },
  ): Promise<Response>;
  /** A request to the operator's app, as {@link request} is one to the app everyone reaches. */
  operatorRequest(
    path: string,
    init?: RequestInit,
    options?: { readonly peer?: string },
  ): Promise<Response>;
  /**
   * Signs a person of the fixture login in as their browser would, and answers with the Cookie
   * header that carries the session. The browser sends `headers` and connects from `peer` when
   * they are given.
   */
  signIn(
    person: string,
    browser?: { readonly headers?: Record<string, string>; readonly peer?: string },
  ): Promise<string>;
  /**
   * Signs an account of the installation in as its browser would, with its email and its
   * password, and answers with the Cookie header that carries the session.
   */
  signInAccount(
    email: string,
    password: string,
    browser?: { readonly headers?: Record<string, string>; readonly peer?: string },
  ): Promise<string>;
}

export interface HarnessOptions {
  /** The release the deployment was built as; left out, that of a build that was told none. */
  readonly version?: string;
  /** The token an app directory proves the hostname with; left out, the path is not there. */
  readonly openaiAppsChallenge?: string;
  /** Where a security report goes (`SECURITY_CONTACT`); left out, the deployment says nothing of it. */
  readonly securityContact?: SecurityContact;
  /** Whether the process says that it is stopping; left out, it never is. */
  readonly isShuttingDown?: () => boolean;
  readonly indexWaitMs?: number;
  /** Commits indexed at once by this process; 0 leaves indexing to another process. */
  readonly indexConcurrency?: number;
  /** The lowest reading-rules version served while a commit is rebuilt (ADR-0068). */
  readonly minServableIndexVersion?: number;
  /** How many indexes no ref holds are kept (ADR-0199); left out, every one. */
  readonly indexKeep?: KeepBounds;
  /** How much index the installation holds (ADR-0199), in bytes; left out, any amount. */
  readonly indexCapacityBytes?: number;
  /** The search across every pack (ADR-0070); left out, on with its defaults. */
  readonly hub?: HubConfig;
  /** The directory of packs served at `local` addresses (ADR-0071); left out, there is none. */
  readonly packsRoot?: string;
  /** Who reads the packs of that directory (ADR-0088): everyone unless said. */
  readonly packsAccess?: "public" | "token";
  /** Taking packs published to that directory (ADR-0173), within small limits unless said; left out, nothing is published. */
  readonly packsPublish?: Partial<PublishConfig>;
  readonly entitlements?: Entitlements;
  readonly host?: FixtureHost;
  /**
   * `none` for a deployment without a git host (ADR-0168): the fixture host is handed to
   * nothing, and a test sees on it that nothing was asked.
   */
  readonly gitHosts?: "none";
  /** False for a deployment without a landing (ADR-0168), whose front page is the browse page. */
  readonly landing?: boolean;
  /**
   * The origin visitors use (`PUBLIC_URL`). Left out, that of each request, and the harness's
   * own where people sign in.
   */
  readonly publicUrl?: string;
  /**
   * Which pages of other origins may read the deployment (`CORS_ORIGINS`, ADR-0177). Left out,
   * what a deployment that says nothing has: any with a git host, none without.
   */
  readonly corsOrigins?: CorsOrigins;
  /**
   * The names the deployment was told it is reached by (`ALLOWED_HOSTS`, ADR-0177). Left out, a
   * deployment without a git host is told the name the harness asks it under, and one with a
   * git host none, which answers under any.
   */
  readonly allowedHosts?: readonly string[];
  readonly trustedProxies?: readonly string[];
  readonly clientIpHeader?: string;
  /** Where a trusted proxy names the visitor's country; left out, no visitor is placed. */
  readonly clientCountryHeader?: string;
  /** What one client may ask in a time (ADR-0165); left out, the defaults. */
  readonly rateLimits?: RateLimits;
  /** Where a trusted proxy names the visitor's region and city; left out, neither is known. */
  readonly clientRegionHeader?: string;
  readonly clientCityHeader?: string;
  /** How long a session lasts without being used; thirty days when left out. */
  readonly sessionTtlMs?: number;
  /** How long a session that ended stays as a past sign-in; ninety days when left out. */
  readonly sessionHistoryMs?: number;
  /** The admin API's bearer token. Left out, there is no admin API. */
  readonly adminToken?: string;
  /**
   * The port of the admin API's own listener (ADR-0169). Given, the admin API is on the
   * operator's app and the app everyone reaches holds none of it; left out, on that one app.
   */
  readonly adminPort?: number;
  /** A loaded web build. Left out, the server has no UI. */
  readonly web?: WebBundle;
  /** Left out, nothing is counted. */
  readonly stats?: UsageStats;
  /** What fetching a picture (a social preview's, an icon) answers; left out, nothing is found. */
  readonly fetch?: (input: string, init: RequestInit) => Promise<Response>;
  /** How many social previews are drawn at once; the deployment's default when left out. */
  readonly socialConcurrency?: number;
  /** The git host's side of signing in. Given, people can sign in; left out, nobody can. */
  readonly login?: FixtureLogin;
  /**
   * True for an installation that keeps accounts of its own (ADR-0171), which sign in with an
   * email and a password. Not together with `login`.
   */
  readonly localAccounts?: boolean;
  /** What the hash of a password costs there; left out, next to nothing, so that tests are quick. */
  readonly passwordCost?: PasswordCost;
  /** What reads the git host's deliveries. Given, the harness receives the host's events. */
  readonly events?: GitHostEventSource;
  /** The time everything is told; the system's when left out. */
  readonly clock?: Clock;
  /** How long the git host's answer about what a person can see is believed. */
  readonly permissionTtlMs?: number;
  /** How long facts about a repository name and a moving ref are believed. */
  readonly ttlMs?: number;
  readonly accessTokenTtlMs?: number;
  readonly refreshTokenTtlMs?: number;
  /** What fetching a client's metadata document answers; left out, there is none anywhere. */
  readonly fetchClientDocument?: DocumentFetcher;
  /** What fetching an issuer's discovery document or key set answers; left out, there is none. */
  readonly fetchIssuerDocument?: DocumentFetcher;
  /** How many clients nobody has used may be stored; the built-in bound when left out. */
  readonly maxUnusedClients?: number;
  /** Where the embedding of indexed commits is queued; left out, nowhere. */
  readonly embedding?: ApiPorts["embedding"];
  /** The search by meaning; left out, the words answer alone. */
  readonly meaning?: ApiPorts["meaning"];
}

/** The session cookie a response set, as a Cookie header would carry it. */
function cookieOf(response: Response, name: string): string {
  const found = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0] ?? "")
    .find((pair) => pair.split("=")[0]?.endsWith(name) === true);
  if (found === undefined) {
    throw new Error(`the response set no ${name} cookie`);
  }
  return found;
}

export function createHarness(testDatabase: TestDatabase, options: HarnessOptions = {}): Harness {
  const host = options.host ?? createFixtureHost();
  const usage: UsageEvent[] = [];
  const { logger, lines: logs } = recordingLogger();
  const signsIn = options.login !== undefined || options.localAccounts === true;
  const origin = signsIn ? SIGN_IN_URL : BASE_URL;
  const ttlMs = options.ttlMs ?? 60_000;
  const publicUrl = options.publicUrl ?? (signsIn ? origin : undefined);
  const hostless = options.gitHosts === "none";
  const { app, operator, audit, snapshots, lists, showcase, images, legal, auth, accounts } =
    createApi(
      {
        version: options.version,
        openaiAppsChallenge: options.openaiAppsChallenge,
        securityContact: options.securityContact,
        mounts: { repoTtlMs: ttlMs, refTtlMs: ttlMs },
        hub: options.hub,
        packs:
          options.packsRoot === undefined
            ? undefined
            : {
                root: options.packsRoot,
                access: options.packsAccess ?? "public",
                ...(options.packsPublish === undefined
                  ? {}
                  : {
                      publish: {
                        maxBytes: 8 * 1024 * 1024,
                        maxFileBytes: 1024 * 1024,
                        maxFiles: 200,
                        keep: 3,
                        timeoutMs: 900_000,
                        recordMs: undefined,
                        ...options.packsPublish,
                      },
                    }),
              },
        web: {
          ...(publicUrl === undefined ? {} : { publicUrl }),
          socialConcurrency: options.socialConcurrency,
          ...(options.landing === false ? { tags: { landingSections: [] } } : {}),
        },
        ...(options.login === undefined
          ? {}
          : {
              auth: {
                secret: "a secret for tests, long enough to be one",
                sessionTtlMs: options.sessionTtlMs ?? 30 * 86_400_000,
                sessionHistoryMs: options.sessionHistoryMs ?? 90 * 86_400_000,
                accessTokenTtlMs: options.accessTokenTtlMs ?? 3_600_000,
                refreshTokenTtlMs: options.refreshTokenTtlMs ?? 30 * 86_400_000,
                permissionTtlMs: options.permissionTtlMs ?? 60_000,
                ...(options.maxUnusedClients === undefined
                  ? {}
                  : { maxUnusedClients: options.maxUnusedClients }),
              },
            }),
        ...(options.localAccounts === true
          ? {
              accounts: {
                secret: "a secret for tests, long enough to be one",
                sessionTtlMs: options.sessionTtlMs ?? 30 * 86_400_000,
                sessionHistoryMs: options.sessionHistoryMs ?? 90 * 86_400_000,
                passwordCost: options.passwordCost ?? { ln: 4, r: 8, p: 1 },
              },
            }
          : {}),
        http: {
          trustedProxies: (options.trustedProxies ?? []).flatMap((text) => parseCidr(text) ?? []),
          clientIpHeader: options.clientIpHeader ?? "x-forwarded-for",
          clientCountryHeader: options.clientCountryHeader,
          clientRegionHeader: options.clientRegionHeader,
          clientCityHeader: options.clientCityHeader,
          requestIdHeader: "x-request-id",
          accessLog: true,
          ...browserRulesOf({
            gitHost: !hostless,
            corsOrigins: options.corsOrigins,
            allowedHosts:
              options.allowedHosts ?? (hostless ? [new URL(origin).hostname] : undefined),
            publicUrl,
          }),
        },
        rateLimits: options.rateLimits,
        admin: { token: options.adminToken, port: options.adminPort },
        indexing: {
          waitMs: options.indexWaitMs ?? 10_000,
          concurrency: options.indexConcurrency ?? 2,
          leaseMs: 60_000,
          ahead: { scope: "none", intervalMs: 900_000, limit: 50 },
          retentionMs: 0,
          keep: options.indexKeep ?? { perRepository: 0, perAccount: 0 },
          capacityBytes: options.indexCapacityBytes ?? 0,
          minServableIndexVersion: options.minServableIndexVersion,
          limits: {
            maxTreeEntries: 1000,
            maxIndexedFiles: 100,
            maxIndexedFileBytes: 262_144,
            maxIndexedTotalBytes: 1_048_576,
            maxReadableFileBytes: 4096,
            maxArchiveBytes: 10_000_000,
          },
        },
      },
      {
        database: testDatabase.database,
        gitHost: hostless ? undefined : host,
        directory: hostless ? undefined : host,
        login: options.login,
        events: options.events,
        clock: options.clock ?? { now: () => new Date() },
        entitlements: options.entitlements ?? allowEverything,
        usage: { record: (event) => usage.push(event) },
        logger,
        isShuttingDown: options.isShuttingDown ?? (() => false),
        web: options.web,
        stats: options.stats,
        embedding: options.embedding,
        meaning: options.meaning,
        // Tests never leave the process: a picture is found only when a test hands one in, and a
        // client's document only when a test serves one.
        fetch: options.fetch ?? (async () => new Response(null, { status: 404 })),
        fetchClientDocument:
          options.fetchClientDocument ??
          (async () => {
            throw new Error("no such document");
          }),
        fetchIssuerDocument:
          options.fetchIssuerDocument ??
          (async () => {
            throw new Error("no such document");
          }),
      },
    );
  /** What the server is told of the socket a request arrived on: the address at its other end. */
  const socketOf = (peer: string | undefined) =>
    peer === undefined ? undefined : { incoming: { socket: { remoteAddress: peer } } };
  const request = async (
    path: string,
    init?: RequestInit,
    from: { readonly peer?: string; readonly host?: string } = {},
  ) => {
    if (from.host === undefined) {
      return app.fetch(new Request(`${origin}${path}`, init), socketOf(from.peer));
    }
    // A server reads where a request is addressed from its Host header, and builds its URL of it.
    const headers = new Headers(init?.headers);
    headers.set("host", from.host);
    return app.fetch(
      new Request(`http://${from.host}${path}`, { ...init, headers }),
      socketOf(from.peer),
    );
  };
  return {
    app,
    operator,
    audit,
    host,
    origin,
    logs,
    snapshots,
    lists,
    showcase,
    images,
    legal,
    auth,
    accounts,
    usage,
    request,
    async operatorRequest(path, init, from = {}) {
      if (operator === undefined) {
        throw new Error("the admin API has no listener of its own on this harness");
      }
      return operator.fetch(new Request(`${origin}${path}`, init), socketOf(from.peer));
    },
    async connect(address, options = {}) {
      const client = new Client(
        { name: "skillcdn-test", version: "0.0.0" },
        // Pinned, so that a server which stopped speaking the revision fails the test instead
        // of being talked to in the previous era.
        options.revision === "current"
          ? { versionNegotiation: { mode: { pin: CURRENT_REVISION } } }
          : {},
      );
      const env = socketOf(options.peer);
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`${origin}${address}`), {
          fetch: async (input, init) => app.fetch(new Request(input, init), env),
        }),
      );
      return client;
    },
    async signIn(person, browser = {}) {
      const { login } = options;
      if (login === undefined) {
        throw new Error("nobody can sign in on this harness");
      }
      const begun = await request(
        AUTH_ROUTES.login,
        { headers: browser.headers ?? {} },
        browser.peer === undefined ? undefined : { peer: browser.peer },
      );
      const state = new URL(begun.headers.get("location") ?? "").searchParams.get("state") ?? "";
      const done = await request(
        `${AUTH_ROUTES.callback}?code=${login.codeFor(person, state)}&state=${state}`,
        { headers: { ...browser.headers, cookie: cookieOf(begun, "skillcdn_login") } },
        browser.peer === undefined ? undefined : { peer: browser.peer },
      );
      return cookieOf(done, "skillcdn_session");
    },
    async signInAccount(email, password, browser = {}) {
      const answered = await request(
        AUTH_ROUTES.localLogin,
        {
          method: "POST",
          headers: { ...browser.headers, origin, "content-type": "application/json" },
          body: JSON.stringify({ email, password }),
        },
        browser.peer === undefined ? undefined : { peer: browser.peer },
      );
      if (answered.status !== 200) {
        throw new Error(`the sign-in was answered ${answered.status}`);
      }
      return cookieOf(answered, "skillcdn_session");
    },
  };
}
