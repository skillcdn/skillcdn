import { readdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { HEAD_SECTION, SECTIONING_VERSION } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { type CliIo, EXIT_CONFIG, EXIT_UNREADABLE, EXIT_USAGE, runCli } from "./cli.js";
import { newDirectory, repository } from "./testing/pack.js";
import { harness, json, run, servedAt } from "./testing/run.js";
import {
  type CachedSections,
  createFileVectorCache,
  createMemoryVectorCache,
  keyDirectoryOf,
  parseSections,
  serializeSections,
  timeLeft,
  type VectorKey,
} from "./vectors.js";

// The search by meaning over a directory (ADR-0064): the command embeds the sections of the
// directory with the server the environment names, keeps the vectors by the hash of each body,
// and ranks by words and meaning; a server that does not answer leaves the words to answer.

const FILES = {
  "SKILLCDN.md": "---\nname: Acme docs\ndescription: The documents of Acme.\n---\nBe brief.\n",
  "docs/fees.md":
    "# Fees\n\n## Late fee\n\nA late fee is a fixed amount added when an invoice is paid after its due date.\n",
  "docs/guide.md": "# Guide\n\nHow to write ad copy that sells.\n",
  "docs/private/SKILLCDN.md":
    "---\nname: Private notes\ndescription: Kept to the words.\nsearch:\n  meaning: false\n---\n",
  "docs/private/notes.md": "# Notes\n\nThe secret recipe stays here.\n",
};

const DIMENSIONS = 64;
const MODEL = "pretend/words";
const INSTRUCTION = "Find the section that answers the question";
/** Words the pretend model holds to mean the same: its one piece of meaning. */
const SYNONYMS: Readonly<Record<string, string>> = {
  overdue: "late",
  penalty: "fee",
  charge: "fee",
};

/** A vector of the words of a text, one bucket per word, so that texts of the same words are near. */
function vectorOf(text: string): number[] {
  const vector = new Array<number>(DIMENSIONS).fill(0);
  for (const raw of text.toLowerCase().match(/[a-z]+/g) ?? []) {
    const word = SYNONYMS[raw] ?? raw;
    let hash = 7;
    for (const char of word) {
      hash = (hash * 31 + char.charCodeAt(0)) % 1_000_003;
    }
    const at = hash % DIMENSIONS;
    vector[at] = (vector[at] ?? 0) + 1;
  }
  return vector;
}

/** An embeddings server in the shape the adapter speaks, remembering what it was asked to embed. */
function pretendServer(options: { readonly down?: boolean } = {}) {
  const documents: string[] = [];
  const queries: string[] = [];
  const fetch: NonNullable<CliIo["fetch"]> = async (_input, init) => {
    if (options.down === true) {
      throw new TypeError("fetch failed");
    }
    const body = JSON.parse(String(init.body)) as { readonly input: readonly string[] };
    const data = body.input.map((text, index) => {
      const query = text.startsWith("Instruct:")
        ? text.slice(text.indexOf("Query:") + "Query:".length)
        : undefined;
      (query === undefined ? documents : queries).push(query ?? text);
      return { index, embedding: vectorOf(query ?? text) };
    });
    return json({ data, usage: { prompt_tokens: 3 } });
  };
  return { fetch, documents, queries };
}

const ENVIRONMENT = {
  EMBEDDINGS_URL: "http://127.0.0.1:9/v1/embeddings",
  EMBEDDINGS_MODEL: MODEL,
  EMBEDDINGS_DIMENSIONS: String(DIMENSIONS),
  EMBEDDINGS_QUERY_INSTRUCTION: INSTRUCTION,
};

/** Runs the command where the environment names that server to embed with. */
const meaningful = (
  args: string[],
  server: ReturnType<typeof pretendServer>,
  io: Partial<CliIo> = {},
) => run(args, { environment: ENVIRONMENT, fetch: server.fetch, ...io });

describe("skillcdn find, by meaning", () => {
  it("embeds the directory once, keeps the vectors, and ranks by words and meaning", async () => {
    const root = await repository(FILES);
    const cacheDir = await newDirectory();
    const cache = createFileVectorCache(cacheDir, process.pid);
    const first = pretendServer();
    const ran = await meaningful(["find", root, "overdue", "penalty"], first, { vectors: cache });
    expect(ran.code).toBe(0);
    // The words know neither word; the meaning finds the late fee.
    expect(ran.out).toContain("docs/fees.md");
    expect(ran.out).toContain("Ranked by words and meaning.");
    expect(first.queries).toEqual(["overdue penalty"]);
    expect(first.documents.some((text) => text.includes("A late fee is a fixed amount"))).toBe(
      true,
    );
    // A manifest that keeps its documents to the words keeps their text from the server.
    expect(first.documents.some((text) => text.includes("secret recipe"))).toBe(false);
    expect(ran.err).toContain(`Embedding 2 documents with ${MODEL}`);
    expect(ran.err).toContain("Embedded 2 documents");
    // The vectors are kept by the hash of each body, under the model.
    const key: VectorKey = {
      model: MODEL,
      dimensions: DIMENSIONS,
      sectioningVersion: SECTIONING_VERSION,
    };
    const kept = await readdir(join(cacheDir, "vectors", keyDirectoryOf(key)));
    expect(kept.filter((name) => /^[0-9a-f]+\.json$/.test(name))).toHaveLength(2);
    // The next run embeds the query alone.
    const second = pretendServer();
    const again = await meaningful(["find", root, "overdue", "penalty"], second, {
      vectors: cache,
    });
    expect(again.code).toBe(0);
    expect(again.out).toContain("docs/fees.md");
    expect(second.documents).toEqual([]);
    expect(second.queries).toEqual(["overdue penalty"]);
    expect(again.err).toBe("");
  });

  it("answers by words alone, and says so, when the server does not answer", async () => {
    const root = await repository(FILES);
    const server = pretendServer({ down: true });
    const ran = await meaningful(["find", root, "late", "fee"], server);
    expect(ran.code).toBe(0);
    expect(ran.out).toContain("docs/fees.md");
    expect(ran.out).toContain("Ranked by words alone this time");
    expect(ran.err).toContain("The search by meaning is off for what is not embedded yet");
  });

  it("calls no server for a read without words", async () => {
    const root = await repository(FILES);
    const server = pretendServer();
    const ran = await meaningful(["skills", root], server);
    expect(ran.code).toBe(0);
    expect(server.documents).toEqual([]);
    expect(server.queries).toEqual([]);
    expect(ran.err).toBe("");
  });

  it("reads the variables as a deployment does", async () => {
    const root = await repository(FILES);
    const stray = await run(["find", root, "fee"], { environment: { EMBEDDINGS_MODEL: MODEL } });
    expect(stray.code).toBe(EXIT_CONFIG);
    expect(stray.err).toContain("EMBEDDINGS_MODEL: read only with EMBEDDINGS_URL");
    const unnamed = await run(["find", root, "fee"], {
      environment: { EMBEDDINGS_URL: ENVIRONMENT.EMBEDDINGS_URL, EMBEDDINGS_DIMENSIONS: "ten" },
    });
    expect(unnamed.code).toBe(EXIT_CONFIG);
    expect(unnamed.err).toContain("EMBEDDINGS_MODEL: required with EMBEDDINGS_URL");
    expect(unnamed.err).toContain("EMBEDDINGS_DIMENSIONS: must be an integer between 32 and 4096");
    const reranker = await run(["find", root, "fee"], {
      environment: { ...ENVIRONMENT, RERANKER_URL: "ftp://x" },
    });
    expect(reranker.code).toBe(EXIT_CONFIG);
    expect(reranker.err).toContain("RERANKER_URL: must be an http or https URL");
    const scales = await run(["find", root, "fee"], {
      environment: {
        ...ENVIRONMENT,
        EMBEDDINGS_NEAR: "0.4",
        EMBEDDINGS_FAR: "0.5",
        RERANKER_RELEVANT: "half",
        RERANKER_IRRELEVANT: "0.01",
      },
    });
    expect(scales.code).toBe(EXIT_CONFIG);
    expect(scales.err).toContain("EMBEDDINGS_FAR: must not be over EMBEDDINGS_NEAR");
    expect(scales.err).toContain("RERANKER_RELEVANT: must be a number between -1000 and 1000");
    expect(scales.err).toContain("RERANKER_IRRELEVANT: read only with RERANKER_URL");
    const stranded = await run(["find", root, "fee"], { environment: { EMBEDDINGS_NEAR: "0.6" } });
    expect(stranded.code).toBe(EXIT_CONFIG);
    expect(stranded.err).toContain("EMBEDDINGS_NEAR: read only with EMBEDDINGS_URL");
  });

  it("says how near a result is once the environment says what the model's numbers mean (ADR-0138)", async () => {
    const root = await repository(FILES);
    // Nothing is judged by a model whose scale nobody said: the results are listed as they were.
    const unsaid = await meaningful(["find", root, "overdue", "penalty"], pretendServer());
    expect(unsaid.code).toBe(0);
    expect(unsaid.out).not.toContain("match");
    const said = await run(["find", root, "overdue", "penalty"], {
      environment: { ...ENVIRONMENT, EMBEDDINGS_NEAR: "0.3", EMBEDDINGS_FAR: "0.1" },
      fetch: pretendServer().fetch,
    });
    expect(said.code).toBe(0);
    // The late fee is near in meaning; the guide to ad copy shares no word of the model's.
    expect(said.out).toContain("1. document: docs/fees.md - Fees; a close match by meaning");
    expect(said.out).toContain(
      "Loose match, with what counts against it:\n2. document: docs/guide.md - Guide; far in meaning",
    );
  });

  it("names the first section that holds text under a heading alone the meaning found (ADR-0194)", async () => {
    // The chapter's heading is the nearest to the question and holds nothing but itself: what
    // the chapter says stands under the headings beneath it.
    const root = await repository({
      "SKILLCDN.md": FILES["SKILLCDN.md"],
      "docs/tariff.md":
        "# Tariff\n\nWhat a customer pays.\n\n## Late fee\n\n### Amount\n\nThe sum added is fixed.\n\n### Waiver\n\nA clerk may drop it once a year.\n",
    });
    const h = harness({ environment: ENVIRONMENT, fetch: pretendServer().fetch });
    // The words know neither word of the question.
    expect(await runCli(["find", root, "overdue", "penalty"], h.io)).toBe(0);
    expect(h.out()).toContain("Ranked by words and meaning.");
    expect(h.out()).toMatch(
      /Sections:\n {3}- Tariff > Late fee > Amount \(offset \d+, limit \d+\): The sum added is fixed\.\n {3}- Tariff > Late fee > Waiver \(/,
    );
    expect(h.out()).not.toMatch(/- Tariff > Late fee \(offset/);
  });
});

describe("skillcdn serve, by meaning", () => {
  it("serves by words at once and by meaning as the vectors arrive", async () => {
    const root = await repository(FILES);
    const server = pretendServer();
    const address = `/local/${basename(dirname(root))}/${basename(root)}`;
    const seen = { paths: [] as string[], ranking: undefined as unknown };
    const h = harness({
      environment: ENVIRONMENT,
      fetch: server.fetch,
      hold: async () => {
        const url = servedAt(h.out());
        const deadline = Date.now() + 15_000;
        for (;;) {
          const found = (await (
            await fetch(`${url}/api/v1/find${address}?query=overdue+penalty`)
          ).json()) as {
            readonly items?: readonly { readonly path: string }[];
            readonly ranking?: unknown;
          };
          seen.paths = found.items?.map((item) => item.path) ?? [];
          seen.ranking = found.ranking;
          if (seen.paths.includes("docs/fees.md") || Date.now() > deadline) {
            break;
          }
          await sleep(50);
        }
      },
    });
    expect(await runCli(["serve", root, "--port", "0"], h.io)).toBe(0);
    expect(seen.paths).toContain("docs/fees.md");
    // By meaning, whether or not the second document was embedded by then: while it goes on,
    // the answer says how far the embedding is.
    expect(seen.ranking).toMatchObject({ meaning: true, reranked: false });
    expect(h.err()).toContain(`Embedding 2 documents with ${MODEL}`);
  }, 30_000);
});

describe("the vector cache", () => {
  const key: VectorKey = { model: MODEL, dimensions: 4, sectioningVersion: 1 };
  const sections: CachedSections = [
    { heading: [], offset: 0, length: 10, section: 0, vector: Float32Array.from([1, 0, 0, 0]) },
    {
      heading: ["A", "B"],
      offset: 10,
      length: 20,
      section: 1,
      vector: Float32Array.from([0, 0.5, 0.5, 0]),
    },
  ];

  it("writes a body's sections as one file and reads them back", () => {
    expect(parseSections(JSON.parse(serializeSections(key, sections)), key)).toEqual(sections);
    expect(parseSections(JSON.parse(serializeSections(key, [])), key)).toEqual([]);
  });

  it("keeps a skill's head as one, and numbers the sections without it (ADR-0094)", () => {
    const head = {
      heading: [],
      offset: 0,
      length: 0,
      section: HEAD_SECTION,
      vector: Float32Array.from([0, 0, 0, 1]),
    };
    const file = JSON.parse(serializeSections(key, [head, ...sections])) as {
      sections: Record<string, unknown>[];
    };
    expect(file.sections.map((section) => section.head)).toEqual([true, undefined, undefined]);
    expect(parseSections(file, key)).toEqual([head, ...sections]);
    // A file that says anything else of a head, or has two, is not one of ours.
    const marked = (at: number, value: unknown) => ({
      ...file,
      sections: file.sections.map((section, index) =>
        index === at ? { ...section, head: value } : section,
      ),
    });
    expect(parseSections(marked(0, "yes"), key)).toBeUndefined();
    expect(parseSections(marked(1, true), key)).toBeUndefined();
  });

  it("reads nothing from a file of another shape, another model's dimensions, or vectors that do not add up", () => {
    const file = JSON.parse(serializeSections(key, sections)) as Record<string, unknown>;
    expect(parseSections(null, key)).toBeUndefined();
    expect(parseSections({ ...file, version: 2 }, key)).toBeUndefined();
    expect(parseSections(file, { ...key, dimensions: 8 })).toBeUndefined();
    expect(parseSections({ ...file, vectors: String(file.vectors).slice(8) }, key)).toBeUndefined();
    expect(parseSections({ ...file, sections: [{ heading: "A" }] }, key)).toBeUndefined();
  });

  it("keeps files under the model's directory by the hash of the body, and nothing for a hash that is not one", async () => {
    const directory = await newDirectory();
    const cache = createFileVectorCache(directory, process.pid);
    const sha = "a".repeat(40);
    expect(await cache.read(key, sha)).toBeUndefined();
    await cache.write(key, sha, sections);
    expect(await cache.read(key, sha)).toEqual(sections);
    expect(await readdir(join(directory, "vectors", keyDirectoryOf(key)))).toEqual([`${sha}.json`]);
    await cache.write(key, "../escape", sections);
    expect(await cache.read(key, "../escape")).toBeUndefined();
    const memory = createMemoryVectorCache();
    await memory.write(key, sha, sections);
    expect(await memory.read(key, sha)).toBe(sections);
  });

  it("names a key's directory after the model, safely", () => {
    expect(keyDirectoryOf(key)).toMatch(/^pretend_words-[0-9a-f]{8}-4-v1$/);
    expect(keyDirectoryOf({ ...key, model: "../x" })).toMatch(/^.._x-[0-9a-f]{8}-4-v1$/);
  });
});

describe("skillcdn embed", () => {
  it("embeds a directory ahead of the first search, and a search then embeds nothing", async () => {
    const root = await repository(FILES);
    const cache = createFileVectorCache(await newDirectory(), process.pid);
    const server = pretendServer();
    const first = await meaningful(["embed", root], server, { vectors: cache });
    expect(first.code).toBe(0);
    expect(first.out).toMatch(
      /^Embedded 2 documents \(\d+ sections\) of .*acme with pretend\/words\. The vectors are kept in /,
    );
    expect(first.err).toContain(`Embedding 2 documents with ${MODEL}`);
    expect(server.documents.length).toBeGreaterThan(0);
    expect(server.queries).toEqual([]);

    // Again: nothing is left to embed, and the server is not asked.
    const again = pretendServer();
    const second = await meaningful(["embed", root], again, { vectors: cache });
    expect(second.code).toBe(0);
    expect(second.out).toContain("Nothing to embed: the 2 documents of ");
    expect(again.documents).toEqual([]);

    // A search afterwards asks the server for the query alone, and ranks by meaning at once.
    const search = pretendServer();
    const found = await meaningful(["find", root, "overdue", "penalty"], search, {
      vectors: cache,
    });
    expect(found.code).toBe(0);
    expect(found.out).toContain("docs/fees.md");
    expect(found.out).toContain("Ranked by words and meaning.");
    expect(search.documents).toEqual([]);
    expect(search.queries).toEqual(["overdue penalty"]);
  });

  it("embeds a skill's name and description as its head, and adds it to vectors kept before a skill had one (ADR-0094)", async () => {
    const root = await repository({
      "skills/dunning/SKILL.md":
        "---\nname: dunning\ndescription: Reminds a customer of an unpaid invoice.\n---\n# Steps\n\nRead the ledger first.\n",
      "docs/guide.md": FILES["docs/guide.md"],
    });
    const cacheDir = await newDirectory();
    const cache = createFileVectorCache(cacheDir, process.pid);
    const HEAD = "dunning: Reminds a customer of an unpaid invoice.";
    const server = pretendServer();
    const first = await meaningful(["embed", root], server, { vectors: cache });
    expect(first.code).toBe(0);
    // The head is one text of its own, beside the section under the skill's name.
    expect(server.documents).toContain(HEAD);
    expect(server.documents).toContain("dunning > Steps: Read the ledger first.");

    // As the vectors of a skill were kept before a skill had a head: its sections alone.
    const key: VectorKey = {
      model: MODEL,
      dimensions: DIMENSIONS,
      sectioningVersion: SECTIONING_VERSION,
    };
    const names = await readdir(join(cacheDir, "vectors", keyDirectoryOf(key)));
    let stripped = 0;
    for (const name of names) {
      const sha = basename(name, ".json");
      const kept = await cache.read(key, sha);
      if (kept?.some((section) => section.section === HEAD_SECTION)) {
        await cache.write(
          key,
          sha,
          kept.filter((section) => section.section !== HEAD_SECTION),
        );
        stripped += 1;
      }
    }
    expect(stripped).toBe(1);

    // The next run embeds the head alone, and keeps it with the sections that were there.
    const again = pretendServer();
    const second = await meaningful(["embed", root], again, { vectors: cache });
    expect(second.code).toBe(0);
    expect(again.documents).toEqual([HEAD]);
    expect(second.out).toMatch(/^Embedded 1 document \(1 section\) of /);
    const third = pretendServer();
    const last = await meaningful(["embed", root], third, { vectors: cache });
    expect(last.code).toBe(0);
    expect(third.documents).toEqual([]);
    expect(last.out).toContain("Nothing to embed: the 2 documents of ");

    // What a skill says it does finds it by meaning, whatever its steps say.
    const search = pretendServer();
    const found = await meaningful(["find", root, "reminds", "customer"], search, {
      vectors: cache,
    });
    expect(found.code).toBe(0);
    expect(found.out).toContain("dunning");
    expect(search.documents).toEqual([]);
  });

  it("says how far it is and about how long is left, every little while", async () => {
    const root = await repository(FILES);
    const server = pretendServer();
    // A clock that moves twenty seconds whenever it is read: once to begin, once per document.
    let time = Date.parse("2026-11-11T00:00:00Z");
    const ran = await run(["embed", root], {
      environment: ENVIRONMENT,
      fetch: server.fetch,
      now: () => {
        time += 20_000;
        return new Date(time);
      },
    });
    expect(ran.code).toBe(0);
    expect(ran.err).toContain("Embedded 1 of 2 documents, about 20 s left.");
  });

  it("needs a server to embed with, and one directory", async () => {
    const root = await repository(FILES);
    const none = await run(["embed", root]);
    expect(none.code).toBe(EXIT_CONFIG);
    expect(none.err).toContain("EMBEDDINGS_URL: required to embed");
    for (const args of [["embed", root, root], ["embed"]]) {
      expect((await run(args, { environment: ENVIRONMENT })).code).toBe(EXIT_USAGE);
    }
  });

  it("stops with what it embedded when the server fails, and says to run it again", async () => {
    const root = await repository(FILES);
    const down = pretendServer({ down: true });
    const ran = await meaningful(["embed", root], down);
    expect(ran.code).toBe(EXIT_UNREADABLE);
    expect(ran.out).toContain("Stopped: 0 documents of ");
    expect(ran.out).toContain("run the command again to go on");
    expect(ran.err).toContain("The search by meaning is off for what is not embedded yet");
  });
});

describe("timeLeft", () => {
  it.each([
    [0, "about 0 s left"],
    [40_400, "about 40 s left"],
    [89_000, "about 89 s left"],
    [90_000, "about 2 min left"],
    [80 * 60_000, "about 80 min left"],
    [120 * 60_000, "about 2 h left"],
    [130 * 60_000, "about 2 h 10 min left"],
    [-5, "about 0 s left"],
  ])("says %d ms as %s", (milliseconds, said) => {
    expect(timeLeft(milliseconds)).toBe(said);
  });
});
