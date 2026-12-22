import { describe, expect, it } from "vitest";
import { hubBody } from "../rest/bodies.js";
import { restSearchSchema } from "../rest/contracts.js";
import { hubResultOf } from "../rest/results.js";
import { mount } from "../testing/mounts.js";
import { address, path } from "../testing/parsed.js";
import { HUB_DEFAULT_LIMIT, HUB_MAX_LIMIT, searchPacksTool } from "./contracts.js";
import { renderFindResult, renderHubInstructions, renderHubResult } from "./render.js";
import { answeredInPart, type FindResult, type HubResult } from "./results.js";

// The search across every pack a deployment serves (ADR-0070): what the model is told on connect
// and in a result, and the REST body that says the same as data and reads back as the result.

const result: HubResult = {
  query: "release notes",
  packs: 7,
  items: [
    {
      address: address("/gh/acme/multi-skill"),
      repository: "Acme/multi-skill",
      pack: {
        kind: "skills",
        verified: true,
        skills: 3,
        avatar: "https://avatars.example/acme.png",
      },
      item: {
        kind: "skill",
        path: path("skills/release-notes/SKILL.md"),
        name: "release-notes",
        directory: path("skills/release-notes"),
        description: "Writes the notes of a release.",
        files: [],
        moreFiles: 0,
        translations: {},
      },
    },
    {
      address: address("/gh/acme/document-pack"),
      repository: "Acme/document-pack",
      item: {
        kind: "document",
        path: path("docs/release-notes.md"),
        title: "Release notes",
        summary: "What changed, by release.",
        skillDirectory: undefined,
        sections: [
          {
            heading: ["Release notes", "2.0"],
            offset: 120,
            length: 400,
            excerpt: "The 2.0 release.",
          },
        ],
      },
    },
  ],
  ranking: { meaning: true, reranked: false },
};

