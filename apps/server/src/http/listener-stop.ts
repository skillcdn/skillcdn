import type { IncomingMessage, Server, ServerResponse } from "node:http";

// How a listener stops (docs/architecture/runtime.md). Closing it ends the connections nobody
// asks anything over, and leaves the others open after their answer: a proxy's, which is kept to
// be used again, would go on bringing requests to a process that is about to end.

/**
 * What stops `server`: no new connection, and every one there is ends once what is asked over it
 * is answered, which the answer says (`connection: close`). Resolves when all are gone. To be
 * called before the server listens: an answer it has not seen begin is not one it can end.
 */
export function stopOf(server: Server): () => Promise<void> {
  const answering = new Set<ServerResponse>();
  let stopping = false;
  const last = (response: ServerResponse): void => {
    if (!response.headersSent) {
      response.setHeader("connection", "close");
    }
  };
  server.prependListener("request", (_request: IncomingMessage, response: ServerResponse) => {
    answering.add(response);
    if (stopping) {
      last(response);
    }
    response.once("close", () => {
      answering.delete(response);
      if (stopping) {
        // One whose headers were out before the stop could not say that it is the last.
        server.closeIdleConnections();
      }
    });
  });
  return () =>
    new Promise<void>((resolve) => {
      stopping = true;
      for (const response of answering) {
        last(response);
      }
      server.close(() => resolve());
      server.closeIdleConnections();
    });
}
