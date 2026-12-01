import { describe, expect, it } from "vitest";
import { parseRepoPath, type RepoPath } from "../repo-path.js";
import { findBody } from "../rest/bodies.js";
import { restFindSchema } from "../rest/contracts.js";
import { findResultOf } from "../rest/results.js";
import type { FindMatch } from "../search/match.js";
import { MCP_TOOL_WORDS, renderFindResult } from "./render.js";
import type { FindItem, FindResult, MountSummary } from "./results.js";

// How a search says which of its results answer the query (ADR-0138): a close match says so
// after its name, a loose one follows the others on one line with what counts against it, and
// where every result is loose the search says first that nothing matches closely.

function path(input: string): RepoPath {
  const result = parseRepoPath(input);
  if (!result.ok) {
    throw new Error(`invalid test path ${input}`);
  }
  return result.value;
}

const mount: MountSummary = {
  repository: "acme/skills",
  ref: "main",
  commit: "0123456789abcdef0123456789abcdef01234567",
  path: path(""),
  verified: true,
  truncated: false,
  skillUri: "skill://gh/acme/skills",
};

const skill = (name: string, match?: FindMatch): Extract<FindItem, { kind: "skill" }> => ({
  kind: "skill",
  name,
  directory: path(`skills/${name}`),
  description: `Does ${name}.`,
  files: [],
  moreFiles: 0,
  translations: {},
  ...(match === undefined ? {} : { match }),
});

const document = (file: string, match?: FindMatch): FindItem => ({
  kind: "document",
  path: path(file),
  title: "Leave",
  summary: "How leave is asked for.",
  skillDirectory: undefined,
  sections: [{ heading: ["Leave"], offset: 0, length: 120, excerpt: "Two weeks ahead." }],
  ...(match === undefined ? {} : { match }),
});

/** The results of a search for `query`; of a listing where it is `null`. */
const found = (items: readonly FindItem[], query: string | null = "minutes"): FindResult => ({
  mount,
  query: query ?? undefined,
  items,
  totals: query === null ? { skills: items.length, documents: 0 } : undefined,
  diagnostics: [],
});

const WHERE = "acme/skills@main (commit 0123456)";

