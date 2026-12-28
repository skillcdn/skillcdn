import { randomUUID } from "node:crypto";
import {
  allowEverything,
  type Clock,
  discardUsage,
  type Embedder,
  type EmbedLimits,
  type Entitlements,
  type GitHost,
  type UsageSink,
} from "@skillcdn/core";
import {
  createBlobStore,
  type Database,
  type JobQueue,
  type QueuedJob,
  supportsSectionVectors,
} from "@skillcdn/db";
import type * as z from "zod";
import { LeftAlone, pauseOnRateLimit } from "../adapters/host-pause.js";
import { vectorKeyOf } from "../adapters/meaning.js";
import type { Config, EmbeddingScope } from "../config/config.js";
import {
  createDirectoryHost,
  listDirectoryPacks,
  routeGitHosts,
} from "../directory/directory-host.js";
import { reconcilePackRecords } from "../directory/pack-records.js";
import { PackVisibility } from "../directory/pack-visibility.js";
import { IndexCapacity } from "../indexer/capacity.js";
import { SnapshotService } from "../indexer/snapshot-service.js";
import type { Logger } from "../logger.js";
import { MountService } from "../mounts/mount-service.js";
import { createOperatorEntitlements } from "../operator/entitlements.js";
import { OperatorLists } from "../operator/lists.js";
import { embedSnapshotSlice } from "./embed-snapshot.js";
import { copyHubEntries } from "./hub-entries.js";
import { createIndexAhead } from "./index-ahead.js";
import { indexRepositoryJob } from "./index-repository.js";
import { pruneIndexes } from "./prune.js";
import {
  AHEAD_QUEUE,
  EMBED_QUEUE,
  embedJobSchema,
  ensureJobQueues,
  HUB_QUEUE,
  HUB_SCHEDULE,
  HUB_SCHEDULE_KEY,
  INDEX_QUEUE,
  indexJobSchema,
  LOOK_QUEUE,
  LOOK_SCHEDULE,
  LOOK_SCHEDULE_KEY,
  PRUNE_QUEUE,
  PRUNE_SCHEDULE,
  PRUNE_SCHEDULE_KEY,
  SWEEP_QUEUE,
  SWEEP_SCHEDULE,
  SWEEP_SCHEDULE_KEY,
  sendEmbedJob,
  sweepJobSchema,
} from "./queues.js";
import { sweepEmbeddings } from "./sweep.js";
import { createEmbedTriggers } from "./triggers.js";

// What the worker role does with the queue (ADR-0064, point 3), wired to its ports so that a
// test runs it against a fixture git host and a fake embedder as the role runs it against the
// real ones: the designated indexing always; the pass every minute that keeps the copy of the
// entries the search across packs reads its words in (ADR-0104), always; the indexing ahead of
// requests, a pass every minute and a job per repository, unless the deployment turns it off
// (ADR-0085); the hourly pass that removes the indexes nothing points at and nobody read
// (ADR-0086); and where an embedder is configured and the database keeps vectors, the slices of
// embedding and the hourly sweep.

/** How much older than its TTL a cached fact may be when the git host cannot be asked. */
const STALE_GRACE_FACTOR = 10;

export type WorkerConfig = Pick<Config, "mounts" | "indexing"> & {
  /** Slices embedded at once by this process: the calls the embedder has in flight at once. */
  readonly embedConcurrency: number;
  /** Which repositories are embedded (ADR-0064, point 4). Under `none` the worker embeds nothing. */
  readonly scope: EmbeddingScope;
  /**
   * How much text is embedded of a repository the operator does not list, and of the
   * repositories of one account in a day (`EMBEDDINGS_MAX_*`, ADR-0203); a bound left out is none.
   */
  readonly embedBounds: Partial<EmbedLimits>;
  /** The directory of packs served at `local` addresses (ADR-0071); left out, there is none. */
  readonly packs?: Config["packs"];
  /**
   * Whether the deployment searches across its packs (`HUB_SEARCH`), which the copy of the
   * entries it searches is kept for (ADR-0104); true unless said.
   */
  readonly hub?: boolean | undefined;
};

