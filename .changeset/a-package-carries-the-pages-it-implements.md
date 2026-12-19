---
"@skillcdn/core": patch
"@skillcdn/indexer": patch
"@skillcdn/reader": patch
"@skillcdn/client": patch
"@skillcdn/serve": patch
"@skillcdn/cli": patch
---

The package carries the pages of the documentation it implements, as Markdown, in `docs/`. An agent that works in a project which installed the package reads the contract of this version where it reads the rest of the package, in `node_modules`, and needs no network for it.

- `docs/README.md` lists the files, with what each says and how long it is. A long page is a map of its sections, and each section is a file of its own under a directory of the page's name.
- `@skillcdn/core` carries the SkillCDN Format, addresses, what an agent gets over MCP and the REST API; `@skillcdn/indexer` the format; `@skillcdn/reader` what an agent gets over MCP; `@skillcdn/client` the REST API and addresses; `@skillcdn/serve` what an agent gets over MCP and the REST API; `@skillcdn/cli` the format and addresses.
- The README names these files first, then the changelog, then the pack of this version for everything they do not hold.
