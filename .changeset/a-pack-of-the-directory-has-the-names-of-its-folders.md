---
"@skillcdn/core": patch
"@skillcdn/server": patch
"@skillcdn/web": patch
---

A pack of a deployment's directory is the folder its listing spells exactly as the address does, at the owner's level and at the pack's.

- An address that spells a pack's names another way, in another case or with a dot after a name, answers as a pack that does not exist, also where the file system opens the folder by that spelling. Until now such an address read the folder, while the settings, tokens and grants of the pack went by its letters.
- A publish to names the directory holds something else by, a folder the file system does not tell from them or what is no folder, answers `409 publish.name_taken`, a new code, and changes nothing. `REST_ERROR_CODES` of `@skillcdn/core` lists it, and the manage pages of `@skillcdn/web` say it in their own words.
- The `api` and `worker` roles remove, when they start, what is kept of a pack the directory lists no folder of: its row, its index, its place in the search across packs and its counted use. Settings, tokens, grants and the record of publications stay, and nothing is removed on the word of a directory that cannot be listed. An upgrade needs no step of its own, and no migration runs.
