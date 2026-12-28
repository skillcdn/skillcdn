import { createHash } from "node:crypto";
import { createMcpHandler } from "@modelcontextprotocol/server";
import {
  ACCOUNT_PAGE_PATH,
  type Address,
  accountAvatarUrl,
  BADGE_ROUTE,
  browseBody,
  type Clock,
  CONNECT_PAGE_PATH,
  CONSENT_PAGE_PATH,
  DOCS_PAGE_PATH,
  EXPLORE_PAGE_PATH,
  findBody,
  formatAddress,
  formatOwnerPath,
  type GitHostEventSource,
  type GitHostLogin,
  HUB_MAX_LIMIT,
  hubBody,
  ICON_ROUTE,
  ICON_SIZE,
  isGitHostAddress,
  isGitHostKey,
  LEGAL_DOCUMENT_KINDS,
  LEGAL_PAGE_PATHS,
  type LegalDocumentKind,
  LOCAL_HOST_KEY,
  localOwnerOfPath,
  MANAGE_PAGE_PATH,
  MAX_QUERY_LENGTH,
  MAX_REPO_PATH_LENGTH,
  MEDIA_ROUTE,
  normalizeSearchTerm,
  parseAddress,
  parseOwnerPath,
  REPO_TOKEN_PREFIX,
  REST_FEATURED_SKILL_NAMES,
  REST_MOUNT_LIST_LIMIT,
  REST_PACKS_DEFAULT_LIMIT,
  type RepoCoordinates,
  RequestLimitedError,
  type RestErrorCode,
  type RestMount,
  type RestPacks,
  type RestRepositoryCard,
  type RestShowcase,
  type RestSkill,
  renderBrandBadge,
  SEARCH_PAGE_PATH,
  SEARCH_QUERY_PARAM,
  SOCIAL_ROUTE,
  type SocialCard,
  START_PAGE_PATH,
  searchPagePath,
  searchTermOfPath,
  skillOutcome,
} from "@skillcdn/core";
import {
  type Database,
  getSchemaStatus,
  isStatementTimeout,
  listKeptRepositories,
  measureIndexes,
  type UserRecord,
} from "@skillcdn/db";
import { type Reader, ReaderInputError } from "@skillcdn/reader";
import { createHubServer, SURFACE_TTL_MS } from "@skillcdn/serve";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import * as z from "zod";
import type { Audit } from "../audit/audit.js";
import type { AutoConnect } from "../auth/auto-connect.js";
import type { Connections } from "../auth/connections.js";
import { CredentialsLostError, type UserCredentials } from "../auth/credentials.js";
import { type LocalAccounts, type PackReading, readingCovers } from "../auth/local-accounts.js";
import type { Login } from "../auth/login.js";
import {
  type AuthorizationServer,
  type BearerOutcome,
  INVALID_TOKEN_DESCRIPTION,
} from "../auth/oauth/authorization-server.js";
import type { OAuthClients } from "../auth/oauth/clients.js";
import type { PackTokens } from "../auth/pack-tokens.js";
import type { RepoTokens } from "../auth/repo-tokens.js";
import type { Sessions } from "../auth/sessions.js";
import type {
  PackOfDirectory,
  PackVisibility,
  PackVisibilityView,
} from "../directory/pack-visibility.js";
import type { HostEvents } from "../events/host-events.js";
import type { SnapshotService } from "../indexer/snapshot-service.js";
import type { EmbeddingReads } from "../jobs/reads.js";
import type { Limits } from "../limits/limits.js";
import type { Logger } from "../logger.js";
import { createMountServer, type ToolDependencies, usageHooksOf } from "../mcp/tools.js";
import { type Mount, MountError, type MountService, type Viewer } from "../mounts/mount-service.js";
import type { OperatorImages } from "../operator/images.js";
import type { LegalDocuments } from "../operator/legal.js";
import type { OperatorLists } from "../operator/lists.js";
import type { Showcase } from "../operator/showcase.js";
import { OwnerNotFoundError, type OwnerService } from "../owners/owner-service.js";
import type { Publishing } from "../publish/publishing.js";
import type { PublishReads } from "../publish/reads.js";
import { SearchBusyError } from "../search/cache.js";
import {
  answeredInFull,
  type HubSearch,
  type SearchedPack,
  type SearchScope,
} from "../search/hub.js";
import {
  type DrawnCard,
  namesSomething,
  SocialCardBusyError,
  type SocialCards,
} from "../social/cards.js";
import { type PictureFetcher, rasterImageType } from "../social/pictures.js";
import { UsageReads } from "../stats/usage-reads.js";
import { SERVER_NAME } from "../version.js";
import { registerAccountTokens } from "./account-tokens.js";
import { type KeptIndexes, purgeByAddress, registerAdmin } from "./admin.js";
import { registerAuth } from "./auth.js";
import { answeredUnder, corsOf } from "./browser-guard.js";
import type { BrowserRules } from "./browser-rules.js";
import type { ClientAddressResolver } from "./client-address.js";
import { isCrawler } from "./crawlers.js";
import { limitedResponse } from "./limited.js";
import { registerLocalAuth } from "./local-auth.js";
import { registerLocalConnect } from "./local-connect.js";
import { registerManage } from "./manage.js";
import { createPackListing, type PacksQuery } from "./pack-listing.js";
import { registerPacks } from "./packs.js";
import { type AppEnv, clientPlaceOf, requestContext } from "./request-context.js";
import {
  CREDENTIALS_VARY,
  hostFailure,
  mountBody,
  type RestDependencies,
  registerRest,
  repositoryCard,
  searchCacheControl,
} from "./rest.js";
import { SECURITY_TXT_PATH, type SecurityContact, securityTxt } from "./security-txt.js";
import {
  type AddressData,
  bytesResponse,
  type WebBundle,
  type WebRequest,
  wantsHtml,
} from "./web.js";
import { registerWebhooks } from "./webhooks.js";

/** What signing in is made of, on a deployment where people can (docs/specs/permissions.md). */
export interface AppAuth {
  /** The origin people use: where tokens are issued, and where the git host sends people back. */
  readonly origin: string;
  readonly sessions: Sessions;
  readonly login: Login;
  readonly authorization: AuthorizationServer;
  readonly clients: OAuthClients;
  /** The tokens people make for agents that have nobody to sign in. */
  readonly tokens: RepoTokens;
  /** Commands connecting with a code a person approves, which end in such a token. */
  readonly connections: Connections;
  /** What people allow an organization's members to read through apps, as them (ADR-0153). */
  readonly autoConnect: AutoConnect;
  readonly credentials: UserCredentials;
  readonly hostLogin: GitHostLogin;
  readonly clock: Clock;
  /** Whether the person administers the repository at the host, asked of the host as them. */
  readonly administers: (user: UserRecord, coordinates: RepoCoordinates) => Promise<boolean>;
  /** What an administrator asks of a repository's index: that it be indexed now (ADR-0064). */
  readonly index: Pick<EmbeddingReads, "designate">;
}

/**
 * What the accounts of an installation sign in with, where it keeps its own (ADR-0171): an email
 * and a password, checked here and not at a git host.
 */
export interface AppAccounts {
  /** The origin people use, which every request that signs in or changes something comes from. */
  readonly origin: string;
  readonly sessions: Sessions;
  readonly accounts: LocalAccounts;
  /** What an administrator asks of the index: that a pack of the directory be read now (ADR-0172). */
  readonly embeddings: EmbeddingReads;
  /** Commands connecting with a code an account approves, which end in a pack token (ADR-0179). */
  readonly connections: Connections;
}

export interface AppDependencies {
  readonly database: Database;
  /** Signing in and what stands on it. Left out, nobody signs in and every request is nobody's. */
  readonly auth: AppAuth | undefined;
  /**
   * The accounts of the installation and their sign-in (ADR-0171). Left out, it keeps none.
   * Never beside `auth`: people sign in at a git host or as accounts of the installation.
   */
  readonly accounts?: AppAccounts | undefined;
  /** What one client may ask in a time, and the request it is counted for (ADR-0165). */
  readonly rateLimits: Limits;
  /** The record of what was done through the doors of the deployment (ADR-0170). */
  readonly audit: Audit;
  /** The search across every pack (ADR-0070), at the root and on the REST API; left out, neither is there. */
  readonly hub: HubSearch | undefined;
  /**
   * How the pages and the REST route of that search are kept (ADR-0075): for how long a cache
   * may hold an answer, and which terms' pages the sitemap lists. Left out, nothing is kept.
   */
  readonly search?:
    | { readonly cacheMs: number; readonly sitemapTerms: readonly string[] }
    | undefined;
  /** The bytes of a file of a pack of the deployment's own directory, for the `raw` route (ADR-0077). */
  readonly rawFile?: RestDependencies["rawFile"];
  /**
   * The git host's events and what applies them (ADR-0038). Left out, the deployment receives
   * none, and what it remembers ends when its time is up.
   */
  readonly webhooks:
    | { readonly source: GitHostEventSource; readonly events: HostEvents }
    | undefined;
  /** The pages of accounts; left out where the git host's directory is not wired. */
  readonly owners: OwnerService | undefined;
  readonly mounts: MountService;
  readonly snapshots: SnapshotService;
  /**
   * How much index the installation holds before a commit that has none is given none
   * (ADR-0199), for the listing that says how much it holds. Left out or 0, there is no bound.
   */
  readonly indexCapacityBytes?: number | undefined;
  readonly reader: Reader<Mount>;
  readonly tools: ToolDependencies;
  /** The operator's lists: what is featured, vouched for and blocked (ADR-0026). */
  readonly lists: OperatorLists;
  /** The landing showcase and its uploads (ADR-0028). */
  readonly showcase: Showcase;
  /** The pictures the operator gives addresses (ADR-0031). */
  readonly images: OperatorImages;
  /** The deployment's own pages: its terms and its privacy policy (ADR-0029). */
  readonly legal: LegalDocuments;
  /**
   * The admin API, when a token is configured; without one it does not exist. It is registered
   * on `on`, the app of the operator's own listener, where there is one, and then this app holds
   * nothing of it (ADR-0169); left out, on this app.
   */
  readonly admin:
    | {
        readonly token: string;
        readonly embeddings: EmbeddingReads;
        readonly on?: Hono<AppEnv> | undefined;
      }
    | undefined;
  /**
   * The token an app directory gave the operator to prove the hostname with, answered at
   * `/.well-known/openai-apps-challenge`. Left out, nothing is there.
   */
  readonly openaiAppsChallenge?: string | undefined;
  /**
   * Where a security report goes, as the operator said it, answered as the file of RFC 9116 at
   * `/.well-known/security.txt`. Left out, nothing is there.
   */
  readonly securityContact?: SecurityContact | undefined;
  /**
   * The tokens of the packs of the deployment's directory (ADR-0088, ADR-0173), which read a
   * private pack among them. Left out, as without a directory, every pack of one is served to
   * everyone and none is guarded.
   */
  readonly packTokens?: PackTokens | undefined;
  /**
   * Who reads each pack of the deployment's directory (ADR-0180): read on every request that
   * needs it, once for the request. Left out, every pack is public.
   */
  readonly packVisibility?: PackVisibility | undefined;
  /**
   * The deployment's own directory of packs, for the listing of them (ADR-0168): where it is,
   * and for how long its names are kept. Left out, the deployment has none and lists nothing.
   */
  readonly packs?: { readonly root: string; readonly namesTtlMs: number } | undefined;
  /**
   * Whether the deployment has a landing (ADR-0168); left out, it has. Without one the browse
   * page is the front page, and the pages that stand beside a landing lead there.
   */
  readonly landing?: boolean | undefined;
  /**
   * What a browser may be used for (ADR-0177): the pages of which other origins may read the
   * deployment, and the names it answers under. Left out, a page of any origin, under any name.
   */
  readonly browsers?: BrowserRules | undefined;
  /**
   * Taking packs published to the directory (ADR-0173): what publishes, the tokens the operator
   * made, of which one that may publish at an address does, and how much of a body is received.
   * Left out, the routes are not there.
   */
  readonly publishing?:
    | { readonly service: Publishing; readonly tokens: PackTokens; readonly maxBytes: number }
    | undefined;
  /** What the operator reads of the packs of the directory, where the deployment has one. */
  readonly packReads?: PublishReads | undefined;
  /** A build of the web UI to serve. Left out, the server is MCP and REST only. */
  readonly web: WebBundle | undefined;
  /** Draws the social previews of addresses (ADR-0032); nothing to draw without the web UI. */
  readonly social: SocialCards | undefined;
  /** Fetches the owner's picture from the git host, for the icon of an address's MCP server. */
  readonly pictures: PictureFetcher;
  readonly logger: Logger;
  readonly requests: {
    readonly addresses: ClientAddressResolver;
    readonly requestIdHeader: string;
    /** Where a trusted proxy names the visitor's country; left out, no visitor is placed. */
    readonly clientCountryHeader?: string | undefined;
    /** Where a trusted proxy names the visitor's region and city, as text. */
    readonly clientRegionHeader?: string | undefined;
    readonly clientCityHeader?: string | undefined;
    readonly accessLog: boolean;
    readonly newRequestId: () => string;
    readonly now: () => number;
  };
  /** True once shutdown has begun: readiness fails so that the platform stops sending traffic. */
  readonly isShuttingDown: () => boolean;
}

