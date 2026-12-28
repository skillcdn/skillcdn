---
"@skillcdn/server": minor
---

Breaking: a deployment bounds, with nothing set, how much index it keeps. Of the indexes of commits no ref points at, a commit an address is pinned to or one a branch moved on from, ten are kept of one repository and fifty of the repositories of one account together (`INDEX_KEEP_PER_REPOSITORY`, `INDEX_KEEP_PER_ACCOUNT`), the longest unread going first; the commit a ref points at, and the one it pointed at last, are neither counted nor removed. The installation holds 4 GiB of index in all, counted as each index counts itself (`INDEX_CAPACITY_BYTES`): past it a commit that has no index is given none and answers that it could not be indexed, with `index.full`, nothing is written of it, and every index there is goes on being served and rebuilt. `0` is no bound, for each of the three. Until now nothing bounded either.

An installation that already holds more than 4 GiB raises `INDEX_CAPACITY_BYTES`, or sets it to `0`, when it takes the server of this version: until it does, its new commits are given no index. `GET /admin/v1/indexes/repositories` says what the installation holds as `total.size`, beside the bound as `total.capacity`. A commit whose index went is indexed again when it is next asked for, and the self-hosting page says what is kept and what an operator sees in the log.

A stored file goes with the last index that names it, also where two indexes that share it are removed at the same time, and an index is served only where every file it was read from is stored: where one went with another index while a commit was being indexed, that indexing fails as `indexer.body_gone` and is done again after its backoff.
