import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import process from "node:process";
import { serve } from "@hono/node-server";
import {
  allowEverything,
  type Clock,
  discardUsage,
  type Entitlements,
  type GitHost,
  type GitHostDirectory,
  type GitHostEventSource,
  type GitHostLogin,
  type IndexLimits,
  LOCAL_HOST_KEY,
  type UsageSink,
} from "@skillcdn/core";
import {
  createBlobStore,
  createDatabase,
  createJobQueue,
  type Database,
  type JobQueue,
  supportsSectionVectors,
  type VectorKey,
} from "@skillcdn/db";
import {
  connectGitHub,
  createGitHubEvents,
  createGitHubHost,
  createGitHubLogin,
  type GitHubHostOptions,
} from "@skillcdn/github";
import { withQueryCache } from "@skillcdn/inference";
import type { Hono } from "hono";
import { LeftAlone, pauseDirectoryOnRateLimit, pauseOnRateLimit } from "../adapters/host-pause.js";
import { createEmbedderOf, createRerankerOf, vectorKeyOf } from "../adapters/meaning.js";
import { systemClock } from "../adapters/system-clock.js";
import { Audit } from "../audit/audit.js";
import { AutoConnect } from "../auth/auto-connect.js";
import { Connections } from "../auth/connections.js";
import { UserCredentials } from "../auth/credentials.js";
import { LocalAccounts } from "../auth/local-accounts.js";
import { LOGIN_HOST, Login } from "../auth/login.js";
import { AuthorizationServer } from "../auth/oauth/authorization-server.js";
import { OAuthClients } from "../auth/oauth/clients.js";
import { type DocumentFetcher, fetchPublicDocument } from "../auth/oauth/document-fetch.js";
import { IssuerKeys } from "../auth/oauth/identity-assertions.js";
import { PackTokens } from "../auth/pack-tokens.js";
import { createPasswords, type PasswordCost } from "../auth/passwords.js";
import { Permissions } from "../auth/permissions.js";
import { RepoTokens } from "../auth/repo-tokens.js";
import { createSecrets } from "../auth/secrets.js";
import { Sessions } from "../auth/sessions.js";
import {
  type AuthConfig,
  type Config,
  ConfigError,
  type EmbeddingScope,
  HUB_DEFAULTS,
} from "../config/config.js";
import { createDirectoryHost, openPackFile, routeGitHosts } from "../directory/directory-host.js";
import { PackLocks, packLockKey } from "../directory/pack-locks.js";
import { reconcilePackRecords } from "../directory/pack-records.js";
import { PackVisibility } from "../directory/pack-visibility.js";
import { HostEvents } from "../events/host-events.js";
import { type AppAccounts, type AppAuth, createApp, createOperatorApp } from "../http/app.js";
import { createClientAddressResolver } from "../http/client-address.js";
import { stopOf } from "../http/listener-stop.js";
import type { AppEnv } from "../http/request-context.js";
import { boundRequestTime, isPublishRequest } from "../http/request-time.js";
import { loadWebBundle, type WebBundle, WebBundleError } from "../http/web.js";
import { IndexCapacity } from "../indexer/capacity.js";
import { SnapshotService } from "../indexer/snapshot-service.js";
import { Janitor } from "../janitor.js";
import { ensureJobQueues } from "../jobs/queues.js";
import { EmbeddingReads } from "../jobs/reads.js";
import { createEmbedTriggers } from "../jobs/triggers.js";
import { Limits } from "../limits/limits.js";
import type { Logger } from "../logger.js";
import { MountService } from "../mounts/mount-service.js";
import { createMountReader, type MountMeaning } from "../mounts/reader.js";
import { createOperatorEntitlements } from "../operator/entitlements.js";
import { OperatorImages } from "../operator/images.js";
import { LegalDocuments } from "../operator/legal.js";
import { OperatorLists } from "../operator/lists.js";
import { Showcase } from "../operator/showcase.js";
import { OwnerService } from "../owners/owner-service.js";
import { Publishing } from "../publish/publishing.js";
import { PublishReads } from "../publish/reads.js";
import { PackStore, PackStoreError } from "../publish/store.js";
import { withSearchCache } from "../search/cache.js";
import { createHubSearch } from "../search/hub.js";
import { SocialCards } from "../social/cards.js";
import { PictureFetcher } from "../social/pictures.js";
import { noUsageStats, UsageRecorder, type UsageStats } from "../stats/usage-recorder.js";
import { SERVER_NAME, UNRELEASED_VERSION, userAgentOf } from "../version.js";

/** How much older than its TTL a cached fact may be when the git host cannot be asked. */
const STALE_GRACE_FACTOR = 10;
/** How often what time has ended is removed from the tables that hold it. */
const JANITOR_INTERVAL_MS = 15 * 60_000;
/** How much longer than an upload may take, twice over, a staging directory is left alone. */
const STAGING_GRACE_MS = 10 * 60_000;

