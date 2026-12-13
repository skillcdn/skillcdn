---
"@skillcdn/cli": patch
---

`skillcdn login --url <origin> local/<owner>/<name>` connects to the packs of a deployment's own directory with a code an account of the installation approves, as it connects to a private repository: one pack, `local/<owner>` for the packs of an owner, or `local` for every pack. With `--publish` it asks to publish there as well, and `publish`, `pull` and `versions` take the token it keeps, before one that only reads. `skillcdn versions` names the account that made the token that published, and `skillcdn admin tokens` the account that made each token.
