---
"@skillcdn/core": minor
---

Breaking: what a request to connect shows the person who approves it (`restConnectViewSchema`, `RestConnectView`) has `may`, `read` or `publish`; the answer of a deployment before this release no longer parses, since it has none. A request to connect (`restConnectRequestSchema`) may say `may` too, and name the packs of a deployment's own directory, `/local/<owner>/<name>`, `/local/<owner>` or `/local`, which an account of the installation approves (ADR-0179).

A token of the directory's packs (`restPackTokenSchema`) says the account that made it as people know it, `maker` (`restTokenAuthorSchema`: its email and name), and a token that published (`restPublisherSchema`) names that account as `account` while the token is there. `restAccountTokenSchema`, `restAccountTokensSchema`, `restAccountTokenRequestSchema` and `restNewAccountTokenSchema`, with their types, describe the tokens an account makes for its agents at `/api/v1/me/pack-tokens`, within its grants (ADR-0178); `PACK_TOKEN_ABILITIES`, `PACK_TOKEN_MAX_LABEL_LENGTH`, `PACK_TOKEN_MAX_DAYS`, `PACK_TOKEN_LIFETIMES_DAYS` and `PACK_TOKEN_DEFAULT_DAYS` are what such a token may do and is held to. A grant of an account (`restAccountGrantSchema`, `RestAccountGrantRequest`) allows `read` or `publish`, which reads too.
