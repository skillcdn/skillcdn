import type { HubResult } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { standingClock } from "../testing/clock.js";
import { SearchBusyError, type SearchCacheOptions, withSearchCache } from "./cache.js";
import type { HubSearch, SearchScope } from "./hub.js";

// The search across every pack behind its cache (ADR-0075): one answer per question for a
// while, one search per question in flight, and only so many searches at once.

const answer = (query: string): HubResult => ({ query, packs: 1, items: [] });

/** The scope of whoever reads what everyone reads. */
const everyone: SearchScope = { key: "visitor", admits: () => true, isPrivate: () => false };

/**
 * A search behind its cache, on a clock that stands until a test moves it: `asked` is what
 * reached the search behind, and `forgotten` how often it was told to forget.
 */
function cachedOver(
  search: (query: string) => Promise<HubResult>,
  options: Partial<SearchCacheOptions> = {},
) {
  const asked: string[] = [];
  const clock = standingClock(0);
  const state = { forgotten: 0 };
  const hub: HubSearch = {
    packs: async () => 1,
    forget: () => {
      state.forgotten += 1;
    },
    search: (query) => {
      asked.push(query);
      return search(query);
    },
  };
  const cached = withSearchCache(hub, {
    ttlMs: 1000,
    entries: 10,
    concurrency: 4,
    clock,
    ...options,
  });
  return { cached, asked, clock, state };
}

/** One whose search answers when told to. */
function heldBack(options: Partial<SearchCacheOptions> = {}) {
  const waiting: (() => void)[] = [];
  const made = cachedOver(
    (query) => new Promise((resolve) => waiting.push(() => resolve(answer(query)))),
    options,
  );
  const release = (): void => {
    for (const done of waiting.splice(0)) {
      done();
    }
  };
  /** Asks, and lets the search behind answer if it was asked. */
  const ask = async (query: string, limit = 10, scope = everyone): Promise<HubResult> => {
    const answered = made.cached.search(query, limit, scope);
    release();
    return answered;
  };
  return { ...made, release, ask };
}