export interface ApiPorts {
  readonly database: Database;
  /**
   * The git host repositories are read from. Left out, the deployment has none (ADR-0168): no
   * address of one is served, nothing is featured by default, and nothing here can ask one.
   */
  readonly gitHost?: GitHost | undefined;
  /** Who the accounts of the git host are, for their pages. Left out, there are no such pages. */
  readonly directory?: GitHostDirectory | undefined;
  /** How people sign in through the git host. Needed, with `auth` configured, for anyone to. */
  readonly login?: GitHostLogin | undefined;
  /**
   * What reads the git host's deliveries. Given, the deployment receives the host's events and
   * ends what it remembers when they say so; left out, there is no such route.
   */
  readonly events?: GitHostEventSource | undefined;
  /**
   * How a client's metadata document is fetched; from the public internet when left out. Tests
   * hand in one that never leaves the process.
   */
  readonly fetchClientDocument?: DocumentFetcher | undefined;
  /**
   * How an issuer's discovery document and key set are fetched (ADR-0153); as a client's
   * metadata document is when left out. Tests hand in one that never leaves the process.
   */
  readonly fetchIssuerDocument?: DocumentFetcher | undefined;
  readonly clock: Clock;
  readonly entitlements: Entitlements;
  readonly usage: UsageSink;
  readonly logger: Logger;
  readonly isShuttingDown: () => boolean;
  /** A loaded build of the web UI. Left out, the server is MCP and REST only. */
  readonly web?: WebBundle | undefined;
  /** Left out, nothing is counted. */
  readonly stats?: UsageStats | undefined;
  /**
   * How the pictures of social previews are fetched from the git host (ADR-0032); the
   * platform's own fetch when left out. Tests hand in one that never leaves the process.
   */
  readonly fetch?: ((input: string, init: RequestInit) => Promise<Response>) | undefined;
  /**
   * How commits are embedded for the search by meaning (ADR-0064): the queue the worker is
   * handed them through, where this process opened it, the key the vectors are made under, and
   * which repositories are embedded. Left out, the search by meaning is not configured.
   */
  readonly embedding?:
    | {
        readonly jobs: JobQueue | undefined;
        readonly key: VectorKey;
        readonly scope: EmbeddingScope;
        /** Whether the database keeps vectors: without them nothing is queued or searched by meaning. */
        readonly vectors: boolean;
      }
    | undefined;
  /** The search by meaning (ADR-0064, ADR-0065). Left out, the search is by words alone. */
  readonly meaning?: Omit<MountMeaning, "onSearched"> | undefined;
}

export type ApiConfig = Pick<Config, "mounts" | "indexing"> & {
  /** The release the deployment was built as; left out, that of a build that was told none. */
  readonly version?: string | undefined;
  readonly web?: Partial<Pick<Config["web"], "publicUrl" | "socialConcurrency">> & {
    /** The sections of the landing, where the deployment names them: none, and it has no landing (ADR-0168). */
    readonly tags?: Pick<Config["web"]["tags"], "landingSections">;
  };
  /** The search across every pack (ADR-0070); left out, on with its defaults. */
  readonly hub?: Config["hub"] | undefined;
  /** The directory of packs served at `local` addresses (ADR-0071); left out, there is none. */
  readonly packs?: Config["packs"];
  /** Left out, nobody signs in. What it needs of the git host arrives through the ports. */
  readonly auth?:
    | (Omit<AuthConfig, "github"> & {
        /** In place of the built-in bound on clients nobody has used; for tests. */
        readonly maxUnusedClients?: number;
      })
    | undefined;
  /** The accounts of the installation (ADR-0171). Left out, it keeps none. */
  readonly accounts?:
    | (NonNullable<Config["accounts"]> & {
        /** In place of what a password's hash costs; for tests. */
        readonly passwordCost?: PasswordCost;
      })
    | undefined;
  /** Left out, there is no admin API. */
  readonly admin?: Config["admin"];
  /** What one client may ask in a time (ADR-0165); left out, the defaults. */
  readonly rateLimits?: Config["rateLimits"] | undefined;
  /** Left out, the deployment proves its hostname to no app directory. */
  readonly openaiAppsChallenge?: Config["openaiAppsChallenge"];
  /** Left out, the deployment says nothing of where a security report goes. */
  readonly securityContact?: Config["securityContact"];
  /** Left out, no proxy is trusted and every request is logged. */
  readonly http?: Pick<
    Config["http"],
    | "trustedProxies"
    | "clientIpHeader"
    | "clientCountryHeader"
    | "clientRegionHeader"
    | "clientCityHeader"
    | "requestIdHeader"
    | "accessLog"
    | "corsOrigins"
    | "hostNames"
  >;
};

