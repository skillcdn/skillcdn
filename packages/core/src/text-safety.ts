/**
 * Code points that never belong in a name we accept, store or display: control characters, and
 * invisible or direction-changing characters that make one string look like another.
 */
function isForbiddenCodePoint(codePoint: number): boolean {
  return (
    codePoint <= 0x1f || // C0 controls
    (codePoint >= 0x7f && codePoint <= 0x9f) || // DEL and C1 controls
    codePoint === 0xad || // soft hyphen
    codePoint === 0x34f || // combining grapheme joiner
    codePoint === 0x115f || // Hangul choseong filler
    codePoint === 0x1160 || // Hangul jungseong filler
    codePoint === 0x180e || // Mongolian vowel separator
    (codePoint >= 0x200b && codePoint <= 0x200f) || // zero-width characters, LRM, RLM
    (codePoint >= 0x2028 && codePoint <= 0x202e) || // line and paragraph separators, bidi embeddings
    (codePoint >= 0x2060 && codePoint <= 0x2069) || // word joiner, invisible operators, bidi isolates
    codePoint === 0x3164 || // Hangul filler
    codePoint === 0xfeff || // byte order mark
    codePoint === 0xffa0 || // halfwidth Hangul filler
    (codePoint >= 0xfff9 && codePoint <= 0xfffb) || // interlinear annotation characters
    (codePoint >= 0xe0000 && codePoint <= 0xe007f) // tags, which spell text no reader sees
  );
}

/**
 * A variation selector says how the character before it is drawn: an emoji in colour, an
 * ideograph in one of its forms. One after a character is part of it; one after another selector,
 * or with nothing before it, selects nothing, and a run of them is a way to carry text unseen.
 */
const isVariationSelector = (codePoint: number): boolean =>
  (codePoint >= 0xfe00 && codePoint <= 0xfe0f) || (codePoint >= 0xe0100 && codePoint <= 0xe01ef);

/** True when the string is malformed UTF-16 or contains a forbidden code point. Linear in the input. */
export function hasForbiddenCodePoint(value: string): boolean {
  if (!value.isWellFormed()) {
    return true;
  }
  let selected = true;
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (isForbiddenCodePoint(codePoint)) {
      return true;
    }
    const selector = isVariationSelector(codePoint);
    if (selector && selected) {
      return true;
    }
    selected = selector;
  }
  return false;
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
