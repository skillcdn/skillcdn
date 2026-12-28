---
"@skillcdn/server": minor
---

Breaking: a deployment bounds, with nothing set, how much index it keeps. Of the indexes of commits no ref points at, a commit an address is pinned to or one a branch moved on from, ten are kept of one repository and fifty of the repositories of one account together (`INDEX_KEEP_PER_REPOSITORY`, `INDEX_KEEP_PER_ACCOUNT`), the longest unread going first; the commit a ref points at, and the one it pointed at last, are neither counted nor removed. The installation holds 4 GiB of index in all, counted as each index counts itself (`INDEX_CAPACITY_BYTES`): once it does, the indexes nobody read for the longest are removed as a commit that has none is asked for, whether or not a ref points at them, and those read within the last hour only after all the others. Never removed so are an index that is being built, what a ref on the operator's lists is served from, and the packs of `PACKS_DIR`; only where that leaves no room is the commit given no index and answers that it could not be indexed, with `index.full`, while every index there is goes on being served and rebuilt. `0` is no bound, for each of the three. Until now nothing bounded either.

An installation that already holds more than 4 GiB sets `INDEX_CAPACITY_BYTES` before it takes the server of this version, to what its disk has room for or to `0`: from the first new commit on, it otherwise comes down to 4 GiB by the indexes nobody read for the longest. The release before this one does not say what it holds, and its database does, here for the compose bundle:

```sh
docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select pg_size_pretty(sum(file_count::bigint * 512 + indexed_bytes)) from snapshots"'
```

From this release on `GET /admin/v1/indexes/repositories` says it as `total.size`, beside the bound as `total.capacity`. A commit whose index went is indexed again when it is next asked for, and embedded again where the search by meaning is on; the repository, its settings, its tokens and who may read it stay. The self-hosting page says what is kept, how to choose the bound and what an operator sees in the log.

A stored file goes with the last index that names it, also where two indexes that share it are removed at the same time, and an index is served only where every file it was read from is stored: where one went with another index while a commit was being indexed, the commit is indexed again at once, and only where that happens a second time does it fail, as `indexer.body_gone`, and wait for its backoff. A read that meets the removal of its index is answered as one of a commit that has none. When an index was last read is noted every ten minutes at most, no longer once an hour, and an index written again under newer reading rules counts as read when it was, not anew. What an indexing stored that failed before its index was written is removed by the `api` processes on their own, once `INDEX_TIMEOUT_SECONDS` have passed.