describe("a search that says how its results match", () => {
  it("says after its name that a result is a close match, and by what", () => {
    const text = renderFindResult(
      found([
        skill("meeting-minutes", {
          strength: "close",
          by: ["words", "meaning", "reranker"],
          words: 1,
        }),
        skill("notes", { strength: "close", by: ["meaning"], similarity: 0.7 }),
        document("docs/leave.md", { strength: "close", by: ["words", "reranker"] }),
      ]),
    );
    expect(text).toContain(
      "1. skill: meeting-minutes (skills/meeting-minutes/SKILL.md); a close match by words, meaning and relevance\n   Does meeting-minutes.",
    );
    expect(text).toContain("2. skill: notes (skills/notes/SKILL.md); a close match by meaning\n");
    expect(text).toContain(
      "3. document: docs/leave.md - Leave; a close match by words and relevance\n",
    );
    expect(text.startsWith(`3 results for "minutes" in ${WHERE}:`)).toBe(true);
  });

  it("lists a loose match after the others, on one line with what counts against it", () => {
    const text = renderFindResult(
      found([
        skill("payroll", { strength: "loose", by: ["words", "meaning"], words: 0 }),
        skill("meeting-minutes", { strength: "close", by: ["words"] }),
        document("docs/leave.md", { strength: "loose", by: ["meaning", "reranker"] }),
        skill("notes", { words: 0.5 }),
      ]),
    );
    expect(text).toBe(
      [
        `4 results for "minutes" in ${WHERE}:`,
        "",
        "1. skill: meeting-minutes (skills/meeting-minutes/SKILL.md); a close match by words",
        "   Does meeting-minutes.",
        "2. skill: notes (skills/notes/SKILL.md)",
        "   Does notes.",
        "",
        "Loose matches, each with what counts against it:",
        "3. skill: payroll (skills/payroll/SKILL.md); few of the words in its description, far in meaning",
        "4. document: docs/leave.md - Leave; far in meaning, judged irrelevant",
      ].join("\n"),
    );
    // A loose document names no section, so nothing says how one is read.
    expect(text).not.toContain("A section is read with");
  });

  it("says that no skill matches where every skill of the page is loose and a document is not", () => {
    const text = renderFindResult(
      found(
        [
          skill("payroll", { strength: "loose", by: ["words"] }),
          document("docs/leave.md", { similarity: 0.5 }),
          skill("notes", { strength: "loose", by: ["words", "meaning"] }),
        ],
        "vacation request",
      ),
    );
    expect(
      text.startsWith(
        `3 results for "vacation request" in ${WHERE}; no skill among them matches closely:\n\n1. document: docs/leave.md - Leave\n`,
      ),
    ).toBe(true);
    expect(text).toContain("Loose matches, each with what counts against it:\n2. skill: payroll");
    // A skill the search does not know of is not said to be none, and a page of documents says nothing of skills.
    const unsure = renderFindResult(
      found([
        skill("payroll", { strength: "loose", by: ["words"] }),
        skill("notes", { words: 0.5 }),
      ]),
    );
    expect(unsure).not.toContain("no skill among them");
    const documents = renderFindResult(
      found([
        document("docs/leave.md", { strength: "loose", by: ["meaning"] }),
        document("docs/b.md"),
      ]),
    );
    expect(documents).not.toContain("no skill among them");
  });

  it("says one loose match in the singular", () => {
    const text = renderFindResult(
      found([skill("notes"), skill("payroll", { strength: "loose", by: ["reranker"] })]),
    );
    expect(text).toContain(
      "Loose match, with what counts against it:\n2. skill: payroll (skills/payroll/SKILL.md); judged irrelevant",
    );
  });

  it("says first that nothing matches closely where every result is loose", () => {
    const text = renderFindResult(
      found(
        [
          skill("payroll", { strength: "loose", by: ["words"] }),
          document("docs/leave.md", { strength: "loose", by: ["meaning"] }),
        ],
        "kubernetes cluster",
      ),
    );
    expect(text).toBe(
      [
        `No close match for "kubernetes cluster" in ${WHERE}. The nearest 2, each with what counts against it:`,
        "",
        "1. skill: payroll (skills/payroll/SKILL.md); few of the words in its description",
        "2. document: docs/leave.md - Leave; far in meaning",
      ].join("\n"),
    );
    const one = renderFindResult(found([skill("payroll", { strength: "loose", by: ["words"] })]));
    expect(one).toContain(
      `No close match for "minutes" in ${WHERE}. The nearest, with what counts against it:`,
    );
  });

  it("lists the results as before where the search does not know", () => {
    const judged = renderFindResult(
      found([skill("notes", { words: 0.5, similarity: 0.5 }), document("docs/leave.md", {})]),
    );
    expect(judged).toBe(renderFindResult(found([skill("notes"), document("docs/leave.md")])));
    expect(judged).not.toContain("match");
  });

  it("keeps what a loose result is: a skill described only, a document without a title", () => {
    const text = renderFindResult(
      found([
        {
          ...skill("licensed", { strength: "loose", by: ["words"] }),
          describedOnly: true,
          license: { kind: "restrictive", name: "CC-BY-NC-4.0", source: path("LICENSE") },
        },
        {
          kind: "document",
          path: path("data/table.json"),
          title: undefined,
          summary: undefined,
          skillDirectory: undefined,
          match: { strength: "loose", by: ["meaning"] },
        },
      ]),
    );
    expect(text).toContain(
      "1. skill: licensed (skills/licensed/SKILL.md); described only (license: CC-BY-NC-4.0); few of the words in its description",
    );
    expect(text).toContain("2. document: data/table.json; far in meaning");
  });

  it("says nothing of a match in a listing, which has no query", () => {
    const listing = renderFindResult(
      found([skill("payroll", { strength: "loose", by: ["words"] })], null),
    );
    expect(listing).toContain("1. skill: payroll (skills/payroll/SKILL.md)\n   Does payroll.");
    expect(listing).not.toContain("match");
  });
});

