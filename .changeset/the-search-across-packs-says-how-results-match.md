---
"@skillcdn/core": patch
"@skillcdn/serve": patch
"@skillcdn/cli": patch
---

The search across every pack says of a result what choosing needs and how it matches, as a search inside a pack does: under the address of its pack, a result is its name, its path and the start of its description, at most 160 characters, and a close match says so after its name; the loose ones follow the others with what counts against them, and the first sentence says `No close match for "…" across 7 packs.` where every result is loose. `search_packs` and `skillcdn search` print it, `skillcdn search --full` prints everything the search keeps of a result, and `renderHubResult` takes `{ full }` for a program. Over REST, `GET /api/v1/search` gives each item `match`, as `find` does.
