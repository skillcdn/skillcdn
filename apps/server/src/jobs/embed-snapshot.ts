import { createHash } from "node:crypto";
import {
  type BlobStore,
  type Clock,
  type EmbeddedEntry,
  type EmbeddedText,
  type Embedder,
  type EmbedLimits,
  embeddable,
  embeddedTextsOf,
  embeddingBatches,
  estimatedTokens,
  meaningSearchOf,
  type UsageSink,
} from "@skillcdn/core";
import {
  addEmbeddingUsage,
  type BodiesWritten,
  blobsWithoutVectors,
  type Database,
  type EmbedTier,
  embeddedBytesOfRepository,
  getEmbeddingUsage,
  getRepo,
  getSnapshot,
  recordSnapshotEmbedding,
  type SectionVector,
  type SnapshotScope,
  servedEntries,
  tierOfSnapshot,
  usageDayOf,
  type VectorKey,
  vectorsOfTexts,
  writeSectionVectors,
} from "@skillcdn/db";
import { cutText, isInferenceTimeout } from "@skillcdn/inference";
import { compareByteOrder } from "@skillcdn/reader";
import { vectorKeyOf } from "../adapters/meaning.js";
import type { Logger } from "../logger.js";
import type { OperatorLists } from "../operator/lists.js";
import type { EmbedJob } from "./queues.js";
import { decideEmbedding, type EmbedPolicy, embedBoundsOf } from "./scope.js";

// One slice of the embedding of a snapshot (ADR-0064): the sections of its bodies, in the order
// of its entries, embedded and written body by body, for as long or as many sections as a slice
// takes, and the rest handed back to the queue as the next slice. The vectors already written are
// the checkpoint: a slice that runs again after an interruption skips the bodies that are done,
// and a slice the queue stops, as its worker stops or its time runs out, stops before its next
// call to the embedder and leaves the body it was at to the next attempt. What may be embedded
// at all is the scope's and the entitlements' to say, a repository that is no pack is embedded
// only for a search or a request (ADR-0072), and a manifest may keep the documents it governs
// out; the bounds, the deployment's and the port's (ADR-0203), are measured in the bytes of the
// bodies, and a slice that reaches one leaves the rest to the words. A slice that fails or is
// stopped counts what it had embedded by then: uncounted, a commit that always fails near its end
// would be sent without limit, attempt after attempt. A section whose text has a vector under the
// model is given that one and costs no call (ADR-0093): a file that changed in one place is a new
// body whose other sections say what they said. A skill is embedded as its sections and as its
// head, its name and description as one text (ADR-0094).

/**
 * How long one job embeds before it hands the rest back, whatever the server: a few minutes, so
 * that a large pack takes turns with the others of its rank, a restart loses little, and an
 * attempt ends far within the queue's time for it. A body is finished whole, so a slice may run
 * over by one body.
 */
export const SLICE_MS = 5 * 60_000;
/** How many sections one job embeds at most, where the server is fast enough to reach them. */
export const SLICE_SECTIONS = 256;

export interface EmbedSliceDependencies {
  readonly database: Database;
  readonly blobs: Pick<BlobStore, "read">;
  readonly embedder: Embedder;
  readonly policy: EmbedPolicy;
  /** The operator's lists, which rank a repository first. */
  readonly lists: Pick<OperatorLists, "listedKeys">;
  readonly usage: UsageSink;
  readonly clock: Clock;
  readonly logger: Logger;
  /** In place of {@link SLICE_SECTIONS}; for tests. */
  readonly sliceSections?: number | undefined;
}

/** What a slice wrote: bodies whose sections were written, their sections, bytes and tokens. */
export interface EmbeddedCounts {
  /** A body already done is not counted. */
  readonly bodies: number;
  readonly sections: number;
  readonly tokens: number;
  /**
   * The bytes of those bodies. Where the slice ended in the middle of a body, which is then not
   * written, the bytes and the tokens of what the embedder answered of it are among these: the
   * next attempt sends it from its start, and counts it again.
   */
  readonly bytes: number;
  /** How many of the sections were given the vector their text had already, without a call. */
  readonly reused: number;
}

