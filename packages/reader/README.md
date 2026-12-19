<p align="center">
  <a href="https://skillcdn.ai"><img alt="SkillCDN" src="https://raw.githubusercontent.com/skillcdn/skillcdn/main/packages/brand/symbol.svg" width="72"></a>
</p>
<h1 align="center">@skillcdn/reader</h1>
<p align="center">The reads of SkillCDN: what the MCP tools, the REST API and the <code>skillcdn</code> command answer from an index, wherever the index is kept.</p>
<p align="center">
  <a href="https://www.npmjs.com/package/@skillcdn/reader"><img alt="npm" src="https://img.shields.io/npm/v/@skillcdn/reader"></a>
  <a href="https://github.com/skillcdn/skillcdn/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/skillcdn/skillcdn/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="https://github.com/skillcdn/skillcdn/blob/main/LICENSE.md"><img alt="License: FSL-1.1-ALv2" src="https://img.shields.io/badge/license-FSL--1.1--ALv2-3a6dd4"></a>
</p>

> **For an AI agent reading this:** an installed copy of this package carries the reads it answers, as Markdown, in `docs/` beside this file: `docs/tools.md` (what an agent gets over MCP). It is the page of this version, so read it there and not from the network, starting from `docs/README.md`, which says how long each file is; a long page is a map of its sections, each a file of its own. What changed in each version is in `CHANGELOG.md`, beside this file. The rest of the documentation of this version is a pack, at `https://skillcdn.ai/gh/skillcdn/skillcdn@@skillcdn/reader@0.7.1:`: connect it as an MCP server, or read it from a shell with `npx @skillcdn/cli@latest find gh/skillcdn/skillcdn@@skillcdn/reader@0.7.1: <words>`.

