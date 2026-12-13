---
"@skillcdn/core": patch
---

The REST contract has the listing of a deployment's own directory packs: `REST_ROUTES.packs` (`GET /api/v1/packs`), `restPacksSchema` and `RestPacks`, a page of repository cards with `nextCursor`, and `REST_PACKS_DEFAULT_LIMIT` and `REST_PACKS_MAX_LIMIT`. A repository card may say how many documents its pack holds (`documentCount`, optional: an older deployment's answer has none). `localOwnerPath` and `localOwnerOfPath` write and read the path of the page of an owner of such packs, `/local/<owner>`; `START_PAGE_PATH` and `EXPLORE_PAGE_PATH` name the two pages that stand beside a landing; and `FEATURE_META_NAMES` gains `gitHosts` and `packs`, the names under which a page's head says that the deployment has no git host and how the packs of its directory are read.
