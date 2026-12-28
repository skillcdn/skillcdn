import { afterEach, describe, expect, it, vi } from "vitest";
import type { EmbeddingsConfig, RerankerConfig } from "../config/config.js";
import { createEmbedderOf, createRerankerOf } from "./meaning.js";

// The settings of the search by meaning, and what each becomes in a call. Most are numbers and
// all are named alike, so that one in the place of another is an error only a call shows; what
// the adapters do with them is tested in @skillcdn/inference.

const EMBEDDINGS: EmbeddingsConfig = {
  url: "http://embeddings.test/v1/embeddings",
  model: "an-embedding-model",
  scope: "public",
  bounds: {},
  dimensions: 3,
  queryInstruction: "Find what answers",
  key: "embeddings-key",
  timeoutMs: 90_000,
  queryTimeoutMs: 4_000,
  concurrency: 1,
  batchTexts: 5,
  batchChars: 700,
  textChars: 200,
  textTokens: 20,
  queryTokens: 5,
  near: undefined,
  far: undefined,
};
const RERANKER: RerankerConfig = {
  url: "http://reranker.test/v1/rerank",
  model: "a-reranking-model",
  key: "reranker-key",
  timeoutMs: 6_000,
  concurrency: 1,
  candidates: 10,
  relevant: undefined,
  irrelevant: undefined,
};

/** A server that answers every call with `reply`: what it was sent, and the time it was given. */
function serving(reply: unknown) {
  const calls: { url: string; headers: unknown; body: Record<string, unknown>; ms: unknown }[] = [];
  const timeout = vi.spyOn(AbortSignal, "timeout");
  const fetchLike = async (url: string, init: RequestInit): Promise<Response> => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    calls.push({ url, headers: init.headers, body, ms: timeout.mock.lastCall?.[0] });
    return Response.json(reply);
  };
  return { calls, fetchLike };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the servers of the search by meaning", () => {
  it("are asked for vectors as the settings of the embeddings say", async () => {
    const { calls, fetchLike } = serving({ data: [{ index: 0, embedding: [1, 0, 0] }] });
    const embedder = createEmbedderOf(EMBEDDINGS, "skillcdn-test", fetchLike);
    expect(embedder).toMatchObject({
      model: "an-embedding-model",
      dimensions: 3,
      maxTexts: 5,
      maxBatchChars: 700,
      maxTextChars: 200,
      maxTextTokens: 20,
    });

    // Longer than either may be, in tokens: a query is cut shorter than a document.
    const long = "words ".repeat(30);
    await embedder.embed([long], "document");
    await embedder.embed([long], "query");
    expect(calls.map(({ url, body }) => [url, body.model])).toEqual([
      [EMBEDDINGS.url, EMBEDDINGS.model],
      [EMBEDDINGS.url, EMBEDDINGS.model],
    ]);
    expect(calls[0]?.headers).toMatchObject({
      authorization: "Bearer embeddings-key",
      "user-agent": "skillcdn-test",
    });
    const [document = "", query = ""] = calls.map(({ body }) => String(body.input));
    const task = "Instruct: Find what answers\nQuery:";
    expect(long.startsWith(document)).toBe(true);
    expect(query.startsWith(`${task}words`)).toBe(true);
    expect(document.length).toBeLessThan(long.length);
    expect(query.length - task.length).toBeLessThan(document.length);
    expect(calls[0]?.ms).toBe(90_000);
    expect(calls[1]?.ms).toBeGreaterThan(3_000);
    expect(calls[1]?.ms).toBeLessThanOrEqual(4_000);
  });

  it("are asked for scores as the settings of the reranker say", async () => {
    const { calls, fetchLike } = serving({ results: [{ index: 0, relevance_score: 0.5 }] });
    const reranker = createRerankerOf(RERANKER, "skillcdn-test", fetchLike);
    expect(await reranker.rerank("release", ["Release notes"])).toEqual([0.5]);
    expect(calls).toMatchObject([
      {
        url: RERANKER.url,
        headers: { authorization: "Bearer reranker-key", "user-agent": "skillcdn-test" },
        body: { model: RERANKER.model, query: "release" },
      },
    ]);
    expect(calls[0]?.ms).toBeGreaterThan(5_000);
    expect(calls[0]?.ms).toBeLessThanOrEqual(6_000);
  });
});
