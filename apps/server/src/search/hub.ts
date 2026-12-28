import {
  type Address,
  accountAvatarUrl,
  answeredInPart,
  type BlobStore,
  type Clock,
  type FindItem,
  type FindRanking,
  type FindSection,
  fuseRanks,
  type HubItem,
  type HubPack,
  type HubResult,
  isGitHostKey,
  isHeadedBy,
  type LicensedEntry,
  licenseOfPath,
  MAX_MATCHED_SECTIONS,
  type MatchEvidence,
  matchOf,
  NO_LICENSE,
  outlineMarkdown,
  parseAddress,
  parseRepoPath,
  queryIdentifiers,
  queryLexemes,
  queryWeights,
  type RepoCoordinates,
  type RepoPath,
  SKILL_RANK_BOOST,
  saidShare,
  sectionExcerpt,
  sectionsMatching,
  sectionsNamedFor,
  servesInFull,
  writtenIn,
} from "@skillcdn/core";
import {
  countHubLexemes,
  type Database,
  entriesStillToEmbed,
  type HubEntryRecord,
  type HubSectionMatch,
  isStatementTimeout,
  licensedEntries,
  listSearchablePacks,
  type SearchablePack,
  searchHubEntries,
  searchHubSectionVectors,
} from "@skillcdn/db";
import { HEADED_CANDIDATES } from "@skillcdn/reader";
import type { Logger } from "../logger.js";
import { isVouchedFor, type PublicStanding, repositoryKey } from "../mounts/mount-service.js";
import type { MountMeaning } from "../mounts/reader.js";
import type { OperatorLists } from "../operator/lists.js";

// The search across every pack this deployment serves (ADR-0070): the words over the snapshots of
// every public pack at once, weighed by their rarity across them all (ADR-0069), the sections
// nearest in meaning where the deployment searches by it, of the parts of the packs' documents
// nearest in meaning (ADR-0092), fused and reranked as a search inside one mount is (ADR-0063,
// ADR-0064), each result named with the pack it is in. Nothing here waits for an index: a pack
// is searched as it is served.

export interface HubSearchOptions {
  readonly database: Database;
  readonly blobStore: BlobStore;
  /** The search by meaning, as the mounts have it; left out, the words answer alone. */
  readonly meaning: Omit<MountMeaning, "onSearched"> | undefined;
  /** The operator's lists: a blocked repository is not searched, and a verified one is served in full. */
  readonly lists: Pick<OperatorLists, "isBlocked" | "isVerified">;
  /** How long each statement over every pack may take. */
  readonly timeoutMs: number;
  /** How many entries each of the words and the meaning bring to the fusion. */
  readonly candidates: number;
  /** How many parts the meaning picks before it compares their sections; 0, every section. */
  readonly parts: number;
  /**
   * The public repository a name is right now, as the git host shows it to nobody in particular
   * (`MountService.publicRepository`). The index remembers a repository as it was when its
   * address was last asked for, and a result is shown to everyone: a pack the host was not
   * asked about for a day is asked about before a result of it is shown (ADR-0097). For a pack
   * of the deployment's own directory it says whether the directory still holds it: who may
   * read it is the scope's to say, for each request (ADR-0180).
   */
  readonly publicRepository: (name: RepoCoordinates) => Promise<PublicStanding>;
  readonly clock: Clock;
  readonly logger: Logger;
}

/**
 * Which packs one request's search covers (ADR-0180): every pack of a git host that is searched
 * at all, the public packs of the deployment's directory, and the private ones the request may
 * read. Requests whose scopes have one key are answered alike, so an answer is kept under it.
 */
export interface SearchScope {
  /**
   * The same for every request answered alike, and for no other; left out for a scope that is
   * one request's own, whose answer is kept for nobody.
   */
  readonly key: string | undefined;
  /** Whether a pack is searched for the request. */
  admits(pack: SearchedPack): boolean;
  /** Whether a pack it admits is one not everyone reads, which a result then says. */
  isPrivate(pack: SearchedPack): boolean;
}

/** A pack as a scope is asked about it: where it is served from, and its names. */
export interface SearchedPack {
  readonly host: string;
  readonly owner: string;
  readonly name: string;
}

