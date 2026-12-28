import { createHash, timingSafeEqual } from "node:crypto";
import {
  formatAddress,
  LOCAL_HOST_KEY,
  MANAGE_ATTENTION_MAX,
  MANAGE_PAGE_MAX,
  MANAGE_QUERY_MAX_LENGTH,
  MAX_MEDIA_BYTES,
  PACK_TOKEN_DEFAULT_DAYS,
  packAddress,
  parseAddress,
  type RestPackVisibilitySet,
  ROOT_PATH,
  restPackVisibilityRequestSchema,
} from "@skillcdn/core";
import {
  type AuditEventRecord,
  type IndexTotals,
  type KeptRepository,
  type ListedPackToken,
  OPERATOR_LIST_KINDS,
  type OperatorListKind,
  type PackTokenRecord,
  purgeRepository,
} from "@skillcdn/db";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import * as z from "zod";
import { type Audit, NOBODY, OPERATOR, parseAuditActor, parseAuditCursor } from "../audit/audit.js";
import type { LocalAccounts } from "../auth/local-accounts.js";
import {
  endedTokenDetails,
  PACK_TOKEN_MAX_DAYS,
  PACK_TOKEN_MAX_LABEL_LENGTH,
  type PackTokenReach,
  type PackTokens,
} from "../auth/pack-tokens.js";
import type { PackVisibility } from "../directory/pack-visibility.js";
import { DEFAULT_REPOSITORIES, type EmbeddingReads, MAX_REPOSITORIES } from "../jobs/reads.js";
import { addressKey, type Limits } from "../limits/limits.js";
import type { Logger } from "../logger.js";
import { OperatorImageError, type OperatorImages } from "../operator/images.js";
import { LegalDocumentError, LegalDocuments } from "../operator/legal.js";
import { OperatorListError, OperatorLists } from "../operator/lists.js";
import { type Showcase, ShowcaseError } from "../operator/showcase.js";
import type { Publisher, Publishing } from "../publish/publishing.js";
import { type PublishReads, parsePublicationCursor } from "../publish/reads.js";
import {
  DEFAULT_LIMIT,
  daysInRange,
  MAX_LIMIT,
  MAX_RANGE_DAYS,
  parseUsageDay,
  type UsageRange,
  type UsageReads,
} from "../stats/usage-reads.js";
import { registerAccountOperations, shownAccount } from "./admin-accounts.js";
import { auditing, clientOf, noted, records } from "./audited.js";
import { refusalOf } from "./limited.js";
import {
  keyOfTextCursor,
  momentCursor,
  pageLimit,
  pageSearch,
  positionOfMomentCursor,
  textCursor,
} from "./list-pages.js";
import { notAPack, packAnswer, packNamed } from "./packs.js";
import type { AppEnv } from "./request-context.js";
import { errorBody } from "./rest.js";

/** What the listing of the kept indexes answers with. */
export interface KeptIndexes {
  readonly items: KeptRepository[];
  /**
   * Every index of the installation, counted as the bound on what it holds counts them
   * (ADR-0199), and that bound in bytes: `null` where there is none.
   */
  readonly total: IndexTotals & { readonly capacity: number | null };
}

/**
 * The admin API (ADR-0026, ADR-0028, ADR-0029, ADR-0031): the operator's lists, the landing
 * showcase with its uploads, the pictures of addresses, the deployment's own pages, the
 * takedown, and the usage statistics, behind one bearer token. It exists only when a token is
 * configured; otherwise the paths are nothing, like any other. Where it has a port of its own it
 * is on that listener alone, and the paths are nothing on the one everyone reaches (ADR-0169).
 */
export interface AdminDependencies {
  readonly token: string;
  /** What one client may ask in a time: a token that is not the operator's counts (ADR-0169). */
  readonly rateLimits: Limits;
  /** The record of what was done here and who was refused (ADR-0170). */
  readonly audit: Audit;
  readonly lists: OperatorLists;
  readonly showcase: Showcase;
  readonly images: OperatorImages;
  readonly legal: LegalDocuments;
  readonly purge: (address: string) => Promise<{ snapshots: number; blobs: number } | undefined>;
  readonly usage: UsageReads;
  /** The search by meaning: its state, where the embedding went, what it took, and what the operator asks of it (ADR-0064). */
  readonly embeddings: EmbeddingReads;
  /**
   * The repositories the deployment keeps indexes of, the most index entries first (ADR-0086),
   * and what the installation holds in all beside how much it may (ADR-0199).
   */
  readonly indexes: (limit: number) => Promise<KeptIndexes>;
  /**
   * The tokens of the directory's packs, where the deployment reads them with a token only or
   * takes packs published to it (ADR-0088, ADR-0173).
   */
  readonly packTokens?: PackTokens | undefined;
  /**
   * The packs of the directory and what is done to a published one (ADR-0173): the
   * list of packs where the deployment has a directory; where it takes published packs, the
   * record of what was published, one pack with its kept versions, a version put back and a
   * pack withdrawn.
   */
  readonly packs?:
    | { readonly reads: PublishReads; readonly publishing?: Publishing | undefined }
    | undefined;
  /** The accounts of the installation, where it keeps its own (ADR-0171). */
  readonly accounts?: LocalAccounts | undefined;
  /** Who reads each pack of the directory, where the deployment has one (ADR-0180). */
  readonly packVisibility?: PackVisibility | undefined;
  readonly logger: Logger;
}

const usageMetric = z.enum(["connection", "tool_call", "skill_load", "file_read", "client"]);
const subjectMetric = z.enum(["tool_call", "skill_load", "file_read"]);
const usageLimit = z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT);

export const ADMIN_PREFIX = "/admin/v1";

/** A few short fields: a token to be made, who reads a pack. */
const MAX_FIELDS_BYTES = 16 * 1024;
/** An entry is a document of words in a few languages; this is far more than any needs. */
const MAX_ENTRY_BYTES = 256 * 1024;
/** A policy in a few languages; far more than any needs. */
const MAX_DOCUMENT_BYTES = 1024 * 1024;
/** Two thousand vectors of a thousand numbers, written out. */
const MAX_IMPORT_BYTES = 48 * 1024 * 1024;
const repositoriesLimit = z.coerce
  .number()
  .int()
  .min(1)
  .max(MAX_REPOSITORIES)
  .default(DEFAULT_REPOSITORIES);

/** How many events a page of the audit record holds: 50 unless said, 200 at most. */
const auditLimit = z.coerce.number().int().min(1).max(200).default(50);
const auditAction = z.string().regex(/^[a-z0-9_.]{1,100}$/);
const DAY_MS = 86_400_000;

