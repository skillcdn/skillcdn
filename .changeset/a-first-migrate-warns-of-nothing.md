---
"@skillcdn/server": patch
---

`migrate` on an empty database no longer warns three times that a constraint `does not exist, skipping`. It logs a warning only where a migration left something out, the table of the search by meaning on a PostgreSQL without the `vector` extension for one.