/** Wires the services of the `api` role to their ports. Tests call this with their own ports. */
export function createApi(
  config: ApiConfig,
  ports: ApiPorts,
): {
  readonly app: Hono<AppEnv>;
  /**
   * The app of the operator's own listener, where the admin API has a port of its own
   * (ADR-0169): the admin API is there, and `app` holds nothing of it.
   */
  readonly operator: Hono<AppEnv> | undefined;
  /** The audit record (ADR-0170), for whatever else of the process writes to it or reads it. */
  readonly audit: Audit;
  readonly snapshots: SnapshotService;
  readonly lists: OperatorLists;
  readonly showcase: Showcase;
  readonly images: OperatorImages;
  readonly legal: LegalDocuments;
  /** What signing in is made of, when people can. */
  readonly auth: AppAuth | undefined;
  /** The accounts of the installation, where it keeps its own (ADR-0171). */
  readonly accounts: LocalAccounts | undefined;
} {
  const { database, clock, usage, logger } = ports;
  const blobStore = createBlobStore(database);
  const limits: IndexLimits = config.indexing.limits;
  // The host is asked nothing more with a credential it said is spent, until the time it named,
  // by anything in this process (ADR-0156).
  const paused = new LeftAlone(clock);
  // What one client may ask of this process in a time (ADR-0165): counted where a request is
  // received and where it turns into a question to the git host, an indexing or a search.
  const rateLimits = new Limits({ clock, limits: config.rateLimits });
  const audit = new Audit({ database, clock, logger });
  const remoteHost =
    ports.gitHost === undefined ? undefined : pauseOnRateLimit(ports.gitHost, paused);
  // The packs of the deployment's own directory are read through the same port as a git host's
  // repositories, by the host key of the address (ADR-0071). A deployment without a git host
  // (ADR-0168) has no host under that key: whatever asks for one is told there is nothing.
  // Where packs are published to the directory, a swap of this process and a read of the pack
  // take one lock in turn (ADR-0173).
  const packLocks = config.packs?.publish === undefined ? undefined : new PackLocks();
  // Who reads each pack of the directory (ADR-0180): its own setting, its owner's, else the
  // installation's default, read on every request that needs it.
  const packVisibility =
    config.packs === undefined
      ? undefined
      : new PackVisibility({
          database,
          clock,
          logger,
          fallback: config.packs.access === "token" ? "private" : "public",
        });
  const directoryHost =
    config.packs === undefined
      ? undefined
      : createDirectoryHost({
          root: config.packs.root,
          limits,
          visibility: (pack) => packVisibility?.of(pack) ?? Promise.resolve("private"),
          locks: packLocks,
        });
  const gitHost =
    remoteHost !== undefined && directoryHost === undefined
      ? remoteHost
      : routeGitHosts({
          ...(remoteHost === undefined ? {} : { gh: remoteHost }),
          ...(directoryHost === undefined ? {} : { local: directoryHost }),
        });

  // The operator's deny list decides first; whatever the port was given decides the rest.
  const lists = new OperatorLists({ database, clock, gitHosts: remoteHost !== undefined });
  const showcase = new Showcase({ database, clock, logger });
  const images = new OperatorImages({ database, clock });
  const legal = new LegalDocuments({ database, clock });
  const entitlements = createOperatorEntitlements(lists, ports.entitlements);
  // The search across every public pack (ADR-0070), over the same embedder and reranker the
  // mounts search by, where the operator leaves it on.
  // Behind its cache and its bound (ADR-0075): the same question is answered once for a while,
  // and only so many at once.
  const hubConfig = config.hub ?? HUB_DEFAULTS;
  const searched = hubConfig.enabled
    ? createHubSearch({
        database,
        blobStore,
        meaning: ports.meaning,
        lists,
        timeoutMs: hubConfig.timeoutMs,
        candidates: hubConfig.candidates,
        parts: hubConfig.parts,
        // Asked when a result is to be shown, by when the mounts are made. A pack of the
        // directory is asked whether it is there; who reads it is decided per request (ADR-0180).
        publicRepository: (name) =>
          name.host === LOCAL_HOST_KEY ? mounts.localStanding(name) : mounts.publicRepository(name),
        clock,
        logger,
      })
    : undefined;
  // A search that is run, not one answered from what was kept or by a search under way, is
  // counted for the client whose request asked for it.
  const hub =
    searched === undefined
      ? undefined
      : withSearchCache(
          {
            packs: (scope) => searched.packs(scope),
            forget: () => searched.forget(),
            search: async (query, limit, scope) => {
              await rateLimits.admit("search");
              return searched.search(query, limit, scope);
            },
          },
          {
            ttlMs: hubConfig.cacheMs,
            entries: hubConfig.cacheEntries,
            concurrency: hubConfig.concurrency,
            clock,
          },
        );
  // The commits this process indexes, and the snapshots a search asks for that were never
  // embedded, are queued for the worker within the scope and the entitlements (ADR-0064).
  const queue = ports.embedding?.jobs;
  const triggers =
    ports.embedding === undefined || queue === undefined || !ports.embedding.vectors
      ? undefined
      : createEmbedTriggers({
          database,
          jobs: queue,
          key: ports.embedding.key,
          policy: { scope: ports.embedding.scope, entitlements },
          lists,
          clock,
          logger,
          reuse:
            ports.meaning === undefined
              ? undefined
              : { blobs: blobStore, embedder: ports.meaning.embedder },
        });
  // What the operator reads and asks of the search by meaning through the admin API.
  const embeddings = new EmbeddingReads({
    database,
    blobs: blobStore,
    clock,
    configured:
      ports.embedding === undefined
        ? undefined
        : {
            model: ports.embedding.key.model,
            dimensions: ports.embedding.key.dimensions,
            scope: ports.embedding.scope,
            reranker: ports.meaning?.reranker?.model ?? null,
          },
    vectors: ports.embedding?.vectors ?? false,
    jobs: queue,
    lists,
  });

  // People sign in only where the deployment is configured for it and the git host can be
  // asked who they are. Everything that follows from it hangs off this one value: without it
  // there are no sessions, no tokens, and nothing but public repositories.
  let auth: AppAuth | undefined;
  let permissions: Permissions | undefined;
  if (config.auth !== undefined && ports.login !== undefined) {
    const origin = config.web?.publicUrl;
    if (origin === undefined) {
      throw new ConfigError([
        "PUBLIC_URL: required for signing in, which needs one origin to come back to",
      ]);
    }
    const secrets = createSecrets(config.auth.secret);
    const secure = origin.startsWith("https://");
    const credentials = new UserCredentials({
      database,
      login: ports.login,
      secrets,
      clock,
      logger,
      keepPastSessions: config.auth.sessionHistoryMs > 0,
    });
    const sessions = new Sessions({
      database,
      clock,
      logger,
      ttlMs: config.auth.sessionTtlMs,
      historyMs: config.auth.sessionHistoryMs,
      secure,
      accounts: "git-host",
    });
    const clients = new OAuthClients({
      database,
      clock,
      logger,
      fetchDocument: ports.fetchClientDocument ?? fetchPublicDocument,
      rateLimits,
      ...(config.auth.maxUnusedClients === undefined
        ? {}
        : { maxUnusedClients: config.auth.maxUnusedClients }),
    });
    const repoPermissions = new Permissions({
      database,
      login: ports.login,
      credentials,
      clock,
      ttlMs: config.auth.permissionTtlMs,
    });
    permissions = repoPermissions;
    const tokens = new RepoTokens({ database, clock, logger });
    const autoConnect = new AutoConnect({
      database,
      clock,
      logger,
      keys: new IssuerKeys({
        fetchDocument: ports.fetchIssuerDocument ?? fetchPublicDocument,
        clock,
        logger,
      }),
      origin,
      accessTokenTtlMs: config.auth.accessTokenTtlMs,
    });
    auth = {
      origin,
      sessions,
      credentials,
      clients,
      tokens,
      connections: new Connections({ database, clock, logger, tokens, origin }),
      autoConnect,
      hostLogin: ports.login,
      clock,
      administers: (user, coordinates) => repoPermissions.administers(user, coordinates),
      index: embeddings,
      login: new Login({
        database,
        login: ports.login,
        credentials,
        sessions,
        secrets,
        clock,
        logger,
        origin,
        secure,
      }),
      authorization: new AuthorizationServer({
        database,
        clients,
        secrets,
        clock,
        logger,
        origin,
        accessTokenTtlMs: config.auth.accessTokenTtlMs,
        refreshTokenTtlMs: config.auth.refreshTokenTtlMs,
        autoConnect,
      }),
    };
  }

  // An installation that keeps accounts of its own signs them in itself, with an email and a
  // password (ADR-0171). Such an account is nobody to a git host: nothing of `auth` is made
  // for it, so no private repository of a host is ever resolved for one.
  let accounts: AppAccounts | undefined;
  if (config.accounts !== undefined) {
    const origin = config.web?.publicUrl;
    if (auth !== undefined || origin === undefined) {
      throw new ConfigError([
        auth !== undefined
          ? "LOCAL_ACCOUNTS: cannot be true where people sign in at a git host"
          : "PUBLIC_URL: required when LOCAL_ACCOUNTS is true: signing in needs one origin, which does not change with the request",
      ]);
    }
    const sessions = new Sessions({
      database,
      clock,
      logger,
      ttlMs: config.accounts.sessionTtlMs,
      historyMs: config.accounts.sessionHistoryMs,
      secure: origin.startsWith("https://"),
      accounts: "local",
    });
    accounts = {
      origin,
      sessions,
      accounts: new LocalAccounts({
        database,
        clock,
        logger,
        passwords: createPasswords({
          secret: config.accounts.secret,
          cost: config.accounts.passwordCost,
        }),
        sessions,
        keepPastSessions: config.accounts.sessionHistoryMs > 0,
      }),
      embeddings,
      // A command connects with a code an account approves (ADR-0179); the token made then is
      // a pack token, which the routes make, so no repository token stands behind this.
      connections: new Connections({ database, clock, logger, origin }),
    };
  }

  const mounts = new MountService({
    database,
    gitHost,
    clock,
    entitlements,
    repoTtlMs: config.mounts.repoTtlMs,
    refTtlMs: config.mounts.refTtlMs,
    staleGraceMs: Math.max(config.mounts.repoTtlMs, config.mounts.refTtlMs) * STALE_GRACE_FACTOR,
    isVerified: (key) => lists.isVerified(key),
    imageOf: (address) => images.imageFor(address),
    permissions,
    servesGitHosts: remoteHost !== undefined,
    servesLocal: config.packs !== undefined,
    localVisibility: packVisibility === undefined ? undefined : (pack) => packVisibility.of(pack),
    publicUrl: config.web?.publicUrl,
    rateLimits,
  });
  const owners =
    ports.directory === undefined
      ? undefined
      : new OwnerService({
          database,
          directory: pauseDirectoryOnRateLimit(ports.directory, paused),
          lists,
          images,
          clock,
          ttlMs: config.mounts.repoTtlMs,
          publicRepository: (coordinates) => mounts.publicRepository(coordinates),
          rateLimits,
        });
  const snapshots = new SnapshotService({
    database,
    gitHost,
    blobStore,
    clock,
    usage,
    logger,
    limits,
    concurrency: config.indexing.concurrency,
    leaseMs: config.indexing.leaseMs,
    timeoutMs: config.indexing.timeoutMs,
    minServableIndexVersion: config.indexing.minServableIndexVersion,
    hub: hubConfig.enabled,
    newLeaseOwner: randomUUID,
    onIndexed:
      triggers === undefined ? undefined : (mount, snapshot) => triggers.onIndexed(mount, snapshot),
    rateLimits,
    // How much index the installation holds, and how many indexes no ref points at are kept
    // (ADR-0199).
    capacity: new IndexCapacity({
      database,
      clock,
      logger,
      lists,
      maxBytes: config.indexing.capacityBytes,
    }),
    keep: config.indexing.keep,
  });

  const reader = createMountReader({
    database,
    blobStore,
    gitHost,
    snapshots,
    limits,
    rateLimits,
    meaning:
      ports.meaning === undefined
        ? undefined
        : {
            ...ports.meaning,
            onSearched:
              triggers === undefined
                ? undefined
                : (mount, snapshot) => triggers.onSearched(mount, snapshot),
          },
  });
  // The owner's picture, fetched once for the icon of an address's server and for its social
  // preview alike.
  const pictures = new PictureFetcher({
    fetch: ports.fetch ?? ((input, init) => fetch(input, init)),
    clock,
  });
  // Social previews are pages' business: without a web build there is nothing to draw them for.
  const social =
    ports.web === undefined
      ? undefined
      : new SocialCards({
          pictures,
          clock,
          logger,
          fonts: ports.web.fonts,
          concurrency: config.web?.socialConcurrency,
        });

  // The bytes of a file of a pack of the deployment's own directory are sent from the directory
  // (ADR-0077); a repository of a git host has them at the host.
  const packs = config.packs;
  const requests = {
    addresses: createClientAddressResolver({
      trustedProxies: config.http?.trustedProxies ?? [],
      header: config.http?.clientIpHeader ?? "x-forwarded-for",
    }),
    requestIdHeader: config.http?.requestIdHeader ?? "x-request-id",
    clientCountryHeader: config.http?.clientCountryHeader,
    clientRegionHeader: config.http?.clientRegionHeader,
    clientCityHeader: config.http?.clientCityHeader,
    accessLog: config.http?.accessLog ?? true,
    newRequestId: randomUUID,
    now: () => performance.now(),
  };
  // Where the admin API has a port of its own it has an app of its own, and the app everyone
  // reaches is given none of it (ADR-0169).
  const operator =
    config.admin?.token !== undefined && config.admin.port !== undefined
      ? createOperatorApp({ logger, requests })
      : undefined;
  // The operator makes tokens wherever there is a directory: any of its packs may be private, and
  // is then read with one (ADR-0088, ADR-0180), and a pack is published with one (ADR-0173).
  const packTokens =
    packs !== undefined
      ? new PackTokens({ database, clock, logger, accounts: accounts !== undefined })
      : undefined;
  const packStore =
    packs?.publish === undefined ? undefined : new PackStore({ root: packs.root, clock });
  const publishing =
    packs?.publish === undefined ||
    packStore === undefined ||
    packLocks === undefined ||
    directoryHost === undefined ||
    packTokens === undefined
      ? undefined
      : {
          service: new Publishing({
            store: packStore,
            locks: packLocks,
            database,
            clock,
            logger,
            limits,
            config: packs.publish,
            host: directoryHost,
            mounts,
            snapshots,
            // The answers kept of a pack that was withdrawn are given no more (ADR-0161).
            onWithdrawn: hub === undefined ? undefined : () => hub.forget(),
          }),
          tokens: packTokens,
          maxBytes: packs.publish.maxBytes,
        };
  const app = createApp({
    database,
    auth,
    accounts,
    rateLimits,
    audit,
    hub,
    search: { cacheMs: hubConfig.cacheMs, sitemapTerms: hubConfig.sitemapTerms },
    rawFile:
      packs === undefined
        ? undefined
        : (mount, path) => {
            if (mount.address.host !== "local") {
              return Promise.resolve(undefined);
            }
            const open = () => openPackFile(packs.root, mount.coordinates, path);
            return packLocks === undefined
              ? open()
              : packLocks.run(packLockKey(mount.coordinates.owner, mount.coordinates.repo), open);
          },
    webhooks:
      ports.events === undefined
        ? undefined
        : {
            source: ports.events,
            events: new HostEvents({
              database,
              clock,
              host: ports.events.host,
              repoTtlMs: config.mounts.repoTtlMs,
              refTtlMs: config.mounts.refTtlMs,
              // The answers kept of a repository made private are given no more (ADR-0161).
              onClosed: hub === undefined ? undefined : () => hub.forget(),
              keepPastSessions: (config.auth?.sessionHistoryMs ?? 0) > 0,
            }),
          },
    owners,
    mounts,
    snapshots,
    indexCapacityBytes: config.indexing.capacityBytes,
    reader,
    lists,
    showcase,
    images,
    legal,
    // The listing of the directory's packs (ADR-0168): its names are kept as long as a ref is.
    packs:
      packs === undefined ? undefined : { root: packs.root, namesTtlMs: config.mounts.refTtlMs },
    landing: (config.web?.tags?.landingSections?.length ?? 1) > 0,
    // What a browser may be used for (ADR-0177); left out, anything, as on a public deployment.
    browsers: config.http,
    admin:
      config.admin?.token === undefined
        ? undefined
        : { token: config.admin.token, embeddings, on: operator },
    openaiAppsChallenge: config.openaiAppsChallenge,
    securityContact: config.securityContact,
    // The tokens of the directory's packs, and who reads each of them (ADR-0088, ADR-0180).
    packTokens,
    packVisibility,
    publishing,
    packReads:
      packs === undefined || packVisibility === undefined
        ? undefined
        : new PublishReads({
            root: packs.root,
            store: packStore,
            database,
            mounts,
            embeddingKey: ports.embedding?.vectors === true ? ports.embedding.key : undefined,
            visibility: packVisibility,
          }),
    web: ports.web,
    social,
    pictures,
    logger,
    isShuttingDown: ports.isShuttingDown,
    requests,
    tools: {
      reader,
      usage,
      stats: ports.stats ?? noUsageStats,
      clock,
      logger,
      indexWaitMs: config.indexing.waitMs,
      publicUrl: config.web?.publicUrl,
      version: config.version ?? UNRELEASED_VERSION,
    },
  });
  return {
    app,
    operator,
    audit,
    snapshots,
    lists,
    showcase,
    images,
    legal,
    auth,
    accounts: accounts?.accounts,
  };
}

