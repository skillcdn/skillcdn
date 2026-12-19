---
"@skillcdn/core": patch
"@skillcdn/indexer": patch
"@skillcdn/cli": patch
---

A map that links more than 200 documents is read whole, and a pack that has one passes `skillcdn check` and can be published. A document, which is every file that is not a skill's, is now bounded by the number of its links alone: 2,000 links to Markdown files, 2,000 pictures and 2,000 links to other files, whatever number of files they name. A skill's `SKILL.md` and the Markdown files of its folder still name at most 200 files of each kind.

A file that passes a bound is reported as `reference_limit`, as before, and the message now says which bound with its number, that the rest of the links were not inspected, so that a dead link among them is not reported, and how to mend it. A document that passes one no longer makes the index partial, since every file under a document directory is indexed whether a link names it or not: the first line of `check`, the page of a pack and the notice of a tool result say that files are missing only when some are, or when a skill's links to Markdown files were cut.

The reading rules are version 23, so a deployment rebuilds each index as it is next asked for. In `@skillcdn/core`, `inspectMarkdownLinks` takes `{ document: true }` and answers `limits`, the bounds that were passed; `MarkdownLinkOptions` and `MarkdownLinkLimit` are new.
