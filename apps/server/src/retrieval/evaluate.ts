import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  type Embedder,
  embeddable,
  embeddedTextsOf,
  embeddingBatches,
  type FindResult,
  type IndexLimits,
  type MatchScales,
  meaningSearchOf,
  parseAddress,
  type RepoPath,
  type Reranker,
  ROOT_PATH,
} from "@skillcdn/core";
import { INDEX_LIMIT_DEFAULTS, readDirectory } from "@skillcdn/indexer";
import {
  createMemoryIndex,
  type MemorySectionVector,
  type MountContext,
  Reader,
} from "@skillcdn/reader";
import * as z from "zod";

// The retrieval evaluation sets (ADR-0063): questions with the sections that answer them, asked
// of the document-pack fixture and of the multilingual-pack fixture, and the numbers a search is
// held to. A change to the word rules, to the ranking or to a model is measured here, by the same
// reads an agent makes.

/** The first set: the handbook of a fictional product in English and of an office in Korean. */
export const RETRIEVAL_SET_PATH = fileURLToPath(
  new URL("../../fixtures/retrieval/questions.json", import.meta.url),
);
export const DOCUMENT_PACK_PATH = fileURLToPath(
  new URL("../../fixtures/.repositories/document-pack/", import.meta.url),
);
/**
 * The second set: the library of an invented federation in six languages, in the vocabulary of
 * research and defense documents, with questions in other words than the document, in another
 * language than it, and with a term of it verbatim.
 */
export const MULTILINGUAL_SET_PATH = fileURLToPath(
  new URL("../../fixtures/retrieval/multilingual-questions.json", import.meta.url),
);
export const MULTILINGUAL_PACK_PATH = fileURLToPath(
  new URL("../../fixtures/.repositories/multilingual-pack/", import.meta.url),
);
/**
 * The specification pack: an invented specification laid out as a long original is, with numbered
 * clauses, tables of codes in several files, definitions in a notation of its own and an index.
 * Its questions are made from the pack itself: the numbers, the table names, the definition names
 * and the words its tables join with slashes and dots (ADR-0078, ADR-0079).
 */
export const SPECIFICATION_PACK_PATH = fileURLToPath(
  new URL("../../fixtures/.repositories/specification-pack/", import.meta.url),
);

/** A language tag as the sets write one: `en`, `ko`, `pt-BR`. */
const languageSchema = z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/);
const answerSchema = z.object({
  path: z.string().min(1),
  heading: z.array(z.string()),
  /** The language the answering document is written in, when it is not the question's. */
  language: languageSchema.optional(),
});
/**
 * How a question is written: in other words than the document (`paraphrase`), in another
 * language than the document (`cross`), or with a term of the document verbatim, a code or a
 * number (`exact-term`), which the words should win and the fusion must not lose.
 */
export const QUESTION_KINDS = ["paraphrase", "cross", "exact-term"] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];
const questionSchema = z.object({
  id: z.string().min(1),
  language: languageSchema,
  query: z.string().min(1),
  kind: z.enum(QUESTION_KINDS).optional(),
  /** The domain of the documents asked, as a set groups them (`research`, `defense`). */
  domain: z.string().min(1).optional(),
  answers: z.array(answerSchema).min(1),
});
const retrievalSetSchema = z.object({
  pack: z.string(),
  questions: z.array(questionSchema).min(1),
});

export type RetrievalQuestion = z.infer<typeof questionSchema>;
export type RetrievalSet = z.infer<typeof retrievalSetSchema>;

/** The questions and their answers, as the fixture file states them. */
export function loadRetrievalSet(path = RETRIEVAL_SET_PATH): RetrievalSet {
  return retrievalSetSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}

/** How many results a question is given: the first page an agent sees over MCP. */
export const RETRIEVAL_PAGE = 5;

