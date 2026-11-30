# ADR-0135: A line printed to run is spelled for bash, zsh and PowerShell alike, or not printed

- Status: Accepted
- Date: 2026-12-01
- Builds on [ADR-0131](0131-the-commands-of-the-command-are-one-table-its-help-is-bounded-and-a-read-ends-with-the-line-that-reads-on.md) (what a read prints to be run is a whole line) and [ADR-0110](0110-the-reads-of-the-command-are-a-library-for-other-commands.md) (the reads as a library). It amends point 6 of ADR-0131: a page names its cursor where the line has no spelling.

## Context

The lines a read prints to be run hold words its reader gave and words the pack names: the pack, a folder, the words of a search, a cursor. They were spelled for bash alone: a word of letters, digits and `@%+=:,./~-` as it is, any other in single quotes, a single quote inside it as `'\''`.

An agent runs the line in whichever shell it has, and on Windows that is often PowerShell. Run behind a program that prints its arguments, in bash 3.2, 5.2 and 5.3, zsh 5.9, Windows PowerShell 5.1 and PowerShell 7.6:

- `~/x` reached the program as a home directory in bash, zsh and PowerShell 7, and `=ls` as the path of a command in zsh.
- `@docs` did not reach it in PowerShell, which reads a variable to spread: the read was then of something else, and nothing said so. `-a.b` reached it as two words.
- `'it'\''s'` did not parse in PowerShell, and no spelling of a single quote inside single quotes is taken by both: PowerShell's `'it''s'` is `its` to bash.
- Windows PowerShell writes the words on one line for the program to read back, a double quote unescaped: `'a"b' c` reached the program as the one word `ab c`. A word with a space in it that ends in a backslash runs into the next the same way, and an empty word is not handed on.

## Decision

1. **A word of a line printed to run is spelled so that bash, zsh and PowerShell all take it whole, expanding nothing in it.** As it is where every character is a letter to all three: letters, digits and `_ . / + : = @ -`, not `@` or `=` first, and no `.` in a word that begins with `-`. Else in single quotes, inside which none of them reads anything. In double quotes where it holds a single quote, straight or curly, and nothing that is read inside them: `$`, a backtick, a backslash, `!`.
2. **Where a word has no spelling all three take, the line is not printed.** That is a word with a single quote beside one of those; a double quote; a backslash ending a word with a space in it; an empty word; a character that does not show. A sentence stands in the place of the line and says what to run: the command its reader ran, with the cursor, which a page then names; for a skill's folder, the command and what it is given.
3. **`shellLine(words)` of `@skillcdn/cli` makes the line**, and answers nothing where it has no spelling. The command and the lines `readPack` makes by default use it, and so does a program that makes its own. `shellWord` stays for a program that has it, in the same spelling, and where the line has none as bash and zsh take the word.

## Consequences

- A line that is printed runs as it is in any of the three, and names what the read named.
- More words are quoted than bash needs: a path with `~`, `,` or `%`, or with a letter outside ASCII, is in single quotes.
- For the rare word without a spelling its reader writes the line, from a sentence that gives it the cursor. The command its reader ran is one its shell took.
- The command prompt of Windows, which reads no single quotes, is not served. Bash on Windows rewrites a word that begins with `/` into a path of Windows before a program sees it, whatever its quotes; a path of a pack does not begin so, and a directory given so reached the command rewritten.
- **Rejected:**
  - the spelling of bash wherever the three share none: a line one shell reads as something else is worse than none, and some of its words are the pack's;
  - asking the environment which shell runs the command: it does not say, and a line is carried from one shell to another;
  - a line for each shell: every page would end with two, and its reader would choose;
  - `shellWord` answering nothing: a program that puts the word into a template would print `undefined` and be told of nothing ([ADR-0058](0058-the-published-packages-share-one-version.md)).
