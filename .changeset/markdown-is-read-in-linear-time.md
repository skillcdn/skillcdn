---
"@skillcdn/core": patch
---

Markdown with a very long link or picture that never closes, a long run of underscores, a long line under the first row of a table, or a long first line of a setext heading is outlined, searched, excerpted and paged in time that grows with its length. A line of such text took seconds to minutes in `outlineMarkdown`, `sectionsMatching`, `sectionBody`, `embeddedTextsOf` and `pageOfContext`. What is read from ordinary Markdown is unchanged, except that the text of a setext heading is now read from its first 1,000 characters, as much as a heading line may hold.
