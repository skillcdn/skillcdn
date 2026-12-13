import {
  type Address,
  accountAvatarUrl,
  formatAddress,
  HUB_DEFAULT_LIMIT,
  HUB_MAX_LIMIT,
  hubBody,
  type IndexNotReady,
  isGitHostKey,
  isLegalDocumentKind,
  type LegalDocumentKind,
  localOwnerOfPath,
  localOwnerPath,
  MAX_QUERY_LENGTH,
  type MountOverview,
  parseOwnerPath,
  parseRepoPath,
  REST_FEATURED_SKILL_NAMES,
  REST_PACKS_DEFAULT_LIMIT,
  REST_PACKS_MAX_LIMIT,
  REST_ROUTES,
  type RepoPath,
  RequestLimitedError,
  type RestFeatured,
  type RestLegalDocument,
  type RestMount,
  type RestPacks,
  type RestRepository,
  type RestRepositoryCard,
  type RestShowcase,
  rawFileUrl,
  mountBody as restMountBody,
  restRepoTranslations,
} from "@skillcdn/core";
import { isStatementTimeout } from "@skillcdn/db";
import { type Reader, ReaderInputError } from "@skillcdn/reader";
import {
  errorBody,
  hostFailure,
  queryNotUtf8,
  type RawFile,
  registerAddressRoutes,
  type UsageHooks,
} from "@skillcdn/serve";
import type { Context, Hono } from "hono";
import * as z from "zod";
import type { Logger } from "../logger.js";
import type { Mount } from "../mounts/mount-service.js";
import { OwnerNotFoundError, type OwnerService } from "../owners/owner-service.js";
import { SearchBusyError } from "../search/cache.js";
import { answeredInFull, type HubSearch, type SearchScope } from "../search/hub.js";
import type { CrossOrigin } from "./browser-guard.js";
import { limitedResponse } from "./limited.js";
import { PacksCursorError, type PacksQuery } from "./pack-listing.js";
import type { AppEnv } from "./request-context.js";

/**
 * What a search's answer tells the caches (ADR-0075, ADR-0161): a cache in front of the
 * deployment may keep it for the time configured and no longer, a browser for a minute; or
 * nothing at all, where the deployment keeps nothing. Not stale while it asks again: a pack
 * made private or blocked leaves the answers within the time configured.
 */
/** What everyone's answer of a search varies on where a request's credentials may widen it. */
export const CREDENTIALS_VARY = "authorization, cookie";

export function searchCacheControl(cacheMs: number): string {
  if (cacheMs <= 0) {
    return "no-store";
  }
  const seconds = Math.round(cacheMs / 1000);
  return `public, max-age=60, s-maxage=${seconds}`;
}

export interface RestDependencies {
  readonly reader: Reader<Mount>;
  readonly logger: Logger;
  /** The CORS of a route, for the origins the deployment lets read (ADR-0177). */
  readonly cors: CrossOrigin;
  /** Resolves the address after `prefix` in the request path, or answers with the error. */
  readonly mountAt: (c: Context<AppEnv>, prefix: string) => Promise<Mount | Response>;
  /** Resolves an address without a request around it. `undefined` when it does not resolve. */
  readonly mountOf: (address: Address) => Promise<Mount | undefined>;
  /** The addresses the operator features, as the lists say right now. */
  readonly featured: () => Promise<readonly Address[]>;
  /**
   * Which addresses everyone may be shown now, asked for each request a list kept for a while
   * is given to: a pack of the directory made private since is left out of it at once
   * (ADR-0180). Left out, every address the list holds.
   */
  readonly shownToEveryone?: (() => Promise<(address: string) => boolean>) | undefined;
  /** The landing showcase as the pages read it, as the operator wrote it right now (ADR-0028). */
  readonly showcase: () => Promise<RestShowcase>;
  /** A page of the deployment's own, when the operator wrote it (ADR-0029). */
  readonly legal: (kind: LegalDocumentKind) => Promise<RestLegalDocument | undefined>;
  /** The pages of accounts (ADR-0037). Left out, there are none. */
  readonly owners: OwnerService | undefined;
  /**
   * A page of the packs of the deployment's own directory that the request may read (ADR-0168).
   * Left out, the deployment has no such directory, and the listing is empty.
   */
  readonly packs?: ((c: Context<AppEnv>, query: PacksQuery) => Promise<RestPacks>) | undefined;
  /** The search across every pack (ADR-0070). Left out, the route is not there. */
  readonly hub: HubSearch | undefined;
  /**
   * Which packs a request's search covers (ADR-0180); whether that is the request's own, not
   * everyone's, whose answer no cache in front may then keep for anyone; and whether a request
   * that presents a token or a session may be answered otherwise, which everyone's answer then
   * tells a cache by what it varies on.
   */
  readonly searchScope: (c: Context<AppEnv>) => Promise<{
    readonly scope: SearchScope;
    readonly personal: boolean;
    readonly varies?: boolean;
  }>;
  /**
   * How long a cache in front of the deployment may keep the answer of a search (ADR-0075), in
   * milliseconds; 0 or left out, the answer is not to be kept.
   */
  readonly searchCacheMs?: number | undefined;
  /** Milliseconds from a clock that never goes backwards. */
  readonly now: () => number;
  /** What the deployment counts of the reads, as it counts the tools' (ADR-0050). */
  readonly hooks?: UsageHooks<Mount> | undefined;
  /**
   * The bytes of a file of a pack the deployment serves from its own directory (ADR-0077), for
   * the `raw` route; left out, or nothing for a mount, the route sends the reader to the source.
   */
  readonly rawFile?: ((mount: Mount, path: RepoPath) => Promise<RawFile | undefined>) | undefined;
}