/** The `api` role as it runs: where it listens, and how it is stopped. */
export interface RunningApi {
  /** The port everyone reaches, and the operator's own where the admin API has one (ADR-0169). */
  readonly ports: { readonly main: number; readonly operator: number | undefined };
  /**
   * Stops accepting, lets requests in flight finish within the grace period, hands unfinished
   * indexing back and closes what the role opened. Resolves when all of it is done; a second
   * call waits for the first.
   */
  shutdown(signal: string): Promise<void>;
}

/** One listener of the role. */
interface Listener {
  readonly port: number;
  /** Takes no new connection and ends each there is once its answer is out. */
  stop(): Promise<void>;
  /** Cuts off what is still open. */
  cut(): void;
}

/** One listener of the role: an app on a port of the configured host, once it listens. */
async function listen(
  app: Hono<AppEnv>,
  port: number,
  http: Config["http"],
  /** Where packs are published here (ADR-0173): how long an upload may take to arrive. */
  uploadTimeoutMs?: number,
): Promise<Listener> {
  // Without options of its own for another protocol, what the adapter makes is a server of HTTP/1.
  const server = serve({
    fetch: app.fetch,
    hostname: http.host,
    port,
    serverOptions: {
      // A proxy in front reuses idle connections. If this side closes them first, the proxy
      // now and then sends a request into a connection that is already gone.
      keepAliveTimeout: http.keepAliveMs,
      // A listener has one time for every request. Where packs are published it is an upload's,
      // and every other request is ended at the time it had, below (ADR-0173).
      requestTimeout: Math.max(http.requestTimeoutMs, uploadTimeoutMs ?? 0),
      headersTimeout: Math.min(http.requestTimeoutMs, 60_000),
    },
  }) as Server;
  const stop = stopOf(server);
  if (uploadTimeoutMs !== undefined && uploadTimeoutMs > http.requestTimeoutMs) {
    boundRequestTime(server, {
      timeoutMs: http.requestTimeoutMs,
      exempt: isPublishRequest,
    });
  }
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  return {
    port: typeof address === "object" && address !== null ? address.port : port,
    stop,
    cut: () => server.closeAllConnections(),
  };
}

