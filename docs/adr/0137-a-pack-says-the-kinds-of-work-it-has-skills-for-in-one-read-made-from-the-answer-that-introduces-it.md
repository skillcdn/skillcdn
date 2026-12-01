# ADR-0137: A pack says the kinds of work it has skills for in one read, made from the answer that introduces it

- Status: Accepted
- Date: 2026-12-01
- Builds on [ADR-0055](0055-the-command-reads-a-pack-as-a-deployment-serves-it.md) (the reads of the command), [ADR-0110](0110-the-reads-of-the-command-are-a-library-for-other-commands.md) (the reads as a library), [ADR-0112](0112-the-folders-a-client-is-told-of-share-the-room-and-none-is-left-out-while-its-path-fits.md) (the folders a client is told of) and [ADR-0121](0121-the-command-writes-the-table-of-a-packs-skills-into-its-readme.md) (the first sentence of a description).

## Context

An agent with a job asks one thing of a pack before any other: is this a kind of work the pack has a skill for? A search does not answer it. It names what is nearest with no measure of whether it fits, so an agent either searches before every job, most of which have no skill, or guesses where a skill is likely and searches there alone.

A client that connects over MCP is told the pack's folders, each with what it holds and as much of its description as the room allows ([ADR-0112](0112-the-folders-a-client-is-told-of-share-the-room-and-none-is-left-out-while-its-path-fits.md)). A reader with a shell had no read for it short of `skillcdn skills`, which prints every skill: 17,187 bytes for the public reference pack. The reference console wrote a read of its own, the first sentence of each folder's description on a line, within 1,500 characters. Three things were wrong with leaving it there:

- **Every other consumer of the packages would write it again**, with a rule of its own for what a line is.
- **The repository had two rules for the first sentence of a description.** The table of a README ends one before a capital, a digit, a quote or a parenthesis; the console's read before a capital alone.
- **Neither rule found the end of a sentence in a script that has no capitals.** A folder described in Korean was said by its whole description, cut where the room ended, and the table of a README did the same to a skill.

## Decision

1. **The kinds of work are a read of the mount, made from the one answer that introduces it** (`GET /api/v1/mount/<address>`, the overview of the reader). `kindsOf` of `@skillcdn/core` takes the catalog a connection's instructions are written from and answers a line for every folder of the mount that holds skills and describes itself, in path order, and a line for every skill no such folder holds, so that every skill the answer names is behind some line. A job of none of the kinds is then one the pack has no skill for. No search is made and no second request.
2. **A line is the path as a read takes it and the first sentence of the description**, without its full stop: a folder with its closing slash, as a connection names it, a skill by the path of its `SKILL.md`. A pack in the format writes that sentence as the jobs the folder's skills do, in the words they are asked for with.
3. **The first sentence has one rule, in `core`** (`firstSentence`): it ends at a mark followed by a space and a capital, a digit, a quote, a parenthesis or a letter of a script that has no capitals, at a full-width mark, or at the end. The table of a README takes it from there. A mark inside a name, `v1.2` or `e.g. this`, ends none.
4. **The lines stay within 1,500 characters** (`KINDS_MAX_LENGTH`). Where they do not fit whole, every line is cut to one length, the greatest that fits, so that none is said at another's cost; where they do not fit at forty characters each, as many as do are said and a last line counts the rest. The bound is of the lines: the first line and the one that says how a job goes on stand beside it.
5. **The read says what it does not cover.** The answer it is made from names a mount's first 50 folders and 200 skills. Skills behind no line are counted in a line of their own, and the sentence that a job of none of the kinds needs no search is said only where every skill is behind a line that was said.
6. **The command prints it as `skillcdn skills --kinds`**, and `readPack` of the library answers it as `{ read: "kinds" }` with the reads named in the caller's words (`renderKinds`). With `--json` it prints the kinds as data, each sentence whole: the API has no route whose answer this is, and a reader with a shell and no package would otherwise apply the rule again.
7. **`skillcdn check` prints the lines** before what a client is told on connect, with what they come to of the bound and what the bound cost them, so that an author sees which sentence of a folder's description an agent chooses by.

## Consequences

- **The read is small.** For the public reference pack the eight lines come to 1,443 characters and the whole read to 1,779 bytes, a tenth of the listing.
- **A pack is found by what its folders say first.** A folder whose description does not begin with its jobs hides its skills from this read; the format's guide says so, and `check` shows the line.
- **The table of a README changes for a description in a script without capitals**: its row is the first sentence where it was the whole description cut at 200 characters. `skillcdn catalog --check` reports such a region as stale until it is written again.
- **No tool and no route were added.** Over MCP the connection's instructions already introduce the folders, and a second text of the same would be paid for by every client; a program that holds the mount's answer calls `kindsOf` on `catalogStateOf` of it. Should a client without the instructions need the read, it is a tool over the same function.
- **Rejected:**
  - a field of the manifest that states the sentence: one more thing for an author to keep true beside the description, which already says it, and nothing a reader of the folder's listing sees;
  - the kinds in the connection's instructions in place of the folders' lines: the 2,000 characters are shared with what the instructions say of the reads, and the folders' lines carry counts and names the kinds do not need;
  - a rule that splits sentences by language: a description says its language nowhere, and the script of the letter after the mark is enough.
- **Not seen yet:** a pack whose folders nest two deep under the mount, where the first level says nothing of itself and every skill is then a line of its own.
