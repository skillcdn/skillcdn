import { pipeline, Readable } from "node:stream";
import { createGzip } from "node:zlib";
import {
  formatAddress,
  LOCAL_HOST_KEY,
  type PackName,
  packAddress,
  parseAddress,
  REST_ROUTES,
  ROOT_PATH,
} from "@skillcdn/core";
import { packFiles } from "@skillcdn/indexer";
import type { Context, Hono } from "hono";
import { type Audit, type AuditActor, OPERATOR } from "../audit/audit.js";
import type { PackTokens } from "../auth/pack-tokens.js";
import type { Limits } from "../limits/limits.js";
import type { Logger } from "../logger.js";
import type {
  Publisher,
  Publishing,
  PublishOutcome,
  WithdrawOutcome,
} from "../publish/publishing.js";
import { clientOf } from "./audited.js";
import { refusalOf } from "./limited.js";
import type { AppEnv } from "./request-context.js";
import { errorBody } from "./rest.js";

// The routes that publish a pack to the deployment's own directory (ADR-0173, docs/specs/rest.md):
// an archive put at the pack's address, the pack read back and its tree fetched. They exist only
// where publishing is turned on, and take a token made to publish and nothing else: the
// operator's token is taken at the admin API alone, where a kept version is put back and a pack
// withdrawn (`admin.ts`). Who may is decided from the credential and the address alone, before
// anything of the pack is looked at, so that no answer tells whether a pack is there. Every
// request here is counted for its client address in the bucket `publish` (ADR-0165) before its
// credential is looked at: a publish, a pack read back and an archive fetched alike, since each
// answers a token that was tried as well as the others do, so a route left uncounted would be
// the one to try tokens at.

export interface PacksDependencies {
  readonly publishing: Publishing;
  /** The tokens the operator made: one that may publish at the address publishes there. */
  readonly tokens: PackTokens;
  /** What one client may ask in a time: every request to these routes counts in `publish`. */
  readonly rateLimits: Limits;
  /** The most bytes of a body that are received, as sent: what an upload may unpack to. */
  readonly maxBytes: number;
  /** Where a publish is written down beside the record of publications (ADR-0182). */
  readonly audit: Audit;
  readonly logger: Logger;
}

/** Who published, as the audit record names them. */
function actorOf(by: Publisher): AuditActor {
  return by.kind === "operator" ? OPERATOR : { kind: by.kind, id: by.id, label: by.label };
}

const PREFIX = `${REST_ROUTES.packs}/${LOCAL_HOST_KEY}`;

const REFUSED_DESCRIPTION = "The credential may not do this at this address, or has ended.";

/**
 * The body of a request as it arrives, counted: read by whoever unpacks it, and what is left of
 * it thrown away afterwards so that the answer reaches a client that is still sending.
 */
function received(body: ReadableStream<Uint8Array> | null) {
  const reader = body?.getReader();
  let bytes = 0;
  let ended = reader === undefined;
  const next = async (): Promise<Uint8Array | undefined> => {
    if (reader === undefined || ended) {
      return undefined;
    }
    const { done, value } = await reader.read();
    if (done) {
      ended = true;
      return undefined;
    }
    bytes += value.byteLength;
    return value;
  };
  return {
    async *chunks(): AsyncGenerator<Uint8Array> {
      for (let chunk = await next(); chunk !== undefined; chunk = await next()) {
        yield chunk;
      }
    },
    /**
     * Reads what is left and throws it away, until `most` bytes arrived in all. False when more
     * was still coming, or the body failed: the connection is then closed with the answer.
     */
    async drain(most: number): Promise<boolean> {
      try {
        while (!ended) {
          if (bytes > most) {
            await reader?.cancel().catch(() => undefined);
            return false;
          }
          await next();
        }
        return true;
      } catch {
        return false;
      }
    },
  };
}

/** Whether a stream ended because its reader went away, which is nobody's mistake. */
function isPrematureClose(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ERR_STREAM_PREMATURE_CLOSE";
}

/**
 * The pack a request names with the `:owner` and `:name` of its path; nothing for names no
 * address has. The public routes and the operator's ask the same of a name.
 */
