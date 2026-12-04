---
"@skillcdn/core": patch
"@skillcdn/reader": patch
"@skillcdn/cli": patch
"@skillcdn/web": patch
---

A query in another language than the pack's finds a skill by its translations: where a query could not have been written in the searched folder's language, the skills whose `skillcdn.translations` hold more than a quarter of it, in a language the query could have been written in, are a list of their own, fused with the words' results and the meaning's. A Korean query of a pack written in English with Korean translations now finds the skill that does the job, with an embeddings server and without one; a query in the pack's own language is ranked as before, and nothing is indexed again. `@skillcdn/core` exports the rule (`translationSearch`, `saidLexemes`), the description of `search_repo` no longer says that translations are excluded, and the explorer's search box says what it searches now.
