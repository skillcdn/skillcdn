---
"@skillcdn/core": patch
"@skillcdn/server": patch
---

A full table turns nobody away who registers an app, and one address cannot take every place of the commands that wait to connect.

- `POST /oauth/register` no longer answers `503 temporarily_unavailable` when as many clients nobody uses are stored as the deployment keeps: the new one is stored, and the one stored longest ago that nobody uses gives up its place. A client somebody uses, by a grant, a code on its way or a token of express setup, is never removed so. A registration that gave up its place is unknown from then on, as one removed after its week is, and its app registers again.
- `POST /api/v1/connect` answers `429 connect.limit` with `retry-after`, a new code, when as many requests wait from the client's address as one address may hold, an IPv6 address counted as its `/64`. The places that are left stay open to every other address, and `503 connect.busy` is still the answer when every place is taken. Behind a proxy that `TRUSTED_PROXIES` does not list every command has the proxy's address and they share one address's places.

Nothing is configured for either, and no migration runs. `REST_ERROR_CODES` of `@skillcdn/core` lists the new code.