export interface WorkerPorts {
  readonly database: Database;
  readonly jobs: JobQueue;
  /** Left out, the deployment has no git host (ADR-0168) and indexes only its directory's packs. */
  readonly gitHost?: GitHost | undefined;
  /** Left out, the worker indexes on request and embeds nothing. */
  readonly embedder: Embedder | undefined;
  /**
   * Who may have what embedded, and within which bounds beside the deployment's own; everything,
   * when left out.
   */
  readonly entitlements?: Entitlements | undefined;
  /** Where the embedding events go; nowhere, when left out. */
  readonly usage?: UsageSink | undefined;
  readonly clock: Clock;
  readonly logger: Logger;
  /** How often the queues are looked at; for tests. */
  readonly pollSeconds?: number | undefined;
  /** How many sections one slice embeds; for tests. */
  readonly sliceSections?: number | undefined;
  /** How long a look ahead waits for an index before the queue tries it again; for tests. */
  readonly aheadWaitMs?: number | undefined;
}

export interface Worker {
  /** How this worker resolves an address, as everyone sees the name. */
  readonly mounts: MountService;
  /** The indexing this worker does on request, for a test to wait on. */
  readonly snapshots: SnapshotService;
  /** Takes the queues up. Answers which. */
  start(): Promise<{ readonly queues: readonly string[] }>;
  /** Stops taking jobs, waits for the running ones up to `graceMs`, and hands unfinished indexing back. */
  close(graceMs: number): Promise<void>;
}

