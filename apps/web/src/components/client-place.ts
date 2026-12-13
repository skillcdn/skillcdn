import type { RestClientPlace } from "@skillcdn/core";
import type { Language } from "../i18n/languages.js";

// Where a browser or a command was when the server saw it (ADR-0166, ADR-0167), as words: the
// list of a person's sessions and the page that approves a command both say it. Only what is
// known is said; nothing stands in for what is not.

/**
 * The country a code names (`KR`, or `US-CA` with a subdivision), in the page's language; the
 * code itself where the browser has no name for it.
 */
export function countryName(code: string, language: Language): string {
  const region = code.slice(0, 2).toUpperCase();
  try {
    return new Intl.DisplayNames([language], { type: "region" }).of(region) ?? code;
  } catch {
    return code;
  }
}

/**
 * The city, the region and the country of a place, joined as the language writes a place;
 * `undefined` when none of the three is known. A region that repeats the city is said once.
 */
export function placeText(
  place: RestClientPlace,
  language: Language,
  where: (parts: readonly string[]) => string,
): string | undefined {
  const parts = [
    place.city,
    place.region === place.city ? null : place.region,
    place.country === null ? null : countryName(place.country, language),
  ].filter((part): part is string => part !== null && part !== "");
  return parts.length === 0 ? undefined : where(parts);
}

/** Whether two places are the same one, by everything that is said of each. */
export function samePlace(one: RestClientPlace, other: RestClientPlace): boolean {
  return (
    one.address === other.address &&
    one.country === other.country &&
    one.region === other.region &&
    one.city === other.city
  );
}
