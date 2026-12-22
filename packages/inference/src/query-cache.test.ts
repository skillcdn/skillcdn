import type { Embedder } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { withQueryCache } from "./query-cache.js";

/** An embedder whose every call answers a vector of its own, with what it was asked. */
function counting() {
  const asked: string[] = [];
  const embedder: Embedder = {
    model: "a-model",
    dimensions: 1,
    maxTexts: 8,
    maxTextChars: 1000,
    maxBatchChars: 8000,
    embed: async (texts, as) => {
      asked.push(`${as}: ${texts.join(", ")}`);
      return { vectors: texts.map(() => Float32Array.from([asked.length])), tokens: 5 };
    },
  };
  return { asked, embedder };
}

describe("an embedder that remembers the queries it was asked", () => {
  it("asks the server once for a query within its time, and again after it", async () => {
    let now = 0;
    const { asked, embedder } = counting();
    const cached = withQueryCache(embedder, { ttlMs: 1000, now: () => now });
    const first = await cached.embed(["fees"], "query");
    now = 999;
    expect(await cached.embed(["fees"], "query")).toEqual({ vectors: first.vectors, tokens: 0 });
    expect(asked).toEqual(["query: fees"]);
    now = 1000;
    expect((await cached.embed(["fees"], "query")).vectors).not.toEqual(first.vectors);
    expect(asked).toEqual(["query: fees", "query: fees"]);
  });

  it("answers no document from a query of the same words, and remembers none", async () => {
    // A model is told whether a text is a query, so the two have different vectors.
    const { asked, embedder } = counting();
    const cached = withQueryCache(embedder);
    await cached.embed(["fees"], "query");
    await cached.embed(["fees"], "document");
    await cached.embed(["fees"], "document");
    expect(asked).toEqual(["query: fees", "document: fees", "document: fees"]);
  });

  it("forgets the query asked longest ago once it holds as many as it may", async () => {
    const { asked, embedder } = counting();
    const cached = withQueryCache(embedder, { size: 2 });
    for (const query of ["a", "b", "a", "c"]) await cached.embed([query], "query");
    asked.length = 0;
    for (const query of ["a", "c", "b"]) await cached.embed([query], "query");
    expect(asked).toEqual(["query: b"]);
  });

  it("asks again after a call that failed", async () => {
    const { embedder } = counting();
    let down = true;
    const cached = withQueryCache({
      ...embedder,
      embed: async (texts, as) => {
        if (down) throw new Error("the server is down");
        return embedder.embed(texts, as);
      },
    });
    await expect(cached.embed(["fees"], "query")).rejects.toThrow("the server is down");
    down = false;
    expect((await cached.embed(["fees"], "query")).vectors).toHaveLength(1);
  });
});
