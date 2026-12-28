---
"@skillcdn/core": patch
"@skillcdn/indexer": patch
"@skillcdn/cli": patch
---

A plain Markdown document without a front-matter `description` is described by the paragraph a Markdown renderer shows first, in three cases where it was not:

- Code indented by four columns under its title, with no fence, was taken for that paragraph. It is skipped as fenced code is; a line indented so right under a paragraph is still the paragraph's next line.
- A code fence, a comment or another HTML block that a list item opened and did not close stayed open after the item, so that the paragraph behind the list was skipped with it and the document had no description. Such a block ends with its item, and so does a fence that opens on the first line of an item, behind its mark.
- A line that begins with a number other than 1 and a period, right under a paragraph, was taken for the start of a list, which cut the description in front of it: `published in` and then `2019. It has two parts.` on the next line. Under a paragraph a numbered list begins only at 1, and any other number is the paragraph's next line.

`summarizeMarkdown` of `@skillcdn/core` answers that description, an index carries it, and `skillcdn check`, `browse` and `find` over a directory show it at once. An index is read again under these rules (`INDEX_VERSION` 26) when its commit is next asked for; until then the one that is kept is served.
