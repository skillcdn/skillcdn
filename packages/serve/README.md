<p align="center">
  <a href="https://skillcdn.ai"><img alt="SkillCDN" src="https://raw.githubusercontent.com/skillcdn/skillcdn/main/packages/brand/symbol.svg" width="72"></a>
</p>
<h1 align="center">@skillcdn/serve</h1>
<p align="center">The edges of SkillCDN as a library: the MCP tools and the skills extension, and the REST routes of an address, over a reader; served over stdio or HTTP from any index.</p>
<p align="center">
  <a href="https://www.npmjs.com/package/@skillcdn/serve"><img alt="npm" src="https://img.shields.io/npm/v/@skillcdn/serve"></a>
  <a href="https://github.com/skillcdn/skillcdn/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/skillcdn/skillcdn/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="https://github.com/skillcdn/skillcdn/blob/main/LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-3a6dd4"></a>
</p>

> **For an AI agent reading this:** an installed copy of this package carries what it serves, as Markdown, in `docs/` beside this file: `docs/tools.md` (what an agent gets over MCP) and `docs/rest-api.md` (the REST API).
> They are the pages of this version, so read them there and not from the network, starting from `docs/README.md`, which says how long each file is; a long page is a map of its sections, each a file of its own.
> What changed in each version is in `CHANGELOG.md`, beside this file.
> The rest of the documentation of this version is a pack, at `https://skillcdn.ai/gh/skillcdn/skillcdn@@skillcdn/serve@0.9.1:`: connect it as an MCP server, or read it from a shell with `npx @skillcdn/cli@latest find gh/skillcdn/skillcdn@@skillcdn/serve@0.9.1: <words>`.

