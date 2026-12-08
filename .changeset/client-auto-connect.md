---
"@skillcdn/client": patch
---

`myAutoConnect`, `makeAutoConnect`, `changeAutoConnect`, `removeAutoConnect`, `addAutoConnectIssuer` and `removeAutoConnectIssuer` read and change the signed-in person's auto-connect grants at `/api/v1/me/auto-connect`: which private repositories they let an organization's members read through an app, as them, and which issuers of identity assertions each one trusts, each for one tenant of it or for none.
