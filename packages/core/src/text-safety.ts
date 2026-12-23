/**
 * What never belongs in a name we accept, store or display, beside a variation selector (below):
 * control characters, the separators of lines and paragraphs, the marks of an annotation, and
 * whatever Unicode says a reader is shown nothing for, which is where the characters stand that
 * make one string look like another: the zero-width ones, those that change the direction, the
 * fillers and the tags, which spell text no reader sees.
 */
const FORBIDDEN =
  /[\p{Cc}\u2028\u2029\ufff9-\ufffb]|(?!\p{Variation_Selector})\p{Default_Ignorable_Code_Point}/u;

/**
 * A variation selector says how the character before it is drawn: an emoji in colour, an
 * ideograph or a Mongolian letter in one of its forms. One after a character is part of it; one
 * after another selector, or with nothing before it, selects nothing, and a run of them is a way
 * to carry text unseen.
 */
const SELECTS_NOTHING = /(?:^|\p{Variation_Selector})\p{Variation_Selector}/u;

/** True when the string is malformed UTF-16 or contains a forbidden code point. Linear in the input. */
export function hasForbiddenCodePoint(value: string): boolean {
  return !value.isWellFormed() || FORBIDDEN.test(value) || SELECTS_NOTHING.test(value);
}

/**
 * The start of `text` that is at most `length` UTF-16 code units long, and a unit shorter where
 * that length would end between the two halves of a character outside the Basic Multilingual
 * Plane: a text cut at a limit stays as well formed as the text it was cut from, which encoding it
 * in a URL and storing it in a JSON column of the database both need.
 */
export function cutWhole(text: string, length: number): string {
  if (text.length <= length) {
    return text;
  }
  const last = text.charCodeAt(length - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? length - 1 : length);
}
