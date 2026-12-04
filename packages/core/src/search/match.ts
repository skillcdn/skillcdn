import { searchLexemes } from "./lexemes.js";

// Whether a result of a search answers its query, as far as the search can tell (ADR-0138). A
// search answers with the nearest it has whether or not one fits, so each layer of it says of a
// result what it can: the words, how much of the query the result holds; the meaning, how near
// its nearest section is; the reranker, what it scored the result. A layer vouches for a result,
// has grounds against it, or says nothing, and a result is a close match when a layer vouches
// for it and a loose one when none does and one has grounds against it. Where no layer says
// either, the search does not know, and says nothing.

/** A layer of a search that says something of a result. */
export type MatchLayer = "words" | "meaning" | "reranker";

/** How a result of a search matches its query (ADR-0138): what the search judged, and from what. */
export interface FindMatch {
  /**
   * `close` where a layer of the search vouches for the result, `loose` where none does and one
   * has grounds against it; left out where the search cannot tell, which is no judgement.
   */
  readonly strength?: "close" | "loose" | undefined;
  /** The layers the strength rests on: those that vouch for a close result, those against a loose one. */
  readonly by?: readonly MatchLayer[] | undefined;
  /**
   * The share of the query's words the result holds where it is judged by them, each word
   * weighed by its rarity in the mount (ADR-0069), from 0 to 1: a skill in what it is called
   * and described as, in the original or in a translation, or in the section of its
   * instructions or of a file of it that vouches for it; a document in the one section that
   * holds the most of them.
   */
  readonly words?: number | undefined;
  /**
   * The cosine similarity of the result's nearest section to the query, where the meaning found
   * it or, for a skill of the page, was asked for it under the skill's own folder (ADR-0147).
   */
  readonly similarity?: number | undefined;
  /** What the reranker scored the result, in the reranker's own scale, where it scored it. */
  readonly relevance?: number | undefined;
}

/** The words vouch for a result that holds two thirds of the query's weight or more. */
export const WORDS_CLOSE = 2 / 3;
/** The words count against a result that holds a quarter of the query's weight or less. */
export const WORDS_LOOSE = 1 / 4;

/**
 * What the numbers of the models in use mean (ADR-0138). The scale of a similarity is the
 * embedding model's own, and the scale of a score the reranker's and its server's, so the code
 * assumes none: whoever runs a model says where near and far, relevant and irrelevant, begin for
 * it. A bound left out is a judgement that layer does not make.
 */
export interface MatchScales {
  /** The similarity from which a section is near the query. */
  readonly near?: number | undefined;
  /** The similarity under which a result is far from the query. */
  readonly far?: number | undefined;
  /** The score from which the reranker finds a result relevant. */
  readonly relevant?: number | undefined;
  /** The score under which the reranker finds a result irrelevant. */
  readonly irrelevant?: number | undefined;
}

/** What a search has of one result. */
export interface MatchEvidence {
  /** The share of the query's weight the result holds, where its words were read. */
  readonly words?: number | undefined;
  /**
   * Whether holding few of the words counts against the result. It does for a skill, which is
   * written to be found by the words of its job: one that holds next to nothing of a query
   * written in a language it is described in does not match it. It never does for a document,
   * which is asked in other words than its own.
   */
  readonly wordsCount?: boolean | undefined;
  /** The cosine similarity of its nearest section. */
  readonly similarity?: number | undefined;
  /** The reranker's score. */
  readonly relevance?: number | undefined;
}

const rounded = (value: number): number => Math.round(value * 1000) / 1000;

/**
 * The match of a result from what the search has of it: `undefined` where it has nothing. The
 * evidence is passed on as it is, rounded, so that whoever reads the result may judge by other
 * bounds than these.
 */
export function matchOf(evidence: MatchEvidence, scales: MatchScales = {}): FindMatch | undefined {
  const { words, similarity, relevance } = evidence;
  if (words === undefined && similarity === undefined && relevance === undefined) {
    return undefined;
  }
  const vouching: MatchLayer[] = [];
  const against: MatchLayer[] = [];
  if (words !== undefined) {
    if (words >= WORDS_CLOSE) {
      vouching.push("words");
    } else if (
      evidence.wordsCount === true &&
      words <= WORDS_LOOSE &&
      // A result the meaning found is asked in other words than its own, which is what the
      // meaning is for: its words count against it only where the meaning can say that it is
      // not near, so not where nobody said the model's scale.
      (similarity === undefined || scales.near !== undefined)
    ) {
      against.push("words");
    }
  }
  if (similarity !== undefined) {
    if (scales.near !== undefined && similarity >= scales.near) {
      vouching.push("meaning");
    } else if (scales.far !== undefined && similarity < scales.far) {
      against.push("meaning");
    }
  }
  if (relevance !== undefined) {
    if (scales.relevant !== undefined && relevance >= scales.relevant) {
      vouching.push("reranker");
    } else if (scales.irrelevant !== undefined && relevance < scales.irrelevant) {
      against.push("reranker");
    }
  }
  const judged =
    vouching.length > 0
      ? { strength: "close" as const, by: vouching }
      : against.length > 0
        ? { strength: "loose" as const, by: against }
        : {};
  return {
    ...judged,
    ...(words === undefined ? {} : { words: rounded(words) }),
    ...(similarity === undefined ? {} : { similarity: rounded(similarity) }),
    ...(relevance === undefined ? {} : { relevance: rounded(relevance) }),
  };
}

