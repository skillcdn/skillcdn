# Architecture: the runtime

> A page of the [architecture](../architecture.md), whose index has the overview and names the other areas. It describes the system as it is built and is kept current in the change that makes it otherwise.

## Runtime: one image, several roles

`apps/server` builds into a single container image. The container command selects the role:

| Role | What it does | Scaling |
|---|---|---|
| `api` | Serves HTTP: one listener for everyone and, with `ADMIN_PORT`, a second that answers the admin API and nothing else ([ADR-0169](../adr/0169-the-admin-api-answers-on-a-port-of-its-own-and-the-bundle-publishes-the-server-to-the-network-and-that-port-to-the-host-alone.md)). Holds no state another replica needs. | Any number of replicas. |
| `worker` | Runs the jobs of the queue ([ADR-0064](../adr/0064-meaning-search-runs-on-pgvector-and-pg-boss-behind-an-embedder-port.md)): indexes a repository on request, embeds the sections of indexed commits where an embedder is configured and the database keeps vectors, the packs by rank and the rest when a search asks ([ADR-0072](../adr/0072-the-worker-embeds-the-packs-first-and-the-rest-when-asked.md)), and sweeps at start, in its own process, and hourly for what is served and not yet embedded under the configured model, giving what waits the priority of its rank first ([ADR-0073](../adr/0073-a-sweep-puts-the-waiting-embedding-in-order-and-a-worker-sweeps-first-in-its-own-process.md)) and dropping a replaced model's vectors once nothing is left. It indexes packs ahead of the requests for them: a pass every minute queues the repositories with a ref the git host announced a push for, a ref whose time is up, or a commit without an index under the rules in force, and a job per repository asks the host and indexes ([ADR-0085](../adr/0085-the-worker-indexes-a-pack-ahead-of-the-requests-for-it.md)); `api` indexes on request as before. And hourly it removes the indexes nothing keeps: those of commits no ref of a pack points at or pointed at last, once nobody has read them for the configured time ([ADR-0086](../adr/0086-an-index-is-kept-while-a-ref-points-at-its-commit-or-it-was-read-lately.md)); a ref of a repository that is no pack keeps nothing, so that what a deployment stores for good is its packs ([ADR-0145](../adr/0145-a-ref-keeps-the-index-of-its-commit-for-a-pack-alone.md)), each in a transaction of its own and its entries a batch at a time, for a bounded time a pass ([ADR-0139](../adr/0139-an-index-nothing-keeps-is-removed-in-a-transaction-of-its-own-a-batch-of-entries-at-a-time.md)). Every minute it also brings the copy of the entries the search across packs reads up to date ([ADR-0104](../adr/0104-the-words-of-a-search-across-the-packs-are-counted-and-matched-in-a-copy-of-the-entries-it-searches.md)). | One is enough; several share the queue. A stopped worker hands its running jobs back. |
| `migrate` | Applies pending migrations, then exits. | Run once, before a new version rolls out. |
| `check` | Reads a directory as the indexer reads a commit and prints what an agent would get; for repository authors, before they push ([ADR-0020](../adr/0020-a-check-role-reads-a-working-tree-with-the-indexer.md)). Needs no database and no git host. The same code is the `skillcdn check` command of `packages/cli`, for authors without the image. | Runs on an author's machine or in a repository's CI, then exits. |
| `purge` | Removes what was indexed for one repository, then exits ([ADR-0026](../adr/0026-serving-follows-the-license-and-the-operators-lists.md)). The same purge is a route of the admin API. | Runs from an operator's shell when content must go. |

Process contract: `GET /healthz` reports liveness, `GET /readyz` reports readiness (database reachable, schema at the expected version), both on the listener everyone reaches. On `SIGTERM` the process stops accepting work, drains what is in flight, hands unfinished indexing back to the database and exits within the grace period.

## Configuration and secrets

- Configuration comes from environment variables only, parsed and validated once at boot in `apps/server/src/config/`. Invalid configuration stops the process with a clear message.
- Every secret `NAME` may also be supplied as `NAME_FILE`, so container secret mounts work.
- A deployment without a git host (`GIT_HOSTS=none`) constructs no connection to one in any role: what would ask a host has nothing to ask with, and an address of one is a name that is nothing ([ADR-0168](../adr/0168-a-deployment-may-have-no-git-host-and-its-front-page-is-its-landing-or-its-browse-page.md)). Settings that contradict it stop the process at boot.
- Nothing secret is baked into an image, passed as a build argument or committed. Hosted deployments inject values from the platform's secret store at runtime.
- [`.env.example`](../../.env.example) is the contract and is updated with the code.

## Observability

JSON logs to stdout: every line carries the role, the lines of a request its request id, and the lines of indexing and of a tool call the repository, the commit and the account id; never content or tokens. An error is written with its message and stack and those of its causes. The error of a database statement that failed carries the values the statement ran with, which may be the words of a search, a path or the text of a file: the log holds the statement and what the database said of it, without them. Metrics and tracing will attach through OpenTelemetry. Nothing vendor-specific lives in the code.
