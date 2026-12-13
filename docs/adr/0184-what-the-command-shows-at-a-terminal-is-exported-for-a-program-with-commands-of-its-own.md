# ADR-0184: What the command shows at a terminal is exported for a program with commands of its own

- Status: Accepted
- Date: 2026-12-14
- Builds on [ADR-0150](0150-what-the-command-writes-to-a-terminal-shows-its-control-characters-as-a-placeholder.md) (what the command writes to a terminal shows its control characters as a placeholder) and [ADR-0142](0142-the-line-an-agent-is-given-to-run-has-an-entry-point-of-its-own.md) (the line an agent is given to run has an entry point of its own), to whose point 1 it adds one name

## Context

The command writes the text of a pack, and a deployment's messages, through `shownAtTerminal` where its output is a terminal: a control character in it is shown as U+FFFD instead of being taken by the terminal as a command of its own, one that sets the window's title, moves the cursor back over a line to run, hides text, makes a link that shows another address or sets the clipboard. Through a pipe every byte goes as it is (ADR-0150).

A program with commands of its own prints the same text with the reads of `@skillcdn/cli` (ADR-0110), and ADR-0150 left it to print them as it chooses. The function was not exported, so such a program either wrote the text to a terminal as it is or wrote the rule again, in a copy that drifts from the command's. Such a program wraps everything it writes, as the command does, in the one module that holds the process, which is the module that must not load the reads (ADR-0142).

## Decision

1. **`shownAtTerminal(text)` is exported by `@skillcdn/cli/line`**, and by the main entry point as the same value. It is the function the command writes through, with the rule of ADR-0150 point 1.
2. **The module of the rule imports nothing**, so the line entry point still loads the address scheme of `@skillcdn/core` and nothing else. A test holds both.
3. **When to call it is the caller's**, as ADR-0150 point 3 has it for the command: where its output is a terminal, never through a pipe or into a file.

## Consequences

- A program with commands of its own shows a pack's text at a terminal as the command does, with an import from the entry point it may already have for the line, and keeps no copy of the rule.
- **The rule is a public surface:** a change to which characters are replaced changes what another program shows, and is said in the changelog.
- **Rejected:**
  - an entry point of its own for the one function: a third entry point to the package for a rule that loads nothing, where the light one is already imported by the programs that need it;
  - leaving each program to copy the rule: the copies drift, as the sentences of ADR-0142 did;
  - moving the rule into `@skillcdn/core`: what a terminal takes as a command is the command line's matter, which `core` holds nothing of, as ADR-0142 said of the line.
