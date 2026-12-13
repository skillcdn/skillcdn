import { hasForbiddenCodePoint } from "@skillcdn/core";

// Where a client is, as the proxy or CDN in front of the deployment names it (ADR-0166): the
// country is a code, read by `normalizeCountry`; the region and the city are free text, read
// here. Both are read from a trusted proxy alone, like the address, and are only ever shown to
// the person they are about.

/** How long the name of a region or a city may be. */
export const MAX_PLACE_LENGTH = 80;
/** Past this a header is no name of a place, whatever it decodes to. */
const MAX_HEADER_LENGTH = 1024;

/** C0 controls, DEL and the C1 controls: nothing of a name. */
const isControl = (code: number): boolean => code <= 0x1f || (code >= 0x7f && code <= 0x9f);

const withoutControls = (text: string): string =>
  Array.from(text)
    .filter((character) => !isControl(character.codePointAt(0) ?? 0))
    .join("");

/**
 * A header's value as the bytes it arrived as, when it holds no character past U+00FF: an HTTP
 * header is read one byte a character, so a name sent as UTF-8 arrives as its bytes.
 */
function bytesOf(value: string): Uint8Array | undefined {
  const bytes = new Uint8Array(value.length);
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code > 0xff) {
      return undefined;
    }
    bytes[index] = code;
  }
  return bytes;
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

/** The text a header's bytes spell as UTF-8, when they are UTF-8 and more than ASCII. */
function readAsUtf8(value: string): string {
  const bytes = bytesOf(value);
  if (bytes === undefined || !bytes.some((byte) => byte >= 0x80)) {
    return value;
  }
  try {
    return utf8.decode(bytes);
  } catch {
    return value;
  }
}

/** The text with its percent-encoding taken off, when all of it is valid; else as it is. */
function percentDecoded(value: string): string {
  if (!value.includes("%")) {
    return value;
  }
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * The name of a region or a city as a trusted proxy sent it: percent-encoding decoded when it
 * is valid, a name sent as UTF-8 read as such, control characters dropped, cut to
 * {@link MAX_PLACE_LENGTH} characters. `undefined` when nothing is left, which is a place that
 * is not known, and for a value that carries what no name does.
 */
export function normalizePlaceText(value: string | null | undefined): string | undefined {
  if (value === null || value === undefined || value.length > MAX_HEADER_LENGTH) {
    return undefined;
  }
  const text = withoutControls(percentDecoded(readAsUtf8(value))).trim();
  if (text === "" || hasForbiddenCodePoint(text)) {
    return undefined;
  }
  return Array.from(text).slice(0, MAX_PLACE_LENGTH).join("").trim();
}
