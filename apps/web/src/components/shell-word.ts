import { hasForbiddenCodePoint } from "@skillcdn/core";

// A line the pages give someone to run, or give them to tell an agent to run, names an address,
// whose ref and path keep `( ) ' ! * ~` as they are and percent-encode the rest. A person or an
// agent runs it in whichever shell they have, so a word of it is spelled as bash, zsh and
// PowerShell all take it whole, or the line is not given (ADR-0135). This is the spelling of
// `shellLine` of `@skillcdn/cli`, which the pages may not import (docs/architecture/workspaces.md):
// keep the two the same.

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
 * a double quote, a backslash that ends a word with a space in it, an empty word.
 */
const lostOnTheWay = (word: string): boolean =>
  word.length === 0 || word.includes('"') || (/\s/.test(word) && word.endsWith("\\"));

/**
 * The word spelled so that bash, zsh and PowerShell all take it whole, expanding nothing in it:
 * as it is where it is plain, else in single quotes, else, holding a single quote, in double
 * quotes when nothing in it is read there. Nothing where no spelling is taken by all three:
 * leave the line out then, and say in words what to run.
 */
export function shellWord(word: string): string | undefined {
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
