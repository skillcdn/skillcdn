import { once } from "node:events";
import { Agent, createServer, get, type IncomingMessage, type ServerResponse } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { stopOf } from "./listener-stop.js";

// Over real connections, as a proxy holds them: one, used again for the next request.

const agent = new Agent({ keepAlive: true, maxSockets: 1 });
const made: (() => void)[] = [];
afterEach(() => {
  for (const end of made.splice(0)) end();
});

/** A listener whose first request waits for the test to answer it, and what stops it. */
async function listening() {
  const asked = Promise.withResolvers<ServerResponse>();
  let taken = 0;
  const server = createServer((_request, response) => {
    taken += 1;
    if (taken === 1) {
      asked.resolve(response);
    } else {
      response.end("one more");
    }
  });
  const stop = stopOf(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  made.push(() => server.closeAllConnections());
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  const ask = (): Promise<IncomingMessage> =>
    new Promise((resolve, reject) => {
      get({ port, host: "127.0.0.1", agent }, resolve).once("error", reject);
    });
  return { stop, ask, request: asked.promise };
}

describe("a listener that is stopped", () => {
  it("ends the connection of an answer that has not begun, which says so", async () => {
    const { stop, ask, request } = await listening();
    const waiting = ask();
    const response = await request;
    const stopped = stop();
    response.end("whole");
    const answer = await waiting;
    expect(answer.headers.connection).toBe("close");
    expect(await answer.toArray().then((parts) => parts.join(""))).toBe("whole");
    await expect(ask()).rejects.toThrow();
    await stopped;
  });

  it("ends the connection of an answer that had begun, once it is out", async () => {
    const { stop, ask, request } = await listening();
    const waiting = ask();
    const response = await request;
    response.write("the first half, ");
    const answer = await waiting;
    expect(answer.headers.connection).toBe("keep-alive");
    const stopped = stop();
    response.end("the second");
    expect(await answer.toArray().then((parts) => parts.join(""))).toBe(
      "the first half, the second",
    );
    await expect(ask()).rejects.toThrow();
    await stopped;
  });
});
