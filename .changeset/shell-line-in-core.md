---
"@skillcdn/core": patch
"@skillcdn/cli": patch
"@skillcdn/web": patch
---

`shellLine(words)`, the line to run spelled so that bash, zsh and PowerShell all take each word whole, is exported by `@skillcdn/core` and `@skillcdn/core/address`. `@skillcdn/cli` and `@skillcdn/cli/line` export the same function, and the pages spell the lines they give to run with it; what any of them prints does not change.