describe("the match of a result in the find body", () => {
  it("round-trips, and is left out where the search has nothing of a result", () => {
    const result = found([
      skill("meeting-minutes", {
        strength: "close",
        by: ["words", "reranker"],
        words: 0.8,
        similarity: 0.52,
        relevance: 0.97,
      }),
      document("docs/leave.md", { strength: "loose", by: ["meaning"], similarity: 0.31 }),
      skill("notes", { words: 0.5 }),
      skill("plain"),
    ]);
    const body = findBody({ status: "ready", result });
    const parsed = restFindSchema.parse(JSON.parse(JSON.stringify(body)));
    if (parsed.status !== "ready") throw new Error("not ready");
    expect(parsed.items.map((item) => item.match)).toEqual([
      {
        strength: "close",
        by: ["words", "reranker"],
        words: 0.8,
        similarity: 0.52,
        relevance: 0.97,
      },
      { strength: "loose", by: ["meaning"], similarity: 0.31 },
      { words: 0.5 },
      undefined,
    ]);
    const back = findResultOf(parsed, mount);
    expect(back.items.map((item) => item.match)).toEqual(result.items.map((item) => item.match));
    expect(renderFindResult(back)).toBe(renderFindResult(result));
  });

  it("says the next step only where a skill is not loose, and a loose match in full below its line (ADR-0136)", () => {
    const words = { ...MCP_TOOL_WORDS, loadFound: "my skill <its path>" };
    const next =
      "Load the one that fits, or go on without one where none does: my skill <its path>";
    const loose = skill("instagram-post", {
      strength: "loose",
      by: ["reranker"],
      relevance: 0.001,
    });
    // A close match and a loose one: the step follows the results.
    const mixed = renderFindResult(
      found([skill("minutes", { strength: "close", by: ["words"], words: 1 }), loose]),
      words,
    );
    expect(mixed).toContain(
      `2. skill: instagram-post (skills/instagram-post/SKILL.md); judged irrelevant\n\n${next}`,
    );
    // A skill the search could not judge is one to choose among as well.
    expect(renderFindResult(found([skill("minutes"), loose]), words)).toContain(next);
    // Where the search has grounds against every skill it found, the first sentence says so,
    // and no line says to load one, whatever documents stand beside them.
    const none = renderFindResult(found([loose]), words);
    expect(none).toContain('No close match for "minutes"');
    expect(none).not.toContain("Load the one that fits");
    const besideADocument = renderFindResult(
      found([document("docs/leave.md", { strength: "close", by: ["words"] }), loose]),
      words,
    );
    expect(besideADocument).toContain("; no skill among them matches closely:");
    expect(besideADocument).not.toContain("Load the one that fits");
    // In full a loose match keeps its line and says below it what the search knows of it.
    const full = renderFindResult(found([skill("minutes"), loose]), words, { full: true });
    expect(full).toContain(
      "2. skill: instagram-post (skills/instagram-post/SKILL.md); judged irrelevant\n   Does instagram-post.\n",
    );
    expect(renderFindResult(found([skill("minutes"), loose]), words)).not.toContain(
      "Does instagram-post.",
    );
  });

  it("reads an answer of a deployment older than the field, and refuses a strength it does not know", () => {
    const body = findBody({ status: "ready", result: found([skill("notes")]) });
    expect(restFindSchema.safeParse(body).success).toBe(true);
    if (body.status !== "ready") throw new Error("not ready");
    const odd = { ...body, items: [{ ...body.items[0], match: { strength: "perfect" } }] };
    expect(restFindSchema.safeParse(odd).success).toBe(false);
  });
});
