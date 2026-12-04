---
"@skillcdn/cli": patch
---

`@skillcdn/cli/line` is a new entry point for a command that prints a line to run without reading a pack ([ADR-0142](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0142-the-line-an-agent-is-given-to-run-has-an-entry-point-of-its-own.md)): `shellLine`, with the sentences that stand in place of a line where a word has no spelling every shell takes, `readOnWithoutLine(cursor)` and `lineWithout(command, given)`, which are now exported so that your command says what `skillcdn` says. It loads the address scheme of `@skillcdn/core` alone: about 16 ms to import where `@skillcdn/cli` takes about 280. The main entry point exports the same names, as the same values.
