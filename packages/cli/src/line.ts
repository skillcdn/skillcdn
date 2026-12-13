import { shellLine } from "@skillcdn/core/address";
import { shownAtTerminal } from "./terminal.js";

// `@skillcdn/cli/line` (ADR-0142): the line an agent is given to run and what stands in its
// place where it has none, for a program that starts often and prints such a line without
// reading a pack, and what such a program writes as a terminal is to show it (ADR-0184). It
// loads the address scheme of `@skillcdn/core` and nothing else: not the reads, not zod, not
// yaml. Every name here is also exported by the main entry point, as the same value.

// The lines a read prints for an agent to run hold words the agent gave and words the pack
// names: a pack, a path, the words of a search, a cursor. They are spelled by `shellLine` of
// `@skillcdn/core`, which the pages spell their lines with too (ADR-0135, ADR-0152).

export { shellLine };

// What a program writes at a terminal holds text that is not its own, a pack's above all: the
// command writes it through `shownAtTerminal` where the output is a terminal and as it is
// through a pipe (ADR-0150), and a program with commands of its own does the same with the
// same function.

export { shownAtTerminal };

/**
 * @deprecated A line is made by {@link shellLine}, which says when a word has no spelling that
 * every shell takes. This answers a word in the spelling of the line, and where the line has
 * none, as bash and zsh take it, which PowerShell does not.
 */
export const shellWord = (word: string): string =>
  shellLine([word]) ?? `'${word.replaceAll("'", `'\\''`)}'`;

/** Why a line is not printed for an agent to run, said beside what stands in its place. */
const NO_SPELLING = "a word of it has no one spelling that bash, zsh and PowerShell all take whole";

/**
 * What stands in place of the line that reads on from a cursor where the line has no spelling:
 * the cursor, and what to give it to. Its reader ran the command, so it has the other words.
 * For a `nextPart` of your own, where {@link shellLine} answers nothing.
 */
export const readOnWithoutLine = (cursor: string): string =>
  `the command you ran, with --cursor ${shellLine([cursor]) ?? JSON.stringify(cursor)} in place of any it had, each word quoted for your shell. No line is printed to run: ${NO_SPELLING}.`;

/**
 * What stands in place of a line that names one thing of the pack where the line has no
 * spelling, worded to stand where the line does, inside a sentence: the command's own words,
 * and what its reader gives it, as the read names it and as the words before "quoted" end: one
 * thing with its comma (`this skill's folder,`), several with "each" (`the pack and the path of
 * its SKILL.md, each`). For a `browseFolder` or a `readFile` of your own.
 */
export const lineWithout = (command: string, given: string): string =>
  `${command} with ${given} quoted for your shell (no line is printed to run: ${NO_SPELLING})`;
