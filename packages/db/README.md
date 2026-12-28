# @skillcdn/db

PostgreSQL schema, migrations and the query layer.
PostgreSQL is the only stateful dependency of the product ([ADR-0004](../../docs/adr/deploy.md)).

**Status:** the schema for serving repositories: repositories, the names that are none, ref cache, per-commit index with full-text search, a content-addressed body store, daily usage counters, the operator's content, the audit record, and what signing in needs:
users, their credentials and sessions, OAuth clients, codes, grants and tokens, the tokens people make for agents, who reads the packs of the deployment's own directory, and the permission cache;
where the server has the `vector` extension, the vectors of the search by meaning, with how far each snapshot has been embedded; and the job queue, in a schema of its own ([ADR-0064](../../docs/adr/search.md)).

## Layout

```
src/
  schema.ts      Drizzle table definitions (one file: drizzle-kit reads it directly)
  client.ts      pool construction from a connection string passed in by the caller
  migrate.ts     applies migrations and installs the job queue's schema; reports whether the schema is current
  locks.ts       the locks that make changes wait for each other where no row they write would
  jobs.ts        the job queue (pg-boss) in its own schema: queues, jobs, schedules and counts, for the roles
  queries/       typed query functions, the only public way to reach the data
  eval/          the measurement of the search across packs on a database filled to a deployment's shape (`eval:hub`)
  testing.ts     per-file throwaway databases for integration tests (`@skillcdn/db/testing`)
migrations/      generated SQL, committed, shipped inside the package
```

Other workspaces hold an opaque `Database` and call the exported functions.
They never see the ORM or SQL.

## Working on the schema

```sh
docker compose -f deploy/compose.dev.yaml up -d      # PostgreSQL 18 with the vector extension, on 127.0.0.1:5432
# edit src/schema.ts, then:
pnpm --filter @skillcdn/db run generate --name <what-changed>
# review the SQL in migrations/, run the tests, commit schema and migration together
```

An index of a table that is large on a deployment is built without holding the table's writes off: its migration starts with `-- built: concurrently` and holds `CREATE INDEX IF NOT EXISTS` statements alone, and `migrateDatabase` builds each such index `CONCURRENTLY` before the transaction of the migrations, on a database that was migrated before.
An index a build left unfinished is dropped and built again by the next run ([ADR-0090](../../docs/adr/search-across.md)).

Integration tests (`*.int.test.ts`) create a database per test file, apply the real migrations and drop it afterwards.
They connect to the compose database unless `TEST_DATABASE_URL` points elsewhere, and they fail, not skip, when no server answers.

## Data model

Index entry front-matter also stores resolved local Markdown references (`href` and repository-root `path`), `linkedOnly` for files made readable by links without entering the document catalog or search, and `manifestError` for repository manifests whose presence defines a closed boundary despite an unreadable body.
These are optional JSON fields; they do not add database columns.

Primary keys are `uuid DEFAULT uuidv7()` and timestamps are `timestamptz`; the tables keyed otherwise, by a hash or by what they hang off, say so in their entry below.
Tenant-scoped tables carry `account_id`, and every query on them takes the account.

Each table, with what a row of it is and its keys and indexes:

- `accounts`: An organization or user on a git host: the tenant unit.
  An account of the installation is a row too, of host `local`, with an id made here and its email as `login`: it owns no repository.
  Keys and indexes: unique `(host, host_account_id)`.
- `repos`: A repository, identified by the host's immutable id, so renames and transfers keep their index; `host` is a git host, or `local` for a pack served from a directory of the deployment, whose id is its `owner/name` ([ADR-0071](../../docs/adr/installation.md)) and whose visibility is what the installation decides for it (`pack_visibility`).
  Holds what the host last reported: name, default branch, description, visibility, and in `updated_at` when the newest of those answers was asked.
  An answer that the repository is public is not written over a word that it is not that was asked later (`saveRepository`); one that it is not public is written whenever it was asked.
  A public repository the host stops showing to everyone is written down as `withdrawn` when that is noticed (`markRepositoryNotPublic`), since gone and private look the same from outside: neither public nor a pack, whatever its index holds ([ADR-0154](../../docs/adr/indexing.md)); whoever may still see it writes what it really is.
  Read into a domain record, `withdrawn` is `private`: answered only to whoever the host lets see it.
  The row of a `local` pack is removed, with everything that hangs off it, once the directory lists no folder under its names (`removeLocalRepository`, [ADR-0198](../../docs/adr/installation.md)).
  Keys and indexes: unique `(host, host_repo_id)`; `account_id`.
