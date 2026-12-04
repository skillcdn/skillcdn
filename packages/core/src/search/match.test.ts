import { describe, expect, it } from "vitest";
import { queryLexemes } from "./lexemes.js";
import {
  heldShare,
  matchOf,
  type SaidTranslation,
  saidLexemes,
  saidShare,
  translationSearch,
  WORDS_CLOSE,
  WORDS_LOOSE,
  writtenIn,
} from "./match.js";
import { sectionsMatching } from "./sections.js";

// How a result matches its query (ADR-0138): each layer of a search vouches for a result, has
// grounds against it or says nothing; a layer vouching makes a close match, and grounds against
// with nobody vouching a loose one.

const SCALES = { near: 0.6, far: 0.45, relevant: 0.5, irrelevant: 0.01 };

describe("the match of a result from what the search has of it", () => {
  it("is nothing where the search has nothing of the result", () => {
    expect(matchOf({})).toBeUndefined();
    expect(matchOf({ wordsCount: true }, SCALES)).toBeUndefined();
  });

  it.each([
    ["the words", { words: WORDS_CLOSE }, ["words"]],
    ["the meaning", { similarity: 0.6 }, ["meaning"]],
    ["the reranker", { relevance: 0.5 }, ["reranker"]],
    [
      "every layer",
      { words: 1, similarity: 0.9, relevance: 0.99 },
      ["words", "meaning", "reranker"],
    ],
  ] as const)("is close where %s vouch for it", (_, evidence, by) => {
    expect(matchOf(evidence, SCALES)).toMatchObject({ strength: "close", by });
  });

  it.each([
    ["the words, where they count", { words: WORDS_LOOSE, wordsCount: true }, ["words"]],
    ["the meaning", { similarity: 0.449 }, ["meaning"]],
    ["the reranker", { relevance: 0.009 }, ["reranker"]],
    [
      "all three",
      { words: 0, wordsCount: true, similarity: 0.2, relevance: 0 },
      ["words", "meaning", "reranker"],
    ],
  ] as const)("is loose where nobody vouches and %s say no", (_, evidence, by) => {
    expect(matchOf(evidence, SCALES)).toMatchObject({ strength: "loose", by });
  });

  it("is close when one layer vouches, whatever the others hold against it", () => {
    // The reranker says no and the words say yes: a name written as the query is a match.
    expect(matchOf({ words: 1, similarity: 0.1, relevance: 0 }, SCALES)).toMatchObject({
      strength: "close",
      by: ["words"],
    });
    expect(matchOf({ words: 0, wordsCount: true, similarity: 0.7 }, SCALES)).toMatchObject({
      strength: "close",
      by: ["meaning"],
    });
  });

  it("says nothing between the bounds, and keeps the evidence", () => {
    expect(
      matchOf({ words: 0.5, wordsCount: true, similarity: 0.5, relevance: 0.2 }, SCALES),
    ).toEqual({ words: 0.5, similarity: 0.5, relevance: 0.2 });
  });

  it("does not hold few words against a result whose words do not count", () => {
    expect(matchOf({ words: 0 }, SCALES)).toEqual({ words: 0 });
    expect(matchOf({ words: 0, wordsCount: false }, SCALES)).toEqual({ words: 0 });
  });

  it("holds few words against a result the meaning found only where the meaning can say it is not near", () => {
    // Found by meaning, and nobody said the model's scale: asked in other words, as far as is known.
    expect(matchOf({ words: 0, wordsCount: true, similarity: 0.3 })).toEqual({
      words: 0,
      similarity: 0.3,
    });
    expect(matchOf({ words: 0, wordsCount: true, similarity: 0.3 }, { far: 0.2 })).toEqual({
      words: 0,
      similarity: 0.3,
    });
    // With the scale said, a result that is not near is held against its words.
    expect(matchOf({ words: 0, wordsCount: true, similarity: 0.5 }, { near: 0.6 })).toMatchObject({
      strength: "loose",
      by: ["words"],
    });
    // And one the meaning did not find is, whatever is said.
    expect(matchOf({ words: 0, wordsCount: true })).toMatchObject({ strength: "loose" });
  });

  it("makes no judgement by a model whose scale nobody said", () => {
    // The scale of a similarity and of a score is the model's own: unset, they are evidence alone.
    expect(matchOf({ similarity: 0.99, relevance: 0.99 })).toEqual({
      similarity: 0.99,
      relevance: 0.99,
    });
    expect(matchOf({ similarity: 0.01, relevance: -9 }, {})).toEqual({
      similarity: 0.01,
      relevance: -9,
    });
    // One bound of a layer is a judgement of its own: a reranker that is only trusted to say yes.
    expect(matchOf({ relevance: -9 }, { relevant: 0 })).toEqual({ relevance: -9 });
    expect(matchOf({ relevance: 2 }, { relevant: 0 })).toMatchObject({ strength: "close" });
  });

  it("takes a score in whatever scale the reranker answers", () => {
    const logits = { relevant: 0, irrelevant: -9 };
    expect(matchOf({ relevance: 3.5 }, logits)).toMatchObject({ strength: "close" });
    expect(matchOf({ relevance: -10.2 }, logits)).toMatchObject({ strength: "loose" });
    expect(matchOf({ relevance: -4 }, logits)?.strength).toBeUndefined();
  });

  it("rounds the evidence to three places", () => {
    expect(matchOf({ words: 1 / 3, similarity: 0.61234567, relevance: 0.99951 }, SCALES)).toEqual({
      strength: "close",
      by: ["meaning", "reranker"],
      words: 0.333,
      similarity: 0.612,
      relevance: 1,
    });
  });
});

