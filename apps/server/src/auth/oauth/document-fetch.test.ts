import { EventEmitter } from "node:events";
import { Agent, globalAgent, type RequestOptions } from "node:https";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentFetchError, fetchPublicDocument } from "./document-fetch.js";

// What a client's metadata document is fetched with. No request leaves the process: the
// request is taken where it would be sent, and fails as one that could not connect.
const sent = vi.hoisted(() => [] as { url: URL; options: RequestOptions }[]);

vi.mock("node:https", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:https")>();
  return {
    ...actual,
    request: (url: URL, options: RequestOptions) => {
      sent.push({ url, options });
      const outgoing = new EventEmitter();
      return Object.assign(outgoing, {
        end: () => {
          queueMicrotask(() => outgoing.emit("error", new Error("not sent anywhere")));
        },
        destroy: () => {},
      });
    },
  };
});

describe("fetching a client's metadata document", () => {
  beforeEach(() => {
    sent.length = 0;
  });

  it("connects to the address it checked, through an agent of its own and never a proxy's", async () => {
    await expect(
      fetchPublicDocument(new URL("https://client.example/oauth/client.json")),
    ).rejects.toBeInstanceOf(DocumentFetchError);
    await expect(
      fetchPublicDocument(new URL("https://other.example/client.json")),
    ).rejects.toBeInstanceOf(DocumentFetchError);
    expect(sent).toHaveLength(2);
    const [first, second] = sent.map(({ options }) => options);
    // The global agent may send a request through the proxy the environment names, and the
    // address that is checked would then be the proxy's. Every request goes through the same
    // agent of the fetch's own, which keeps no connection to reuse.
    expect(first?.agent).toBeInstanceOf(Agent);
    expect(first?.agent).not.toBe(globalAgent);
    expect(second?.agent).toBe(first?.agent);
    expect(first?.agent).toMatchObject({ keepAlive: false });
    // And the name is resolved for the connection itself, where the address is checked.
    expect(first?.lookup).toEqual(expect.any(Function));
  });

  it("refuses what is not https on the default port, before anything is sent", async () => {
    for (const url of [
      "http://client.example/client.json",
      "https://client.example:8443/client.json",
      "https://127.0.0.1/client.json",
    ]) {
      await expect(fetchPublicDocument(new URL(url)), url).rejects.toBeInstanceOf(
        DocumentFetchError,
      );
    }
    expect(sent).toEqual([]);
  });
});
