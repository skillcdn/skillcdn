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

Beta. From this release on, a patch changes nothing of the addresses, the names and inputs of the tools, the REST API, the SkillCDN Format, the options and exit codes of `skillcdn`, or the variables, the roles and the way up and back of an installation; a minor takes away only what a release of the minor before announced, in an entry that begins with `Deprecated:`, while both ways worked. An installation moves up by running the new release and back by running the one before. What is covered, what is not and how something covered is changed is one page: https://skillcdn.ai/docs/stability.

What a package exports may still change in a minor, in an entry that begins with `Breaking:`. What the operator of an installation sees of a release now has entries of its own, named `image`, and a version has one changelog for the packages and the image together: https://skillcdn.ai/docs/changelog.
