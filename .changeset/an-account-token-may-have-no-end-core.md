---
"@skillcdn/core": patch
---

`restAccountTokenRequestSchema` takes `expiresInDays: null`, a token of an account without an end, and the decision on a code for packs of the directory reads `label` and `expiresInDays` as `restConnectDecisionSchema` describes them for a repository (ADR-0181).
