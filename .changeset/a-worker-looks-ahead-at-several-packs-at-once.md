---
"@skillcdn/server": patch
---

The worker looks ahead at as many packs at once as it indexes commits (`INDEX_CONCURRENCY`, 2 unless set). It looked at one at a time and began one every two seconds, thirty a minute on any machine: fewer than a pass queues by default (`INDEX_AHEAD_LIMIT`, 50), and no more on a larger server. An installation with many packs is read again sooner after a release, and `INDEX_CONCURRENCY` now makes that quicker still. A worker that indexes two large packs at once takes more memory than one that indexes one, as an `api` process does already.
