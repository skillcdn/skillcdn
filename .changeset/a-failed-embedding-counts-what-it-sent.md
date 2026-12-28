---
"@skillcdn/server": patch
---

An embedding that fails midway counts what it embedded until then against the bounds per repository and per account and day. The worker wrote the amounts down only when a slice came to its end, so where the embeddings server failed on a later document, everything before it was missing from the bounds, from `GET /admin/v1/embeddings/repositories` and `/usage` and from the usage events. A document whose embedding was cut off in its middle counts for as much of it as was embedded, and again when it is sent again, so a commit that always fails at the same document ends at its bound.
