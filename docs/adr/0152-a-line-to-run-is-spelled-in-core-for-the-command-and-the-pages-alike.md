# ADR-0152: A line to run is spelled in core, for the command and the pages alike

- Status: Accepted
- Date: 2026-12-08
- Builds on [ADR-0135](0135-a-line-printed-to-run-is-spelled-for-bash-zsh-and-powershell-alike-or-not-printed.md) (a line printed to run is spelled for every shell, or not printed) and [ADR-0142](0142-the-line-an-agent-is-given-to-run-has-an-entry-point-of-its-own.md), whose first rejected alternative, moving `shellLine` into `@skillcdn/core`, it takes: `@skillcdn/cli/line` stays as ADR-0142 has it, with the same function.

## Context

The pages give lines to run as well: the connection guide's `skillcdn use <pack>`, and the commands that add a server to a terminal client, whose address may hold `( ) ' ! *`. They spelled the address as it was until those lines were made to follow ADR-0135, and the pages may not import `@skillcdn/cli` (docs/architecture/workspaces.md), so the spelling was copied into `apps/web` with a note to keep the two the same.

ADR-0142 left `shellLine` in the command because how a shell reads a word was the command line's matter and core held none of it. Core holds the command's words already (`COMMAND_WORDS`, `COMMAND_OUTPUT_MAX_BYTES`), and a second user of the spelling has appeared.

## Decision

1. **`shellLine(words)` is written in `@skillcdn/core`**, exported by its main entry point and by `@skillcdn/core/address`, beside `hasForbiddenCodePoint`, which it refuses a word for. It is pure and loads nothing the address entry did not load.
2. **`@skillcdn/cli` and `@skillcdn/cli/line` export the same function**, so a value from any of them is the same value; the sentences that stand in place of a line, and the deprecated `shellWord`, stay the command's.
3. **The pages spell every line they give to run with it**, and keep no copy.

## Consequences

- A change to the spelling is made once, and the command and the pages cannot drift apart.
- No workspace gains an edge: the command and the pages both import core already.
- **Rejected:**
  - keeping a copy in the pages with a note: two spellings that a change to one leaves apart;
  - letting the pages import `@skillcdn/cli/line`: an edge from the pages to the command, for one function, and the command's package in the pages' dependencies.
