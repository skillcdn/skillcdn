import { describe, expect, it, vi } from "vitest";
import { createEmbeddingsApi, type EmbeddingsApiOptions } from "./embeddings-api.js";
import type { FetchLike } from "./inference.js";
import { codeOf, failureOf, json, serving } from "./testing/replies.js";

const URL_ = "http://inference.test/v1/embeddings";
const DIMENSIONS = 8;

const vector = (seed: number, dimensions = DIMENSIONS) =>
  Array.from({ length: dimensions }, (_, at) => Math.round(Math.sin(seed + at) * 1000) / 1000);

/** The common reply: one vector per text, under `data`, in whatever order. */
const embeddings = (indexes: readonly number[], usage?: Record<string, number>) =>
  json({
    object: "list",
    data: indexes.map((index) => ({ object: "embedding", index, embedding: vector(index) })),
    model: "test-embedding",
    ...(usage === undefined ? {} : { usage }),
  });

const api = (fetchLike: FetchLike, extra: Partial<EmbeddingsApiOptions> = {}) =>
  createEmbeddingsApi({
    url: URL_,
    model: "test-embedding",
    dimensions: DIMENSIONS,
    queryInstruction: undefined,
    key: undefined,
    userAgent: "skillcdn-test",
    fetch: fetchLike,
    timeoutMs: 1000,
    queryTimeoutMs: 500,
    ...extra,
  });

