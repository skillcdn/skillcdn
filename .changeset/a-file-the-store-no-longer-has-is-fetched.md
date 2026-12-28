---
"@skillcdn/indexer": patch
---

`buildSnapshotIndex` fetches a file from the git host when the blob store, asked for its bytes, no longer has what it said it holds a moment before. Until now the index listed such a file without its text and without a digest.
