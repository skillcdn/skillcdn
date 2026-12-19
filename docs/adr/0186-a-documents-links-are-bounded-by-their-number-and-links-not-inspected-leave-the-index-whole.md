# ADR-0186: A document's links are bounded by their number, and links that were not inspected leave the index whole

- Status: Accepted
- Date: 2026-12-19
- Builds on [ADR-0076](0076-originals-travel-in-the-pack-and-the-repositorys-visibility-decides-who-reads-them.md) (the links of a file are inspected for its author) and [ADR-0174](0174-the-command-says-what-a-pack-is-made-of-and-check-and-publish-judge-a-pack-alike.md) (a pack with a diagnostic is not published); amends point 5 of [ADR-0082](0082-a-links-fragment-names-a-section-and-a-reference-is-resolved-to-it.md) (the limit counts the files)

## Context

A pack of one long original, cut into sections as the format asks, has a map for every chapter: a `README.md` with one line per file. A chapter of more than 200 files passed the bound of 200 Markdown files that a source file may name (ADR-0082). The map was reported (`reference_limit`) and the whole index was marked partial, so `check`, the page of the pack and every tool result said that files were missing from the index. None was: a file under a document directory is indexed whether or not a link names it, and every section was found by a search. And since a pack with a diagnostic is not published, a pack laid out as the format asks could not be published at all.

Two things were wrong. The bound by files was kept for documents because it "bounds the files a document can pull into what is read", and it does not: the files of a document directory are read anyway, and for the files outside one, which a link does make readable, it bounds each source file alone, so that two maps pull in twice as many; what bounds them together is the index's own limits of files and bytes. And one flag said two things: an index that left files out, and a file whose links were not all looked at.

## Decision

1. **A document's links are bounded by their number alone**: 2,000 links to Markdown files, 2,000 pictures and 2,000 links to other files in one source file, within the 262,144 characters that are inspected, whatever number of files they name. A document here is every source file that is not a skill's: a document, a README, the rules of a manifest.
2. **A file of a skill keeps the bound by files**: its `SKILL.md` and the Markdown files of its directory name at most 200 Markdown files, 200 pictures and 200 other files each, with at most 2,000 links to the Markdown files, as ADR-0082 has it. What a skill links to is returned with it as what an agent may read for the work, and a file outside its folder that it names is made readable for it.
3. **Links that were not inspected make the index partial only where they can leave a file out of it.** A document that passes a bound is reported and its index stays whole. A file of a skill whose links to Markdown files were cut, by the files named, by the links or by the length, marks the index partial as before. Pictures and other files make nothing readable, so passing their bound alone marks no index partial, for a skill either.
4. **The diagnostic names the bound and the mend.** `reference_limit` says each bound that was passed with its number, that the rest were not inspected, so that a dead link among them is not reported, and what follows: for a document, that every file under a document directory is still indexed; for a skill, that a file outside its folder that only those links name is not served. It ends with the mend: split the map or the file into smaller ones, or for a skill split the list over several of its files or name fewer. `inspectMarkdownLinks` of `@skillcdn/core` is told that a file is a document (`document`) and answers the bounds that were passed (`limits`).
5. **The reading rules move to version 23.** Which diagnostics an index carries, whether it is partial and how many files a document's references name all change, and an index made before says the old thing until it is rebuilt.

## Consequences

- A map lists every file of its folder, up to 2,000 links, and a pack laid out as the format asks passes `check` and is published.
- "Partial", on the first line of `check`, on the page of an address and in a tool's notice, says that files were left out, or that a skill's links were cut where they could have made one readable; a `reference_limit` on a document says something else, and no longer says that.
- What a document makes readable outside the document directories is bounded by the index's limits of files and bytes and by the eight edges a link is followed, no longer by 200 a source file; those limits were the only bound across several source files, and they mark the index partial when they leave a file out. A file keeps at most 2,000 references, as before.
- **A gap that is left:** a Markdown file outside the document directories that only a link past a document's bound names is not made readable, and nothing but the diagnostic on that document says so. Telling it from the usual case would take resolving the links the bound exists to leave alone.
- Every index is rebuilt under version 23 as it is next asked for, and served from the old one meanwhile ([ADR-0068](0068-a-mount-serves-the-last-indexed-commit-while-the-newest-is-not-ready.md)).
- **Rejected:**
  - a larger number in place of 200: a longer chapter passes it, and an index that is whole is still called partial;
  - environment variables for these bounds: they are work bounds of the parser, the same wherever a pack is read, so that `check` on an author's machine and a deployment agree without configuration;
  - a severity on diagnostics, so that a publish lets some through: `check` and `publish` judge a pack alike (ADR-0174), and a file whose links were not all inspected is still the author's to mend;
  - leaving the index whole for a skill as well: the links of a skill to Markdown files are what it may read beyond its folder, and one that is cut is something the index lacks.