/**
 * The share of a query's weight that the lexemes `holds` answers for come to, from 0 to 1: each
 * lexeme counts what `weights` says of it, and the same where nothing was counted. Zero for a
 * query without lexemes, or one whose weights sum to nothing.
 */
export function heldShare(
  lexemes: readonly string[],
  weights: readonly number[] | undefined,
  holds: (lexeme: string) => boolean,
): number {
  let total = 0;
  let held = 0;
  lexemes.forEach((lexeme, at) => {
    const weight = Math.max(0, weights?.[at] ?? 1);
    total += weight;
    if (holds(lexeme)) {
      held += weight;
    }
  });
  return total > 0 ? held / total : 0;
}

/** What a skill is called and described as, in one language. */
export interface SaidText {
  /** Its name and its title: a name joined by capitals is read as the words it joins. */
  readonly name?: string | undefined;
  readonly description?: string | undefined;
}

/** How much of what a skill says of itself is read for a query: descriptions are bounded far below it. */
const MAX_SAID_LENGTH = 8_000;

/**
 * The lexemes of what a skill is called and described as in one language, read with the word
 * rules of `language`, the ones a query of the searched folder is read with.
 */
export function saidLexemes(text: SaidText, language?: string | undefined): ReadonlySet<string> {
  const held = new Set<string>();
  for (const { lexeme } of searchLexemes(
    (text.name ?? "").slice(0, MAX_SAID_LENGTH),
    language,
    true,
  )) {
    held.add(lexeme);
  }
  for (const { lexeme } of searchLexemes(
    (text.description ?? "").slice(0, MAX_SAID_LENGTH),
    language,
  )) {
    held.add(lexeme);
  }
  return held;
}

/**
 * The largest share of a query's weight that one of `said` holds: what a skill is called and
 * described as in the original and in each translation, each read with the word rules the query
 * was read with. This is what a skill that was found is judged by (ADR-0138); what a query in
 * another language finds a skill by is `translationSearch`.
 */
export function saidShare(
  lexemes: readonly string[],
  weights: readonly number[] | undefined,
  said: readonly SaidText[],
  language?: string | undefined,
): number {
  if (lexemes.length === 0) {
    return 0;
  }
  let best = 0;
  for (const text of said) {
    const held = saidLexemes(text, language);
    best = Math.max(
      best,
      heldShare(lexemes, weights, (lexeme) => held.has(lexeme)),
    );
  }
  return best;
}

/** The scripts a lexeme is told by: the ones the languages of the packs so far are written in. */
const SCRIPTS: readonly (readonly [string, RegExp])[] = [
  ["Latin", /\p{Script=Latin}/u],
  ["Hangul", /\p{Script=Hangul}/u],
  ["Han", /\p{Script=Han}/u],
  ["Hiragana", /\p{Script=Hiragana}/u],
  ["Katakana", /\p{Script=Katakana}/u],
  ["Cyrillic", /\p{Script=Cyrillic}/u],
  ["Greek", /\p{Script=Greek}/u],
  ["Arabic", /\p{Script=Arabic}/u],
  ["Hebrew", /\p{Script=Hebrew}/u],
  ["Devanagari", /\p{Script=Devanagari}/u],
  ["Thai", /\p{Script=Thai}/u],
];

/** The scripts of the languages that are not written in Latin letters, by primary subtag. */
const SCRIPTS_OF_LANGUAGE: Readonly<Record<string, readonly string[]>> = {
  ko: ["Hangul", "Han"],
  ja: ["Hiragana", "Katakana", "Han"],
  zh: ["Han"],
  ru: ["Cyrillic"],
  uk: ["Cyrillic"],
  be: ["Cyrillic"],
  bg: ["Cyrillic"],
  sr: ["Cyrillic"],
  mk: ["Cyrillic"],
  kk: ["Cyrillic"],
  mn: ["Cyrillic"],
  el: ["Greek"],
  ar: ["Arabic"],
  fa: ["Arabic"],
  ur: ["Arabic"],
  he: ["Hebrew"],
  hi: ["Devanagari"],
  mr: ["Devanagari"],
  ne: ["Devanagari"],
  th: ["Thai"],
};

