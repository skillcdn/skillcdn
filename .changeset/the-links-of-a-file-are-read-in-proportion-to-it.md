---
"@skillcdn/core": patch
"@skillcdn/indexer": patch
"@skillcdn/cli": patch
"@skillcdn/reader": patch
---

The destinations and the titles of a file's links are read within four times the file's length, so that inspecting the links of a file is work in proportion to the file. A link that closes where it stands is read once, and a file of such links stays far below the bound: its links are found exactly as before. Links that open inside one another have the same characters read again for each of them, and are now inspected up to the bound: the links behind it are not inspected, and `skillcdn check` and the page of the pack tell the file so (`reference_limit`, `links that take more than 4 times its length to read`) with the mend, which is to close each link before the next one opens. A skill whose links were cut so leaves its index partial, as one that names too many files does, and the pictures an outline names for such a file are those in front of the bound.

An index is read again under these rules (`INDEX_VERSION` 26) when its commit is next asked for; until then the one that is kept is served.