export type EmbedSliceOutcome =
  | (EmbeddedCounts & {
      readonly status: "embedded";
      /** The path the next slice continues after; `undefined` when the snapshot is done. */
      readonly next: string | undefined;
      /**
       * The rank the slice found the repository at, said for a backfill or an index: the slice
       * after it carries it, whatever the job was queued with (ADR-0073).
       */
      readonly tier?: EmbedTier | undefined;
    })
  | (EmbeddedCounts & {
      readonly status: "limited";
      /** Which bound stopped the slice: the repository's, or the account's for the day. */
      readonly bound: "repository" | "account";
    })
  | (EmbeddedCounts & {
      /**
       * The queue stopped the slice, as its worker stopped or its time ran out: the body it was
       * at is not written, and the queue runs the job again, which goes on from there.
       */
      readonly status: "interrupted";
    })
  | {
      readonly status: "skipped";
      /**
       * `other_key`: the job is for another model than this worker embeds with. `not_ready`: the
       * snapshot is gone, or being built again. `another_commit`: the snapshot row is another
       * commit's now. `out_of_scope`: the deployment does not embed repositories like this one.
       * `refused`: the entitlements said no. `unasked`: the repository is no pack, and the job
       * came from the backfill or an index, not from a search or a request.
       */
      readonly reason:
        | "other_key"
        | "not_ready"
        | "another_commit"
        | "out_of_scope"
        | "refused"
        | "unasked";
    };

const sameKey = (a: VectorKey, b: VectorKey): boolean =>
  a.model === b.model &&
  a.dimensions === b.dimensions &&
  a.sectioningVersion === b.sectioningVersion;

/**
 * What a section's vector is found by again: the hash of the text the model is given for it,
 * which is the text cut to what the embedder embeds of one (ADR-0093). A longer text hashed
 * whole would keep the vector of its beginning under a deployment that has since come to embed
 * more of it.
 */
export const textHashOf = (
  text: string,
  embedder: Pick<Embedder, "maxTextChars" | "maxTextTokens">,
): string =>
  createHash("sha256")
    .update(cutText(text, embedder.maxTextChars, embedder.maxTextTokens))
    .digest("hex");

/** What the vectors of some texts took: how many were written, the tokens read, and how many cost no call. */
export interface EmbeddedTexts {
  readonly sections: number;
  readonly tokens: number;
  readonly reused: number;
  /**
   * How many were embedded from a shorter beginning, after a call of them ran out of time, and the
   * tokens each was cut to then (ADR-0105).
   */
  readonly shortened: number;
  readonly shortenedTo?: number | undefined;
}

/**
 * The vectors of one call's texts. A call whose time runs out is made again text by text, each
 * cut to a quarter of the tokens one text may have (ADR-0105): the server that could not embed
 * them together in its time still embeds their beginnings, so the body is done and is not tried
 * again whole, and a pack behind it waits one call's time for it and no more. A text of fewer
 * tokens than that is sent as it is; a call of one text alone that runs out of time again fails,
 * as any failure does. `undefined` when `signal` stops it between calls.
 */
async function vectorsOfCall(
  embedder: Embedder,
  texts: readonly string[],
  signal: AbortSignal | undefined,
): Promise<
  | {
      readonly vectors: readonly (Float32Array | undefined)[];
      readonly tokens: number;
      readonly shortened: number;
      readonly shortenedTo?: number | undefined;
    }
  | undefined