/** The scripts a script subtag of a language tag names. */
const SCRIPTS_OF_SUBTAG: Readonly<Record<string, readonly string[]>> = {
  latn: ["Latin"],
  cyrl: ["Cyrillic"],
  hans: ["Han"],
  hant: ["Han"],
  hang: ["Hangul"],
  kore: ["Hangul", "Han"],
  jpan: ["Hiragana", "Katakana", "Han"],
  grek: ["Greek"],
  arab: ["Arabic"],
  hebr: ["Hebrew"],
  deva: ["Devanagari"],
  thai: ["Thai"],
};

/**
 * The scripts a language is written in, by its tag: the script subtag where the tag has one
 * (`sr-Latn`), else what the language is usually written in, which is Latin for every language
 * not listed and for no tag at all, as the word rules read an undeclared pack as English.
 */
function scriptsOfLanguage(tag: string | undefined): readonly string[] {
  const [primary = "", second = ""] = (tag ?? "").toLowerCase().split("-");
  return SCRIPTS_OF_SUBTAG[second] ?? SCRIPTS_OF_LANGUAGE[primary] ?? ["Latin"];
}

/** The script of a lexeme's first letter; `undefined` for one without letters, a number, and for a script not told. */
function scriptOfLexeme(lexeme: string): string | undefined {
  for (const character of lexeme) {
    if (!/\p{L}/u.test(character)) {
      continue;
    }
    for (const [name, pattern] of SCRIPTS) {
      if (pattern.test(character)) {
        return name;
      }
    }
    return "other";
  }
  return undefined;
}

/**
 * Whether a query could have been written in one of `languages`: at least half of its weight is
 * in lexemes of a script those languages are written in, a number counting for every script. A
 * result is not held against words it could not have been written with: a query in Korean says
 * nothing against a skill described in English alone, and it does where the skill carries a
 * Korean translation. Two languages of one script are not told apart.
 */
export function writtenIn(
  lexemes: readonly string[],
  weights: readonly number[] | undefined,
  languages: readonly (string | undefined)[],
): boolean {
  const scripts = new Set(languages.flatMap(scriptsOfLanguage));
  return (
    heldShare(lexemes, weights, (lexeme) => {
      const script = scriptOfLexeme(lexeme);
      return script === undefined || scripts.has(script);
    }) >= 0.5
  );
}

/** One translation of a skill, as a query in its language finds the skill by it. */
export interface SaidTranslation {
  /** The language tag the translation is declared under. */
  readonly language: string;
  /** Its lexemes, as `saidLexemes` reads them: asked only of a translation the query could be in. */
  readonly lexemes: () => ReadonlySet<string>;
}

/**
 * How a query finds a skill through its translations (ADR-0146). The words of an index are
 * those of the language its pack is written in, so a query in another script finds by them
 * what happens to hold a fragment of it, and not what answers it. For such a query, one that
 * could not have been written in `language`, the language of the searched folder, this answers
 * the function that says how much of the query's weight the translations of one skill hold: the
 * largest share among those in a language the query could have been written in, and 0 where
 * that is a quarter or less, which is what counts against a skill and finds none (ADR-0138).
 * `undefined` for every other query: the words of the index are its own, and the words of a
 * translation that are written as the original's, a product's name, would only be counted twice.
 */
export function translationSearch(
  lexemes: readonly string[],
  weights: readonly number[] | undefined,
  language: string | undefined,
): ((translations: readonly SaidTranslation[]) => number) | undefined {
  if (lexemes.length === 0 || writtenIn(lexemes, weights, [language])) {
    return undefined;
  }
  const could = new Map<string, boolean>();
  const couldBeIn = (tag: string): boolean => {
    let answer = could.get(tag);
    if (answer === undefined) {
      answer = writtenIn(lexemes, weights, [tag]);
      could.set(tag, answer);
    }
    return answer;
  };
  return (translations) => {
    let best = 0;
    for (const translation of translations) {
      if (!couldBeIn(translation.language)) {
        continue;
      }
      const held = translation.lexemes();
      best = Math.max(
        best,
        heldShare(lexemes, weights, (lexeme) => held.has(lexeme)),
      );
    }
    return best > WORDS_LOOSE ? best : 0;
  };
}
