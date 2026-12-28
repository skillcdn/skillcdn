---
"@skillcdn/indexer": patch
---

The build of an index gives the process back while it reads the license files of skills, assembles the documents the skills are served as and goes through the paths of a tree for every skill, as it does while it reads the documents (`TEXT_PER_TURN`). A pack of five hundred skills with a long license file each held a server that indexes in the process that answers its requests for seconds in one turn of the event loop. The manifests above a skill or a shared page are looked up by their directories and not among all manifests of the pack. The index comes out the same.
