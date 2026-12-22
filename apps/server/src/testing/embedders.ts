import { createHash } from "node:crypto";
import { type Embedder, SECTIONING_VERSION } from "@skillcdn/core";
import type { VectorKey } from "@skillcdn/db";

// Test support: embedders that answer in the process.

export interface FakeEmbedder {
  readonly embedder: Embedder;
  /** The texts of each call that was answered, in order. */
  readonly calls: string[][];
  /** The texts that were embedded as the question of a search. */
  readonly questions: string[];
  /** Makes the next call fail, and that one alone. */
  fail(error: Error): void;
}

function fakeEmbedder(
  shape: Pick<Embedder, "model" | "dimensions" | "maxTexts">,
  vectorOf: (text: string) => Float32Array,
): FakeEmbedder {
  const calls: string[][] = [];
  const questions: string[] = [];
  let failNext: Error | undefined;
  const embedder: Embedder = {
    ...shape,
    maxTextChars: 8000,
    maxBatchChars: 32_000,
    async embed(texts, as) {
      if (failNext !== undefined) {
        const error = failNext;
        failNext = undefined;
        throw error;
      }
      if (texts.length > shape.maxTexts) {
        throw new Error(`${texts.length} texts in one call`);
      }
      calls.push([...texts]);
      if (as === "query") {
        questions.push(...texts);
      }
      return {
        vectors: texts.map(vectorOf),
        tokens: texts.reduce((sum, text) => sum + text.length, 0),
      };
    },
  };
  return {
    embedder,
    calls,
    questions,
    fail(error) {
      failNext = error;
    },
  };
}

const unit = (vector: Float32Array): Float32Array => {
  const length = Math.hypot(...vector);
  return length === 0 ? vector : vector.map((value) => value / length);
};

/** What the vectors of {@link hashEmbedder} are kept under. */
export const HASH_KEY: VectorKey = {
  model: "fake-embedding",
  dimensions: 8,
  sectioningVersion: SECTIONING_VERSION,
};

/** A unit vector made of the whole text: the same for the same text, and nothing for the rest. */
export function hashVectorOf(text: string): Float32Array {
  const digest = createHash("sha256").update(text).digest();
  return unit(
    Float32Array.from({ length: HASH_KEY.dimensions }, (_, at) => (digest[at] ?? 0) - 128),
  );
}

/** An embedder for tests of what is embedded and when, where no text has to be near another. */
export const hashEmbedder = (maxTexts = 4): FakeEmbedder =>
  fakeEmbedder({ model: HASH_KEY.model, dimensions: HASH_KEY.dimensions, maxTexts }, hashVectorOf);

/**
 * An embedder that takes a text for the bag of its words, so that texts that share words are
 * near. It reads letters alone, so a number is nothing to it and a name one word among many, and
 * `synonyms` is what it knows that the words do not: a word that means another.
 */
export function bagOfWords(synonyms: Readonly<Record<string, string>> = {}): FakeEmbedder {
  const dimensions = 64;
  return fakeEmbedder({ model: "bag-of-words", dimensions, maxTexts: 16 }, (text) => {
    const vector = new Float32Array(dimensions);
    for (const token of text.toLowerCase().match(/[a-z]+/g) ?? []) {
      const word = synonyms[token] ?? token;
      const at = (createHash("sha1").update(word).digest()[0] ?? 0) % dimensions;
      vector[at] = (vector[at] ?? 0) + 1;
    }
    return unit(vector);
  });
}