describe("the share of a query that is held", () => {
  const holds = (held: readonly string[]) => (lexeme: string) => held.includes(lexeme);

  it("counts every word the same where nothing was counted", () => {
    expect(heldShare(["a", "b", "c", "d"], undefined, holds(["a", "c"]))).toBe(0.5);
  });

  it("counts each word by its weight", () => {
    // The rare word is most of the query.
    expect(heldShare(["common", "rare"], [1, 9], holds(["rare"]))).toBe(0.9);
    expect(heldShare(["common", "rare"], [1, 9], holds(["common"]))).toBe(0.1);
  });

  it("is zero for no words, for weights that sum to nothing and for hostile weights", () => {
    expect(heldShare([], undefined, () => true)).toBe(0);
    expect(heldShare(["a"], [0], () => true)).toBe(0);
    expect(heldShare(["a", "b"], [-5, 1], holds(["a"]))).toBe(0);
    expect(heldShare(["a", "b"], [Number.NaN, 1], holds(["b"]))).toBe(0);
  });
});

describe("what a skill is called and described as holds of a query", () => {
  const share = (query: string, said: Parameters<typeof saidShare>[2], language?: string) =>
    saidShare(queryLexemes(query, language), undefined, said, language);

  it("reads the name as names are read and the description as text, with the query's rules", () => {
    const said = [{ name: "meetingMinutes", description: "Writes the minutes of a meeting." }];
    // A name joined by capitals is the words it joins; a stem matches its inflections.
    expect(share("meeting minutes", said)).toBe(1);
    expect(share("write minute", said)).toBe(1);
    expect(share("payroll", said)).toBe(0);
  });

  it("takes the language that holds the most of the query, never a mix of two", () => {
    const said = [
      { name: "paywell-payments", description: "Takes payments on a web project with Paywell." },
      { name: "Paywell 결제", description: "웹 프로젝트에 Paywell 결제를 연동합니다." },
    ];
    expect(share("결제 연동", said)).toBe(1);
    // A word in another form shares only some of its pairs of characters.
    expect(share("결제 붙이기", said)).toBeCloseTo(1 / 3);
    expect(share("take payments", said)).toBe(1);
    // Half in each language is half, not the whole.
    const mixed = share("payments 결제", said);
    expect(mixed).toBeGreaterThan(0);
    expect(mixed).toBeLessThan(1);
  });

  it("is zero for a query without words and for a skill that says nothing", () => {
    expect(saidShare([], undefined, [{ name: "a", description: "b" }])).toBe(0);
    expect(share("anything", [])).toBe(0);
    expect(share("anything", [{}])).toBe(0);
  });

  it("reads a bounded part of a description that is not one", () => {
    const hostile = `${"x ".repeat(200_000)}needle`;
    expect(share("needle", [{ description: hostile }])).toBe(0);
    expect(share("needle", [{ description: `needle ${hostile}` }])).toBe(1);
  });
});

describe("whether a query could have been written in a result's languages", () => {
  const could = (query: string, languages: readonly (string | undefined)[]) =>
    writtenIn(queryLexemes(query), undefined, languages);

  it.each([
    ["휴가 신청 처리", ["en"], false],
    ["휴가 신청 처리", ["en", "ko"], true],
    ["휴가 신청 처리", [undefined], false],
    ["handle a vacation request", ["en"], true],
    ["handle a vacation request", [undefined], true],
    ["handle a vacation request", ["ko"], false],
    ["Paywell 결제 연동", ["en"], false],
    ["Paywell 결제 연동", ["ko"], true],
    ["отпуск", ["ru"], true],
    ["отпуск", ["en"], false],
    ["休暇の申請", ["ja"], true],
    ["おやすみのとりかた", ["ja"], true],
    ["おやすみのとりかた", ["zh"], false],
    ["请假", ["zh-Hant"], true],
    ["serbian words", ["sr"], false],
    ["serbian words", ["sr-Latn"], true],
  ] as const)("%s in %j: %s", (query, languages, expected) => {
    expect(could(query, languages)).toBe(expected);
  });

  it("counts a number for every script, and does not tell two languages of one script apart", () => {
    expect(could("2026 12", ["ko"])).toBe(true);
    expect(could("Urlaubsantrag bearbeiten", ["en"])).toBe(true);
    expect(could("休暇の申請", ["zh"])).toBe(true);
  });

  it("answers for odd input without throwing", () => {
    expect(could("", ["en"])).toBe(false);
    expect(could("\u{1F600} \u{10FFFF}", ["en"])).toBe(false);
    expect(could("ሰላም", ["en"])).toBe(false);
    expect(writtenIn(["a"], undefined, ["x".repeat(10_000), "", "--", "en-"])).toBe(true);
  });
});