> {
  try {
    const embedded = await embedder.embed(texts, "document");
    return { vectors: embedded.vectors, tokens: embedded.tokens ?? 0, shortened: 0 };
  } catch (error) {
    if (!isInferenceTimeout(error)) {
      throw error;
    }
  }
  const cuts = texts.map((text) => cutText(text, embedder.maxTextChars, embedder.maxTextTokens));
  const budget = embedder.maxTextTokens ?? Math.max(...cuts.map((text) => estimatedTokens(text)));
  const quarter = Math.max(1, Math.floor(budget / 4));
  const vectors: (Float32Array | undefined)[] = [];
  let tokens = 0;
  let shortened = 0;
  for (const text of cuts) {
    if (signal?.aborted) {
      return undefined;
    }
    const shorter = cutText(text, embedder.maxTextChars, quarter);
    if (shorter.length < text.length) {
      shortened += 1;
    }
    const embedded = await embedder.embed([shorter], "document");
    vectors.push(embedded.vectors[0]);
    tokens += embedded.tokens ?? 0;
  }
  return { vectors, tokens, shortened, shortenedTo: quarter };
}

/** A text to embed, and the body and the place its vector is written under. */
export interface TextToEmbed extends EmbeddedText {
  readonly blobSha: string;
}

/**
 * Writes the vectors of these texts together: the one a text has already under the model, where
 * it has one, and the embedder's for the rest; `undefined`, with nothing written, when `signal`
 * stops it before one of its calls to the embedder. The texts of one body are given together,
 * since a body with any vector counts as done.
 */
export async function embedTexts(
  deps: Pick<EmbedSliceDependencies, "database" | "embedder">,
  key: VectorKey,
  wanted: readonly TextToEmbed[],
  signal?: AbortSignal | undefined,
  bodies: BodiesWritten = {},
): Promise<EmbeddedTexts | undefined> {
  if (wanted.length === 0) {
    await writeSectionVectors(deps.database, key, [], bodies);
    return { sections: 0, tokens: 0, reused: 0, shortened: 0 };
  }
  const texts = wanted.map((item) => item.text);
  const hashes = texts.map((text) => textHashOf(text, deps.embedder));
  const known = await vectorsOfTexts(deps.database, key, hashes);
  const items: SectionVector[] = [];
  const write = (at: number, vector: Float32Array | undefined): void => {
    const item = wanted[at];
    if (item !== undefined && vector !== undefined) {
      items.push({
        blobSha: item.blobSha,
        section: item.section,
        heading: item.heading,
        offset: item.offset,
        length: item.length,
        vector,
        textHash: hashes[at],
      });
    }
  };
  /** The texts that have no vector yet, by their place among those given. */
  const unknown: number[] = [];
  hashes.forEach((hash, at) => {
    const vector = known.get(hash);
    if (vector === undefined) {
      unknown.push(at);
    } else {
      write(at, vector);
    }
  });
  const reused = items.length;
  let tokens = 0;
  let shortened = 0;
  let shortenedTo: number | undefined;
  const pending = unknown.map((at) => texts[at] ?? "");
  for (const batch of embeddingBatches(pending, deps.embedder)) {
    if (signal?.aborted) {
      return undefined;
    }
    const embedded = await vectorsOfCall(
      deps.embedder,
      batch.map((at) => pending[at] ?? ""),
      signal,
    );
    if (embedded === undefined) {
      return undefined;
    }
    batch.forEach((at, position) => {
      const place = unknown[at];
      if (place !== undefined) {
        write(place, embedded.vectors[position]);
      }
    });
    tokens += embedded.tokens;
    shortened += embedded.shortened;
    shortenedTo ??= embedded.shortenedTo;
  }
  await writeSectionVectors(deps.database, key, items, bodies);
  return { sections: items.length, tokens, reused, shortened, shortenedTo };
}

/** Writes the vectors of everything one body is embedded as: its sections, and a skill's head before them. */
function embedBody(
  deps: EmbedSliceDependencies,
  key: VectorKey,
  blobSha: string,
  entry: EmbeddedEntry,
  text: string,
  signal: AbortSignal | undefined,
): Promise<EmbeddedTexts | undefined> {
  // The body is written whole, so one written as unfinished when its commit was indexed is done.
  return embedTexts(
    deps,
    key,
    embeddedTextsOf(entry, text).map((item) => ({ ...item, blobSha })),
    signal,
    { finished: [blobSha] },
  );
}

