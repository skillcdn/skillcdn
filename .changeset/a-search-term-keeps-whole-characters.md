---
"@skillcdn/core": patch
---

A search term cut at its length limit keeps whole characters. `normalizeSearchTerm` cut a term of more than 120 UTF-16 code units between the two halves of an emoji or another character outside the Basic Multilingual Plane, and `searchPagePath` then threw on it, so `/search?q=` with such a term was answered with an error instead of the page of the term. The term is now a unit shorter where the limit would part a character.
