---
"@skillcdn/core": minor
"@skillcdn/indexer": minor
"@skillcdn/inference": minor
"@skillcdn/reader": minor
"@skillcdn/client": minor
"@skillcdn/serve": minor
"@skillcdn/cli": minor
"@skillcdn/brand": minor
"@skillcdn/web": minor
"@skillcdn/server": minor
---

SkillCDN is in beta. From this release on, moving to a newer release breaks nothing that is covered: the addresses, the names and inputs of the tools, the REST API, the SkillCDN Format, the options and exit codes of `skillcdn`, and the variables, the roles and the way up and back of an installation. What is going to change is announced a release ahead, in an entry that begins with `Deprecated:`, and both ways work until a minor takes the old one away: [what a release keeps](https://skillcdn.ai/docs/stability). What a package exports to a program that imports it may still change in a minor.

**To move an installation:** take a backup, get the files of this release and run `./install.sh` again, as [upgrading](https://skillcdn.ai/docs/upgrading) says. This release reads repositories by newer rules (`INDEX_VERSION` 26): an index is made again when its commit is next asked for, and the one from before answers until then. How much index an installation holds is bounded now, 4 GiB unless `INDEX_CAPACITY_BYTES` says otherwise: ask the database what yours holds before you update, and set the bound first where that is more. One that searches by meaning also bounds how much it embeds of repositories its operator does not list. The entries about both, under Breaking, say how.

**What changed for whom** is below, once for all the packages and the image: `image` marks what an installation runs.