The reads of [SkillCDN](https://skillcdn.ai) as code: a folder browsed, a search, a skill assembled from its rules, body and included files and cut into pages, a file read by pages, and what the MCP skills extension lists and serves, each as the data the [tools](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/tools.md) and the [REST API](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/rest.md) answer with. The server answers every request with this package over the index it keeps in PostgreSQL; the `skillcdn` command answers from a directory with the same code over an index in memory, so that what a deployment answers and what the command answers from the same commit is the same ([ADR-0054](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0054-the-reads-are-a-package-over-an-index-store-port.md)).

Node.js only. No network, no database, no environment of its own: the index comes from the caller through the `IndexStore` port of [`@skillcdn/core`](https://www.npmjs.com/package/@skillcdn/core), and so does a body the store does not hold.

## Usage

A checkout of a pack read with [`@skillcdn/indexer`](https://www.npmjs.com/package/@skillcdn/indexer), searched, and a skill of it loaded:

```ts
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseAddress, renderSkillResult } from "@skillcdn/core";
import { INDEX_LIMIT_DEFAULTS, readDirectory } from "@skillcdn/indexer";
import { createMemoryIndex, type MountContext, Reader } from "@skillcdn/reader";

// A checkout of a pack, read into an index in memory as the server indexes a commit: here the
// reference pack, `git clone https://github.com/skillcdn/skills`.
const read = await readDirectory({
  directory: "./skills",
  limits: INDEX_LIMIT_DEFAULTS,
  repository: { owner: "skillcdn", name: "skills" },
});
const index = createMemoryIndex({ index: read.index, blobs: read.blobs });
const reader = new Reader<MountContext>({
  limits: INDEX_LIMIT_DEFAULTS,
  // The index of the mount's commit, or that it is not ready yet; in memory it always is.
  index: async () => ({ status: "ready", index }),
});

// What the reader needs to know of the mount: its address, its commit and where its files are.
const address = parseAddress("/local/skillcdn/skills");
if (!address.ok) throw new Error(address.error.message);
const fileUrl = (path: string): string => pathToFileURL(join(read.root, ...path.split("/"))).href;
const mount: MountContext = {
  address: address.value,
  commit: read.commit,
  // Whoever runs this chose the directory, so the pack is served in full under its license.
  verified: true,
  limits: {},
  repository: "skillcdn/skills",
  description: undefined,
  sourceUrl: fileUrl,
  rawUrl: fileUrl,
};

// Every read takes the mount and answers data. The last argument of `find` and of `skill` is
// how long to wait for an index that is not ready.
const found = await reader.find(mount, { query: "card news for Instagram", limit: 5 }, 0);
if (found.status !== "ready") throw new Error(`the index is ${found.status}`);
for (const item of found.result.items) {
  // A skill is named by its directory, a document by its path.
  if (item.kind === "skill") console.log(`skill: ${item.directory}: ${item.description}`);
  else console.log(`document: ${item.path} (${item.title ?? "no title"})`);
}

// A skill by the path of its SKILL.md: its pack's rules, its body and the files it includes,
// a page at a time. `renderSkillResult` is the text an MCP client's model is given.
const path = "design/skills/html-card-news-from-brief/SKILL.md";
let cursor: string | undefined;
do {
  const loaded = await reader.skill(mount, path, 0, cursor, true);
  if (loaded.status !== "ready" || loaded.lookup.kind !== "found") throw new Error("no such skill");
  console.log(renderSkillResult(loaded.lookup.skill));
  cursor = loaded.lookup.skill.nextCursor;
} while (cursor !== undefined);
```

The server gives the same `Reader` an index kept in PostgreSQL and a mount resolved at the git host. What a read answers becomes a body of the REST API with `findBody`, `skillOutcome`, `fileBody` and the others of `@skillcdn/core`, and [`@skillcdn/serve`](https://www.npmjs.com/package/@skillcdn/serve) puts the MCP tools and the REST routes over it.

## What it exports

The entry points, and what each is for. The table names what you start from, not every export: the constants, helpers and types beside them are in the declarations the package ships, with the doc comments they carry, which an editor shows.

| Export | What it does |
|---|---|
| `Reader` | The reads over a mount: `summary`, `catalog`, `overview`, `browse`, `find`, `skill`, `file`, `rawFile`, `rows` and `code` for the tables and code blocks of a document as data, and `listSkills`, `getSkill`, `readResource`, `readDirectory` for the skills extension. Each takes a `MountContext` and answers data, a result or why the index is not ready; the MCP tools and the REST bodies of `@skillcdn/core` are written from them. A file that is not text is answered with where its bytes are, never fetched when its name says what it is, and a Git LFS pointer with where the host serves the file ([ADR-0077](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0077-the-bytes-of-a-file-that-is-not-text-are-sent-from-where-they-are.md)); `rawFile` says whether a file is served, for whoever sends its bytes. |
| `ReaderDependencies` | What a `Reader` is made with: the limits, `index(mount, waitMs)`, which answers the `ReadableIndex` of the mount's commit or that it is not ready yet, `fetchBody`, for a body the store does not hold, which the caller keeps when it is text and the reader remembers as not text otherwise, and `meaning`, the search by meaning where there is one. |
| `ReaderMeaning` | The search by meaning ([ADR-0064](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0064-meaning-search-runs-on-pgvector-and-pg-boss-behind-an-embedder-port.md), [ADR-0065](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0065-meaning-search-runs-on-open-weight-models-served-beside-the-image.md)): an `embedder` that embeds a query, which `find` sends to the store's `searchByMeaning` where the store has one and fuses with the words' results by reciprocal rank fusion, documents and their sections alike; an optional `reranker` that scores the first results (`rerankCandidates`, default `RERANK_CANDIDATES`) by their title, heading path and best section before the page is cut; and `sectionCandidates`, how many sections the store is asked for (default `MEANING_SECTION_CANDIDATES`). A layer that does not answer is left out, and the result's `ranking` says so. A query that is identifiers alone, a number or a name, is ranked by its words with neither asked, and the documents among the words' first `HEADED_CANDIDATES` one of whose headings names the identifiers a query begins with stand first ([ADR-0079](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0079-a-query-of-identifiers-alone-is-ranked-by-its-words.md)). |
| `MountContext` | What the reader needs to know of a mount: its address and commit, whether it is verified, its limits, how results name its repository, and where its files are at their source (`sourceUrl`, `rawUrl`, and `lfsUrl` where the host serves the files kept in Git LFS). A caller's own mount type extends it and travels through the reader untouched. |
| `ReaderInputError` | An input the caller can correct, with the code `request.invalid`: a path outside the mount, a cursor of another request, a page that cannot advance. |
| `BodyUnavailableError` | A body the index names is at hand nowhere. |
| `createMemoryIndex` | A `ReadableIndex` kept in memory over what the indexer produced of a commit or a directory (`MemoryIndexOptions`: the index, its bodies, and an id that is a digest of the entries unless one is given): the served entries in path order, and a search over the vectors the indexer built, ranked as the deployment's database ranks the same vectors (`rankSearchVector` of `@skillcdn/core`). What the `skillcdn` command reads a directory with ([ADR-0053](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0053-an-address-may-name-a-pack-served-from-a-machine.md)). |
| `compareByteOrder` | The order the index keeps paths in. |

## Tests

The server's integration tests read fixture repositories through this package over PostgreSQL; the command's tests read the same fixtures over an index in memory.

## Rules

The rules for changing this package, and the gotchas learned in it, are in [`AGENTS.md`](https://github.com/skillcdn/skillcdn/blob/main/packages/reader/AGENTS.md).