describe("a search across every pack", () => {
  it("renders every item under the address of its pack, and says how to go on", () => {
    const text = renderHubResult(result, "https://packs.example");
    expect(text).toContain('2 results for "release notes" across 7 packs:');
    expect(text).toContain(
      "1. /gh/acme/multi-skill\n   skill: release-notes (skills/release-notes/SKILL.md)\n   Writes the notes of a release.",
    );
    expect(text).toContain(
      "2. /gh/acme/document-pack\n   document: docs/release-notes.md - Release notes\n   What changed, by release.\n   Sections:\n   - Release notes > 2.0 (offset 120, limit 400): The 2.0 release.",
    );
    expect(text).toContain("A section is read at its pack with read_repo_file");
    expect(text).toContain("Ranked by words and meaning.");
    expect(text).toContain(
      "Connect to a pack at https://packs.example by its address for browse_repo, search_repo, load_skill and read_repo_file",
    );
    // Where the words ran out of their time, the one line says whose answer this is (ADR-0091).
    const byMeaningAlone = { ...result, ranking: { meaning: true, reranked: false, words: false } };
    expect(renderHubResult(byMeaningAlone, undefined)).toContain(
      "Ranked by meaning alone this time: the words did not answer in time, so a result only they would find is missing. Ask again for the full answer.",
    );
    expect(restSearchSchema.parse(hubBody(byMeaningAlone)).ranking).toEqual({
      meaning: true,
      reranked: false,
      words: false,
    });
    expect(renderHubResult({ ...result, items: [], ranking: undefined }, undefined)).toBe(
      'No results for "release notes" across 7 packs. Try fewer or different keywords, in the language a pack is written in.',
    );
  });

  it("says what choosing needs of a result, and how it matches, as inside a mount (ADR-0141)", () => {
    const long = `Writes the notes of a release. ${"It groups the changes by audience. ".repeat(10)}`;
    const [skill, document] = result.items;
    if (skill?.item.kind !== "skill" || document === undefined) throw new Error("fixture");
    const judged: HubResult = {
      ...result,
      items: [
        {
          ...skill,
          item: {
            ...skill.item,
            description: long,
            match: { strength: "close", by: ["words"], words: 1 },
          },
        },
        { ...document, item: { ...document.item, match: { strength: "loose", by: ["meaning"] } } },
      ],
    };
    const brief = renderHubResult(judged, undefined);
    // The start of a description, and the close match said after the name.
    expect(brief).toContain(
      "1. /gh/acme/multi-skill\n   skill: release-notes (skills/release-notes/SKILL.md); a close match by words\n   Writes the notes",
    );
    expect(brief).not.toContain(long.trim());
    // A loose match follows the others under its address, on one line with what counts against
    // it, and its sections are not listed.
    expect(brief).toContain(
      "Loose match, with what counts against it:\n2. /gh/acme/document-pack\n   document: docs/release-notes.md - Release notes; far in meaning",
    );
    expect(brief).not.toContain("Sections:");
    expect(brief).not.toContain("A section is read at its pack");
    // In full, the whole description, and below a loose match what the search keeps of it.
    const full = renderHubResult(judged, undefined, undefined, { full: true });
    expect(full).toContain(long.trim().slice(0, 300));
    expect(full).toContain(
      "   document: docs/release-notes.md - Release notes; far in meaning\n   What changed, by release.\n   Sections:",
    );
    // Where every skill found has grounds against it, the first sentence says so; where every
    // result does, it says that nothing matches closely.
    const noSkill = renderHubResult(
      {
        ...judged,
        items: [
          { ...skill, item: { ...skill.item, match: { strength: "loose", by: ["words"] } } },
          {
            ...document,
            item: { ...document.item, match: { strength: "close", by: ["meaning"] } },
          },
        ],
      },
      undefined,
    );
    expect(noSkill).toContain(
      '2 results for "release notes" across 7 packs; no skill among them matches closely:',
    );
    expect(noSkill).toContain("few of the words in its description");
    const none = renderHubResult(
      {
        ...judged,
        items: [
          { ...skill, item: { ...skill.item, match: { strength: "loose", by: ["reranker"] } } },
        ],
      },
      undefined,
    );
    expect(none).toContain(
      'No close match for "release notes" across 7 packs. The nearest, with what counts against it:\n\n1. /gh/acme/multi-skill\n   skill: release-notes (skills/release-notes/SKILL.md); judged irrelevant',
    );
    // The REST body carries the judgement and reads back as the same result.
    expect(renderHubResult(hubResultOf(restSearchSchema.parse(hubBody(judged))), undefined)).toBe(
      brief,
    );
  });

  it("names the reads as commands that take the address, where nothing is connected to", () => {
    const words = {
      browse: "skillcdn browse",
      search: "skillcdn find",
      load: "skillcdn skill",
      read: "skillcdn file",
    };
    const text = renderHubResult(result, "https://packs.example", words);
    expect(text).toContain("1. /gh/acme/multi-skill\n   skill: release-notes");
    expect(text).toContain(
      "A section is read with skillcdn file: the address of its pack, the path, its offset and its limit.",
    );
    expect(text).toContain(
      "A pack at https://packs.example is read by its address, which skillcdn browse, skillcdn find, skillcdn skill and skillcdn file take first: skillcdn skill <address> <path of a SKILL.md> loads a skill whole.",
    );
    expect(text).not.toContain("Connect to a pack");
    expect(text).not.toContain("read_repo_file");
  });

  it("tells a client on connect what is here and how a pack it finds is used", () => {
    const text = renderHubInstructions(7, "https://packs.example");
    expect(text).toContain("7 public packs served at https://packs.example");
    expect(text).toContain("search_packs");
    expect(text).toContain("https://packs.example/gh/<owner>/<repo>");
    expect(renderHubInstructions(1)).toContain("1 public pack served at this deployment");
    expect(searchPacksTool.name).toBe("search_packs");
    expect(
      searchPacksTool.inputSchema.safeParse({ query: "x", limit: HUB_MAX_LIMIT }).success,
    ).toBe(true);
    expect(searchPacksTool.inputSchema.safeParse({ query: " ", limit: 1 }).success).toBe(false);
    expect(
      searchPacksTool.inputSchema.safeParse({ query: "x", limit: HUB_MAX_LIMIT + 1 }).success,
    ).toBe(false);
    expect(HUB_DEFAULT_LIMIT).toBeLessThanOrEqual(HUB_MAX_LIMIT);
  });

  it("answers the REST body that parses with the schema and reads back as the result", () => {
    const body = hubBody(result);
    expect(restSearchSchema.parse(body)).toEqual(body);
    expect(body.items.map((item) => item.address)).toEqual([
      "/gh/acme/multi-skill",
      "/gh/acme/document-pack",
    ]);
    // What the pack is travels where the deployment says it, and not where it does not.
    expect(body.items[0]?.pack).toEqual({
      kind: "skills",
      verified: true,
      skills: 3,
      avatar: "https://avatars.example/acme.png",
    });
    expect(body.items[1]?.pack).toBeUndefined();
    expect(body.items[1]?.item).toMatchObject({
      kind: "document",
      path: "docs/release-notes.md",
      sections: [{ heading: ["Release notes", "2.0"], offset: 120, length: 400 }],
    });
    expect(hubResultOf(body)).toEqual(result);
    // An item whose pack is no address is dropped on the way back.
    expect(
      hubResultOf({ ...body, items: [{ ...(body.items[0] ?? {}), address: "nowhere" }] } as never)
        .items,
    ).toEqual([]);
  });
});

