# @skillcdn/server

The single deployable.
One build, one container image, several process roles ([ADR-0003](../../docs/adr/deploy.md)).

| Role | Command | Purpose | Status |
|---|---|---|---|
| `api` | `node dist/main.js api` | MCP over HTTP and the [REST API](../../docs/specs/rest.md), and, where it is configured, signing in, private repositories and the OAuth authorization server of the deployment's addresses ([permissions](../../docs/specs/permissions.md)). Where the deployment shares a secret with the git host's app, it also receives the host's events ([ADR-0038](../../docs/adr/access.md)). Stateless. | implemented |
| `migrate` | `node dist/main.js migrate` | Apply pending database migrations, then exit. | implemented |
| `check` | `node dist/main.js check [directory]` | Read a directory as the indexer reads a commit and print what an agent would get: for repository authors, before they push ([convention](../../docs/specs/skill-repo.md), "Checking a repository before pushing"). Needs no database and no git host; exits with `1` when index diagnostics are present or the directory holds no pack. The same code is the `skillcdn check` command of [`@skillcdn/cli`](../../packages/cli/README.md); the role stays for whoever has the image. From this checkout, for one of the fixture packs: `pnpm --filter @skillcdn/server run start check fixtures/.repositories/multi-skill`. | implemented |
| `purge` | `node dist/main.js purge /gh/owner/repo` | Remove what was indexed for a repository: its snapshots, their index entries, its cached refs and the file bodies nothing references any more ([ADR-0026](../../docs/adr/format.md)). Exits with `1` when the repository was never indexed. The same purge is `POST /admin/v1/purge/gh/owner/repo`. | implemented |
| `worker` | `node dist/main.js worker` | Run the jobs of the queue ([ADR-0064](../../docs/adr/search.md), [deploy](../../deploy/README.md#the-worker)): index a repository on request, embed the sections of indexed commits where an embedder is configured and the database keeps vectors, and sweep hourly for what is served and not yet embedded under the configured model. It indexes packs ahead of the requests for them, when the git host announces a push and when a ref's time is up ([ADR-0085](../../docs/adr/indexing.md)); `api` indexes on request as before, unless `INDEX_CONCURRENCY=0` leaves indexing to another process. | implemented |

## Running locally

```sh
docker compose -f deploy/compose.dev.yaml up -d    # PostgreSQL
cp .env.example .env                               # safe local defaults; add a GITHUB_TOKEN to raise the rate limit
pnpm build
pnpm --filter @skillcdn/server run start migrate
pnpm dev                                           # compiler in watch mode + api restarting on change
```

Then add `http://127.0.0.1:11188/gh/<owner>/<repo>` to an MCP client, or look at `src/api.int.test.ts` for a scripted session.

Signing in is off until it is configured, and nothing above needs it.
To try it locally, register a GitHub App of your own as [`deploy/README.md`](../../deploy/README.md#signing-in-and-private-repositories) describes, with `http://127.0.0.1:11188` as its homepage and `http://127.0.0.1:11188/auth/gh/callback` as its callback,
set its values, `AUTH_SECRET`, `PUBLIC_URL=http://127.0.0.1:11188` and `WEB_ROOT` (a build of the web UI, as [`.env.example`](../../.env.example) says) in `.env`.
The tests need none of it: they sign people in through a fixture.

To see the web UI on top of this server, run `pnpm dev:web:api` next to it ([`apps/web`](../web/README.md)).
Working on the UI alone needs none of this: `pnpm dev:web` runs it against fixtures, and `pnpm dev:web:live` against the hosted service.

### Without a container runtime

Docker is only the quickest way to get PostgreSQL.
Any PostgreSQL 18 works; the server and the tests take a connection string and nothing else.

```sh
winget install PostgreSQL.PostgreSQL.18            # Windows
brew install postgresql@18 && brew services start postgresql@18    # macOS
```

Create a role that may create databases (the integration tests make one per test file) and a database for development, then point `DATABASE_URL` in `.env` at it.
When your role or password differs from the defaults in `.env.example`, set `TEST_DATABASE_URL` in your shell as well, so that `pnpm check` finds the server.

```sql
create role skillcdn login createdb password 'choose-one';
create database skillcdn owner skillcdn;
```

## Layout

```
src/
  main.ts        role dispatch and exit codes; nothing else
  roles.ts       the list of roles
  config/        the only place that reads process.env; validates once at boot
  image-version.ts  what the server of an image says of itself, worked out when the image is built
                 (ADR-0134): the version the build names, else the version of the packages with the
                 commit of the checkout; print-image-version.ts is what the Dockerfile runs, and
                 nothing in a deployment does
  roles/         api.ts (composition root, HTTP server, shutdown), worker.ts (the queue's jobs until told
                 to stop), migrate.ts and purge.ts; the check role is main.ts handing a directory to
                 @skillcdn/indexer
  jobs/          the queues and their jobs (ADR-0064, ADR-0072, ADR-0073, ADR-0085, ADR-0086): what a job carries and in which order
                 the queue takes them, by the repository's rank (queues.ts), one slice of the embedding
                 of a snapshot (embed-snapshot.ts), the indexing of a repository on request
                 (index-repository.ts) and ahead of requests, a pass and a look per repository
                 (index-ahead.ts), the hourly removal of the indexes nothing keeps (prune.ts), the pass
                 that keeps the copy of the entries searched across the packs (hub-entries.ts, ADR-0104), the sweep that puts what waits in order, backfills the ranked
                 repositories and drops a replaced model (sweep.ts), what may be embedded under the scope and the
                 entitlements, and within which bounds of the deployment's and the port's (scope.ts, ADR-0203),
                 when the api queues an embedding (triggers.ts), what the operator
                 reads and asks of it through the admin API (reads.ts), and the worker wired to its
                 ports (worker.ts), which the role and the tests run alike
  auth/          signing in and what follows from it (ADR-0035, ADR-0036): secrets.ts (sealing, token
                 making and hashing), login.ts (the round trip to the git host), sessions.ts (a
                 session, what it keeps of its browser and place, and the past sign-ins, ADR-0166),
                 credentials.ts (the person's token of the host, encrypted, renewed, forgotten when
                 lost), permissions.ts (whether a person can see a repository, as the host says),
                 repo-tokens.ts (the tokens people make for agents with nobody to sign in,
                 ADR-0040), connections.ts (a command connecting with a code a person approves,
                 and where its request came from, ADR-0059, ADR-0167), pack-tokens.ts (the tokens an operator makes for the packs of the
                 deployment's own directory, ADR-0088), auto-connect.ts (what a person lets an
                 organization's members read through apps, as them, ADR-0153), and oauth/: the
                 authorization server, its clients (registered, or a metadata document fetched from
                 the public internet only), the rules for redirect URIs and the identity assertions
                 an issuer's keys verify (identity-assertions.ts)
  events/        what the git host says happened, applied to what is remembered (ADR-0038): refs
                 and names made due, answers forgotten, the index of a repository the app was taken
                 off removed
  janitor.ts     ends the sessions nobody used and removes what time has ended: past sign-ins, tokens, express setup's tokens, the
                 assertions remembered against replay, answers of the git host that nothing
                 believes any more, the events of the audit record past their days, the stored
                 bodies no index came to name (ADR-0139) and,
                 where packs are published, the rows of that record past their time and the
                 uploads a process left half-way
  audit/         the audit record (ADR-0170): the vocabulary of actions and the one helper that
                 writes an event, told who acted; http/audited.ts is how a route names its event
                 and how a group of routes is recorded
  limits/        what one client may make the process work for in a time (ADR-0165): the buckets
                 and their defaults, the counts kept in memory per bucket and client, and the
                 request they are counted for, which travels with the work it started
  owners/        the page of an account (ADR-0037): the host's public listing, kept for a while,
                 with the indexed repositories that hold skills first
  http/          Hono app: /healthz, /readyz, the route that turns a URL into a mount, the REST API,
                 the admin API, the uploads of the showcase at /media/<sha>, what every request gets
                 (id, client address, access log), and web.ts, which serves a build of the web UI from
                 its manifest (pages per language, files, sitemap, robots), and through the build's
                 render module the page of an address, the page of an account, the front page with
                 the operator's showcase,
                 the deployment's own pages at /terms and /privacy, and the words of the social
                 preview of an address, drawn at /social/<address>; the owner's picture as the
                 icon of an address's MCP server at /icon/<address>; the badge of an address for
                 a README at /badge/<address>; crawlers.ts tells a crawler or
                 a link preview by its User-Agent, whose look starts nothing, on the pages
                 (ADR-0074) and on the REST API (ADR-0144);
                 webhooks.ts receives the git host's deliveries at /webhooks/gh; auth.ts registers everything
                 people sign in with: /auth/*, /api/v1/me/*, the consent page's two questions, and
                 the OAuth endpoints with their metadata; browser-guard.ts says what a browser may
                 be used for (ADR-0177): the CORS of every route and the names the deployment
                 answers under, from what browser-rules.ts reads of the settings; security-txt.ts
                 is where a security report goes, as the settings say it and as the file of
                 RFC 9116 that /.well-known/security.txt answers
  operator/      the operator's lists, the landing showcase with its uploads, the pictures of
                 addresses, and the deployment's own pages (ADR-0026, ADR-0028, ADR-0029, ADR-0031);
                 entitlements.ts puts the blocked list in front of whatever else decides
  directory/     the packs of the deployment's own directory (ADR-0071): directory-host.ts reads
                 a working tree behind the git-host port, the hash of the tree as its commit;
                 pack-locks.ts is the lock a read of a pack and a swap of it share
  publish/       publishing to that directory (ADR-0173): store.ts lays out the server's corner
                 of it (staging, manifests, kept versions, what was withdrawn, the note of a swap)
                 and exchanges a tree by renames; publishing.ts takes an upload through the
                 archive reader and the reading rules, puts it in place, ends what is remembered
                 and keeps the record; reads.ts is what the operator's lists show. The routes are
                 http/packs.ts, which take a token made to publish and nothing else; putting a
                 version back and withdrawing are operations of http/admin.ts, behind the
                 operator's door; http/request-time.ts gives an upload a time of its own
  search/        the search across every pack (ADR-0070): hub.ts answers it, by words and by
                 meaning; cache.ts keeps its answers for a while and bounds how many run at once
  retrieval/     what `eval:search` runs: the questions of the evaluation sets asked of an index
                 in memory, and the report of what they found (fixtures/retrieval/README.md)
  social/        the social preview of an address (ADR-0032): the card drawn with a canvas from the
                 words the web build writes, the owner's picture fetched for it and for the icon,
                 and both kept
  mcp/           the MCP surface of @skillcdn/serve over the deployment's reader, with what the deployment
                 counts of its use as the hooks the package offers (ADR-0057)
  mounts/        address -> repository and commit, through the database first and the git host second;
                 reader.ts composes the Reader of @skillcdn/reader over the index the database keeps (ADR-0054)
  indexer/       coordinates who indexes a commit (ADR-0007); the index itself is built by @skillcdn/indexer;
                 capacity.ts is how much index the installation holds, and makes room for a commit
                 that has none (ADR-0199)
  stats/         daily usage counters per public repository and for the deployment as a whole, with distinct clients by app: added up in memory, written in batches
  adapters/      implementations of core ports that are not their own package (clock); host-pause.ts,
                 which asks the git host nothing with a credential it said is rate limited until the
                 time it named (ADR-0156); and meaning.ts, which wires the embedding and reranking
                 servers of the search by meaning from the configuration to the adapters of
                 @skillcdn/inference the same way in every role
  testing/       test support: a git host backed by fixtures/.repositories/, and the git host's side
                 of signing in for three made-up people (not compiled into dist)
```

Create directories when they get their first file.
Do not add empty scaffolding.

## A request, end to end

1. `http/app.ts` parses the URL path with `parseAddress` and answers `400` for a malformed address.
   One segment short of an address is the page of an account for a browser, rendered with what the git host shows everyone.
2. `MountService` resolves the repository and the commit.
   Facts come from the database while they are fresh, from the git host otherwise, and from a slightly stale row when the host cannot be asked.
   A request from nobody in particular is resolved as everyone sees the name.
   Someone signed in (a session for the pages and the REST API, an access token or a repository token for MCP and the REST API) is answered the same way while the repository is known to be public.
   Otherwise it looks at what the host last let that person read, then asks the git host as everyone, then as that person, and reads what they can see through the app's installation; nothing one caller leaves behind answers another.
   Missing and forbidden repositories are one `404`, and for an MCP request without a token one `401` challenge; a public address never asks for a credential and publishes nothing about signing in ([permissions](../../docs/specs/permissions.md)).
3. Indexing of that commit starts in the background if nobody has done it ([ADR-0007](../../docs/adr/indexing.md)), or if what exists was built under older reading rules (`INDEX_VERSION` in `@skillcdn/indexer`); a crawler's look at a page starts nothing, and is shown what is indexed already ([ADR-0074](../../docs/adr/indexing.md)).
   The indexer lists the tree, asks the blob store which bodies it lacks, and fetches those: through one archive download when there are several, per file otherwise.
   A body from the archive counts only when it hashes to what the tree says.
4. The `Reader` of `@skillcdn/reader` answers from the index ([ADR-0054](../../docs/adr/packages.md)): what is there, one skill with the files it declares as needed on every run, one file, a search with a skill's files folded under the skill, and the manifests that could not be read.
   Where the deployment has an embedder and the database keeps vectors, a search also embeds its query, with recent queries' vectors remembered in the process, and fuses the sections nearest in meaning with the words' results, reranked where a reranker is configured ([ADR-0064](../../docs/adr/search.md)).
   The MCP tools and the REST routes of `@skillcdn/serve` render its answers, as text for a model and as JSON ([ADR-0057](../../docs/adr/packages.md)); the REST API never waits for the index.
5. The MCP handler builds a server for this one request, bound to the mount the route resolved for whoever the request is for ([ADR-0006](../../docs/adr/serving.md)); the access token stops at the route.
   `browse_repo`, `search_repo`, `load_skill` and the methods of the skills extension wait for the index within a budget; `read_repo_file` returns indexing until publication policy is known.
   Optional README introductions guide discovery, while complete skill and file text is paged to fit the MCP response budget ([tools](../../docs/specs/tools.md)).

## Process contract

- Exit codes: `64` for a usage error, `78` for invalid configuration, `70` for an internal failure.
- `GET /healthz` is liveness.
  `GET /readyz` is readiness: database reachable, schema at least at the version this build ships, and not shutting down.
- `SIGTERM` or `SIGINT`: readiness fails, the listener stops accepting, requests in flight finish, unfinished indexing is handed back to the database, and the process exits within `SHUTDOWN_GRACE_SECONDS`.
- All configuration comes from the environment; see [`.env.example`](../../.env.example) and [`deploy/README.md`](../../deploy/README.md).

## Tests

- Unit tests next to the code.
- `src/api.int.test.ts` runs the real app against real PostgreSQL with the MCP client SDK and a git host backed by [`fixtures/.repositories/`](fixtures/.repositories/).
  It covers both protocol eras, sub-path mounts, hostile repositories, the indexing budget and the error surface.
  It needs the compose database, like the `db` integration tests.
- `src/rest.int.test.ts` does the same for the REST API and parses every response with the schemas in `@skillcdn/core`, which are what the web UI parses with.
- `src/roles/check.test.ts` runs the `check` role over the fixtures.
  The reading rules and what a working tree has that a git tree does not are tested in [`packages/indexer`](../../packages/indexer/README.md), next to that code.
- `src/web.int.test.ts` and `src/http/web.test.ts` cover serving a web build:
  language variants, the public origin, caching, the content security policy, the sitemap with the featured and the vouched-for repositories and the pages of their accounts, the front page and `llms.txt` rendered with the operator's showcase,
  a page of the documentation answered as its Markdown where the request prefers that, the page of an account rendered with its data, and an address answering a browser with a rendered page and everyone else with MCP.
  They use a small fake build with a fake render module (`src/testing/web-build.ts`), not `apps/web`.
- `src/auth.int.test.ts` covers signing in and what a person then sees: the round trip, sessions, a private repository on the pages, over REST and over MCP for those the host lets see it and the same not-found for everyone else, the permission cache and its end, a lost credential, and the account routes.
  `src/oauth.int.test.ts` covers the authorization server: discovery, both kinds of client, the consent, codes, tokens bound to one address, rotation and reuse, revocation, the challenge, and a whole authorization driven by the MCP client SDK that ends with a tool call on a private repository.
  `src/owners.int.test.ts` covers the page of an account: no indexing on listing, indexed repositories first and once, nothing private, blocked or no longer public.
- `src/admin.int.test.ts` covers the admin API: the operator's lists, the showcase entries and the uploads they are made of (stored by hash, served immutably in byte ranges), the takedown, and the search by meaning: how it stands, where the embedding went and what it took, a repository designated for indexing, and vectors imported against the stored bodies and the model in use.
- `src/tokens.int.test.ts` covers the tokens people make for agents: made on the deployment's own pages, for a repository the person can open, with or without an end; an agent reads every address of that repository with one, nothing else, and loses it when it ends or its maker does.
  `src/connect.int.test.ts` covers a command connecting with a code a person approves (ADR-0059).
  `src/webhooks.int.test.ts` covers the receiver of the git host's events: what is refused unsigned, and what a delivery ends.
- `src/skills-extension.int.test.ts` covers what a host that implements the MCP skills extension gets (ADR-0024, ADR-0025).
  `src/mcp-discovery.int.test.ts` and `src/repository-layout.int.test.ts` cover discovery and loading over MCP: README introductions, hidden copies, exclusions, publication decisions before cold reads, paged results under the response budget, ancestor rules through whole-repository and nested mounts, shared pages, cursors bound to their request, and what a failed policy manifest withholds.
- `src/hybrid-search.int.test.ts` covers the search by words and by meaning over the document pack, with an embedder and a reranker in the process: a question in other words than the handbook's found by meaning with its section, the fusion of the two lists, the reranking of the first results, each layer left out when it does not answer, and the line and the field that say how a result was ranked;
  and the search across the packs with both: the comparison by meaning asked once the words have answered and rested once it ran out of its time, and the answer by meaning alone, kept by no cache, when the words ran out of theirs;
  and a search while a commit just pushed waits to be embedded (ADR-0126): a skill under a new name first for its name, in its pack and across the packs, until the worker has embedded it.
- `src/worker.int.test.ts` covers the worker against the fixture host and an embedder in the process:
  a repository indexed on request and then embedded ahead of the rest, every section of a snapshot embedded once in slices that take turns on the queue, a slice tried again after the embedder failed, the sweep that backfills what is served and drops a replaced model's vectors once nothing is left,
  the api queueing the commits it indexes and the snapshots a search asks for, and what is not embedded: a repository out of the scope, one the entitlements refuse, the documents a manifest keeps to the words, and what lies past the bounds per repository and per account and day, the port's and the deployment's own (ADR-0203), with the usage events of what was.
  `src/embedding-bounds.int.test.ts` covers what a bound holds over the sweeps after it: tried again in its turn, behind everything that can be embedded, with a replaced model's vectors dropped all the same; and what a slice that fails counts against a bound.
- `src/index-ahead.int.test.ts` covers the worker indexing ahead of requests (ADR-0085), on a clock the tests move:
  a push the host announced looked at first and indexed without a request, a ref looked at again when its time is up for the repositories the scope names, a commit sent back for a rebuild, a repository that is no pack left to requests, a ref the host no longer has forgotten, the packs of the directory found on disk, a host that gives no answer left alone, and a look run from the real queue.
- `src/pack-tokens.int.test.ts` covers a deployment that reads the packs of its directory with a token only (ADR-0088): one answer for a pack and for a name that is nothing to a request that presents nothing, over REST, over MCP and on the pages;
  a token for one pack and for every pack, made, listed and removed through the admin API; a token ending at its time; nothing that lists what everyone is served naming such a pack; and the worker indexing the directory all the same.
- `src/publishing.int.test.ts` covers publishing to the directory (ADR-0173):
  a pack published and read over REST and MCP, a second publish served from the next request on, an upload that changes nothing, the refusals that leave everything as it was, what an answer says changed for agents, one answer for a request without the right whether or not the pack exists, the operator's token among what is refused there, a token's reach, the routes absent where publishing is off,
  one publish of a pack at a time, what one address may ask of the routes before its credential is looked at and the `429` past it, the versions kept and pruned, the archive, restore and withdraw at the admin API alone, on its own listener where it has one,
  with the events they leave in the audit record, a pack placed by hand published over, a pack listed from its publish on to every token that reads it and to everyone where everyone reads, and no more once withdrawn, on a deployment without a git host, and the operator's lists.
  The corner of the directory and the exchange are covered in `src/publish/store.test.ts`, what a reader sees during one in `src/directory/directory-host.publish.test.ts`.
- `src/retention.int.test.ts` covers which indexes are kept (ADR-0086, ADR-0145):
  the commit a ref of a pack points at and the one before it whatever their age, the commit a ref of any other repository points at only while it is read, the operator's list making a pack of one,
  a commit a ref moved on from and a pinned commit while they are read, the bodies nothing names any more removed with them, an index being built left alone, a pass that ends when its time is up or the worker stops (ADR-0139), and a read noted at most once in a time.
  How an index is removed, a batch of entries at a time, with what a pass that fails or is bounded leaves, is covered in `packages/db` (`src/retention.int.test.ts`).
- `src/index-bounds.int.test.ts` and `src/index-room.int.test.ts` cover how much index a deployment keeps (ADR-0199), each test on a database of its own, since every fixture repository is of one account.
  The first covers what is kept and what an installation that is full answers:
  the last read of a repository's commits no ref points at kept however many are asked for in a row, a ref's commit never removed, the same across the repositories of an account, a commit that went indexed again when asked for, a commit whose files went while it was indexed, a read that meets the removal of its index, a backlog removed a few at a time;
  and an installation where nothing it holds may go giving a commit that has no index none over REST and MCP, serving and rebuilding what it holds, a moving ref answering from the commit before, what the log and the admin API say, room again once indexes have gone, and a look ahead leaving the repository alone.
  The second covers how one that is full makes room: by what nobody read for the longest, for every new commit also while all it holds is read again within the hour, never by what a listed ref answers from, with what went indexed again when asked for and not by the worker before;
  and commits let in meanwhile up to a share past the bound, two processes that find it full at once or the same index, and a process that stops.
  Which indexes the bounds count is covered in `packages/db` (`src/retention.int.test.ts`), and which go to make room, in which order and with what (`src/room.int.test.ts`).
- `src/memory-index.int.test.ts` holds the reader over an index in memory and over the index the database keeps to the same answers from the same fixture (ADR-0053, ADR-0054).
  `src/stats.int.test.ts` covers the usage statistics: what an MCP session and REST reads count, distinct clients by keyed hash folded when the day is over, the names of client apps, and writes that pile up or fail.
- The rest, each named for what it covers: `src/directory-packs.int.test.ts` (a deployment with a directory of packs), `src/pack-visibility.int.test.ts` (a pack, an owner and the installation made public or private, ADR-0180:
  a private pack and a name that is nothing answered alike wherever a pack is named, read by an administrator, a member's grant and a token, and a setting that holds from the next request), `src/pack-listing.int.test.ts` (the listing of those packs for whoever may read them, by a token of one pack, of an owner or of the directory, the browse page as the front page and the page of an owner,
  ADR-0168), `src/no-git-host.int.test.ts` (a deployment without a git host, whose fixture host is asked nothing), `src/hub.int.test.ts` and `src/hub-entries.int.test.ts` (the search across every pack, and the copy of the entries it reads), `src/index-now.int.test.ts` (what a person may ask of a repository's index),
  `src/rest-crawlers.int.test.ts` (what the REST API answers a request that names itself a crawler, ADR-0144), `src/serving.int.test.ts` (a moving ref whose newest commit is not ready) and `src/worker-rollout.int.test.ts` (a worker beside one of the build before).
  The evaluation of the search, `src/retrieval.test.ts`, `src/retrieval.int.test.ts` and `src/specification.test.ts`, is described with [its fixtures](fixtures/retrieval/README.md).
- `src/rate-limits.int.test.ts` covers the limits per client (ADR-0165) through the whole server:
  a bucket taken so many times from one address and again when its time is over, an IPv6 `/64` and a client behind a trusted proxy, the people behind one address counted apart, a name nothing is known of refused before the git host is asked and the same for a private repository, an indexing and a search refused over REST, by a tool and by a page, the defaults, and the limits turned off.
  `src/limits/limits.test.ts` covers the counting and the setting by themselves.
- `src/operator-door.int.test.ts` covers where the admin API answers (ADR-0169): with a port of its own, the listener everyone reaches answers `/admin/v1` as any path that is nothing, with the operator's token and without, and the operator's listener answers the admin API and nothing else;
  requests without the token counted for their address and refused past the count, the right token with them, until the time is over; the warning they leave, without what was presented; and the role opening both listeners and closing them.
- `src/admin-audit.int.test.ts` covers the audit record (ADR-0170): one event for each request to the admin API that changes something, with the action, the target, the outcome and no secret, and none for a read; the requests the operator's door refused, while it counts them;
  the record read newest first, a page after another, by action and by time, and changed by no route; the operations under another prefix recorded as whoever that authorization found; and how long an event is kept.
  `src/http/audited.test.ts` covers how a group of routes is recorded by itself.
- `src/testing/harness.ts` wires the app for all of them.
  A request is from nowhere, and limited by nothing, unless a test gives it a `peer`.
  Every test file has a database of its own; tests inside a file share it.

## Rules

The rules for changing this workspace are in [`AGENTS.md`](AGENTS.md), and the gotchas learned in it in [`gotchas.md`](gotchas.md).
