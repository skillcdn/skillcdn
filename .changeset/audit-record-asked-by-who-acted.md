---
"@skillcdn/core": patch
"@skillcdn/client": patch
---

A page of the audit record can be asked for what one actor did: `RestAuditQuery` takes `actor`, `operator`, `nobody` or the id of an account or a token, and `auditEvents` sends it, at the admin API and under `client.manage`.
