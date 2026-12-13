---
"@skillcdn/indexer": patch
"@skillcdn/cli": patch
---

`skillcdn check` (and `checkDirectory`) names the skills of a directory in what a client is told on connect as a deployment serves the pack of its directory there, `skill://local/<owner>/<name>/<path>`, with the parent folder's name as owner and the folder's own as name, no longer under a git host as `skill://gh/local/<name>/<path>`.