/**
 * The composition root of the `api` role: builds the dependency graph, serves HTTP, and owns
 * shutdown. Resolves when the process has shut down cleanly.
 */
export async function runApi(config: Config, logger: Logger): Promise<void> {
  const api = await startApi(config, logger);
  await new Promise<void>((resolve) => {
    const stop = (signal: string) => void api.shutdown(signal).then(resolve);
    process.once("SIGTERM", () => stop("SIGTERM"));
    process.once("SIGINT", () => stop("SIGINT"));
  });
}

/**
 * Builds the dependency graph of the `api` role and opens its listeners: the one everyone
 * reaches and, where the admin API has a port of its own, the operator's (ADR-0169). Resolves
 * once they listen, with what stops the role.
 */
export async function startApi(config: Config, logger: Logger): Promise<RunningApi> {
  const database = createDatabase({
    connectionString: config.database.url,
    maxConnections: config.database.poolMax,
    applicationName: `${SERVER_NAME}-api`,
  });
  let web: WebBundle | undefined;
  if (config.web.root !== undefined) {
    try {
      web = await loadWebBundle(config.web.root, {
        publicUrl: config.web.publicUrl,
        // The pages offer signing in where the deployment is configured for it, and a search
        // where the deployment searches across its packs (ADR-0075).
        tags: {
          ...config.web.tags,
          signIn:
            config.auth !== undefined
              ? LOGIN_HOST
              : config.accounts !== undefined
                ? LOCAL_HOST_KEY
                : undefined,
          search: (config.hub ?? HUB_DEFAULTS).enabled,
          // Whether there is a git host, and who reads the packs of the directory (ADR-0168).
          gitHost: config.gitHosts.length > 0,
          packs: config.packs?.access,
        },
      });
    } catch (error) {
      if (error instanceof WebBundleError) {
        // A setting that points at the wrong place, not a failure of the process.
        throw new ConfigError([`WEB_ROOT: ${error.message}`]);
      }
      throw error;
    }
    logger.info(
      {
        publicUrl: config.web.publicUrl ?? "(per request)",
        analytics: config.web.tags.googleAnalyticsId !== undefined,
      },
      "serving the web UI",
    );
  }

  if ((config.auth !== undefined || config.accounts !== undefined) && web === undefined) {
    // Signing in and agreeing to a client happen on pages; without them a person has nowhere
    // to do either, and a client would be sent to a page that is not there.
    throw new ConfigError(["WEB_ROOT: required for signing in, which happens on the web UI"]);
  }

  const recorder = config.stats.enabled
    ? new UsageRecorder({ database, clock: systemClock, logger, secret: config.stats.hashSecret })
    : undefined;
  recorder?.start(config.stats.flushMs);

  // One connection to the git host for everything: reading repositories, as the deployment or
  // through the app's installations, and signing people in through the same app. A deployment
  // without a git host (ADR-0168) makes none of it: there is then no client that could ask one.
  let gitHost: ReturnType<typeof createGitHubHost> | undefined;
  let login: ReturnType<typeof createGitHubLogin> | undefined;
  let events: ReturnType<typeof createGitHubEvents> | undefined;
  if (config.gitHosts.length > 0) {
    const github: GitHubHostOptions = {
      baseUrl: config.github.apiUrl,
      userAgent: userAgentOf(config.version),
      token: async () => config.github.token,
      ...(config.auth === undefined
        ? {}
        : {
            app: { appId: config.auth.github.appId, privateKey: config.auth.github.privateKey },
          }),
    };
    const connection = connectGitHub(github);
    gitHost = createGitHubHost(github, connection);
    login =
      config.auth === undefined
        ? undefined
        : createGitHubLogin(
            {
              ...github,
              clientId: config.auth.github.clientId,
              clientSecret: config.auth.github.clientSecret,
              ...(config.auth.github.webUrl === undefined
                ? {}
                : { webUrl: config.auth.github.webUrl }),
            },
            connection,
          );
    events =
      config.auth?.github.webhookSecret === undefined
        ? undefined
        : createGitHubEvents({ secret: config.auth.github.webhookSecret });
  }
  if (config.packs !== undefined) {
    // Packs that were served to everyone before the deployment, an owner or the pack itself was
    // made private are written down as public no longer, before this process lists or searches
    // anything (ADR-0088, ADR-0180), and those made public since are written down as public.
    await new PackVisibility({
      database,
      clock: systemClock,
      logger,
      fallback: config.packs.access === "token" ? "private" : "public",
    }).reconcile();
  }
  // A deployment that takes published packs writes its directory (ADR-0173): it says so now
  // when it cannot, and mends what a process that stopped half-way left there.
  const publish = config.packs?.publish;
  const packStore =
    config.packs === undefined || publish === undefined
      ? undefined
      : new PackStore({ root: config.packs.root, clock: systemClock });
  if (packStore !== undefined) {
    try {
      await packStore.prepare();
    } catch (error) {
      if (error instanceof PackStoreError && error.code === "not_writable") {
        throw new ConfigError([
          "PACKS_PUBLISH: the directory of PACKS_DIR cannot be written by this process",
        ]);
      }
      throw error;
    }
  }
  if (config.packs !== undefined) {
    // What is kept of a pack is kept while the directory lists its folder under its names
    // (ADR-0198): a record under other names is removed before this process serves from it, once
    // a tree a stopped publish left half-way is back in place.
    await reconcilePackRecords({ database, root: config.packs.root, logger });
  }
  const janitor = new Janitor({
    database,
    clock: systemClock,
    logger,
    sessionHistoryMs: config.auth?.sessionHistoryMs ?? config.accounts?.sessionHistoryMs ?? 0,
    auditRetentionMs: config.audit.retentionMs,
    strayBodyMs: config.indexing.timeoutMs,
    publishing:
      packStore === undefined || publish === undefined
        ? undefined
        : {
            store: packStore,
            recordMs: publish.recordMs,
            // An upload may take its time to arrive, and as long again to be checked.
            stagingMs: publish.timeoutMs * 2 + STAGING_GRACE_MS,
          },
  });
  janitor.start(JANITOR_INTERVAL_MS);

  // Where the search by meaning is configured (ADR-0064, ADR-0065), queries are embedded and the
  // nearest sections fused with the words' results, the first of them reranked where a reranker
  // is configured too; and the sections of every commit this process indexes are queued for the
  // worker to embed. The database has to keep vectors, and for the queue the migrate role has to
  // have installed it; without either, the api serves by words as before and says so once.
  let jobs: JobQueue | undefined;
  let embedding: ApiPorts["embedding"];
  let meaning: ApiPorts["meaning"];
  if (config.meaning.embeddings !== undefined) {
    const key = vectorKeyOf(config.meaning.embeddings);
    const supported = await supportsSectionVectors(database);
    if (!supported) {
      logger.warn(
        { model: key.model },
        "the database has no vector extension, so nothing is embedded and the search stays by words",
      );
    }
    meaning = {
      embedder: withQueryCache(
        createEmbedderOf(config.meaning.embeddings, userAgentOf(config.version)),
      ),
      reranker:
        config.meaning.reranker === undefined
          ? undefined
          : createRerankerOf(config.meaning.reranker, userAgentOf(config.version)),
      rerankCandidates: config.meaning.reranker?.candidates,
      scales: {
        near: config.meaning.embeddings.near,
        far: config.meaning.embeddings.far,
        relevant: config.meaning.reranker?.relevant,
        irrelevant: config.meaning.reranker?.irrelevant,
      },
      key: supported ? key : undefined,
    };
    try {
      jobs = await createJobQueue(database, {
        role: "api",
        onError: (error) => logger.error({ err: error }, "the job queue failed"),
        onWarning: (message) => logger.warn({ message }, "the job queue warns"),
      });
      await ensureJobQueues(jobs);
    } catch (error) {
      logger.warn(
        { err: error },
        "the job queue could not be opened, so the commits this process indexes wait for the worker's sweep to be embedded",
      );
    }
    embedding = { jobs, key, scope: config.meaning.embeddings.scope, vectors: supported };
    logger.info(
      {
        model: key.model,
        scope: config.meaning.embeddings.scope,
        reranker: config.meaning.reranker?.model,
        vectors: supported,
        queue: jobs !== undefined,
      },
      "the search by meaning is configured",
    );
  }

  let shuttingDown = false;
  const { app, operator, snapshots } = createApi(config, {
    embedding,
    meaning,
    web,
    stats: recorder,
    database,
    gitHost,
    directory: gitHost,
    login,
    events,
    clock: systemClock,
    // Ports with a default implementation. A build that layers its own packages on top of this
    // image replaces them here; nothing else in the codebase knows about plans or billing.
    entitlements: allowEverything,
    usage: discardUsage,
    logger,
    isShuttingDown: () => shuttingDown,
  });

  const listeners = [await listen(app, config.http.port, config.http, publish?.timeoutMs)];
  logger.info({ host: config.http.host, port: config.http.port }, "api listening");
  if (operator !== undefined && config.admin.port !== undefined) {
    try {
      listeners.push(await listen(operator, config.admin.port, config.http));
    } catch (error) {
      // Not half a role: without the operator's listener the other one does not stay up.
      void listeners[0]?.stop();
      throw error;
    }
    logger.info(
      { host: config.http.host, port: config.admin.port },
      "the admin API listening on its own port",
    );
  } else if (config.admin.port !== undefined) {
    logger.info("ADMIN_PORT is set without ADMIN_TOKEN: there is no admin API to answer there");
  }

  let stopped: Promise<void> | undefined;
  const shutdown = (signal: string): Promise<void> => {
    stopped ??= (async () => {
      shuttingDown = true;
      logger.info({ signal }, "shutting down");
      // Whatever is still open when the grace period ends is cut off.
      const force = setTimeout(() => {
        logger.warn("grace period over; closing open connections");
        for (const listener of listeners) {
          listener.cut();
        }
      }, config.http.shutdownGraceMs);
      force.unref();

      // Stop accepting, let requests in flight finish, hand unfinished indexing back, close.
      await Promise.all(listeners.map((listener) => listener.stop()));
      clearTimeout(force);
      await snapshots.close();
      await jobs?.stop({ timeoutMs: 5000 });
      await recorder?.close();
      await janitor.close();
      await database.close();
      logger.info("shutdown complete");
    })();
    return stopped;
  };
  return {
    ports: { main: listeners[0]?.port ?? config.http.port, operator: listeners[1]?.port },
    shutdown,
  };
}
