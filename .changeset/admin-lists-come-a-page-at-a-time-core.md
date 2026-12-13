---
"@skillcdn/core": minor
---

Breaking: the administrators' lists are pages (ADR-0183). `restLocalAccountsSchema`, `restPackTokensSchema` and `restDirectoryPacksSchema` carry `nextCursor`, `null` on the last page, and `total`, how many rows the question holds; `truncated` is gone from the list of packs. `RestLocalAccountsQuery`, `RestPackTokensQuery` and `RestDirectoryPacksQuery` are the questions they are asked, with `MANAGE_PAGE_LIMIT` (20), `MANAGE_PAGE_MAX` (100) and `MANAGE_QUERY_MAX_LENGTH` (200).
