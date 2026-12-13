import type { IncomingMessage, Server, ServerResponse } from "node:http";

// The time a request may take to arrive, per request (ADR-0173). A listener has one such time
// for every request. Where packs are published to the deployment, that time is an upload's, far
// longer than any other request needs; this ends the others at the time they had, so that the
// routes that take no upload are open to slow requests no more than before.

/** Whether a request brings no body: nothing of it is left to arrive once its headers have. */
function bodiless(request: IncomingMessage): boolean {
  const length = request.headers["content-length"];
  return (
    request.headers["transfer-encoding"] === undefined && (length === undefined || length === "0")
  );
}

/** Whether a request is an upload of a pack, which takes the listener's own time. */
export function isPublishRequest(request: IncomingMessage): boolean {
  return request.method === "PUT" && (request.url ?? "").startsWith("/api/v1/packs/");
}

/**
 * Ends every request that has not arrived whole `timeoutMs` after its headers, unless `exempt`
 * says the listener's own time is the request's: answered `408` where nothing was answered yet,
 * and its connection closed, as the listener does at its request time.
 */
export function boundRequestTime(
  server: Server,
  options: {
    readonly timeoutMs: number;
    readonly exempt: (request: IncomingMessage) => boolean;
  },
): void {
  server.prependListener("request", (request: IncomingMessage, response: ServerResponse) => {
    if (request.complete || bodiless(request) || options.exempt(request)) {
      return;
    }
    const timer = setTimeout(() => {
      if (request.complete) {
        return;
      }
      // The connection goes with the request: a body that is still arriving has nowhere to go.
      if (response.writableEnded) {
        request.destroy();
        return;
      }
      if (!response.headersSent) {
        response.writeHead(408, { connection: "close" });
      }
      response.end(() => request.destroy());
    }, options.timeoutMs);
    timer.unref();
    const settled = (): void => clearTimeout(timer);
    request.once("end", settled);
    request.once("close", settled);
    response.once("close", settled);
  });
}
