---
"@skillcdn/server": patch
---

An index that is ready to be written while the files of an old index are being removed waits up to 30 seconds for the removal. It gave up after 5 before: on a small machine, right after an upgrade above all, the commit was then noted as `indexer.failed` and indexed again later.