/** What one search answered, as the numbers are taken from it. */
export interface RetrievalOutcome {
  readonly id: string;
  /** The language the question is written in. */
  readonly language: string;
  readonly kind: QuestionKind | undefined;
  readonly domain: string | undefined;
  /** The languages of the answering documents; the question's where the set does not say. */
  readonly documentLanguages: readonly string[];
  /** The answering document is the first result. */
  readonly fileAt1: boolean;
  /** An answering document is on the page. */
  readonly fileAt5: boolean;
  /** The answering document's first named section answers. */
  readonly sectionAt1: boolean;
  /** The answering section is among the first two named. */
  readonly sectionAt2: boolean;
}

/** The numbers over a set of questions, each as a share from 0 to 1. */
export interface RetrievalScore {
  readonly questions: number;
  readonly fileAt1: number;
  readonly fileAt5: number;
  readonly sectionAt1: number;
  readonly sectionAt2: number;
  /** The questions whose answering document was not on the page. */
  readonly missed: readonly string[];
  readonly outcomes: readonly RetrievalOutcome[];
}

const sameHeading = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((text, index) => text === b[index]);

/** The numbers of one question from the page a search answered. */
export function scoreQuestion(question: RetrievalQuestion, result: FindResult): RetrievalOutcome {
  const items = result.items.slice(0, RETRIEVAL_PAGE);
  const pathOf = (item: FindResult["items"][number]): string =>
    item.kind === "skill" ? (item.path ?? `${item.directory}/SKILL.md`) : item.path;
  const answering = items.findIndex((item) =>
    question.answers.some((answer) => answer.path === pathOf(item)),
  );
  const found = answering >= 0 ? items[answering] : undefined;
  const sections =
    found?.kind === "document" ? (found.sections ?? []).map((section) => section.heading) : [];
  const answers = question.answers.filter(
    (answer) => found !== undefined && answer.path === pathOf(found),
  );
  const sectionAt = (depth: number): boolean =>
    sections
      .slice(0, depth)
      .some((heading) => answers.some((answer) => sameHeading(answer.heading, heading)));
  return {
    id: question.id,
    language: question.language,
    kind: question.kind,
    domain: question.domain,
    documentLanguages: [
      ...new Set(question.answers.map((answer) => answer.language ?? question.language)),
    ],
    fileAt1: answering === 0,
    fileAt5: answering >= 0,
    sectionAt1: sectionAt(1),
    sectionAt2: sectionAt(2),
  };
}

/** The numbers over the given outcomes. */
function scoreOutcomes(outcomes: readonly RetrievalOutcome[]): RetrievalScore {
  const share = (pick: (outcome: RetrievalOutcome) => boolean): number =>
    outcomes.length === 0 ? 0 : outcomes.filter(pick).length / outcomes.length;
  return {
    questions: outcomes.length,
    fileAt1: share((outcome) => outcome.fileAt1),
    fileAt5: share((outcome) => outcome.fileAt5),
    sectionAt1: share((outcome) => outcome.sectionAt1),
    sectionAt2: share((outcome) => outcome.sectionAt2),
    missed: outcomes.filter((outcome) => !outcome.fileAt5).map((outcome) => outcome.id),
    outcomes,
  };
}

/** The numbers over the whole set, for a search that answers a query with its first page. */
export async function evaluateRetrieval(
  set: RetrievalSet,
  find: (question: RetrievalQuestion) => Promise<FindResult>,
): Promise<RetrievalScore> {
  const outcomes: RetrievalOutcome[] = [];
  for (const question of set.questions) {
    outcomes.push(scoreQuestion(question, await find(question)));
  }
  return scoreOutcomes(outcomes);
}

/** The score of the questions `pick` chooses, from a score over the whole set. */
export function scoreOf(
  score: RetrievalScore,
  pick: (outcome: RetrievalOutcome) => boolean,
): RetrievalScore {
  return scoreOutcomes(score.outcomes.filter(pick));
}

/** The score of the questions written in one language. */
export function scoreOfLanguage(score: RetrievalScore, language: string): RetrievalScore {
  return scoreOf(score, (outcome) => outcome.language === language);
}

