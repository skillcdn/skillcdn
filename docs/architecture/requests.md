# Architecture: request paths

> A page of the [architecture](../architecture.md), whose index has the overview and names the other areas.
> It describes the system as it is built and is kept current in the change that makes it otherwise.

## Request paths

**Public repo.**
Parse the address (`core`), resolve the repository and ref to a commit, and answer from the shared index for that `(repo, commit)`.
An unknown repository or ref is a `404` at connect time.
The first request starts indexing; `browse_repo`, `search_repo`, `load_skill` and the skills extension's methods wait within a budget, while `read_repo_file` returns the indexing state until the publication policy is known ([tools](../specs/tools.md), [ADR-0023](../adr/serving.md)).
All content paths stay relative to the repository root.
A sub-path mount clips the served set; it does not redefine identity or recompute reference reachability.

**Across every pack.**
The root of the deployment is an MCP server with one tool, `search_packs`, and `GET /api/v1/search` answers the same as data ([ADR-0070](../adr/search-across.md)):
the words of a query, weighed by their rarity across every public pack with an index, matched over all their entries at once through the one full-text index, fused, where the deployment searches by meaning, with the sections nearest in meaning among the parts of their documents nearest in meaning,
a part being a few consecutive sections with the mean of their vectors ([ADR-0092](../adr/search-across.md)), every statement under a timeout of its own; a result names the pack it is in, and the agent connects there.
The timeout (`HUB_SEARCH_TIMEOUT_MS`) is one statement's, not the search's: the count of the words, their match and the comparison by meaning run one after another, each under it, so a search may wait about three times the limit on the database before it answers, with `503 search.timeout` or otherwise ([ADR-0091](../adr/search-across.md)).
The packs searched are read once in a while, not per search, and a repository keeps out of it with its root manifest.
Nothing is counted for a pack found this way until it is connected to.

**Pack from a directory.**
A deployment configured with a directory of packs serves `/local/<owner>/<name>` from the directory `<owner>/<name>` under it ([ADR-0071](../adr/installation.md)): an adapter of the git-host port reads the working tree with the reading rules, as the command does, and one git host answers for `gh` and the other for `local` by the host key of the address.
The hash of the tree is the commit, so everything after the port, the mount, the index, the snapshots, the tools, the pages and the search across packs, is the same code; a changed file is a new commit, seen when the ref's time is up or on an index-now, served after it is indexed while the one before answers.

**Publishing a pack to the directory.**
Where the deployment takes it (`PACKS_PUBLISH=on`, [ADR-0173](../adr/installation.md)), `PUT /api/v1/packs/local/<owner>/<name>` receives a finished pack as one tar archive.
The credential is decided first, a pack token that may publish within its reach, and whose maker, where an account made it, may publish there now, and nothing else, before anything of the pack is looked up.
The body streams through the archive reader of `@skillcdn/indexer` into a staging directory in the server's own corner of the directory, `.skillcdn/`, counted against the limits as it arrives; the reading rules then read the staged tree as `skillcdn check` reads a directory, and any diagnostic refuses the upload with nothing changed.
A tree that passes is put in place by two renames, the tree before becoming a kept version, under a lock per pack that the directory adapter's reads of that pack take too, and a note on disk that a reader of another process waits for.
The publish then ends what the process and the database remember of the pack's name and ref, resolves the address anew and starts the indexing of the new commit; the commit before answers until it is ready.
The answer names the new commit and what changed for the agents that read the pack, the rule files, skills and scripts, and a row of the record of publications keeps the same.
Reading a pack back and its archive are routes under the same path.
Putting a kept version back and withdrawing a pack are the operator's, at the admin API, and an administrator's under `/api/v1/manage`, through the same service and under the same lock; the record names who.

**A browser.**
When the deployment serves the web UI, a `GET` or a `HEAD` whose `Accept` names neither `application/json` nor `text/event-stream` is answered with a page:
a prerendered one for the static routes, in the language the `lang` parameter names, else the one the request's `Accept-Language` asks for ([ADR-0009](../adr/web.md), [ADR-0021](../adr/web.md)), and for an address a page rendered on the spot by the build's render module with what the address serves, the same answers the REST API gives ([ADR-0011](../adr/web.md), [specs/rest.md](../specs/rest.md)).
Serving the page of an address to a person resolves it and starts indexing, like the API; to a crawler or a link preview, known by its User-Agent, it is drawn from what is indexed already and starts nothing, and a repository the deployment has not read is not asked of the git host ([ADR-0074](../adr/indexing.md));
the REST API answers a request that names itself a crawler the same way, since a crawler that runs the page's script asks it too ([ADR-0144](../adr/indexing.md)).
The server reads the build's manifest and knows nothing else about the UI.