describe("the embeddings API adapter", () => {
  it("embeds documents as they are, and puts the vectors in the texts' order", async () => {
    const { fetchLike, seen } = serving(() =>
      embeddings([2, 0, 1], { prompt_tokens: 12, total_tokens: 12 }),
    );
    const embedder = api(fetchLike);
    expect(embedder).toMatchObject({
      model: "test-embedding",
      dimensions: DIMENSIONS,
      maxTexts: 16,
      maxTextChars: 8_000,
      maxBatchChars: 32_000,
    });

    const { vectors, tokens } = await embedder.embed(["one", "two", "three"], "document");
    expect(tokens).toBe(12);
    expect(vectors).toHaveLength(3);
    expect(vectors.every((item) => item instanceof Float32Array)).toBe(true);
    expect(Array.from(vectors[0] ?? [])).toEqual(vector(0).map(Math.fround));
    expect(Array.from(vectors[2] ?? [])).toEqual(vector(2).map(Math.fround));

    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe(URL_);
    expect(seen[0]?.body).toEqual({
      model: "test-embedding",
      input: ["one", "two", "three"],
      encoding_format: "float",
    });
    expect(seen[0]?.headers).not.toHaveProperty("authorization");
    expect(seen[0]?.headers["user-agent"]).toBe("skillcdn-test");
  });

  it("tells a query the task it was configured with, and sends the credential", async () => {
    const { fetchLike, seen } = serving(() => embeddings([0]));
    const embedder = api(fetchLike, {
      queryInstruction: "Given a question, retrieve the sections that answer it",
      key: "a-key",
    });
    await embedder.embed(["how is a pack indexed"], "query");
    expect(seen[0]?.body.input).toEqual([
      "Instruct: Given a question, retrieve the sections that answer it\nQuery:how is a pack indexed",
    ]);
    expect(seen[0]?.headers.authorization).toBe("Bearer a-key");
    // A document is never told the task.
    await embedder.embed(["how is a pack indexed"], "document");
    expect(seen[1]?.body.input).toEqual(["how is a pack indexed"]);
  });

  it("takes the tokens as the server counts them, and none when it does not say", async () => {
    const { fetchLike } = serving((nth) =>
      nth === 1 ? embeddings([0], { total_tokens: 7 }) : embeddings([0]),
    );
    const embedder = api(fetchLike);
    await expect(embedder.embed(["a"], "document")).resolves.toMatchObject({ tokens: 7 });
    await expect(embedder.embed(["a"], "document")).resolves.toMatchObject({ tokens: undefined });
  });

  it("cuts a long text before it is sent, and makes no call for no texts", async () => {
    const { fetchLike, seen } = serving(() => embeddings([0, 1]));
    const embedder = api(fetchLike, { maxTextChars: 5 });
    const smile = String.fromCodePoint(0x1f600);
    await embedder.embed(["abcdefgh", `abcd${smile}f`], "document");
    expect(seen[0]?.body.input).toEqual(["abcde", "abcd"]);
    await expect(embedder.embed([], "document")).resolves.toEqual({ vectors: [], tokens: 0 });
    expect(seen).toHaveLength(1);
  });

  it("cuts a text dense in tokens shorter than its characters allow (ADR-0105)", async () => {
    const { fetchLike, seen } = serving(() => embeddings([0, 1]));
    const embedder = api(fetchLike, { maxTextChars: 8000, maxTextTokens: 100 });
    expect(embedder.maxTextTokens).toBe(100);
    const words = "word ".repeat(1000);
    const digits = "7".repeat(1000);
    await embedder.embed([words, digits], "document");
    const [wordsSent, digitsSent] = (seen[0]?.body.input ?? []) as string[];
    // A hundred words, a hundred digits: the same tokens, five times the characters.
    expect(wordsSent?.length).toBeGreaterThan(450);
    expect(digitsSent).toBe("7".repeat(100));
    expect(api(fetchLike).maxTextTokens).toBe(4096);
  });

  it("cuts a query to fewer tokens than a document (ADR-0109)", async () => {
    const { fetchLike, seen } = serving(() => embeddings([0]));
    const long = "7".repeat(1000);
    await api(fetchLike).embed([long], "query");
    await api(fetchLike).embed([long], "document");
    await api(fetchLike, { maxQueryTokens: 300 }).embed([long], "query");
    const [query = "", document = "", wider = ""] = seen.map(
      (call) => (call.body.input as string[])[0] ?? "",
    );
    expect(query).toBe("7".repeat(128));
    expect(document).toBe(long);
    expect(wider).toBe("7".repeat(300));
  });

  it("refuses a call with more texts, or more text, than one call takes", async () => {
    const { fetchLike, seen } = serving(() => embeddings([0]));
    const embedder = api(fetchLike, { maxTexts: 2, maxBatchChars: 10 });
    await expect(codeOf(embedder.embed(["a", "b", "c"], "document"))).resolves.toBe(
      "inference_too_many",
    );
    await expect(codeOf(embedder.embed(["abcdef", "ghijkl"], "document"))).resolves.toBe(
      "inference_too_many",
    );
    expect(seen).toHaveLength(0);
  });

  it("cuts a longer vector to the configured dimensions and brings it back to length one", async () => {
    const { fetchLike } = serving(() =>
      json({ data: [{ index: 0, embedding: [3, 4, 0, 0, 0, 0, 0, 0, 9, 9, 9, 9] }] }),
    );
    const { vectors } = await api(fetchLike).embed(["a"], "document");
    expect(Array.from(vectors[0] ?? [])).toEqual([0.6, 0.8, 0, 0, 0, 0, 0, 0].map(Math.fround));
  });

  it("answers malformed for vectors of fewer dimensions than are configured", async () => {
    const { fetchLike } = serving(() => json({ data: [{ index: 0, embedding: vector(0, 7) }] }));
    const failure = await failureOf(api(fetchLike).embed(["a"], "document"));
    expect(failure.code).toBe("inference_malformed");
    expect(failure.message).toContain("7 dimensions where 8 are configured");
  });

  it.each([
    ["without the vector of a text", { data: [{ index: 0, embedding: vector(0) }] }],
    [
      "with two vectors of one text",
      {
        data: [
          { index: 0, embedding: vector(0) },
          { index: 0, embedding: vector(0) },
        ],
      },
    ],
    ["with the vector of a text nobody sent", { data: [{ index: 5, embedding: vector(0) }] }],
    ["in another shape", { error: "nothing" }],
  ])("takes an answer %s for malformed", async (_what, reply) => {
    const { fetchLike } = serving(() => json(reply));
    await expect(codeOf(api(fetchLike).embed(["a", "b"], "document"))).resolves.toBe(
      "inference_malformed",
    );
  });

  it("says what shape an answer that is not embeddings had, and never what it said", async () => {
    const replies = [
      json({ error: "nothing", detail: "secret text" }),
      json([1, 2, 3]),
      json("a plain string"),
    ];
    const { fetchLike } = serving((nth) => replies[nth - 1] ?? json({}));
    const embedder = api(fetchLike);
    await expect(embedder.embed(["a"], "document")).rejects.toThrow(
      "something other than embeddings: an object with keys error, detail",
    );
    const list = embedder.embed(["a"], "document");
    await expect(list).rejects.toThrow("an array of 3, the first a number");
    await expect(list).rejects.not.toThrow("secret");
    await expect(embedder.embed(["a"], "document")).rejects.toThrow("a string of 14 characters");
  });

  it("takes vectors without an index in the order they come", async () => {
    const { fetchLike } = serving(() =>
      json({ data: [{ embedding: vector(0) }, { embedding: vector(1) }] }),
    );
    const { vectors } = await api(fetchLike).embed(["a", "b"], "document");
    expect(Array.from(vectors[1] ?? [])).toEqual(vector(1).map(Math.fround));
  });

  it("waits a query no longer than its own timeout, its turn included", async () => {
    // One slot, held by a document call: the query cannot start, and fails as busy in time.
    let release: () => void = () => {};
    const held = new Promise<Response>((resolve) => {
      release = () => resolve(embeddings([0]));
    });
    const { fetchLike } = serving((nth) => {
      if (nth === 1) {
        throw held;
      }
      return embeddings([0]);
    });
    const holding: FetchLike = async (url, init) =>
      fetchLike(url, init).catch((pending: unknown) => pending as Promise<Response>);
    const embedder = api(holding, { concurrency: 1, queryTimeoutMs: 20 });
    const documents = embedder.embed(["a"], "document");
    await expect(codeOf(embedder.embed(["q"], "query"))).resolves.toBe("inference_busy");
    release();
    await expect(documents).resolves.toMatchObject({ tokens: undefined });
  });

  it("gives documents that waited their turn their whole time, and a query what is left of its own", async () => {
    // One slot. Each call is asked while another holds it, and starts nine seconds and then
    // 400 ms later by the gate's clock, which no test waits for.
    const granted = vi.spyOn(AbortSignal, "timeout");
    try {
      let clock = 0;
      const releases: (() => void)[] = [];
      const fetchLike: FetchLike = () =>
        new Promise<Response>((resolve) => {
          releases.push(() => resolve(embeddings([0])));
        });
      const embedder = api(fetchLike, {
        concurrency: 1,
        timeoutMs: 10_000,
        queryTimeoutMs: 5_000,
        now: () => clock,
      });
      const first = embedder.embed(["a"], "document");
      const second = embedder.embed(["b"], "document");
      await vi.waitFor(() => expect(releases).toHaveLength(1));
      clock = 9_000;
      releases[0]?.();
      await first;
      const query = embedder.embed(["q"], "query");
      await vi.waitFor(() => expect(releases).toHaveLength(2));
      clock = 9_400;
      releases[1]?.();
      await second;
      await vi.waitFor(() => expect(releases).toHaveLength(3));
      releases[2]?.();
      await query;
      expect(granted.mock.calls.map(([ms]) => ms)).toEqual([10_000, 10_000, 4_600]);
    } finally {
      granted.mockRestore();
    }
  });

  it("leaves a server alone after it failed repeatedly", async () => {
    let clock = 0;
    const { fetchLike, seen } = serving(() => new Response("down", { status: 502 }));
    const embedder = api(fetchLike, {
      breaker: { failures: 2, cooldownMs: 1000 },
      now: () => clock,
    });
    await expect(codeOf(embedder.embed(["a"], "document"))).resolves.toBe("inference_failed");
    await expect(codeOf(embedder.embed(["a"], "document"))).resolves.toBe("inference_failed");
    await expect(codeOf(embedder.embed(["a"], "document"))).resolves.toBe("inference_unreachable");
    expect(seen).toHaveLength(2);
    clock = 1000;
    await expect(codeOf(embedder.embed(["a"], "document"))).resolves.toBe("inference_failed");
    expect(seen).toHaveLength(3);
  });
});
