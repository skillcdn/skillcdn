# ADR-0194: A search result names no section that holds nothing but its heading

- Status: Accepted
- Date: 2026-12-22
- Adds to [ADR-0063](0063-packs-of-documents-are-served-to-agents-through-structure-words-and-meaning.md) (a search result names the sections that matched) and to [ADR-0100](0100-a-name-joined-by-underscores-is-a-word-and-a-documents-sections-are-ranked-by-a-words-rarity-among-them.md) (how the sections of a document are ranked); what a section is does not change

## Context

A document result names up to two sections, each with the offset and the limit that read it. A section is the text from its heading line to the next heading of any level. So a heading that stands right above another heading opens a section that holds nothing: the heading of a chapter above its first part's, or the version of a changelog above `### Patch Changes`. Reading it returns the heading line, which the result has already printed.

Such a section is the first one named for the words of its heading. A section is ranked by its own heading, by the headings above it and by its text, in that order of weight, and the empty section is the only one whose own heading holds the words; the sections under it hold them in their path. It is embedded as well, as its heading path alone, so the search by meaning finds it too.

Asked of this repository's own documentation what changed in a version of a package, the search named `## 0.7.0`, ten characters, first for eight of the nine changelogs it answered with: one of the two places of each result was a read that says nothing. Of the 2,295 sections of the Markdown files of this repository, 176 hold nothing but their heading: 157 in the nine changelogs, where they are nearly half of the sections, and most of the others the heading of a chapter, or of a document cut by clause, right above its first part's.

## Decision

1. **A search result never names a section that holds nothing but its heading.** Such a section is the heading's own lines, one for `## Title`, the paragraph and the line under it for an underlined heading, with nothing but blank lines after them. A line of anything else, text, code, a comment or a link's definition, makes it a section to read, and the text before the first heading is always one. It is told from the text of the document when a result is made; nothing is kept for it.
2. **By the words, it leaves the candidates, and the sections under it stand in its place.** They carry its heading in their path, so its words find them, ordered by what else of the query they hold and then by their place in the document. The weight of each word among the sections of the document (ADR-0100) and the share of the query the document's words hold ([ADR-0138](0138-a-search-says-which-of-its-results-match-closely-and-says-so-when-none-does.md)) are reckoned over every section, as before.
3. **By the meaning, the first section under it that holds text is named in its place**: the first of the sections that follow it, as far as the next heading of its level or above. Where there is none, a heading at the end of a file or one above a heading of its own level, nothing is named for it; a section named for two reasons is named once.
4. **Everything else stays.** What a section is, the version of the sectioning, the outline, which states a document as it is and still lists the section with its offset and length, and what is embedded: the section keeps its vector, and a document is still found and ranked by it.
5. **The rule is one function of `@skillcdn/core`.** `sectionsMatching` and `matchSections` answer no such section, and `sectionsNamedFor` names the sections found by other means than their words. The search inside a mount, over a directory or a deployment's database (`@skillcdn/reader`), and the search across the packs of a deployment both call them.

## Consequences

- Both places of a result are passages to read. The question above names `0.7.0 > Minor Changes` and `0.7.0 > Patch Changes`; a query that matched by the text of sections answers as it did, which two queries compared before and after over this repository's documentation show.
- A result's offset and limit for a heading are always the outline's for the same heading.
- Under the heading of a chapter with many parts, a result names the best two by what else the query says, and the first two where it says nothing else. It does not say "the whole chapter": the outline of the file gives that, and the path of the result leads to it.
- A document found by a heading with nothing under it alone is a result without sections, with its path and its summary.
- No index is rebuilt and nothing is embedded again: the rule holds as soon as the code runs. A section that holds nothing but its heading still takes one of the places among the nearest sections the index answers.
- **Rejected:**
  - naming such a section with the length of everything under it, as the fragment of a link is resolved ([ADR-0082](0082-a-links-fragment-names-a-section-and-a-reference-is-resolved-to-it.md)): a result would give a heading another length than the outline gives it; the two sections of a result would overlap, the whole and a part of it; and the whole is what naming a section is there to spare, 23,000 characters for one version of the command's changelog and the file itself under a document's first heading. A reference names a clause somebody chose with what belongs to it; a search names the passage that matched;
  - changing what a section is, so that a heading without text is one section with the first under it: the sections are what quotations are checked against ([ADR-0083](0083-a-document-made-from-the-packs-documents-says-so-and-its-quotations-are-checked.md)), what references are resolved to and what the vectors are keyed by, so the reading rules and the version of the sectioning would move and every index would be embedded again, for a fault of what a result names;
  - leaving such a section out of what is embedded: the same embedding again, and a document whose chapter heading alone says a thing would lose the place its meaning gives it.
