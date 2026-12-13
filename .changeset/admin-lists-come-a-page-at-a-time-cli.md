---
"@skillcdn/cli": minor
---

Breaking: `skillcdn admin tokens` and `skillcdn admin packs` print a page, 20 unless `--limit` says (100 at most, no longer 500), and a page that is not the last ends with how many there are and the line that lists the next, with its `--cursor` (ADR-0183). `--json` prints the answer with `nextCursor` and `total`; `truncated` is gone.