- `repo_aliases`: An `owner/name` spelling from an address (in lower case on a git host, as the pack's folders spell it on `local`) and the repository it currently names, with `checked_at` for the freshness of that fact.
  A lookup index read before the account is known, so it is not tenant-scoped.
  Keys and indexes: unique `(host, owner, name)`; `repo_id`.
- `missing_repos`: An `owner/name` spelling the git host showed the public nothing under, the last time a request without a credential asked, with `checked_at`: nothing by that name, or nothing public, which such a request cannot tell apart.
  Kept so that every process stops asking the host about the name for a while; how long is the caller's rule.
  Only requests from nobody in particular write it, so a row says the same about a private repository as about a name that is nothing.
  A lookup index, not tenant-scoped.
  Keys and indexes: unique `(host, owner, name)`; `checked_at`.
- `pack_tokens`: A token the operator or an account made for the packs of the deployment's own directory ([ADR-0088](../../docs/adr/installation.md), [ADR-0173](../../docs/adr/installation.md), [ADR-0178](../../docs/adr/installation.md)): `token_hash`;
  `pack`, what it reaches, as `owner/name` for one pack, `owner` for every pack under that owner, or null for every pack of the directory; `may`, `read` or `publish`, which reads too; `made_by`, the account that made it, null for one the operator made, and no foreign key: a token whose maker is no account reads nothing; its `label`, `expires_at` (null for no end) and `last_used_at`.
  `findPackToken` reads the maker's role, whether it is disabled and its grants in the statement that finds the token, so that the caller bounds the token by what its maker may now.
  Not tenant data: written by the admin API and by an account for its own agents, and a row is found by the hash of a secret a request presents.
  Keys and indexes: unique `token_hash`; `made_by`.
- `publications`: What was published to the deployment's directory of packs ([ADR-0173](../../docs/adr/installation.md)): one row for every publish, restore and withdrawal, and for every upload refused for what it held.
  The `pack` as `owner/name`, the `action` (`publish`, `restore`, `withdraw`), the `outcome` (`published`, `unchanged`, `restored`, `withdrawn`, `refused`) with the `reason` of a refusal, the `actor` (`operator`; `token` with `token_id` and the `token_label` it had then;
  or `account`, an administrator of the installation, with `account_id` and the `account_label`, its email then, [ADR-0175](../../docs/adr/installation.md);
  each kept without a reference so that the row outlives the token or the account), the `client_address`, `commit_before` and `commit_after`, the `version` it put in place or took away, `files`, `bytes`, how many `diagnostics`, and `changes`, what it changed for the agents that read the pack.
  Rows are added and, past the configured time, deleted; nothing updates one.
  Not tenant data: a pack of the directory belongs to the deployment, the routes that publish write it after the credential was checked, and only the admin API reads it.
  Keys and indexes: `created_at`; `(pack, created_at)`.
- `repo_refs`: Cache of a moving ref: `ref` (empty for the default branch) to `commit_sha`, with `checked_at`, and `previous_commit_sha`, the commit the ref was at before when that commit has an index:
  what answers while the index of `commit_sha` is not ready ([ADR-0068](../../docs/adr/indexing.md)), and `announced_at`, when the git host announced a push that nobody has asked it about since: where the worker looks first ([ADR-0085](../../docs/adr/indexing.md)).
  A ref the host says is gone is deleted.
  A pinned commit that the host confirmed as the repository's own is a row too, under `commit:<hash>`, a key no ref name can have, and is not asked about again ([ADR-0039](../../docs/adr/addresses.md)).
  Keys and indexes: unique `(repo_id, ref)`.
- `missing_refs`: A ref name, or a pinned commit under the key `repo_refs` gives it, that the git host said is nothing of the repository's own, with `checked_at`, when it was asked ([ADR-0155](../../docs/adr/indexing.md)).
  Kept so that every process stops asking the host about it for a while; how long is the caller's rule.
  An event of the host about the repository's refs deletes its rows, and so does an answer for the name after all.
  Keys and indexes: unique `(repo_id, ref)`; `checked_at`.
- `snapshots`: The index of one commit of one repository and how far building it has come:
  `status` (`pending`, `indexing`, `ready`, `failed`), `attempts`, `lease_expires_at` and `lease_owner` (the claim that holds it while indexing), `retry_at` and `error_code` of a failure that may pass with time, `failed_index_version` in place of `retry_at` for one no retry mends, which is tried again only under newer reading rules ([ADR-0158](../../docs/adr/indexing.md)), `truncated`, counters,
  `diagnostics` for the repository author, `license` (the license that governs the repository outside its skills, as the index resolved it from its license file or its root manifest; ADR-0026), and `index_version`, the reading rules the index was written with:
  a ready index below the rules in force goes back to `pending` when it is next asked for, so a change to what is indexed reaches every commit; and `read_at`, when the index was last read, noted every ten minutes at most and set when the row is made and when its first index is written, which one written again under newer rules leaves as it is:
  the index of a commit no ref of a pack points at or pointed at last is removed once it is older than the deployment keeps one, a ref of a repository that is no pack keeping nothing ([ADR-0145](../../docs/adr/indexing.md)),
  with the bodies and vectors nothing names any more ([ADR-0086](../../docs/adr/indexing.md)), each in a transaction of its own and its entries a batch at a time (`pruneSnapshots`, [ADR-0139](../../docs/adr/indexing.md)).
  Of the indexes no ref of their repository points at or pointed at last, a repository and an account keep only so many, the last read, and the rest go the same way (`evictSnapshots`); the counters `file_count` and `indexed_bytes` are what the indexes of an installation come to together, read without their entries (`measureIndexes`, [ADR-0199](../../docs/adr/indexing.md)).
  Where that is as much as the installation may hold, the indexes nobody read for the longest go to make room, those read or written within the hour after all the others and none that was read since it was found (`findRoom`, `makeRoom`), with every row of `repo_refs` at their commits, and the row of the repository stays.
  Keys and indexes: unique `(repo_id, commit_sha)`; `account_id`.
- `index_entries`: One file of a snapshot: `path`, `kind` (`skill`, `manifest`, `markdown`, `json`, `other`), `size`, `blob_sha`, the owning `skill_dir`, skill or repository `name`, document `title`, `description`, `front_matter` (a skill's, with the files it `include`s as repository-root paths and its `translations`;
  or a repository manifest's, with the `documents` it declares, its `language` and its `translations`), the `search` vector (null when the file is listed but not searchable), `visible` (false for a file outside the skills and the document directories:
  known to the index, served by nothing), `digest` and `served_size` (SHA-256 in hex and size of what the file is served as, when its bytes are stored; for a listed skill's `SKILL.md`, of the assembled document), and `listed` (true for a skill the MCP skills extension lists;
  the reason it is not is `unlisted` in `front_matter`), and `license_kind` (for a skill: what the license the index resolved for it allows, `permissive`, `restrictive` or `none`; the fact itself, with the license name and where it was found, is `licenseFact` in `front_matter`; ADR-0026).
  **Immutable: inserted and deleted, never updated.**
  Keys and indexes: unique `(snapshot_id, path)`; `(snapshot_id, kind)`; `(snapshot_id, skill_dir)`; GIN on `search`; `(snapshot_id)` of the findable entries alone, `visible and search is not null`, which a count or a search of them reads instead of every file ([ADR-0090](../../docs/adr/search-across.md));
  `blob_sha`, which tells whether any entry still names a body when an index goes or a repository is purged ([ADR-0139](../../docs/adr/indexing.md)); `account_id`.
- `hub_snapshots`: A snapshot whose findable entries are copied to `hub_entries` for the search across packs ([ADR-0104](../../docs/adr/search-across.md)): `indexed_at`, the snapshot's when they were, and `entries`, how many were.
  A copy is read only while the snapshot's own `indexed_at` is the same, so an index written since, by whatever build, is read from its entries until the worker's pass copies it again.
  Written in the transaction that writes an index the search covers, and by that pass, which also drops the snapshots the search covers no longer; nothing is kept where the deployment does not search across its packs.
  Not tenant-scoped: it holds snapshots of repositories that were public when copied, and is read only by the search across packs, which names the snapshots it searches.
  Keys and indexes: primary key `snapshot_id`, which goes with its snapshot.
- `hub_entries`: A findable entry of a snapshot of `hub_snapshots`, with its `path` and its `search` vector: what the words of the search across packs are counted and matched in, so that a word is not looked up among the entries of every commit a deployment keeps ([ADR-0104](../../docs/adr/search-across.md)).
  Written with its snapshot's row and dropped with it; the columns of an entry are read from `index_entries`.
  Not tenant-scoped, by the rule of `hub_snapshots`.
  Keys and indexes: primary key `(snapshot_id, path)`, which goes with its row of `hub_snapshots`; GIN on `search`, without a list of pending entries (`fastupdate` off).
- `usage_daily`: How often something happened to a public repository on one UTC day: `metric` (`connection`, `tool_call`, `skill_load`, `file_read`, `client`), `subject` (the tool name or the REST route as `rest/<route>`, the skill directory, the file path, or empty) and `count`.
  Counters are only ever added to.
  Nothing in a row identifies a client.
  `client` is the number of distinct clients, written when the day is folded.
  Keys and indexes: unique `(repo_id, day, metric, subject)`; `(day, metric)`; `account_id`.
- `usage_clients`: The distinct clients seen at a public repository on the day being counted: `client` is an HMAC of the client's address under the key of that day, which is derived from the deployment's secret and the day and stored nowhere.
  Rows exist until the day is folded into `usage_daily`, then they are deleted ([ADR-0010](../../docs/adr/access.md), [ADR-0027](../../docs/adr/access.md)).
  Keys and indexes: unique `(repo_id, day, client)`; `day`; `account_id`.
- `usage_service_daily`: How often something happened anywhere on the deployment on one UTC day, whatever the repository: the same `metric`s as `usage_daily` with `client_app`, a `subject` that is the tool name, the name of a client app, or empty, and `count`.
  Nothing here names a repository, which is why repositories that are not public count here and nowhere else.
  `client` and `client_app` (distinct clients, and per app) are written when the day is folded.
  Not tenant-scoped.
  Keys and indexes: unique `(day, metric, subject)`.
- `usage_service_clients`: The distinct clients seen anywhere on the deployment on the day being counted: the same hash as `usage_clients`, with `app`, the name the client app gave itself, empty until known.
  Folded into `usage_service_daily` and deleted with the day.
  Not tenant-scoped.
  Keys and indexes: unique `(day, client)`; `day`.
- `blobs`: A file body keyed by its git blob hash: `bytes` as the repository has them, and `size`.
  Content-addressed, so the hash is the primary key and one row serves every commit, ref and fork.
  Text is derived from the bytes on read.
  Only text is written, and the files of the skills the skills extension lists: the bytes of a picture or an original a read fetched are not kept ([ADR-0077](../../docs/adr/serving.md)).
  A body goes with the last index that names it: whoever takes entries away looks at their bodies last in its transaction, one transaction at a time (`deleteUnreferencedBodies`, [ADR-0139](../../docs/adr/indexing.md)), and whoever writes an index makes sure there that the bodies it was read from are stored still (`writeSnapshotIndex`, which rejects with `BODY_GONE` otherwise).
  What an indexing stored that failed before its index was written is named by nothing and goes with a look at the bodies in their order, a page a call (`deleteStrayBodies`).
  `content` holds the text of rows written before bytes were stored; such a row is read as it is, counts as missing so that the next index fetches its bytes, and is dropped in a later release.
  Not tenant-scoped: a body is only ever read through an index entry the caller may see, never by a hash from user input.
  Keys and indexes: primary key `sha`.
- `section_vectors`: The vector of the meaning of one section of a file body ([ADR-0064](../../docs/adr/search.md)), keyed by what it was computed from:
  the body's git blob hash (`blob_sha`), the `model` and its `dimensions`, the `sectioning_version` of the rules that cut the body into sections (`SECTIONING_VERSION` of `@skillcdn/core`) and the `section`'s place in that order (`sectionsOf`), with the section's `heading` path, `offset` and `length` beside the `vector`, as a search result names a section;
  a skill has one row more, its head, under section `-1`: the vector of its name and description as one text, which names no passage ([ADR-0094](../../docs/adr/search.md)), and `text_hash`, the SHA-256 of the text the model was given for it, which another body that says the same finds the vector by ([ADR-0093](../../docs/adr/embedding.md));
  null for a row written before the hash was kept, or imported.
  Content-addressed like `blobs`: one row serves every commit, ref and fork that holds the same bytes, and a changed model or rule is a new key, filled by a backfill and dropped when nothing searches by it.
  The table exists only where the `vector` extension does: the migration creates the extension and the table where the server offers the extension and the role may create it, and otherwise says so in a notice and makes neither, so that the search by meaning stays off and everything else runs; the next `migrate` after the extension is installed makes them, and `supportsSectionVectors` tells.
  Not tenant-scoped: a row is reached only through an index entry the caller may see, joined on the blob hash, never by a hash from user input.
  Keys and indexes: primary key `(blob_sha, model, dimensions, sectioning_version, section)`; check `vector_dims(vector) = dimensions`; index `(model, dimensions, text_hash)` where the hash is there.
- `part_vectors`: The vector of a part of a file body, the mean of the vectors of its sections ([ADR-0092](../../docs/adr/search-across.md)): a part is `PART_SECTIONS` (8) consecutive sections, `part` its place in the body, `sections` how many the `vector` is the mean of; a skill's head is a part of its own, `-1` ([ADR-0094](../../docs/adr/search.md)).
  What a search across the packs compares first, to pick the parts whose sections it then compares.
  Keyed as `section_vectors` is, made in the database from its rows and never by a model, and dropped with them.
  The `vector` is half precision (`halfvec`) and kept in the row (`STORAGE MAIN`), since every such search reads every part.
  The table exists only where `section_vectors` does and the extension has the half-precision type (0.7.0 on); elsewhere the migration says so in a notice, and that search compares every section.
  Not tenant-scoped, by the rule of `section_vectors`: a row is reached only through an index entry the caller may see.
  Keys and indexes: primary key `(blob_sha, model, dimensions, sectioning_version, part)`; check `vector_dims(vector) = dimensions`.
- `section_halves`: The vector of a section at half precision (`halfvec`) and kept in the row (`STORAGE MAIN`), a copy of the row of `section_vectors` under the same key ([ADR-0103](../../docs/adr/search-across.md)):
  what a search across the packs compares the sections of the parts it picked by, since a section's own vector lies beside its row and the sections of two hundred parts read so were as many reads from wherever each lay.
  Made in the database from the rows of `section_vectors` with the part vectors, in the order of the bodies and their sections, and dropped with them; a section's vector under a key does not change, so a copy is never made again.
  Present only where `part_vectors` is.
  Not tenant-scoped, by the rule of `section_vectors`.
  Keys and indexes: primary key `(blob_sha, model, dimensions, sectioning_version, section)`; check `vector_dims(vector) = dimensions`.
- `unfinished_bodies`: A body some of whose sections have vectors under a key and the rest none yet ([ADR-0107](../../docs/adr/embedding.md)): written when a commit is indexed and the sections of a changed file are given the vectors their texts had already, so that the file is searched by the meaning of what it still says before the worker reaches it.
  What is left to embed counts such a body as not embedded, and the worker drops its row in the transaction that writes the rest.
  Goes with the vectors of a body no entry names, and with the vectors of a key that is replaced.
  Not tenant-scoped, by the rule of `section_vectors`.
  Keys and indexes: primary key `(blob_sha, model, dimensions, sectioning_version)`.
- `snapshot_embeddings`: How far the sections of one snapshot have been embedded under one key (`model`, `dimensions`, `sectioning_version`): the `bodies` whose sections were written, the `sections`, the `bytes` of the bodies, the `tokens` the model read for them, and `completed_at`, set when the snapshot's last body was done and null while the worker is still at it.
  The `bytes` and `tokens` hold what was embedded of a body that a failure left unwritten as well.
  `held_at` is when its last slice ended at a bound of the embedding ([ADR-0203](../../docs/adr/embedding.md)), and null where the last one did not.
  The process that indexes a commit writes its row, empty, when it queues the embedding and bodies are left to embed, so that a search knows the snapshot is being embedded (`entriesStillToEmbed`, [ADR-0126](../../docs/adr/search.md)), and the worker adds to it with each slice of its work (`recordSnapshotEmbedding`);
  a ready snapshot served by some ref without a complete row under the configured key is what is still to embed (`listSnapshotsToEmbed`), and writing a snapshot's index again drops its rows, since a new index may name other bodies.
  The vectors themselves are in `section_vectors`, by body.
  Rows go with their snapshot (`on delete cascade`).
  Keys and indexes: primary key `(snapshot_id, model, dimensions, sectioning_version)`; `account_id`.
- `embedding_usage_daily`: What was embedded for one account on one UTC `day`: the `bytes`, counted as those of `snapshot_embeddings` are, the `sections` and the `tokens` the model read, added to by the worker with each slice (`addEmbeddingUsage`).
  What a bound per account and day is held against, the deployment's and the `Entitlements` port's ([ADR-0203](../../docs/adr/embedding.md)), and what whoever meters a deployment reads.
  Keys and indexes: primary key `(account_id, day)`.
- `operator_repositories`: An entry of one of the operator's lists ([ADR-0026](../../docs/adr/format.md)): `kind` (`verified`, `featured`, `blocked`) and the `address` it names, written as the address grammar prints it (`/gh/owner/repo`, with a ref and a path only when `featured`).
  Not tenant-scoped: it is the operator's, read for every request.
  Keys and indexes: unique `(kind, address)`.
- `operator_media`: An upload for the landing showcase ([ADR-0028](../../docs/adr/web.md)): `bytes`, their `content_type` and `size`, keyed by the SHA-256 of the bytes (`sha`), which is the name the upload is served under and never changes.
  Content-addressed, so the hash is the primary key.
  Not tenant-scoped: it is the operator's, served to everyone.
  Keys and indexes: primary key `sha`.
- `showcase_entries`: An entry of the landing showcase ([ADR-0028](../../docs/adr/web.md)):
  its `slug` (the name in the admin API and the pages), `position`, the `address` it leads to, the `link` to the result itself (or null), the `origin` of the work (`pack` or `builder`), the `width` and `height` of its media, `duration_ms` and `published` of its clip,
  `texts` by language tag (the words of the card and of the example conversation, as the admin API validated them), and `cuts` by language tag (the result cut in that language: its own `link`, or null for the entry's; the cut's uploads are rows of `showcase_media` in that language).
  Not tenant-scoped.
  Keys and indexes: unique `slug`; `(position, slug)`.
- `showcase_organizations`: An organization named beside the showcase: its `slug`, `name`, `url` and `position`, and `logo_sha`, the upload that is its mark, which cannot be deleted while it is (`on delete restrict`).
  Not tenant-scoped.
  Keys and indexes: unique `slug`; `(position, slug)`; `logo_sha`.
- `showcase_media`: The upload in one `slot` of a showcase entry (`clip`, `animation`, `poster`, `reference`, `picture`, `social`), in a `language`: empty for the entry's own, a language tag for a cut's.
  Rows go with their entry (`on delete cascade`); an upload with a row cannot be deleted (`on delete restrict`).
  Keys and indexes: primary key `(entry_id, language, slot)`; `sha`.
- `operator_images`: The picture the operator gives an `address` ([ADR-0031](../../docs/adr/web.md)), shown in place of the one the repository declares: exactly one of `media_sha`, an upload (`on delete restrict`), and `url`, an `https` URL.
  Not tenant-scoped.
  Keys and indexes: unique `address`; `media_sha`.
- `users`: A person who signed in through the git host ([ADR-0035](../../docs/adr/access.md)), or an account of the installation, which was made for them: the `account` they are, one user per account, the `name` they go by, and `last_login_at`.
  For a person of a git host the account row is the same one their repositories hang off.
  Not tenant-scoped: a user is looked up by a session or a token, before any account is known.
  Keys and indexes: unique `account_id`.
- `user_credentials`: The git host's token of a user, one row per user, replaced as a whole: `access_token` and `refresh_token` as ciphertext sealed by the server (this package never sees a token), and when each expires.
  Keys and indexes: unique `user_id`.
- `local_accounts`: What an account of the installation ([ADR-0171](../../docs/adr/installation.md)) has beyond its user, one row per user and keyed by it: its `email`, in lower case, which is what it signs in with; its `role` (`admin`, `member`);
  `password_hash`, the one string the server made of the password, which says how it was made (this package never sees a password); `password_must_change`, set while the password is one the server made and answered once, with `password_set_at`; `disabled_at`, null while the account may sign in; and `created_by`, the administrator who made it, null for the operator.
  Changing one writes `updated_at`.
  The last enabled administrator is neither disabled nor made a member: the queries that would lock the enabled administrators first, so two of them cannot do it to each other at once.
  Not tenant-scoped: an account is found by the email a sign-in presents.
  Keys and indexes: primary key `user_id`; unique `email`.
- `pack_visibility`: Who reads a pack of the deployment's own directory, where the operator or an administrator said so ([ADR-0180](../../docs/adr/installation.md)): `owner`, `name`, empty for every pack of the owner, and `visibility`, `public` or `private`.
  A pack's row holds over its owner's, and the owner's over the installation's default, which is configuration and has no row; removing a row leaves the pack, or the owner, to the level above.
  A row may name a pack that is not there yet.
  The table holds one row a setting and is read whole, once a request (`listPackVisibility`); the caller writes what holds into the `visibility` of the packs' `repos` rows (`listLocalRepositories`, `setLocalRepositoriesVisibility`), so that what is embedded and searched follows it.
  Not tenant data: the directory's packs have no tenant.
  Keys and indexes: primary key `(owner, name)`.
- `account_grants`: What an account of the installation may read of the packs of the deployment's own directory ([ADR-0172](../../docs/adr/installation.md)): `owner` and `pack` say where, both null for every pack, `pack` null for every pack of the owner, and `may` what (`read`, or `publish`, which reads too), with who made it (`created_by`, null for the operator).
  One row a scope: giving the same packs again with the other ability changes the row (`addAccountGrant` answers `changed` with what it was).
  An administrator needs none and is given none by the queries.
  Rows go with their user (`on delete cascade`).
  Not tenant data: the directory's packs have no tenant, and a row is read for the user a session names, and for the maker of a token it finds.
  Keys and indexes: unique `(user_id, owner, pack)`, nulls equal.
- `sessions`: A browser a user is signed in on, and once it ended a past sign-in ([ADR-0166](../../docs/adr/access.md)): the SHA-256 of the cookie's token (`token_hash`, null once the session ended, so that no token opens it), `expires_at`, which moves while the session is used, and `last_seen_at`;
  what the browser said of itself at sign-in, as sent and cut (`user_agent`, and the client hints `ua_brands`, `ua_mobile`, `ua_platform`), the git host it signed in through, or `local` for an email and a password (`signed_in_with`),
  where it signed in from (`signed_in_address`, `signed_in_country`, `signed_in_region`, `signed_in_city`) and where it was last seen (`address`, `country`, `region`, `city`), each null when unknown;
  `ended_at` and how it ended (`ended_by`: `sign_out`, `ended`, which a changed password also writes for the other sessions, `expired` or `access`, which a disabled account and a password an administrator reset also write), null while it lives.
  A row past `expires_at` that no sweep has marked yet ended then, as `expired`.
  Keys and indexes: unique `token_hash`; `user_id`; `expires_at`.
- `oauth_clients`: An app that asks people for access ([ADR-0036](../../docs/adr/access.md)): its `client_id`, whether it registered itself or is a metadata `document` (`source`), the `name` and `uri` it gave itself, its `redirect_uris`, how it authenticates (`auth_method`) with the hash of its secret when it has one, and for a document `fresh_until`, after which it is read again.
  Keys and indexes: unique `client_id`.
- `oauth_codes`: An authorization code between a person's consent and the client's exchange: its hash, the client, the user, the redirect URI and PKCE challenge it is bound to, the `resource` and canonical `address` it is for, and `expires_at`.
  Taken out by the exchange, in one statement, so it is good once.
  Keys and indexes: unique `code_hash`; `expires_at`.
- `oauth_grants`: What a user allowed a client: reading one `address` (with the `resource` URL and `scope` it was asked as), `last_used_at`, and `expires_at`, the end of its newest refresh token.
  Deleting a grant ends every token under it.
  A grant with `auto_connect_issuer_id` was issued for an identity assertion under an auto-connect grant ([ADR-0153](../../docs/adr/access.md)): one access token, no refresh token, `expires_at` its end;
  it is not among the apps of its user, not counted towards their bound, it stands for nothing while its auto-connect grant is off, and it goes with the trusted issuer it was issued through (`on delete cascade`).
  Keys and indexes: `user_id`; `oauth_client_id`; `expires_at`; `auto_connect_issuer_id`.
- `oauth_tokens`: An access and refresh token pair of a grant, both as hashes with their ends, and `rotated_at`, when the refresh token was first exchanged; an access token issued for an identity assertion has no refresh token (both refresh columns null) and ends with its access token.
  Rows go with their grant (`on delete cascade`).
  Keys and indexes: unique `access_hash`; unique `refresh_hash`; `grant_id`.
- `repo_tokens`: A token a user made for one repository, for an agent that has nobody to sign in ([ADR-0040](../../docs/adr/access.md)):
  the hash of the secret (`token_hash`), the repository it is good at (`repo_id`) and the canonical `address` it was made for, the `label` its maker gave it, `expires_at` (null for a token made without an end, [ADR-0060](../../docs/adr/access.md)) and `last_used_at`.
  It says who made it and where it is good, never what that user may see: the caller asks the git host on every request.
  Rows go with their user (`on delete cascade`).
  Keys and indexes: unique `token_hash`; `user_id`; `expires_at`.
- `connect_requests`: A command asking to connect ([ADR-0059](../../docs/adr/access.md)):
  the `code` a person reads, the hash of the secret the command claims with (`secret_hash`), the canonical `address` of the repository, or the packs of the directory, it asks for, and `may`, `read` or `publish` ([ADR-0179](../../docs/adr/installation.md)), what it calls itself (`agent`), `expires_at`, and where it came from ([ADR-0167](../../docs/adr/access.md)):
  the client's address and the place a trusted proxy named (`from_address`, `from_country`, `from_region`, `from_city`) and the request's `user_agent`, cut, each null when unknown; once approved, `approved_by`, `approved_at`, the `label` and the `expires_in_days` of the token to make.
  The token is made when the command claims, and the row goes with the claim, the refusal or its time.
  Keys and indexes: unique `code`; unique `secret_hash`; `expires_at`.
- `auto_connect_grants`: An auto-connect grant ([ADR-0153](../../docs/adr/access.md)): a user lets the members an issuer of identity assertions vouches for read one repository (`repo_id`, made under the canonical `address`) through apps, as that user.
  `enabled`, the `tenant` an assertion may name it by (`aud_tenant`, opaque and unique), and `last_used_at`, when a token was last issued under it.
  Identity data like `repo_tokens`: changed by its user only, and found for an assertion by the issuer it trusts.
  Rows go with their user and their repository (`on delete cascade`).
  Keys and indexes: unique `(user_id, repo_id)`; unique `tenant`; `address`.
- `auto_connect_issuers`: An issuer an auto-connect grant trusts, exactly as an assertion's `iss` must be, with the grant's `repo_id`: one issuer is trusted at most once per repository, whoever made the grant.
  Removing a row ends the tokens issued through it.
  Rows go with their grant.
  Keys and indexes: unique `(repo_id, issuer)`; `grant_id`; `issuer`.
- `auto_connect_setups`: A token of express setup: its hash, the user who approved it, the client it was issued to and the canonical `address` of the repository, and `expires_at`.
  Taken out by its one use, in one statement.
  Keys and indexes: unique `token_hash`; `expires_at`.
- `seen_assertions`: An identity assertion that was accepted, by the SHA-256 of its issuer and `jti` (`key`), until `expires_at`, its own end and the clock skew allowed: what keeps it from being accepted twice.
  Nothing about whom it named.
  Not tenant-scoped: it is read before any grant is known to be the one.
  Keys and indexes: primary key `key`; `expires_at`.
- `repo_permissions`: The git host's last answer to whether a user can see a repository that is not public: `allowed` and `checked_at`.
  How long it is believed is the caller's rule.
  Callers store a yes, and a no only for a user who had a yes before: a no for a stranger would be a row that exists for a repository and not for a name that is nothing.
  Keys and indexes: unique `(user_id, repo_id)`; `checked_at`.
- `audit_events`: What was done through the doors of the deployment, and who was refused at them ([ADR-0170](../../docs/adr/installation.md)): `created_at`; who acted, as `actor_kind` (`operator`, `account`, `token`, `nobody`) with `actor_id` and `actor_label` where there is one;
  `client_address` and `client_country`; the `action`, a name of the server's vocabulary; the `target` it was done on; the `outcome` (`done`, `refused`, `failed`); and `details`, a small flat JSON object that holds no secret.
  A row is written once: no query changes one, and `deleteAuditEventsBefore` removes by age alone.
  Not tenant-scoped: it is the operator's record, read through the admin API.
  Keys and indexes: `(created_at, id)`.
- `legal_documents`: A page of the deployment's own ([ADR-0029](../../docs/adr/web.md)): `kind` (`terms`, `privacy`), the `revised` date the operator states, and `texts` by language tag (a title and a Markdown body, as the admin API validated them).
  Not tenant-scoped.
  Keys and indexes: unique `kind`.

How it behaves:

- **Claiming a snapshot** is one atomic `UPDATE`: it succeeds for a `pending` row, for an `indexing` row whose lease expired, and for a `failed` row whose `retry_at` has passed; a failure no retry mends has none, and `ensureSnapshot` sends it back to `pending` once the rules in force are newer than those it failed under.
  Exactly one process wins, and its claim carries an owner token.
  Renewing, writing, failing and releasing succeed only for the holder, so a process whose lease ran out while it was paused cannot undo what its successor did.
  The winner renews its lease while it works and releases the row on shutdown.
- **Writing an index** replaces the entries and marks the snapshot `ready` in one transaction, so readers see no index or a complete one.
  It refuses when the caller no longer holds the snapshot.
- **Publication metadata** in `front_matter` records manifest `exclude` paths and `overviewOnly` README introductions.
  Exclusions and unreadable policies close their scopes before indexing descendants.
  Overview-only entries remain readable without search vectors or document counts; manifest lookup also requires a visible entry.
- **Search vector**: built by the indexer with the word rules of `@skillcdn/core`, in the text form of a `tsvector`, and stored with a cast and nothing else (ADR-0063):
  weight A for the original skill name and document title, B for the original description, C for the words of the path, D for the parsed body, its first 200,000 characters and up to the bytes a `tsvector` holds (1 MB of lexemes and positions,
  which a long text read by pairs of characters reaches first), read with the stemmer the pack's `language` names and by pairs of characters in the scripts without word stems.
  Markdown front-matter is excluded from body search, so display translations do not become search aliases.
  No text-search configuration of the server is involved: the same vector is what the `skillcdn` command keeps in memory, so a pack is found by the same words wherever its index is kept.
- **Search** takes the lexemes of a query, as `queryLexemes` reads it with the pack's rules, as a `tsquery` of alternatives:
  any of them may match, `ts_rank` orders, a skill ranked as a document is (what a skill counts for over one is said once, by whoever puts the results in one order, ADR-0095), and `rankSearchVector` in memory computes the same rank; `search-parity.int.test.ts` holds the two against each other.
  No lexemes return nothing.
  The mount path is matched with `starts_with`, so `%` and `_` in a path are ordinary characters.
  Result order uses the `C` collation and is the same on every database.
- **Usage counters** are written with an upsert that adds, so every process reports what it counted without knowing about the others; the deployment's own counters (`addServiceUsage`) the same way.
  **Distinct clients** are rows of `usage_clients` inserted with "do nothing" on conflict; `foldUsageClients` moves every day before the given one into `client` counts and deletes the rows in the same statement, so processes that fold at once each move their own share and the totals still add up.
  The deployment's rows (`addServiceUsageClients`) take the app a client is later seen with when they were written without one, and `foldServiceUsageClients` moves them into `client` and `client_app` counts the same way.
  `getRepoUsage` is scoped to an account like everything else.
  `listTopRepositories` and `listTopSubjects` deliberately are not: they are what a public ranking is made of, and the rule that keeps them safe is in the query itself, which reads only repositories that are public right now.
  A repository that goes private drops out of them with all its history.
  `getServiceUsage` reads the deployment's totals, which name nothing.
- **Section vectors** are written per body under one key (`writeSectionVectors`): what is there stays, since the same bytes under the same model and rules give the same vector, and `blobsWithoutVectors` says which bodies have nothing under the key yet.
  `vectorsOfTexts` answers the vectors already made of texts, by their hashes, under the key's model and dimensions and whatever the version of the rules: what the worker gives a section in place of a call to the model ([ADR-0093](../../docs/adr/embedding.md)).
  `searchSectionVectors` is the exact nearest-neighbor search of ADR-0064: every section of the mount's searchable entries that has a vector under the key, and the head of every skill among them, is compared with the query by cosine distance, with no approximate index, since a mount has thousands of sections at most;
  best first, ties by path and section, so that the order is the same on every database.
  The column names no dimensions, so one table serves every model, and the row's `dimensions` with the check keep each vector the size of its key; a query of other dimensions is refused before it is sent.
  Purging a repository drops the vectors of the bodies no entry names any more, with the bodies.
  `writeSectionVectors` makes the part vectors of the bodies it writes in the same transaction, from what is then stored (`avg` of the sections' vectors, eight sections a part), and keeps their sections at half precision beside them;
  `fillPartVectors` makes those of bodies that have sections and no parts, and then the half sections of bodies that have parts and not those, so many bodies a call, for the worker's sweep; whatever drops section vectors drops their parts and their half sections.
  `skillBodiesWithoutHead` names the bodies of findable skills whose sections have vectors under the key and whose head has none, with the name and description to embed, those of a commit a ref is served from first, and `countSkillBodiesWithoutHead` says how many there are, for the sweep that gives the skills embedded before a skill had a head theirs ([ADR-0094](../../docs/adr/search.md)).
  `searchHubSectionVectors` picks the parts nearest the query among the bodies searched, handed on as one array, and compares the sections of those parts, the two statements under one time limit; with no parts asked for, or no table of them, it compares every section ([ADR-0092](../../docs/adr/search-across.md)).
  The two statements read their tables in the order they are stored, with no plain index scan (`enable_indexscan` off for their transaction), and the second compares the half sections, a part whose sections have none yet with their own vectors, and reads the heading of the sections it answers alone ([ADR-0103](../../docs/adr/search-across.md)).
- **Snapshot embeddings** record the worker's progress per snapshot and key: `recordSnapshotEmbedding` adds a slice's counts and marks the row complete when the slice says so, and a completion is never undone by a later slice.
  `listSnapshotsToEmbed` is the backfill: the ready snapshots some cached ref points at, without a complete row under the key, of the repositories the worker embeds unasked, ranked ([ADR-0072](../../docs/adr/embedding.md)):
  the operator's listed repositories, given as `/gh/owner/repo`, and the packs of the deployment's directory first, then the snapshots with a manifest and the private repositories, then those with a skill, each rank newest index first, and never a repository that is none of these; after a change of model that is every served pack, of public repositories alone when asked.
  What a bound held when it was last tried (`held_at`) comes after all of them, the one tried longest ago first, so that however many are held none takes a place in the list from one that can be embedded.
  `tierOfSnapshot` asks the same rank of one snapshot, for whatever queues or runs its embedding.
  `embeddedBytesOfRepository` sums a repository's bytes over its snapshots under the key, for the bound per repository; `getRepo` reads a repository by its id, with what the host reported, for whoever decides about it.
  `deleteEmbeddingsOutsideKey` drops the vectors and the records of every other key, in batches, for once nothing is left to embed under the new one but what a bound holds (ADR-0065).
- A transferred repository moves to its new account; snapshots written under the old account are no longer visible and the repository is indexed again.
- **Refresh tokens rotate under a row lock**: `rotateOAuthRefresh` selects the pair `for update`, so two exchanges of one token see each other.
  The first marks it rotated and inserts the next pair; another within the caller's grace gets a pair of its own; one after it deletes the grant, and the tokens with it.
  A grant keeps only its newest pairs, as many as the caller says, and a user only their most recently used grants (`createOAuthGrant`): what a signed-in person can insert is bounded.
  `saveOAuthClient` bounds the clients nobody uses, which anyone can insert, by the caller's number: one with no grant, no code and no setup token, and past the bound those stored longest ago are deleted in the transaction that stores a new one ([ADR-0202](../../docs/adr/access.md)).
- **A bound on what people make holds when several are made at once**: an insert that first counts what is there takes a lock before the count (`src/locks.ts`), so that the next one counts what this one wrote.
  Under a bound of one user it is the user's row, as for repository tokens, grants and auto-connect grants; under a bound of the installation, which no row stands for, an advisory lock, as for accounts and pack tokens.
  What a request from nobody inserts waits for no lock, since each that waits holds a connection of the pool, and its bound may be passed for a moment:
  `createConnectRequest` takes none and counts and inserts in two statements, the requests of its network before the total, so each of the two bounds may be passed by as many as run at once;
  `saveOAuthClient` inserts first and then makes room only where it gets the lock at once, so the bound may be passed by what is stored while another makes room, until the next insert.
- **What a user may read under a name** (`findReadableRepo`) is one query from the user's side, alias and permission joined: it finds nothing for a name that is nothing and for a repository the user was never let see alike.
- **Forgetting a user's access** (`forgetUserAccess`) deletes their codes, grants, tokens and remembered answers together and ends their sessions: what stands on a credential goes when the credential does.
  The sessions are kept as past sign-ins that ended by `access`, or deleted where the caller keeps none.
- **A session ends by losing its token hash** (`endSession`, `endSessionOf` for one session of a user by its id, `endOtherSessions`): the row stays with when and how it ended, or is deleted where the caller keeps no past sign-ins.
  `findSession` finds only a session that has not ended and is not past its time; `listSessions` answers a user's living sessions, the most recently used first, or their past sign-ins since a time, newest first, and never a token hash.
- **The indexed repositories of an account** (`listIndexedRepositories`) are read by the host's immutable account id: public as last recorded, default branch indexed, with skills a mount of the root would count, most skills first.
  The caller confirms with the host that each is still public before showing it to everyone.
- **Expired rows** are removed by the caller's sweep (`expireSessions`, which marks the sessions past their idle time as ended then or removes them where none is kept, `deleteEndedSessions` for the past sign-ins older than the caller keeps, `deleteExpiredOAuth`, `deleteExpiredRepoTokens`, `deleteStaleRepoPermissions`, `deleteStaleMissingRepos`, `deleteUnusedOAuthClients`);
  every read checks the time itself, so the sweep only keeps the tables small.

**The job queue** (`jobs.ts`) is pg-boss in the schema `pgboss`, which `migrateDatabase` installs and brings to the library's version after the migrations above, so that the `migrate` role creates it and the `api` and `worker` roles use it without migrating (ADR-0064).
`createJobQueue` opens it on the pool of a `Database`: every queue is made sure of with its settings at start (`ensureQueue`:
how often a failed job is tried again, with a backoff that doubles, and how long one attempt may run), a job is queued with a priority and a singleton key of which at most one job is queued and one is running at a time (`send` says when the key kept it out), a worker runs the jobs of a queue one at a time per slot in priority order and,
among equals, oldest first (`work`), a job may run on a cron schedule under a key (`schedule`), the jobs that wait are listed (`waiting`) and one of them given another priority in place, never one that runs (`reorder`), and the counts of a queue are read fresh (`counts`).
The `worker` role also runs the queue's own maintenance and its schedules; the `api` role only sends.
What the queues are named and what their jobs carry is the server's to say.
The git host's events need no table of their own: they end rows of the tables above (`expireRepoRefs`, `expireRepoAliases`, `deleteRepoPermissionsOf`, `purgeRepositoryIndex`).

## Rules

The rules for changing this package, and the gotchas learned in it, are in [`AGENTS.md`](AGENTS.md).