/**
 * A time of the audit list's `from` or `to`: a day as `YYYY-MM-DD` in UTC, or an instant with
 * its offset. A day as `to` is included whole, as it is in the usage statistics; an instant as
 * `to` is where the events end.
 */
function auditTime(text: string, bound: "from" | "to"): Date | undefined {
  if (z.iso.date().safeParse(text).success) {
    const start = new Date(`${text}T00:00:00Z`).getTime();
    return new Date(bound === "to" ? start + DAY_MS : start);
  }
  return z.iso.datetime({ offset: true }).safeParse(text).success ? new Date(text) : undefined;
}

/** An event as the audit list shows it. */
function shownEvent(event: AuditEventRecord) {
  return {
    id: event.id,
    createdAt: event.createdAt.toISOString(),
    actor: { kind: event.actorKind, id: event.actorId, label: event.actorLabel },
    client: { address: event.clientAddress, country: event.clientCountry },
    action: event.action,
    target: event.target,
    outcome: event.outcome,
    details: event.details,
  };
}

/** Equal without leaking how far the comparison got; the hashes make the lengths equal. */
export function sameToken(presented: string, expected: string): boolean {
  const digest = (value: string): Buffer => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(presented), digest(expected));
}

/**
 * What a token is to reach, from the address the operator wrote: `/local` for every pack of
 * the directory, `/local/<owner>` for every pack of an owner, `/local/<owner>/<name>` for one.
 * `"invalid"` for anything else.
 */
function reachOf(written: string): PackTokenReach | "invalid" {
  if (written === `/${LOCAL_HOST_KEY}`) {
    return undefined;
  }
  const local = (address: ReturnType<typeof parseAddress>) =>
    address.ok &&
    address.value.host === LOCAL_HOST_KEY &&
    address.value.ref === undefined &&
    address.value.path === ROOT_PATH
      ? address.value
      : undefined;
  const pack = local(parseAddress(written));
  if (pack !== undefined) {
    return { owner: pack.owner, name: pack.repo };
  }
  // An owner alone is the address of a pack of it, less the pack: the grammar's rule for the
  // name of an owner is asked of the grammar.
  const owner = local(parseAddress(`${written}/x`));
  return owner !== undefined &&
    owner.repo === "x" &&
    written === `/${LOCAL_HOST_KEY}/${owner.owner}`
    ? { owner: owner.owner }
    : "invalid";
}

function kindOf(value: string): OperatorListKind | undefined {
  return OPERATOR_LIST_KINDS.find((kind) => kind === value);
}

/** How much of a path a log line holds: what was asked for, not everything a request can write. */
const MAX_LOGGED_PATH = 200;

/**
 * The operator's door (ADR-0169): a request passes with the operator's token as its bearer
 * token, and with nothing else. One that presents another, or none, is counted for its client
 * address in the bucket `operator`; past the count every request of that address is refused
 * before anything is compared, the right token with it, until the time is over, so that a token
 * is guessed no faster than the bucket takes. Each one counted is a line of the log and an event
 * of the audit record (ADR-0170); one refused for the count is neither, so that what is written
 * is bounded by the bucket too.
 */
function operatorOnly(
  dependencies: Pick<AdminDependencies, "token" | "rateLimits" | "audit" | "logger">,
) {
  const { token, rateLimits, audit, logger } = dependencies;
  return createMiddleware<AppEnv>(async (c, next) => {
    const over = refusalOf(rateLimits, c, "operator", { count: false });
    if (over !== undefined) {
      return over;
    }
    const header = c.req.header("authorization") ?? "";
    const presented = header.startsWith("Bearer ") ? header.slice("Bearer ".length).trim() : "";
    if (presented.length === 0 || !sameToken(presented, token)) {
      rateLimits.take("operator", addressKey(c.get("clientAddress")));
      // What was presented is in no line and no event, nor any part of it: only whether there
      // was one.
      const path = c.req.path.slice(0, MAX_LOGGED_PATH);
      const credential = presented.length === 0 ? "none" : "wrong";
      logger.warn(
        {
          requestId: c.get("requestId"),
          clientAddress: c.get("clientAddress"),
          method: c.req.method,
          path,
          credential,
        },
        "a request to the admin API without the operator's token",
      );
      await audit.record({
        actor: NOBODY,
        client: clientOf(c),
        action: "operator.refused",
        target: path,
        outcome: "refused",
        details: { method: c.req.method, credential },
      });
      c.header("www-authenticate", 'Bearer realm="admin"');
      return c.json(errorBody("admin.unauthorized", "A valid admin token is required."), 401);
    }
    c.set("actor", OPERATOR);
    await next();
  });
}

/** A pack token as the lists show it: never its secret. */
const shownPackToken = (record: PackTokenRecord, author: ListedPackToken["author"]) => ({
  id: record.id,
  // What the token reaches: one pack, the packs of one owner, or the host alone for every
  // pack of the directory.
  address: record.pack === null ? `/${LOCAL_HOST_KEY}` : `/${LOCAL_HOST_KEY}/${record.pack}`,
  may: record.may,
  madeBy: record.madeBy,
  // Who made it, as people know an account (ADR-0178): null for the operator's.
  maker: author === null ? null : { email: author.email, name: author.name },
  label: record.label,
  createdAt: record.createdAt.toISOString(),
  expiresAt: record.expiresAt?.toISOString() ?? null,
  lastUsedAt: record.lastUsedAt?.toISOString() ?? null,
});

/**
 * The admin API where the operator reaches it: every operation under {@link ADMIN_PREFIX},
 * behind the operator's door. On the listener this is registered on, and on no other
 * (ADR-0169).
 */
export function registerAdmin(app: Hono<AppEnv>, dependencies: AdminDependencies): void {
  app.use(`${ADMIN_PREFIX}/*`, operatorOnly(dependencies));
  registerAdminOperations(app, ADMIN_PREFIX, dependencies);
}

/**
 * The operations of the admin API under a prefix, behind whatever authorization the caller
 * registered there before: they check no credential themselves, so that a subset of them can be
 * given to someone else than the operator under another prefix (ADR-0169). Each request that
 * changes something leaves one event of the audit record, whose actor is whoever that
 * authorization set as `actor` (ADR-0170).
 */
