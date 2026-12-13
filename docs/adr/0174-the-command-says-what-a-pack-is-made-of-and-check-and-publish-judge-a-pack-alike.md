# ADR-0174: The command says what a pack is made of, and check and publish judge a pack alike

- Status: Accepted
- Date: 2026-12-13
- Builds on [ADR-0131](0131-the-commands-of-the-command-are-one-table-its-help-is-bounded-and-a-read-ends-with-the-line-that-reads-on.md) (the command's table and its bounded help), [ADR-0020](0020-a-check-role-reads-a-working-tree-with-the-indexer.md) (the check reads a working tree with the indexer) and [ADR-0173](0173-a-pack-of-the-directory-is-published-to-the-deployment.md) (a pack is published to the deployment, and one that holds no pack is refused).

## Context

An installation without a git host takes its packs over its REST API (ADR-0173), and the agent that writes one may have nothing but the command: no pack of skills that teaches the format, no web to search, and an installation whose pages it may not think to fetch. An agent given four loose notes, the command and a token published, changed, read back and pulled in ten calls; what it had to guess was everything before the publish:

- **The help never said what a pack is made of.** `skillcdn help format` answered that it is no command; the one hint was a line of `check`'s report.
- **`check` and `publish` judged the same directory differently.** Loose notes were `ok: no index diagnostics`, exit `0`, to `check`, and *holds no pack* to `publish`, which tested the review with a condition of its own, as the deployment did with a third copy.
- **"Not served: 4 files" said neither why nor what would serve them.**
- **The manifest was guessed**: that it is front matter with `name` and `description`, and that its body becomes rules, learned only from `rules: 70 characters` after writing one.
- **A document without headings was indexed with no sections, and nothing said so.**
- **The main help's `<pack>` showed `gh/<owner>/<repo>` alone**; that a pack of an installation is `local/<owner>/<name>` was in `help publish` only.

## Decision

1. **A topic of the help says what a pack is made of**: `skillcdn help pack`, read whole by whoever is about to write one. It says what a pack holds, the manifest (optional; its front matter between `---` lines, `description` required, the keys to know first, its body the rules an agent is given with every skill, and a first one), where documents are read from and what a document's title, description and sections are, what a skill is, what is never served, the loop (`check`, then a push or `skillcdn publish`, and `skillcdn pull` to continue) and where the full pages are (`/docs/<slug>` of a deployment, and the README of the installed package). A topic shares the words of `skillcdn help <word>` with the commands and never takes a command's name; a word after `help` that is neither, and a word that is no command, are answered with the commands and the topics. Tests hold it within 60 lines and 3,500 bytes, every command and page it names to one that exists, and its first manifest to one the reading rules take.
2. **The list names the topic and both kinds of address within its bound.** Its usage line is `skillcdn help <command>|pack`, and its `<pack>` sentence names `local/<owner>/<name>` beside `gh/<owner>/<repo>`. Four summaries and two sentences were reworded to make the room: the list stays within the 2,600 bytes of ADR-0131.
3. **What a pack is is judged once.** A directory holds a pack when it has a `SKILLCDN.md` at its root, a skill or a document. The report of a check computes it, and `reviewDirectory` answers it as `pack`, which the command's `publish` and the deployment read. A directory that holds none fails `check` with `1`: the report says so in the words a publish uses (`NO_PACK`), then what makes a pack in two lines (`WHAT_MAKES_A_PACK`), and the line its caller gives, which for the command is `skillcdn help pack says what a pack is made of.`; the command's `publish` stops on it with the same lines, and a deployment refuses it with them in its message. A manifest alone is a pack: it is what a client is told, its name, its description and its rules, and a start page or a README beside it is read; `check` passes it and notes `manifest_only`.
4. **What is not served says why**, a line a reason, from the scope the indexer read the directory with: Markdown or JSON outside the directories documents are read from, which the line names for the directory (those of the manifest that governs the files, `docs/` where none does, or the rule where several do); files of other kinds outside them; what `exclude` names; what a manifest that could not be read closes; what is hidden. `buildSnapshotIndex` tells a caller that asks of every file it does not serve, with the reason; the index is the same either way, so the reading rules keep their version. The lines name twelve paths in all, as the one line before them did. Beside them the report names the files that are served and never searched for their kind, pictures and originals left out, and the files over the read limit, which the line of files too large to search called readable before.
5. **A document that will be found badly is said so, in a note**: one without a heading, which is one section, so that a search answers with all of it and its outline is empty (`no_headings`), and one without a title, which is listed by its path alone (`no_title`); the document's line says which. It is a note and not a diagnostic, because such a document is served and read as written: a diagnostic would refuse the publish of a pack that agents can read, and a pack converted from originals may hold a short page that needs no heading. What makes a note is what the indexer computes already, the title and the outline; nothing else is guessed at. Notes travel in the answer to a publish.

## Consequences

- **`check` exits `1` on a directory that holds no pack**, where it exited `0`: a script that checks an empty directory, a folder of loose notes or a repository whose root manifest excludes `.` now fails, as a publish of it does. The image's `check` role is the same code.
- A deployment's refusal of an upload that holds no pack says what makes one, so that a publish by `tar` and `curl` is told it too.
- The report is longer by a line a reason not served, and a note where a document has no heading or no title.
- `@skillcdn/indexer` exports `NO_PACK` and `WHAT_MAKES_A_PACK`, and `DirectoryReview.pack`; `@skillcdn/core` exports `DEFAULT_DOCUMENT_DIRECTORIES`, which the reasons name.
- **Rejected:**
  - a command for the format (`skillcdn format`, `skillcdn pack`): a command does something, and the list is grouped by its readers;
  - aliases such as `help format` and `help documents`: the answer to a word that is no topic names the topic, one step away;
  - the whole topic in the indexer: the image's role has no help to name, so the indexer says the two lines that a directory without a pack needs and its caller adds where the rest is;
  - a manifest alone as no pack: it is what a client is told, ADR-0173 publishes it, and the note says what it lacks;
  - the reason a file is not served as a field of the index: a deployment would store, for every file of every commit, what only an author's report reads;
  - more notes from guesses, a short document or a long paragraph: not what the reading rules know;
  - moving the bound of the list: the room was found by rewording.