export function createWorker(config: WorkerConfig, ports: WorkerPorts): Worker {
  const { database, jobs, embedder, clock, logger } = ports;
  // Asked nothing more with a credential the host said is spent, until the time it named
  // (ADR-0156).
  const remoteHost =
    ports.gitHost === undefined ? undefined : pauseOnRateLimit(ports.gitHost, new LeftAlone(clock));
  // The same packs the api role serves from the deployment's directory (ADR-0071): the worker
  // indexes them when asked, as it indexes a repository. Without a git host (ADR-0168) there
  // is no host under its key, as in the api role. What it writes down of each is who reads it
  // as its settings say (ADR-0180), which decides whether its text is embedded where only what
  // is public is.
  const packVisibility =
    config.packs === undefined
      ? undefined
      : new PackVisibility({
          database,
          clock,
          logger,
          fallback: config.packs.access === "token" ? "private" : "public",
        });
  const gitHost =
    remoteHost !== undefined && config.packs === undefined
      ? remoteHost
      : routeGitHosts({
          ...(remoteHost === undefined ? {} : { gh: remoteHost }),
          ...(config.packs === undefined
            ? {}
            : {
                local: createDirectoryHost({
                  root: config.packs.root,
                  limits: config.indexing.limits,
                  visibility: (pack) => packVisibility?.of(pack) ?? Promise.resolve("private"),
                }),
              }),
        });
  const blobs = createBlobStore(database);
  const lists = new OperatorLists({ database, clock, gitHosts: remoteHost !== undefined });
  // The operator's deny list decides first; whatever the port was given decides the rest.
  const entitlements = createOperatorEntitlements(lists, ports.entitlements ?? allowEverything);
  const usage = ports.usage ?? discardUsage;
  const mounts = new MountService({
    database,
    gitHost,
    clock,
    entitlements,
    repoTtlMs: config.mounts.repoTtlMs,
    refTtlMs: config.mounts.refTtlMs,
    staleGraceMs: Math.max(config.mounts.repoTtlMs, config.mounts.refTtlMs) * STALE_GRACE_FACTOR,
    // Neither decides what is indexed; both are the pages' and the results' business.
    isVerified: async () => false,
    imageOf: async () => undefined,
    servesGitHosts: remoteHost !== undefined,
    servesLocal: config.packs !== undefined,
  });
  // A worker indexes what it is asked to, whatever the api processes are told to.
  const indexConcurrency = Math.max(1, config.indexing.concurrency);
  const snapshots = new SnapshotService({
    database,
    gitHost,
    blobStore: blobs,
    clock,
    usage: discardUsage,
    logger,
    limits: config.indexing.limits,
    concurrency: indexConcurrency,
    leaseMs: config.indexing.leaseMs,
    timeoutMs: config.indexing.timeoutMs,
    hub: config.hub ?? true,
    newLeaseOwner: randomUUID,
    // What a worker indexes ahead is held to what the installation holds and keeps, as what a
    // reader asks for is (ADR-0199).
    capacity: new IndexCapacity({
      database,
      clock,
      logger,
      lists,
      maxBytes: config.indexing.capacityBytes,
    }),
    keep: config.indexing.keep,
  });
  const key = embedder === undefined ? undefined : vectorKeyOf(embedder);
  const pollSeconds = ports.pollSeconds;

  /** A handler over the job's data as the schema reads it; data that is not a job of the queue fails it. */
  const handling =
    <T>(schema: z.ZodType<T>, run: (data: T, job: QueuedJob) => Promise<unknown>) =>
    async (job: QueuedJob): Promise<void> => {
      const parsed = schema.safeParse(job.data);
      if (!parsed.success) {
        logger.error({ job: job.id }, "a job carries data this build does not read");
        throw new Error("the job's data is not what the queue carries");
      }
      try {
        await run(parsed.data, job);
      } catch (error) {
        logger.warn({ err: error, job: job.id, attempt: job.attempt }, "a job failed");
        throw error;
      }
    };

  return {
    mounts,
    snapshots,
    async start() {
      await ensureJobQueues(jobs);
      // Packs written down as public before they, their owner or the deployment's default
      // were made private are written down as they are now, before anything lists them
      // (ADR-0088, ADR-0180).
      await packVisibility?.reconcile();
      // And what is kept of a pack the directory lists no folder of is removed, before anything
      // is indexed or embedded of it (ADR-0198).
      if (config.packs !== undefined) {
        await reconcilePackRecords({ database, root: config.packs.root, logger });
      }
      const supported = embedder === undefined ? false : await supportsSectionVectors(database);
      if (embedder !== undefined && !supported) {
        logger.warn(
          { model: embedder.model },
          "the database has no vector extension, so the sections of indexed commits are not embedded",
        );
      }
      if (embedder !== undefined && supported && config.scope === "none") {
        logger.info(
          { model: embedder.model },
          "the embedding scope is none, so nothing is embedded; what was embedded before is searched",
        );
      }
      const embedding =
        embedder !== undefined && supported && key !== undefined && config.scope !== "none";
      const policy = { scope: config.scope, entitlements, bounds: config.embedBounds };
      const queues: string[] = [INDEX_QUEUE];
      await jobs.work(
        INDEX_QUEUE,
        { concurrency: 1, pollSeconds },
        handling(indexJobSchema, (job) =>
          indexRepositoryJob(
            { mounts, snapshots, jobs, key: embedding ? key : undefined, clock, logger },
            job,
          ),
        ),
      );
      await jobs.work(
        HUB_QUEUE,
        { concurrency: 1, pollSeconds },
        handling(sweepJobSchema, () =>
          copyHubEntries({ database, logger, hub: config.hub ?? true }),
        ),
      );
      await jobs.schedule(HUB_QUEUE, HUB_SCHEDULE, {}, HUB_SCHEDULE_KEY);
      queues.push(HUB_QUEUE);
      const { ahead } = config.indexing;
      if (ahead.scope === "none") {
        // A deployment that turned it off after running it: the schedule goes with it.
        await jobs.unschedule(LOOK_QUEUE, LOOK_SCHEDULE_KEY);
      } else {
        // A commit the worker finds without an index is embedded as one the api indexed is.
        const triggers = embedding
          ? createEmbedTriggers({
              database,
              jobs,
              key,
              policy,
              lists,
              clock,
              logger,
              reuse: embedder === undefined ? undefined : { blobs, embedder },
            })
          : undefined;
        const packs = config.packs;
        const indexAhead = createIndexAhead({
          database,
          jobs,
          mounts,
          snapshots,
          lists,
          config: ahead,
          directoryPacks:
            packs === undefined ? undefined : (limit) => listDirectoryPacks(packs.root, limit),
          onIndexed:
            triggers === undefined
              ? undefined
              : (mount, snapshot) => triggers.onIndexed(mount, snapshot),
          clock,
          logger,
          waitMs: ports.aheadWaitMs,
        });
        // The queue hands a slot one job every two seconds, so with one slot a pass would queue
        // more than are looked at before the next, and a larger machine would look at no more.
        await jobs.work(
          AHEAD_QUEUE,
          { concurrency: indexConcurrency, pollSeconds },
          handling(indexJobSchema, (job) => indexAhead.run(job)),
        );
        await jobs.work(
          LOOK_QUEUE,
          { concurrency: 1, pollSeconds },
          handling(sweepJobSchema, () => indexAhead.look()),
        );
        await jobs.schedule(LOOK_QUEUE, LOOK_SCHEDULE, {}, LOOK_SCHEDULE_KEY);
        queues.push(AHEAD_QUEUE, LOOK_QUEUE);
      }
      const { retentionMs } = config.indexing;
      if (retentionMs === 0) {
        await jobs.unschedule(PRUNE_QUEUE, PRUNE_SCHEDULE_KEY);
      } else {
        await jobs.work(
          PRUNE_QUEUE,
          { concurrency: 1, pollSeconds },
          handling(sweepJobSchema, (_job, queued) =>
            pruneIndexes({ database, clock, retentionMs, lists, logger, signal: queued.signal }),
          ),
        );
        await jobs.schedule(PRUNE_QUEUE, PRUNE_SCHEDULE, {}, PRUNE_SCHEDULE_KEY);
        queues.push(PRUNE_QUEUE);
      }
      if (!embedding) {
        if (embedder !== undefined && supported && key !== undefined) {
          // Nothing is embedded, and what was embedded before is searched: across the packs by
          // the vectors of its parts (ADR-0092), which the sweep makes where they are missing.
          // It queues nothing in this scope, so once at start is all there is to do.
          try {
            await sweepEmbeddings({ database, jobs, key, scope: config.scope, lists, logger });
          } catch (error) {
            logger.warn({ err: error }, "the part vectors of what was embedded were not made");
          }
        }
        return { queues };
      }
      // The sweep the queue runs gives the skills embedded before a skill had a head theirs
      // (ADR-0094), under the job's signal; the one at start embeds nothing, and holds no start.
      const sweep = (signal?: AbortSignal) =>
        sweepEmbeddings({
          database,
          jobs,
          key,
          scope: config.scope,
          lists,
          logger,
          ...(signal === undefined ? {} : { heads: { embedder, clock, signal } }),
        });
      // The first sweep runs here, in the process that starts, before it takes a slice, and never
      // through the queue: while a deployment rolls, the worker of the build before still takes
      // jobs, and would queue the backfill in the order of its own build (ADR-0073). It puts what
      // waits in the order of this one, and queues what a deployment that was down, or that
      // changed its model, has to catch up on.
      try {
        await sweep();
      } catch (error) {
        logger.warn({ err: error }, "the sweep at start failed; the hourly one does its work");
      }
      await jobs.work(
        EMBED_QUEUE,
        { concurrency: config.embedConcurrency, pollSeconds },
        handling(embedJobSchema, async (job, queued) => {
          const log = logger.child({
            snapshot: job.snapshotId,
            commit: job.commitSha,
            account: job.accountId,
          });
          // The queue aborts the signal once this worker's grace to stop is over, or when the
          // attempt has run past its time or lost its claim: the queue runs the job again then,
          // and the slice stops before its next call rather than hold this worker on work whose
          // result nobody takes.
          const outcome = await embedSnapshotSlice(
            {
              database,
              blobs,
              embedder,
              policy,
              lists,
              usage,
              clock,
              logger: log,
              sliceSections: ports.sliceSections,
            },
            job,
            queued.signal,
          );
          if (
            outcome.status === "embedded" &&
            outcome.next !== undefined &&
            !queued.signal.aborted
          ) {
            // The rest of the snapshot takes its turn behind the slices of the others, at the rank
            // its repository has now. A slice whose attempt the queue gave up on leaves the rest to
            // the job's next attempt instead.
            await sendEmbedJob(jobs, {
              ...job,
              tier: outcome.tier ?? job.tier,
              after: outcome.next,
            });
          }
          log.info({ reason: job.reason, ...outcome }, "embedding slice done");
        }),
      );
      await jobs.work(
        SWEEP_QUEUE,
        { concurrency: 1, pollSeconds },
        handling(sweepJobSchema, (_job, queued) => sweep(queued.signal)),
      );
      await jobs.schedule(SWEEP_QUEUE, SWEEP_SCHEDULE, {}, SWEEP_SCHEDULE_KEY);
      queues.push(EMBED_QUEUE, SWEEP_QUEUE);
      return { queues };
    },
    async close(graceMs) {
      await jobs.stop({ timeoutMs: graceMs });
      await snapshots.close();
    },
  };
}