export function packNamed(c: Context<AppEnv>): PackName | undefined {
  const owner = c.req.param("owner") ?? "";
  const name = c.req.param("name") ?? "";
  const written = `/${LOCAL_HOST_KEY}/${owner}/${name}`;
  const parsed = parseAddress(written);
  return parsed.ok &&
    parsed.value.host === LOCAL_HOST_KEY &&
    parsed.value.ref === undefined &&
    parsed.value.path === ROOT_PATH &&
    formatAddress(parsed.value) === written
    ? { owner: parsed.value.owner, name: parsed.value.repo }
    : undefined;
}

/** What a request that names no pack of the directory is answered. */
export function notAPack(c: Context<AppEnv>): Response {
  return c.json(
    errorBody(
      "publish.invalid_address",
      "A pack is published at /local/<owner>/<name>: two names of letters, digits, '.', '_' and '-', with no ref and no path.",
    ),
    400,
  );
}

/** How a publish, a restore or a withdrawal ended, as the routes answer it. */
export function packAnswer(
  c: Context<AppEnv>,
  outcome: PublishOutcome | WithdrawOutcome,
): Response {
  switch (outcome.status) {
    case "done":
      return c.json(outcome.body);
    case "refused":
      return c.json(
        errorBody(outcome.code, outcome.message, {
          failures: outcome.failures,
          total: outcome.total,
        }),
        422,
      );
    case "in_progress":
      return c.json(
        errorBody(
          "publish.in_progress",
          "Something else is being done to this pack right now. Ask again when it has ended.",
        ),
        409,
      );
    case "busy":
      c.header("retry-after", String(outcome.retryAfterSeconds));
      return c.json(
        errorBody("publish.busy", "The deployment is busy with other uploads. Ask again shortly."),
        503,
      );
    case "name_taken":
      return c.json(
        errorBody(
          "publish.name_taken",
          "The directory holds something else under this name: a pack whose name differs only by what its file system does not tell apart, such as the case of a letter, or something that is no pack. Nothing was changed. Publish under the name that pack has, or under another.",
        ),
        409,
      );
    case "not_found":
      return c.json(
        errorBody("publish.not_found", "There is no such pack, or no such version of it."),
        404,
      );
  }
}

