# ADR-0142: The line an agent is given to run has an entry point of its own

- Status: Accepted
- Date: 2026-12-04
- Builds on [ADR-0135](0135-a-line-printed-to-run-is-spelled-for-bash-zsh-and-powershell-alike-or-not-printed.md) (a line printed to run is spelled for every shell, or not printed), [ADR-0110](0110-the-reads-of-the-command-are-a-library-for-other-commands.md) (the reads as a library) and [ADR-0140](0140-the-address-scheme-and-the-rest-contracts-have-entry-points-that-load-only-what-they-need.md) (entry points that load only what they need), to whose point 1 it adds one name.

## Context

A program with commands of its own spells the lines it prints with `shellLine` of `@skillcdn/cli` (ADR-0135), and it prints such a line from commands that read no pack: the first line of what to run next, for one. Importing `@skillcdn/cli` for that one function loads the reads, and with them the whole of `@skillcdn/core`, zod and yaml: about a sixth of a second on a command an agent starts at every step, which ADR-0140 took off every other way of such a command.

Where a word has no spelling every shell takes, ADR-0135 has a sentence stand in place of the line. The command makes that sentence in two functions it did not export, so a program with commands of its own wrote the sentence again, in words that drift from the command's.

## Decision

1. **`@skillcdn/cli/line` is the line alone:** `shellLine`, the sentences that stand in its place, and `shellWord` for a program that still has it. It imports the address scheme of `@skillcdn/core` and nothing else: not the reads, not zod, not yaml.
2. **The sentences are exported:** `readOnWithoutLine(cursor)`, what stands in place of the line that reads on from a cursor, and `lineWithout(command, given)`, what stands in place of a line that names one thing of the pack. They say why no line is printed in the command's own words.
3. **The entry point is a part of the main one**, as ADR-0140 has it for core: `@skillcdn/cli` exports the same names from the same module, so a value from either is the same value. Tests hold that, and that the module imports `@skillcdn/core/address` alone.
4. **`@skillcdn/core/address` exports `hasForbiddenCodePoint`**, the check of the characters no part of an address may hold, which the line refuses a word for. The modules of the address scheme loaded it already; it adds no module to what the entry point loads.

## Consequences

- **Measured** on Windows 11, median of 21 runs, the import alone on Node.js 22.11 and 24.23: `@skillcdn/cli/line` 16 and 8 ms; `@skillcdn/cli` 282 and 164 ms.
- **The module of the line imports nothing that loads the reads.** A helper that needs more of core than the address scheme belongs to the main entry point alone.
- **The sentences are a public surface:** rewording one changes what another program prints, and is said in the changelog.
- **Rejected:**
  - moving `shellLine` into `@skillcdn/core`: how a shell reads a word is the command line's matter, which `core` holds nothing of;
  - an entry point of core for the text-safety check alone: an entry point for every module, which ADR-0140 rejected;
  - exporting the reason alone and leaving each program to build its sentences: the sentences are what drifted.