/** The distinct values among the outcomes, in the order the set has them. */
const distinct = (values: readonly (string | undefined)[]): string[] => [
  ...new Set(values.filter((value): value is string => value !== undefined)),
];

/**
 * The numbers as a table for a person: a row per language the questions are written in, then,
 * where the set says them, per kind of question, per domain and, for the questions in another
 * language than their document, per language of the document reached; and one row for all.
 */
export function formatRetrievalReport(score: RetrievalScore): string {
  const percent = (value: number): string => `${Math.round(value * 100)}%`;
  const row = (label: string, part: RetrievalScore): string =>
    `${label.padEnd(12)} ${String(part.questions).padStart(3)}  ${percent(part.fileAt1).padStart(7)} ${percent(part.fileAt5).padStart(7)} ${percent(part.sectionAt1).padStart(10)} ${percent(part.sectionAt2).padStart(10)}`;
  const outcomes = score.outcomes;
  const lines = [`${"".padEnd(12)}   n   file@1  file@5  section@1  section@2`];
  for (const language of distinct(outcomes.map((outcome) => outcome.language))) {
    lines.push(row(language, scoreOfLanguage(score, language)));
  }
  for (const kind of distinct(outcomes.map((outcome) => outcome.kind))) {
    lines.push(
      row(
        kind,
        scoreOf(score, (outcome) => outcome.kind === kind),
      ),
    );
  }
  for (const domain of distinct(outcomes.map((outcome) => outcome.domain))) {
    lines.push(
      row(
        domain,
        scoreOf(score, (outcome) => outcome.domain === domain),
      ),
    );
  }
  const crossed = outcomes.filter((outcome) => outcome.kind === "cross");
  for (const language of distinct(crossed.flatMap((outcome) => outcome.documentLanguages))) {
    lines.push(
      row(
        `cross:${language}`,
        scoreOf(
          score,
          (outcome) => outcome.kind === "cross" && outcome.documentLanguages.includes(language),
        ),
      ),
    );
  }
  lines.push(row("all", score));
  if (score.missed.length > 0) {
    lines.push(`missed on the page: ${score.missed.join(", ")}`);
  }
  return `${lines.join("\n")}\n`;
}

/** The search by meaning a profile is measured with (ADR-0065): its embedder, and its reranker when it has one. */
export interface MeaningUnderEvaluation {
  readonly embedder: Embedder;
  readonly reranker?: Reranker | undefined;
  /** How many of the first results the reranker scores; the reader's default when left out. */
  readonly rerankCandidates?: number | undefined;
  /** What the numbers of the models mean (ADR-0138); left out, nothing is judged by them. */
  readonly scales?: MatchScales | undefined;
}

/** What embedding the directory took, for the report. */
export interface EmbeddedDirectory {
  readonly bodies: number;
  readonly sections: number;
  readonly milliseconds: number;
}

export type MemorySearch = (query: string, path?: string) => Promise<FindResult>;

/**
 * A search over a directory as the command searches it: the directory read into an index in
 * memory, and the reader's `find` over it, one page at a time. With `meaning`, the sections of
 * the directory's documents are embedded first, as a deployment's worker embeds them, and the
 * search is by words and meaning, reranked where the profile has a reranker.
 */
export async function memorySearch(
  directory = DOCUMENT_PACK_PATH,
  limits: IndexLimits = INDEX_LIMIT_DEFAULTS,
): Promise<MemorySearch> {
  return (await memorySearchOf(directory, limits, undefined)).find;
}

/**
 * A directory read as the command reads it, with the reader over it: for what a test asks of a
 * pack besides a search, its outlines and its tables and code blocks as data.
 */
export async function memoryReader(
  directory = DOCUMENT_PACK_PATH,
  limits: IndexLimits = INDEX_LIMIT_DEFAULTS,
): Promise<{ readonly reader: Reader<MountContext>; readonly mount: MountContext }> {
  const made = await memorySearchOf(directory, limits, undefined);
  return { reader: made.reader, mount: made.mount };
}

