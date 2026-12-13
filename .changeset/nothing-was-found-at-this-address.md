---
"@skillcdn/serve": patch
---

An address that serves nothing is answered with "Nothing was found at this address." instead of "The repository was not found.", which read wrong for a pack of a directory; the code, `mount.repo_not_found`, is the same.