describe("the line that says how a search was ranked", () => {
  const found = (ranking: FindResult["ranking"]): string =>
    renderFindResult({
      mount,
      query: "late fee",
      items: [
        {
          kind: "document",
          path: path("docs/fees.md"),
          title: "Fees",
          summary: undefined,
          skillDirectory: undefined,
        },
      ],
      totals: undefined,
      diagnostics: [],
      ranking,
    });

  it("says which layers took part, and how far the embedding is while it goes on", () => {
    expect(found(undefined)).not.toContain("Ranked by");
    expect(found({ meaning: true, reranked: false })).toContain("Ranked by words and meaning.");
    expect(found({ meaning: true, reranked: true })).toContain(
      "Ranked by words and meaning, the first results reranked.",
    );
    expect(
      found({ meaning: true, reranked: false, embedding: { embedded: 123, total: 380 } }),
    ).toContain("Ranked by words and meaning; 123 of 380 documents embedded so far.");
    expect(
      found({ meaning: true, reranked: true, embedding: { embedded: 1, total: 1 } }),
    ).toContain(
      "Ranked by words and meaning, the first results reranked; 1 of 1 document embedded so far.",
    );
    expect(found({ meaning: false, reranked: false })).toContain(
      "Ranked by words alone this time: the search by meaning did not answer.",
    );
    expect(found({ meaning: false, reranked: false, identifiers: true })).toContain(
      "Ranked by words alone: a query of numbers and names is matched as written.",
    );
  });

  // An answer in part is for whoever asked and for no cache (ADR-0096): the same question a moment
  // later may be answered in full.
  it.each<[string, FindResult["ranking"], boolean]>([
    ["nothing said of a ranking", undefined, false],
    ["words and meaning", { meaning: true, reranked: false }, false],
    ["identifiers, by their words", { meaning: false, reranked: false, identifiers: true }, false],
    ["no answer by meaning", { meaning: false, reranked: false }, true],
    ["no answer by words", { meaning: true, reranked: true, words: false }, true],
    [
      "an embedding that goes on",
      { meaning: true, reranked: true, embedding: { embedded: 1, total: 2 } },
      true,
    ],
  ])("tells an answer in part from a whole one: %s", (_, ranking, inPart) => {
    expect(answeredInPart(ranking)).toBe(inPart);
  });
});
