---
"@skillcdn/cli": minor
---

Breaking: `skillcdn admin tokens new` makes a token that ends in 90 days unless `--days` says otherwise, as the pages and an account's own tokens do; `--days never` makes one without an end. The admin API answers the same way: `expiresInDays` left out is 90 days, and `null` is no end.
