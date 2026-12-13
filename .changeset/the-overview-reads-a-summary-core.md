---
"@skillcdn/core": patch
---

`restManageSummarySchema` is the installation at a glance that the administrators' overview reads (ADR-0183): the counts of people, tokens and packs, and at most `MANAGE_ATTENTION_MAX` of each kind of thing that needs a look, a token ending within `MANAGE_ENDING_SOON_DAYS` among them. `restPackOwnersSchema` is a page of the owners of a directory's packs, each with its own setting and how many packs it has, asked with `RestPackOwnersQuery`.