/**
 * How many bodies of a commit just indexed are given the vectors their texts have already. More
 * is a new pack or a change of most of one, which have little to find and are the worker's.
 */
export const REUSE_BODIES = 200;

/** What {@link reuseKnownVectors} gave: bodies given every vector, some of them, and the sections. */
export interface ReusedVectors {
  readonly whole: number;
  readonly unfinished: number;
  readonly sections: number;
  /** Bodies the worker has still to embed, those given some of their vectors among them. */
  readonly left: number;
}

/** What {@link reuseKnownVectors} is told beside the snapshot and the key. */
export interface ReuseOptions {
  /** How many bodies are given their vectors at most: {@link REUSE_BODIES} unless said. */
  readonly limit?: number | undefined;
  /**
   * The snapshot of the commit the ref was at before, asked for only where more bodies are left
   * than are given at once: the embedding of the pack is behind then, and the bodies that
   * snapshot did not have are the ones this commit changed (ADR-0132).
   */
  readonly before?: (() => Promise<SnapshotScope | undefined>) | undefined;
  /**
   * Told how many bodies have nothing embedded, before any is given a vector: whoever queues the
   * commit says there how its embedding stands ({@link beginEmbedding}), while this still reads.
   */
  readonly begun?: ((left: number) => Promise<void>) | undefined;
}

/**
 * Gives the bodies of a snapshot just indexed the vectors their texts have already under the
 * key (ADR-0107), at once and without a call to the embedder: a file edited in one place is
 * searched by the meaning of what it still says from the moment its commit is served, where it
 * waited for the worker to reach it. A body some of whose texts have no vector is written as
 * unfinished, and the worker still embeds the rest.
 *
 * Every body left to embed is looked at where they are at most {@link REUSE_BODIES}. Where more
 * are left, the embedding of the pack is behind, and only the bodies the commit before did not
 * have are looked at, when those are at most as many (ADR-0132): the rest waited for the worker
 * before this commit and wait on. Nothing is done where there is no commit before to tell them
 * by, or the commit changed more than that.
 */
export async function reuseKnownVectors(
  deps: {
    readonly database: Database;
    readonly blobs: Pick<BlobStore, "read">;
    readonly embedder: Pick<Embedder, "maxTextChars" | "maxTextTokens">;
  },
  scope: SnapshotScope,
  key: VectorKey,
  options: ReuseOptions = {},
): Promise<ReusedVectors> {
  const { database } = deps;
  const limit = options.limit ?? REUSE_BODIES;
  const served = await servedEntries(database, scope);
  const allowed = meaningSearchOf(served);
  const entries = served.filter((entry) => embeddable(entry) && allowed(entry.path));
  const missing = await blobsWithoutVectors(
    database,
    key,
    entries.map((entry) => entry.blobSha),
  );
  await options.begun?.(missing.size);
  const done = { whole: 0, unfinished: 0, sections: 0 };
  const given = missing.size <= limit ? missing : await changedSince(database, options, missing);
  if (given.size === 0 || given.size > limit) {
    return { ...done, left: missing.size };
  }
  const seen = new Set<string>();
  for (const entry of entries) {
    if (!given.has(entry.blobSha) || seen.has(entry.blobSha)) {
      continue;
    }
    seen.add(entry.blobSha);
    const text = await deps.blobs.read(entry.blobSha);
    if (text === undefined) {
      continue;
    }
    const texts = embeddedTextsOf(entry, text);
    const hashes = texts.map((item) => textHashOf(item.text, deps.embedder));
    const known = await vectorsOfTexts(database, key, hashes);
    const items: SectionVector[] = texts.flatMap((item, at) => {
      const hash = hashes[at];
      const vector = hash === undefined ? undefined : known.get(hash);
      return vector === undefined
        ? []
        : [
            {
              blobSha: entry.blobSha,
              section: item.section,
              heading: item.heading,
              offset: item.offset,
              length: item.length,
              vector,
              textHash: hash,
            },
          ];
    });
    if (items.length === 0) {
      continue;
    }
    const whole = items.length === texts.length;
    await writeSectionVectors(database, key, items, whole ? {} : { unfinished: [entry.blobSha] });
    done.sections += items.length;
    if (whole) {
      done.whole += 1;
    } else {
      done.unfinished += 1;
    }
  }
  return { ...done, left: missing.size - done.whole };
}

