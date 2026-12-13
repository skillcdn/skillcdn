---
"@skillcdn/client": patch
---

The client reads and changes the accounts of an installation and reads its audit record: `accounts`, `makeAccount`, `changeAccount`, `resetAccountPassword`, `disableAccount`, `enableAccount`, `addAccountGrant`, `removeAccountGrant` and `auditEvents`, at the admin API with the operator's token like the operator's other functions. `client.manage` holds all of these functions again at `/api/v1/manage` of the deployment's own origin, for an administrator signed in on its pages, and `AdminOperations` is their type.
