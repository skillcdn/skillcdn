---
"@skillcdn/cli": patch
---

The line the outline of a document names its tables and code blocks with, `skillcdn rows <directory> <path>` and `skillcdn code <directory> <path>` after `as data:`, is spelled for bash, zsh and PowerShell alike, as every other line the command prints to run is. It put the directory in double quotes and the path as it was, so a path with a space, a `$`, a `;`, a parenthesis or a backtick in it ran as something else in a shell, or not at all. Where the directory or the path has no spelling every shell takes, a sentence names both in place of the line. `skillcdn browse <directory> <file>` and the results of `skillcdn mcp <directory>` both print it.
