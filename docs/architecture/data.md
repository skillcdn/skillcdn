# Architecture: data and storage

> A page of the [architecture](../architecture.md), whose index has the overview and names the other areas.
> It describes the system as it is built and is kept current in the change that makes it otherwise.

## Data and storage

PostgreSQL is the only stateful dependency and plays every stateful role:
content index with full-text search, permission cache, the store of file bodies, the vectors of the search by meaning where its `vector` extension is available, with how far each snapshot has been embedded, and the job queue, in a schema of its own ([ADR-0004](../adr/deploy.md), [ADR-0063](../adr/search.md), [ADR-0064](../adr/search.md), [ADR-0065](../adr/deploy.md)).
Conceptual entities (the actual schema is documented in [`packages/db/README.md`](../../packages/db/README.md)):

- **Account**: an organization or user on a git host.
  Everything tenant-scoped hangs off an account.
- **Repo**, **ref → commit** resolution, and **index entries** per `(repo, commit)`: canonical path, kind, front-matter, discoverability, readability, reference targets, search vector, blob hash, the digest and size of what the file is served as, and whether the skills extension lists a skill.
  Index entries for a commit are immutable.
  The reading-rule version invalidates indexes when interpretation changes.
- **User** (an account that signed in), its **git-host user token** (encrypted at rest), **sessions**, **OAuth clients, codes, grants and tokens** (every secret stored as a hash), and the **permission cache** `(user, repo) → boolean` with the time it was answered,
  the **repository tokens** people made for agents and the **pack tokens** an operator or an account of the installation made for the packs of the deployment's own directory, each with what it reaches, whether it reads or publishes and the account that made it (both stored as hashes;
  [ADR-0088](../adr/installation.md), [ADR-0173](../adr/installation.md), [ADR-0178](../adr/installation.md)), the **grants** of an account, which say where it reads or publishes, the **visibility** an owner or a pack of the directory was given, public or private,
  over the installation's default ([ADR-0180](../adr/installation.md)), and the **connection requests** of commands waiting for a person's approval, with what they ask to do (the secret as a hash, never a token; [ADR-0059](../adr/access.md), [ADR-0179](../adr/installation.md)).
- **What is kept of a client.**
  A session keeps what the browser said of itself when it signed in (its user agent and the client hints it sends unasked, cut), the git host it signed in through, and the address and the place it signed in from and was last seen at, the place being the country, region and city a trusted proxy names;
  it is kept while the session lives and, once it ended, as a past sign-in for `SESSION_HISTORY_DAYS` (90 by default, `0` for none), without the hash of its token and with how it ended.
  Only its person reads it ([ADR-0166](../adr/access.md)).
  A connection request keeps the address and the place it came from and its user agent until it is claimed, declined or removed after its fifteen minutes, for the person who is asked to approve it ([ADR-0167](../adr/access.md)).