/** The featured list is the same for everyone and costs several queries per address. */
const FEATURED_CACHE_MS = 30_000;

/** The git host pages an account's listing; it stops long before this. */
const ownerQuery = z.object({ page: z.coerce.number().int().min(1).max(100).optional() });
/** The size of the owner's picture the pages ask the host for: 80 CSS pixels on a 2x screen. */
const AVATAR_SIZE = 160;

function repositoryOf(mount: Mount): RestRepository {
  const { repository } = mount.repo;
  const { host } = mount.address;
  return {
    host,
    owner: repository.owner.login,
    name: repository.name,
    defaultBranch: repository.defaultBranch,
    description: repository.description ?? null,
    // The owner of a pack served from a directory of the deployment is a name with no picture
    // anywhere (ADR-0071).
    avatar: isGitHostKey(host)
      ? accountAvatarUrl(host, repository.owner.hostAccountId, AVATAR_SIZE)
      : "",
    visibility: repository.visibility,
  };
}

/**
 * Where the picture that stands for the address is loaded from (ADR-0031): the operator's, else
 * the one the manifest declares, which is a file of the repository at the commit the mount shows
 * or a URL as written; `null` when there is neither.
 */
function imageOf(
  mount: Mount,
  manifest: { readonly image: string | undefined } | undefined,
): string | null {
  if (mount.image !== undefined) {
    return mount.image;
  }
  const declared = manifest?.image;
  if (declared === undefined) {
    return null;
  }
  if (/^https:\/\//i.test(declared)) {
    return declared;
  }
  const path = parseRepoPath(declared);
  const { repository } = mount.repo;
  return path.ok
    ? rawFileUrl(
        { host: mount.address.host, owner: repository.owner.login, name: repository.name },
        mount.commit,
        path.value,
      )
    : null;
}

/**
 * What an address serves, as the API says it: shared with the page rendered for browsers. The
 * shape is core's; what only this server knows, the repository as the host shows it and where
 * its picture is, is added here.
 */
export function mountBody(
  mount: Mount,
  answer: IndexNotReady | { readonly status: "ready"; readonly overview: MountOverview },
): RestMount {
  return restMountBody(
    {
      address: mount.address,
      repository: repositoryOf(mount),
      commit: mount.commit,
      verified: mount.verified,
      image: (manifest) => imageOf(mount, manifest),
    },
    answer,
  );
}

/**
 * A repository on a card, as the featured list and the listing of the deployment's own packs
 * show it: what it calls itself once indexed, what stands for it, and how much it holds.
 */
export function repositoryCard(
  mount: Mount,
  answer: IndexNotReady | { readonly status: "ready"; readonly overview: MountOverview },
): RestRepositoryCard {
  const ready = answer.status === "ready" ? answer.overview : undefined;
  return {
    address: formatAddress(mount.address),
    repository: repositoryOf(mount),
    manifest:
      ready?.manifest === undefined
        ? null
        : {
            name: ready.manifest.name ?? null,
            description: ready.manifest.description,
            translations: restRepoTranslations(ready.manifest.translations),
          },
    verified: mount.verified,
    image: imageOf(mount, ready?.manifest),
    status: answer.status,
    skillCount: ready?.skillCount ?? null,
    documentCount: ready?.documentCount ?? null,
    skills: ready?.skills.map((skill) => skill.name) ?? [],
  };
}

export { errorBody, hostFailure } from "@skillcdn/serve";

/** What the pages render with, as the routes answer it. */
export interface RestAnswers {
  /** The featured list, kept for a moment as the route keeps it. */
  featured(): Promise<RestFeatured>;
}

