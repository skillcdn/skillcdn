---
"@skillcdn/cli": minor
---

Breaking: a directory that `.skillcdn.json` names outside the directory the file is in is read only where it is a pack, with a `SKILLCDN.md` at its root as a regular file. A read that names no pack (`skillcdn skills`, `find`, `browse`, `skill`, `file`, `rows`, `code`) through any other such binding, `../notes`, a path from the root of the machine or a link in the checkout that leads outside it, now ends with `2` and says which file binds the directory, where the binding leads and why it is not read. `skillcdn use <directory>` writes no such binding, with the same reason, and `skillcdn status` says of one that it is not read. A bound directory inside the checkout, a pack beside it that has its manifest, and a directory named on the command line are read as before. To keep a binding to a folder outside the checkout, give the folder a `SKILLCDN.md`; otherwise name the folder to each read, as in `skillcdn skills ../notes`.
