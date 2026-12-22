---
"@skillcdn/core": patch
"@skillcdn/indexer": patch
"@skillcdn/cli": patch
---

A document that opens with a list whose items run over several lines is described by its first paragraph, where it was described by the second line of an item. The description of a plain Markdown document is the first paragraph after its title, with lists and quotes skipped on the way; only the line that opens an item was skipped, so the line that carries an item on, indented under its text or not, and the second paragraph of an item were taken for that paragraph. The same holds for a numbered list, for an item under an item, and for the line that carries a quote on without its `>`. A paragraph written right under a list or a quote, with no blank line between them, is part of it, as a Markdown renderer shows it, and is no longer the description.

- `@skillcdn/core`: `summarizeMarkdown` answers that description.
- `@skillcdn/indexer`: an index carries it for every document without a front-matter `description`, and for a README that introduces a folder. The version of the reading rules is 24, so a commit indexed before is indexed again when it is next asked for, and is served from the index it has until then.
- `@skillcdn/cli`: `skillcdn check`, `browse` and `find` over a directory show it at once, since they read the directory each time.