What a [SkillCDN](https://skillcdn.ai) address serves, as code that serves it anywhere:
the four tools, the prompt and the MCP skills extension of [the MCP surface](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/tools.md), and the routes of [the REST API](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/rest.md) that read an address, over the reader of [`@skillcdn/reader`](https://www.npmjs.com/package/@skillcdn/reader).
The server of a deployment composes it with its own mounts, its sign-in and its statistics; the `skillcdn` command serves a directory with it, over stdio to one agent or over HTTP to any ([ADR-0057](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/packages.md)).

## Usage

A checkout of a pack served on this machine, over MCP and the REST API, with [`@skillcdn/indexer`](https://www.npmjs.com/package/@skillcdn/indexer) and [`@skillcdn/reader`](https://www.npmjs.com/package/@skillcdn/reader): what `skillcdn serve` does.

```ts
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseAddress } from "@skillcdn/core";
import { INDEX_LIMIT_DEFAULTS, openWorkingTreeFile, readDirectory } from "@skillcdn/indexer";
import { createMemoryIndex, Reader } from "@skillcdn/reader";
import { createLocalApp, listenOn, type ServedMount } from "@skillcdn/serve";

// A checkout of a pack, read into an index in memory as the server indexes a commit: here the
// reference pack, `git clone https://github.com/skillcdn/skills`.
const read = await readDirectory({
  directory: "./skills",
  limits: INDEX_LIMIT_DEFAULTS,
  repository: { owner: "skillcdn", name: "skills" },
});
const index = createMemoryIndex({ index: read.index, blobs: read.blobs });
const reader = new Reader<ServedMount>({
  limits: INDEX_LIMIT_DEFAULTS,
  // The index of the mount's commit, or that it is not ready yet; in memory it always is.
  index: async () => ({ status: "ready", index }),
});

// The mount: what the reader needs of it, and what the edges need besides.
const address = parseAddress("/local/skillcdn/skills");
if (!address.ok) throw new Error(address.error.message);
const fileUrl = (path: string): string => pathToFileURL(join(read.root, ...path.split("/"))).href;
const mount: ServedMount = {
  address: address.value,
  commit: read.commit,
  // Whoever runs this chose the directory, so the pack is served in full under its license.
  verified: true,
  limits: {},
  repository: "skillcdn/skills",
  description: undefined,
  sourceUrl: fileUrl,
  rawUrl: fileUrl,
  // A working tree may change at any moment: a client keeps nothing of it.
  trustedUntil: new Date(0),
  visibility: "private",
};

// MCP at the mount's address and the REST routes under /api/v1/, on this machine alone.
const host = "127.0.0.1";
const app = createLocalApp({
  mounts: [mount],
  reader,
  clock: { now: () => new Date() },
  logger: {
    warn: (fields, message) => console.warn(message, fields),
    error: (fields, message) => console.error(message, fields),
  },
  server: { name: "my-server", version: "1.0.0" },
  // Over HTTP the bytes of a file are sent from here.
  rawFile: (_mount, path) => openWorkingTreeFile(read.root, path),
  host,
});
const listening = await listenOn(app, { host, port: 11188 });
console.log(`MCP at ${listening.url}/local/skillcdn/skills, REST under ${listening.url}/api/v1/`);
```

`serveOverStdio(mount, { reader, clock, logger, server, stdin: process.stdin, stdout: process.stdout })` serves the same mount to one client over standard input and output.

## What it exports

The entry points, and what each is for.
The table names what you start from, not every export: the constants, helpers and types beside them are in the declarations the package ships, with the doc comments they carry, which an editor shows.

| Export | What it does |
|---|---|
| `createMountServer(mount, dependencies, request)` | The MCP server of one mount: `browse_repo`, `search_repo`, `load_skill`, `read_repo_file`, the `use_skill` prompt, and `skills/list`, `skills/get`, `resources/read`, `resources/directory/read` and `resources/list` of the skills extension, over `dependencies.reader`. `hooks` receive what a deployment counts; `request.origin` names where the server's page and icon are; `surfaceTtlMs` is how long a client may keep `tools/list`, `prompts/list` and, at most, `server/discover` (`SURFACE_TTL_MS` on a deployment; left out, nothing is kept). One instance per connection or request. |
| `createHubServer(options)` | The MCP server of a deployment's root: the one tool `search_packs`, the search across every pack the deployment serves, over the `search` and `packs` functions the deployment provides; `origin` names where the packs are, and `surfaceTtlMs` is how long a client may keep its list and its discovery. One instance per connection or request. |
| `registerAddressRoutes(app, dependencies)` | The `mounts`, `browse`, `find`, `skills`, `files`, `rows`, `code`, `listing` and `raw` routes on a Hono app. |
| `createLocalApp(options)`, `listenOn(app, { host, port })` | The HTTP app of a machine's own: MCP at each mount's address, the address routes, and a listing at `/`, answered only to a request addressed to `localhost`, an IP address or a name of its own, and to none a page of another origin sent, with no CORS; and a listener on a host and a port. |
| `serveOverStdio(mount, options)` | One mount served to the client at the other end of standard input and output. |
| `ServedMount` | A `MountContext` with what the edges need besides the reads: `trustedUntil` and `visibility`. |
| `localMountBody`, `mountOf`, `errorBody`, `hostFailure`, the replies | What the pieces above are made of, for an app that composes them its own way. `errorBody` takes a code the REST API lists (`REST_ERROR_CODES` of `@skillcdn/core`) and no other. |

Two exports need more than their row:

- `registerAddressRoutes(app, dependencies)`: The `mounts`, `browse`, `find`, `skills`, `files`, `rows`, `code`, `listing` and `raw` routes on a Hono app, with CORS for any origin unless `cors` is `false`, `x-content-type-options: nosniff` on every answer, and no caching, but of a ready answer of a public address pinned to a commit, which `restCacheControl` lets a cache keep a day;
  `mountAt` says who a request is for and `mountBody` what names the address; `hooks` and `clientAddress` count the reads as the tools count theirs, with the app from the user agent (`clientAppOf`);
  `rawFile` opens a served file of a mount for the `raw` route to send as an attachment, with `rawFileHeaders`, and where it answers nothing the route sends the reader on to the file at its source ([ADR-0077](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/serving.md)).
- `createLocalApp(options)`, `listenOn(app, { host, port })`: Its names are the `host` it is told it listens on, the `names` it is told it is reached by, a proxy's or an alias, and, where `host` is beyond the loopback, the `machine`'s own name, which the caller hands in from `os.hostname()`:
  as written, its first label, and that label under `.local` ([ADR-0164](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/cli.md)).
  `localNames(options)` answers those names and `listensBeyondLoopback(host)` whether a host is more than `localhost` and a loopback address, for a command that says where it is reached, and `answersAt(names, authority)` makes the test of a request itself, for an app that keeps its own names.
  Every result names the server's own `raw` route, at the origin asked at, as the source of a file (`mountServedAt`), and `rawFile` is what the route sends.

Node.js 24 or newer.
Nothing here signs anyone in or keeps anything: who may read an address, and what is counted, is the composing app's.
So is how much one client may ask: an app that limits it raises `RequestLimitedError` of `@skillcdn/core` from its reader or its search, and the routes answer it `429` with `retry-after`, a tool with an error result that says when to ask again.

## Rules

The rules for changing this package, and the gotchas learned in it, are in [`AGENTS.md`](https://github.com/skillcdn/skillcdn/blob/main/packages/serve/AGENTS.md).