/**
 * Which of the bodies left to embed the snapshot of the commit before did not have: the ones a
 * commit changed, told from the ones that waited for the worker already. None where no snapshot
 * of a commit before is named.
 */
async function changedSince(
  database: Database,
  options: Pick<ReuseOptions, "before">,
  missing: ReadonlySet<string>,
): Promise<ReadonlySet<string>> {
  const before = await options.before?.();
  if (before === undefined) {
    return new Set();
  }
  const had = new Set((await servedEntries(database, before)).map((entry) => entry.blobSha));
  return new Set([...missing].filter((blobSha) => !had.has(blobSha)));
}

/**
 * How many bodies of a snapshot have nothing embedded under the key, or only some of their
 * vectors: what the worker would find left, counted as it counts it.
 */
export async function bodiesLeftToEmbed(
  database: Database,
  scope: SnapshotScope,
  key: VectorKey,
): Promise<number> {
  const served = await servedEntries(database, scope);
  const allowed = meaningSearchOf(served);
  const missing = await blobsWithoutVectors(
    database,
    key,
    served
      .filter((entry) => embeddable(entry) && allowed(entry.path))
      .map((entry) => entry.blobSha),
  );
  return missing.size;
}

/**
 * Says how the embedding of a snapshot stands, for whoever is about to queue it (ADR-0126,
 * point 4). With a body left it is under way from here, and not from the worker's first slice: a
 * commit is served the moment it is indexed, and a search before the row is written would rank
 * an entry without its vectors behind every embedded one and say nothing of it. With none left
 * it is complete, so that the pack is said to be searched by meaning at once, where it waited
 * for a slice that embeds nothing. A completion is never undone by a later call.
 */
export async function beginEmbedding(
  database: Database,
  scope: SnapshotScope,
  key: VectorKey,
  left: number,
  now: Date,
): Promise<void> {
  await recordSnapshotEmbedding(
    database,
    scope,
    key,
    { bodies: 0, sections: 0, tokens: 0, bytes: 0, completed: left === 0 },
    now,
  );
}

/** An embedder with what it answered so far: the bytes of the texts, and the tokens it read. */
function metered(embedder: Embedder): {
  readonly embedder: Embedder;
  readonly answered: { readonly bytes: number; readonly tokens: number };
} {
  const answered = { bytes: 0, tokens: 0 };
  return {
    answered,
    embedder: {
      ...embedder,
      async embed(texts, as) {
        const embeddings = await embedder.embed(texts, as);
        answered.bytes += texts.reduce((sum, text) => sum + Buffer.byteLength(text), 0);
        answered.tokens += embeddings.tokens ?? 0;
        return embeddings;
      },
    },
  };
}

/** The bytes already embedded that a bound counts, read once per slice where the bound exists. */
async function embeddedSoFar(
  deps: EmbedSliceDependencies,
  job: EmbedJob,
  key: VectorKey,
  limits: Partial<EmbedLimits>,
  day: string,
): Promise<{ repository: number; account: number }> {
  const [repository, usage] = await Promise.all([
    limits.maxBytesPerRepository === undefined
      ? 0
      : embeddedBytesOfRepository(
          deps.database,
          { accountId: job.accountId, repoId: job.repoId },
          key,
        ),
    limits.maxBytesPerAccountPerDay === undefined
      ? undefined
      : getEmbeddingUsage(deps.database, job.accountId, day),
  ]);
  return { repository, account: usage?.bytes ?? 0 };
}

