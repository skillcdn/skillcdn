import {
  allowEverything,
  discardUsage,
  type Embedder,
  type HostRepository,
  type IndexLimits,
} from "@skillcdn/core";
import {
  createBlobStore,
  type Database,
  type JobQueue,
  type ListedRef,
  type SendOptions,
  type VectorKey,
} from "@skillcdn/db";
import { pino } from "pino";
import type { EmbedSliceDependencies } from "../jobs/embed-snapshot.js";
import {
  AHEAD_QUEUE,
  EMBED_QUEUE,
  type EmbedJob,
  HUB_QUEUE,
  INDEX_QUEUE,
  LOOK_QUEUE,
  PRUNE_QUEUE,
  type QUEUE_SETTINGS,
  SWEEP_QUEUE,
} from "../jobs/queues.js";
import type { WorkerConfig } from "../jobs/worker.js";
import type { Mount } from "../mounts/mount-service.js";
import { HASH_KEY } from "./embedders.js";
import type { MadeSnapshot } from "./made-snapshot.js";

// Test support: the worker's side of the server, its configuration, its queue and its jobs.

/** The queues with quick retries, so that a test sees the second attempt within seconds. */
export const QUICK_QUEUES = {
  [EMBED_QUEUE]: { retryLimit: 3, retryDelaySeconds: 1, expireInSeconds: 60 },
  [INDEX_QUEUE]: { retryLimit: 3, retryDelaySeconds: 1, expireInSeconds: 60 },
  [SWEEP_QUEUE]: { retryLimit: 1, retryDelaySeconds: 1, expireInSeconds: 60 },
  [AHEAD_QUEUE]: { retryLimit: 1, retryDelaySeconds: 1, expireInSeconds: 60 },
  [LOOK_QUEUE]: { retryLimit: 0, retryDelaySeconds: 1, expireInSeconds: 60 },
  [PRUNE_QUEUE]: { retryLimit: 0, retryDelaySeconds: 1, expireInSeconds: 60 },
  [HUB_QUEUE]: { retryLimit: 0, retryDelaySeconds: 1, expireInSeconds: 60 },
} satisfies typeof QUEUE_SETTINGS;

/** What a repository of the fixtures may hold: more than any of them does. */
export const INDEX_LIMITS: IndexLimits = {
  maxTreeEntries: 1000,
  maxIndexedFiles: 100,
  maxIndexedFileBytes: 262_144,
  maxIndexedTotalBytes: 1_048_576,
  maxReadableFileBytes: 262_144,
  maxArchiveBytes: 10_000_000,
};

/**
 * A worker that indexes what it is asked to and nothing more: unless a test says otherwise it
 * looks at nothing ahead of requests, removes no index, holds as much as it is given and embeds
 * nothing.
 */
export function workerConfig(
  options: Partial<Omit<WorkerConfig, "indexing">> & {
    readonly indexing?: Partial<WorkerConfig["indexing"]>;
  } = {},
): WorkerConfig {
  return {
    mounts: { repoTtlMs: 60_000, refTtlMs: 60_000 },
    embedConcurrency: 1,
    scope: "none",
    embedBounds: {},
    ...options,
    indexing: {
      waitMs: 10_000,
      concurrency: 2,
      leaseMs: 60_000,
      ahead: { scope: "none", intervalMs: 900_000, limit: 50 },
      retentionMs: 0,
      keep: { perRepository: 0, perAccount: 0 },
      capacityBytes: 0,
      limits: INDEX_LIMITS,
      ...options.indexing,
    },
  };
}

export interface SentJob<Job> {
  readonly name: string;
  readonly job: Job;
  readonly options: SendOptions | undefined;
}

/** A queue that only writes down what it is sent, for a test to look at or to run itself. */
export function recordingQueue<Job = EmbedJob>(): {
  readonly jobs: JobQueue;
  readonly sent: SentJob<Job>[];
} {
  const sent: SentJob<Job>[] = [];
  const jobs: JobQueue = {
    ensureQueue: async () => {},
    send: async (name, data, options) => {
      sent.push({ name, job: data as Job, options });
      return "sent";
    },
    work: async () => {},
    schedule: async () => {},
    unschedule: async () => {},
    waiting: async () => [],
    reorder: async () => false,
    counts: async () => [],
    failures: async () => [],
    stop: async () => {},
  };
  return { jobs, sent };
}

/** An operator who lists nothing. */
export const noLists = {
  listedKeys: async (): Promise<readonly string[]> => [],
  listedRefs: async (): Promise<readonly ListedRef[]> => [],
};

/** What a slice of embedding works with where everything is embedded and nothing is counted. */
export const sliceDeps = (
  database: Database,
  embedder: Embedder,
  options: Partial<EmbedSliceDependencies> = {},
): EmbedSliceDependencies => ({
  database,
  blobs: createBlobStore(database),
  embedder,
  policy: { scope: "all", entitlements: allowEverything },
  lists: noLists,
  usage: discardUsage,
  clock: { now: () => new Date() },
  logger: pino({ level: "silent" }),
  ...options,
});

/** A snapshot a test made, as what follows an index is told of it. */
export const indexedOf = (made: MadeSnapshot) => ({
  ...made.scope,
  repoId: made.repo.repoId,
  commitSha: made.commit,
});

/** The job that embeds a snapshot a test made, for the reason given. */
export const jobOf = (
  made: MadeSnapshot,
  reason: EmbedJob["reason"],
  key: VectorKey = HASH_KEY,
): EmbedJob => ({ ...indexedOf(made), key, reason });

/** What the triggers of an embedding read of a mount: the repository as the host reported it. */
export const mountOfMade = (
  made: MadeSnapshot,
  options: {
    readonly visibility?: HostRepository["visibility"];
    readonly previousCommit?: string;
  } = {},
): Mount =>
  ({
    repo: {
      host: "gh",
      repository: {
        ...made.repository,
        visibility: options.visibility ?? made.repository.visibility,
      },
    },
    previousCommit: options.previousCommit,
  }) as unknown as Mount;
