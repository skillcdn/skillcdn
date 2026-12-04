import { hasForbiddenCodePoint } from "@skillcdn/core/address";

// `@skillcdn/cli/line` (ADR-0142): the line an agent is given to run and what stands in its
// place where it has none, for a program that starts often and prints such a line without
// reading a pack. It loads the address scheme of `@skillcdn/core` and nothing else: not the
// reads, not zod, not yaml. Every name here is also exported by the main entry point, as the
// same value.

// The lines a read prints for an agent to run hold words the agent gave and words the pack
// names: a pack, a path, the words of a search, a cursor. An agent runs a line in whichever
// shell it has, so a word is spelled as bash, zsh and PowerShell all read it (ADR-0135).

/**
 * A word every shell takes as it is: no character any of them reads as more than a letter. Not
 * `@` first, which PowerShell reads as a variable to spread, nor `=` first, which zsh reads as
 * the path of a command; and no `.` after `-` first, where PowerShell cuts the word in two.
 */
const PLAIN_WORD = /^(?:[\w./+:][\w./@+:=-]*|-[\w/@+:=-]*)$/;
/** A single quote, as PowerShell reads one: its curly forms close a quoted word too. */
const SINGLE_QUOTE = /['\u2018-\u201b]/;
/** What a shell reads inside double quotes: `$`, a backtick, a backslash, `!`, and to PowerShell a curly double quote. */
const READ_IN_DOUBLE_QUOTES = /[$`\\!\u201c-\u201e]/;
/**
 * Whether Windows PowerShell hands a program something else than the word, whatever its quotes:
 * it writes the words on one line for the program to read back, a double quote unescaped, a
 * backslash that ends a word with a space in it right before the quote that closes the word,
 * and an empty word not at all.
 */
const lostOnTheWay = (word: string): boolean =>
  word.length === 0 || word.includes('"') || (/\s/.test(word) && word.endsWith("\\"));

/**
 * A word spelled so that bash, zsh and PowerShell all take it whole, expanding nothing in it: as
 * it is where it is plain, else in single quotes, inside which none of them reads anything. A
 * single quote has no spelling inside those that all take, so a word that holds one is in double
 * quotes, inside which none reads anything of a word without `$`, a backtick, a backslash or
 * `!`. Nothing for a word that holds a single quote and one of those, for one Windows PowerShell
 * does not hand on as spelled, and for one with a character that does not show.
 */
function spelled(word: string): string | undefined {
  if (lostOnTheWay(word) || hasForbiddenCodePoint(word)) {
    return undefined;
  }
  if (PLAIN_WORD.test(word)) {
    return word;
  }
  if (!SINGLE_QUOTE.test(word)) {
    return `'${word}'`;
  }
  return READ_IN_DOUBLE_QUOTES.test(word) ? undefined : `"${word}"`;
}

/**
 * Words as one line an agent is given to run, each spelled so that bash, zsh and PowerShell all
 * take it whole as it is (ADR-0135): for a `nextPart` or a `browseFolder` of your own. Nothing
 * where a word has no spelling they all take: say what to run in a sentence then, and print no
 * line that one of them would read as something else.
 */
export function shellLine(words: readonly string[]): string | undefined {
  const line: string[] = [];
  for (const word of words) {
    const one = spelled(word);
    if (one === undefined) {
      return undefined;
    }
    line.push(one);
  }
  return line.join(" ");
}

/**
 * @deprecated A line is made by {@link shellLine}, which says when a word has no spelling that
 * every shell takes. This answers a word in the spelling of the line, and where the line has
 * none, as bash and zsh take it, which PowerShell does not.
 */
export const shellWord = (word: string): string =>
  spelled(word) ?? `'${word.replaceAll("'", `'\\''`)}'`;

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
