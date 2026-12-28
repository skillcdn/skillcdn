# Spec: REST API

- Status: **Beta.**
  Version 1 serves the web UI, the `skillcdn` command and any program that reads a pack; its routes, parameters, fields and error codes are kept from one release to the next ([what a release keeps](stability.md#the-rest-api)).
- Response schemas live in `packages/core`, the routes of an address in `packages/serve` and the client in `packages/client` ([ADR-0056](../adr/packages.md), [ADR-0057](../adr/packages.md)); `apps/server` composes them with the deployment's own routes.

The API shows a person what an agent gets from an address, and gives a program the same ([serving an agent from a program](#serving-an-agent-from-a-program)).
Without a credential it is anonymous, read-only and limited to public repositories; the one thing written through it is a pack of the deployment's own directory, where the deployment takes them ([publishing](#publishing-to-the-directory));
on a deployment where people sign in, a request that carries the session cookie of the deployment's own pages, or a token of this deployment ([authorization](#authorization)), is answered for that person, private repositories they can see included ([permissions](permissions.md)), and a few routes under [People](#people) belong to whoever is signed in.
It shares the index, canonical paths and reading rules of the [tools](tools.md).
[ADR-0022](../adr/serving.md) changed the path and skill contracts of v1 before the beta, and [ADR-0024](../adr/skills.md) records the last such replacement; from its surface on, changes are additions, and what is taken away goes as [what a release keeps](stability.md#changing-something-covered) says.

## Conventions

- Base path `/api/v1`; UTF-8 JSON.
- `<address>` follows the [address spec](address.md), for example `/api/v1/mounts/gh/acme/library@v2/marketing`.
  Address percent-escapes are parsed from the raw path.
- Every content path is an actual repository-root path, including on sub-path connections.
  A skill's `path` ends in `SKILL.md`; its `directory` is the containing folder.
  Names do not identify skills.
  A `path` that may name a folder, that of `browse`, `find`, `files`, `rows` and `code`, may end with the one slash a folder is written with, `marketing/`, and is read as the path without it; nothing else of a path is repaired, and the path of an address takes no closing slash ([ADR-0148](../adr/serving.md)).
- Ordinary reads and listings remain inside the mount.
  Applicable ancestor rules may arrive through skill-context continuation without permitting arbitrary reads above the mount.
- Responses use `cache-control: no-store`, except a ready answer of a public address pinned to a full commit hash, which says `public, max-age=86400`:
  the commit never changes, but what the deployment serves of it can, when the operator's lists change, when the reading rules change or when the repository stops being public, so a cache keeps it a day, the bound the skills extension gives such an address as `ttlMs` ([tools](tools.md#the-skills-extension)), and no longer.
  An error, an answer given while the commit is being indexed, a moving ref and a private read stay `no-store`, the last because a shared cache would answer it without the permission check;
  so does the answer of a search that the meaning did not reach, or that was given while the index was still being embedded, since the same search a moment later may answer in full ([ADR-0096](../adr/search-across.md)).
- A deployment limits, per client, the requests that make it work ([limits per client](#limits-per-client)); limiting every other request per client is the job of whatever sits in front of the server, as for MCP.
- CORS is the deployment's to say ([ADR-0177](../adr/installation.md)).
  A deployment with a git host allows `*` without credentials unless its operator says otherwise, answers `OPTIONS`, allows the `authorization` request header, and exposes `x-request-id`, `retry-after` and `www-authenticate`.
  Without credentials means another origin's page never sends the session cookie: only the deployment's own pages read what is a person's through it; a page elsewhere presents a token ([authorization](#authorization)).
  A deployment without a git host (`GIT_HOSTS=none`) sends no CORS header unless told to, so that no page of another origin reads it through a browser on its network.
  Either can list origins (`CORS_ORIGINS`): a page of a listed origin is then answered with its own origin in `access-control-allow-origin` and `vary: origin`, and any other page with no CORS header, to its preflight neither, which is answered `204`.
- A deployment that keeps to its names, one without a git host and one told its names (`ALLOWED_HOSTS`), answers a request only when the host it is addressed to is `localhost`, an IP address or a name of its own, and any other with `421` before anything is read:
  as `request.misdirected` for a request that accepts JSON, as text otherwise, saying the name asked for and what its operator sets ([deploy](../../deploy/README.md#an-installation-without-a-git-host)).
  `/healthz` and `/readyz` are answered under any name.
  The `skillcdn` command's HTTP server sends no CORS headers: what it serves is one machine's own, and it answers only a request addressed to `localhost`, an IP address or a name of its own, the host it listens on, a name it was given or, beyond the loopback, the machine's, and none that a page of another origin sent ([serving a directory](../../packages/cli/README.md#serving-a-directory)).
- Every response carries `x-content-type-options: nosniff`: a browser reads it as the type it says and as nothing else, so that a table sent as CSV, whose cells a repository wrote, is never taken for a script.
- Errors have `{ "error": { "code": "...", "message": "..." } }`.
  Every code a route answers is one of `REST_ERROR_CODES`, which `@skillcdn/core/rest` exports.

| Status | `code` | When |
|---|---|---|
| 400 | `address.*` | The address does not parse. |
| 400 | `request.invalid` | A query parameter or cursor is invalid, or its snapshot or request no longer matches: restart pagination. A parameter whose value is not percent-encoded from UTF-8 is refused so too, by name, so that a query sent in a legacy code page is not answered with nothing. |
| 404 | `mount.repo_not_found` | The repository does not exist, or the caller may not see it; these are indistinguishable. So is an address of a git host on a deployment that has none (`GIT_HOSTS=none`, [ADR-0168](../adr/installation.md)), which is answered before anything is asked. |
| 404 | `mount.ref_not_found` | The ref does not exist in the repository. |
| 403 | `mount.not_allowed` | The deployment does not serve this repository. |
| 403 | `mount.not_read` | The request names itself a crawler and presents nothing, and the deployment holds no index to answer it from ([crawlers](#index-state-and-paging)). |
| 503 | `mount.rate_limited`, `mount.unavailable` | The git host cannot be asked now; `retry-after` is set when known. |
| 503 | `skill.unavailable` | Indexed skill content cannot be read now. |
| 503 | `index.indexing`, `index.failed` | A file read cannot establish the publication policy until indexing is ready. Retry later. |
| 404 | `skill.not_found`, `file.not_found` | No eligible content at that path inside the mount. |
| 409 | `skill.ambiguous` | More than one skill answers to the request; the response lists the `directories` to choose from. |
| 413 | `file.too_large` | The file exceeds the readable size limit; `sourceUrl` is where its bytes are ([ADR-0077](../adr/serving.md)). |
| 415 | `file.not_text` | The file is not UTF-8 text, or is a Git LFS pointer to a file the host serves; `sourceUrl` is where the bytes are, and the message says how a private repository's are fetched. |
| 403 | `file.not_served` | The license of the file's skill or repository allows a description, not a copy ([licenses](skill-repo.md#licenses)); `sourceUrl` links to the file at its host. |
| 404 | `legal.not_found` | The page of the deployment's own has not been written. |
| 400 | `owner.invalid` | The path after `/owners` is not `/gh/<owner>`. |
| 404 | `owner.not_found` | The git host shows no account by that name. |
| 401 | `auth.required` | The route is for whoever is signed in, and nobody is. |
| 401 | `auth.invalid_token` | The token presented is no good at this address, which is not public ([authorization](#authorization)); `www-authenticate` names the address's protected resource metadata. |
| 403 | `auth.forbidden_origin` | A request that changes something did not come from the deployment's own pages. |
| 404 | `grant.not_found` | The person has no such grant. |
| 400 | `oauth.*` | An authorization request that is malformed or has expired; the code after the dot is the OAuth error. |
| 400 | `connect.invalid` | A command asking to connect named no repository or nothing it calls itself, or an answer to one is not readable ([connecting](permissions.md#a-command-connects-with-a-code)). |
| 400 | `connect.not_published` | A command asked to publish where nothing is published to: a repository of a git host, or a deployment that takes no published packs. |
| 403 | `connect.beyond_grants` | The account's grants do not cover what the command asks for ([connecting to packs of the directory](permissions.md#a-command-connects-to-packs-of-the-directory)). |
| 403 | `token.beyond_grants` | A token an account makes would reach or do more than a grant of the account allows ([tokens an account makes](permissions.md#tokens-an-account-makes)). |
| 404 | `connect.not_found` | No command waits under the code or the secret: it was declined, claimed or is past its time. |
| 503 | `connect.busy` | The deployment holds as many connection requests as it will; `retry-after` is set. |
| 429 | `connect.limit` | As many connection requests wait from the client's address as one address may hold of them ([connecting](permissions.md#a-command-connects-with-a-code)); `retry-after` is set. |
| 429 | `request.limited` | The client made more requests of a kind than the deployment takes from one client in a time; `retry-after` says when it takes the next ([limits per client](#limits-per-client)). |
| 421 | `request.misdirected` | The request is addressed to a host name the deployment does not answer under ([conventions](#conventions)); the message says the name and what its operator sets. Any path answers so, before anything is read. |
| 400 | `publish.invalid_address` | The path after `/packs` is not `/local/<owner>/<name>` ([publishing](#publishing-to-the-directory)). |
| 422 | `publish.archive_refused`, `publish.check_failed`, `publish.no_pack` | What was sent is not published: the archive, the pack's diagnostics, or a tree that holds no pack. `failures` lists what failed and `total` counts it; nothing changed. |
| 409 | `publish.in_progress` | Something else is being done to the pack right now. |
| 409 | `publish.name_taken` | The directory holds something else under the pack's names: a folder its file system does not tell from them, or what is no folder ([publishing](#publishing-to-the-directory)). Nothing changed. |
| 503 | `publish.busy` | The deployment unpacks as many uploads as it will, or the file system holds the pack's tree fast; `retry-after` is set. |
| 404 | `publish.not_found` | No such pack in the directory, or no such kept version of it. |

## Index state and paging

Resolving an address starts indexing.
REST never waits: endpoints needing the index answer `200` with `status: "indexing"`, or `status: "failed"` and `errorCode`, instead of their usual `status: "ready"` result.
Failed indexing retries after backoff, except a failure no retry mends (`indexer.tree_truncated`), which stays failed for that commit until a new commit or a deployment with newer reading rules ([ADR-0158](../adr/indexing.md)).
A commit that is being indexed while a stored file of it goes with another index is indexed again at once, and fails as `indexer.body_gone` where that happens a second time.
A failure that may pass with time, such as that one or a host that could not be reached, is tried again when the commit is next asked for after its backoff: thirty seconds after the first failure, twice as long after each failure that follows, an hour at most, and never sooner than the git host named.
A deployment holds only so much index ([ADR-0199](../adr/indexing.md)): once it does, the indexes nobody read for the longest go to make room for a commit that has none.
Where nothing may go, that commit is given none: the answer is `status: "failed"` with the `errorCode` `index.full`, nothing is kept of the commit, and every request for it asks again, so it is indexed by the first one after there is room.
An index that went, for that or because its repository or its account keeps only so many of the commits no ref points at, is built again by the request for its commit, which waits for it as for a first one.

A request that names itself a crawler in its `User-Agent`, as the pages read one, and presents neither a token nor a session, starts nothing ([ADR-0144](../adr/indexing.md)).
A `User-Agent` names a crawler when a product name in it ends in `bot`, when it holds one of the words crawlers use (`crawl`, `spider`, `slurp`, `scrap`, `preview`), or when it is one of the link previews known to use neither; a browser, a request that names nothing, a tool that names itself otherwise and a fetch a person asked an assistant for are a person's ([ADR-0074](../adr/indexing.md)).
It is answered from what the deployment holds, the index of the commit or of the one before, with a search ranked by words alone, and its read keeps no index.
Where the deployment holds nothing to answer from, a name it has not read, a repository that is not public or a commit without an index, the answer is `403` with `mount.not_read`, and the git host is not asked about a name never read.
A program that is no crawler names itself otherwise, or presents a token.

While the newest commit of a moving ref is being indexed, or could not be, the routes answer from the last indexed commit of the same ref, and from the same commit's index under the previous reading rules while it is being rebuilt ([ADR-0068](../adr/indexing.md)):
`commit` then names the commit answered from, and the `mounts` route says in `newest` which commit is the newest and why it is not served.
An address pinned to a commit is answered from that commit alone.

Paged results identify their commit and return `nextCursor`, or `null` when the page is last.
Cursors bind to the snapshot and reading-rule version, mount, operation and request parameters.
They cannot be reused with another path or query.
If a moving ref changes, restart from the first page; pin a full commit hash for a stable workflow.
An index marked `truncated` is partial independently of pagination.

## Limits per client

A deployment takes only so many requests of a few kinds from one client in a time ([ADR-0165](../adr/deploy.md)), the kinds that make it work for a request from nobody: a client registering itself at the authorization server, or named for the first time by the URL of its metadata document; a command asking to connect with a code; a look at a connect code that names no request;
a request that has the git host asked about a repository, a ref, a commit or an account nothing is known of; a request that starts the indexing of a commit; a search across the packs that is run, or a search inside a mount that asks a model;
where packs are published to the directory, a request to [the routes that publish](#publishing-to-the-directory), whatever it presents; and, where the deployment keeps accounts of its own, a password that was not the account's.
Reading what is indexed is none of these, and neither is the question the deployment asks the git host again about what it knows.
The counts are the deployment's to set ([deploy](../../deploy/README.md#environment-contract)), each `api` process counts for itself, and a deployment may have turned them off.

A client is the person a request is made as, by its session or its token, and otherwise the address it comes from: the people behind one address are counted apart once they present what names them.
A connect code is counted for the person who looks; a registration, a command asking to connect and a request to the routes that publish for the address, the last because it is counted before its credential is looked at.

A request past the count is answered `429` with `request.limited`, `retry-after` in whole seconds and `cache-control: no-store`; its message is *Too many requests.
Try again in N seconds.*
A refused request counts nothing, so asking again early does not put the time off.
The endpoints of the authorization server answer `429` in their own form, `{ "error": "temporarily_unavailable", "error_description": "..." }`, with the same header.
It is given before the git host is asked and before anything about the name is looked up, so it is the same for a private repository, for a name that is nothing and for a name nobody asked about, and says nothing of which it is; what is known to be public goes on being served to a client past its count.
Two answers are given with less in place of the refusal: `find` ranks by the words alone (`ranking.meaning: false`), as when the search by meaning does not answer, and a route that reads a moving ref whose newest commit the client may not start indexing answers from the commit before ([index state](#index-state-and-paging)).

## Authorization

A public address needs no credential, and what is served does not depend on who asks ([permissions](permissions.md#the-model)).
On a deployment where people sign in, the routes that read an address, `mounts`, `browse`, `find`, `skills`, `files`, `listing`, `rows`, `code` and `raw`, answer for a person in one of two ways ([ADR-0052](../adr/serving.md)):

- **A session**: the cookie of the deployment's own pages, which a browser sends by itself.
- **A token of this deployment**, in the `authorization` header with the `Bearer` scheme:
  an access token a person's app received from the authorization server, good at the one canonical address it was issued for, ref and path included ([tokens](permissions.md#tokens)), or a repository token a person made for an agent with nobody to sign in, good at every address of that one repository ([repository tokens](permissions.md#tokens-for-agents-with-nobody-to-sign-in)).
  A token presented wins over a session sent with the same request.
  A header that is not a bearer credential is a credential that is no good.

For a private pack of the deployment's own directory ([ADR-0180](../adr/installation.md)), the same routes take a pack token at a `local` address, with or without signing in, and where the deployment keeps accounts of its own, the session of an account that may read the pack ([permissions](permissions.md#packs-of-the-deployments-own-directory)).

The answers are those of the MCP endpoint ([permissions](permissions.md#mcp-authorization-is-optional)), with one difference: a request without any credential for anything that is not public is `404` here, never a challenge.
The REST API has no discovery step: a program that runs against it is given its token by a person, and the pages read `404` as a repository that may be private, and offer to sign in.

| Request to an address | Answer |
|---|---|
| No credential, public repository | Served, as always. |
| No credential, anything else | `404 mount.repo_not_found`. |
| A valid token, a repository its person can see | Served, with `visibility: "private"`; the answer is that person's, and nothing between the server and the program may keep it. |
| A valid token, anything else that is not public | `404 mount.repo_not_found`: a repository the person cannot see and a name that is nothing are the same. |
| A token that is unknown, expired, revoked, malformed, issued for another address or made for another repository | At a public address: served, as to anyone. Anywhere else: `401 auth.invalid_token`, with the address's [challenge](permissions.md#the-challenge) in `www-authenticate` and `error="invalid_token"`, so that a program is told its credential is no good, and nothing else. |
| A valid token whose person the git host no longer vouches for | The same `401`: the person signs in again and makes the token again. |

Every request that reads something not public checks the person's access with the git host within the staleness bound, continuations and file reads included ([the permission check](permissions.md#the-permission-check)); a token says who made it, never what they may see.
The routes under [People](#people) and the pages know a person by their session only: a token reads its repository and does nothing else as its person.
On a deployment where nobody signs in, a token means nothing and anything not public is `404`.

## Endpoints

### `GET /api/v1/mounts/<address>`

Repository identity and a bounded overview of the mount:

| Field | Meaning |
|---|---|
| `address` | Canonical address. |
| `repository` | Host, owner, name, default branch, host description, `avatar`, the owner's picture as the host serves it ([ADR-0031](../adr/web.md)) or the empty string for a pack served from a directory of the deployment, whose owner has none ([ADR-0071](../adr/installation.md)), and `visibility`: `public`, or `private` for a repository that is only ever answered to someone the git host lets see it ([permissions](permissions.md)). |
| `ref`, `pinned`, `commit`, `path` | Requested ref (`null` for default), whether it is a full commit hash, resolved commit, and mounted repository-root directory. |
| `verified` | Whether the operator or, later, the owner vouches for the repository ([tools](tools.md)). |
| `image` | The picture that stands for the address, as the URL a browser loads it from: the operator's ([admin API](../../deploy/README.md#the-admin-api)), else the one the nearest manifest declares ([format](skill-repo.md#the-repository-manifest-skillcdnmd)), a file of the repository at `commit` at the host or a URL as written; `null` when there is none. |
| `newest` | The ref's newest commit while `commit` is another one, served in its place, or while this commit's index is being rebuilt ([ADR-0068](../adr/indexing.md)): its `commit`, its `status`, `indexing` or `failed`, and its `errorCode`, `null` unless it failed. `null` when what is served is the newest. Absent from an answer of a deployment older than the field. |
| `index` | State, or a ready overview with manifest metadata, the `license` that governs the mounted directory outside its skills (`kind`, `name`, `source`), skill/document counts, bounded listings and diagnostics. |
| `index.groups`, `index.groupCount` | The folders of the mounted directory, the first 50 of them, each as [the folder listing](#get-apiv1browseaddresspathcursorlimit) answers an entry; and how many of all its folders hold a skill or a document, which the connection instructions count the folders they do not list from ([connection and prompt](tools.md#connection-and-prompt)). `groupCount` is absent from an answer of a deployment older than the field. |
| `index.search` | How the mount is searched right now ([words and meaning](tools.md#words-and-meaning)): `meaning`, whether a search uses the vectors of its sections, and `embedding`, where the embedding of its index stands: `null` where nothing has embedded it, `{ "status": "complete" }`, or `{ "status": "in_progress", "embedded": n, "total": n }` in documents. By words alone where the deployment has no embedding model. |

The overview's manifest carries its own canonical `path`, `name`, `description`, `language` and `translations`, or is absent when no applicable manifest exists.
Its `start`, when present, is the page the pack tells an agent to read before a task ([format](skill-repo.md#the-repository-manifest-skillcdnmd)): the nearest one a manifest at or above the mount names that lies inside the mount, as a repository-root path.
Its `listings`, when present, is where the pack says it is listed ([format](skill-repo.md#where-a-pack-is-listed)): the `https` URLs the manifest at the root of the repository names, as written and in its order.
They are the pack's own word, which nothing has checked, so a program parses an address before it opens one or compares it with a host it knows.
The mount of the repository's root carries them, at every ref; the mount of a folder carries none, and the field is absent when the manifest names none.
An ancestor manifest's path remains its actual repository path even if ordinary file reading cannot reach it from this mount.
Names, descriptions and translations belong to their declaring manifest; language inherits from the nearest ancestor that declares it.

Skill listings expose exact `path`, `directory`, `name`, `description`, warnings and translations.
Document listings expose canonical path, title and summary.
Overview lists are bounded; clients use the browse and find endpoints' continuations to explore further.
Counts cover eligible content, not every file in the git tree.
Diagnostics explain unreadable manifests, and `truncated` identifies indexing limits.

### `GET /api/v1/browse/<address>?path=&cursor=&limit=`

The `browse_repo` tool's immediate-folder view.
`path` is an optional canonical directory (default: mounted directory), or the path of a file for its outline; `limit` is 1 to 200, default 50.
`cursor` continues the same listing.

Entries preserve the real folder tree, name their canonical paths, distinguish files and directories, and identify skill folders and manifest metadata when available.
Counts help a client choose a subtree without loading every skill; a directory entry that holds pictures says how many (`imageCount`, absent when none).
A manifest adds context to its folder; it creates no shortened path or alias, and the response names the manifest of the browsed folder itself in `manifestPath` when it has one.
A skill entry carries its `license` and, when this mount only describes the skill, `describedOnly: true` ([licenses](skill-repo.md#licenses)).
The response carries diagnostics, commit and `nextCursor`.

Given a file, the response carries `outline` and no entries ([the outline of a file](tools.md#the-outline-of-a-file)):
the file's `path`, its `size` in bytes, its `totalLength` in characters (`null` when the text is not at hand), `headings`, each with its `level`, `text`, `offset` and `length`, paged by `limit` and `cursor`, and `truncated` when the file has more headings than an outline keeps; a heading whose section holds tables carries `rows`, how many rows they hold.
On the first page of a Markdown document it carries `tables`, how many the document has and the `rows` they hold together, `codeBlocks`, how many fenced code blocks, and `data`, where the two are had as data, the `rows` and the `code` route of the address with the file as `path`,
or the command that prints them for a directory read on a machine ([rows and code](#get-apiv1rowsaddresspathheadingcursorlimitformat-and-get-apiv1codeaddresspathheadingcursorlimit)), each present when there is something to say;
`sources`, what the document says it was made from, each with the `text` as written and, when it names a file of the mount, the file's `path` and the `url` of its bytes, and `images`, the pictures the document links to, each with its `path` and its `alt` text, empty when it has none ([document packs](skill-repo.md#document-packs)).
When there are no headings to list for a reason other than the file's own, `unavailable` says why: `not_markdown`, `not_text`, `too_large` or `described_only`, with the `license` for the last and the `sourceUrl` of the file where one exists; a Git LFS pointer is `not_text` with `lfs`, the `size` of the file the pointer stands for, and `sourceUrl` where the host serves it.

The optional `overview` describes a readable README of the current folder as `{ path, title, description }`, with nullable title and description.
An entry can carry an optional `overviewPath`.
These introductions work without manifests, stay in their original language and open through the files endpoint.
Their full text is not part of browse results or required skill context.
Overview-only files do not add independent search results or document counts; [format rules](skill-repo.md#readme-introductions) determine which README is selected and whether it has another discovery role.

### `GET /api/v1/find/<address>?query=&path=&cursor=&limit=`

The `search_repo` tool's ranked search.
`query` is text of at most 500 characters; `path` restricts the search subtree, defaulting to the mount.
Without a `query`, or with a blank one, the answer is a listing and not a search: every skill inside the path, then the documents outside the skills, paged the same way, with no `sections` and no `ranking`.
It is how a program lists a pack whole, which the tool does not do, since the tool takes no call without words.
`limit` is 1 to 25, default 10, and bounds final results after folding.
Use the browse endpoint for directory discovery.

A skill result carries its exact `path`, `directory`, name, description and translations, its `license`, and `describedOnly: true` when this mount only describes the skill ([licenses](skill-repo.md#licenses)).
Matching supporting files are folded into the owning skill before pagination, with up to five matching file summaries and `moreFiles` for the rest.
A skill occupies its best-ranked member's position, even when only a supporting file matched.
Independent document results have canonical path, title and summary, and, with a query, `sections`:
the sections of the document that matched, best first and none that holds nothing but its heading, each with its `heading` path, the `offset` and `length` that read it through the files endpoint, and an `excerpt` of the passage or `null` ([sections in a search result](tools.md#sections-in-a-search-result)).
A document this mount describes without serving carries no `sections`, and its `match` neither `words` nor `similarity`.
A document that is the README of its folder carries `overview: true`, since a map says a little of everything in its folder ([sections in a search result](tools.md#sections-in-a-search-result)).
Results remain in relevance order across folders; linked-only references are not independent search results.

The words of the query are read with the rules of the pack's `language`, as the index was built ([the words that match](tools.md#the-words-that-match)).
Where the deployment offers the search by meaning, the sections nearest in meaning are fused with the words' results and the first results reranked ([words and meaning](tools.md#words-and-meaning)), and the response carries `ranking`:
`meaning`, whether the sections nearest in meaning took part or the words answered alone this time, `reranked`, whether the first results were reranked, and `identifiers`,
present and `true` with both of the others `false` when the query was identifiers alone and was ranked by its words for that ([ADR-0079](../adr/search.md)), and `embedding`, present while the embedding of the index is going on, with how many documents are `embedded` so far of the `total` to embed.
The field is absent where only words rank.
The response carries the query, result items, diagnostics, resolved `commit` and `nextCursor`.

With a query, an item carries `match` where the search has something of it ([how a result matches](tools.md#how-a-result-matches)): `strength`, `close` where a layer of the search vouches for the result and `loose` where none does and one has grounds against it, absent where the search does not know;
`by`, the layers the strength rests on, `words`, `meaning` and `reranker`; and the evidence, each number where the search has it: `words`, the share of the query's words the result holds where it is judged by them, from 0 to 1, `similarity`, the cosine similarity of its nearest section, and `relevance`, the reranker's score in the reranker's own scale.
A program that judges by bounds of its own reads the evidence and not the strength.
The field is absent from a listing and from an answer of a deployment older than it.

### `GET /api/v1/skills/<address>?path=&cursor=`

The `load_skill` tool.
`path` is required and is an exact canonical `SKILL.md` path.
`cursor` continues that skill's context; names and directory aliases are not the canonical API.

The ready response names the `commit` the skill was read from, as every result does, and its `skill` contains:

- `path`, `directory`, `name`, `description`, known front-matter fields, warnings and translations.
- `serving`: the `license` the reader resolved for the skill (`kind`, `name`, `source`), whether the skill is served in `full`, and the `sourceUrl` of its manifest at the host.
  With `full` false the skill is described only ([licenses](skill-repo.md#licenses)): `body` is empty and the rules, files and references are absent.
- `ruleChain`: applicable manifest bodies in repository-root-to-nearest order, with canonical source paths and fragment information.
- `body`: the skill-body content on this page.
- `tableHead`, when the page begins at a row of a table the page before cut: the first two lines of that table, for a reader that shows the page alone to write above the page's first text.
  It is not part of the text, and a reader that joins the pages leaves it out ([tools](tools.md#loading-a-skill)).
- `pagesLeft`, on a page of a skill read in more than one: in how many more pages the rest of the context is read, counted as they will be cut, and `0` on the last.
  A skill read in one page has none ([ADR-0123](../adr/results.md)).
- Supporting-file paths, included-file information and canonical `references` for optional reads.
- `oversized`, when present: the files of the skill over the read limit, each with its `path`, `size` and the `sourceUrl` of its bytes at the host; the files endpoint refuses them ([format](skill-repo.md#what-the-skills-extension-serves)).
- `packReferences`, when present: the files of other packs the skill, its rules and its included files link to by their skill URIs ([format](skill-repo.md#markdown-references)), each with the `pack`, an address without a ref, the `path` in it, the `href` as written and the `source` file that holds the link.
  The files endpoint answers the same field for the links of the page it returns.
  This mount serves none of them.
- `complete` and `nextCursor`, indicating whether the context requires another call.

Context text is bounded to 16 KiB of UTF-8 per page: root-to-nearest rules first, then the skill body, then declared include files.
Metadata and response structure add to that size.
A page may contain only part of one rule or file and identifies the fragment; it ends between two blocks of Markdown where it can, as [the tools say](tools.md#loading-a-skill).
Continue until complete before treating the skill as loaded.
Missing required content leaves `complete: false` with a diagnostic; `nextCursor` is absent when pagination cannot repair the failure.
Ancestor rules above the mount, and shared pages a skill includes from outside it ([format](skill-repo.md#shared-pages)), are delivered through these pages; their paths do not become general file-read permissions.
Translations are for the page's visitor and for a query in another language ([tools](tools.md#a-query-in-another-language)), not alternate skill identifiers.

### `GET /api/v1/files/<address>?path=&offset=&limit=`

The `read_repo_file` tool.
`path` is a canonical file path inside the mount.
`offset` and `limit` are character counts (`limit` 1 to 100,000, default 40,000).
Reads do not wait for indexing: they return HTTP 503 with `index.indexing` or `index.failed` until the served set, including exclusions, is known.
The `references` of a page are its links to Markdown files, each with the `href` as written, the repository-root `path`, its `status` and, where the link's fragment names a section of a file the mount can read, `section`, the `offset` and the `length` that read it with the sections under it ([ADR-0082](../adr/format.md)).
All reading routes enforce ancestor exclusions and failed policy boundaries.

```json
{ "kind": "file", "commit": "<the commit read>", "path": "marketing/docs/guide.md", "content": "...", "offset": 0, "nextOffset": null, "totalLength": 1234 }
```

A file page names the `commit` it was read from and never splits a character; the first page of a Markdown document carries `sources`, what the document says it was made from, as the outline does ([the outline of a file](tools.md#the-outline-of-a-file)).
Use the browse endpoint for directories.
Raw files do not add inherited rules or stand in for loading a skill.
A file over the read limit answers `413` with `file.too_large`, and one that is not UTF-8 text `415` with `file.not_text`; both errors carry the `sourceUrl` of the file's bytes, the only place to get what this endpoint cannot carry:
at the git host, at the `raw` route below for a pack of the deployment's directory, and, for a private repository of a git host, with a line on how its file is fetched ([reading a file](tools.md#raw-files), [ADR-0077](../adr/serving.md)).
A Git LFS pointer answers `415` too, with the `sourceUrl` where the host serves the file.

MCP additionally bounds its complete serialized tool result and can return shorter pages than these REST limits.
The byte budget and continuation behavior are defined in [tools](tools.md#results-and-continuations).

### `GET /api/v1/raw/<address>?path=`

The bytes of a served file as they are, for what the files endpoint cannot carry ([ADR-0077](../adr/serving.md)).
`path` is a canonical file path inside the mount, one the index lists and serves under the license that governs it; anything else answers as the files endpoint does (`file.not_found`, `file.not_served`, `request.invalid`, `index.indexing`).
For a pack served from a directory of the deployment the route sends the file from the disk, whatever its size, as `application/octet-stream` and an attachment (`content-disposition`),
with `x-content-type-options: nosniff` and a `content-security-policy` that allows nothing and sandboxes the document, so that HTML or SVG of a repository never runs on the deployment's origin; `cache-control: no-store`.
For a repository of a git host the route answers `302` to the file at the host and carries no bytes.
The `skillcdn` command's HTTP server answers the same route for the directories it serves, and every result of that server names it as the source of a file.
A read through the route counts as a read of the file, as a page of it does.

### `GET /api/v1/rows/<address>?path=&heading=&cursor=&limit=&format=` and `GET /api/v1/code/<address>?path=&heading=&cursor=&limit=`

The tables and the fenced code blocks of a document, or of every document under a folder, as data ([ADR-0080](../adr/serving.md)): what a program takes whole, where a model would otherwise read a table and write it again.
`path` is a Markdown file or a folder, the mounted directory when left out; the documents and skills under a folder are read in path order, which is the order a set is read in.
`heading` keeps what stands under a heading path that holds every word of it, as a word of its own and whatever the case.

`rows` answers `status: "ready"` with the `commit`, the `path`, the `tables` in reading order, each with the `path` of its file, the `heading` path of the section it stands in (empty before the first heading), its `columns` as the header row names them and its `rows`, each as many cells as there are columns, as written, with an escaped pipe as the pipe it stands for;
`rowCount`, the rows of the page together; and `nextCursor`.
A table that stands in several sections and files under the same header is several entries with the same `columns`, one after another.
A table that stands inside a fenced code block or an HTML block, in the front-matter, or indented as code is not read as a table.
A page is whole files: it ends with the file in which it reaches `limit` rows (1 to 5,000, default 1,000), a million characters of cells, or 200 files read.
With `format=csv` the page is one CSV (`text/csv`, RFC 4180): a header of `path`, `heading` and every column name of the page in the order they first appear, then a line per row; the cursor of the next page, when there is one, is in the `x-next-cursor` header.

`code` answers the same way with `blocks`, each with its `path`, its `heading` path, the `language` the block says it is written in (the first word after its opening fence, empty when it says nothing) and its `text`, the lines between the fences; `limit` is 1 to 500, default 100.

A file this mount describes without serving, a file over the read limit and a file that is not text are passed over.
A path that names no Markdown document, and none under it, is `404` with `file.not_found`.
Never waits for the index.

### `GET /api/v1/listing/<address>?cursor=` and `?uri=`

The skills extension as data ([the skills extension](tools.md#the-skills-extension)), for a program that installs skills into an agent's own folder.
Without `uri`, a page of the listed skills inside the mount, in path order, every one of them, whether `skills/list` names the skills of the mount or none ([what a listing names](tools.md#what-a-listing-names)):
each with its `uri`, its `frontmatter` as data and its `resources`, every served file of the skill directory with `uri`, `digest` (`sha256:` and 64 hex digits over the bytes a read returns) and `size`; `nextCursor` continues the page and `total` counts the listed skills.
With `uri`, what one URI of the listing names, under `item` by its `kind`: a `skill`, with its entry, the assembled `SKILL.md` as `document` and the `digest` of it, which `skills/get` and `resources/read` answer over MCP;
a `file`, with its `mimeType`, its `text` or its bytes as a base64 `blob`, and the `digest` the listing declared; or a `directory`, with the `resources` under it as `resources/directory/read` lists them.
The answer names the `commit` it was read from.
A URI that names nothing listed, or another repository, answers `404 listing.not_found`; a skill the mount describes without serving is not listed and its URI names nothing ([licenses](skill-repo.md#licenses)).
A skill asked for by its URI counts as a load of the skill, a file as a read of it.

### `GET /api/v1/search?query=&limit=`

The search across every public pack the deployment serves ([ADR-0070](../adr/search-across.md)): what the `search_packs` tool of the deployment's root answers, as data.
`query` is required, 1 to 500 characters; `limit` is 1 to 20, default 10.
The answer is `status: "ready"` with the `query`, how many `packs` were searched, and `items`, each the canonical `address` of its pack (`/gh/<owner>/<repo>`), the `repository` as `owner/name`, what the `pack` is (`kind`: `skills` for a repository with a manifest and skills, `documents` for one with a manifest and no skill, `repository` for one read without a manifest;
`verified`, whether someone vouches for it, the operator for a repository and whoever put it there for a pack of the deployment's own directory, as on its mount; `skills`, how many it holds;
and `avatar`, its owner's picture as the host serves it, empty for a pack at no git host), and the `item` in the shape of a `find` item, a skill or a document with the sections that matched, with `match` as the `find` route has it ([ADR-0141](../adr/results.md));
`ranking` as the `find` route has it, where the search by meaning is at hand, with `words: false` when the words of the query ran out of their time and the results are the nearest in meaning alone ([ADR-0091](../adr/search-across.md)): what only the words would find is then missing, the response is `no-store`, and asking again is answered in full.
An answer by words alone because the meaning did not answer this time (`meaning: false` without `identifiers`) is `no-store` as well, and kept by nothing ([ADR-0096](../adr/search-across.md)).
The packs searched are every public repository with an index, at the commit a mount of its default branch is served from, that the operator has not blocked and whose root manifest does not keep it out (`search: { hub: false }`, [format](skill-repo.md#the-repository-manifest-skillcdnmd)).
A result is shown where the git host showed its repository to be public within a day: where its last word is older, the host is asked before the result is shown, two seconds at most for all the results of an answer, and a repository it no longer shows to everyone, whose name it now gives to another repository, or that it cannot be asked about in time, has no result;
an answer that left a result out for want of the host's word is `no-store` and kept by nothing, since the next may have it ([ADR-0097](../adr/search-across.md)).
Never waits for an index: a pack is searched as it is served.
The answer to a question is kept for the time the deployment configures and shared with whoever asks the same meanwhile, and the response says so to a cache in front (`cache-control: public, max-age=60, s-maxage=<seconds>`, never to be served stale, or `no-store` where the deployment keeps nothing);
a repository the git host announces as made private or removed leaves the answers of the process that received the event at once, and those of the others and of a cache in front within that time ([ADR-0161](../adr/search-across.md));
an answer that holds an entry still waiting for its vectors is kept like any other, since it says nothing of how far an embedding is and the entry stands where its words put it ([ADR-0126](../adr/search.md)); only so many searches run at once ([ADR-0075](../adr/web.md), [deploy](../../deploy/README.md#environment-contract)).
Of the packs of the deployment's own directory a request searches the public ones and those it may read besides ([permissions](permissions.md#packs-of-the-deployments-own-directory), [ADR-0180](../adr/installation.md)):
a signed-in member the private packs its grants cover, an administrator every pack, a request that presents a token what the token reaches; a result in a private pack says so in its `pack` (`visibility: "private"`, absent from a public pack's), and an answer to such a request is its own, `cache-control: private, no-store`.
Where a pack may be private, everyone's answer says `vary: authorization, cookie`, so that no cache, a browser's own included, gives it to one who signed in or presents a token.
`503 search.busy` with `retry-after` past that; `503 search.timeout` when neither the words nor the meaning answered in the time the deployment gives them; `404` on a deployment that has turned it off.
The pages answer the same search at `/search/<term>`, rendered with its results.

### `GET /api/v1/featured`

The addresses the operator selects for the explorer (the featured list of the [admin API](../../deploy/README.md#the-admin-api)), with their repository metadata (the owner's `avatar` included),
manifest introduction when available, whether the repository is `verified`, the `image` that stands for the address as on the mount (or `null`), index status, skill count, `documentCount` and a few skill names.
While the operator features nothing, the reference repository is featured ([ADR-0028](../adr/web.md)), where the deployment has a git host to read it from; without one nothing is featured by default, and an entry that names a repository is left out.
Unresolvable addresses are omitted, and so is a repository whose index found no license ([ADR-0026](../adr/format.md)).
There is no public enumeration of every indexed repository: asking for an address alone does not opt its author into a catalog, and the search across packs answers a question with what matched, listing nothing ([ADR-0070](../adr/search-across.md)).
The packs of the deployment's own directory are the deployment's to list, and have the route below.

### `GET /api/v1/packs?owner=&cursor=&limit=`

The packs of the deployment's own directory that the caller may read ([ADR-0168](../adr/installation.md)), by owner and then by name, as the cards of `GET /api/v1/featured`: `items`, and `nextCursor` to pass as `cursor` for the page after, or `null`.
`limit` is 1 to 100, default 24; `owner` lists one owner's packs.
Whether a pack is listed is decided as a read of it is: a public pack is listed to everyone;
a private one ([permissions](permissions.md#packs-of-the-deployments-own-directory), [ADR-0180](../adr/installation.md)) to a request whose token reaches it, one pack, the packs of one owner or every pack, a token that publishes as one that reads, or, presenting none, whose session's account may read it, and its card says `visibility: "private"`;
a request that may read no pack is answered an empty list, never an error.
A listing of every owner says besides `restricted`: whether a pack may be private on this deployment, its default being private or a pack or an owner being set so, whatever the caller reads; it says what the installation is configured to, never whether such a pack is there, and a listing of one owner leaves it out.
So is every request on a deployment without a directory, and for an owner that has nothing the caller may read.
`400 request.invalid` for a `cursor` the listing did not give, an `owner` that is no name and a `limit` out of range.
What the directory holds past 2000 packs is not listed.
A pack [published](#publishing-to-the-directory) to the directory is listed from the next request on, and one withdrawn is listed no more; a pack that came into the directory by other means is listed once the time a ref is trusted is over.

### `GET /api/v1/owners/gh/<owner>?page=`

The page of an account of the git host ([ADR-0037](../adr/web.md)), for any account, whether or not it ever signed in here, and the same for everyone who asks.
Exists where the deployment has a git host to list from.

| Field | Meaning |
|---|---|
| `owner` | `host`, `login` as the host spells it, `name` and `bio` (or `null`), `kind` (`organization` or `user`), `avatar`, the `url` of the account's page at the host, and `publicRepositories`, the host's count. |
| `indexed` | On the first page only: the account's public repositories whose default branch this deployment has indexed and found skills in, most skills first, as the cards of `GET /api/v1/featured`. Read from the index; a repository is listed only while the host still shows it to everyone. |
| `repositories` | A page of the account's other public repositories as the host lists them, most recently pushed first: `address`, `name`, `description`, `fork`, `archived`, `stars` and `pushedAt` (an instant, or `null`). What `indexed` shows is left out, on every page. |
| `nextPage` | The `page` to ask for next (1 to 100), or `null`. |

Asking indexes nothing: a repository is indexed when somebody opens its address.
Private and blocked repositories never appear, whoever asks.
`404` with `owner.not_found` for a name the host shows no account for; `503` when the host cannot be asked.

### `GET /api/v1/showcase`

The entries the front page leads with (the showcase of the [admin API](../../deploy/README.md#the-admin-api), [ADR-0028](../adr/web.md)), in order, and the `organizations` named beside them.
An entry carries its `id`, the `address` it leads to, the `link` to the result itself (an `https` URL or a path of the deployment, or `null`), what that result is when it is an upload of the deployment (`linkType`, its content type, else `null`), whose work it shows (`origin`:
`pack` or `builder`), its `position`, the `width` and `height` of its media, the `durationMs` and `published` date of its clip (`null` without one), `media` with a `url` and a `type` in each slot (`poster` always; `clip`, `animation`, `reference`, `picture` and `social`, or `null`), `texts` by language tag:
`title`, `body`, `tags`, `action`, and `requirement`, `clip`, `credit` and the example conversation `demo`, or `null`; and `cuts` by language tag, the result cut in that language, each a `link` and `media` with `clip`, `animation`, `poster` and `social`, where `null` is the entry's own:
a page in that language shows the cut's files in place of the entry's (`showcaseCut` in `@skillcdn/core` resolves them).
An organization carries its `id`, `name`, `url`, `logo` (a `url` and a `type`) and `position`.
`items` is empty until the operator writes an entry, and `organizations` until the operator writes one; the pages then show the build's own.
`link`, `linkType`, `origin`, `cuts` and `organizations` are absent from an answer of a deployment older than them.

Media URLs are paths under `/media/`, named by the SHA-256 of the file: they never change, are served with `cache-control: public, max-age=31536000, immutable` and answer byte ranges.
Anything else under `/media/` is `404`.

### `GET /api/v1/legal/<kind>`

A page of the deployment's own ([ADR-0029](../adr/web.md)): `terms` or `privacy`, as the operator wrote it through the [admin API](../../deploy/README.md#the-admin-api).
The document carries its `kind`, the `revised` date (`YYYY-MM-DD`, or `null`) and `texts` by language tag, each a `title` and a `body` in Markdown.
`404` with `legal.not_found` for a page that has not been written, and for any other kind.
The pages themselves are served at `/terms` and `/privacy`, rendered with the document.

## Serving an agent from a program

A program that gives an agent what MCP gives it, a console, a command-line tool, a job, reads the same index through these routes, with a token where the repository is not public ([authorization](#authorization)).
The API carries data and no prose for a model: there are no connection instructions and no prompt here, and what an MCP client passes to its model ([tools](tools.md)) is for the program to say in its own words.
It need not find them: `packages/core` builds every body of these routes from the reader's results (`mountBody`, `browseBody`, `findBody`, `skillOutcome`, `fileBody`, `listingBody`, `listedBody`) and reads each back as the result it was made from (`mountSummaryOf`, `catalogStateOf`, `browseResultOf`, `findResultOf`, `skillResultOf`,
`fileResultOf`, `directoryResultOf`), and `joinSkillPages` makes one skill of its pages, so that a program renders the text an MCP client's model is given, with the same functions the MCP endpoint renders it with (`renderInstructions`, `renderBrowseResult`, `renderFindResult`, `renderSkillResult`, `renderFileResult`).
`@skillcdn/client` is this API as typed functions, with a token sent to one origin and no redirect followed ([ADR-0056](../adr/packages.md)); the `skillcdn` command is such a program.
A deployment counts a read through these routes as it counts a tool call, under the route as the subject (`rest/mounts`, `rest/browse`, `rest/find`, `rest/skills`, `rest/files`, `rest/listing`, `rest/rows`, `rest/code`, `rest/raw`),
the first page of a skill as a load of the skill and the first page of a file as a read of it, and the client by the product token its `User-Agent` begins with (`skillcdn-cli`, `curl`; `browser` for any browser), as [usage statistics](../architecture.md) says.

| Over MCP | Over REST | What to give the agent |
|---|---|---|
| Connecting: the server's instructions and info | `GET /api/v1/mounts/<address>` | The pack's name and description (the manifest's, else the README summary, else the host's description), the mounted path and the commit, the counts, the folder overview and the diagnostics. The instructions MCP renders on connect are made from this overview, within 2,000 characters ([connection and prompt](tools.md#connection-and-prompt)). |
| `browse_repo` | `GET /api/v1/browse/<address>?path=&cursor=&limit=` | The entries with their canonical paths, skill folders marked, counts, and the folder's `overview` to read on demand; for a file, its `outline`, each heading with the offset and length that read its section. |
| `search_repo` | `GET /api/v1/find/<address>?query=&path=&cursor=&limit=` | The results in relevance order, a skill with its matching files folded under it, a document with the `sections` that matched and what reads each, and `describedOnly` where a license keeps the content at its source. Words in the pack's language, and meaning where the deployment offers it, with `ranking` saying which took part. |
| `load_skill` | `GET /api/v1/skills/<address>?path=&cursor=` | The `ruleChain` from the repository root to the nearest manifest, then the `body`, then the included files, in that order and each labeled by its source, as [loading a skill](tools.md#loading-a-skill) lays them out. Follow `nextCursor` until `complete` before giving the agent the skill, never a page alone. A skill with `serving.full` false is described only: its name, description, license and `sourceUrl`, and nothing else. |
| `read_repo_file` | `GET /api/v1/files/<address>?path=&offset=&limit=` | The text, continued at `nextOffset`, with the document's `sources` on its first page; a directory listing for a folder; the `sourceUrl` of what cannot be carried, which `GET /api/v1/raw/<address>?path=` sends or sends the reader on to. The source `SKILL.md` as written, never a skill load. |
| none: a table or a code block whole | `GET /api/v1/rows/<address>?path=` and `GET /api/v1/code/<address>?path=` | The tables under a path as JSON or CSV, the code blocks as JSON: what a program is given instead of a model copying them out. The outline of a document names the two for it. |
| The `use_skill` prompt | none | A convenience of MCP clients. A program starts loading a skill by its path. |
| The skills extension: `skills/list`, `skills/get`, `resources/read` and `resources/directory/read` | `GET /api/v1/listing/<address>?cursor=` and `?uri=` | The listed skills with their files and digests, a page at a time; one URI of the listing: a skill with its assembled `SKILL.md`, a file as text or bytes with its digest, or a directory's entries. What a program that installs skills into an agent's own folder reads, checking each file against its digest ([listing](#get-apiv1listingaddresscursor-and-uri)). |

What the program tells the agent is what the tool descriptions tell a model ([inputs](tools.md#inputs), [indexing and trust](tools.md#indexing-and-trust)):
content paths start at the repository root and are the only identifiers, a cursor continues one listing and is not reusable, every result names its commit and a moving ref may move between calls, and the content comes from the pack's author, under its license and with its provenance notice until the repository is vouched for.
A program that holds a token sends it with every request, keeps it where passwords are kept and prints it nowhere; what it reads from a private repository is that person's for the staleness bound, so it shows it to that person's agent and keeps no copy beyond the request.

## Publishing to the directory

Present only on a deployment that takes packs published to its own directory, `PACKS_PUBLISH=on` ([ADR-0173](../adr/installation.md), [the directory](../../deploy/README.md#packs-from-a-directory-of-the-deployment)); elsewhere these paths are `404`, as any path that is nothing.
A pack of the directory is published to its own address: what a push is to a repository of a git host.
The paths are `/api/v1/packs/local/<owner>/<name>`, the address without a ref or a path, and what follows the address is one fixed word.
The names are the names of the pack's folders, letter for letter ([ADR-0198](../adr/installation.md), [address](address.md#served-from-a-machine)): a pack is read back, replaced, put back and withdrawn under those names, and under any other spelling there is no pack and nothing kept of one.
Everything here is `no-store`.
The schemas are `restPublishedSchema`, `restPackSchema` and `restPublishRefusedSchema` of `packages/core`; `restWithdrawnSchema` is what the operator's withdrawal answers.

**Who may.**
The request carries a credential in the `authorization` header with the `Bearer` scheme: a pack token that may publish at the address, which begins `scdn_pub_`, and, when an account made it, whose maker may publish there now ([ADR-0178](../adr/installation.md)), and nothing else ([permissions](permissions.md#publishing-to-the-directory)).
The operator's token is taken at the [admin API](../../deploy/README.md#the-admin-api) and nowhere else: presented here it is refused like any other credential that may not, and an operator who publishes makes a token for it.
It is decided from the credential and the address alone, before anything of the pack is looked at, so no answer tells whether a pack is there:

| Request | Answer |
|---|---|
| No credential | `401 auth.required`, with `www-authenticate: Bearer realm="packs"`. |
| Anything that may not publish at the address: a token that reads, a token of another pack or owner, one that ended, one whose maker may no longer publish there, the operator's token, any other word | `401 auth.invalid_token`, with `error="invalid_token"` in `www-authenticate`; the same answer whatever is there. |
| A token that may publish at the address | Publishes, reads the pack back and fetches its archive. |

**How often.**
Every request to these routes, a publish, a pack read back and its archive alike, is counted for the address it comes from before its credential is looked at, in the bucket `publish` of the [limits per client](#limits-per-client).
Past the count the answer is `429 request.limited` with `retry-after`, whatever the request presents and whatever is there, so a token is tried no faster than that at any of the three; a request so refused counts nothing.
The reads count with the publishes: each answers a token that is tried as a publish does, and the archive is work of an upload's order.

A page of another origin cannot call these routes: the API's CORS answer allows such a page `GET`, and every route here takes a credential a page does not hold.

### `PUT /api/v1/packs/local/<owner>/<name>`

Publishes the pack.
The body is the pack's tree as a tar archive, compressed with gzip or not, told by its first bytes, so that one line publishes from a machine without the command:

```sh
tar -C ./handbook -cf - . | curl -sS -T - -H "authorization: Bearer $SKILLCDN_TOKEN" \
  https://skills.example.com/api/v1/packs/local/acme/handbook
```

The archive is unpacked beside the directory and checked there; only a tree that passed every check is put in place, at once.
What is read: ustar, pax extended headers and the GNU long name; regular files and directories.

- **Paths** are relative and within what a path of a repository is; a leading `./` is dropped.
  `.git` and `node_modules` entries are left out and named in `leftOut`.
  Refused: a symbolic or hard link, a device, a FIFO, a sparse file; `..`, an absolute path, a drive, a backslash, a control character; two paths that differ only in case or in how their characters are composed; a name not every file system holds, one of `< > : " | ? *`, a trailing dot or space, a device's name.
- **Sizes** are counted on the unpacked bytes as they arrive, what is left out included: the whole upload, one file and the number of files, each a setting of the deployment ([configuration](../../deploy/README.md#environment-contract)).
- **Modes and owners** are ignored.
  **File times** are the archive's; a file whose bytes equal the one in place keeps the time it has there, so that a file the reading rules do not read as text stays the same file in the new commit ([ADR-0077](../adr/serving.md)).
- **The reading rules** read the tree as [`skillcdn check`](../../packages/cli/README.md) reads a directory: any diagnostic refuses the upload, and a tree with no manifest, no skill and no document is no pack.

`200` answers what was done:

| Field | Meaning |
|---|---|
| `address` | `/local/<owner>/<name>`. |
| `outcome`, `unchanged` | `published`; or `unchanged`, with `unchanged: true`, when every file equals the tree in place: nothing was swapped. |
| `commit`, `previousCommit` | The commit the directory holds now, and the one the address was last resolved to before, or `null`. `commit` is `null` where the deployment could not read the pack just now or does not serve it ([operator lists](../../deploy/README.md#the-admin-api)); the `mounts` route says which. |
| `version` | The name the tree in place is kept under once it is replaced. |
| `files`, `bytes` | What the tree holds. |
| `leftOut` | The entries left out, the topmost path of each, up to 50. |
| `notes`, `notesTotal`, `warnings`, `warningsTotal`, `truncated` | The notes of the check (`subject`, `code`, `message`) and the warnings of front matter (`path`, `message`), up to 50 of each with how many there are, and whether the pack is over the indexing limits. Nothing is wrong with a pack that has them. |
| `changes` | What changes for the agents that read the pack, compared with the tree before. |
| `index` | The path of the [`mounts`](#get-apiv1mountsaddress) route of the address, which says when the new commit is served. |

One field needs more than its row:

- `changes`: What changes for the agents that read the pack, compared with the tree before: `first`, `true` where no tree was in place before, at a first publish or the first after a withdrawal, so that every file is added; `rules`, the `SKILLCDN.md` files anywhere in the tree, and `skills`, by their folders (the one at the root as `.`), each as `added`, `changed` and `removed` with a `total`;
  `scripts`, the files under a skill's folder added or changed that a skill could have an agent run, by extension (`.sh`, `.bash`, `.zsh`, `.ps1`, `.bat`, `.cmd`, `.py`, `.js`, `.mjs`, `.cjs`, `.ts`, `.rb`, `.pl`, `.php`), as `items` with a `total`; and `others`, the other files, as `added`, `changed` and `removed` with a `total`.
  Each list of `rules`, `skills` and `scripts` names up to 50 paths; `others` names up to 20 in all, the first in path order across its three lists.
  A skill is changed when any file under its folder is.

The answer comes when the tree is in place, without waiting for the index: the address resolves to the new commit from the next request on, the commit before answers until the new one is indexed ([index state](#index-state-and-paging)), and the time a ref is otherwise believed is not waited for.
A pack that was not there is in [the listing](#get-apiv1packsownercursorlimit) of the directory from then on as well, for whoever reads it.

`422` refuses what was sent, with nothing changed: `{ "error": { "code", "message", "failures": [{ "path", "code", "message" }], "total" } }`.
With `publish.archive_refused` the failures are the archive's, `path` empty for one of the archive as a whole, and their codes are `archive_unreadable`, `archive_truncated`, `archive_too_large`, `too_many_files`, `file_too_large`, `entry_unsupported`, `path_invalid`, `path_unportable`, `path_twin` and `path_conflict`;
with `publish.check_failed` they are the pack's diagnostics, as the check names them; `publish.no_pack` has none.
Up to 50 are named and `total` counts them all.

One publish, restore or withdrawal of a pack runs at a time: another gets `409 publish.in_progress`.
A deployment unpacks a few uploads at once and answers more with `503 publish.busy` and `retry-after`.
A publish to names the directory holds something else by is `409 publish.name_taken`, with nothing changed: a folder whose names differ from the address only by what the file system under the directory does not tell apart, the case of a letter on most that do not, or a file or a link where a folder would be.
Such a file system holds one of two packs so named; the publish goes to the names that pack has, or to others.
The refusal is answered and is no row of the record of publications.
An upload may take the time the deployment gives one to arrive; a connection cut off before the answer was most likely over the size the deployment takes, since an upload is read no further than that.

### `GET /api/v1/packs/local/<owner>/<name>`

The pack as its publisher sees it: `address`; `commit`, the commit the deployment last resolved the address to, or `null`; `published`, the tree in place, or `null` where the directory holds no such pack or one that came by other means; `versions`, the trees kept before it, newest first; and `index`, the path of the `mounts` route.
A tree is `id`, `commit`, `publishedAt`, `publishedBy` (`{ "kind": "token", "id", "label", "account" }` for the token that published it, `account` being the account that made the token, `{ "email", "name" }`, while the token is there and an account made it, else `null`;
`{ "kind": "operator" }` for a version the operator put back, `{ "kind": "account", "id", "label" }` for one an administrator put back, the label being the account's email then), `files` and `bytes`; a tree that came into the directory by other means has `null` for when and by whom.
`404 publish.not_found` where the directory holds no such pack and keeps nothing of one.

### `GET /api/v1/packs/local/<owner>/<name>/archive`

The tree in place as a tar archive, `application/x-tar`, compressed with gzip when the request accepts it (`content-encoding: gzip`): what a publish of it would send, for whoever changes a pack they did not make.
It takes the right to publish at the address, not the right to read: a tree holds files the reading rules do not serve.
Whoever unpacks it checks it as the server checks an upload; an archive that ends before its end mark was cut off, by a pack that changed while it was sent, and is fetched again.

### Putting a version back and withdrawing: the operator's, at the admin API, and an administrator's

A kept version is put back and a pack is withdrawn by the operator, with the operator's token, at the [admin API](../../deploy/README.md#the-admin-api), which answers on a port of its own where the deployment gives it one ([ADR-0169](../adr/installation.md)),
and by an administrator of an installation that keeps accounts, by a session, under [`/api/v1/manage`](#apiv1manage-what-an-administrator-does) ([ADR-0175](../adr/installation.md)).
No path under `/api/v1/packs` does either, whatever is presented.
The paths keep the shape of the ones above, under the admin API's prefix, and answer in the same schemas; each leaves an event in the [audit record](../../deploy/README.md#the-audit-record) and a row in the record of publications.

| Request | Answer |
|---|---|
| `GET /admin/v1/packs/local/<owner>/<name>` | The pack with its kept versions, as `GET /api/v1/packs/local/<owner>/<name>` answers its publisher, and `visibility`, who reads it, as the list of the directory's packs says it ([deploy](../../deploy/README.md#packs-that-not-everyone-may-read)). |
| `POST /admin/v1/packs/local/<owner>/<name>/versions/<id>/restore` | Puts a kept version back in place, as a publish of it: the tree it replaces is kept in its turn, and the reading rules check the tree again, since they may have changed since it was published. The answer is that of a publish, with `outcome: "restored"`; `422` where the tree no longer passes. `404 publish.not_found` for a version that is not kept. |
| `DELETE /admin/v1/packs/local/<owner>/<name>` | Withdraws the pack: its tree leaves the directory for where the operator finds it, the address is nothing from the next request on, and what was indexed of it is removed, as the operator's purge removes it. The versions kept before stay, and one of them can be put back. The answer is `address`, `outcome: "withdrawn"`, the `commit` it was served as or `null`, the `version` its tree is kept under, `files` and `bytes`. `404 publish.not_found` where there is no such pack. |

A name that is no pack's is `400 publish.invalid_address` there as here, one operation on a pack at a time holds across both, `409 publish.in_progress`, and a version is put back under names something else holds no more than a pack is published there: `409 publish.name_taken`.
A pack that is withdrawn leaves at once the answers of the search across packs that the process which withdrew it keeps; another process and a cache in front may still give an answer that names it until the time the deployment keeps an answer is up (`SEARCH_CACHE_SECONDS`, [ADR-0161](../adr/search-across.md)).

## People

Present only on a deployment where people sign in ([permissions](permissions.md#signing-in)); elsewhere these paths are `404`.
Signing in and out are navigations under `/auth/`, described there.
Everything here is `no-store`.

On a deployment that keeps accounts of its own ([permissions](permissions.md#accounts-of-the-installation)) people sign in with an email and a password instead.
Of this section it has `GET /api/v1/me`, the routes of a person's sessions, the two routes under `/auth/local/`, the [tokens an account makes for its agents](#tokens-an-account-makes-for-its-agents), [connecting a command with a code](#connecting-a-command-to-packs-of-the-directory) and what an administrator does under `/api/v1/manage`;
everything about a git host's repositories, apps, tokens and auto-connect is `404` there.

### `GET /api/v1/me`

`{ "user": ... }`: who the session cookie says is signed in, or `null` for nobody.
Nobody is an answer, not an error; the pages ask this once to decide what the header shows.
A user has `host`, the key of the git host they signed in through or `local` for an account of the installation; `login`, the login at the git host or the account's email; `name` or `null`; `avatar`, the picture the git host serves, empty for an account of the installation; and `role`, `admin` or `member` for an account of the installation and `null` for a person of a git host.

### `POST /auth/local/login` and `POST /auth/local/password`

Signing in as an account of the installation, and setting its password ([permissions](permissions.md#accounts-of-the-installation), [ADR-0171](../adr/installation.md)).
Both take JSON, come from the deployment's own pages (`403` with `auth.forbidden_origin` otherwise) and are `no-store`.

`POST /auth/local/login` takes `{ "email": "...", "password": "..." }` and answers `{ "status": "signed_in" }` with the session cookie, or `{ "status": "password_change_required" }` with none when the password is the one the server made for the account: the account sets its own first, below.
`401` with `sign_in.refused` when the email or the password is wrong, in the same words for both; `403` with `account.disabled` for the right password of a disabled account;
`429` with `request.limited` and `retry-after` once the client address sent too many wrong ones ([limits](#limits-per-client)), whatever it sends then; `503` with `sign_in.busy` and `retry-after` when more passwords are being checked at once than the deployment checks.

`POST /auth/local/password` takes `{ "current": "...", "password": "..." }` with the session cookie and changes the password of the account that is signed in, which ends its other sessions.
Without a session it takes `{ "email": "...", "current": "...", "password": "..." }`, where `current` is the password the server made: it sets the account's own and signs the browser in.
Either way it answers `{ "ended": <how many other sessions ended> }`.
A password is 10 to 256 characters (`400` with `password.length`), is not the account's email (`password.is_email`) and is not the current one (`password.unchanged`).
`401` with `sign_in.refused` when `current` is wrong, counted as a wrong sign-in is, and with `auth.required` when the request has neither a session nor an email; `403`, `429` and `503` as above.

### `/api/v1/manage`: what an administrator does

On a deployment that keeps accounts of its own, a part of the admin API answers under `/api/v1/manage` to the session of an administrator ([permissions](permissions.md#what-an-account-reads-and-what-an-administrator-does), [ADR-0172](../adr/installation.md)).
The operations are the admin API's own, described with it ([deploy](../../deploy/README.md#the-admin-api)): the same bodies, answers and errors, under this prefix in place of `/admin/v1`.

| Request | What it is |
|---|---|
| `GET` and `POST .../accounts`, `PATCH .../accounts/<id>`, `POST .../accounts/<id>/password`, `.../disable` and `.../enable` | The accounts: listed a page at a time and searched by email or name, role and state, made, renamed or given another role, given a new password, disabled and enabled. |
| `POST .../accounts/<id>/grants`, `DELETE .../accounts/<id>/grants/<grant>` | What an account may read, or publish: a grant takes `may`, `read` or `publish`, `read` when left out, and answers it. |
| `GET` and `POST .../pack-tokens`, `DELETE .../pack-tokens/<id>` | The tokens of the directory's packs, listed a page at a time and searched by label: to read or to publish, as the operator makes them, each saying the account that made it (`madeBy`, and `maker`, its `email` and `name`; both `null` for the operator's). An administrator ends any. |
| `GET .../packs` | The packs of the directory, as the operator's list has them, with who reads each, a page at a time and searched by name, or one pack by its `address`. |
| `PUT .../packs/local/<owner>/visibility`, `PUT .../packs/local/<owner>/<name>/visibility` | Who reads an owner's packs, or one pack: `public`, `private`, or `null` to take it from the level above ([ADR-0180](../adr/installation.md), [deploy](../../deploy/README.md#packs-that-not-everyone-may-read)). |
| `GET` and `DELETE .../packs/local/<owner>/<name>`, `POST .../packs/local/<owner>/<name>/versions/<id>/restore`, `GET .../publications` | Where packs are published to the directory: one pack with its kept versions, a version put back, a withdrawal, and the record of publications ([above](#putting-a-version-back-and-withdrawing-the-operators-at-the-admin-api-and-an-administrators)); what an administrator does is the account's in the record, `{ "kind": "account", "id", "label" }`, the label being its email then. |
| `GET .../repositories?kind=featured`, `PUT` and `DELETE .../repositories/featured/<address>` | The featured list, and none of the operator's other lists. |
| `POST .../embeddings/index/local/<owner>/<name>` | A pack of the directory read now. |
| `GET .../pack-owners` | The owners of the directory's packs, a page at a time, each with its own setting, how many packs it has and how many of them have a setting of their own. |
| `GET .../summary` | The installation at a glance, for the overview: how many people, tokens and packs there are, by role and state, ending soon, by the state of the index, and the first of what needs a look (`restManageSummarySchema`). |
| `GET .../audit` | The audit record, with the questions the admin API takes ([the audit record](../../deploy/README.md#the-audit-record)): the start of an action, a range of days, who acted (`actor`: `operator`, `nobody`, or the id of an account or a token), and a page after another. |

`401` with `auth.required` without a session, whatever else the request presents; `403` with `manage.forbidden` for an account that is no enabled administrator; `403` with `auth.forbidden_origin` for a request that changes something from another origin than the deployment's own pages; `404` for every other path, whatever the admin API holds there.
Everything here is `no-store`.
The packs themselves are listed by [`GET /api/v1/packs`](#get-apiv1packsownercursorlimit), which names every pack to an administrator.

The accounts and the audit record answer in shapes of `@skillcdn/core` (`restLocalAccountsSchema`, a page with its `nextCursor` and `total` as every list here is, the owners in `restPackOwnersSchema`, the summary in `restManageSummarySchema` ([ADR-0183](../adr/installation.md)), `restLocalAccountItemSchema`, `restLocalAccountPasswordSchema`, `restAuditEventsSchema`),
a visibility set in `restPackVisibilitySetSchema`, the rest in the shapes of the packs above, and `@skillcdn/client` holds every one of these operations twice: at the admin API with the operator's token, and as `client.manage` at the deployment's own origin, which is what the [pages of an administrator](../../apps/web/README.md) read ([ADR-0175](../adr/installation.md)).

### Tokens an account makes for its agents

`GET /api/v1/me/pack-tokens`, `POST /api/v1/me/pack-tokens` and `DELETE /api/v1/me/pack-tokens/<id>`, on a deployment that keeps accounts of its own and serves a directory of packs ([permissions](permissions.md#tokens-an-account-makes), [ADR-0178](../adr/installation.md)); elsewhere `404`.
They take the session cookie and nothing else: without one, `401` with `auth.required`.
A request that changes something comes from the deployment's own pages (`403` with `auth.forbidden_origin` otherwise).
The schemas are `restAccountTokensSchema`, `restAccountTokenRequestSchema` and `restNewAccountTokenSchema` of `packages/core`.

Listing answers `items`, the tokens the account made that have not ended, newest first, each with its `id`, the `address` it reaches (`/local/<owner>/<name>`, `/local/<owner>` or `/local`), `may` (`read` or `publish`), `label`, `createdAt`, `expiresAt` and `lastUsedAt` (or `null`);
`limit`, how many the account may hold; `grants`, what a token of the account may reach and do, each grant as an `address` with its `may` (`/local` with `publish` for an administrator); and `publishing`, whether the deployment takes packs published to it.
A secret is on no list.

Making one takes `{ "address": "/local/...", "may": "read" | "publish", "label": "...", "expiresInDays": 1..366 or null }`, `may` `read` and `expiresInDays` 90 when left out, `null` for a token without an end, and answers `201` with `{ "token": "scdn_pack_..." | "scdn_pub_...", "item": ... }`: the secret, this once.
`400` with `token.invalid` for a body that is not that (the label is one to a hundred characters); `403` with `token.beyond_grants` for a reach no grant of the account holds, or a token that publishes where no grant of it publishes; `409` with `token.limit` when the account holds as many as one may, or the deployment does.
Deleting one ends it at once and answers `204`; `404` with `token.not_found` for a token that is not the account's, another account's and one that is gone alike.
Each token made and ended is an event of the audit record as the account.

### Connecting a command to packs of the directory

On a deployment that keeps accounts of its own and makes tokens for its packs, the routes of [connecting with a code](#post-apiv1connect-get-apiv1connectcode-post-apiv1connectcodedecision-and-post-apiv1connectclaim) take the packs of the directory instead of a repository ([permissions](permissions.md#a-command-connects-to-packs-of-the-directory), [ADR-0179](../adr/installation.md)).
The command begins with `{ "address": "/local/<owner>/<name>" | "/local/<owner>" | "/local", "agent": "...", "may": "read" | "publish" }`, `may` `read` when left out; `400` with `connect.not_published` for `publish` where the deployment takes no published packs.
The request read under its code says `may` as well; `visible` is whether the grants of the account signed in cover it, and `installUrl` is `null`.
The decision takes what it takes for a repository: `{ "approve": true, "label": "...", "expiresInDays": 1..366 or null }`, the label up to a hundred characters and the command's own name when left out, `expiresInDays` 90 when left out and `null` for no end, or `{ "approve": false }`;
`400` with `connect.invalid` for anything else, which leaves the request to be answered, and `403` with `connect.beyond_grants` for approving what the grants do not cover.
The claim answers the token, `scdn_pack_...` or `scdn_pub_...`, under that name and for that lifetime, and `403` with `connect.beyond_grants` when the grants no longer cover the request, which ends it.
The token is listed with the [account's tokens](#tokens-an-account-makes-for-its-agents).

### `GET /api/v1/me/repositories`

The repositories the person can reach through the git host's app, by where it is installed:
`installUrl` (where the app is added to an account or to repositories at the host, or `null`), and `installations`, each with its `account` (`login`, `kind`, `avatar`), `manageUrl` (or `null`), `selection` (`all` or `selected`), its `repositories` (`address`, `owner`, `name`, `description`, `visibility`) and whether the list is `truncated`.
The answer is the host's, asked with the person's own token, and bounded: a long list is cut and says so, and the rest opens by address.
`401` with `auth.required` for nobody, and also when the host no longer accepts the person's sign-in, which signs them out.

### `GET /api/v1/me/grants` and `DELETE /api/v1/me/grants/<id>`

The apps the person allowed to read an address as them: `items`, newest first, each with its `id`, the `client` (`name`, and `uri` or `null`, both the client's own word), the `address`, `createdAt` and `lastUsedAt` (or `null`).
Deleting one ends it at once, with every token under it; it must come from the deployment's own pages.

### `GET /api/v1/me/sessions`, `DELETE /api/v1/me/sessions/<id>` and `DELETE /api/v1/me/sessions/others`

The browsers the person is signed in on and their past sign-ins ([permissions](permissions.md#signing-in), [ADR-0166](../adr/access.md)).
These three take the session cookie and nothing else: a token of any kind is `401` with `auth.required`, as nobody is.

Listing answers `items`, the session that asks first (`current: true`) and then the most recently used, each with `expiresAt`, when it ends unless it is used before; `past`, the sessions that ended, newest first and at most fifty, each with `endedAt` and `endedBy` (`sign_out`, `ended`, `expired` or `access`;
for an account of the installation a changed password ends its other sessions as `ended`, and a disabled account or a password made anew ends every one as `access`); `idleDays`, how long a session lasts unused; and `historyDays`, how long a past sign-in is kept, `0` where none is.
A session, living or past, has its `id`, `createdAt`, `lastSeenAt` (written hourly at most), what the browser said it is (`device`: `desktop`, `phone` or `tablet`; `browser` and `browserVersion`, the family and its major version; `platform` and `platformVersion`;
`model`), `signedInWith` (the key of the git host, or `local` for an email and a password) and two places, `signedInFrom` and `lastSeenFrom`, each with `address`, `country` (`DE`, or `US-CA` with a subdivision), `region` and `city`.
Every one of those facts is `null` when it is not known: a browser that did not state it, a deployment with nothing in front that names places, a session from before they were kept.
A Chrome that runs without a window is listed as Chrome, with its major version, and another browser built on it under its own name; nothing in a session says how its browser is run.
A token, its hash and a user agent as it was sent are on no list.

Ending comes from the deployment's own pages (`403` with `auth.forbidden_origin` otherwise).
`DELETE /api/v1/me/sessions/<id>` ends one session at once and answers `{ "id": "...", "ended": true }`; when it is the session that asks, the answer also clears its cookie.
`404` with `session.not_found` for an id that is not a living session of the person: another person's, one that ended already and one that never was are the same nothing.
`DELETE /api/v1/me/sessions/others` ends every living session of the person but the one that asks and answers `{ "ended": <how many> }`.

### `GET /api/v1/me/tokens`, `POST /api/v1/me/tokens` and `DELETE /api/v1/me/tokens/<id>`

The tokens the person made for agents that have nobody to sign in ([permissions](permissions.md#tokens-for-agents-with-nobody-to-sign-in)).
Listing answers `items`, newest first and without those that expired, each with its `id`, the `address` of the repository it reads, the `label` its maker gave it, `createdAt`, `expiresAt` (`null` for a token made without an end, [ADR-0060](../adr/access.md)) and `lastUsedAt` (or `null`), and `limit`, how many a person may hold.
A secret is on no list.

Making one takes `{ "address": "/gh/<owner>/<repo>", "label": "...", "expiresInDays": 1..366 or null }` from the deployment's own pages and answers `201` with `{ "token": "scdn_repo_...", "item": ... }`: the secret, this once.
`400` with `token.invalid` for a body that is not that (the label is one to sixty characters), with `token.not_a_repository` for an address with a ref or a path, and with `token.public_repository` for a repository everyone reads;
`404` with `mount.repo_not_found` for a repository the person cannot open, the same as for a name that is nothing; `409` with `token.limit` when they hold as many as one may; `503` when the git host could not be asked.
Deleting one ends it at once, and answers `404` with `token.not_found` for a token that is not theirs.

### `GET /api/v1/me/auto-connect`, `POST /api/v1/me/auto-connect`, `PATCH /api/v1/me/auto-connect/<id>`, `DELETE /api/v1/me/auto-connect/<id>`, `POST /api/v1/me/auto-connect/<id>/issuers` and `DELETE /api/v1/me/auto-connect/<id>/issuers/<issuerId>`

The person's auto-connect grants ([permissions](permissions.md#auto-connect), [ADR-0153](../adr/access.md)).
Listing answers `items`, newest first, each with its `id`, the `address` of the repository it opens, its `tenant` id, whether it is `enabled`, `createdAt`, `lastUsedAt` (when a token was last issued under it, or `null`) and the `issuers` it trusts, oldest first, each with its `id`, the `issuer` URL, the `tenant` of the issuer it is trusted for (or `null`) and `createdAt`;
and `limit` and `issuerLimit`, how many grants a person and issuers a grant may hold.

Everything else comes from the deployment's own pages.
Making a grant takes `{ "address": "/gh/<owner>/<repo>" }` and answers `201` with `{ "item": ... }`, off and trusting nobody, or `200` with the grant the person has for the repository already.
`400` with `auto_connect.invalid` for a body that is not that, with `auto_connect.not_a_repository` for an address with a ref or a path, and with `auto_connect.public_repository` for a repository everyone reads; `404` with `mount.repo_not_found` for a repository the person cannot open, the same as for a name that is nothing;
`403` with `auto_connect.not_administrator` for one they can open and the git host does not say they administer; `409` with `auto_connect.limit` when they hold as many as one may; `503` when the git host could not be asked.

Changing one takes `{ "enabled": true | false }` and answers `{ "item": ... }`.
Adding an issuer takes `{ "issuer": "https://..." }`, and `"tenant"` for an issuer several tenants share, and answers `201` with `{ "item": ... }`, or `200` when the grant trusts it already, keeping the tenant it has: `400` with `auto_connect.invalid_tenant` for a tenant that is not a string of at most 256 characters without spaces, an empty one being none;
`400` with `auto_connect.invalid_issuer` for one that is not an `https` URL on the default port without credentials, query or fragment, and with `auto_connect.issuer_unreadable` when its discovery document or key set cannot be read or do not say what they must, saying which;
`409` with `auto_connect.issuer_in_use` when another person's grant of the repository trusts it, and with `auto_connect.issuer_limit` when the grant trusts as many as one may.
Turning a grant on and adding an issuer ask the git host whether the person administers the repository now: `404` with `mount.repo_not_found` when they cannot open it, or when the name the grant was made under now means another repository, `403` with `auto_connect.not_administrator` when they can and do not administer it, and `503` when the host could not be asked.
Removing an issuer answers `{ "item": ... }`, and removing a grant `{ "id": "...", "removed": true }`; both end the tokens issued under what was removed at once.
`404` with `auto_connect.not_found` for a grant that is not the person's, and with `auto_connect.issuer_not_found` for an issuer the grant does not trust.

### `GET /api/v1/me/index/<address>` and `POST /api/v1/me/index/<address>`

What the person signed in may ask of a repository's index, and the asking ([ADR-0064](../adr/search.md)).
Reading answers `{ "administers": true | false }`: whether the git host, asked as the person, says they administer the repository.
Asking, from the deployment's own pages, queues the repository to be indexed now and its documents embedded ahead of everything else, for a repository that is not public as well, and answers `202` with `{ "queued": true }`, or `false` when the same address waits in the queue already; the address names a repository, with a ref at most.
`401` with `auth.required` for nobody; `400` with `index.not_a_repository` for an address with a path; `404` with `mount.repo_not_found` for a repository the person cannot open, the same as for a name that is nothing;
`403` with `index.not_administrator` for someone who reads the repository without administering it; `503` with `index.unavailable` where the deployment runs no worker, and with `mount.unavailable` when the git host could not be asked.

### `GET /api/v1/oauth/request?request=` and `POST /api/v1/oauth/decision`

What the consent page asks and answers ([permissions](permissions.md#the-flow)).
The first describes a sealed authorization request:
the `client` (`name`, `uri`, the `redirectHost` its answer goes to, which is the host of a web address or the scheme of an app's own link, for such a link the `redirectUri` itself, whole, as a browser reads it, and whether that is `loopback`, an app on the person's own computer), the `address`,
the `scope`, the `user` who would be agreeing (or `null`), whether that person can see the repository right now (`visible`: `true`, `false`, or `null` when nobody is signed in or the host could not be asked; a repository that does not exist is the same `false`), and `installUrl`.
The second takes `{ "request": "...", "approve": true | false }` from the signed-in person, from the deployment's own pages, and answers `{ "redirect": "..." }`: where the browser goes with the answer.
`400` with `oauth.invalid_request` for a request that has expired.
An approval is taken only for an address its person can open: `403` with `oauth.not_visible` otherwise, the same for a repository that is not theirs and for a name that is nothing, and `503` with `mount.unavailable` when the git host could not be asked.
A request for [express setup](permissions.md#express-setup), whose `scope` is `["ema_issuer:manage"]`, is approved only for a repository that is not public, `400` with `oauth.public_repository` otherwise, and by an administrator of it at the git host, `403` with `oauth.not_administrator` otherwise.
A refusal is always taken.

### `POST /api/v1/connect`, `GET /api/v1/connect/<code>`, `POST /api/v1/connect/<code>/decision` and `POST /api/v1/connect/claim`

How a command gets a repository token without anyone seeing it ([permissions](permissions.md#a-command-connects-with-a-code), [ADR-0059](../adr/access.md), [ADR-0167](../adr/access.md)).
The command begins with `{ "address": "/gh/<owner>/<repo>", "agent": "..." }`, as nobody (`may: "publish"` is `400 connect.not_published`: a repository changes by a push), and is answered `201` with the `code` to show a person, the `url` of the code's page, the `secret` it claims with, `expiresAt` and `intervalSeconds`.
The person, signed in, reads the request under its code (`agent`, `address`, `may`, `createdAt`, `expiresAt`, `approved`, `user`, `visible`, `installUrl`, and where it came from:
`from`, a place as a session's, `command`, `{ "version", "platform" }` each a string or `null` when the `skillcdn` command sent it and `null` for anything else, and `sameAddress`, whether it came from the address the browser asks from,
`null` when either is unknown) and answers it from the deployment's own pages with `{ "approve": true, "label": "...", "expiresInDays": n or null }` or `{ "approve": false }`, answered `{ "status": "approved" | "denied" }`.
The command claims with `{ "secret": "..." }` and is answered `{ "status": "pending", "expiresAt": "..." }` until the person approved, then once `{ "status": "connected", "token": "scdn_repo_...", "item": ... }`, the item being what the person's token list shows.
The refusals are the token form's (`token.not_a_repository`, `token.public_repository`, `mount.repo_not_found`, `token.limit`) and the connection's own (`connect.invalid`, `connect.not_found`, `connect.busy`, `connect.limit`).
Everything here is `no-store`.

### `GET /social/<address>?lang=&skill=`

The social preview of the page of an address ([ADR-0032](../adr/web.md)): a 1200 by 630 PNG the server draws with the owner's picture, the name, the address, the description and a few facts, in the language `lang` names (else the one the request asks for, with `vary: accept-language`), and for the skill at the canonical `SKILL.md` path `skill` names when given.
The page of an address names it as its `og:image`.
Asking for it resolves the address and starts indexing it, as asking for the page does; a card drawn before the index is ready says less and is drawn again once it is.
A crawler or a link preview, by its User-Agent, starts nothing: it is drawn the card of what is indexed, and gets `404` for a repository the deployment has not read ([ADR-0074](../adr/indexing.md)).
`404` for an address that is nothing, a repository that is not public (a card is drawn for whoever a link is sent to), a folder that holds nothing the index lists or whose index is not ready yet, a skill that is not there, or a deployment without the web UI.
A card is drawn once for what it shows, whatever the request that asked for it, and a process draws only so many at once: past that a new card is `503 social.busy` with `retry-after` and `no-store` ([ADR-0157](../adr/web.md), [deploy](../../deploy/README.md#environment-contract)).
Answered with `cache-control: public, max-age=3600`, an ETag, and byte ranges.

### `GET /social/docs[/<page>]?lang=`

The social preview of a page of the documentation, or of its index without a page ([ADR-0049](../adr/docs-site.md)): the same card, drawn from the words the build writes for the page, with the site's symbol where an owner's picture would be, in the language `lang` names (else the one the request asks for, with `vary: accept-language`).
`404` for a page that is not one, or a deployment without the web UI; `503 social.busy` as for the card of an address.
Answered with `cache-control: public, max-age=3600`, an ETag, and byte ranges.
The pages themselves, `/docs` and `/docs/<page>`, and the Markdown beside each, `/docs/<page>.md`, are files of the web build, not routes of the API.

### `GET /badge/<address>`

The badge of an address, for the README of its repository: an SVG 20 pixels tall with the symbol, the name of the service and how many skills the address serves (`12 skills`), or `indexing` until the index is ready and `unavailable` when it failed.
Asking for it resolves the address and starts indexing it, as asking for the page does, unless a crawler asks, which gets the badge of what is indexed and `404` for a repository the deployment has not read ([ADR-0074](../adr/indexing.md)).
`404` for an address that is nothing or a repository that is not public (a badge is shown to whoever reads the README).
Answered with `cache-control: public, max-age=3600` (`max-age=60` until the index is ready), an ETag, and byte ranges.
In a README, linked to the page of the address:

```md
[![SkillCDN](https://skillcdn.ai/badge/gh/<owner>/<repo>)](https://skillcdn.ai/gh/<owner>/<repo>)
```

The badge carries the symbol; the [trademark policy](../../TRADEMARKS.md) allows it, as served, for a repository the deployment serves.

### `GET /icon/<address>`

The icon of the MCP server of an address ([tools](tools.md#connection-and-prompt)): the owner's picture as the git host serves it, 128 pixels square, fetched without credentials and served on from this origin, because a client fetches a server's icon from the server's own origin and from nowhere else.
Served only when the bytes are a PNG, JPEG, GIF or WebP by their own first bytes, whatever the host said; `404` otherwise, for an address that is nothing or not public, and for a crawler asking about a repository the deployment has not read, which is not asked of the git host ([ADR-0074](../adr/indexing.md)).
Answered with the image's type, `cache-control: public, max-age=86400` (an account's picture rarely changes), an ETag that names the account and the size, and byte ranges.

