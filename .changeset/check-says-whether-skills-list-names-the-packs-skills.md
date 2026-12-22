---
"@skillcdn/indexer": patch
"@skillcdn/cli": patch
"@skillcdn/core": patch
"@skillcdn/reader": patch
"@skillcdn/serve": patch
"@skillcdn/client": patch
---

`skillcdn check` says whether `skills/list` of the MCP skills extension names the pack's skills when it is connected at its root, in one line under the count of the skills: `Skills extension: skills/list names the 6 listed skills (2143 of 4000 characters of names and descriptions).`, or that it names none of them, with what their names and descriptions come to, that each is found and loaded through the tools all the same, and that a folder connected by its own address is named when its skills fit. It is information for the author: no diagnostic, no warning, no note, and the exit code is what it was. A pack none of whose skills the extension serves has no such line.

- `@skillcdn/indexer`: `checkDirectory` prints the line; `reviewDirectory` answers what it did.
- `@skillcdn/cli`: `skillcdn check` prints it, and the `check` role of the server image with it.
- `@skillcdn/core`, `@skillcdn/reader`, `@skillcdn/serve` and `@skillcdn/client` carry the pages that say so.
