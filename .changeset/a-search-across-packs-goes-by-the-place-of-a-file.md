---
"@skillcdn/server": patch
---

The search across packs (`GET /api/v1/search`, `search_packs`) decides whether it gives the sections of a document by the license of the place the document stands in, as a read of its pack does: that of its skill, or of the nearest folder whose manifest declares one, before the repository's own. A document whose place keeps its text is found by its title and summary and comes without sections, where until now the repository's license alone decided. Its `match` says nothing of its text either: neither `words` nor `similarity`, here and in a search inside the pack (`GET /api/v1/find`, `search_repo`). Nothing is configured for it; an answer of the search that a cache in front of the deployment holds stays until it expires.