The front page is the landing, or the browse page where the deployment shows no landing (`LANDING_SECTIONS=none`, and every deployment without a git host): `/` is then rendered on the spot with the featured list and the first page of the packs of the deployment's own directory that the request may read, and `/start` and `/explore` lead there.
`/local/<owner>` is the page of an owner of such packs, `404` where the request may read none of them ([ADR-0168](../adr/installation.md)).
The page of a search across the packs is `/search/<term>`, the term as one path segment written one way, trimmed and with its whitespace collapsed; `/search?q=<text>` and any other spelling of a term are answered with a redirect to that page, and `/search` alone is the page of the box ([ADR-0075](../adr/web.md)).
The server writes what the pages depend on into the head of every page, the sections of the landing, whether there is a git host and how the directory's packs are read, and the pages render from that alone.

**Private repo.**
An owner installs the GitHub App on selected repos (contents and metadata, read-only).
A person signs in through the app, in the browser or from their MCP client, and either way from the deployment's own pages, which say what they continue with and agree to ([ADR-0041](../adr/access.md), [ADR-0043](../adr/access.md)):
the deployment is its own OAuth authorization server, hands off to the git host's login, keeps the resulting user token server-side and encrypted, and issues its own token to the agent, good at one address ([ADR-0035](../adr/access.md), [ADR-0036](../adr/access.md)).
A request from nobody in particular is resolved as everyone sees the name.
A person's request for a repository known to be public is answered as anyone's is.
For anything else it looks first at what the host last let that person read, then asks the git host as everyone, and then, as the person, whether they can see the repository; a yes is cached for a short time.
Nothing one caller's request leaves behind answers another's, so a private repository in use and a name that is nothing cost a stranger the same.
Content is read and indexed with the installation token, never the person's.
An MCP request without a token for anything that is not public gets a challenge that says where to ask for access, the same for a private repository and for a name that is nothing.
A public address never asks and publishes nothing about signing in, so a client finds no authorization there however it looks for it.
[specs/permissions.md](../specs/permissions.md) is the contract.
Where the deployment receives the git host's events, a push, a change of visibility, a removed installation and a change of who can see a repository end what is remembered at once; an event ends and never establishes, so the host is asked again ([ADR-0038](../adr/access.md)).
An agent that has nobody to sign in is given a **repository token** by a person who can open the repository: good for that one repository, read-only, revocable, with an end or without one ([ADR-0060](../adr/access.md)), and reading as its maker, so the git host still decides what it opens ([ADR-0040](../adr/access.md)).

**The page of an account.**
One segment short of an address, `/gh/<owner>`, answers a browser with the account's public repositories as the git host lists them, the ones already indexed with skills first.
Listing indexes nothing and shows only what the host still shows everyone.
The page is rendered on the server and open to search engines, like the page of an address ([ADR-0037](../adr/web.md)).

Details and open questions live in [specs/](../specs/).

## Caching and cost posture

Infrastructure-level caching, DNS, TLS and edge configuration are outside this repository.
The application's part:

- **Immutable by construction.**
  Anything addressed by a commit hash never changes: index once per `(repo, commit)` and share it across all users.
  A ready answer of a public address pinned to a commit may be kept by a cache for a day, and no longer, since what a deployment serves of a commit can still change with the operator's lists, the reading rules and the repository's visibility; every other read of an address is `Cache-Control: no-store` ([specs/rest.md](../specs/rest.md)).
  Revalidating a moving ref with its commit hash as the `ETag` is planned.
- **Moving refs** (branches, tags, the default branch) are looked up again after a short time (`REF_TTL_SECONDS`), or at once where the git host's events arrive ([ADR-0038](../adr/access.md)).
  A ref name or a pinned commit the host says is nothing is answered so for the same time without asking it again, until such an event ([ADR-0155](../adr/indexing.md)).
- **Private responses** are always `Cache-Control: private, no-store`, and MCP results of a repository that is not public say `cacheScope: "private"`.
- **Be cheap toward the git host.**
  Conditional requests; one tree listing per commit; bodies fetched by content hash, so a new commit only costs what changed; one archive download instead of many per-file calls where the archive is not much larger than what is needed; webhooks instead of polling; a credential the host says is rate limited is asked nothing more by the process until the time the host named (ADR-0156).
  The host's request quota is the scarce resource, not bandwidth.
- **Bound the work per client.**
  A first look at a name, the start of an indexing and a search that asks a model are counted per client in each process, and refused past a count ([security](security.md#security-model), [ADR-0165](../adr/deploy.md)); the reads of what is indexed are left to whatever is in front.
- **Bound the work per repo.**
  Text formats only, with caps on file count and size.
  Caps are configuration with safe defaults.
- **Stay small.**
  Stateless `api` runs on small arm64 instances and scales horizontally; one PostgreSQL covers search, cache and bodies.
- The server honors forwarding headers only from a configured trusted proxy.