- **What is kept of a call.**
  A tool is called with a `POST` to the address of the pack.
  The address is the path of the request; the name of the tool, its input (a query, the name of a skill, the path of a file) and the name and version the client app gives itself are in the body, and the headers carry the user agent and, where the pack asks for one, a token.
  The server asks the app for nothing more: it makes no request of its own to a client, so the conversation, the person's account with the app and their device stay where they are, and what a query holds of them is what the app wrote into it.
  Nothing stores the body, and no table holds an input.
  The access log, where it is on, writes the path of a request without its query string, beside the client's address and user agent: which pack was asked, and nothing of what was asked.
  What a call does leave in the database is counted, in the usage statistics below: the tool that was called, the app that called, and for a public repository alone the skill that was loaded and the file that was read, by its path; and where the call carried a token or a grant, the time that one was last used.
  A query stays in the memory of the process that answered it, as the key of two bounded caches that name no client: of its vector, where the search by meaning is on, among the last five hundred queries and for ten minutes; and of the answer to a search across the packs, for `SEARCH_CACHE_SECONDS`.
  Where the search by meaning is on, the query also leaves for the embedding server and, with the passages it is weighed against, for the reranker ([deploy](../../deploy/README.md#operating-a-public-deployment)).
  Of a call the log holds no query: a failure is written with the tool it happened in and the error, and may name the file or the skill that could not be read; the error of a statement that failed is written without the values the statement ran with ([runtime](runtime.md#observability)).
  What is asked outside a tool call does travel in a URL, in two places.
  The REST API takes its inputs in the query string of a `GET`, which the server's access log leaves out and which whatever stands in front of the deployment may log for itself.
  And the page of a search across the packs has its term in its path (`/search/<term>`, [ADR-0075](../adr/web.md)), so the access log writes that page as `/search/`, without the term, and whatever stands in front of the deployment may log the whole path for itself.
- **Publications**: the record of what was published to the deployment's own directory, a row per publish, restore, withdrawal and upload refused for what it held, with who (the operator, a token or an administrator's account, by the label it had then), from where, the commits before and after and what changed for agents;
  rows are added and, past their time, removed by the janitor, never changed ([ADR-0173](../adr/installation.md)).
  The trees themselves are not in the database: the pack in place, the versions kept before it and what was withdrawn are in the directory, the kept ones under its `.skillcdn/`, each beside a manifest that names every file by its SHA-256.
- **Snapshots** per `(repo, commit)`: how far the index of a commit has come, and the claim that decides which process builds it ([ADR-0007](../adr/indexing.md)).
- **The copy of the entries searched across the packs**: the findable entries of the snapshots the search across packs covers, with their search vectors, and which snapshots are copied as of which index, which the words of that search are counted and matched in instead of the entries of every commit kept;
  copied as an index the search covers is written, and by a pass of the worker every minute for the rest ([ADR-0104](../adr/search-across.md)).
- **Section vectors** per blob hash, model and version of the sectioning rules: the vector of the meaning of each section of a file body, with the section's heading path, offset and length and the hash of the text it was made from, shared by every commit, ref and fork that holds the same bytes and reached only through an index entry;
  a section of another body that says the same text is given the same vector without a call to the model ([ADR-0093](../adr/embedding.md));
  a skill has one more, its head, the vector of its name and description as one text, which a search by meaning compares as it compares a section ([ADR-0094](../adr/search.md)); the table exists only where the database has the `vector` extension ([ADR-0064](../adr/search.md)).
- **Part vectors** per blob hash, key and part: the mean of the vectors of every eight consecutive sections of a body, at half precision, which a search across the packs compares first to pick the parts whose sections it then compares; made in the database from the section vectors, by whatever writes those and by the worker's sweep, never by a model ([ADR-0092](../adr/search-across.md)).
- **Unfinished bodies** per blob hash and key: a body some of whose sections were given the vectors their texts had already when its commit was indexed, and the rest not yet embedded, which the worker still embeds ([ADR-0107](../adr/embedding.md)).
- **Snapshot embeddings** per snapshot and key: how far the worker has embedded a snapshot's sections, in bodies, sections, bytes and tokens, when it finished, which is what tells a served snapshot still to embed from one that is done, and when a bound last held it, which is what the sweep takes last;
  the row is there from the moment the embedding of a commit just indexed is queued, so that a search knows which snapshots are being embedded ([ADR-0126](../adr/search.md)); a rebuilt index drops them.
  Its bytes, over the snapshots of a repository, are what a bound per repository is held against.
  **Embedding usage** per account and day: the bytes, sections and tokens embedded, which a bound per account and day is held against.
  The bounds are the deployment's own, which it has with nothing set for the repositories its operator does not list, and those the `Entitlements` port names ([deploy](../../deploy/README.md#environment-contract), [ADR-0203](../adr/embedding.md)).
  **Jobs** of the queue, in the `pgboss` schema the `migrate` role installs: the slices of embedding, the indexing on request and ahead of requests, the hourly removal of the indexes nothing keeps, the copying of the entries searched across the packs, and the hourly sweep ([ADR-0064](../adr/search.md)).

Indexing first identifies declaration boundaries, then reads manifests and skills, discovers declared documents, and expands local Markdown references within bounded work;
it builds the search vector of every searchable entry with the word rules of the pack's language, and every store keeps that vector as it is, so that a pack is found by the same words in a deployment and in the command ([ADR-0063](../adr/search.md)).
Before the rounds it weighs, from the tree alone, fetching the bodies the store lacks in one archive against fetching them one by one, and takes the archive only when it is not much larger than what is needed, so that a pack that carries its originals is indexed without downloading them ([ADR-0077](../adr/serving.md));
a directory is read with the tree only where the reading rules read text, and every other file is read from disk when something asks for its bytes.
A failed manifest retains its boundary even when its body exceeds limits.
Valid skills may declare hidden roots; individual links never expose siblings.
Linked-only files are readable without becoming independent search results.
Applicable rules are computed by ancestry and delivered completely through `load_skill` pages, including ancestor rules above a sub-path mount.
These pages do not grant general reads outside the mount ([ADR-0022](../adr/serving.md)).
A third round fetches every file of the skills the skills extension may list, so that each has a SHA-256 digest, and computes the digest of the document each listed skill is served as ([ADR-0025](../adr/skills.md)).

**Usage statistics** are daily counters of what agents do, over MCP and over the REST API alike: a read through the API is a call of its route (`rest/<route>`), and its client's app is the product token the user agent begins with, `browser` for a browser.
Per public repository: connections, tool calls per tool, loads per skill, reads per file and distinct clients.
For the deployment as a whole: the same counts over every repository, public or not, which name no repository and no path, and distinct clients by the app they used.
A connection is a completed handshake, which only the earlier protocol revisions have: a client of the current revision adds to the other counts and nothing to this one, so the count falls as clients move to that revision, whatever their number.
A skill's document is a load of the skill whichever way it was read, by the tool, by the skills extension or as a file; any other file read is counted by its repository-root path, once per file rather than per page.
Each `api` process adds up what it sees and writes the totals every few seconds with an additive upsert, so replicas need no coordination and a request never waits for a write.
Distinct clients are told apart by a keyed hash of the client's address under the key of its UTC day, derived from a configured secret and never stored ([ADR-0010](../adr/access.md), [ADR-0027](../adr/access.md)); when the day is over the hashes become a count and are deleted, and the database alone can match nothing to an address.
So a count of distinct clients is a count of client addresses, written when its day is over: clients behind one address count once, a client whose address changes within the day counts again, and a request whose address is not known counts no client.
The app a client used is the name it gives itself in the protocol, in its handshake or in each request, or in its user agent over the REST API, kept as one short lower-case line, with a bound on how many different names a day takes before the rest count as `other`; it travels with the deployment's row of the client and becomes a count per app with the day.
The statistics store no address, user agent or other identifier, and a repository that is not public is never named in them.
The access log, which does record the client address and user agent of each request, is a separate log with its own switch ([deploy](../../deploy/README.md)).
The operator reads the statistics through the admin API ([deploy](../../deploy/README.md)); what to rank or recommend from them is for whoever consumes them.
They are not the `UsageSink` port, which carries metering events for whoever operates a deployment.

Identifiers are UUIDv7; timestamps are `timestamptz`.
File bodies are stored as bytes under their git blob hash, which deduplicates across commits, refs and forks, and means a new commit only fetches what changed; text is derived from the bytes, so that what is served is what was digested.
Only text is stored, and the files of the skills the skills extension lists: the bytes of a picture or an original are never fetched for a read when the file's name says what it is, and never kept when they are;
a read of such a file answers where the bytes are, at the git host or, for a pack of the deployment's own directory, at the deployment's own `raw` route, which sends the file from the disk as an attachment ([ADR-0077](../adr/serving.md)).
The blob-store port has a PostgreSQL implementation, which keeps the smallest install at one dependency; an implementation over S3-compatible storage, for bodies that do not belong in rows, is planned behind the same port ([ADR-0004](../adr/deploy.md)).
