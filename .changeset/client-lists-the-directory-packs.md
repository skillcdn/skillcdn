---
"@skillcdn/client": patch
---

`packs(query)` lists the packs of a deployment's own directory that the caller may read, at `GET /api/v1/packs`: a page of repository cards by owner and then by name, with `owner` to list one owner's, `limit`, and `cursor` from the `nextCursor` of the page before. Where the packs are read with a token, the client's token decides what is listed, and without one the list is empty.