export async function memorySearchWithMeaning(
  meaning: MeaningUnderEvaluation,
  directory = DOCUMENT_PACK_PATH,
  limits: IndexLimits = INDEX_LIMIT_DEFAULTS,
): Promise<{ readonly find: MemorySearch; readonly embedded: EmbeddedDirectory }> {
  const made = await memorySearchOf(directory, limits, meaning);
  if (made.embedded === undefined) {
    throw new Error("the directory was not embedded");
  }
  return { find: made.find, embedded: made.embedded };
}

async function memorySearchOf(
  directory: string,
  limits: IndexLimits,
  meaning: MeaningUnderEvaluation | undefined,
): Promise<{
  readonly find: MemorySearch;
  readonly embedded: EmbeddedDirectory | undefined;
  readonly reader: Reader<MountContext>;
  readonly mount: MountContext;
}> {
  const read = await readDirectory({
    directory,
    limits,
    repository: { owner: "acme", name: "document-pack" },
  });
  const parsed = parseAddress("/gh/acme/document-pack");
  if (!parsed.ok) {
    throw new Error("the fixture address does not parse");
  }
  const mount: MountContext = {
    address: { ...parsed.value, path: ROOT_PATH },
    commit: read.commit,
    verified: true,
    limits: {},
    repository: "acme/document-pack",
    description: undefined,
    sourceUrl: (path: RepoPath) => `file:///${path}`,
    rawUrl: (path: RepoPath) => `file:///${path}`,
  };
  let embedded: EmbeddedDirectory | undefined;
  let vectors: Map<string, MemorySectionVector[]> | undefined;
  if (meaning !== undefined) {
    // The bodies a worker would embed, embedded as it embeds them: the same text per section,
    // in the same calls, so that the numbers are a deployment's numbers.
    const started = performance.now();
    vectors = new Map();
    const allowed = meaningSearchOf(read.index.entries);
    let sections = 0;
    for (const entry of read.index.entries) {
      if (
        !entry.visible ||
        !embeddable(entry) ||
        !allowed(entry.path) ||
        vectors.has(entry.blobSha)
      ) {
        continue;
      }
      const text = await read.blobs.read(entry.blobSha);
      if (text === undefined) {
        continue;
      }
      const cut = embeddedTextsOf(entry, text);
      const texts = cut.map((section) => section.text);
      const made: MemorySectionVector[] = [];
      for (const batch of embeddingBatches(texts, meaning.embedder)) {
        const answer = await meaning.embedder.embed(
          batch.map((at) => texts[at] ?? ""),
          "document",
        );
        batch.forEach((at, position) => {
          const section = cut[at];
          const vector = answer.vectors[position];
          if (section !== undefined && vector !== undefined) {
            made.push({
              heading: section.heading,
              offset: section.offset,
              length: section.length,
              section: section.section,
              vector,
            });
          }
        });
      }
      vectors.set(entry.blobSha, made);
      sections += made.length;
    }
    embedded = { bodies: vectors.size, sections, milliseconds: performance.now() - started };
  }
  const known = vectors;
  const index = createMemoryIndex({
    index: read.index,
    blobs: read.blobs,
    ...(known === undefined ? {} : { vectors: { sectionsOf: (blobSha) => known.get(blobSha) } }),
  });
  const reader = new Reader<MountContext>({
    limits,
    index: async () => ({ status: "ready", index }),
    ...(meaning === undefined
      ? {}
      : {
          meaning: {
            embedder: meaning.embedder,
            reranker: meaning.reranker,
            rerankCandidates: meaning.rerankCandidates,
            scales: meaning.scales,
          },
        }),
  });
  const find: MemorySearch = async (query, path) => {
    const answer = await reader.find(
      mount,
      { query, limit: RETRIEVAL_PAGE, ...(path === undefined ? {} : { path }) },
      0,
    );
    if (answer.status !== "ready") {
      throw new Error("the index of a directory is always ready");
    }
    return answer.result;
  };
  return { find, embedded, reader, mount };
}

