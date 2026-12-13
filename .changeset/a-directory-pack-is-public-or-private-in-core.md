---
"@skillcdn/core": patch
---

The REST shapes say who reads a pack of a deployment's own directory (ADR-0180). `restPackVisibilitySchema` is a pack's `own` setting, its `owner`'s, the `effective` value and where it comes `from` (`pack`, `owner` or `installation`); the directory's listing for an operator and an administrator carries it per pack, with the installation's `default` and the owners set beside the items, and so does the read of one published pack. `restPackVisibilityRequestSchema` is the body that sets an owner or a pack public, private or back to the level above (`null`), and `restPackVisibilitySetSchema` its answer. The listing of packs says whether any may be private (`restricted`), and a pack the search across packs finds says when it is private (`visibility: "private"`). Every new field is optional, so an answer of an earlier server still parses.
