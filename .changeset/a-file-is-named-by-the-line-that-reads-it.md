---
"@skillcdn/core": patch
"@skillcdn/cli": patch
---

`skillcdn skills <pack>` names the page a pack says to start from by a line that runs as it stands, with the pack as it was given: `Start here, before a task: skillcdn file . docs/pack/finding-a-skill.md`, where it printed `skillcdn file docs/pack/finding-a-skill.md.`, a usage error in a directory bound to no pack. So for the overview and the manifest beside it, the overview `skillcdn browse` names for the root, and the source a skill names. No full stop follows a line that ends its sentence. `ToolWords` of `@skillcdn/core` takes `readFile`, the line that reads a file, and `readPack` of `@skillcdn/cli` an option of the same name; without it a file is named by the word for the read and its path, as before, and what a client is told over MCP is unchanged.
