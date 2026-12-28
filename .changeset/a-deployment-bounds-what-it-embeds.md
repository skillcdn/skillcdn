---
"@skillcdn/core": minor
"@skillcdn/server": minor
---

Breaking: a server that searches by meaning bounds, with nothing set, how much text it embeds of the repositories its operator does not list: 8 MiB of one repository over the indexes kept of it, and 32 MiB of one account's repositories in a day (`EMBEDDINGS_MAX_REPOSITORY_BYTES`, `EMBEDDINGS_MAX_ACCOUNT_DAY_BYTES`, read by the `worker`; `0` is no bound). Until now nothing bounded it unless an `Entitlements` implementation did. The packs of `PACKS_DIR` and the repositories on the operator's verified and featured lists are held to neither. A repository at a bound is served and found by its words as before, and by meaning in what was embedded of it; the worker's log names it with the bound it reached. To embed one whole, list it, raise the variables or set them to `0`.

For whoever implements `Entitlements`: the bounds an answer names for an embedding (`EmbedLimits`) are no longer the only ones. Where the port names a bound as well, the smaller of the two holds, and a bound the port leaves out is none of its own: the deployment's holds all the same. A deployment whose `Entitlements` are to decide alone sets both variables to `0`. The types are as they were.
