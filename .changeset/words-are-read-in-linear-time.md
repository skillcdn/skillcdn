---
"@skillcdn/core": patch
---

The words of a text with a URL whose host ends in a long run of dots, and the identifiers and the heading slug of a long token of marks between two letters, are read in time that grows with their length. A host of 256 KiB of dots took a minute in `searchLexemes`, and such a token two minutes in `queryIdentifiers` and `headingSlug`. What they answer is unchanged.