describe("withSearchCache", () => {
  it("answers the same question from what it kept, for as long as that is kept", async () => {
    const { asked, clock, ask } = heldBack();
    expect(await ask("card  news ")).toEqual(answer("card  news "));
    // The same words, however spaced, at the same limit, are the same question; the limit is not.
    expect(await ask("card news")).toEqual(answer("card  news "));
    expect(asked).toEqual(["card  news "]);
    await ask("card news", 5);
    expect(asked).toHaveLength(2);
    clock.advance(1001);
    expect(await ask("card news")).toEqual(answer("card news"));
    expect(asked).toHaveLength(3);
  });

  it("keeps nothing of an answer that stands in for a failure", async () => {
    // What a search answers when its words ran out of their time (ADR-0091): the meaning's alone.
    let whole = false;
    const { cached, asked } = cachedOver(async (query) => ({
      ...answer(query),
      ranking: { meaning: true, reranked: false, ...(whole ? {} : { words: false }) },
    }));
    expect((await cached.search("card news", 10, everyone)).ranking?.words).toBe(false);
    // The next who asks is asked for again, and what answers in full is kept.
    whole = true;
    expect((await cached.search("card news", 10, everyone)).ranking?.words).toBeUndefined();
    await cached.search("card news", 10, everyone);
    expect(asked).toHaveLength(2);
  });

  it("keeps nothing of an answer its meaning did not reach, and keeps one that asked for none", async () => {
    // The comparison rests, or the embedder is away: the words answered alone this time
    // (ADR-0096). Kept, that answer would be given again after the meaning is back.
    let ranking: HubResult["ranking"] = { meaning: false, reranked: false };
    const { cached, asked } = cachedOver(async (query) => ({
      ...answer(query),
      ...(ranking === undefined ? {} : { ranking }),
    }));
    expect((await cached.search("card news", 10, everyone)).ranking?.meaning).toBe(false);
    ranking = { meaning: true, reranked: false };
    expect((await cached.search("card news", 10, everyone)).ranking?.meaning).toBe(true);
    await cached.search("card news", 10, everyone);
    expect(asked).toHaveLength(2);
    // A query of identifiers is ranked by its words on purpose, and a deployment without a
    // model says nothing of a ranking: both are answers in full.
    ranking = { meaning: false, reranked: false, identifiers: true };
    await cached.search("4.2.6", 10, everyone);
    await cached.search("4.2.6", 10, everyone);
    ranking = undefined;
    await cached.search("decks", 10, everyone);
    await cached.search("decks", 10, everyone);
    expect(asked).toEqual(["card news", "card news", "4.2.6", "decks"]);
  });

  it("asks once for everyone waiting on the same question", async () => {
    const { cached, asked, release, ask } = heldBack({ ttlMs: 0, entries: 0, concurrency: 1 });
    const one = cached.search("decks", 10, everyone);
    const two = cached.search("decks", 10, everyone);
    release();
    expect(await Promise.all([one, two])).toEqual([answer("decks"), answer("decks")]);
    expect(asked).toEqual(["decks"]);
    // Nothing is kept with a TTL of 0: the next is asked again.
    await ask("decks");
    expect(asked).toHaveLength(2);
  });

  it("refuses a search past the concurrency, and takes the next once one has answered", async () => {
    const { cached, release, ask } = heldBack({ concurrency: 2 });
    const first = cached.search("a", 10, everyone);
    const second = cached.search("b", 10, everyone);
    await expect(cached.search("c", 10, everyone)).rejects.toBeInstanceOf(SearchBusyError);
    // A question already in flight is still answered: it costs no search of its own.
    const again = cached.search("a", 10, everyone);
    release();
    await Promise.all([first, second, again]);
    expect(await ask("c")).toEqual(answer("c"));
  });

  it("keeps the least recently asked answers, up to the bound", async () => {
    const { asked, ask } = heldBack({ entries: 2 });
    // "b" is the least recently asked when "c" comes: gone; "a" and "c" stay.
    for (const query of ["a", "b", "a", "c", "a", "c", "b"]) {
      await ask(query);
    }
    expect(asked).toEqual(["a", "b", "c", "b"]);
  });

  it("forgets every answer it kept, and the one under way, when told to, and tells the search the same", async () => {
    const { cached, asked, state, release, ask } = heldBack();
    await ask("card news");
    // Under way when the process is told to forget: its answer is given to whoever waits on it,
    // and kept for nobody after.
    const underWay = cached.search("decks", 10, everyone);
    cached.forget();
    expect(state.forgotten).toBe(1);
    release();
    await underWay;
    await ask("card news");
    await ask("decks");
    expect(asked).toEqual(["card news", "decks", "card news", "decks"]);
    // What is answered after it is kept as before.
    await cached.search("decks", 10, everyone);
    expect(asked).toHaveLength(4);
  });

  it("asks a question again, once told to forget, rather than wait on the search under way", async () => {
    const { cached, asked, release } = heldBack();
    const before = cached.search("card news", 10, everyone);
    cached.forget();
    const after = cached.search("card news", 10, everyone);
    release();
    await Promise.all([before, after]);
    expect(asked).toEqual(["card news", "card news"]);
    // The first to end does not take the place of the second.
    await cached.search("card news", 10, everyone);
    expect(asked).toHaveLength(2);
  });

  it("keeps nothing of a search that failed", async () => {
    let fail = true;
    const { cached } = cachedOver(async (query) => {
      if (fail) {
        throw new Error("timeout");
      }
      return answer(query);
    });
    await expect(cached.search("x", 10, everyone)).rejects.toThrow("timeout");
    fail = false;
    expect(await cached.search("x", 10, everyone)).toEqual(answer("x"));
    expect(await cached.packs(everyone)).toBe(1);
  });

  it("keeps an answer for the scope it was asked over, and nothing of a scope that is one request's (ADR-0180)", async () => {
    const { asked, ask } = heldBack();
    const asks = (scope: SearchScope) => ask("decks", 10, scope);
    await asks(everyone);
    await asks(everyone);
    expect(asked).toHaveLength(1);
    // Another key is another question: the same words over other packs.
    const every: SearchScope = { ...everyone, key: "every" };
    await asks(every);
    expect(asked).toHaveLength(2);
    // A scope without a key is asked every time, and shares nothing.
    const own: SearchScope = { ...everyone, key: undefined };
    await asks(own);
    await asks(own);
    expect(asked).toHaveLength(4);
  });
});
