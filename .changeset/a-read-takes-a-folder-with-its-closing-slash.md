---
"@skillcdn/reader": patch
"@skillcdn/serve": patch
"@skillcdn/cli": patch
---

A read that takes a folder takes it as it is written, with its closing slash: `path: "design/"` for `browse_repo` and `search_repo`, `?path=design/` on the REST routes `browse`, `find`, `files`, `rows` and `code`, and `skillcdn browse <pack> design/`, `file`, `rows` and `code` as `find --path` already did. The instructions of a connection, the kinds of work and the first line of a search kept to a folder all write a folder that way, and a read given the folder as it was named answered `Use a repository-root path inside the mounted folder.`, or that the path holds an empty segment. The path is read without the slash and a result names it as before. Nothing else of a path is repaired: `design//` and a leading slash are refused as they were, the path of an address takes no closing slash, and neither does a read of a file alone, `load_skill` and the bytes of a file ([ADR-0148](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0148-a-read-takes-a-folder-as-it-is-written-with-its-closing-slash.md)).
