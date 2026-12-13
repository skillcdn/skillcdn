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
import type { PackTokens } from "../auth/pack-tokens.js";
import type { Logger } from "../logger.js";
import type {
  Publisher,
  Publishing,
  PublishOutcome,
  WithdrawOutcome,
} from "../publish/publishing.js";
import { sameToken } from "./admin.js";
import type { AppEnv } from "./request-context.js";
import { errorBody } from "./rest.js";

// The routes that publish a pack to the deployment's own directory (ADR-0173, docs/specs/rest.md):
// an archive put at the pack's address, the pack read back, its tree fetched, a kept version put
// back and the pack withdrawn. They exist only where publishing is turned on. Who may is decided
// from the credential and the address alone, before anything of the pack is looked at, so that
// no answer tells whether a pack is there.

export interface PacksDependencies {
  readonly publishing: Publishing;
  /** The tokens the operator made: one that may publish at the address publishes there. */
  readonly tokens: PackTokens;
  /** The operator's token, which publishes anywhere, puts back and withdraws; left out, nobody does. */
  readonly adminToken: string | undefined;
  /** The most bytes of a body that are received, as sent: what an upload may unpack to. */
  readonly maxBytes: number;
  readonly logger: Logger;
}

/** What a request asks of a pack: what a token that publishes may do, or what only the operator may. */
type Asked = "publish" | "operate";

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

export function registerPacks(app: Hono<AppEnv>, dependencies: PacksDependencies): void {
  const { publishing, tokens, adminToken, logger } = dependencies;

  /**
   * LIMITER SEAM (ADR-0173, bucket `publish`). Every request to the routes of this file passes
   * here first, before its credential is looked at. The per-client limit on publishing is asked
   * here: where it refuses, return its answer (`429` with `retry-after`) in place of `undefined`.
   */
  const limited = async (_c: Context<AppEnv>): Promise<Response | undefined> => undefined;

  /** The pack a request names, from the names in its path; nothing for names no address has. */
  const packOf = (c: Context<AppEnv>): PackName | undefined => {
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
  };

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
            "Publishing takes a credential: a token the operator of this deployment made to publish at this address.",
          ),
          401,
        );
  };

  /**
   * Who a request is, when it may do what it asks at the pack; the refusal otherwise, one and
   * the same for a token that reads, one of another reach, one that ended and anything else.
   * Nothing of the pack is looked at.
   */
  const admitted = async (
    c: Context<AppEnv>,
    asked: Asked,
  ): Promise<{ readonly pack: PackName; readonly by: Publisher } | Response> => {
    const over = await limited(c);
    if (over !== undefined) {
      return over;
    }
    const pack = packOf(c);
    if (pack === undefined) {
      return c.json(
        errorBody(
          "publish.invalid_address",
          "A pack is published at /local/<owner>/<name>: two names of letters, digits, '.', '_' and '-', with no ref and no path.",
        ),
        400,
      );
    }
    const header = c.req.header("authorization")?.trim() ?? "";
    if (header === "") {
      return refuse(c, pack, false);
    }
    const presented = /^Bearer\s+(\S+)$/i.exec(header)?.[1];
    if (presented === undefined) {
      return refuse(c, pack, true);
    }
    if (adminToken !== undefined && sameToken(presented, adminToken)) {
      return { pack, by: { kind: "operator" } };
    }
    if (asked === "publish") {
      const token = await tokens.granted(
        presented,
        { owner: pack.owner, repo: pack.name },
        "publish",
      );
      if (token !== undefined) {
        return { pack, by: { kind: "token", id: token.id, label: token.label } };
      }
    }
    return refuse(c, pack, true);
  };

  const answered = (c: Context<AppEnv>, outcome: PublishOutcome | WithdrawOutcome): Response => {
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
          errorBody(
            "publish.busy",
            "The deployment is busy with other uploads. Ask again shortly.",
          ),
          503,
        );
      case "not_found":
        return c.json(
          errorBody("publish.not_found", "There is no such pack, or no such version of it."),
          404,
        );
    }
  };

  app.put(`${PREFIX}/:owner/:name`, async (c) => {
    const who = await admitted(c, "publish");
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
    return answered(c, outcome);
  });

  app.get(`${PREFIX}/:owner/:name`, async (c) => {
    const who = await admitted(c, "publish");
    if (who instanceof Response) {
      return who;
    }
    const pack = await publishing.describe(who.pack);
    return pack === undefined ? answered(c, { status: "not_found" }) : c.json(pack);
  });

  app.get(`${PREFIX}/:owner/:name/archive`, async (c) => {
    // The right to publish, not to read: a tree holds files the reading rules do not serve.
    const who = await admitted(c, "publish");
    if (who instanceof Response) {
      return who;
    }
    const files = await publishing.files(who.pack);
    if (files === undefined) {
      return answered(c, { status: "not_found" });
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

  app.post(`${PREFIX}/:owner/:name/versions/:version/restore`, async (c) => {
    const who = await admitted(c, "operate");
    if (who instanceof Response) {
      return who;
    }
    return answered(
      c,
      await publishing.restore(who.pack, c.req.param("version"), who.by, c.get("clientAddress")),
    );
  });

  app.delete(`${PREFIX}/:owner/:name`, async (c) => {
    const who = await admitted(c, "operate");
    if (who instanceof Response) {
      return who;
    }
    return answered(c, await publishing.withdraw(who.pack, who.by, c.get("clientAddress")));
  });
}
