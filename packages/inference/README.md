<p align="center">
  <a href="https://skillcdn.ai"><img alt="SkillCDN" src="https://raw.githubusercontent.com/skillcdn/skillcdn/main/packages/brand/symbol.svg" width="72"></a>
</p>
<h1 align="center">@skillcdn/inference</h1>
<p align="center">The adapters of the common embeddings and reranking APIs, for the search by meaning of SkillCDN.</p>
<p align="center">
  <a href="https://www.npmjs.com/package/@skillcdn/inference"><img alt="npm" src="https://img.shields.io/npm/v/@skillcdn/inference"></a>
  <a href="https://github.com/skillcdn/skillcdn/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/skillcdn/skillcdn/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="https://github.com/skillcdn/skillcdn/blob/main/LICENSE.md"><img alt="License: FSL-1.1-ALv2" src="https://img.shields.io/badge/license-FSL--1.1--ALv2-3a6dd4"></a>
</p>

> **For an AI agent reading this:** the documentation of this version is a pack, at `https://skillcdn.ai/gh/skillcdn/skillcdn@@skillcdn/inference@0.7.2:`. Connect it as an MCP server, or read it from a shell with `npx @skillcdn/cli@latest find gh/skillcdn/skillcdn@@skillcdn/inference@0.7.2: <words>`. Where a deployment is given its models, as Markdown: [self-hosting](https://skillcdn.ai/docs/self-hosting.md). What changed in each version is in `CHANGELOG.md`, beside this file in the package.

The `Embedder` and `Reranker` ports of [`@skillcdn/core`](https://www.npmjs.com/package/@skillcdn/core) implemented over the two HTTP shapes that inference servers share ([ADR-0064](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0064-meaning-search-runs-on-pgvector-and-pg-boss-behind-an-embedder-port.md), [ADR-0065](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0065-meaning-search-runs-on-open-weight-models-served-beside-the-image.md), [ADR-0066](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0066-the-inference-adapters-are-a-package-of-their-own.md)): `POST <url>` with `input` and `model`, answered with one vector per text under `data`; and `POST <url>` with `query` and the candidates, answered with each candidate's index and score, in either of its spellings. A deployment's server embeds the sections of indexed commits and the queries of its searches with them, and the `skillcdn` command embeds a directory and its queries with the same code against a server on the person's machine. No server's SDK: a change of server or of model is a change of the URL and the model name.

## Usage

```ts
import { createEmbeddingsApi, InferenceError, inferenceFetch } from "@skillcdn/inference";

// An embedder over a server of the common embeddings shape: `POST <url>` with `input` and
// `model`, such as one that serves an open-weight model beside a deployment.
const embedder = createEmbeddingsApi({
  url: "http://127.0.0.1:8080/v1/embeddings",
  model: "my-embedding-model",
  // Every vector is cut to this many numbers and normalized; a shorter one is a wrong model.
  dimensions: 1024,
  // Put in front of a query and never of a document; `undefined` for a model that takes none.
  queryInstruction: "Given a question, retrieve the passages that answer it",
  key: undefined,
  userAgent: "my-program/1.0",
  fetch: inferenceFetch,
  timeoutMs: 60_000,
  queryTimeoutMs: 5_000,
});

try {
  const documents = await embedder.embed(
    ["A pack is a git repository of skills and documents.", "An address names a pack at a ref."],
    "document",
  );
  const query = await embedder.embed(["what is a pack?"], "query");
  console.log(documents.vectors.length, "documents,", query.vectors[0]?.length, "numbers each");
} catch (error) {
  // `inference_unreachable`, `inference_busy` and `inference_failed` are worth a retry later:
  // the adapter retries nothing itself.
  if (error instanceof InferenceError) console.error(error.code, error.message);
  else throw error;
}
```

`createRerankApi` is made the same way and scores candidates against a query. Which models a deployment is given, and the settings that name them, are in [the self-hosting guide](https://github.com/skillcdn/skillcdn/blob/main/deploy/README.md#the-inference-server-and-the-model-profiles).

## What it exports

The entry points, and what each is for. The table names what you start from, not every export: the constants, helpers and types beside them are in the declarations the package ships, with the doc comments they carry, which an editor shows.

| Export | What it does |
|---|---|
| `createEmbeddingsApi(options)` | An `Embedder` over the common embeddings shape: the URL, the model, the dimensions every vector is cut to (a longer vector is cut and normalized, as the models trained for it allow), the one-line instruction put in front of a query and never of a document, a bearer key, and how much one call takes (`maxTexts`, `maxTextChars`, `maxBatchChars`), with every text cut to its characters and then to the tokens `estimatedTokens` of `@skillcdn/core` estimates it to be (`maxTextTokens`, 4,096 unless said). |
| `createRerankApi(options)` | A `Reranker` over the common reranking shape: the URL, the model, a bearer key, and how many candidates one call takes, each cut to `maxCandidateChars`. The request carries the candidates under `documents` and `texts` both; the answer is read with `results` or without, and with `relevance_score` or `score`. |
| `withQueryCache(embedder, options)` | The embedder with the vectors of recent queries remembered in the process, so that the next page of a search costs no call. Bounded in number and in time. |
| `createGate(concurrency)`, `createBreaker(options)` | What bounds the adapters, for an adapter of another shape: a gate lets a few calls run at once from one process and sheds a call that cannot start within its timeout as `inference_busy`; a breaker stops asking a server that failed a few times in a row for a while, failing at once as `inference_unreachable`. |
| `InferenceError`, `isTransientInferenceError`, `isInferenceTimeout`, `cutText`, `FetchLike` | A failure by what the caller does about it: `inference_unreachable`, `inference_busy` and `inference_failed` are the server's moment and worth a retry by whoever queues the call; `inference_refused`, `inference_malformed` and `inference_too_many` are not. A call that was sent and ran out of its time says so (`timedOut`), as a call that asks too much of the server in its time does. `cutText` cuts to characters and, when given, to estimated tokens, never through a character. The adapters take any `fetch`. |
| `inferenceFetch` | The `fetch` to hand the adapters where there is no other: one call over Node's HTTP client, which waits for an answer as long as the call's timeout says. The platform's `fetch` ends a call whose answer has not begun after five minutes, whatever its timeout, which a batch of long texts on a machine without a GPU exceeds. A redirect is answered as it came and never followed. |

The adapters retry nothing themselves: a worker retries through its queue, a search answers by words alone. Node.js 24 or newer; the `fetch` it is given, which is `inferenceFetch` in the server and in the command.

## Tests

The shapes are tested against what real inference servers answered, recorded once in [`fixtures/recorded/`](fixtures/recorded/README.md), so that no test calls a server.

## Rules

The rules for changing this package, and the gotchas learned in it, are in [`AGENTS.md`](https://github.com/skillcdn/skillcdn/blob/main/packages/inference/AGENTS.md).
