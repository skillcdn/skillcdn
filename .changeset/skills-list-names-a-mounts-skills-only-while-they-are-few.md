---
"@skillcdn/serve": minor
"@skillcdn/cli": minor
"@skillcdn/core": patch
"@skillcdn/reader": patch
"@skillcdn/indexer": patch
"@skillcdn/client": patch
---

Breaking: `skills/list` of the MCP skills extension names the skills of a mount only while their names and descriptions come to at most 4,000 characters together. Over that it answers no entry, on every page, and `resources/list` with it. A host that implements the extension gives its model a name and a description for every listed skill in every request, within a budget every skill of the session shares, so a large pack cost every request and took the room of the other skills' descriptions.

Nothing else of the extension changes. Every skill is answered by its URI as before (`skills/get`, `resources/read`, `resources/directory/read`), the tools find and load it, and `GET /api/v1/listing/<address>` names every skill whatever `skills/list` does. The rule is all or nothing and the bound is no setting: a pack lists the same skills at every deployment and from the command.

What to do about it: a program that took a pack's skills from `skills/list` reads them from the REST listing, or by their URIs, where it needs them all. To have skills listed by a host, connect the address of a folder whose skills fit (`.../gh/<owner>/<repo>/<folder>`), or shorten the descriptions: what a skill does and when to use it, in the first sentence.

- `@skillcdn/serve`: `createMountServer` answers `skills/list` and `resources/list` by this rule; the REST routes are as they were.
- `@skillcdn/cli`: `skillcdn mcp` and `skillcdn serve` serve it; `skillcdn skills` prints every skill, as before.
- `@skillcdn/core`: the new `fitSkillListing` says whether the skills of a mount are named, with the two numbers it goes by, and `SKILL_LISTING_MAX_LENGTH` is the bound.
- `@skillcdn/reader`: `Reader.listSkills` takes `bounded`, which answers as `skills/list` does; without it, it answers every skill, as before.
- `@skillcdn/indexer` and `@skillcdn/client` carry the pages that say so.
