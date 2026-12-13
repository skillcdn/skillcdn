---
"@skillcdn/client": minor
---

Breaking: `connection` answers what asks to connect with `may`, `read` or `publish`, and refuses the answer of a deployment before this release, which has none. `connect` takes `may` beside the address, and the packs of a deployment's own directory as the address.

`myPackTokens`, `makeMyPackToken` and `endMyPackToken` list, make and end the tokens an account of the installation makes for its agents, by its session, from the deployment's own pages; a token made is answered with its secret this once. The tokens the operator lists name the account that made each (`maker`), and who published names the account that made the token (`account`).
