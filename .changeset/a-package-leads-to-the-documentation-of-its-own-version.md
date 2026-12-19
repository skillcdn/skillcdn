---
"@skillcdn/core": patch
"@skillcdn/indexer": patch
"@skillcdn/inference": patch
"@skillcdn/reader": patch
"@skillcdn/client": patch
"@skillcdn/serve": patch
"@skillcdn/cli": patch
"@skillcdn/brand": patch
"@skillcdn/web": patch
---

The package's README says, near its top, where the documentation of its own version is: the documentation pack pinned to the tag of the release, `https://skillcdn.ai/gh/skillcdn/skillcdn@@skillcdn/<name>@<version>:`, which an MCP client connects and `skillcdn find` searches, so that an agent that meets the package on the registry or in `node_modules` reads what describes the version in front of it and not what is next. `CHANGELOG.md` is now among the files the package publishes, and its `homepage` is its page of the documentation.
