---
"@skillcdn/reader": patch
---

A search of an index that keeps no vectors asks no model: its first results are no longer handed to the reranker, as its query was never embedded, and its result says nothing of a ranking, as before. An index store with `searchByMeaning` is searched as it was.
