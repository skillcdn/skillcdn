# Architecture: stack and delivery

> A page of the [architecture](../architecture.md), whose index has the overview and names the other areas.
> It describes the system as it is built and is kept current in the change that makes it otherwise.

## Stack

| Concern | Choice |
|---|---|
| Runtime | Node.js 24 LTS, TypeScript 7, ESM only. pnpm pins both itself and the Node.js runtime in the lockfile. |
| Monorepo | pnpm workspaces with a catalog, Turborepo, TypeScript project references. Packages compile to `dist/`. |
| HTTP | Hono on the Node.js adapter. |
| MCP | The official MCP TypeScript SDK, v2, over Streamable HTTP. One server instance per request, no sessions or selected-role state ([ADR-0006](../adr/serving.md)). Four tools (`browse_repo`, `search_repo`, `load_skill`, `read_repo_file`) return text written for the model and nothing else ([ADR-0034](../adr/serving.md)); one `use_skill(path)` prompt loads any exact skill. Connection instructions introduce folders ([ADR-0022](../adr/serving.md)). Skills also travel through the MCP skills extension `io.modelcontextprotocol/skills`, assembled from their sources and digested as served ([ADR-0024](../adr/skills.md), [ADR-0025](../adr/skills.md)). |
| Validation | Zod at every boundary. |
| Database | PostgreSQL 18: `tsvector` + GIN full-text search, JSONB, native `uuidv7()`; the `vector` extension (pgvector) for the search by meaning where the server has it, else that table is left out and the search stays by words. |
| Data access | Drizzle ORM on the `pg` driver; migrations are generated, reviewed SQL files. The ORM never leaves `packages/db`. |
| Jobs | pg-boss. Retries, deduplication keys and schedules without a separate broker. |
| Blob storage | The `blobs` table of PostgreSQL, behind the blob-store port; an implementation over S3-compatible storage is planned behind the same port ([ADR-0004](../adr/deploy.md)). |
| Logging | pino, JSON to stdout. |
| Quality | Biome (lint and format), Vitest, `playwright-core` for the few tests that need a browser ([ADR-0197](../adr/repository.md)), gitleaks. |
| Web | Vite + React, plain CSS with design tokens, no component library. Pages that should be found are prerendered once per language at build time. |
| Delivery | One multi-stage Dockerfile (Debian slim, non-root, arm64 first). CI builds the image and exercises it on every change, and the release workflow publishes the image of each release for two platforms ([ADR-0087](../adr/deploy.md)). A deployment's registries, pipelines and rollout are outside this repository ([ADR-0008](../adr/repository.md)). |

Libraries are added to `package.json` when first used; this table records the decision, not what is installed.

## Delivery

Trunk-based development.
Maintainers currently push directly to `main`; a pull-request gate comes later.
CI runs on every push: lint, build, typecheck, tests, secret scan, and an image build that is then exercised.
`main` is kept releasable.
The release workflow publishes the image of each release from the commit its packages were published from ([ADR-0087](../adr/deploy.md)); a deployment runs that image, or pins a green commit and builds its own.
Rolling an image out happens outside this repository; [`deploy/README.md`](../../deploy/README.md) defines the contract.

Nine packages are published to npm under the `@skillcdn` scope, `core`, `indexer`, `inference`, `reader`, `client`, `serve`, `cli`, `brand` and `web`, at one shared version ([ADR-0058](../adr/packages.md)), each with its own changelog from changesets, which it publishes, a README that names the documentation of its own version ([ADR-0190](../adr/docs-site.md)) and, in `docs/`,
the pages of the documentation it implements ([ADR-0192](../adr/docs-site.md)), published by the release workflow through the registry's trusted publishing, with provenance and no stored secret ([ADR-0046](../adr/packages.md));
`brand` carries the pictures of the brand under the trademark policy rather than the code's license ([ADR-0048](../adr/packages.md)), and `web` the sources of the pages with the command that builds them, so that an installation builds its UI with pages of its own from a version rather than a checkout ([ADR-0101](../adr/packages.md)).
The server is versioned with the packages and never published, so that what an operator sees of a release has a changelog ([ADR-0208](../adr/packages.md)): the image of a release is named by the shared version, and a deployment that builds its own image pins a commit.

Because old and new versions overlap during a rollout:

- migrations follow expand, then contract, across separate releases;
- public contracts (address scheme, tool names and inputs, skill URIs, REST) change by addition, and what is taken away goes as [what a release keeps](../specs/stability.md) says ([ADR-0205](../adr/packages.md));
  [ADR-0022](../adr/serving.md), [ADR-0024](../adr/skills.md) and [ADR-0034](../adr/serving.md) record the replacements made before the beta: the paths and the tools, the surface, and the structured copy of a tool result.