/** JSON-RPC messages are small. This is the ceiling for anything a client may send. */
const MAX_REQUEST_BYTES = 1024 * 1024;
/** The routes of addresses: a repository of a git host, and a pack of the deployment's own directory (ADR-0071). */
const ADDRESS_ROUTES = ["/gh/*", "/local/*"] as const;
/**
 * Where ChatGPT's app directory reads the token it gave whoever lists an address of this host,
 * to see that they control the hostname (deploy/README.md, "Listing an address in an app
 * directory").
 */
const OPENAI_APPS_CHALLENGE_PATH = "/.well-known/openai-apps-challenge";
/** The header under which the route names a request to the MCP handler; never a client's to set. */
const RESOLVED_HEADER = "x-skillcdn-resolved";
const pageQuery = z.object({
  skill: z.string().min(1).max(MAX_REPO_PATH_LENGTH).optional(),
  file: z.string().min(1).max(MAX_REPO_PATH_LENGTH).optional(),
  path: z.string().max(MAX_REPO_PATH_LENGTH).optional(),
  q: z.string().max(MAX_QUERY_LENGTH).optional(),
  query: z.string().max(MAX_QUERY_LENGTH).optional(),
});

/**
 * The handshake of the earlier protocol revisions, as far as the statistics care: a client
 * names its app there, on a request of its own that no tool sees, and in stateless serving the
 * server instance that answers it is not the one that answers the calls. The SDK validates the
 * message in full; this reads one field of it, and nothing here decides anything.
 */
const initializeMessage = z.looseObject({
  method: z.literal("initialize"),
  params: z.looseObject({ clientInfo: z.looseObject({ name: z.string().max(400) }) }),
});

/** The name the client app gave itself in a handshake, when the body is one; else nothing. */
function clientAppOf(body: string): string | undefined {
  if (!body.includes("initialize")) {
    return undefined;
  }
  try {
    const parsed = initializeMessage.safeParse(JSON.parse(body));
    return parsed.success ? parsed.data.params.clientInfo.name : undefined;
  } catch {
    return undefined;
  }
}

const STATUS_BY_REASON = {
  repo_not_found: 404,
  ref_not_found: 404,
  not_allowed: 403,
  rate_limited: 503,
  unavailable: 503,
} as const;

/**
 * What a request that names itself a crawler is told about an address the deployment holds no
 * index of (ADR-0144): why, and what gets the address read, so that a tool taken for a crawler
 * by its name knows what to change.
 */
const NOT_READ_MESSAGE =
  "This deployment holds no index of the address, and a request that names itself a crawler starts none. A request under another User-Agent, or one that presents a token, has it read.";

/**
 * The sitemap lists the pages of the build, the featured addresses and the repositories the
 * operator vouches for (ADR-0026): asking for an address puts nothing into it.
 */
const SITEMAP_CACHE_MS = 10 * 60_000;

function errorBody(code: RestErrorCode, message: string) {
  return { error: { code, message } };
}

/**
 * The app of the operator's own listener (ADR-0169): a request's id and address and the access
 * log, as on the listener everyone reaches, and nothing else until the admin API is registered
 * on it. Whatever is not the admin API is nothing here: no page, no address, no probe.
 */
export function createOperatorApp(
  dependencies: Pick<AppDependencies, "logger" | "requests">,
): Hono<AppEnv> {
  const { logger } = dependencies;
  const app = new Hono<AppEnv>();
  app.use(requestContext({ logger, ...dependencies.requests }));
  app.notFound((c) => c.json(errorBody("not_found", "There is nothing at this path."), 404));
  app.onError((error, c) => {
    if (error instanceof RequestLimitedError) {
      return limitedResponse(c, error);
    }
    logger.error({ err: error, requestId: c.get("requestId") }, "unhandled request error");
    return c.json(errorBody("internal", "The request could not be served."), 500);
  });
  return app;
}

