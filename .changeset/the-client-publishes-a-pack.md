---
"@skillcdn/client": patch
---

The client publishes a pack to a deployment's own directory. `publishPack(address, archive)` sends a tar archive to `/api/v1/packs/local/<owner>/<name>`, whole or as a stream of bytes as they come; `pack` reads back the tree in place and the ones kept before it, `packArchive` fetches the tree in place as a stream, and `restorePack` and `withdrawPack` are the operator's. An archive travels under `transferTimeoutMs`, a quarter of an hour unless said, apart from the time of an answer. A publish refused for what it held is an `ApiError` with `failures` and `failuresTotal`. `packTokens`, `makePackToken`, `endPackToken`, `directoryPacks`, `publications` and `indexAddressNow` read and change the operator's lists at the admin API, with the operator's token as the bearer.
