---
"@skillcdn/core": patch
---

The accounts of an installation and the audit record have shapes: `restLocalAccountsSchema`, `restLocalAccountItemSchema` and `restLocalAccountPasswordSchema` for what the admin API and `/api/v1/manage` answer about accounts and their grants, with `RestLocalAccountRequest`, `RestLocalAccountChange` and `RestAccountGrantRequest` for what is sent, and `restAuditEventsSchema` with `RestAuditQuery` for a page of the audit record. `MANAGE_PAGE_PATH` and `MANAGE_API_PREFIX` name where an administrator's pages and operations are.
