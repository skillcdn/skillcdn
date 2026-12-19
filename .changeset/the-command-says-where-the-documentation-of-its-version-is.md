---
"@skillcdn/cli": patch
---

`skillcdn help` ends with the address of the documentation of the installed version, the documentation pack pinned to the tag of its release, and `skillcdn --version` prints the same line on stderr after the version. Stdout of `--version` is the version alone, as before; a build without a released version names the pack without a ref.