export function registerAdminOperations(
  app: Hono<AppEnv>,
  prefix: string,
  dependencies: Omit<AdminDependencies, "token" | "rateLimits">,
): void {
  const { lists, showcase, images, legal, usage, embeddings, audit, logger } = dependencies;

  // Every answer is one person's and never cached.
  app.use(`${prefix}/*`, async (c, next) => {
    c.header("cache-control", "no-store");
    await next();
  });
  // A route that changes something says what it is with `records`, first of its handlers.
  app.use(`${prefix}/*`, auditing(audit, prefix));
  const smallJson = bodyLimit({
    maxSize: MAX_FIELDS_BYTES,
    onError: (c) => c.json(errorBody("request.too_large", "The request body is too large."), 413),
  });
  const idOf = (c: Context<AppEnv>) => c.req.param("id");
  const kindParam = (c: Context<AppEnv>) => c.req.param("kind");

  /** The address after `start` in the request path, as the operator wrote it. */
  const addressAfter = (url: string, start: string): string =>
    decodeURIComponent(new URL(url).pathname.slice(start.length));

  /** What the operator did wrong, as a status and a body; anything else is ours to look at. */
  const refused = (c: Context<AppEnv>, error: unknown): Response => {
    if (error instanceof ShowcaseError) {
      const extra = error.problems.length === 0 ? {} : { problems: error.problems };
      const status = error.code === "media.unsupported_type" ? 415 : 400;
      return c.json(errorBody(error.code, error.message, extra), status);
    }
    if (error instanceof LegalDocumentError) {
      const extra = error.problems.length === 0 ? {} : { problems: error.problems };
      const status = error.code === "legal.invalid_kind" ? 404 : 400;
      return c.json(errorBody(error.code, error.message, extra), status);
    }
    if (error instanceof OperatorImageError) {
      const extra = error.problems.length === 0 ? {} : { problems: error.problems };
      return c.json(errorBody(error.code, error.message, extra), 400);
    }
    if (error instanceof OperatorListError) {
      return c.json(errorBody(error.code, error.message), 400);
    }
    throw error;
  };

  app.get(`${prefix}/repositories`, async (c) => {
    const wanted = c.req.query("kind");
    const kind = wanted === undefined ? undefined : kindOf(wanted);
    if (wanted !== undefined && kind === undefined) {
      return c.json(
        errorBody("admin.invalid_kind", "kind must be verified, featured or blocked."),
        400,
      );
    }
    const items = (await lists.all(kind)).map((entry) => ({
      kind: entry.kind,
      address: entry.address,
      createdAt: entry.createdAt.toISOString(),
    }));
    return c.json({ items });
  });

  for (const method of ["put", "delete"] as const) {
    const action = method === "put" ? "list_entry.added" : "list_entry.removed";
    app[method](`${prefix}/repositories/:kind/*`, records(action), async (c) => {
      const kind = kindOf(c.req.param("kind"));
      if (kind === undefined) {
        return c.json(
          errorBody("admin.invalid_kind", "kind must be verified, featured or blocked."),
          404,
        );
      }
      const written = addressAfter(c.req.url, `${prefix}/repositories/${kind}`);
      noted(c, { target: written, details: { kind } });
      try {
        if (method === "put") {
          const address = await lists.add(kind, written);
          noted(c, { target: address });
          logger.info(
            { kind, address, requestId: c.get("requestId") },
            "operator list entry added",
          );
          return c.json({ kind, address }, 200);
        }
        const removed = await lists.remove(kind, written);
        logger.info(
          { kind, address: written, removed, requestId: c.get("requestId") },
          "operator list entry removed",
        );
        return removed
          ? c.json({ kind, address: written, removed: true })
          : c.json(errorBody("admin.not_listed", "No such entry."), 404);
      } catch (error) {
        return refused(c, error);
      }
    });
  }

  // The landing showcase: entries by name, made of uploads by hash.
  app.get(`${prefix}/showcase`, async (c) => c.json(await showcase.list()));

  app.put(
    `${prefix}/showcase/:id`,
    records("showcase_entry.written", idOf),
    bodyLimit({
      maxSize: MAX_ENTRY_BYTES,
      onError: (c) => c.json(errorBody("request.too_large", "The request body is too large."), 413),
    }),
    async (c) => {
      let body: unknown;
      try {
        body = await c.req.json();
      } catch {
        return c.json(errorBody("showcase.invalid", "The body is not JSON."), 400);
      }
      try {
        const entry = await showcase.put(c.req.param("id"), body);
        logger.info({ entry: entry.id, requestId: c.get("requestId") }, "showcase entry written");
        return c.json(entry);
      } catch (error) {
        return refused(c, error);
      }
    },
  );

  app.delete(`${prefix}/showcase/:id`, records("showcase_entry.removed", idOf), async (c) => {
    const id = c.req.param("id");
    const removed = await showcase.remove(id);
    logger.info({ entry: id, removed, requestId: c.get("requestId") }, "showcase entry removed");
    return removed
      ? c.json({ id, removed: true })
      : c.json(errorBody("admin.not_found", "No such entry."), 404);
  });

  // The organizations named beside the showcase: by name, each with an upload as its mark.
  app.get(`${prefix}/organizations`, async (c) =>
    c.json({ items: (await showcase.list()).organizations ?? [] }),
  );

  app.put(
    `${prefix}/organizations/:id`,
    records("organization.written", idOf),
    bodyLimit({
      maxSize: MAX_ENTRY_BYTES,
      onError: (c) => c.json(errorBody("request.too_large", "The request body is too large."), 413),
    }),
    async (c) => {
      let body: unknown;
      try {
        body = await c.req.json();
      } catch {
        return c.json(errorBody("organization.invalid", "The body is not JSON."), 400);
      }
      try {
        const organization = await showcase.putOrganization(c.req.param("id"), body);
        logger.info(
          { organization: organization.id, requestId: c.get("requestId") },
          "organization written",
        );
        return c.json(organization);
      } catch (error) {
        return refused(c, error);
      }
    },
  );

  app.delete(`${prefix}/organizations/:id`, records("organization.removed", idOf), async (c) => {
    const id = c.req.param("id");
    const removed = await showcase.removeOrganization(id);
    logger.info(
      { organization: id, removed, requestId: c.get("requestId") },
      "organization removed",
    );
    return removed
      ? c.json({ id, removed: true })
      : c.json(errorBody("admin.not_found", "No such organization."), 404);
  });

  app.get(`${prefix}/media`, async (c) =>
    c.json({
      items: (await showcase.listMedia()).map((upload) => ({
        ...upload,
        createdAt: upload.createdAt.toISOString(),
      })),
    }),
  );

  app.post(
    `${prefix}/media`,
    records("media.uploaded"),
    bodyLimit({
      maxSize: MAX_MEDIA_BYTES,
      onError: (c) =>
        c.json(
          errorBody("media.too_large", `An upload has at most ${MAX_MEDIA_BYTES} bytes.`),
          413,
        ),
    }),
    async (c) => {
      const bytes = new Uint8Array(await c.req.arrayBuffer());
      try {
        const uploaded = await showcase.addMedia(bytes, c.req.header("content-type") ?? "");
        noted(c, {
          target: uploaded.sha,
          details: { type: uploaded.contentType, size: uploaded.size },
        });
        logger.info(
          { sha: uploaded.sha, size: uploaded.size, requestId: c.get("requestId") },
          "media uploaded",
        );
        return c.json(uploaded);
      } catch (error) {
        return refused(c, error);
      }
    },
  );

  const shaOf = (c: Context<AppEnv>) => c.req.param("sha");
  app.delete(`${prefix}/media/:sha`, records("media.removed", shaOf), async (c) => {
    const sha = c.req.param("sha");
    const outcome = await showcase.removeMedia(sha);
    logger.info({ sha, outcome, requestId: c.get("requestId") }, "media removal");
    switch (outcome) {
      case "removed":
        return c.json({ sha, removed: true });
      case "in_use":
        return c.json(
          errorBody(
            "media.in_use",
            "A showcase entry, an organization or the picture of an address still uses the upload.",
          ),
          409,
        );
      default:
        return c.json(errorBody("admin.not_found", "No such upload."), 404);
    }
  });

  // The pictures of addresses (ADR-0031): shown in place of what a repository declares.
  app.get(`${prefix}/images`, async (c) => c.json({ items: await images.all() }));

  app.put(
    `${prefix}/images/*`,
    records("image.written", (c) => addressAfter(c.req.url, `${prefix}/images`)),
    bodyLimit({
      maxSize: MAX_ENTRY_BYTES,
      onError: (c) => c.json(errorBody("request.too_large", "The request body is too large."), 413),
    }),
    async (c) => {
      const written = addressAfter(c.req.url, `${prefix}/images`);
      let body: unknown;
      try {
        body = await c.req.json();
      } catch {
        return c.json(errorBody("image.invalid", "The body is not JSON."), 400);
      }
      try {
        const image = await images.put(written, body);
        noted(c, { target: image.address });
        logger.info(
          { address: image.address, requestId: c.get("requestId") },
          "operator image written",
        );
        return c.json(image);
      } catch (error) {
        return refused(c, error);
      }
    },
  );

  app.delete(`${prefix}/images/*`, records("image.removed"), async (c) => {
    const written = addressAfter(c.req.url, `${prefix}/images`);
    noted(c, { target: written });
    try {
      const { address, removed } = await images.remove(written);
      noted(c, { target: address });
      logger.info({ address, removed, requestId: c.get("requestId") }, "operator image removed");
      return removed
        ? c.json({ address, removed: true })
        : c.json(errorBody("admin.not_found", "No such picture."), 404);
    } catch (error) {
      return refused(c, error);
    }
  });

  // The deployment's own pages: its terms of service and its privacy policy (ADR-0029).
  // The tokens of the packs of the deployment's own directory (ADR-0088, ADR-0173): made here,
  // shown once, listed without their secret, and ended at once by being removed. The routes are
  // there only where the deployment reads its packs with a token or takes packs published to it.
  const { packTokens } = dependencies;
  if (packTokens !== undefined) {
    const input = z.object({
      address: z.string().min(1).max(300),
      label: z.string().trim().min(1).max(PACK_TOKEN_MAX_LABEL_LENGTH),
      expiresInDays: z.number().int().min(1).max(PACK_TOKEN_MAX_DAYS).nullable().optional(),
      may: z.enum(["read", "publish"]).optional(),
    });

    // A page of the tokens that have not ended, newest first (ADR-0183).
    const tokensQuery = z.object({
      limit: pageLimit,
      cursor: z.string().optional(),
      query: pageSearch.optional(),
    });
    app.get(`${prefix}/pack-tokens`, async (c) => {
      const parsed = tokensQuery.safeParse(c.req.query());
      const cursor = parsed.data?.cursor;
      const after = cursor === undefined ? undefined : positionOfMomentCursor(cursor);
      if (!parsed.success || (cursor !== undefined && after === undefined)) {
        return c.json(
          errorBody(
            "token.invalid_query",
            `limit is a number from 1 to ${MANAGE_PAGE_MAX}; cursor is the nextCursor of the page before; query is a text of up to ${MANAGE_QUERY_MAX_LENGTH} characters in a label.`,
          ),
          400,
        );
      }
      const page = await packTokens.page({
        query: parsed.data.query,
        after,
        limit: parsed.data.limit,
      });
      return c.json({
        items: page.items.map((token) => shownPackToken(token, token.author)),
        nextCursor: page.next === undefined ? null : momentCursor(page.next),
        total: page.total,
      });
    });

    app.post(`${prefix}/pack-tokens`, records("pack_token.made"), smallJson, async (c) => {
      let body: unknown;
      try {
        body = await c.req.json();
      } catch {
        return c.json(errorBody("token.invalid", "The body is not JSON."), 400);
      }
      const parsed = input.safeParse(body);
      if (!parsed.success) {
        return c.json(
          errorBody(
            "token.invalid",
            `A token takes an address, a label of up to ${PACK_TOKEN_MAX_LABEL_LENGTH} characters, and optionally may, read or publish, and expiresInDays, 1 to ${PACK_TOKEN_MAX_DAYS} or null for no end, ${PACK_TOKEN_DEFAULT_DAYS} when left out.`,
          ),
          400,
        );
      }
      // The address, the label and what it may do are the operator's words for the token; its
      // secret is none.
      noted(c, {
        details: {
          address: parsed.data.address,
          label: parsed.data.label,
          may: parsed.data.may ?? "read",
        },
      });
      const reach = reachOf(parsed.data.address);
      if (reach === "invalid") {
        return c.json(
          errorBody(
            "token.not_a_pack",
            `A token reaches one pack of the directory, /${LOCAL_HOST_KEY}/<owner>/<name>, every pack of an owner, /${LOCAL_HOST_KEY}/<owner>, or every pack, /${LOCAL_HOST_KEY}.`,
          ),
          400,
        );
      }
      const actor = c.get("actor");
      const made = await packTokens.create({
        reach,
        may: parsed.data.may ?? "read",
        label: parsed.data.label,
        // As a token an account makes for itself (ADR-0181): a lifetime unless one is said, and
        // none where null says so.
        expiresInDays:
          parsed.data.expiresInDays === undefined
            ? PACK_TOKEN_DEFAULT_DAYS
            : parsed.data.expiresInDays,
        // An administrator's token is theirs, and holds only while they still may (ADR-0178);
        // the operator's is nobody's.
        madeBy: actor?.kind === "account" ? actor.id : null,
      });
      if (typeof made === "string") {
        return c.json(
          errorBody("token.limit", "The deployment holds as many tokens as it may. Remove one."),
          409,
        );
      }
      // The secret is in the answer and nowhere else: never in a log line or an event.
      noted(c, {
        target: made.record.id,
        details: { expiresAt: made.record.expiresAt?.toISOString() ?? null },
      });
      logger.info(
        {
          token: made.record.id,
          pack: made.record.pack,
          may: made.record.may,
          requestId: c.get("requestId"),
        },
        "pack token made",
      );
      // An administrator's token names the administrator, as the list does.
      const author =
        actor?.kind === "account" ? await dependencies.accounts?.find(actor.id) : undefined;
      return c.json(
        {
          token: made.token,
          item: shownPackToken(
            made.record,
            author === undefined
              ? null
              : { id: author.user.id, email: author.email, name: author.user.name ?? null },
          ),
        },
        201,
      );
    });

    app.delete(`${prefix}/pack-tokens/:id`, records("pack_token.ended", idOf), async (c) => {
      const id = z.uuid().safeParse(c.req.param("id"));
      const removed = id.success ? await packTokens.remove(id.data) : undefined;
      if (removed === undefined) {
        return c.json(errorBody("token.not_found", "No such token."), 404);
      }
      noted(c, { details: endedTokenDetails(removed) });
      logger.info({ token: id.data, requestId: c.get("requestId") }, "pack token removed");
      return c.body(null, 204);
    });
  }

  // The packs of the directory as the deployment knows them, and what was published to it
  // (ADR-0173). Everything but the list is there only where the deployment takes published packs.
  const { packs } = dependencies;
  if (packs !== undefined) {
    // A page of the packs, by owner and then by name, or one pack by its address (ADR-0183).
    const packsQuery = z.object({
      limit: pageLimit,
      cursor: z.string().optional(),
      query: pageSearch.optional(),
      address: z.string().max(300).optional(),
    });
    /** The pack of `<owner>/<name>`, as a cursor and the address of one write it. */
    const packOfKey = (key: string) => {
      const [owner, name, ...rest] = key.split("/");
      if (owner === undefined || name === undefined || rest.length > 0) {
        return undefined;
      }
      const reach = reachOf(`/${LOCAL_HOST_KEY}/${owner}/${name}`);
      return reach === "invalid" || reach?.name === undefined
        ? undefined
        : { owner: reach.owner, name: reach.name };
    };
    const local = `/${LOCAL_HOST_KEY}/`;
    app.get(`${prefix}/packs`, async (c) => {
      const parsed = packsQuery.safeParse(c.req.query());
      const { cursor, address } = parsed.data ?? {};
      const after = cursor === undefined ? undefined : keyOfTextCursor(cursor);
      const afterPack = after === undefined ? undefined : packOfKey(after);
      const pack =
        address?.startsWith(local) === true ? packOfKey(address.slice(local.length)) : undefined;
      if (
        !parsed.success ||
        (cursor !== undefined && afterPack === undefined) ||
        (address !== undefined && pack === undefined)
      ) {
        return c.json(
          errorBody(
            "pack.invalid_query",
            `limit is a number from 1 to ${MANAGE_PAGE_MAX}; cursor is the nextCursor of the page before; query is a text of up to ${MANAGE_QUERY_MAX_LENGTH} characters in <owner>/<name>; address is a pack of the directory, /${LOCAL_HOST_KEY}/<owner>/<name>.`,
          ),
          400,
        );
      }
      const page = await packs.reads.packs({
        query: parsed.data.query,
        pack,
        after: afterPack,
        limit: parsed.data.limit,
      });
      return c.json({
        items: page.items,
        nextCursor:
          page.next === undefined ? null : textCursor(`${page.next.owner}/${page.next.name}`),
        total: page.total,
        visibility: page.visibility,
      });
    });

    // The owners of the packs, and those given a setting, by name, a page at a time: who reads
    // the packs of each, and how many of them its setting decides for (ADR-0180, ADR-0183).
    const ownersQuery = z.object({
      limit: pageLimit,
      cursor: z.string().optional(),
      query: pageSearch.optional(),
    });
    app.get(`${prefix}/pack-owners`, async (c) => {
      const parsed = ownersQuery.safeParse(c.req.query());
      const cursor = parsed.data?.cursor;
      const after = cursor === undefined ? undefined : keyOfTextCursor(cursor);
      const reach = after === undefined ? undefined : reachOf(`${local}${after}`);
      if (
        !parsed.success ||
        (cursor !== undefined &&
          (reach === undefined || reach === "invalid" || reach.name !== undefined))
      ) {
        return c.json(
          errorBody(
            "pack.invalid_query",
            `limit is a number from 1 to ${MANAGE_PAGE_MAX}; cursor is the nextCursor of the page before; query is a text of up to ${MANAGE_QUERY_MAX_LENGTH} characters in an owner's name.`,
          ),
          400,
        );
      }
      const page = await packs.reads.owners({
        query: parsed.data.query,
        after,
        limit: parsed.data.limit,
      });
      return c.json({
        items: page.items,
        nextCursor: page.next === undefined ? null : textCursor(page.next),
        total: page.total,
        default: page.default,
      });
    });
  }

  // Who reads the packs of an owner, or one pack (ADR-0180): public, private, or `null` for
  // what the level above says. Set by the operator here and by an administrator under
  // `/api/v1/manage`, alike; it holds from the next request on.
  const { packVisibility } = dependencies;
  if (packVisibility !== undefined) {
    /** The owner, or the pack, a request names: `undefined` for names the directory cannot hold. */
    const scopeOf = (
      c: Context<AppEnv>,
    ): { readonly owner: string; readonly name: string | null } | undefined => {
      const name = c.req.param("name");
      const written = `/${LOCAL_HOST_KEY}/${c.req.param("owner") ?? ""}${name === undefined ? "" : `/${name}`}`;
      const reach = reachOf(written);
      return reach === "invalid" || reach === undefined
        ? undefined
        : { owner: reach.owner, name: reach.name ?? null };
    };
    const addressOfScope = (scope: { readonly owner: string; readonly name: string | null }) =>
      scope.name === null
        ? `/${LOCAL_HOST_KEY}/${scope.owner}`
        : packAddress({ owner: scope.owner, name: scope.name });
    const targetOf = (c: Context<AppEnv>) => {
      const scope = scopeOf(c);
      return scope === undefined ? undefined : addressOfScope(scope);
    };
    const setVisibility = async (c: Context<AppEnv>): Promise<Response> => {
      const scope = scopeOf(c);
      if (scope === undefined) {
        return c.json(
          errorBody(
            "pack.invalid_address",
            "Visibility is set for /local/<owner> or /local/<owner>/<name>: names of letters, digits, '.', '_' and '-'.",
          ),
          400,
        );
      }
      let body: unknown;
      try {
        body = await c.req.json();
      } catch {
        return c.json(errorBody("request.invalid", "The body is not JSON."), 400);
      }
      const parsed = restPackVisibilityRequestSchema.safeParse(body);
      if (!parsed.success) {
        return c.json(
          errorBody(
            "request.invalid",
            'The body is { "visibility": "public" }, { "visibility": "private" }, or { "visibility": null } to take it from above.',
          ),
          400,
        );
      }
      const { visibility } = parsed.data;
      // The scope is the event's target; the value is all it says besides.
      noted(c, { details: { visibility } });
      await packVisibility.set(scope, visibility);
      const view = await packVisibility.view();
      const answer: RestPackVisibilitySet = {
        address: addressOfScope(scope),
        visibility,
        effective:
          scope.name === null
            ? (view.owners.find((entry) => entry.owner === scope.owner)?.visibility ??
              view.fallback)
            : view.effective({ owner: scope.owner, name: scope.name }),
      };
      logger.info(
        { address: answer.address, visibility, requestId: c.get("requestId") },
        "pack visibility set",
      );
      return c.json(answer);
    };
    app.put(
      `${prefix}/packs/${LOCAL_HOST_KEY}/:owner/visibility`,
      records("pack.visibility_set", targetOf),
      smallJson,
      setVisibility,
    );
    app.put(
      `${prefix}/packs/${LOCAL_HOST_KEY}/:owner/:name/visibility`,
      records("pack.visibility_set", targetOf),
      smallJson,
      setVisibility,
    );
  }
  if (packs?.publishing !== undefined) {
    const { publishing } = packs;
    app.get(`${prefix}/publications`, async (c) => {
      const limit = repositoriesLimit.safeParse(c.req.query("limit"));
      if (!limit.success) {
        return c.json(
          errorBody("usage.invalid_limit", `limit is a number from 1 to ${MAX_REPOSITORIES}.`),
          400,
        );
      }
      const written = c.req.query("address");
      const reach = written === undefined ? undefined : reachOf(written);
      if (reach === "invalid" || (written !== undefined && reach?.name === undefined)) {
        return c.json(
          errorBody(
            "publish.invalid_address",
            "address is a pack of the directory: /local/<owner>/<name>.",
          ),
          400,
        );
      }
      const after = c.req.query("before");
      const before = after === undefined ? undefined : parsePublicationCursor(after);
      if (before === "invalid") {
        return c.json(
          errorBody("request.invalid", "before is the nextCursor of the page before."),
          400,
        );
      }
      return c.json(
        await packs.reads.publications({
          pack: reach?.name === undefined ? undefined : { owner: reach.owner, name: reach.name },
          before,
          limit: limit.data,
        }),
      );
    });

    // One published pack, as the route that publishes shows it to its publisher, and what the
    // operator and an administrator do to it here and no publisher does: a kept version put
    // back, the pack withdrawn (ADR-0175). The operator's token is taken here and at no route
    // outside the admin API; a pack is published with a token made for that, the operator's own
    // packs too.
    const pack = `${prefix}/packs/${LOCAL_HOST_KEY}/:owner/:name`;
    const addressOf = (c: Context<AppEnv>) => {
      const named = packNamed(c);
      return named === undefined ? undefined : packAddress(named);
    };
    // Who the door in front let through is who did it, in the record of publications as in the
    // audit record: the operator, or an administrator by their account (ADR-0175).
    const by = (c: Context<AppEnv>): Publisher => {
      const actor = c.get("actor");
      return actor?.kind === "account"
        ? { kind: "account", id: actor.id, label: actor.label ?? "" }
        : { kind: "operator" };
    };

    app.get(pack, async (c) => {
      const named = packNamed(c);
      if (named === undefined) {
        return notAPack(c);
      }
      const described = await publishing.describe(named);
      if (described === undefined) {
        return packAnswer(c, { status: "not_found" });
      }
      // Who reads it, as the list says it (ADR-0180).
      const visibility = (await packVisibility?.view())?.facts(named);
      return c.json(visibility === undefined ? described : { ...described, visibility });
    });

    app.post(
      `${pack}/versions/:version/restore`,
      records("pack.restored", addressOf),
      async (c) => {
        const named = packNamed(c);
        if (named === undefined) {
          return notAPack(c);
        }
        const version = c.req.param("version");
        noted(c, { details: { version } });
        const outcome = await publishing.restore(named, version, by(c), c.get("clientAddress"));
        if (outcome.status === "done") {
          noted(c, { details: { commit: outcome.body.commit, keptAs: outcome.body.version } });
        } else if (outcome.status === "refused") {
          noted(c, { details: { reason: outcome.code } });
        }
        return packAnswer(c, outcome);
      },
    );

    app.delete(pack, records("pack.withdrawn", addressOf), async (c) => {
      const named = packNamed(c);
      if (named === undefined) {
        return notAPack(c);
      }
      const outcome = await publishing.withdraw(named, by(c), c.get("clientAddress"));
      if (outcome.status === "done") {
        noted(c, { details: { commit: outcome.body.commit, keptAs: outcome.body.version } });
      }
      return packAnswer(c, outcome);
    });
  }
  if (dependencies.accounts !== undefined) {
    registerAccountOperations(app, prefix, { accounts: dependencies.accounts, logger });
  }

  // The installation at a glance, for the overview of the administrators' pages (ADR-0183): the
  // counts of what the sections list, and the first of what needs a look, each part `null`
  // where the server has none of it.
  app.get(`${prefix}/summary`, async (c) => {
    const [people, tokens, index] = await Promise.all([
      dependencies.accounts?.summary(MANAGE_ATTENTION_MAX),
      packTokens?.summary(MANAGE_ATTENTION_MAX),
      packs?.reads.indexSummary(MANAGE_ATTENTION_MAX),
    ]);
    return c.json({
      people: people?.counts ?? null,
      tokens: tokens?.counts ?? null,
      packs:
        index === undefined
          ? null
          : {
              total: index.total,
              ready: index.ready,
              indexing: index.indexing,
              failed: index.failed,
            },
      attention: {
        waiting: people?.waiting.map(shownAccount) ?? [],
        ending: tokens?.ending.map((token) => shownPackToken(token, token.author)) ?? [],
        failed: index?.failures ?? [],
      },
    });
  });

  app.get(`${prefix}/legal`, async (c) => c.json({ items: await legal.all() }));

  app.put(
    `${prefix}/legal/:kind`,
    records("legal_document.written", kindParam),
    bodyLimit({
      maxSize: MAX_DOCUMENT_BYTES,
      onError: (c) => c.json(errorBody("request.too_large", "The request body is too large."), 413),
    }),
    async (c) => {
      let body: unknown;
      try {
        body = await c.req.json();
      } catch {
        return c.json(errorBody("legal.invalid", "The body is not JSON."), 400);
      }
      try {
        const kind = LegalDocuments.kindOf(c.req.param("kind"));
        const document = await legal.put(kind, body);
        logger.info({ kind, requestId: c.get("requestId") }, "legal document written");
        return c.json(document);
      } catch (error) {
        return refused(c, error);
      }
    },
  );

  app.delete(`${prefix}/legal/:kind`, records("legal_document.removed", kindParam), async (c) => {
    try {
      const kind = LegalDocuments.kindOf(c.req.param("kind"));
      const removed = await legal.remove(kind);
      logger.info({ kind, removed, requestId: c.get("requestId") }, "legal document removed");
      return removed
        ? c.json({ kind, removed: true })
        : c.json(errorBody("admin.not_found", "No such document."), 404);
    } catch (error) {
      return refused(c, error);
    }
  });

  app.post(`${prefix}/purge/*`, records("purge.done"), async (c) => {
    const written = addressAfter(c.req.url, `${prefix}/purge`);
    noted(c, { target: written });
    try {
      const address = OperatorLists.addressOf("blocked", written);
      const result = await dependencies.purge(`/${address.host}/${address.owner}/${address.repo}`);
      noted(c, { details: result });
      logger.info({ address: written, result, requestId: c.get("requestId") }, "repository purged");
      return result === undefined
        ? c.json(errorBody("admin.unknown_repository", "The repository was never indexed."), 404)
        : c.json(result);
    } catch (error) {
      return refused(c, error);
    }
  });

  // The audit record (ADR-0170): what was done through the doors of the deployment and who was
  // refused at them, newest first. It is read here; no route changes an event or removes one.
  app.get(`${prefix}/audit`, async (c) => {
    const action = c.req.query("action");
    const from = c.req.query("from");
    const to = c.req.query("to");
    const actor = c.req.query("actor");
    const cursor = c.req.query("cursor");
    const limit = auditLimit.safeParse(c.req.query("limit"));
    const query = {
      actionPrefix: action === undefined ? undefined : auditAction.safeParse(action).data,
      from: from === undefined ? undefined : auditTime(from, "from"),
      to: to === undefined ? undefined : auditTime(to, "to"),
      actor: actor === undefined ? undefined : parseAuditActor(actor),
      cursor: cursor === undefined ? undefined : parseAuditCursor(cursor),
    };
    if (
      !limit.success ||
      (action !== undefined && query.actionPrefix === undefined) ||
      (from !== undefined && query.from === undefined) ||
      (to !== undefined && query.to === undefined) ||
      (actor !== undefined && query.actor === undefined) ||
      (cursor !== undefined && query.cursor === undefined)
    ) {
      return c.json(
        errorBody(
          "audit.invalid_query",
          "action is the start of an action's name; from and to are days written as YYYY-MM-DD or instants with their offset; actor is operator, nobody or the id of an account or a token; limit is a number from 1 to 200; cursor is the nextCursor of the page before.",
        ),
        400,
      );
    }
    const page = await audit.list({ ...query, limit: limit.data });
    return c.json({ items: page.items.map(shownEvent), nextCursor: page.nextCursor });
  });

  // The usage statistics (docs/architecture.md): the deployment's totals per day, the rankings
  // of public repositories and of their skills, files and tools, and one repository. Every
  // read is bounded in days and in rows, and what is wrong with a request is said.

  /** The days a request asks for, or the default; a response says what is wrong with them. */
  const rangeOf = (c: Context<AppEnv>): UsageRange | Response => {
    const fallback = usage.defaultRange();
    const from = c.req.query("from");
    const to = c.req.query("to");
    const range = {
      from: from === undefined ? fallback.from : parseUsageDay(from),
      to: to === undefined ? fallback.to : parseUsageDay(to),
    };
    if (range.from === undefined || range.to === undefined) {
      return c.json(
        errorBody("usage.invalid_range", "from and to are days written as YYYY-MM-DD."),
        400,
      );
    }
    const days = daysInRange({ from: range.from, to: range.to });
    if (days < 1 || days > MAX_RANGE_DAYS) {
      return c.json(
        errorBody(
          "usage.invalid_range",
          `from comes before to, and they are at most ${MAX_RANGE_DAYS} days apart.`,
        ),
        400,
      );
    }
    return { from: range.from, to: range.to };
  };
  const invalidMetric = (c: Context<AppEnv>, options: readonly string[]): Response =>
    c.json(errorBody("usage.invalid_metric", `metric is one of ${options.join(", ")}.`), 400);
  const invalidLimit = (c: Context<AppEnv>): Response =>
    c.json(errorBody("usage.invalid_limit", `limit is a number from 1 to ${MAX_LIMIT}.`), 400);

  app.get(`${prefix}/usage`, async (c) => {
    const range = rangeOf(c);
    if (range instanceof Response) {
      return range;
    }
    return c.json({ ...range, items: await usage.service(range) });
  });

  app.get(`${prefix}/usage/repositories`, async (c) => {
    const metric = usageMetric.safeParse(c.req.query("metric"));
    if (!metric.success) {
      return invalidMetric(c, usageMetric.options);
    }
    const limit = usageLimit.safeParse(c.req.query("limit"));
    if (!limit.success) {
      return invalidLimit(c);
    }
    const range = rangeOf(c);
    if (range instanceof Response) {
      return range;
    }
    const items = await usage.repositories({ metric: metric.data, range, limit: limit.data });
    return c.json({ ...range, metric: metric.data, items });
  });

  app.get(`${prefix}/usage/subjects`, async (c) => {
    const metric = subjectMetric.safeParse(c.req.query("metric"));
    if (!metric.success) {
      return invalidMetric(c, subjectMetric.options);
    }
    const limit = usageLimit.safeParse(c.req.query("limit"));
    if (!limit.success) {
      return invalidLimit(c);
    }
    const range = rangeOf(c);
    if (range instanceof Response) {
      return range;
    }
    const items = await usage.subjects({ metric: metric.data, range, limit: limit.data });
    return c.json({ ...range, metric: metric.data, items });
  });

  app.get(`${prefix}/usage/*`, async (c) => {
    const written = addressAfter(c.req.url, `${prefix}/usage`);
    const range = rangeOf(c);
    if (range instanceof Response) {
      return range;
    }
    try {
      const found = await usage.repository(written, range);
      // Unknown and not public read the same, as everywhere.
      return found === undefined
        ? c.json(
            errorBody("usage.unknown_repository", "No public repository of that name is counted."),
            404,
          )
        : c.json({ address: found.address, ...range, items: found.items });
    } catch (error) {
      return refused(c, error);
    }
  });

  // The search by meaning (ADR-0064, point 5): how it stands, where the embedding went and what
  // it took, a repository indexed on request, and vectors computed elsewhere brought in.
  app.get(`${prefix}/embeddings`, async (c) => {
    const state = await embeddings.state();
    return c.json({
      ...state,
      failures:
        state.failures === null
          ? null
          : state.failures.map((failure) => ({
              ...failure,
              createdAt: failure.createdAt.toISOString(),
              failedAt: failure.failedAt?.toISOString() ?? null,
              error: failure.error ?? null,
            })),
    });
  });

  app.get(`${prefix}/embeddings/repositories`, async (c) => {
    const limit = repositoriesLimit.safeParse(c.req.query("limit"));
    if (!limit.success) {
      return c.json(
        errorBody("usage.invalid_limit", `limit is a number from 1 to ${MAX_REPOSITORIES}.`),
        400,
      );
    }
    const items = (await embeddings.repositories(limit.data)).map((item) => ({
      ...item,
      lastEmbeddedAt: item.lastEmbeddedAt.toISOString(),
    }));
    return c.json({ items });
  });

  // Where the indexes went and what keeps them: the table that grows with what is read, said by
  // repository, so that an operator need not read it out of the database's own logs. Beside it,
  // what the installation holds in all and how much it may (ADR-0199).
  app.get(`${prefix}/indexes/repositories`, async (c) => {
    const limit = repositoriesLimit.safeParse(c.req.query("limit"));
    if (!limit.success) {
      return c.json(
        errorBody("usage.invalid_limit", `limit is a number from 1 to ${MAX_REPOSITORIES}.`),
        400,
      );
    }
    const kept = await dependencies.indexes(limit.data);
    const items = kept.items.map((item) => {
      const written = `/${item.host}/${item.owner}/${item.name}`;
      const parsed = parseAddress(written);
      return {
        address: parsed.ok ? formatAddress(parsed.value) : written,
        ...item,
        lastReadAt: item.lastReadAt.toISOString(),
      };
    });
    return c.json({ items, total: kept.total });
  });

  app.get(`${prefix}/embeddings/usage`, async (c) => {
    const range = rangeOf(c);
    if (range instanceof Response) {
      return range;
    }
    return c.json({ ...range, items: await embeddings.usage(range.from, range.to) });
  });

  app.post(`${prefix}/embeddings/index/*`, records("index.requested"), async (c) => {
    const written = addressAfter(c.req.url, `${prefix}/embeddings/index`);
    noted(c, { target: written });
    const outcome = await embeddings.designate(written);
    if (outcome === "invalid") {
      return c.json(
        errorBody(
          "embeddings.invalid_address",
          "The address names a repository, with a ref at most, or a pack of the directory: /gh/owner/repo[@ref], /local/owner/name.",
        ),
        400,
      );
    }
    if (outcome === "unavailable") {
      return c.json(
        errorBody(
          "embeddings.unavailable",
          "Indexing now goes through the worker's queue, which a deployment has with the search by meaning alone: here an address is indexed when it is next read.",
        ),
        503,
      );
    }
    noted(c, { target: outcome.address, details: { queued: outcome.queued } });
    logger.info(
      { ...outcome, requestId: c.get("requestId") },
      "repository designated for indexing",
    );
    return c.json(outcome, 202);
  });

  app.post(
    `${prefix}/embeddings/import`,
    records("vectors.imported"),
    bodyLimit({
      maxSize: MAX_IMPORT_BYTES,
      onError: (c) => c.json(errorBody("request.too_large", "The request body is too large."), 413),
    }),
    async (c) => {
      let body: unknown;
      try {
        body = await c.req.json();
      } catch {
        return c.json(errorBody("embeddings.invalid", "The body is not JSON."), 400);
      }
      const outcome = await embeddings.importVectors(body);
      switch (outcome.status) {
        case "written":
          noted(c, { details: { written: outcome.written, skipped: outcome.skipped } });
          logger.info(
            { written: outcome.written, skipped: outcome.skipped, requestId: c.get("requestId") },
            "vectors imported",
          );
          return c.json({ written: outcome.written, skipped: outcome.skipped });
        case "unavailable":
          return c.json(
            errorBody(
              "embeddings.unavailable",
              "The search by meaning is not configured here, or the database keeps no vectors.",
            ),
            503,
          );
        case "invalid":
          return c.json(
            errorBody("embeddings.invalid", "The body is not an import of vectors.", {
              problems: outcome.problems,
            }),
            400,
          );
        case "other_key":
          return c.json(
            errorBody(
              "embeddings.other_model",
              "The vectors are of another model, dimensions or sectioning rules than this deployment embeds with.",
              { key: outcome.key },
            ),
            409,
          );
        case "unknown_bodies":
          return c.json(
            errorBody(
              "embeddings.unknown_bodies",
              "Some bodies are not stored here; a vector is kept only for a body an index names.",
              { blobShas: outcome.blobShas },
            ),
            400,
          );
      }
    },
  );
}

/** Removes what a repository's address names from the index; see `purgeRepository`. */
export function purgeByAddress(database: Parameters<typeof purgeRepository>[0]) {
  return async (address: string) => {
    const parsed = OperatorLists.addressOf("blocked", address);
    return purgeRepository(database, { host: parsed.host, owner: parsed.owner, repo: parsed.repo });
  };
}
