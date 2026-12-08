import { EMBED_TIERS, type EmbedTier, type JobQueue, type QueueSettings } from "@skillcdn/db";
import * as z from "zod";

// The jobs of the deployment (ADR-0064, point 3; ADR-0072): what the queues are named, what a job
// carries, in which order the queue takes them, and how each queue treats a failure. The `api`
// role sends; the `worker` role sends and runs them.

/** The sections of one snapshot, embedded under one key, a slice at a time. */
export const EMBED_QUEUE = "embed-sections";
/** A repository indexed because somebody asked for it, and then embedded first of all. */
export const INDEX_QUEUE = "index-repository";
/** The pass that queues what is served and not yet embedded under the configured key. */
export const SWEEP_QUEUE = "sweep-embeddings";
/** A repository whose refs the worker asks the host about, and indexes, ahead of requests (ADR-0085). */
export const AHEAD_QUEUE = "index-ahead";
/** The pass that queues the repositories with a ref that is due. */
export const LOOK_QUEUE = "look-ahead";
/** The pass that removes the indexes nothing points at and nobody read (ADR-0086). */
export const PRUNE_QUEUE = "prune-indexes";
/** The pass that keeps the copy of the entries the search across packs reads (ADR-0104). */
export const HUB_QUEUE = "copy-hub-entries";
export const JOB_QUEUES = [
  EMBED_QUEUE,
  INDEX_QUEUE,
  SWEEP_QUEUE,
  AHEAD_QUEUE,
  LOOK_QUEUE,
  PRUNE_QUEUE,
  HUB_QUEUE,
] as const;

/**
 * Why a snapshot is embedded: somebody asked for the repository by hand (`designated`), a search
 * by meaning just asked for the snapshot (`searched`), the commit was just indexed (`indexed`), or
 * the sweep found it served and not embedded (`backfill`).
 */
export const EMBED_REASONS = ["designated", "searched", "indexed", "backfill"] as const;
export type EmbedReason = (typeof EMBED_REASONS)[number];

/** What somebody asked for by hand comes first, whatever the repository. */
export const DESIGNATED_PRIORITY = 100;
/**
 * The order the queue takes the rest in (ADR-0072): by the repository's rank first, the
 * operator's lists before the declared packs before the repositories with skills before the
 * rest, and within a rank by the reason, before the backfill. In what the operator lists, what a
 * search asked for comes before what was just indexed; anywhere else what was just indexed comes
 * first, since a search asks for whatever repository it names and a commit is indexed once
 * (ADR-0160). Among equals the oldest job first, and each job is one slice of one snapshot, so
 * that the repositories of every account take turns.
 */
const TIER_PRIORITY: Readonly<Record<EmbedTier, number>> = {
  listed: 30,
  declared: 20,
  skills: 10,
  other: 0,
};
type RankedReason = Exclude<EmbedReason, "designated">;
const LISTED_REASON_PRIORITY: Readonly<Record<RankedReason, number>> = {
  searched: 3,
  indexed: 2,
  backfill: 1,
};
const REASON_PRIORITY: Readonly<Record<RankedReason, number>> = {
  indexed: 3,
  searched: 2,
  backfill: 1,
};

/**
 * The priority of a slice. A job without a rank, queued by an older build, ranks with the rest
 * until a sweep gives it the rank of its repository (ADR-0073).
 */
export function embedPriority(reason: EmbedReason, tier: EmbedTier | undefined): number {
  if (reason === "designated") return DESIGNATED_PRIORITY;
  const rank = tier ?? "other";
  const reasons = rank === "listed" ? LISTED_REASON_PRIORITY : REASON_PRIORITY;
  return TIER_PRIORITY[rank] + reasons[reason];
}

/**
 * How each queue treats its jobs. A failed attempt is tried again after a delay that doubles
 * each time, so that an inference server that is away is asked again in minutes, not at once;
 * an attempt that runs past its time is counted as failed and tried again.
 *
 * A slice of embedding runs for minutes and one body more, and a body is written whole: on two
 * CPU cores the largest the indexer takes by default reads for about half an hour. So the queue
 * hears from a running slice every half minute and knows within a minute or two that its process
 * died, and the time of an attempt only bounds one that hangs, far past any body: a slice that
 * outran it would start again at the same body for as long as it is tried.
 */
/** How long one attempt of a sweep may take before it is counted as failed and tried again. */
export const SWEEP_ATTEMPT_SECONDS = 3600;

export const QUEUE_SETTINGS: Readonly<Record<(typeof JOB_QUEUES)[number], QueueSettings>> = {
  [EMBED_QUEUE]: {
    retryLimit: 5,
    retryDelaySeconds: 30,
    expireInSeconds: 4 * 3600,
    heartbeatSeconds: 60,
  },
  [INDEX_QUEUE]: { retryLimit: 5, retryDelaySeconds: 60, expireInSeconds: 1800 },
  // A sweep gives skills their heads for up to five minutes, and its last call may then wait
  // for its turn and run for its whole time, each up to the ten minutes `EMBEDDINGS_TIMEOUT_MS`
  // may be: an attempt that outran its time would be tried again beside the call still running,
  // and embed the same heads twice. An hour is the most a sweep may take, and the time between
  // two of them.
  [SWEEP_QUEUE]: { retryLimit: 1, retryDelaySeconds: 60, expireInSeconds: SWEEP_ATTEMPT_SECONDS },
  // A repository the host does not answer for is asked again after a minute, then two, and is
  // then left to a later pass, which finds its ref still due.
  [AHEAD_QUEUE]: { retryLimit: 2, retryDelaySeconds: 60, expireInSeconds: 1800 },
  [LOOK_QUEUE]: { retryLimit: 0, retryDelaySeconds: 60, expireInSeconds: 300 },
  [PRUNE_QUEUE]: { retryLimit: 1, retryDelaySeconds: 60, expireInSeconds: 600 },
  // The next minute's pass does what one that failed did not.
  [HUB_QUEUE]: { retryLimit: 0, retryDelaySeconds: 60, expireInSeconds: 600 },
};