/**
 * What the first page of a search says of how its results match (ADR-0138): that one of them is
 * a close match, that none is where the search has grounds against every one of them, or
 * neither, which is the results listed as they come.
 */
export type PageMatch = "close" | "none" | "unsure";

/** What a page says of its matches, as `renderFindResult` says it. */
export function pageMatch(result: FindResult): PageMatch {
  const items = result.items.slice(0, RETRIEVAL_PAGE);
  if (items.some((item) => item.match?.strength === "close")) {
    return "close";
  }
  return items.length > 0 && items.every((item) => item.match?.strength === "loose")
    ? "none"
    : "unsure";
}

/**
 * What a set of queries was told of its matches, and the evidence a model's scale is read from:
 * the similarity of the nearest result of each first page and the highest score a reranker gave
 * on it, where the search has them.
 */
export interface MatchScore {
  readonly questions: number;
  /** The share of the queries whose first page holds a close match. */
  readonly close: number;
  /** The share told that nothing matches closely. */
  readonly none: number;
  /**
   * The share told that no skill matches closely: the pages that hold a skill and whose every
   * skill is loose, the ones told that nothing matches among them.
   */
  readonly noSkill: number;
  readonly similarity: readonly number[];
  readonly relevance: readonly number[];
}

/** The matches of the first pages of `queries`, each asked as `find` asks it. */
export async function evaluateMatch(
  queries: readonly string[],
  find: (query: string) => Promise<FindResult>,
): Promise<MatchScore> {
  let close = 0;
  let none = 0;
  let noSkill = 0;
  const similarity: number[] = [];
  const relevance: number[] = [];
  const highest = (values: readonly (number | undefined)[]): number | undefined => {
    const known = values.filter((value): value is number => value !== undefined);
    return known.length === 0 ? undefined : Math.max(...known);
  };
  for (const query of queries) {
    const result = await find(query);
    const page = pageMatch(result);
    close += page === "close" ? 1 : 0;
    none += page === "none" ? 1 : 0;
    const items = result.items.slice(0, RETRIEVAL_PAGE);
    const skills = items.filter((item) => item.kind === "skill");
    noSkill +=
      skills.length > 0 && skills.every((item) => item.match?.strength === "loose") ? 1 : 0;
    const nearest = highest(items.map((item) => item.match?.similarity));
    const scored = highest(items.map((item) => item.match?.relevance));
    if (nearest !== undefined) similarity.push(nearest);
    if (scored !== undefined) relevance.push(scored);
  }
  const share = (count: number): number => (queries.length === 0 ? 0 : count / queries.length);
  return {
    questions: queries.length,
    close: share(close),
    none: share(none),
    noSkill: share(noSkill),
    similarity,
    relevance,
  };
}

/**
 * The matches of a set of queries as one line for a person: what the pages said, and where the
 * tenth, the middle and the ninetieth of a hundred stand among the nearest similarities and the
 * highest scores. A model's scale is read from two such lines, of the questions a pack answers
 * and of questions it does not: near is above where the second line ends, far under where the
 * first begins.
 */
export function formatMatchReport(label: string, score: MatchScore): string {
  const percent = (value: number): string => `${Math.round(value * 100)}%`;
  const spread = (name: string, values: readonly number[]): string => {
    if (values.length === 0) {
      return "";
    }
    const sorted = [...values].sort((a, b) => a - b);
    const at = (part: number): string =>
      (sorted[Math.min(sorted.length - 1, Math.floor(part * sorted.length))] ?? 0).toFixed(2);
    return `; ${name} p10 ${at(0.1)}, p50 ${at(0.5)}, p90 ${at(0.9)}`;
  };
  return `${label}: ${score.questions} queries, a close match on ${percent(score.close)}, none on ${percent(score.none)}${score.noSkill > 0 ? `, no skill on ${percent(score.noSkill)}` : ""}${spread("nearest similarity", score.similarity)}${spread("highest score", score.relevance)}\n`;
}
