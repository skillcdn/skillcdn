---
"@skillcdn/core": patch
"@skillcdn/serve": patch
"@skillcdn/cli": patch
---

A search narrowed to a folder names the folder in its first sentence: `1 result for "card" under design/ in acme/skills (commit 0123456):`, and `No results for "card" under news/ in ...` where it found nothing, which now says that the folder can be left out, beside the other words to try. `search_repo` with a `path`, `skillcdn find --path` and a listing made with `renderFindResult` for a path all say it; a search of the whole mount reads as before. Until now the sentence named the repository alone, so nothing found in one folder read as nothing found in the pack.
