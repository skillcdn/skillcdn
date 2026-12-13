# Architecture

> **Status: current design.** This document and the pages under [architecture/](architecture/) describe the system as it is built and mark what is not built yet; [roadmap.md](roadmap.md) says what comes next. They are kept current: when the implementation diverges from them, update them in the same change. Decisions with lasting consequences are recorded in [adr/](adr/).

This page is the index: the overview, then a few lines for each area and the page that says the rest. Read the page of the area you work in.

## Overview

```
agent (any MCP client, or the skillcdn command from a shell)
   |   https://<host>/gh/<owner>/<repo>[@ref][/path]
   |   anonymous for public repos; OAuth for private repos, or a repository token where nobody can sign in
   v
server, role api        stateless: MCP over HTTP, REST for the web UI and for programs that serve an agent, sign-in and OAuth, the git host's events; indexes a commit when it is first asked for
server, role worker     the jobs of the queue: indexes packs ahead of requests, embeds their sections for the search by meaning, removes the indexes nothing keeps
   |
   v
PostgreSQL              content index (full-text, and vectors where the database has the extension), permission cache, file bodies keyed by content hash, people and their tokens, the job queue
   ^
git host                GitHub, behind the git-host port; or a directory of the deployment's own, behind the same port
inference servers       optional, beside the image: an embeddings server and a reranker, behind the Embedder and Reranker ports
```

`api` indexes a commit when it is first asked for, and the worker indexes packs ahead of the requests for them ([ADR-0085](adr/0085-the-worker-indexes-a-pack-ahead-of-the-requests-for-it.md)). Two things in the picture are optional. The search by meaning: where an embeddings server is configured and the database has the `vector` extension, the worker embeds the sections of indexed commits and a search fuses the sections nearest in meaning with the words' results; without them the search is by words ([ADR-0063](adr/0063-packs-of-documents-are-served-to-agents-through-structure-words-and-meaning.md), [ADR-0064](adr/0064-meaning-search-runs-on-pgvector-and-pg-boss-behind-an-embedder-port.md), [ADR-0065](adr/0065-meaning-search-runs-on-open-weight-models-served-beside-the-image.md)). And the git host: a deployment serves the packs of a directory of its own at `local` addresses ([ADR-0071](adr/0071-a-deployment-serves-packs-from-a-directory-of-its-own.md)), and may have them read with a token only, made by its operator, where there is no git host to ask who may see them ([ADR-0088](adr/0088-the-packs-of-a-directory-may-be-read-with-a-token-only-and-a-password-is-used-once.md)), or have no git host at all ([ADR-0168](adr/0168-a-deployment-may-have-no-git-host-and-its-front-page-is-its-landing-or-its-browse-page.md)). A blob store on S3-compatible storage behind the blob-store port and other git hosts behind the git-host port are planned ([roadmap.md](roadmap.md), [ADR-0004](adr/0004-postgresql-only-state.md)).

Four properties shape everything else:

- **Git is the source of truth.** We read, index and serve. We never host content, and a pinned ref serves exactly what was reviewed.
- **The git host owns permissions.** We ask it whether a user can see a repo and cache only the yes/no answer ([specs/permissions.md](specs/permissions.md)). There is no user or team model of our own: a token a person makes for an agent reads as that person, and no further.
- **One image, one database.** Hosted and self-hosted run the same build against PostgreSQL. Nothing in the core path needs a particular cloud.
- **Repositories declare, they never execute.** Skills are Markdown plus declarations. We run no third-party code, on the server or on the user's machine.

## Workspaces and boundaries

Two apps and ten packages. `packages/core` is pure and imports nothing; the database, the git host, the indexer, the inference adapters, the reader, the client and the edges import `core`; the command composes them; `apps/server` is the composition root, and `apps/web` talks to it over REST only. Dependencies point inward only.

**Page:** [architecture/workspaces.md](architecture/workspaces.md#workspaces-and-boundaries), with what each workspace is responsible for, what it may import and where new things go.

## Related repositories

The reference pack `skillcdn/skills` and the reference console `skillcdn/console` sit beside this repository. Nothing here imports from either, and neither defines anything of the specification.

**Page:** [architecture/workspaces.md](architecture/workspaces.md#related-repositories).

## Runtime: one image, several roles

`apps/server` builds into one container image, and the container command selects the role: `api`, `worker`, `migrate`, `check` or `purge`. `api` holds no state another replica needs; the worker runs the jobs of the queue.

**Page:** [architecture/runtime.md](architecture/runtime.md#runtime-one-image-several-roles), with what each role does, how it scales and the process contract.

## Request paths

How a request is answered: for a public repository, across every pack, for a pack from a directory of the deployment's own, for a browser, for a private repository with its sign-in and tokens, and for the page of an account.

**Page:** [architecture/requests.md](architecture/requests.md#request-paths).

## Data and storage

PostgreSQL is the only stateful dependency: the content index with full-text search, the permission cache, the file bodies by content hash, the vectors of the search by meaning where the extension is there, and the job queue.

**Page:** [architecture/data.md](architecture/data.md#data-and-storage), with the entities, how a commit is indexed, the usage statistics and how bodies are stored.

## Stack

Node.js 24 and TypeScript, pnpm workspaces with Turborepo, Hono, the MCP TypeScript SDK, Zod, PostgreSQL 18 with Drizzle and pg-boss, Vite and React for the pages, one Dockerfile.

**Page:** [architecture/stack.md](architecture/stack.md#stack), with the choice for each concern and the decision behind it.

## Configuration and secrets

Configuration comes from environment variables only, validated once at boot; every secret may be supplied as a file; nothing secret is baked into an image or committed.

**Page:** [architecture/runtime.md](architecture/runtime.md#configuration-and-secrets).

## Caching and cost posture

What a commit hash addresses never changes and is indexed once for everyone; a moving ref is looked up again after a short time; private responses are never stored; the git host's request quota is the scarce resource.

**Page:** [architecture/requests.md](architecture/requests.md#caching-and-cost-posture).

## Security model

Repository content, requests and webhook deliveries are untrusted, and nothing of a repository is executed. Permissions fail closed, an address serves only what is its repository's own, and tokens never leave the server.

**Page:** [architecture/security.md](architecture/security.md#security-model), with the limits per client, provenance, the content policy, operator content and the supply chain as well.

## Extension points

The business model is not in this codebase. Commercial and enterprise builds attach to the account as the tenant unit and to the `Entitlements`, `UsageSink`, `Embedder` and `Reranker` ports.

**Page:** [architecture/extension-points.md](architecture/extension-points.md#extension-points).

## Delivery

Trunk-based: CI on every push, `main` kept releasable, the image of each release and the npm packages published by the release workflow, and migrations that expand, then contract.

**Page:** [architecture/stack.md](architecture/stack.md#delivery).

## Observability

JSON logs to stdout, never content or tokens; metrics and tracing will attach through OpenTelemetry.

**Page:** [architecture/runtime.md](architecture/runtime.md#observability).