/**
 * Runs one slice of `job`: embeds the bodies of the snapshot's entries after `job.after`, in
 * path order, until a slice's time or sections are spent or a bound is reached, and records the
 * progress, the account's day and a usage event. A failure of the embedder is thrown once these
 * hold what was embedded before it, for the queue to try the slice again; what was written
 * stays. `signal`, the job's as the queue runs it, stops the slice before its next call to the
 * embedder.
 */
export async function embedSnapshotSlice(
  deps: EmbedSliceDependencies,
  job: EmbedJob,
  signal?: AbortSignal,
): Promise<EmbedSliceOutcome> {
  const { database, embedder, clock, logger } = deps;
  const key = vectorKeyOf(embedder);
  if (!sameKey(job.key, key)) {
    return { status: "skipped", reason: "other_key" };
  }
  const scope: SnapshotScope = { accountId: job.accountId, snapshotId: job.snapshotId };
  const [snapshot, repo] = await Promise.all([
    getSnapshot(database, scope),
    getRepo(database, { accountId: job.accountId, repoId: job.repoId }),
  ]);
  if (snapshot === undefined || snapshot.status !== "ready" || repo === undefined) {
    return { status: "skipped", reason: "not_ready" };
  }
  if (snapshot.commitSha !== job.commitSha) {
    return { status: "skipped", reason: "another_commit" };
  }
  const decision = await decideEmbedding(deps.policy, repo.host, repo.repository);
  if (!decision.allowed) {
    return { status: "skipped", reason: decision.reason === "scope" ? "out_of_scope" : "refused" };
  }
  // The rank is asked again as the scope is (ADR-0072): a repository that is no pack is embedded
  // for a search or a request, never for the backfill or an index, whatever queued the job.
  const rank = await tierOfSnapshot(database, scope, await deps.lists.listedKeys());
  const unasked = job.reason === "backfill" || job.reason === "indexed";
  if (unasked && rank === "other") {
    return { status: "skipped", reason: "unasked" };
  }
  // And it says which bounds hold: the deployment's are for what its operator did not list.
  const bounds = embedBoundsOf(deps.policy.bounds, decision.limits, rank === "listed");

  const served = await servedEntries(database, scope);
  const allowed = meaningSearchOf(served);
  const entries = served.filter(
    (entry) =>
      embeddable(entry) &&
      allowed(entry.path) &&
      (job.after === undefined || compareByteOrder(entry.path, job.after) > 0),
  );
  const missing = await blobsWithoutVectors(
    database,
    key,
    entries.map((entry) => entry.blobSha),
  );
  // The first slice says at once that the snapshot is being embedded, before a body is written:
  // a slice takes minutes on a CPU, and until it ended the page and the instructions showed no
  // embedding at all. The counts stay at zero until the slice adds its own.
  if (job.after === undefined && missing.size > 0) {
    await recordSnapshotEmbedding(
      database,
      scope,
      key,
      { bodies: 0, sections: 0, tokens: 0, bytes: 0, completed: false },
      clock.now(),
    );
  }
  const day = usageDayOf(clock.now());
  const soFar = await embeddedSoFar(deps, job, key, bounds, day);
  const limit = deps.sliceSections ?? SLICE_SECTIONS;
  const started = clock.now().getTime();
  const seen = new Set<string>();
  const counts = { bodies: 0, sections: 0, tokens: 0, bytes: 0, reused: 0 };
  let next: string | undefined;
  let bound: "repository" | "account" | undefined;
  let interrupted = false;
  /** The body being embedded, until it is written: its size, and what was answered of it so far. */
  let underWay:
    | { readonly size: number; readonly answered: ReturnType<typeof metered>["answered"] }
    | undefined;
  let failure: { readonly error: unknown } | undefined;
  try {
    for (const [index, entry] of entries.entries()) {
      if (missing.has(entry.blobSha) && !seen.has(entry.blobSha)) {
        const { maxBytesPerRepository, maxBytesPerAccountPerDay } = bounds;
        if (
          maxBytesPerRepository !== undefined &&
          soFar.repository + counts.bytes + entry.size > maxBytesPerRepository
        ) {
          bound = "repository";
          break;
        }
        if (
          maxBytesPerAccountPerDay !== undefined &&
          soFar.account + counts.bytes + entry.size > maxBytesPerAccountPerDay
        ) {
          bound = "account";
          break;
        }
        seen.add(entry.blobSha);
        const text = await deps.blobs.read(entry.blobSha);
        if (text === undefined) {
          logger.warn(
            { path: entry.path },
            "the body of an entry is not stored, so it is not embedded",
          );
        } else {
          const meter = metered(embedder);
          underWay = { size: entry.size, answered: meter.answered };
          const done = await embedBody(
            { ...deps, embedder: meter.embedder },
            key,
            entry.blobSha,
            entry,
            text,
            signal,
          );
          if (done === undefined) {
            interrupted = true;
            break;
          }
          underWay = undefined;
          if (done.sections > 0) {
            counts.bodies += 1;
            counts.bytes += entry.size;
          }
          counts.sections += done.sections;
          counts.tokens += done.tokens;
          counts.reused += done.reused;
          if (done.shortened > 0) {
            logger.warn(
              { path: entry.path, sections: done.shortened, tokens: done.shortenedTo },
              "a call of the embedder ran out of time, so its sections were embedded from their beginnings",
            );
          }
        }
      }
      const spent = clock.now().getTime() - started >= SLICE_MS || counts.sections >= limit;
      if (spent && index < entries.length - 1) {
        next = entry.path;
        break;
      }
    }
  } catch (error) {
    failure = { error };
  }
  if (underWay !== undefined) {
    // A section's text carries its headings, so the texts may be more than the body they are of,
    // which is what the bounds measure.
    counts.bytes += Math.min(underWay.size, underWay.answered.bytes);
    counts.tokens += underWay.answered.tokens;
  }
  const now = clock.now();
  const completed =
    failure === undefined && !interrupted && bound === undefined && next === undefined;
  try {
    await recordSnapshotEmbedding(
      database,
      scope,
      key,
      { ...counts, completed, held: bound !== undefined },
      now,
    );
    if (counts.bytes > 0) {
      await addEmbeddingUsage(database, job.accountId, day, counts, now);
      deps.usage.record({
        type: "embedding",
        at: now,
        hostAccountId: repo.repository.owner.hostAccountId,
        hostRepoId: repo.repository.hostRepoId,
        subject: key.model,
        quantity: counts.tokens,
        unit: "token",
      });
    }
  } catch (error) {
    if (failure === undefined) {
      throw error;
    }
    // The queue is told what the slice failed of, which is often the reason for this as well.
    logger.warn({ err: error, ...counts }, "what a slice embedded before it failed is not counted");
  }
  if (failure !== undefined) {
    throw failure.error;
  }
  if (interrupted) {
    return { status: "interrupted", ...counts };
  }
  if (bound !== undefined) {
    // Named by its address and with the bound it reached, for the operator who reads the line to
    // list the repository or to raise the bound; the rest is found by its words until then.
    logger.info(
      {
        address: `/${repo.host}/${repo.repository.owner.login}/${repo.repository.name}`,
        bound,
        limit:
          bound === "repository" ? bounds.maxBytesPerRepository : bounds.maxBytesPerAccountPerDay,
        ...counts,
      },
      "the embedding stopped at a bound",
    );
    return { status: "limited", bound, ...counts };
  }
  return { status: "embedded", ...counts, next, ...(unasked ? { tier: rank } : {}) };
}
