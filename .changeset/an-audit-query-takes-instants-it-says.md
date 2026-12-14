---
"@skillcdn/core": patch
---

`RestAuditQuery` says that `from` and `to` take instants with their offset as well as days in UTC, as the route has always taken them, the later instant excluded.