export interface HubSearch {
  /**
   * The results for a query, at most `limit` of them. Where the words ran out of their time and
   * the meaning answered, the answer is the meaning's alone, and where the meaning did not
   * answer, the words'; the ranking says which, and such an answer is for no cache
   * (`answeredInFull`), nor one that left out a result whose pack the git host was not asked
   * about in time. Throws when the database refused, or when nothing answered in time.
   */
  search(query: string, limit: number, scope: SearchScope): Promise<HubAnswer>;
  /** How many packs a search of the scope covers right now. */
  packs(scope: SearchScope): Promise<number>;
  /**
   * Forgets what this process keeps of the packs searched, and of the answers given, so that
   * the next search reads them again: a repository was just made private or removed (ADR-0161).
   */
  forget(): void;
}

/** An answer of the search, with what tells a cache not to keep it beside its ranking. */
export interface HubAnswer extends HubResult {
  /**
   * A result was left out because the git host did not say in time whether its repository is
   * still public (ADR-0097): the next search may have it, so no cache keeps this answer. Never
   * part of what is sent.
   */
  readonly unconfirmed?: true;
}

/**
 * Whether a cache may keep an answer: one that came without its words or its meaning
 * (ADR-0091, ADR-0096), or that left out a result the git host was not asked about in time
 * (ADR-0097), is for whoever asked alone.
 *
 * An answer that holds an entry still waiting for its vectors is kept like any other, unlike
 * the answer of a search inside a mount (ADR-0126). That one says how far the embedding is, so
 * whoever reads it asks again and must not be given the same answer; this one says nothing of
 * it, and the entry stands where its words put it. An embedding a bound stopped stays under way
 * for as long as the bound holds, and the answers with an entry of such a pack would be kept by
 * nothing for as long.
 */
export const answeredInFull = (answer: HubAnswer): boolean =>
  !answeredInPart(answer.ranking) && answer.unconfirmed !== true;

/**
 * How long a repository is believed to be public once the git host said so, for a result across
 * the packs (ADR-0097): a day, the bound a cache is given for the answer of a pinned address.
 */
export const PUBLIC_BELIEF_MS = 24 * 60 * 60_000;
/**
 * How long a search waits for the git host to say that the packs of its results are still
 * public, all of them together, however far down its order the search has to go. A pack it has
 * not answered for by then is left out of this answer, which no cache keeps, and the question
 * goes on, so that the next search has the answer.
 */
const CONFIRM_WAIT_MS = 2_000;
/** How long the set of searchable packs is kept before it is read again. */
const PACKS_TTL_MS = 15_000;
/**
 * How long the search by meaning is left unasked once its statements ran out of their time
 * (ADR-0091). A comparison that did not end in time is not the one to ask again by the next
 * search: it would wait as long for as little, and take from the words what the database has to
 * read with.
 */
const MEANING_REST_MS = 60_000;
/** How many sections of a document the words rank before the meaning's are fused in. */
const SECTION_CANDIDATES = 4;
/** How much of a result the reranker is given to score it by. */
const RERANK_CANDIDATE_CHARS = 1200;

/** What a search knows of whether the repository of a pack is public now (ADR-0097). */
type Standing = "public" | "not public" | "unknown";

interface Candidate {
  readonly key: string;
  readonly row: HubEntryRecord;
  readonly pack: SearchablePack;
}

interface Scored {
  readonly item: HubItem;
  readonly candidate: string;
  /** What the words and the meaning have of it, which the reranker's score joins (ADR-0141). */
  readonly evidence: MatchEvidence;
}