describe("what a query in another language finds a skill by", () => {
  /** A translation, and how many times its text was read. */
  const translation = (language: string, name: string, description: string) => {
    const read = { times: 0 };
    const said: SaidTranslation = {
      language,
      lexemes: () => {
        read.times += 1;
        return saidLexemes({ name, description });
      },
    };
    return { said, read };
  };
  const search = (query: string, language?: string) =>
    translationSearch(queryLexemes(query, language), undefined, language);

  it("is the share its translation in the query's language holds, for a query not in the folder's", () => {
    const korean = translation("ko", "재고 실사 보고서", "창고의 재고 실사 보고서를 만든다.");
    const german = translation("de", "Inventur", "재고 실사 보고서");
    const shareOf = search("재고 실사 보고서");
    expect(shareOf?.([korean.said, german.said])).toBe(1);
    // The translation in a language the query could not be in is not read, whatever it says.
    expect(german.read.times).toBe(0);
    expect(shareOf?.([german.said])).toBe(0);
    expect(shareOf?.([])).toBe(0);
    // A word in another form shares only some of its pairs of characters: four of six here.
    expect(search("재고 실사 보고서 만들기")?.([korean.said])).toBeCloseTo(4 / 6);
  });

  it("finds nothing by a translation that holds a quarter of the query or less", () => {
    const korean = translation("ko", "캐러셀 게시물 제작", "캐러셀 게시물을 만든다.");
    // One pair of four: a quarter, which is what counts against a skill.
    expect(search("제작 일정 예산 검토")?.([korean.said])).toBe(0);
    // One of three is more.
    expect(search("제작 일정 예산")?.([korean.said])).toBeCloseTo(1 / 3);
    expect(1 / 3).toBeGreaterThan(WORDS_LOOSE);
  });

  it("leaves a query that could be in the folder's language to the words of the index", () => {
    // In English, of a pack in English; and whatever the translations hold in Latin letters.
    expect(search("postlane carousel post")).toBeUndefined();
    expect(search("postlane carousel post", "en")).toBeUndefined();
    // In Korean, of a pack in Korean.
    expect(search("캐러셀 만들기", "ko")).toBeUndefined();
    // Two languages of one script are not told apart: German of a pack in English.
    expect(search("Urlaubsantrag bearbeiten", "en")).toBeUndefined();
    // And a query without words finds nothing by anything.
    expect(translationSearch([], undefined, "en")).toBeUndefined();
  });

  it("reads the translations of a pack in Korean for a query in English", () => {
    const english = translation("en", "Carousel post", "Makes a carousel post from a brief.");
    const shareOf = search("carousel post", "ko");
    expect(shareOf?.([english.said])).toBe(1);
  });

  it("weighs the words as the mount weighs them", () => {
    const korean = translation("ko", "캐러셀", "캐러셀");
    const lexemes = queryLexemes("캐러셀 일정");
    // Every pair the same: two of three. The pair the translation lacks weighing as the two
    // together, a half.
    expect(translationSearch(lexemes, undefined, "en")?.([korean.said])).toBeCloseTo(2 / 3);
    expect(translationSearch(lexemes, [1, 1, 2], "en")?.([korean.said])).toBeCloseTo(1 / 2);
  });
});

describe("how much of a query one section of a document holds", () => {
  const text = [
    "# Leave",
    "",
    "## Annual leave",
    "",
    "Annual leave is requested two weeks ahead.",
    "",
    "## Expenses",
    "",
    "A claim is filed within a month.",
  ].join("\n");

  it("is the share of the section that holds the most of it, not of the words scattered over the document", () => {
    const lexemes = queryLexemes("annual leave claim");
    const { sections, share } = sectionsMatching(text, lexemes);
    // Two of the three words stand in one section, the third in another.
    expect(share).toBeCloseTo(2 / 3);
    expect(sections[0]?.heading).toEqual(["Leave", "Annual leave"]);
  });

  it("counts each word as the mount weighs it", () => {
    const lexemes = queryLexemes("annual leave claim");
    // A section holds the headings above it too: "Expenses" stands under "Leave".
    expect(sectionsMatching(text, lexemes, { weights: [1, 1, 8] }).share).toBeCloseTo(0.9);
    expect(sectionsMatching(text, lexemes, { weights: [8, 1, 1] }).share).toBeCloseTo(0.9);
  });

  it("is zero where nothing matches, and for no words", () => {
    expect(sectionsMatching(text, queryLexemes("kubernetes"))).toEqual({ sections: [], share: 0 });
    expect(sectionsMatching(text, [])).toEqual({ sections: [], share: 0 });
  });
});