/** Registers the REST API of docs/specs/rest.md on the app. */
export function registerRest(app: Hono<AppEnv>, dependencies: RestDependencies): RestAnswers {
  const { reader, logger, mountAt, mountOf, featured, showcase, legal, now } = dependencies;

  /** Parses the query string, or answers 400 without repeating what was sent. */
  const queryOf = <Schema extends z.ZodType>(
    c: Context<AppEnv>,
    schema: Schema,
  ): z.infer<Schema> | Response => {
    const notUtf8 = queryNotUtf8(c.req.url);
    if (notUtf8 !== undefined) {
      return c.json(errorBody("request.invalid", notUtf8), 400);
    }
    const parsed = schema.safeParse(c.req.query());
    if (parsed.success) {
      return parsed.data;
    }
    const names = [...new Set(parsed.error.issues.map((issue) => issue.path.join(".")))];
    return c.json(
      errorBody("request.invalid", `Missing or malformed query parameters: ${names.join(", ")}.`),
      400,
    );
  };

  /** Failures of the git host are the caller's to retry; anything else is ours to look at. */
  const failure = (c: Context<AppEnv>, error: unknown): Response => {
    if (error instanceof ReaderInputError) return c.json(errorBody(error.code, error.message), 400);
    if (error instanceof RequestLimitedError) return limitedResponse(c, error);
    const known = hostFailure(error);
    if (known !== undefined) {
      if (known.retryAfterSeconds !== undefined) {
        c.header("retry-after", String(known.retryAfterSeconds));
      }
      return c.json(errorBody(known.code, known.message), known.status as 503);
    }
    logger.error({ err: error, requestId: c.get("requestId") }, "rest request failed");
    return c.json(errorBody("internal", "The request could not be served."), 500);
  };

  // The API is read-only, so a page of an origin the deployment lets read may call it
  // (ADR-0177). No cookie travels with such a request; a token in the `authorization` header may
  // (docs/specs/rest.md#authorization), and its challenge is readable. The request id is exposed
  // so that a report can be matched to the logs. Said here for everything under `/api/`, the
  // routes of the serve package below included, which therefore say nothing of it themselves.
  app.use(
    "/api/*",
    dependencies.cors({
      allowMethods: ["GET", "HEAD", "OPTIONS"],
      exposeHeaders: ["x-request-id", "retry-after", "www-authenticate", "x-next-cursor"],
    }),
  );

  // The routes that read an address are the serve package's, over this deployment's reader,
  // for whoever mountAt says the request is for.
  registerAddressRoutes(app, {
    cors: false,
    hooks: dependencies.hooks,
    clientAddress: (c) => c.get("clientAddress"),
    reader,
    logger,
    mountAt,
    mountBody,
    requestFields: (c) => ({ requestId: c.get("requestId") }),
    rawFile: dependencies.rawFile,
  });

  let featuredCache: { readonly until: number; readonly body: Promise<RestFeatured> } | undefined;

  const loadFeatured = async (): Promise<RestFeatured> => {
    const items = await Promise.all(
      (await featured()).map(async (address): Promise<RestFeatured["items"]> => {
        try {
          const mount = await mountOf(address);
          if (mount === undefined) {
            return [];
          }
          const answer = await reader.overview(mount, REST_FEATURED_SKILL_NAMES);
          // A repository without a license is served with its provenance, never promoted
          // (ADR-0026). The operator sees why in the log, not the visitor.
          if (answer.status === "ready" && answer.overview.license.kind === "none") {
            logger.info(
              { address: formatAddress(address) },
              "featured repository has no license and is not shown",
            );
            return [];
          }
          return [repositoryCard(mount, answer)];
        } catch (error) {
          logger.warn({ err: error, address: formatAddress(address) }, "featured address failed");
          return [];
        }
      }),
    );
    return { items: items.flat() };
  };

  const featuredNow = (): Promise<RestFeatured> => {
    if (featuredCache === undefined || featuredCache.until <= now()) {
      const body = loadFeatured();
      featuredCache = { until: now() + FEATURED_CACHE_MS, body };
      body.catch(() => {
        featuredCache = undefined;
      });
    }
    return featuredCache.body;
  };

  /** The featured list as a request is given it: what was kept, less what everyone may not be shown now. */
  const featuredForNow = async (): Promise<RestFeatured> => {
    const body = await featuredNow();
    const shown = await dependencies.shownToEveryone?.();
    return shown === undefined ? body : { items: body.items.filter((item) => shown(item.address)) };
  };

  app.get(REST_ROUTES.featured, async (c) => c.json(await featuredForNow()));

  // The packs of the deployment's own directory that the request may read (ADR-0168): a page
  // of cards, by owner and then by name. A request that may read none is answered an empty
  // list, as a deployment without such a directory answers everyone.
  const packsQuery = z.object({
    owner: z
      .string()
      .refine((value) => localOwnerOfPath(localOwnerPath(value)) !== undefined)
      .optional(),
    cursor: z.string().min(1).max(512).optional(),
    limit: z.coerce.number().int().min(1).max(REST_PACKS_MAX_LIMIT).optional(),
  });
  app.get(REST_ROUTES.packs, async (c) => {
    const query = queryOf(c, packsQuery);
    if (query instanceof Response) {
      return query;
    }
    if (dependencies.packs === undefined) {
      return c.json({ items: [], nextCursor: null } satisfies RestPacks);
    }
    try {
      return c.json(
        await dependencies.packs(c, {
          owner: query.owner,
          cursor: query.cursor,
          limit: query.limit ?? REST_PACKS_DEFAULT_LIMIT,
        }),
      );
    } catch (error) {
      if (error instanceof PacksCursorError) {
        return c.json(errorBody("request.invalid", error.message), 400);
      }
      return failure(c, error);
    }
  });

  // Empty when the operator wrote nothing: the pages then show the build's own showcase.
  app.get(REST_ROUTES.showcase, async (c) => c.json(await showcase()));

  // The search across every public pack (ADR-0070): what the root's MCP server answers, as data.
  const { hub } = dependencies;
  if (hub !== undefined) {
    const searchQuery = z.object({
      query: z
        .string()
        .min(1)
        .max(MAX_QUERY_LENGTH)
        .refine((value) => value.trim().length > 0),
      limit: z.coerce.number().int().min(1).max(HUB_MAX_LIMIT).optional(),
    });
    app.get(REST_ROUTES.search, async (c) => {
      const query = queryOf(c, searchQuery);
      if (query instanceof Response) {
        return query;
      }
      try {
        const { scope, personal, varies } = await dependencies.searchScope(c);
        const result = await hub.search(query.query, query.limit ?? HUB_DEFAULT_LIMIT, scope);
        // An answer without its words, its meaning or a result the git host was not asked about
        // in time is for whoever asked, and for no cache; so is one of what this request alone
        // may read (ADR-0180).
        c.header(
          "cache-control",
          personal
            ? "private, no-store"
            : answeredInFull(result)
              ? searchCacheControl(dependencies.searchCacheMs ?? 0)
              : "no-store",
        );
        if (!personal && varies === true) {
          // Everyone's answer is not the answer of one who signs in or presents a token: a cache,
          // the browser's own included, keeps it for those who present neither.
          c.header("vary", CREDENTIALS_VARY, { append: true });
        }
        return c.json(hubBody(result));
      } catch (error) {
        // Only an answer is for a cache to keep: a search that was refused, ran out of time or
        // failed may answer the next one who asks.
        c.header("cache-control", "no-store");
        if (error instanceof SearchBusyError) {
          c.header("retry-after", String(error.retryAfterSeconds));
          return c.json(errorBody(error.code, error.message), 503);
        }
        if (isStatementTimeout(error)) {
          return c.json(
            errorBody(
              "search.timeout",
              "The search across packs ran out of time. Try fewer words, or again later.",
            ),
            503,
          );
        }
        return failure(c, error);
      }
    });
  }

  // The page of an account (ADR-0037): who it is and what it has in public, as the git host
  // says, with what is already indexed first. Asking indexes nothing.
  const { owners } = dependencies;
  if (owners !== undefined) {
    app.get(`${REST_ROUTES.owners}/*`, async (c) => {
      const query = queryOf(c, ownerQuery);
      if (query instanceof Response) {
        return query;
      }
      const owner = parseOwnerPath(new URL(c.req.url).pathname.slice(REST_ROUTES.owners.length));
      if (owner === undefined) {
        return c.json(errorBody("owner.invalid", "Write an account as gh/<owner>."), 400);
      }
      try {
        return c.json(await owners.page(owner, query.page ?? 1));
      } catch (error) {
        if (error instanceof OwnerNotFoundError) {
          return c.json(errorBody("owner.not_found", "The account was not found."), 404);
        }
        return failure(c, error);
      }
    });
  }

  // The deployment's own pages, for the pages to render (ADR-0029). A kind that is not one, and
  // a page that has not been written, are the same absence.
  app.get(`${REST_ROUTES.legal}/:kind`, async (c) => {
    const kind = c.req.param("kind");
    const document = isLegalDocumentKind(kind) ? await legal(kind) : undefined;
    return document === undefined
      ? c.json(errorBody("legal.not_found", "This page has not been written."), 404)
      : c.json(document);
  });

  return { featured: featuredForNow };
}
