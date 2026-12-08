import { hasForbiddenCodePoint } from "./text-safety.js";

// The line an agent or a person is given to run holds words they gave and words a pack names: a
// pack, an address, a path, the words of a search, a cursor. It is run in whichever shell they
// have, so a word is spelled as bash, zsh and PowerShell all read it, or the line is not given
// (ADR-0135). The command prints such lines and the pages show them (ADR-0152): one spelling.

/**
 * A word every shell takes as it is: no character any of them reads as more than a letter. Not
 * `@` first, which PowerShell reads as a variable to spread, nor `=` first, which zsh reads as
 * the path of a command; and no `.` after `-` first, where PowerShell cuts the word in two.
 */
const PLAIN_WORD = /^(?:[\w./+:][\w./@+:=-]*|-[\w/@+:=-]*)$/;
/** A single quote, as PowerShell reads one: its curly forms close a quoted word too. */
const SINGLE_QUOTE = /['‘-‛]/;
/** What a shell reads inside double quotes: `$`, a backtick, a backslash, `!`, and to PowerShell a curly double quote. */
const READ_IN_DOUBLE_QUOTES = /[$`\\!“-„]/;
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
 * Words as one line to run, each spelled so that bash, zsh and PowerShell all take it whole as it
 * is (ADR-0135). Nothing where a word has no spelling they all take: say what to run in a
 * sentence then, and give no line that one of them would read as something else.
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
