# Architecture: workspaces and boundaries

> A page of the [architecture](../architecture.md), whose index has the overview and names the other areas.
> It describes the system as it is built and is kept current in the change that makes it otherwise.

## Workspaces and boundaries

| Workspace | Responsibility | May import |
|---|---|---|
| `packages/core` | Address scheme, the SkillCDN Format, permission rules, tool contracts and the renderers of their text, the REST bodies, the search word rules, and the ports everything else implements, the `IndexStore` among them ([ADR-0054](../adr/packages.md)). Pure: no I/O, no Node APIs, usable in a browser. | nothing |
| `packages/db` | PostgreSQL schema, migrations, query layer. | `core` |
| `packages/github` | GitHub implementation of the git-host ports: contents, the app's installation tokens, signing in and what a person can see, the public listing of an account, and the deliveries of the app's webhook. | `core` |
| `packages/indexer` | The reading rules ([ADR-0045](../adr/packages.md)): a commit read into an index through the git-host port, a working tree read the same way for `check`, `INDEX_VERSION`, and the limits with the variables they are read from. Node.js only: no database, no environment. | `core` |
| `packages/inference` | The adapters of the search by meaning ([ADR-0064](../adr/search.md), [ADR-0066](../adr/packages.md)): the `Embedder` and `Reranker` ports of `core` over the common embeddings and reranking APIs, with the gate, the breaker and the query cache that bound them. Node.js only: the URL, the model and a `fetch` come from the caller. | `core` |
| `packages/reader` | The reads ([ADR-0054](../adr/packages.md)): a folder browsed, a search, a skill assembled and paged, a file read, and what the skills extension lists, over the `IndexStore` port of `core`, wherever the index is kept. Node.js only: the index and a missing body come from the caller. | `core` |
| `packages/client` | The REST API as typed functions ([ADR-0056](../adr/packages.md)): one per route, every answer parsed with core's schemas, every failure an `ApiError` with the API's code, a token sent to one origin and no redirect followed. Node.js and the browser alike. | `core` |
| `packages/serve` | The edges as a library ([ADR-0057](../adr/packages.md)): the MCP tools, the prompt and the skills extension of a mount, the one tool of a deployment's root, and the REST routes that read an address, over a reader, with what a deployment counts as hooks; a local app and a stdio server for a machine's own mounts. Hono and the MCP SDK live here and in the server. | `core`, `reader` |
| `packages/cli` | The `skillcdn` command. | `core`, `indexer`, `inference`, `reader`, `client`, `serve` |
| `packages/brand` | The pictures of the brand as files ([ADR-0048](../adr/packages.md)): the symbol, the wordmark, the lockup and the icons made from them, each an export by its path, under the trademark policy rather than the code's license. No code; its script draws the raster files from the path data in `core`. | nothing |
| `apps/server` | Composition root: configuration, sign-in and authorization, the pages, adapter wiring, and the MCP and REST edges of `serve` composed with the deployment's mounts and statistics. | `core`, `db`, `github`, `indexer`, `inference`, `reader`, `serve` |
| `apps/web` | Optional web UI: landing page, explorer and the documentation, in several languages. Talks to `api` over REST only; builds to static files, prerendered per language ([ADR-0009](../adr/web.md)), the documentation among them, rendered at build time from the repository's own Markdown ([ADR-0049](../adr/docs-site.md)), plus a render module the server calls for the page of an address ([ADR-0011](../adr/web.md)) and for the front page with the operator's showcase ([ADR-0028](../adr/web.md)). | `core` (types, schemas, address parsing), `brand` (the files it serves), `client` (the REST API) |
| `tests/browser` | The flows only a browser shows ([ADR-0197](../adr/repository.md)): a deployment started as whoever runs one starts it, from the server and the pages as they are built, and used in a real browser. Tests alone, private, imported by nothing. | `db` (its test databases); of `server` and `web` the built files, no module |

One workspace needs more than its row:

- `packages/cli`: The `skillcdn` command:
  `check` for an author before pushing and `catalog` for the table of skills in a README ([ADR-0121](../adr/cli.md)),
  and `skills`, `browse`, `find`, `skill` and `file` for an agent, which print what an MCP client's model is given from a pack, from a directory read into an index in memory or from a deployment through the client ([ADR-0055](../adr/cli.md), [ADR-0056](../adr/packages.md));
  `search` across every pack of a deployment ([ADR-0070](../adr/search-across.md)), `rows` and `code` for the tables and code blocks of a document as data ([ADR-0080](../adr/serving.md)), and `embed` for a directory's sections ahead of its first search by meaning;
  `login`, `logout` and `logins` keep a token per deployment and repository ([ADR-0059](../adr/access.md)), `use` binds a directory to a pack and `status` says what it reads;
  `mcp` and `serve` serve a directory over stdio and HTTP ([ADR-0057](../adr/packages.md)).
  Its reads are a library as well, for a program with commands of its own that prints a pack as the command does, in its own words ([ADR-0110](../adr/cli.md)).
  Arguments, environment, output and exit codes; the rules are the indexer's, the reads the reader's, the words core's, the edges serve's, the inference adapters inference's.

Where new things go:

- A new git host is a new package that implements the git-host port from `core`.
- What has one consumer starts as a module inside `apps/server` and moves into a package when a second consumer appears, not before:
  the indexing pipeline moved to `packages/indexer` when the `check` command became one ([ADR-0045](../adr/packages.md)), the reads to `packages/reader` when the command was to answer them from a directory ([ADR-0054](../adr/packages.md)),
  and the MCP and REST edges to `packages/serve` when the command was to serve one ([ADR-0057](../adr/packages.md)), and the inference adapters to `packages/inference` when the command was to search a directory by meaning ([ADR-0066](../adr/packages.md)).
- Anything that needs the network, the clock, randomness or the environment is a port in `core` with an adapter elsewhere.

## Related repositories

Two reference repositories sit beside this one: examples that follow the standard and are meant for real use, built toward a team of AI agents that works beside its people, each agent with the skills of its job and all of them on one board.
Nothing here imports from either, and neither defines anything of the specification:

- [`skillcdn/skills`](https://github.com/skillcdn/skills), the reference pack, in the format [specs/skill-repo.md](../specs/skill-repo.md) specifies: skills for a company's work, one folder per area (marketing, design, engineering, product, media, operations, writing), with the document sets the skills of one tool share.
  A skill there is written from work done once with the real tool and run again by a fresh agent before it ships.
  It is what the explorer offers to try and what a fresh deployment shows, it is meant to be forked into a pack of one's own, and its skills that make a document pack and work one are the method the format leaves to the agent ([document packs](../specs/skill-repo.md#document-packs)).
- [`skillcdn/console`](https://github.com/skillcdn/console), the reference console: the board where an organization's people decide and its agents work, with the tasks, the runs on them, what was handed in and the decisions that wait for a person.
  An agent works as the person whose `console` command it runs or, as an agent account, as a member of its own: made by an administrator, with a manager above it, a machine and a desk repository of its own, assigned work and asked as a colleague is.
  It reads a project's skills from a deployment, or from a directory on its own machine where none is reachable.
  It has its own repository, versions and releases, and is packaged on npm so that anyone can build their own console from it ([ADR-0047](../adr/repository.md)).
  It consumes the published packages from npm and the REST API of a deployment, like any other consumer; `apps/web` stays the UI of a deployment.
