---
"@skillcdn/serve": patch
---

Every tool of `createMountServer` and `createHubServer` states all four hints of the protocol in its annotations, and its title there as well. `destructiveHint: false` is new: left out, the protocol takes it for `true`, and the directories from which people add an MCP server to Claude or ChatGPT check each tool for it. `annotations.title` repeats the tool's `title`, for a client of the revision in which a tool had no title of its own. The other three hints are as they were.