/** Makes sure every queue exists with its settings: run by each process at start. */
export async function ensureJobQueues(
  jobs: JobQueue,
  settings: typeof QUEUE_SETTINGS = QUEUE_SETTINGS,
): Promise<void> {
  for (const name of JOB_QUEUES) {
    await jobs.ensureQueue(name, settings[name]);
  }
}

const vectorKeySchema = z.object({
  model: z.string().min(1).max(200),
  dimensions: z.number().int().min(1).max(4096),
  sectioningVersion: z.number().int().min(0),
});

/** A slice of the embedding of one snapshot: the job data of {@link EMBED_QUEUE}. */
export const embedJobSchema = z.object({
  accountId: z.uuid(),
  repoId: z.uuid(),
  snapshotId: z.uuid(),
  commitSha: z.string().regex(/^[0-9a-f]{40}$/),
  /** The key the vectors are written under: the job is for the worker that embeds under it. */
  key: vectorKeySchema,
  reason: z.enum(EMBED_REASONS),
  /** The rank of the repository when the job was queued; the worker asks again before it embeds. */
  tier: z.enum(EMBED_TIERS).optional(),
  /** The path the slice before ended at; the first slice has none. */
  after: z.string().min(1).max(4096).optional(),
});
export type EmbedJob = z.infer<typeof embedJobSchema>;

/**
 * A repository to index now, by its address: the job data of {@link INDEX_QUEUE}. With the
 * repository's row named as well, the worker indexes that repository, whatever the name is to
 * everyone: how an administrator's request for a repository not everyone sees is carried.
 */
export const indexJobSchema = z.object({
  address: z.string().min(1).max(2048),
  accountId: z.uuid().optional(),
  repoId: z.uuid().optional(),
});
export type IndexJob = z.infer<typeof indexJobSchema>;

/**
 * A sweep carries nothing, and only the schedule's row makes one: the sweep a worker runs at
 * start runs in its own process, never through the queue (ADR-0073).
 */
export const sweepJobSchema = z.record(z.string(), z.unknown());

/** Every minute: the pass is one query, and a push the host announced waits no longer for it. */
export const LOOK_SCHEDULE = "* * * * *";
export const LOOK_SCHEDULE_KEY = "every-minute";

/** Hourly, at the half hour: away from the sweep, which starts at the top of it. */
export const PRUNE_SCHEDULE = "30 * * * *";
export const PRUNE_SCHEDULE_KEY = "hourly";

/** Hourly, at the top of the hour. */
export const SWEEP_SCHEDULE = "0 * * * *";
export const SWEEP_SCHEDULE_KEY = "hourly";

/**
 * Every minute: a pass with nothing to do is two queries, and a pack the copy does not have yet
 * is read by every search from the entries of every commit, as before the copy.
 */
export const HUB_SCHEDULE = "* * * * *";
export const HUB_SCHEDULE_KEY = "every-minute";

/**
 * What makes two embed jobs the same job: the snapshot, the key and where the slice starts. One
 * is queued at a time; another sent while it waits is not queued again.
 */
export function embedJobKey(job: EmbedJob): string {
  return [
    job.snapshotId,
    job.key.model,
    job.key.dimensions,
    job.key.sectioningVersion,
    job.after ?? "",
  ].join(":");
}

/** Queues a slice. False when the same slice was queued already. */
export async function sendEmbedJob(jobs: JobQueue, job: EmbedJob): Promise<boolean> {
  const id = await jobs.send(EMBED_QUEUE, job, {
    priority: embedPriority(job.reason, job.tier),
    singletonKey: embedJobKey(job),
  });
  return id !== undefined;
}

/** Queues the indexing of an address, ahead of everything else. False when it was queued already. */
export async function sendIndexJob(jobs: JobQueue, job: IndexJob): Promise<boolean> {
  const id = await jobs.send(INDEX_QUEUE, job, {
    priority: DESIGNATED_PRIORITY,
    singletonKey: job.address,
  });
  return id !== undefined;
}

/** A push the host announced is looked at before a ref whose time is up. */
const ANNOUNCED_PRIORITY = 10;

/**
 * Queues a look at the refs of a repository ahead of requests (ADR-0085). One job per repository
 * waits and one runs, so that pushes in a burst are one look. False when one waited already.
 */
export async function sendAheadJob(
  jobs: JobQueue,
  job: IndexJob,
  announced: boolean,
): Promise<boolean> {
  const id = await jobs.send(AHEAD_QUEUE, job, {
    priority: announced ? ANNOUNCED_PRIORITY : 0,
    singletonKey: job.repoId ?? job.address,
  });
  return id !== undefined;
}
