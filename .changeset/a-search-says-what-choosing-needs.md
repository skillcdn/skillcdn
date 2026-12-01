---
"@skillcdn/core": patch
"@skillcdn/serve": patch
"@skillcdn/cli": patch
---

A search inside a pack says of each result what choosing needs, and `skillcdn find` says the next step once. A result is its name, its path and the start of its description, at most 160 characters where it was 360, and a skill's matching files are one line, the first three by their paths in its folder and the count of the rest, where each took a line with its whole path and its title. `search_repo` and `skillcdn find` both answer so: five results of the reference pack are 1,804 bytes where they were 2,908, and ten are 4,904 where they were 8,853. `skillcdn find --full` prints everything as before, and so does `full: true` of the `find` read of `readPack` and of `renderFindResult`. Where `find` found a skill, its first page ends its results with `Load the one that fits, or go on without one where none does: skillcdn skill <pack> <its path>`; a program that prints the read through `readPack` says its own line with `loadFound`, by default `<words.load> <its path>`, and needs no sentence of its own above a search. A document's sections, a listing, the search across the packs and the REST API are unchanged.
