# ADR-0136: A search says of a result what choosing needs, and the next step once

- Status: Accepted
- Date: 2026-12-01
- Builds on [ADR-0034](0034-a-tool-result-is-the-text-written-for-the-model.md) (a result is the text written for the model), point 4 of [ADR-0055](0055-the-command-reads-a-pack-as-a-deployment-serves-it.md) (the command's words are the tools' words), [ADR-0110](0110-the-reads-of-the-command-are-a-library-for-other-commands.md) (the reads as a library) and point 6 of [ADR-0131](0131-the-commands-of-the-command-are-one-table-its-help-is-bounded-and-a-read-ends-with-the-line-that-reads-on.md) (what a read prints to be run is a whole line). It changes what a search inside a mount prints of a result.

## Context

A search inside a pack is the read an agent makes before a task, to find the skill to load. Its reader does one thing with the answer: it chooses, a result to load or none. The answer said of every result everything the search knew: the description as far as 360 characters, cut wherever that fell, and up to five matching files, a line each with the whole path and the title. Measured on the public reference pack with the command (2026-12-01):

- **Most of an answer was not what its reader chose by.** Five results for a question were 2,908 bytes, of which the one loaded was the first. Ten results for three words were 8,853 bytes. Five from a directory, by words alone, were 5,026, about half of it the lines of matching files.
- **The answer did not say what to do with a result.** A tool's description tells a client of `load_skill`; whoever runs a command was told nothing, so a program that prints this read under commands of its own put two sentences of some 300 bytes above every search to say how a result is loaded.

## Decision

1. **A result says what choosing needs:** what it is, its name, the path that loads or reads it, and the start of its description or summary, at most 160 characters (`SEARCH_BRIEF_DESCRIPTION_MAX_LENGTH`). Every result alike, whatever its place.
2. **A skill's matching files are one line:** the first three by their paths in the skill's folder, which the line above names, and the count of the rest (`Matching files in its folder: references/style.md (1 more)`). That a file matched says why a skill is among the results when its description does not; which file, and what it is called, the skill says once it is loaded.
3. **A document's sections stay as they are.** A section's line is the address of the next read, its offset and its limit, and its excerpt is the passage that matched ([ADR-0063](0063-packs-of-documents-are-served-to-agents-through-structure-words-and-meaning.md)).
4. **The tool and the command say the same.** `search_repo` answers as `skillcdn find` prints, and its input does not grow: what a model wants more of is `load_skill` or `browse_repo`, and the REST API answers everything as data.
5. **`skillcdn find --full` prints everything the search knows of a result,** as a search printed until now, for a person who wants to see the search itself; the next page is asked for with it. `full` of the `find` read of `readPack`, and of `renderFindResult` (`FindRendering`), is the same for a program.
6. **The next step is said once.** Where a search found a skill and its reader runs a line, the results of its first page are followed by `Load the one that fits, or go on without one where none does: <line>`, the line being the command that loads a skill from the pack as it was given, with `<its path>` where the path goes (`loadFound` of `ToolWords` and of the options of `readPack`, by default `<words.load> <its path>`). A page read from a cursor does not say it again. A tool result does not say it, a search that found documents alone has nothing to load, and a search that found nothing says what it said.
7. **With the measure of a match ([ADR-0138](0138-a-search-says-which-of-its-results-match-closely-and-says-so-when-none-does.md)),** a loose match keeps its one line, which says what counts against it, and `--full` adds below it what the search knows of it. The next step is said where a skill on the page is not loose: where the search has grounds against every skill it found, its first sentence says so, and a line that says to load one would say the opposite.
8. **A listing and the search across the packs are as they were.** A listing has no words to choose by and is the read that says every skill with its description; a result across the packs is chosen with its pack, which is another question.

## Consequences

- **The same searches, in bytes:** 1,804 where there were 2,908 (20 lines as before), 4,904 where there were 8,853 (43 lines for 71), and 2,517 where there were 5,026 (25 lines for 46). Five results of a pack of documents are 4,857 where they were 5,056: their weight is their sections, which are kept.
- **`--full` prints what a search printed**, and the next step with it.
- **The text of `search_repo` changes** with no change of its schema or of the REST API: a client's model reads shorter results, and a program that read the text for the titles of the matching files reads the `files` of a skill in the REST answer instead.
- **A program that prints the read through `readPack`** prints the shorter results and the next step in its own words when it takes the version, and what it said above a search of how a skill is loaded can go.
- **Whether a result fits is said by [ADR-0138](0138-a-search-says-which-of-its-results-match-closely-and-says-so-when-none-does.md),** where the deployment or the command can judge it; where it cannot, the line says that none may fit.
- **Rejected:**
  - the first result in full and the others by their first sentence: a place is not a fit, and the others are what is read exactly when the first is wrong, which is when a search is asked again; a first sentence has no boundary that holds in every language a pack is written in, and a description whose first sentence is long would be cut nowhere;
  - leaving the matching files out: a skill that is here for a file alone would look like a result its description does not explain;
  - fewer results on a page: a result now costs some 250 bytes, and a page that ends before the one that fits is the second search this is meant to save;
  - an argument of `search_repo` for everything: every connection would carry it in the tool's schema, and nothing a model chooses by is missing;
  - a command of its own for the whole of a result: the whole of a skill is `skillcdn skill`, and of a folder `skillcdn browse`;
  - the command that loads it under every result: the same words five times, where one line and the paths say it;
  - the next step on every page, or in a tool result: its reader has been told.