export function createApp(dependencies: AppDependencies): Hono<AppEnv> {
  const { database, mounts, snapshots, reader, tools, logger, isShuttingDown, web } = dependencies;
  const { auth, rateLimits } = dependencies;
  /** The sessions of whoever signs in here: people of a git host, or accounts of the installation. */
  const sessions = auth?.sessions ?? dependencies.accounts?.sessions;
  /** Where the pages of this deployment are, as far as a request can tell. */
  const originOf = (url: string): string => tools.publicUrl ?? new URL(url).origin;
  const webRequestOf = (c: Context<AppEnv>): WebRequest => ({
    method: c.req.method,
    url: new URL(c.req.url),
    headers: c.req.raw.headers,
    country: c.get("clientCountry"),
  });
  /** The deployment's own pages that have been written (ADR-0029); none when unreadable. */
  const writtenPages = async (): Promise<readonly LegalDocumentKind[]> => {
    try {
      return await dependencies.legal.written();
    } catch (error) {
      logger.warn({ err: error }, "the deployment's own pages could not be read");
      return [];
    }
  };
  /** A request that may be answered with a page, which links to the deployment's own pages. */
  const pageRequestOf = async (c: Context<AppEnv>): Promise<WebRequest> => ({
    ...webRequestOf(c),
    legal: await writtenPages(),
  });
  const app = new Hono<AppEnv>();
  app.use(requestContext({ logger, ...dependencies.requests }));
  // Who the request is counted as, for what it starts further in (ADR-0165): the person its
  // session is, asked only when something is counted, and its client address otherwise. A
  // token that names a person says so where it is read (`presentedBearer`).
  app.use((c, next) => {
    const cookie = c.req.header("cookie");
    return rateLimits.run(
      {
        address: c.get("clientAddress"),
        person:
          sessions?.carriedBy(cookie) === true
            ? async () => (await sessions.resolve(cookie))?.id
            : undefined,
      },
      next,
    );
  });
  // Who reads which pack of the directory is read once a request, and anew for every request
  // (ADR-0180): a change holds from the next request on, in every process.
  const { packVisibility } = dependencies;
  if (packVisibility !== undefined) {
    app.use((_c, next) => packVisibility.run(next));
  }

  // The MCP handler builds a server per request. The mount it serves is resolved by the route
  // below before the handler runs, for whoever the request is for, and handed over through this
  // map: the route gives the request a key of its own making in a header, which is how the
  // handler's copy of the request still names it. Whatever a client sent under that name is
  // overwritten, so a key is never one a client chose.
  const resolvedFor = new Map<
    string,
    { mount: Mount; requestId: string; origin: string; clientAddress: string | undefined }
  >();
  const mcp = createMcpHandler(
    async (context) => {
      const request = context.requestInfo;
      const key = request?.headers.get(RESOLVED_HEADER);
      const resolved = key === null || key === undefined ? undefined : resolvedFor.get(key);
      let mount = resolved?.mount;
      if (mount === undefined && request !== undefined) {
        // Nothing was handed over: resolved as nobody in particular, which is what is public.
        const parsed = parseAddress(new URL(request.url).pathname);
        mount = parsed.ok ? await mounts.resolve(parsed.value) : undefined;
      }
      if (mount === undefined || request === undefined) {
        throw new Error("no mount was resolved for this request");
      }
      return await createMountServer(
        mount,
        { ...tools, logger: tools.logger.child({ requestId: resolved?.requestId }) },
        {
          origin: resolved?.origin ?? originOf(request.url),
          clientAddress: resolved?.clientAddress,
        },
      );
    },
    {
      onerror: (error) => logger.warn({ err: error }, "mcp handler error"),
    },
  );

  app.get("/healthz", (c) => c.json({ status: "ok" }));

  app.get("/readyz", async (c) => {
    c.header("cache-control", "no-store");
    if (isShuttingDown()) {
      return c.json({ status: "shutting_down" }, 503);
    }
    if (!(await database.ping())) {
      return c.json({ status: "database_unreachable" }, 503);
    }
    const schema = await getSchemaStatus(database);
    return schema.current
      ? c.json({ status: "ready" })
      : c.json({ status: "schema_behind", expected: schema.expected }, 503);
  });

  // Everything from here on is answered only under a name of the deployment's own, where it
  // keeps to its names (ADR-0177). The two probes above are answered under any: whatever asks
  // them asks by address, or by a name of its own.
  const { browsers } = dependencies;
  if (browsers?.hostNames !== undefined) {
    app.use(answeredUnder(browsers.hostNames));
  }
  /** The CORS of a route, for the origins the deployment lets read: said here and nowhere else. */
  const crossOrigin = corsOf(browsers?.corsOrigins ?? "*");

  // The proof of the hostname for an app directory: the operator's token as plain text and
  // nothing else, since the directory compares what it reads. Nobody keeps the answer: a cache
  // in front that held it, or the absence of one, would fail the check the operator asks for
  // right after setting the token. Without a token the path is like any other that is nothing.
  const { openaiAppsChallenge } = dependencies;
  if (openaiAppsChallenge !== undefined) {
    app.on(["GET", "HEAD"], OPENAI_APPS_CHALLENGE_PATH, (c) =>
      c.text(openaiAppsChallenge, 200, {
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      }),
    );
  }

  // Where a security report goes (RFC 9116): the operator's contacts as the file the RFC
  // describes, written for every request, since it says until when it holds from the moment it
  // was asked for; so nobody keeps the answer. It is the same for everyone and reads nothing:
  // no session, no address, nothing that is counted for a client or as the use of a pack. Where
  // it is, it says from the origin the operator named, never from the name a request was
  // addressed to. Without a contact the path is like any other that is nothing.
  const { securityContact } = dependencies;
  if (securityContact !== undefined) {
    app.on(["GET", "HEAD"], SECURITY_TXT_PATH, (c) =>
      c.body(
        securityTxt(securityContact, { publicUrl: tools.publicUrl, now: tools.clock.now() }),
        200,
        {
          "content-type": "text/plain; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
        },
      ),
    );
  }

  const startIndexing = (mount: Mount): void => {
    snapshots.warm(mount).catch((error: unknown) => {
      // Not started for this client now (ADR-0165): the read that follows says so.
      if (error instanceof RequestLimitedError) {
        return;
      }
      logger.warn(
        { err: error, address: formatAddress(mount.address) },
        "could not start indexing",
      );
    });
  };

  /**
   * What a look at an address may set going (ADR-0074). A person's or an agent's reads the
   * repository it names. A crawler's, or the preview of a link someone shared, reads nothing,
   * and for a name the deployment has not read it does not even ask the git host: `undefined`
   * then, for the route to answer with what it has without the repository.
   */
  const lookOf = async (
    c: Context<AppEnv>,
    address: Address,
  ): Promise<{ readonly indexes: boolean } | undefined> => {
    if (!isCrawler(c.req.header("user-agent"))) {
      return { indexes: true };
    }
    return (await mounts.knowsPublicly(address)) ? { indexes: false } : undefined;
  };

  /**
   * The mount as a look may read it: a person's or an agent's starts indexing its commit, and a
   * crawler's is served what is indexed already and starts nothing, reading included.
   */
  const mountFor = (mount: Mount, look: { readonly indexes: boolean }): Mount => {
    if (look.indexes) {
      startIndexing(mount);
      return mount;
    }
    return { ...mount, startsIndexing: false };
  };

  /**
   * Who a page or a REST request is for: whoever its cookie says is signed in. A request that
   * carries no session is nobody's and has no viewer; one that does is only asked whose it is
   * when it matters, which for a repository known to be public is never.
   */
  const sessionViewer = (c: Context<AppEnv>): Viewer | undefined => {
    const cookie = c.req.header("cookie");
    return auth?.sessions.carriedBy(cookie) === true
      ? () => auth.sessions.resolve(cookie, clientPlaceOf(c))
      : undefined;
  };

  /**
   * What the account signed in on a request reads of the directory's packs, where they are read
   * with a token only (ADR-0172): asked once a request, and nothing for a request that carries
   * no session, which costs nothing to tell.
   */
  const readings = new WeakMap<Request, Promise<PackReading>>();
  const accountReading = (c: Context<AppEnv>): Promise<PackReading> => {
    const local = dependencies.accounts;
    const cookie = c.req.header("cookie");
    if (local === undefined || !local.sessions.carriedBy(cookie)) {
      return Promise.resolve(undefined);
    }
    let reading = readings.get(c.req.raw);
    if (reading === undefined) {
      reading = local.sessions
        .resolve(cookie, clientPlaceOf(c))
        .then((user) => (user === undefined ? undefined : local.accounts.reading(user.id)));
      readings.set(c.req.raw, reading);
    }
    return reading;
  };

  /**
   * Resolves an address for the pages and the REST API. A person the git host no longer vouches
   * for is nobody, and to nobody what is not public does not exist.
   */
  const resolveFor = async (address: Address, viewer: Viewer | undefined): Promise<Mount> => {
    try {
      return await mounts.resolve(address, viewer);
    } catch (error) {
      if (error instanceof CredentialsLostError) {
        throw new MountError("repo_not_found", "Nothing was found at this address.", {
          cause: error,
        });
      }
      throw error;
    }
  };

  /** The answer to an address that did not resolve, as the REST API and MCP give it. */
  const resolutionFailure = (c: Context<AppEnv>, address: Address, error: unknown): Response => {
    if (error instanceof MountError) {
      if (error.retryAfterSeconds !== undefined) {
        c.header("retry-after", String(error.retryAfterSeconds));
      }
      // Missing and forbidden repositories share one code and one message.
      return c.json(errorBody(error.code, error.detail), STATUS_BY_REASON[error.reason]);
    }
    if (error instanceof RequestLimitedError) {
      return limitedResponse(c, error);
    }
    logger.error(
      { err: error, address: formatAddress(address), requestId: c.get("requestId") },
      "mount resolution failed",
    );
    return c.json(errorBody("internal", "The request could not be served."), 500);
  };

  /**
   * The credential a request presents in its `authorization` header, read as the MCP endpoint
   * reads it (docs/specs/permissions.md): a repository token is good at every address of its
   * repository and of nothing else, an access token at the one address it was issued for, and a
   * header that is not a bearer credential is one that is no good. A token issued for an identity
   * assertion is good only while its address names the repository it was issued for (ADR-0153).
   */
  const presentedBearer = async (
    authorized: AppAuth,
    address: Address,
    header: string | undefined,
  ): Promise<{ bearer: BearerOutcome; onlyRepo: string | undefined }> => {
    const presented = /^Bearer\s+(\S+)$/i.exec(header?.trim() ?? "")?.[1];
    if (presented?.startsWith(REPO_TOKEN_PREFIX) === true) {
      const access = await authorized.tokens.verify(presented, address);
      if (access !== undefined) {
        rateLimits.person(access.user.id);
      }
      return {
        bearer:
          access === undefined
            ? { status: "invalid", description: INVALID_TOKEN_DESCRIPTION }
            : { status: "valid", user: access.user, onlyRepo: access.repoId },
        onlyRepo: access?.repoId,
      };
    }
    const bearer = await authorized.authorization.verify(header, address);
    // What the request starts is counted for the person its token names (ADR-0165).
    if (bearer.status === "valid") {
      rateLimits.person(bearer.user.id);
    }
    return { bearer, onlyRepo: bearer.status === "valid" ? bearer.onlyRepo : undefined };
  };

  /**
   * Resolves an address for a program that presents a token of this deployment on the REST API
   * (docs/specs/rest.md#authorization, ADR-0052): the answers of the MCP endpoint. A request
   * without any credential never gets here; it is nobody's, as a page's is.
   */
  const tokenMountAt = async (
    c: Context<AppEnv>,
    authorized: AppAuth,
    address: Address,
    header: string,
  ): Promise<Mount | Response> => {
    const refuse = (description: string): Response => {
      c.header(
        "www-authenticate",
        authorized.authorization.challenge(formatAddress(address), {
          code: "invalid_token",
          description,
        }),
      );
      return c.json(errorBody("auth.invalid_token", description), 401);
    };
    const { bearer, onlyRepo } = await presentedBearer(authorized, address, header);
    const user = bearer.status === "valid" ? bearer.user : undefined;
    try {
      const mount = await mounts.resolve(
        address,
        user === undefined ? undefined : async () => user,
      );
      // The name the token was made under means another repository by now: the token is not
      // this repository's. What everyone is served is served all the same.
      if (
        onlyRepo !== undefined &&
        onlyRepo !== mount.repo.id &&
        mount.repo.repository.visibility !== "public"
      ) {
        return refuse(INVALID_TOKEN_DESCRIPTION);
      }
      startIndexing(mount);
      return mount;
    } catch (error) {
      if (error instanceof CredentialsLostError) {
        return refuse("Sign in again: the git host no longer accepts this account.");
      }
      // A credential that is no good stands for nobody, and to nobody what is not public does
      // not exist: the answer then says that the credential is no good, and nothing else.
      if (
        error instanceof MountError &&
        error.reason === "repo_not_found" &&
        bearer.status === "invalid"
      ) {
        return refuse(bearer.description);
      }
      return resolutionFailure(c, address, error);
    }
  };

  /**
   * A pack of the directory as it is served to whoever the guard let read it: private, whatever
   * was last written down of it, so that nothing between the deployment and the reader keeps
   * the answer for anyone else (ADR-0180).
   */
  const asPrivate = (mount: Mount): Mount => ({
    ...mount,
    visibility: "private",
    repo: { ...mount.repo, repository: { ...mount.repo.repository, visibility: "private" } },
  });

  /**
   * Resolves a private pack of the deployment's directory, or a name that is nothing there
   * (docs/specs/permissions.md, ADR-0088, ADR-0180). The token decides before anything is looked
   * up, so a pack that is there and a name that is nothing take the same steps to the same
   * answer: the challenge over MCP, not-found over REST for a request that presents nothing, and
   * that the credential is no good for one that presents anything else than a token for this
   * pack. Where the installation keeps accounts, a page or a REST request that presents no token
   * is read for the account its session is: an administrator, or a member a grant covers the
   * pack for (ADR-0172). The grant decides as the token does, before anything is looked up, and
   * an MCP request is never a session's. What it serves is served as private.
   */
  const guardedPackAt = async (
    c: Context<AppEnv>,
    tokens: PackTokens,
    address: Address,
    protocol: "mcp" | "rest",
  ): Promise<Mount | Response> => {
    const refuse = (
      code: RestErrorCode,
      message: string,
      error?: { readonly code: string; readonly description: string },
    ): Response => {
      const quoted = (text: string): string => text.replace(/["\\]/g, "");
      c.header(
        "www-authenticate",
        error === undefined
          ? 'Bearer realm="packs"'
          : `Bearer realm="packs", error="${error.code}", error_description="${quoted(error.description)}"`,
      );
      c.header("cache-control", "no-store");
      return c.json(errorBody(code, message), 401);
    };
    const header = c.req.header("authorization")?.trim() ?? "";
    if (header === "") {
      if (
        protocol === "rest" &&
        readingCovers(await accountReading(c), { owner: address.owner, name: address.repo })
      ) {
        try {
          const mount = asPrivate(await mounts.resolveGranted(address));
          startIndexing(mount);
          return mount;
        } catch (error) {
          return resolutionFailure(c, address, error);
        }
      }
      return protocol === "rest"
        ? resolutionFailure(
            c,
            address,
            new MountError("repo_not_found", "Nothing was found at this address."),
          )
        : refuse(
            "auth.required",
            "This address is not public, or does not exist. Present a token made for the pack.",
          );
    }
    const presented = /^Bearer\s+(\S+)$/i.exec(header)?.[1];
    if (presented === undefined || !(await tokens.verify(presented, address))) {
      return refuse("auth.invalid_token", INVALID_TOKEN_DESCRIPTION, {
        code: "invalid_token",
        description: INVALID_TOKEN_DESCRIPTION,
      });
    }
    try {
      const mount = asPrivate(await mounts.resolveGranted(address));
      startIndexing(mount);
      return mount;
    } catch (error) {
      return resolutionFailure(c, address, error);
    }
  };

  /**
   * Resolves a pack of the deployment's directory for a request (ADR-0180): a public pack as
   * whatever is public is resolved, for anyone, whatever the request presents; a private pack,
   * and a name the directory holds nothing under, through {@link guardedPackAt}, so that the two
   * are one answer to whoever may not read the pack. Whether a pack is private is asked of its
   * settings alone, before anything of the directory is read.
   */
  const localMountAt = async (
    c: Context<AppEnv>,
    tokens: PackTokens,
    address: Address,
    protocol: "mcp" | "rest",
  ): Promise<Mount | Response> => {
    try {
      const mount = await mounts.resolve(address);
      startIndexing(mount);
      return mount;
    } catch (error) {
      if (!(error instanceof MountError) || error.reason !== "repo_not_found") {
        return resolutionFailure(c, address, error);
      }
    }
    return guardedPackAt(c, tokens, address, protocol);
  };

  /**
   * The mount a request that names itself a crawler, and is nobody's, reads on the REST API
   * (ADR-0144): what the deployment holds of the address, starting nothing, the reading
   * included; and where it holds nothing to answer from, the answer that says so. A name the
   * deployment has not read is not asked of the git host, and a repository that is not public
   * answers like one.
   */
  const crawlerMountAt = async (
    c: Context<AppEnv>,
    address: Address,
  ): Promise<Mount | Response> => {
    const notRead = (): Response => c.json(errorBody("mount.not_read", NOT_READ_MESSAGE), 403);
    if (!(await mounts.knowsPublicly(address))) {
      return notRead();
    }
    try {
      const mount: Mount = { ...(await mounts.resolve(address)), startsIndexing: false };
      // Not `indexing`, which would have a tool wait for an index nobody is building.
      return (await snapshots.serving(mount, 0)).status === "ready" ? mount : notRead();
    } catch (error) {
      return resolutionFailure(c, address, error);
    }
  };

  /**
   * Resolves the address in the request path after `prefix`, or answers with the error. Asking
   * about an address is enough to start indexing it, so the next question finds it done or
   * underway, unless the request names itself a crawler and presents nothing (ADR-0144). A token
   * presented wins over a session sent with the same request.
   */
  const mountAt = async (c: Context<AppEnv>, prefix: string): Promise<Mount | Response> => {
    // The raw path, percent-escapes included: the address parser decodes exactly once.
    const parsed = parseAddress(new URL(c.req.url).pathname.slice(prefix.length));
    if (!parsed.ok) {
      return c.json(errorBody(`address.${parsed.error.code}`, parsed.error.message), 400);
    }
    const address = parsed.value;
    if (dependencies.packTokens !== undefined && address.host === LOCAL_HOST_KEY) {
      // Whoever presents nothing and carries no session, and calls itself a crawler, reads what
      // everyone reads and starts nothing (ADR-0144): a private pack is not known publicly.
      const nobody =
        (c.req.header("authorization")?.trim() ?? "") === "" &&
        dependencies.accounts?.sessions.carriedBy(c.req.header("cookie")) !== true;
      return nobody && isCrawler(c.req.header("user-agent"))
        ? crawlerMountAt(c, address)
        : localMountAt(c, dependencies.packTokens, address, "rest");
    }
    const header = c.req.header("authorization");
    if (auth !== undefined && header !== undefined && header.trim() !== "") {
      return tokenMountAt(c, auth, address, header);
    }
    const viewer = sessionViewer(c);
    // Whoever signed in or presents a token is a person or a program, whatever it calls itself.
    if (viewer === undefined && isCrawler(c.req.header("user-agent"))) {
      return crawlerMountAt(c, address);
    }
    try {
      const mount = await resolveFor(address, viewer);
      startIndexing(mount);
      return mount;
    } catch (error) {
      return resolutionFailure(c, address, error);
    }
  };

  /**
   * Resolves the address of an MCP request for whoever its access token stands for. A token is
   * optional: without one, what is public is served as it always was. What is not public is
   * answered with a challenge that says where to ask for access (docs/specs/permissions.md), and
   * so is a name that is nothing at all, because nobody in particular may learn which it is.
   */
  const mcpMountAt = async (c: Context<AppEnv>): Promise<Mount | Response> => {
    const path = new URL(c.req.url).pathname;
    const parsed = parseAddress(path);
    if (!parsed.ok) {
      return c.json(errorBody(`address.${parsed.error.code}`, parsed.error.message), 400);
    }
    const address = parsed.value;
    if (dependencies.packTokens !== undefined && address.host === LOCAL_HOST_KEY) {
      return localMountAt(c, dependencies.packTokens, address, "mcp");
    }
    let user: UserRecord | undefined;
    try {
      if (auth === undefined) {
        const mount = await mounts.resolve(address);
        startIndexing(mount);
        return mount;
      }
      const challenge = (
        code: RestErrorCode,
        message: string,
        error?: { readonly code: string; readonly description: string },
      ): Response => {
        c.header("www-authenticate", auth.authorization.challenge(path, error));
        c.header("cache-control", "no-store");
        return c.json(errorBody(code, message), 401);
      };
      // A credential that is no good stands for nobody. What everyone is served needs none and
      // is served all the same; anything else then says that the credential is no good.
      const { bearer, onlyRepo } = await presentedBearer(
        auth,
        address,
        c.req.header("authorization"),
      );
      user = bearer.status === "valid" ? bearer.user : undefined;
      try {
        const viewer = user;
        const mount = await mounts.resolve(
          address,
          viewer === undefined ? undefined : async () => viewer,
        );
        // The name the token was made under means another repository by now: the token is not
        // this repository's. What everyone is served is served all the same.
        if (
          onlyRepo !== undefined &&
          onlyRepo !== mount.repo.id &&
          mount.repo.repository.visibility !== "public"
        ) {
          return challenge("auth.invalid_token", INVALID_TOKEN_DESCRIPTION, {
            code: "invalid_token",
            description: INVALID_TOKEN_DESCRIPTION,
          });
        }
        startIndexing(mount);
        return mount;
      } catch (error) {
        if (error instanceof CredentialsLostError) {
          const description = "Sign in again: the git host no longer accepts this account.";
          return challenge("auth.invalid_token", description, {
            code: "invalid_token",
            description,
          });
        }
        if (
          error instanceof MountError &&
          error.reason === "repo_not_found" &&
          user === undefined
        ) {
          return bearer.status === "invalid"
            ? challenge("auth.invalid_token", bearer.description, {
                code: "invalid_token",
                description: bearer.description,
              })
            : challenge(
                "auth.required",
                "This address is not public, or does not exist. Sign in to connect to a private repository.",
              );
        }
        throw error;
      }
    } catch (error) {
      return resolutionFailure(c, address, error);
    }
  };

  /**
   * The card of a pack of the deployment's own directory for this request, or nothing where the
   * request may not read the pack (ADR-0168): the guard of the reads decides, so that a listing
   * names what a read would serve and nothing else.
   */
  const packCard = async (
    c: Context<AppEnv>,
    address: Address,
  ): Promise<RestRepositoryCard | undefined> => {
    try {
      let mount: Mount;
      if (dependencies.packTokens === undefined) {
        mount = await mounts.resolve(address);
        startIndexing(mount);
      } else {
        const guarded = await localMountAt(c, dependencies.packTokens, address, "rest");
        if (guarded instanceof Response) {
          return undefined;
        }
        mount = guarded;
      }
      return repositoryCard(mount, await reader.overview(mount, REST_FEATURED_SKILL_NAMES));
    } catch (error) {
      // A folder that is no pack any more is passed over; anything else is ours to look at.
      if (!(error instanceof MountError)) {
        logger.warn({ err: error, address: formatAddress(address) }, "a listed pack failed");
      }
      return undefined;
    }
  };
  const { packTokens } = dependencies;
  /** Who reads which pack of the directory, as this request reads it; nothing where all are public. */
  const visibilityNow = (): Promise<PackVisibilityView | undefined> =>
    packVisibility === undefined ? Promise.resolve(undefined) : packVisibility.view();
  /** Whether a request presents no token and carries no session: a visitor, answered as everyone. */
  const isVisitor = (c: Context<AppEnv>): boolean =>
    (c.req.header("authorization")?.trim() ?? "") === "" &&
    sessions?.carriedBy(c.req.header("cookie")) !== true;
  /**
   * What a request reads of the directory's packs besides the public ones (ADR-0180): what the
   * token it presents reaches, or, presenting none, what the account of its session reads;
   * nothing for a visitor, or where the directory is not served.
   */
  const readsOf = async (
    c: Context<AppEnv>,
  ): Promise<"every" | ((pack: PackOfDirectory) => boolean) | undefined> => {
    if (packTokens === undefined) {
      return undefined;
    }
    const header = c.req.header("authorization")?.trim() ?? "";
    if (header === "") {
      const reading = await accountReading(c);
      return reading === undefined || reading === "every"
        ? reading
        : (pack) => readingCovers(reading, pack);
    }
    const presented = /^Bearer\s+(\S+)$/i.exec(header)?.[1];
    const reads = presented === undefined ? undefined : await packTokens.reads(presented);
    if (reads === undefined || reads === "every" || typeof reads === "function") {
      return reads;
    }
    return (pack) =>
      pack.owner === reads.owner && (reads.name === undefined || pack.name === reads.name);
  };
  /**
   * Which packs a search covers for a request (ADR-0180): every pack of a git host it covers,
   * and of the directory the public ones and what the request reads besides; a private pack it
   * covers is marked as one. A visitor's scope is everyone's, and its answers are kept for
   * everyone under these settings; an administrator's is every administrator's; anyone else's
   * is the request's own. Asked without a request, it is a visitor's.
   */
  const searchScopeOf = async (
    c: Context<AppEnv> | undefined,
  ): Promise<{
    readonly scope: SearchScope;
    readonly personal: boolean;
    readonly varies: boolean;
  }> => {
    const view = await visibilityNow();
    const isPrivate = (pack: SearchedPack): boolean =>
      pack.host === LOCAL_HOST_KEY &&
      view !== undefined &&
      view.effective({ owner: pack.owner, name: pack.name }) === "private";
    const reads = c === undefined || view === undefined ? undefined : await readsOf(c);
    const revision = view?.revision ?? "";
    return {
      scope: {
        key:
          reads === undefined
            ? `visitor ${revision}`
            : reads === "every"
              ? `every ${revision}`
              : undefined,
        admits: (pack) =>
          !isPrivate(pack) ||
          reads === "every" ||
          reads?.({ owner: pack.owner, name: pack.name }) === true,
        isPrivate,
      },
      personal: reads !== undefined,
      varies: view?.restricted === true,
    };
  };
  const packListing =
    dependencies.packs === undefined
      ? undefined
      : createPackListing({
          ...dependencies.packs,
          card: packCard,
          // A visitor's page is everyone's, kept for these settings of who reads what; a page of
          // a token's or a session's is theirs alone, and kept for nobody.
          keptFor: async (c) =>
            isVisitor(c) ? `visitor ${(await visibilityNow())?.revision ?? ""}` : undefined,
          // Which packs the request could read at all: the public ones, and what the token it
          // presents or the account of its session reads besides, looked up once, so that no
          // private pack is looked at for a request that may not read it (ADR-0180).
          within:
            packTokens === undefined
              ? undefined
              : async (c) => {
                  const view = await visibilityNow();
                  const reads = await readsOf(c);
                  if (reads === "every") {
                    return "every";
                  }
                  return (pack) =>
                    view === undefined ||
                    view.effective(pack) === "public" ||
                    reads?.(pack) === true;
                },
          // A pack published here is listed from the next request on, and one withdrawn is not
          // (ADR-0173): what the listing keeps of the directory it keeps until then.
          revision:
            dependencies.publishing === undefined
              ? undefined
              : () => dependencies.publishing?.service.revision ?? 0,
          now: dependencies.requests.now,
        });
  /** A page of that listing for a request; `undefined` on a deployment without the directory. */
  const packsFor =
    packListing === undefined
      ? undefined
      : async (c: Context<AppEnv>, query: PacksQuery): Promise<RestPacks> => {
          try {
            const page = await packListing.page(c, query);
            // A listing of every owner says whether a pack may be private here, so that a page
            // can say that signing in may show more; an owner's says nothing of the owner.
            return query.owner === undefined
              ? { ...page, restricted: (await visibilityNow())?.restricted ?? false }
              : page;
          } finally {
            // The guard answered for each pack as it answers a read of it. The listing is one
            // answer of its own: it challenges nobody, has nobody wait, and is kept as its
            // route says, whatever the guard said of a pack.
            if (packTokens !== undefined) {
              c.header("www-authenticate", undefined);
              c.header("retry-after", undefined);
              c.header("cache-control", undefined);
            }
          }
        };

  /**
   * Which addresses everyone may be shown now (ADR-0180): every address of a git host, and of
   * the directory the packs that are public; asked for each request a list kept for a while is
   * given to, so that a pack made private since is left out of it at once.
   */
  const shownToEveryone =
    packVisibility === undefined
      ? undefined
      : async (): Promise<(written: string) => boolean> => {
          const view = await packVisibility.view();
          return (written) => {
            const parsed = parseAddress(written);
            return (
              !parsed.ok ||
              parsed.value.host !== LOCAL_HOST_KEY ||
              view.effective({ owner: parsed.value.owner, name: parsed.value.repo }) === "public"
            );
          };
        };

  const answers = registerRest(app, {
    reader,
    logger,
    cors: crossOrigin,
    mountAt,
    hub: dependencies.hub,
    searchCacheMs: dependencies.search?.cacheMs,
    hooks: usageHooksOf(tools),
    rawFile: dependencies.rawFile,
    // What the operator features is read for everyone, whoever's request found the list due:
    // counted for nobody (ADR-0165).
    mountOf: (address) =>
      rateLimits.unlimited(async () => {
        try {
          const mount = await mounts.resolve(address);
          startIndexing(mount);
          return mount;
        } catch (error) {
          if (error instanceof MountError) {
            return undefined;
          }
          throw error;
        }
      }),
    featured: () => dependencies.lists.featured(),
    shownToEveryone,
    searchScope: (c) => searchScopeOf(c),
    packs: packsFor,
    showcase: () => dependencies.showcase.list(),
    legal: (kind) => dependencies.legal.get(kind),
    owners: dependencies.owners,
    now: dependencies.requests.now,
  });
  // After the REST API, whose rules for `/api/` (nothing cached, read as the type it says)
  // then hold for these too. A page of another origin cannot call them: the API allows such a
  // page to read, and these are asked with other methods or a credential.
  if (dependencies.publishing !== undefined) {
    registerPacks(app, {
      publishing: dependencies.publishing.service,
      tokens: dependencies.publishing.tokens,
      rateLimits,
      maxBytes: dependencies.publishing.maxBytes,
      audit: dependencies.audit,
      logger,
    });
  }
  // After the REST API, whose rules for `/api/` (the origins the deployment lets read, without
  // credentials, nothing cached) then hold for what a signed-in person asks as well.
  if (auth !== undefined) {
    registerAuth(app, {
      ...auth,
      database,
      logger,
      rateLimits,
      cors: crossOrigin,
      canSee: async (address, user) => {
        try {
          await resolveFor(address, async () => user);
          return true;
        } catch (error) {
          if (error instanceof MountError) {
            // A host that could not be asked says neither yes nor no.
            return error.reason === "rate_limited" || error.reason === "unavailable"
              ? undefined
              : false;
          }
          throw error;
        }
      },
      asksForPermission: (address) => mounts.asksForPermission(address),
      open: (address, user) => resolveFor(address, async () => user),
    });
  }
  // Where the indexes went, with what the installation holds in all and how much it may
  // (ADR-0086, ADR-0199): the same to an administrator and to the operator.
  const keptIndexes = async (limit: number): Promise<KeptIndexes> => {
    const [items, held] = await Promise.all([
      listKeptRepositories(database, { listed: await dependencies.lists.listedKeys(), limit }),
      measureIndexes(database),
    ]);
    const capacity = dependencies.indexCapacityBytes ?? 0;
    return { items, total: { ...held, capacity: capacity > 0 ? capacity : null } };
  };
  if (dependencies.accounts !== undefined) {
    registerLocalAuth(app, {
      ...dependencies.accounts,
      rateLimits,
      audit: dependencies.audit,
      logger,
    });
    // What an account hands its agents (ADR-0178, ADR-0179): tokens within its grants, made on
    // its pages or by a command it approves, where the deployment checks pack tokens at all.
    const accountTokens = dependencies.packTokens ?? dependencies.publishing?.tokens;
    if (accountTokens !== undefined) {
      const shared = {
        ...dependencies.accounts,
        tokens: accountTokens,
        publishing: dependencies.publishing !== undefined,
        audit: dependencies.audit,
        logger,
      };
      registerAccountTokens(app, shared);
      registerLocalConnect(app, { ...shared, rateLimits });
    }
    // What an administrator does (ADR-0172): a part of the admin API, by a session and on this
    // listener, whether or not the operator has a token and wherever the admin API answers.
    registerManage(app, {
      ...dependencies.accounts,
      audit: dependencies.audit,
      lists: dependencies.lists,
      showcase: dependencies.showcase,
      images: dependencies.images,
      legal: dependencies.legal,
      purge: purgeByAddress(database),
      usage: new UsageReads({ database, clock: dependencies.tools.clock }),
      indexes: keptIndexes,
      // The tokens as the operator makes them, to read or to publish; and the directory's packs,
      // with what is done to a published one where the deployment takes them (ADR-0175).
      packTokens: dependencies.packTokens ?? dependencies.publishing?.tokens,
      packs:
        dependencies.packReads === undefined
          ? undefined
          : { reads: dependencies.packReads, publishing: dependencies.publishing?.service },
      packVisibility,
      logger,
    });
  }
  if (dependencies.webhooks !== undefined) {
    registerWebhooks(app, { ...dependencies.webhooks, logger });
  }
  if (dependencies.admin !== undefined) {
    registerAdmin(dependencies.admin.on ?? app, {
      token: dependencies.admin.token,
      rateLimits,
      audit: dependencies.audit,
      lists: dependencies.lists,
      showcase: dependencies.showcase,
      images: dependencies.images,
      legal: dependencies.legal,
      purge: purgeByAddress(database),
      usage: new UsageReads({ database, clock: dependencies.tools.clock }),
      embeddings: dependencies.admin.embeddings,
      indexes: keptIndexes,
      // The tokens are the operator's to make where a pack is read with one, or published with one.
      packTokens: dependencies.packTokens ?? dependencies.publishing?.tokens,
      packs:
        dependencies.packReads === undefined
          ? undefined
          : { reads: dependencies.packReads, publishing: dependencies.publishing?.service },
      accounts: dependencies.accounts?.accounts,
      packVisibility,
      logger,
    });
  }

  // An upload of the showcase, named by its content: it never changes, so caches may keep it for
  // as long as they like. The name is checked before the database is asked.
  app.on(["GET", "HEAD"], `${MEDIA_ROUTE}/:sha`, async (c) => {
    const sha = c.req.param("sha");
    const media = await dependencies.showcase.media(sha);
    if (media === undefined) {
      return c.notFound();
    }
    return bytesResponse(webRequestOf(c), {
      bytes: media.bytes,
      contentType: media.contentType,
      etag: `"${sha}"`,
      cacheControl: "public, max-age=31536000, immutable",
    });
  });

  // The social preview of an address (ADR-0032): the picture a link to its page unfurls with,
  // drawn from the words the build writes for the page, with a skill's when one is asked for.
  // Asking for it resolves the address and starts indexing it, as the page does; what the index
  // cannot say yet is left off the card, which is drawn again once it can. A card is drawn once
  // for what it shows, and only so many at once (ADR-0157).
  const socialQuery = z.object({
    skill: z.string().min(1).max(MAX_REPO_PATH_LENGTH).optional(),
  });
  const social = dependencies.social;
  if (web !== undefined && social !== undefined) {
    /** The card as a PNG, or the refusal to draw it now, which no cache keeps. */
    const cardResponse = async (
      c: Context<AppEnv>,
      request: WebRequest,
      drawn: { readonly card: SocialCard; readonly forced: boolean },
      from: string,
    ): Promise<Response> => {
      let picture: DrawnCard;
      try {
        picture = await social.picture(drawn.card, from);
      } catch (error) {
        if (!(error instanceof SocialCardBusyError)) {
          throw error;
        }
        c.header("cache-control", "no-store");
        c.header("retry-after", String(error.retryAfterSeconds));
        return c.json(errorBody(error.code, error.message), 503);
      }
      const response = bytesResponse(request, {
        bytes: picture.bytes,
        contentType: "image/png",
        etag: picture.etag,
        cacheControl: "public, max-age=3600",
      });
      if (!drawn.forced) {
        response.headers.set("vary", "accept-language");
      }
      return response;
    };
    // The social preview of a page of the documentation (ADR-0049): drawn from the words the
    // build writes for the page, with the site's symbol where an owner's picture would be. The
    // text of the pages is the build's, so a card changes only with the build.
    const docsSocialPath = `${SOCIAL_ROUTE}${DOCS_PAGE_PATH}`;
    for (const path of [docsSocialPath, `${docsSocialPath}/*`]) {
      app.on(["GET", "HEAD"], path, async (c) => {
        const request = webRequestOf(c);
        const slug = request.url.pathname.slice(docsSocialPath.length).replace(/^\//, "");
        if (!/^[a-z0-9-]*$/.test(slug)) {
          return c.notFound();
        }
        const drawn = web.docsSocial(request, slug);
        if (drawn === undefined) {
          return c.notFound();
        }
        return cardResponse(c, request, drawn, "");
      });
    }
    app.on(["GET", "HEAD"], `${SOCIAL_ROUTE}/*`, async (c) => {
      const request = webRequestOf(c);
      const parsed = parseAddress(request.url.pathname.slice(SOCIAL_ROUTE.length));
      const query = socialQuery.safeParse(c.req.query());
      if (!parsed.ok || !query.success) {
        return c.notFound();
      }
      // A link preview asks for the card: of a repository the deployment has not read there is
      // none, and the preview falls back to the page's own.
      const look = await lookOf(c, parsed.value);
      if (look === undefined) {
        return c.notFound();
      }
      let mount: Mount;
      try {
        mount = mountFor(await mounts.resolve(parsed.value), look);
      } catch (error) {
        if (error instanceof MountError) {
          return c.notFound();
        }
        throw error;
      }
      try {
        const body = mountBody(mount, await reader.overview(mount, REST_MOUNT_LIST_LIMIT));
        if (!namesSomething(body)) {
          return c.notFound();
        }
        let skill: RestSkill | undefined;
        if (query.data.skill !== undefined) {
          const outcome = skillOutcome(
            await reader.skill(mount, query.data.skill, 0, undefined, true),
          );
          if (!("body" in outcome)) {
            return c.notFound();
          }
          skill = outcome.body;
        }
        const drawn = web.social(
          request,
          skill === undefined ? { mount: body } : { mount: body, skill },
        );
        if (drawn === undefined) {
          return c.notFound();
        }
        // What the card shows names it, with the commit it was drawn from, which is the one
        // before while the newest is not read (ADR-0068), not the one the ref names.
        return await cardResponse(c, request, drawn, body.commit);
      } catch (error) {
        if (error instanceof ReaderInputError) {
          return c.notFound();
        }
        const known = hostFailure(error);
        if (known === undefined) {
          throw error;
        }
        return c.json(errorBody(known.code, known.message), known.status as 503);
      }
    });
  }

  // The badge of an address (specs/rest.md): the symbol, the name of the service and how many
  // skills the address serves, as an SVG for the README of the repository. Asking for it
  // resolves the address and starts indexing it, as the page does, unless a crawler asks
  // (ADR-0074); until the index is ready the badge says so and is kept only briefly, so that the
  // next look gets the count.
  app.on(["GET", "HEAD"], `${BADGE_ROUTE}/*`, async (c) => {
    const request = webRequestOf(c);
    const parsed = parseAddress(request.url.pathname.slice(BADGE_ROUTE.length));
    if (!parsed.ok) {
      return c.notFound();
    }
    const look = await lookOf(c, parsed.value);
    if (look === undefined) {
      return c.notFound();
    }
    let mount: Mount;
    try {
      mount = mountFor(await mounts.resolve(parsed.value), look);
    } catch (error) {
      if (error instanceof MountError) {
        return c.notFound();
      }
      throw error;
    }
    try {
      const body = mountBody(mount, await reader.overview(mount, REST_MOUNT_LIST_LIMIT));
      const value = badgeValue(body.index);
      const key = [body.address, mount.commit, value].join("\n");
      return bytesResponse(request, {
        bytes: new TextEncoder().encode(renderBrandBadge(value)),
        contentType: "image/svg+xml; charset=utf-8",
        etag: `"${createHash("sha1").update(key).digest("hex")}"`,
        cacheControl: body.index.status === "ready" ? "public, max-age=3600" : "public, max-age=60",
      });
    } catch (error) {
      if (error instanceof ReaderInputError) {
        return c.notFound();
      }
      const known = hostFailure(error);
      if (known === undefined) {
        throw error;
      }
      return c.json(errorBody(known.code, known.message), known.status as 503);
    }
  });

  // The icon of the MCP server of an address (specs/tools.md): the owner's picture as the git
  // host serves it, at one size, from this origin, because a client fetches a server's icon from
  // the server's own origin and from nowhere else. Fetched without credentials and kept for a
  // while, as the picture of a social preview is, and served only when its bytes are a raster
  // image: what the host answers is not trusted by its headers.
  app.on(["GET", "HEAD"], `${ICON_ROUTE}/*`, async (c) => {
    const request = webRequestOf(c);
    const parsed = parseAddress(request.url.pathname.slice(ICON_ROUTE.length));
    if (!parsed.ok) {
      return c.notFound();
    }
    // A crawler gets the icon of a repository the deployment knows, and asks the host nothing.
    if ((await lookOf(c, parsed.value)) === undefined) {
      return c.notFound();
    }
    let mount: Mount;
    try {
      mount = await mounts.resolve(parsed.value);
    } catch (error) {
      if (error instanceof MountError) {
        return c.notFound();
      }
      throw error;
    }
    // The owner of a pack served from a directory of the deployment has no picture anywhere.
    if (!isGitHostKey(mount.address.host)) {
      return c.notFound();
    }
    const owner = mount.repo.repository.owner.hostAccountId;
    const bytes = await dependencies.pictures.get(
      accountAvatarUrl(mount.address.host, owner, ICON_SIZE),
    );
    const type = bytes === undefined ? undefined : rasterImageType(bytes);
    if (bytes === undefined || type === undefined) {
      return c.notFound();
    }
    // The same account's picture at the same size is the same icon, whatever address asked, and
    // a day is soon enough to notice that an account changed its picture.
    const key = `${mount.address.host}:${owner}:${ICON_SIZE}`;
    return bytesResponse(request, {
      bytes,
      contentType: type,
      etag: `"${createHash("sha1").update(key).digest("hex")}"`,
      cacheControl: "public, max-age=86400",
    });
  });

  /**
   * The page of an address for a browser, rendered with what the address serves: the same
   * answers the page would otherwise ask the REST API for, so that a crawler reads what a
   * person sees. Serving the page to a person resolves the address and starts indexing it, like
   * the API; serving it to a crawler starts nothing (ADR-0074).
   */
  const addressPage = async (c: Context<AppEnv>, bundle: WebBundle): Promise<Response> => {
    try {
      return await renderedAddressPage(c, bundle);
    } catch (error) {
      if (!(error instanceof RequestLimitedError)) {
        throw error;
      }
      // Past what the client may ask in a time (ADR-0165): the page says so, and when to ask
      // again, whatever the address names.
      const request = await pageRequestOf(c);
      const refused = { error: { status: 429, code: error.code, message: error.message } };
      const ofAccount =
        dependencies.owners !== undefined && parseOwnerPath(request.url.pathname) !== undefined;
      const response = bundle.address(
        request,
        ofAccount ? { owner: refused } : { mount: refused },
        429,
      );
      response.headers.set("retry-after", String(error.retryAfterSeconds));
      response.headers.set("cache-control", "no-store");
      return response;
    }
  };
  /**
   * Resolves the address of a page. A private pack of the directory is read here for the
   * account of the session, an administrator or a member a grant covers it for (ADR-0172,
   * ADR-0180), and served as private; to anyone else it is a name that is nothing, as it is to
   * `resolve`, which asks whether the pack is private before it reads anything of it.
   */
  const pageMountOf = async (c: Context<AppEnv>, address: Address): Promise<Mount> => {
    if (dependencies.packTokens === undefined || address.host !== LOCAL_HOST_KEY) {
      return resolveFor(address, sessionViewer(c));
    }
    try {
      return await mounts.resolve(address);
    } catch (error) {
      if (
        error instanceof MountError &&
        error.reason === "repo_not_found" &&
        readingCovers(await accountReading(c), { owner: address.owner, name: address.repo })
      ) {
        return asPrivate(await mounts.resolveGranted(address));
      }
      throw error;
    }
  };
  const renderedAddressPage = async (c: Context<AppEnv>, bundle: WebBundle): Promise<Response> => {
    const request = await pageRequestOf(c);
    // One segment short of a pack of the deployment's own directory is the page of its owner
    // (ADR-0168): the owner's packs the request may read. An owner none of whose packs it may
    // read is answered as a name that owns nothing, which is what a name nobody has is.
    const localOwner = localOwnerOfPath(request.url.pathname);
    if (localOwner !== undefined) {
      const first: RestPacks =
        packsFor === undefined
          ? { items: [], nextCursor: null }
          : await packsFor(c, { owner: localOwner, limit: REST_PACKS_DEFAULT_LIMIT });
      const found = first.items.length > 0;
      // A page that shows a private pack is the request's alone (ADR-0180).
      return bundle.address(request, { packs: { ready: first } }, found ? 200 : 404, {
        forOne: first.items.some((item) => item.repository.visibility === "private"),
      });
    }
    // One segment short of an address is the page of an account (ADR-0037): one document for
    // everyone, rendered with what the git host shows everyone, so that a crawler reads what a
    // person sees. Looking at it indexes nothing.
    const { owners } = dependencies;
    const owner = owners === undefined ? undefined : parseOwnerPath(request.url.pathname);
    if (owners !== undefined && owner !== undefined) {
      try {
        return bundle.address(request, { owner: { ready: await owners.page(owner, 1) } });
      } catch (error) {
        if (error instanceof OwnerNotFoundError) {
          return bundle.address(
            request,
            {
              owner: {
                error: {
                  status: 404,
                  code: "owner.not_found",
                  message: "The account was not found.",
                },
              },
            },
            404,
          );
        }
        const known = hostFailure(error);
        if (known === undefined) {
          throw error;
        }
        const { status, code, message } = known;
        return bundle.address(request, { owner: { error: { status, code, message } } }, status);
      }
    }
    const parsed = parseAddress(request.url.pathname);
    if (!parsed.ok) {
      // The page explains what is wrong with the address; the status says it is nothing.
      return bundle.address(request, {}, 404);
    }
    const query = pageQuery.safeParse(c.req.query());
    if (!query.success) {
      return bundle.address(
        request,
        {
          mount: {
            error: {
              status: 400,
              code: "request.invalid",
              message: "Missing or malformed page parameters.",
            },
          },
        },
        400,
      );
    }
    // A crawler, or the preview of a link, that names a repository the deployment has not read
    // gets the page without it, as the browser gets it before it asks the REST API: a person
    // taken for a crawler sees it filled in by that API, which robots.txt keeps crawlers out of.
    const look = await lookOf(c, parsed.value);
    if (look === undefined) {
      return bundle.address(request, {});
    }
    let mount: Mount;
    try {
      mount = mountFor(await pageMountOf(c, parsed.value), look);
    } catch (error) {
      if (error instanceof MountError) {
        const status = STATUS_BY_REASON[error.reason];
        return bundle.address(
          request,
          { mount: { error: { status, code: error.code, message: error.detail } } },
          status,
        );
      }
      throw error;
    }
    // What is not public was resolved for one person, and the page is theirs alone.
    const forOne = { forOne: mount.repo.repository.visibility !== "public" };
    try {
      const data: {
        mount: AddressData["mount"];
        skill?: AddressData["skill"];
        browse?: AddressData["browse"];
        find?: AddressData["find"];
      } = {
        mount: { ready: mountBody(mount, await reader.overview(mount, REST_MOUNT_LIST_LIMIT)) },
      };
      const wanted = query.data.skill;
      if (wanted !== undefined) {
        const outcome = skillOutcome(await reader.skill(mount, wanted, 0, undefined, true));
        data.skill =
          "body" in outcome
            ? { ready: outcome.body }
            : {
                error: {
                  status: outcome.failure.status,
                  code: outcome.failure.code,
                  message: outcome.failure.message,
                  ...(outcome.failure.directories === undefined
                    ? {}
                    : { directories: outcome.failure.directories }),
                },
              };
      }
      if (wanted === undefined && query.data.file === undefined) {
        const path = query.data.path;
        const search = query.data.q ?? query.data.query;
        // A search embeds its query and may queue the embedding of what it reaches: a person's,
        // not a crawler's, whose page leaves the results to the browser.
        if (search !== undefined && search.trim().length > 0) {
          if (look.indexes) {
            data.find = { ready: findBody(await reader.find(mount, { query: search, path }, 0)) };
          }
        } else data.browse = { ready: browseBody(await reader.browse(mount, { path }, 0)) };
      }
      return bundle.address(request, data, 200, forOne);
    } catch (error) {
      if (error instanceof ReaderInputError) {
        return bundle.address(
          request,
          {
            mount: { error: { status: 400, code: error.code, message: error.message } },
          },
          400,
          forOne,
        );
      }
      const known = hostFailure(error);
      if (known === undefined) {
        throw error;
      }
      const { status, code, message } = known;
      return bundle.address(
        request,
        { mount: { error: { status, code, message } } },
        status,
        forOne,
      );
    }
  };

  // Read-only, and nobody's unless the request says whose with an access token: a page of an
  // origin the deployment lets read (ADR-0177) may reach the endpoint, as it may reach the REST
  // API. No cookies are involved, so credentials are never allowed; a token travels in a header
  // the page sets itself, and the challenge that asks for one is readable to it.
  const addressCors = crossOrigin({
    allowMethods: ["GET", "POST", "OPTIONS"],
    allowHeaders: [
      "accept",
      "authorization",
      "content-type",
      "mcp-method",
      "mcp-name",
      "mcp-protocol-version",
      "mcp-session-id",
    ],
    exposeHeaders: [
      "mcp-protocol-version",
      "mcp-session-id",
      "retry-after",
      "www-authenticate",
      "x-request-id",
    ],
  });
  for (const route of ADDRESS_ROUTES) {
    app.use(route, addressCors);
  }

  // The root of the deployment is an MCP server too (ADR-0070): the search across every pack,
  // for whatever is not a page. A browser's GET stays the landing page, below; the MCP transport
  // posts, deletes, and gets a stream it asks for by name.
  const { hub } = dependencies;
  if (hub !== undefined) {
    const hubMcp = createMcpHandler(
      async (context) => {
        const request = context.requestInfo;
        return createHubServer({
          // The root is everyone's: it searches what everyone reads (ADR-0180), whatever the
          // request presents; a token's own packs are searched at their own address.
          search: async (query, limit) =>
            hub.search(query, limit, (await searchScopeOf(undefined)).scope),
          packs: async () => hub.packs((await searchScopeOf(undefined)).scope),
          server: { name: SERVER_NAME, version: dependencies.tools.version },
          logger,
          origin: request === undefined ? undefined : originOf(request.url),
          surfaceTtlMs: SURFACE_TTL_MS,
        });
      },
      { onerror: (error) => logger.warn({ err: error }, "mcp handler error at the root") },
    );
    app.all(
      "/",
      bodyLimit({
        maxSize: MAX_REQUEST_BYTES,
        onError: (c) =>
          c.json(errorBody("request.too_large", "The request body is too large."), 413),
      }),
      async (c, next) => {
        const method = c.req.method;
        const accept = (c.req.header("accept") ?? "").toLowerCase();
        const isMcp =
          method === "POST" ||
          method === "DELETE" ||
          (method === "GET" && accept.includes("text/event-stream"));
        if (!isMcp) {
          await next();
          return;
        }
        let body: string | undefined;
        if (method === "POST") {
          body = await c.req.text();
          if (/^\s*\[/.test(body)) {
            return c.json(
              {
                jsonrpc: "2.0",
                id: null,
                error: { code: -32600, message: "JSON-RPC batches are not supported." },
              },
              400,
            );
          }
        }
        const headers = new Headers(c.req.raw.headers);
        headers.delete("authorization");
        const response = await hubMcp.fetch(
          new Request(c.req.raw.url, {
            method,
            headers,
            signal: c.req.raw.signal,
            ...(body === undefined ? {} : { body }),
          }),
        );
        response.headers.set("cache-control", "no-store");
        return response;
      },
    );
  }

  const addressBodyLimit = bodyLimit({
    maxSize: MAX_REQUEST_BYTES,
    onError: (c) => c.json(errorBody("request.too_large", "The request body is too large."), 413),
  });
  const addressRoute = async (c: Context<AppEnv>): Promise<Response> => {
    // An address answers a browser with the explorer and everything else with MCP.
    if (web !== undefined && wantsHtml(webRequestOf(c))) {
      return addressPage(c, web);
    }
    const mount = await mcpMountAt(c);
    if (mount instanceof Response) {
      return mount;
    }
    let body: string | undefined;
    if (c.req.method === "POST") {
      // A JSON-RPC batch would let one request carry thousands of calls, and no protocol
      // revision the server speaks needs one: an array body is refused before the handler.
      body = await c.req.text();
      if (/^\s*\[/.test(body)) {
        return c.json(
          {
            jsonrpc: "2.0",
            id: null,
            error: { code: -32600, message: "JSON-RPC batches are not supported." },
          },
          400,
        );
      }
      // A client of the earlier revisions used this repository today, through the app its
      // handshake names; every other message is counted where the tools answer it.
      const app = clientAppOf(body);
      if (app !== undefined) {
        tools.stats.client(mount, c.get("clientAddress"), app);
      }
    }
    // The handler gets the request under a key of this route's making, and without the access
    // token: who the request is for was settled above, and nothing further on needs the token.
    const key = dependencies.requests.newRequestId();
    const headers = new Headers(c.req.raw.headers);
    headers.set(RESOLVED_HEADER, key);
    headers.delete("authorization");
    const request = new Request(c.req.raw.url, {
      method: c.req.method,
      headers,
      signal: c.req.raw.signal,
      ...(body === undefined ? {} : { body }),
    });
    // The client's address goes along for the statistics, which count a client where the
    // tools know which app it is; the request itself keeps no trace of it.
    resolvedFor.set(key, {
      mount,
      requestId: c.get("requestId"),
      origin: originOf(c.req.url),
      clientAddress: c.get("clientAddress"),
    });
    try {
      const response = await mcp.fetch(request);
      // A moving ref, or one person's: nothing between us and the client keeps it.
      response.headers.set("cache-control", "no-store");
      return response;
    } finally {
      resolvedFor.delete(key);
    }
  };
  // The addresses of a git host, and of the packs the deployment serves from its own directory
  // (ADR-0071), answer alike: what each is is settled when the mount is resolved.
  for (const route of ADDRESS_ROUTES) {
    app.all(route, addressBodyLimit, addressRoute);
  }

  if (web !== undefined) {
    const bundle = web;
    interface Listed {
      readonly addresses: readonly string[];
      /** The pages of the accounts those addresses belong to, each once (ADR-0037). */
      readonly owners: readonly string[];
    }
    let listed: { readonly until: number; readonly entries: Promise<Listed> } | undefined;
    const hasLanding = dependencies.landing !== false;
    /** The pages that stand beside a landing; without one they lead to the front page. */
    const BESIDE_LANDING = [START_PAGE_PATH, EXPLORE_PAGE_PATH];

    /**
     * What the sitemap lists besides the build's own pages: the featured addresses and the
     * vouched-for repositories, and the pages of the accounts they belong to.
     */
    const listedEntries = async (): Promise<Listed> => {
      try {
        const addresses = await dependencies.lists.listed();
        return {
          addresses: addresses.map(formatAddress),
          // Only an account of a git host has a page; the owner of a directory pack is a name.
          owners:
            dependencies.owners === undefined
              ? []
              : [
                  ...new Set(
                    addresses
                      .filter(isGitHostAddress)
                      .map(({ host, owner }) => formatOwnerPath({ host, owner })),
                  ),
                ],
        };
      } catch (error) {
        logger.warn({ err: error }, "the operator's lists could not be read for the sitemap");
        return { addresses: [], owners: [] };
      }
    };

    app.get("/sitemap.xml", async (c) => {
      const now = dependencies.requests.now();
      if (listed === undefined || listed.until <= now) {
        listed = { until: now + SITEMAP_CACHE_MS, entries: listedEntries() };
      }
      const request = await pageRequestOf(c);
      const entries = await listed.entries;
      const shown = await shownToEveryone?.();
      const { owners } = entries;
      const addresses =
        shown === undefined
          ? entries.addresses
          : entries.addresses.filter((written) => shown(written));
      // The pages of the terms the operator lists (ADR-0075), where the search is there.
      const terms = dependencies.hub === undefined ? [] : (dependencies.search?.sitemapTerms ?? []);
      const pages = [
        ...(request.legal ?? []).map((kind) => LEGAL_PAGE_PATHS[kind]),
        ...owners,
        ...terms.map(searchPagePath),
      ];
      return bundle.sitemap(request, addresses, pages, {
        without: [
          ...(dependencies.hub === undefined ? [SEARCH_PAGE_PATH] : []),
          ...(hasLanding ? [] : BESIDE_LANDING),
        ],
      });
    });

    // The deployment's own pages (ADR-0029): rendered with the document, or with the absence of
    // one, which is a page too, with the status that says so.
    for (const kind of LEGAL_DOCUMENT_KINDS) {
      app.on(["GET", "HEAD"], LEGAL_PAGE_PATHS[kind], async (c) => {
        const request = await pageRequestOf(c);
        const document = await dependencies.legal.get(kind);
        return document === undefined
          ? bundle.legal(
              request,
              kind,
              {
                error: {
                  status: 404,
                  code: "legal.not_found",
                  message: "This page has not been written.",
                },
              },
              404,
            )
          : bundle.legal(request, kind, { ready: document });
      });
    }

    /**
     * The operator's showcase (ADR-0028), empty when the operator wrote nothing, which the
     * pages show as the build's own; `undefined` when it cannot be read, which the browser asks
     * for again.
     */
    const showcaseAnswer = async (): Promise<{ readonly ready: RestShowcase } | undefined> => {
      try {
        return { ready: await dependencies.showcase.list() };
      } catch (error) {
        logger.warn({ err: error }, "the showcase could not be read for the front page");
        return undefined;
      }
    };
    /**
     * The browse page (ADR-0168), rendered with the lists it shows: what the operator features,
     * and the first page of the deployment's own packs that the request may read. A list that
     * cannot be read is left to the browser, which asks for it again.
     */
    const browsePage = async (c: Context<AppEnv>): Promise<Response> => {
      const request = await pageRequestOf(c);
      const [featured, packs] = await Promise.all([
        answers.featured().catch((error: unknown) => {
          logger.warn({ err: error }, "the featured list could not be read for the browse page");
          return undefined;
        }),
        packsFor === undefined
          ? undefined
          : packsFor(c, { limit: REST_PACKS_DEFAULT_LIMIT }).catch((error: unknown) => {
              logger.warn({ err: error }, "the packs could not be listed for the browse page");
              return undefined;
            }),
      ]);
      return bundle.front(
        request,
        {
          ...(featured === undefined ? {} : { featured: { ready: featured } }),
          ...(packs === undefined ? {} : { packs: { ready: packs } }),
        },
        // What only this request may read is on the page: it is this request's alone.
        {
          forOne: packs?.items.some((item) => item.repository.visibility === "private") === true,
        },
      );
    };
    if (hasLanding) {
      // The front page is rendered per request with what the deployment has, so that it shows
      // the operator's showcase, their organizations and their sections; a build that cannot
      // render answers with the prerendered page, which shows the build's own.
      app.on(["GET", "HEAD"], "/", async (c) => {
        const request = await pageRequestOf(c);
        return (
          bundle.landing(request, await showcaseAnswer()) ?? bundle.respond(request) ?? c.notFound()
        );
      });
      // Beside a landing the browse page has its own address, and is rendered with the
      // deployment's own packs where it has a directory of them; else it is the build's page.
      if (packsFor !== undefined) {
        app.on(["GET", "HEAD"], EXPLORE_PAGE_PATH, browsePage);
      }
    } else {
      // Without a landing the browse page is the front page (ADR-0168), and the pages that
      // stand beside a landing lead to it. Not for good: the next configuration may have one.
      app.on(["GET", "HEAD"], "/", browsePage);
      for (const path of BESIDE_LANDING) {
        app.on(["GET", "HEAD"], path, (c) => c.redirect(`/${new URL(c.req.url).search}`, 302));
      }
      // The picture a link to the site unfurls with: the build's is the landing's, so one is
      // drawn from the words the build writes for a site without a landing, in its language.
      const cards = dependencies.social;
      if (cards !== undefined) {
        for (const language of bundle.languages) {
          app.on(["GET", "HEAD"], `/og/og-${language}.png`, async (c) => {
            const request = await pageRequestOf(c);
            const drawn = bundle.siteSocial(request, language);
            if (drawn === undefined) {
              return bundle.respond(request) ?? c.notFound();
            }
            try {
              const picture = await cards.picture(drawn.card, "");
              return bytesResponse(request, {
                bytes: picture.bytes,
                contentType: "image/png",
                etag: picture.etag,
                cacheControl: "public, max-age=3600",
              });
            } catch (error) {
              if (!(error instanceof SocialCardBusyError)) {
                throw error;
              }
              c.header("cache-control", "no-store");
              c.header("retry-after", String(error.retryAfterSeconds));
              return c.json(errorBody(error.code, error.message), 503);
            }
          });
        }
      }
    }
    const withShowcase = async (
      c: Context<AppEnv>,
      render: (
        request: WebRequest,
        showcase: { readonly ready: RestShowcase },
      ) => Response | undefined,
    ): Promise<Response> => {
      const request = await pageRequestOf(c);
      const showcase = await showcaseAnswer();
      const rendered =
        showcase === undefined || showcase.ready.items.length === 0
          ? undefined
          : render(request, showcase);
      return rendered ?? bundle.respond(request) ?? c.notFound();
    };

    // The page of a search across the packs (ADR-0075): `/search?q=` leads to the page of the
    // term, `/search/<term>` is rendered with the results and kept as long as the deployment
    // keeps an answer, and `/search` alone is the page of the box. A term is written one way,
    // and any other spelling of it is sent there.
    const { hub } = dependencies;
    if (hub !== undefined) {
      const cacheControl = searchCacheControl(dependencies.search?.cacheMs ?? 0);
      const searchPage = async (c: Context<AppEnv>): Promise<Response> => {
        const request = await pageRequestOf(c);
        const url = request.url;
        const written = searchTermOfPath(url.pathname);
        if (written === undefined) {
          return bundle.notFound(request);
        }
        const typed = url.searchParams.get(SEARCH_QUERY_PARAM);
        const term = normalizeSearchTerm(typed ?? written);
        if (typed !== null || term !== written) {
          const params = new URLSearchParams(url.search);
          params.delete(SEARCH_QUERY_PARAM);
          const query = params.toString();
          return c.redirect(`${searchPagePath(term)}${query === "" ? "" : `?${query}`}`, 301);
        }
        if (term === "") {
          return bundle.search(request, {});
        }
        try {
          const { scope, personal, varies } = await searchScopeOf(c);
          const result = await hub.search(term, HUB_MAX_LIMIT, scope);
          // An answer without its words, its meaning or a result the git host was not asked
          // about in time is for whoever asked, and for no cache; so is a page of what this
          // request alone may read (ADR-0180).
          const page = bundle.search(request, { results: { ready: hubBody(result) } }, 200, {
            "cache-control": personal
              ? "private, no-store"
              : answeredInFull(result)
                ? cacheControl
                : "no-store",
          });
          if (!personal && varies) {
            // Everyone's page, which one who signs in is not shown: a cache, the browser's own
            // included, keeps it for those who present no session and no token.
            page.headers.append("vary", CREDENTIALS_VARY);
          }
          return page;
        } catch (error) {
          if (error instanceof SearchBusyError) {
            return bundle.search(
              request,
              { results: { error: { status: 503, code: error.code, message: error.message } } },
              503,
              { "cache-control": "no-store", "retry-after": String(error.retryAfterSeconds) },
            );
          }
          if (error instanceof RequestLimitedError) {
            return bundle.search(
              request,
              { results: { error: { status: 429, code: error.code, message: error.message } } },
              429,
              { "cache-control": "no-store", "retry-after": String(error.retryAfterSeconds) },
            );
          }
          if (isStatementTimeout(error)) {
            return bundle.search(
              request,
              {
                results: {
                  error: {
                    status: 503,
                    code: "search.timeout",
                    message:
                      "The search across packs ran out of time. Try fewer words, or again later.",
                  },
                },
              },
              503,
              { "cache-control": "no-store" },
            );
          }
          throw error;
        }
      };
      app.on(["GET", "HEAD"], SEARCH_PAGE_PATH, searchPage);
      app.on(["GET", "HEAD"], `${SEARCH_PAGE_PATH}/*`, searchPage);
    } else {
      // Without the search the pages of it are nothing, whatever the build prerendered.
      for (const path of [SEARCH_PAGE_PATH, `${SEARCH_PAGE_PATH}/*`]) {
        app.on(["GET", "HEAD"], path, async (c) => bundle.notFound(await pageRequestOf(c)));
      }
    }
    if (auth !== undefined) {
      // The pages of whoever is signed in, and the page that asks them about a client: one
      // document for everyone, which the browser fills in with what the REST API tells it.
      for (const path of [
        ACCOUNT_PAGE_PATH,
        `${ACCOUNT_PAGE_PATH}/*`,
        CONSENT_PAGE_PATH,
        CONNECT_PAGE_PATH,
        `${CONNECT_PAGE_PATH}/*`,
      ]) {
        app.on(["GET", "HEAD"], path, async (c) => bundle.view(await pageRequestOf(c)));
      }
    } else if (dependencies.accounts !== undefined) {
      // An account of the installation has its own pages too. No client asks it for anything
      // (ADR-0171); a command connects with a code where the server makes tokens for the packs
      // of its directory (ADR-0179). Its administrators have the pages that manage it, which the
      // browser shows to them alone (ADR-0175); without accounts they are not registered, and
      // are nothing.
      const connecting =
        (dependencies.packTokens ?? dependencies.publishing?.tokens) !== undefined
          ? [CONNECT_PAGE_PATH, `${CONNECT_PAGE_PATH}/*`]
          : [];
      for (const path of [
        ACCOUNT_PAGE_PATH,
        `${ACCOUNT_PAGE_PATH}/*`,
        MANAGE_PAGE_PATH,
        `${MANAGE_PAGE_PATH}/*`,
        ...connecting,
      ]) {
        app.on(["GET", "HEAD"], path, async (c) => bundle.view(await pageRequestOf(c)));
      }
    }
    // llms.txt presents the showcase with the landing; without a landing it says what the
    // deployment is and where its packs are found, which the build writes from what it is told.
    app.on(["GET", "HEAD"], "/llms.txt", async (c) => {
      if (hasLanding) {
        return withShowcase(c, (request, showcase) => bundle.llmsTxt(request, showcase.ready));
      }
      const request = await pageRequestOf(c);
      return bundle.llmsTxt(request, undefined) ?? bundle.respond(request) ?? c.notFound();
    });

    app.on(
      ["GET", "HEAD"],
      "*",
      async (c) => bundle.respond(await pageRequestOf(c)) ?? c.notFound(),
    );
  }

  app.notFound(async (c) =>
    web !== undefined && wantsHtml(webRequestOf(c))
      ? web.notFound(await pageRequestOf(c))
      : c.json(errorBody("not_found", "There is nothing at this path."), 404),
  );
  app.onError((error, c) => {
    // A request past what its client may ask, wherever in its work that was found (ADR-0165).
    if (error instanceof RequestLimitedError) {
      return limitedResponse(c, error);
    }
    logger.error({ err: error, requestId: c.get("requestId") }, "unhandled request error");
    return c.json(errorBody("internal", "The request could not be served."), 500);
  });

  return app;
}
/** What the badge of an address says: the count once the index is ready, else where it stands. */
function badgeValue(index: RestMount["index"]): string {
  if (index.status === "ready") {
    return index.skillCount === 1 ? "1 skill" : `${index.skillCount} skills`;
  }
  return index.status === "indexing" ? "indexing" : "unavailable";
}