export function registerPacks(app: Hono<AppEnv>, dependencies: PacksDependencies): void {
  const { publishing, tokens, rateLimits, logger } = dependencies;

  const refuse = (c: Context<AppEnv>, pack: PackName, presented: boolean): Response => {
    c.header(
      "www-authenticate",
      presented
        ? `Bearer realm="packs", error="invalid_token", error_description="${REFUSED_DESCRIPTION}"`
        : 'Bearer realm="packs"',
    );
    c.header("cache-control", "no-store");
    // Not written to the record: anyone can send such a request, without bound (ADR-0173).
    logger.info(
      {
        address: packAddress(pack),
        method: c.req.method,
        presented,
        requestId: c.get("requestId"),
        clientAddress: c.get("clientAddress"),
      },
      "a request to publish was refused for its credential",
    );
    return presented
      ? c.json(errorBody("auth.invalid_token", REFUSED_DESCRIPTION), 401)
      : c.json(
          errorBody(
            "auth.required",
            "Publishing takes a credential: a token that may publish at this address, made by the operator of this deployment or by an account a grant lets publish there.",
          ),
          401,
        );
  };

  /**
   * Who a request is, when its token may publish at the pack; the refusal otherwise, one and
   * the same for a token that reads, one of another reach, one that ended, the operator's token
   * and anything else. Nothing of the pack is looked at. Past what the bucket `publish` takes
   * from the client's address the answer is the bucket's, `429` with when to ask again, whatever
   * the request presents and before it is looked at: a token is tried no faster than that.
   */
  const admitted = async (
    c: Context<AppEnv>,
  ): Promise<{ readonly pack: PackName; readonly by: Publisher } | Response> => {
    const over = refusalOf(rateLimits, c, "publish");
    if (over !== undefined) {
      return over;
    }
    const pack = packNamed(c);
    if (pack === undefined) {
      return notAPack(c);
    }
    const header = c.req.header("authorization")?.trim() ?? "";
    if (header === "") {
      return refuse(c, pack, false);
    }
    const presented = /^Bearer\s+(\S+)$/i.exec(header)?.[1];
    if (presented === undefined) {
      return refuse(c, pack, true);
    }
    const token = await tokens.granted(
      presented,
      { owner: pack.owner, repo: pack.name },
      "publish",
    );
    return token === undefined
      ? refuse(c, pack, true)
      : { pack, by: { kind: "token", id: token.id, label: token.label } };
  };

  app.put(`${PREFIX}/:owner/:name`, async (c) => {
    const who = await admitted(c);
    if (who instanceof Response) {
      return who;
    }
    const body = received(c.req.raw.body);
    let outcome: PublishOutcome;
    try {
      outcome = await publishing.publish(who.pack, body.chunks(), who.by, c.get("clientAddress"));
    } catch (error) {
      // The upload stopped arriving, or the directory failed under it: nothing was changed.
      logger.warn(
        { err: error, address: packAddress(who.pack), requestId: c.get("requestId") },
        "a publish failed before anything changed",
      );
      c.header("connection", "close");
      return c.json(
        errorBody("publish.failed", "The upload could not be taken. Nothing was changed."),
        500,
      );
    }
    // A client that is still sending reads no answer: what is left is taken off the wire, as
    // far as an upload may go.
    if (!(await body.drain(dependencies.maxBytes))) {
      c.header("connection", "close");
    }
    // A publish, or an upload refused for what it held, is an event of the audit record too, so
    // that the administrators read it among what was done (ADR-0182); a publish that could not
    // begin, busy or under way, is said to its client alone, as the record of publications has it.
    if (outcome.status === "done" || outcome.status === "refused") {
      await dependencies.audit.record({
        actor: actorOf(who.by),
        client: clientOf(c),
        action: "pack.published",
        target: packAddress(who.pack),
        outcome: outcome.status,
        details:
          outcome.status === "done"
            ? { version: outcome.body.version, unchanged: outcome.body.unchanged }
            : { code: outcome.code },
      });
    }
    return packAnswer(c, outcome);
  });

  app.get(`${PREFIX}/:owner/:name`, async (c) => {
    const who = await admitted(c);
    if (who instanceof Response) {
      return who;
    }
    const pack = await publishing.describe(who.pack);
    return pack === undefined ? packAnswer(c, { status: "not_found" }) : c.json(pack);
  });

  app.get(`${PREFIX}/:owner/:name/archive`, async (c) => {
    // The right to publish, not to read: a tree holds files the reading rules do not serve.
    const who = await admitted(c);
    if (who instanceof Response) {
      return who;
    }
    const files = await publishing.files(who.pack);
    if (files === undefined) {
      return packAnswer(c, { status: "not_found" });
    }
    const tar = Readable.from(packFiles(files));
    const compressed = /\bgzip\b/i.test(c.req.header("accept-encoding") ?? "");
    // A tree that changes while it is sent ends the stream short of its end mark, which whoever
    // unpacks it refuses.
    const ended = (error: unknown): void => {
      if (error === null || error === undefined || isPrematureClose(error)) {
        return;
      }
      logger.warn(
        { err: error, address: packAddress(who.pack), requestId: c.get("requestId") },
        "the archive of a pack ended early",
      );
    };
    let sent: Readable = tar;
    if (compressed) {
      // The two end together: a reader that goes away ends the reading of the tree, and with it
      // the file that was open.
      const gzip = createGzip();
      pipeline(tar, gzip, ended);
      sent = gzip;
    } else {
      tar.on("error", ended);
    }
    c.header("content-type", "application/x-tar");
    c.header("content-disposition", `attachment; filename="${who.pack.name}.tar"`);
    if (compressed) {
      c.header("content-encoding", "gzip");
    }
    c.header("vary", "accept-encoding");
    return c.body(Readable.toWeb(sent) as ReadableStream<Uint8Array>);
  });
}
