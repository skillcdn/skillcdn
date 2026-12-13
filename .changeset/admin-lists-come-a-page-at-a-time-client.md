---
"@skillcdn/client": minor
---

Breaking: `accounts`, `packTokens` and `directoryPacks`, at the admin API and as `client.manage`, take the question as an object, `{ query, limit, cursor }`, accounts with `role` and `disabled` and packs with `address` too, and answer a page with its `nextCursor` and `total` (ADR-0183). `directoryPacks(limit)` is now `directoryPacks({ limit })`.
