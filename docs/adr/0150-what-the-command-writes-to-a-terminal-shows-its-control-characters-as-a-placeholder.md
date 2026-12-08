# ADR-0150: What the command writes to a terminal shows its control characters as a placeholder

- Status: Accepted
- Date: 2026-12-08
- Builds on [ADR-0055](0055-the-command-reads-a-pack-as-a-deployment-serves-it.md) (the command prints what a deployment serves) and [ADR-0124](0124-what-reaches-an-agent-is-bounded-in-bytes-on-either-route-and-a-part-says-what-a-page-says.md) (what reaches an agent is printed as it is).

## Context

Most of what the command writes is not its own: the text of a pack, which whoever can push to the repository writes, and the messages of a deployment. A file is text where it is UTF-8 without a NUL, so a pack's text may hold any other control character, and the command wrote it to standard output and standard error as it was.

A terminal takes ESC and the sequences it begins, BEL, the other C0 controls and the C1 controls as commands of its own. With them a file read at a terminal can set the window's title, erase a line or move the cursor back over what was printed, a line to run among it, hide text, make a link whose text shows another address, or set the clipboard where the terminal allows that. The same text read through a pipe is data for an agent or a script, which reads it byte for byte.

## Decision

1. **At a terminal, a control character is written as U+FFFD**, on standard output and standard error alike, whoever's text it is: every C0 control but a tab and a line feed, a carriage return but one directly before a line feed, DEL, and every C1 control (U+0080 to U+009F).
2. **Through a pipe, or into a file with `--out`, every byte goes as it is.**
3. **`src/bin.ts` says which output is a terminal**, by its `isTTY`, and `runCli` writes accordingly (`terminal` of what it is handed), so that a test holds it without a process. The protocol `skillcdn mcp` speaks over standard output is not text for a terminal and goes as it is.

## Consequences

- A read at a terminal shows where a pack holds a control character, and cannot change what the terminal shows of the rest.
- A pager that reads the output through a pipe gets the characters, as any reader of a pipe does: showing them is its choice.
- A carriage return alone, as an old file ends its lines, shows as a placeholder at a terminal.
- A program that prints the reads of `@skillcdn/cli` as a library prints them as it chooses, as before.
- **Rejected:**
  - the same at a pipe: an agent or a script would read other bytes than the pack holds;
  - refusing such text when a pack is indexed: a deployment would serve less than the pack, for what is a matter of where the text is shown;
  - dropping the characters without a trace, or writing them as `\x1b`: one hides that something was there, the other looks like text the pack wrote.
