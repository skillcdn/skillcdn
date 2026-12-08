---
"@skillcdn/cli": patch
---

`readPack` without a `readFile` of yours names a file by a line spelled for bash, zsh and PowerShell alike, `<words.read> <path>` with the path quoted as `shellLine` quotes it, as its lines that list a folder and read on already were: the page a pack says to start from, its overview, a folder's overview and a skill's source. The path was put into the line as it was, so one with a space, a `$`, a `;` or a backtick in it ran as something else in a shell. Where the path has no spelling every shell takes, a sentence names it in place of the line, and a line that ends its sentence is no longer followed by a full stop, which a shell would take for part of the path. The `skillcdn` command makes its own line and prints what it printed before.