export function createHubSearch(options: HubSearchOptions): HubSearch {
  const { database, blobStore, meaning, lists, timeoutMs, candidates, parts, clock, logger } =
    options;
  let cached:
    | { readonly until: number; readonly packs: Promise<readonly SearchablePack[]> }
    | undefined;
  /** Until when the search by meaning rests, on the deployment's clock; 0 while it is asked. */
  let meaningRestsUntil = 0;
  /** When the git host last said a repository is public, where this process asked: by repository. */
  const confirmedHere = new Map<string, number>();
  /** The questions to the git host that are under way, one per repository. */
  const confirming = new Map<string, Promise<Standing>>();
  /** Whether a time the host said something at is within the day, and not ahead of this clock. */
  const fresh = (at: number | undefined): boolean => {
    const now = clock.now().getTime();
    return at !== undefined && now - at >= 0 && now - at < PUBLIC_BELIEF_MS;
  };

  /**
   * Whether the repository of a pack is public now: what the index says where the git host
   * confirmed it within a day, and the host's answer otherwise, awaited until `until` (on
   * `performance.now()`). The answer is about the repository, not its name: a name the host
   * now gives to another repository says nothing of this one, which is not shown. No answer is
   * no, and says so (`unknown`), so that the answer it leaves a result out of is kept by no
   * cache. A time ahead of this process's clock is not believed, as elsewhere.
   */
  const stillPublic = (pack: SearchablePack, until: number): Promise<Standing> => {
    if (fresh(pack.confirmedAt?.getTime()) || fresh(confirmedHere.get(pack.repoId))) {
      return Promise.resolve("public");
    }
    const address = addressOf(pack);
    if (address === undefined) {
      return Promise.resolve("not public");
    }
    let asked = confirming.get(pack.repoId);
    if (asked === undefined) {
      asked = options
        .publicRepository({ host: address.host, owner: address.owner, repo: address.repo })
        .then(
          (standing): Standing => {
            if (standing.status === "unknown") {
              return "unknown";
            }
            if (standing.status === "public" && standing.repoId === pack.repoId) {
              const at = standing.checkedAt.getTime();
              if (fresh(at)) {
                confirmedHere.set(pack.repoId, at);
                return "public";
              }
              // What the host said more than a day ago, which a host that cannot be asked
              // leaves standing for a while: not a yes for everyone.
              return "unknown";
            }
            // Public no longer, or the name is another repository's now: the index has this
            // one as not public, or its name leads elsewhere, and the next search reads again.
            confirmedHere.delete(pack.repoId);
            cached = undefined;
            logger.info(
              { repo: pack.repoId, renamed: standing.status === "public" },
              "a pack of a search is not public now, and is left out of it",
            );
            return "not public";
          },
          (error: unknown): Standing => {
            logger.warn({ err: error }, "a pack of a search could not be confirmed to be public");
            return "unknown";
          },
        )
        .finally(() => {
          confirming.delete(pack.repoId);
        });
      confirming.set(pack.repoId, asked);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const inTime = new Promise<Standing>((resolve) => {
      timer = setTimeout(() => resolve("unknown"), Math.max(0, until - performance.now()));
    });
    return Promise.race([asked, inTime]).finally(() => clearTimeout(timer));
  };

  /** The packs searched: every public one with an index, without those the operator blocked. */
  const packsOf = (): Promise<readonly SearchablePack[]> => {
    const now = clock.now().getTime();
    if (cached === undefined || cached.until <= now) {
      const packs = (async () => {
        const listed = await listSearchablePacks(database);
        const kept: SearchablePack[] = [];
        for (const pack of listed) {
          const address = addressOf(pack);
          if (address !== undefined && !(await lists.isBlocked(repositoryKey(address)))) {
            kept.push(pack);
          }
        }
        return kept;
      })();
      cached = { until: now + PACKS_TTL_MS, packs };
      packs.catch(() => {
        cached = undefined;
      });
    }
    return cached.packs;
  };

  const keyOf = (snapshotId: string, path: string): string => `${snapshotId} ${path}`;

  return {
    async packs(scope) {
      return (await packsOf()).filter((pack) => scope.admits(pack)).length;
    },
    forget() {
      cached = undefined;
    },
    async search(query, limit, scope) {
      const started = clock.now().getTime();
      /** How long each part of this search took, in milliseconds, for the log of a slow one. */
      const took: Record<string, number> = {};
      const part = async <T>(name: string, work: () => Promise<T>): Promise<T> => {
        const from = clock.now().getTime();
        try {
          return await work();
        } finally {
          took[name] = (took[name] ?? 0) + (clock.now().getTime() - from);
        }
      };
      // What the request may not read is not searched for it at all (ADR-0180).
      const packs = (await part("packs", packsOf)).filter((pack) => scope.admits(pack));
      const byId = new Map(packs.map((pack) => [pack.snapshotId, pack]));
      const ids = packs.map((pack) => pack.snapshotId);
      if (ids.length === 0) {
        return { query, packs: 0, items: [] };
      }
      // The words of the query, read with the default rules: the packs differ in language, and
      // the words are weighed by their rarity across all of them (ADR-0069).
      const lexemes = queryLexemes(query);
      /** A statement over every pack, which says so in the log when it runs out of its time. */
      const timed = <T>(statement: string, work: () => Promise<T>): Promise<T> =>
        part(statement, async () => {
          try {
            return await work();
          } catch (error) {
            if (isStatementTimeout(error)) {
              logger.warn(
                { statement, timeoutMs, packs: ids.length, lexemes: lexemes.length },
                "a statement of the search across packs ran out of its time",
              );
            }
            throw error;
          }
        });
      let weights: readonly number[] | undefined;
      /** Why the words did not answer, where they ran out of their time. */
      let wordsRanOut: unknown;
      // What the words find; `undefined` where they ran out of their time, which the meaning
      // may still answer for (ADR-0091). Any other failure is the search's own.
      const byWordsOf = async (): Promise<readonly HubEntryRecord[] | undefined> => {
        if (lexemes.length === 0) {
          return [];
        }
        try {
          const counted = await timed("count", () =>
            countHubLexemes(database, ids, lexemes, timeoutMs),
          );
          weights = queryWeights(counted.total, counted.counts);
          return await timed("words", () =>
            searchHubEntries(database, ids, lexemes, weights, candidates, timeoutMs),
          );
        } catch (error) {
          if (!isStatementTimeout(error)) {
            throw error;
          }
          wordsRanOut = error;
          return undefined;
        }
      };
      // The sections nearest in meaning, where the deployment searches by it; an embedder or a
      // database that does not answer in time leaves the words to answer, which the result says.
      // A comparison that ran out of its time is not asked again for a while (ADR-0091).
      const key = meaning?.key;
      const meaningRests = (): boolean => clock.now().getTime() < meaningRestsUntil;
      /** The query as its vector; `undefined`, and never a rejection, where there is none to have. */
      const embedded = async (): Promise<Float32Array | undefined> => {
        if (meaning === undefined || key === undefined || meaningRests()) {
          return undefined;
        }
        try {
          const { vectors } = await part("embed", () => meaning.embedder.embed([query], "query"));
          return vectors[0];
        } catch (error) {
          logger.debug({ err: error }, "the query of a search across packs was not embedded");
          return undefined;
        }
      };
      const nearestTo = async (
        vector: Float32Array | undefined,
      ): Promise<readonly HubSectionMatch[] | undefined> => {
        if (key === undefined || vector === undefined || meaningRests()) {
          return undefined;
        }
        try {
          return await timed("meaning", () =>
            searchHubSectionVectors(database, ids, key, vector, candidates, timeoutMs, parts),
          );
        } catch (error) {
          if (isStatementTimeout(error)) {
            meaningRestsUntil = clock.now().getTime() + MEANING_REST_MS;
          }
          logger.debug({ err: error }, "the search by meaning across packs did not answer");
          return undefined;
        }
      };
      // The query is embedded while the words are looked up, and the comparison waits for the
      // words (ADR-0091): it reads every section vector of the packs, and run beside the words
      // it takes from them what the database has to read with. A query that is identifiers alone
      // is ranked by its words, as inside a mount (ADR-0079), so its meaning is asked for only
      // once the words have found nothing, or did not answer.
      const identifiers = queryIdentifiers(query);
      const vector = identifiers.only ? undefined : embedded();
      const found = await byWordsOf();
      let ranking: FindRanking | undefined;
      let nearest: readonly HubSectionMatch[] | undefined;
      if (!identifiers.only || found === undefined || found.length === 0) {
        nearest = await nearestTo(await (vector ?? embedded()));
      }
      if (found === undefined && nearest === undefined) {
        // Nothing answered in time: there is nothing to show but that.
        throw wordsRanOut;
      }
      const words = found ?? [];
      const wordsAlone = identifiers.only && words.length > 0;
      if (key !== undefined) {
        ranking = wordsAlone
          ? { meaning: false, reranked: false, identifiers: true }
          : {
              meaning: nearest !== undefined,
              reranked: false,
              ...(found === undefined ? { words: false } : {}),
            };
      }
      // One order of the entries, by reciprocal rank fusion of the two, ties by pack and path.
      // This is where a skill is boosted over a document, once, as inside a mount (ADR-0095).
      const records = new Map<string, Candidate>();
      const remember = (row: HubEntryRecord): string | undefined => {
        const key = keyOf(row.snapshotId, row.path);
        const pack = byId.get(row.snapshotId);
        if (pack === undefined) {
          return undefined;
        }
        if (!records.has(key)) {
          records.set(key, { key, row, pack });
        }
        return key;
      };
      const byWords = words.flatMap((row) => {
        const key = remember(row);
        return key === undefined ? [] : [key];
      });
      const byMeaning: string[] = [];
      for (const match of nearest ?? []) {
        const key = remember(match);
        if (key !== undefined && !byMeaning.includes(key)) {
          byMeaning.push(key);
        }
      }
      // An entry the embedding of its pack has still to reach could not have been found by
      // meaning: where the meaning leaves it out, its place among the words counts for both
      // lists, as inside a mount (ADR-0126). A search does without the answer where there is none.
      const waiting = new Set<string>();
      if (key !== undefined && nearest !== undefined && words.length > 0) {
        try {
          const left = await part("waiting", () => entriesStillToEmbed(database, key, words));
          for (const row of left) {
            waiting.add(keyOf(row.snapshotId, row.path));
          }
        } catch (error) {
          logger.debug({ err: error }, "what is still to be embedded was not read for a search");
        }
      }
      const fused = fuseRanks([byWords, byMeaning], {
        boost: (key) => (records.get(key)?.row.kind === "skill" ? SKILL_RANK_BOOST : 1),
        compare: (a, b) => (a < b ? -1 : a > b ? 1 : 0),
        unplaced: (key, list) => list === 1 && waiting.has(key),
      });
      const verified = new Map<string, Promise<boolean>>();
      const vouchedFor = (pack: SearchablePack, address: Address): Promise<boolean> => {
        let vouched = verified.get(pack.snapshotId);
        if (vouched === undefined) {
          vouched = isVouchedFor(address, (key) => lists.isVerified(key));
          verified.set(pack.snapshotId, vouched);
        }
        return vouched;
      };
      // Whether the text of a file is handed out goes by the license of the place the file
      // stands in, by the function every read of its pack calls (ADR-0026): the repository's
      // own license, which the list of packs holds, says nothing of a skill or a folder that
      // keeps its content. What the pack's index says of its skills and manifests is read
      // once for a search, and not at all for a pack that is vouched for.
      const places = new Map<string, Promise<readonly LicensedEntry[]>>();
      const handsOut = async (
        pack: SearchablePack,
        address: Address,
        path: RepoPath,
      ): Promise<boolean> => {
        if (await vouchedFor(pack, address)) {
          return true;
        }
        let entries = places.get(pack.snapshotId);
        if (entries === undefined) {
          entries = licensedEntries(database, pack);
          places.set(pack.snapshotId, entries);
        }
        return servesInFull(licenseOfPath(await entries, path, pack.license ?? NO_LICENSE), false);
      };
      const legsEnded = clock.now().getTime();
      // The packs of the first results are asked about together, where they are to be asked
      // about at all: the results after them, one at a time, if these do not fill the answer.
      // The search waits for the host once, for all of them: what has not answered when the
      // time is up is left out of this answer.
      const confirmUntil = performance.now() + CONFIRM_WAIT_MS;
      const publicOf = new Map<string, Promise<Standing>>();
      /** Whether a result was left out because the host did not answer for its pack in time. */
      let unconfirmed = false;
      const shownPublic = (pack: SearchablePack): Promise<Standing> => {
        let open = publicOf.get(pack.repoId);
        if (open === undefined) {
          open = stillPublic(pack, confirmUntil);
          publicOf.set(pack.repoId, open);
        }
        return open;
      };
      // The documents one of whose headings names the identifier the query begins with
      // stand first, in the words' order (ADR-0079); a document the deployment only describes is
      // not read for it.
      const headed: string[] = [];
      const leading = identifiers.leading;
      if (leading !== undefined) {
        const first = words.filter((row) => row.kind === "markdown").slice(0, HEADED_CANDIDATES);
        const found = await Promise.all(
          first.map(async (row) => {
            const pack = byId.get(row.snapshotId);
            const address = pack === undefined ? undefined : addressOf(pack);
            const path = pathOf(row.path);
            if (pack === undefined || address === undefined || path === undefined) {
              return false;
            }
            if (!(await handsOut(pack, address, path))) {
              return false;
            }
            const text = await blobStore.read(row.blobSha);
            return text !== undefined && isHeadedBy(text, leading);
          }),
        );
        first.forEach((row, at) => {
          if (found[at] === true) {
            headed.push(keyOf(row.snapshotId, row.path));
          }
        });
      }
      const ordered =
        headed.length === 0 ? fused : [...headed, ...fused.filter((key) => !headed.includes(key))];
      const reranker = wordsAlone ? undefined : meaning?.reranker;
      const rerankCount = reranker === undefined ? 0 : (meaning?.rerankCandidates ?? 10);
      const wanted = Math.max(limit, headed.length + rerankCount);
      for (const key of ordered.slice(0, wanted)) {
        const pack = records.get(key)?.pack;
        if (pack !== undefined) {
          void shownPublic(pack);
        }
      }
      const scored: Scored[] = [];
      /** How many of the scored stand first for their heading, and are not the reranker's to move. */
      let fixed = 0;
      for (const key of ordered) {
        if (scored.length >= wanted) {
          break;
        }
        const candidate = records.get(key);
        if (candidate === undefined) {
          continue;
        }
        // A result is shown to everyone: one of a repository the host no longer shows to
        // everyone, or cannot be asked about, is not shown (ADR-0097).
        const standing = await shownPublic(candidate.pack);
        if (standing !== "public") {
          unconfirmed ||= standing === "unknown";
          continue;
        }
        const address = addressOf(candidate.pack);
        if (address === undefined) {
          continue;
        }
        const isVerified = await vouchedFor(candidate.pack, address);
        const near = (nearest ?? []).filter((match) => keyOf(match.snapshotId, match.path) === key);
        const made = await itemOf(candidate, isVerified, {
          lexemes,
          weights,
          nearest: near,
          handsOut: (path) => handsOut(candidate.pack, address, path),
        });
        if (made === undefined) {
          continue;
        }
        const { item } = made;
        scored.push({
          item: {
            address,
            repository: `${candidate.pack.owner}/${candidate.pack.name}`,
            pack: packFactsOf(candidate.pack, isVerified, scope.isPrivate(candidate.pack)),
            item,
          },
          candidate: candidateTextOf(item),
          evidence: {
            words: made.words,
            // Few of the words count against a skill as inside a mount (ADR-0138): where the
            // query could have been written in a language the skill is described in, and not
            // for a query of identifiers alone. Where the words alone searched, the query must
            // be one that could have been written in the pack's language.
            wordsCount:
              item.kind === "skill" &&
              !identifiers.only &&
              (nearest !== undefined ||
                writtenIn(lexemes, weights, [candidate.pack.language ?? undefined])) &&
              writtenIn(lexemes, weights, [
                candidate.pack.language ?? undefined,
                ...Object.keys(candidate.row.frontMatter?.translations ?? {}),
              ]),
            // How near a document is that is only described is the word of a text not passed on.
            similarity:
              near.length === 0 || made.withheld === true
                ? undefined
                : Math.max(...near.map((match) => match.similarity)),
          },
        });
        if (headed.includes(key)) {
          fixed = scored.length;
        }
      }
      took.items = clock.now().getTime() - legsEnded;
      /** The reranker's score of each result it scored. */
      let relevance: ReadonlyMap<Scored, number> | undefined;
      if (reranker !== undefined && ranking !== undefined && scored.length - fixed > 1) {
        // The reranker orders what follows the results that stand first for their heading.
        const rest = scored.slice(fixed);
        relevance = await part("rerank", () => rerankFirst(reranker, query, rest, rerankCount));
        ranking = { ...ranking, reranked: relevance !== undefined };
        scored.splice(fixed, rest.length, ...rest);
      }
      const ms = clock.now().getTime() - started;
      if (ms > timeoutMs) {
        // An answer that took longer than one of its statements may: the log says where the time
        // went, since the limit of a statement is not the limit of the search.
        logger.info(
          {
            ms,
            took,
            packs: ids.length,
            lexemes: lexemes.length,
            ...(ranking === undefined ? {} : { meaning: ranking.meaning }),
          },
          "a search across packs answered slowly",
        );
      }
      return {
        query,
        packs: packs.length,
        // How each result matches the query, from what the search has of it (ADR-0141).
        items: scored.slice(0, limit).map((entry) => {
          const match = matchOf(
            { ...entry.evidence, relevance: relevance?.get(entry) },
            meaning?.scales,
          );
          return match === undefined
            ? entry.item
            : { ...entry.item, item: { ...entry.item.item, match } };
        }),
        ...(ranking === undefined ? {} : { ranking }),
        ...(unconfirmed ? { unconfirmed: true as const } : {}),
      };
    },
  };

  /**
   * One result from an entry: a skill by its name and description, a document by its title and
   * summary with the sections that matched, read from its body where the license of the place
   * it stands in lets the deployment pass it on (ADR-0026), none of them a section that holds
   * nothing but its heading, as inside a mount (ADR-0194). An entry whose paths are not ones is
   * left out. Beside it the share of the query's weight its words hold, where they were read
   * (ADR-0141): a skill's name and description, in the original or a translation; a document's
   * best section.
   */
  async function itemOf(
    candidate: Candidate,
    verified: boolean,
    context: {
      readonly lexemes: readonly string[];
      readonly weights: readonly number[] | undefined;
      readonly nearest: readonly HubSectionMatch[];
      /** Whether the text of the file at a path of the candidate's pack is handed out. */
      readonly handsOut: (path: RepoPath) => Promise<boolean>;
    },
  ): Promise<
    | {
        readonly item: FindItem;
        readonly words: number | undefined;
        /** Set for a document the deployment only describes: nothing is said of its text. */
        readonly withheld?: true;
      }
    | undefined
  > {
    const { row } = candidate;
    const path = pathOf(row.path);
    if (path === undefined) {
      return undefined;
    }
    if (row.kind === "skill") {
      const directory = row.skillDir === null ? undefined : pathOf(row.skillDir);
      if (directory === undefined || row.name === null) {
        return undefined;
      }
      const license = row.frontMatter?.licenseFact;
      const words =
        context.lexemes.length === 0
          ? undefined
          : saidShare(context.lexemes, context.weights, [
              { name: row.name, description: row.description ?? "" },
              ...Object.values(row.frontMatter?.translations ?? {}).map((text) => ({
                name: text.title,
                description: text.description,
              })),
            ]);
      return {
        item: {
          kind: "skill",
          path,
          name: row.name,
          directory,
          description: row.description ?? "",
          files: [],
          moreFiles: 0,
          translations: {},
          ...(license === undefined
            ? {}
            : { license, ...(servesInFull(license, verified) ? {} : { describedOnly: true }) }),
        },
        words,
      };
    }
    const skillDirectory = row.skillDir === null ? undefined : pathOf(row.skillDir);
    const plain: FindItem = {
      kind: "document",
      path,
      title: row.title ?? undefined,
      summary: row.description ?? undefined,
      skillDirectory,
      ...(row.frontMatter?.derived === undefined ? {} : { derived: true }),
    };
    if (row.kind !== "markdown") {
      return { item: plain, words: undefined };
    }
    if (!(await context.handsOut(path))) {
      return { item: plain, words: undefined, withheld: true };
    }
    const text = await blobStore.read(row.blobSha);
    if (text === undefined) {
      return { item: plain, words: undefined };
    }
    const outline = outlineMarkdown(text);
    const { sections: byWords, share } = sectionsMatching(text, context.lexemes, {
      weights: context.weights,
      limit: SECTION_CANDIDATES,
      outline,
    });
    const byMeaning = sectionsNamedFor(text, context.nearest, outline);
    const offsets = fuseRanks(
      [byWords.map((section) => section.offset), byMeaning.map((match) => match.offset)],
      { compare: (a, b) => a - b },
    );
    const sections = offsets.slice(0, MAX_MATCHED_SECTIONS).flatMap((offset): FindSection[] => {
      const matched = byWords.find((section) => section.offset === offset);
      if (matched !== undefined) {
        return [matched];
      }
      const near = byMeaning.find((match) => match.offset === offset);
      return near === undefined
        ? []
        : [
            {
              heading: [...near.heading],
              offset: near.offset,
              length: near.length,
              excerpt: sectionExcerpt(text, near, context.lexemes),
            },
          ];
    });
    return {
      item: { ...plain, sections },
      words: context.lexemes.length === 0 ? undefined : share,
    };
  }
}

/**
 * What a pack is, for a result to say beside the pack's name: a pack of skills where the
 * manifest and skills are, a pack of documents where the manifest is and no skill, and a
 * repository read without a manifest otherwise.
 */
function packFactsOf(pack: SearchablePack, verified: boolean, isPrivate: boolean): HubPack {
  return {
    kind: pack.hasManifest ? (pack.skillCount > 0 ? "skills" : "documents") : "repository",
    verified,
    skills: pack.skillCount,
    // A pack served from a directory of the deployment has no owner at a git host (ADR-0071).
    avatar: isGitHostKey(pack.host)
      ? accountAvatarUrl(pack.host, pack.hostAccountId, AVATAR_SIZE)
      : "",
    ...(isPrivate ? { visibility: "private" } : {}),
  };
}

/** The size the owner's picture is asked for: what a result's line shows, twice over for a dense screen. */
const AVATAR_SIZE = 64;

/** The address of a pack, `/gh/<owner>/<repo>`; `undefined` for names the grammar does not take. */
function addressOf(pack: SearchablePack): Address | undefined {
  const parsed = parseAddress(`/${pack.host}/${pack.owner}/${pack.name}`);
  return parsed.ok ? parsed.value : undefined;
}

function pathOf(text: string): RepoPath | undefined {
  const parsed = parseRepoPath(text);
  return parsed.ok ? parsed.value : undefined;
}

/** What the reranker scores a result by: its name and description, or its title and best section. */
function candidateTextOf(item: FindItem): string {
  if (item.kind === "skill") {
    return `${item.name}: ${item.description}`.slice(0, RERANK_CANDIDATE_CHARS);
  }
  const best = item.sections?.[0];
  const about = best?.excerpt ?? item.summary ?? "";
  const heading = best === undefined ? "" : ` (${best.heading.join(" > ")})`;
  return `${item.title ?? item.path}${heading}: ${about}`.slice(0, RERANK_CANDIDATE_CHARS);
}

/**
 * Reorders the first `count` of `scored` by the reranker's scores, in place, highest first and
 * the fused order among equals, and answers the score of each it scored. Nothing, and nothing
 * moved, when the reranker did not answer.
 */
async function rerankFirst(
  reranker: NonNullable<MountMeaning["reranker"]>,
  query: string,
  scored: Scored[],
  count: number,
): Promise<ReadonlyMap<Scored, number> | undefined> {
  const first = scored.slice(0, Math.min(count, reranker.maxCandidates));
  if (first.length < 2) {
    return undefined;
  }
  let scores: readonly number[];
  try {
    scores = await reranker.rerank(
      query,
      first.map((entry) => entry.candidate),
    );
  } catch {
    return undefined;
  }
  if (scores.length !== first.length) {
    return undefined;
  }
  const relevance = new Map<Scored, number>();
  first
    .map((entry, at) => ({ entry, score: scores[at] ?? 0, at }))
    .sort((a, b) => b.score - a.score || a.at - b.at)
    .forEach((ranked, at) => {
      scored[at] = ranked.entry;
      relevance.set(ranked.entry, ranked.score);
    });
  return relevance;
}
