import process from "node:process";
import type { GitHost } from "@skillcdn/core";
import { createDatabase, createJobQueue } from "@skillcdn/db";
import { connectGitHub, createGitHubHost, type GitHubHostOptions } from "@skillcdn/github";
import { createEmbedderOf } from "../adapters/meaning.js";
import { systemClock } from "../adapters/system-clock.js";
import type { Config } from "../config/config.js";
import { createWorker } from "../jobs/worker.js";
import type { Logger } from "../logger.js";
import { SERVER_NAME, userAgentOf } from "../version.js";

/**
 * The composition root of the `worker` role (ADR-0064): runs the jobs of the queue until told to
 * stop. Indexes repositories on request; where an embedder is configured, embeds the sections of
 * indexed commits and sweeps for what is served and not yet embedded. Resolves when the process
 * has shut down cleanly.
 */
export async function runWorker(config: Config, logger: Logger): Promise<void> {
  const database = createDatabase({
    connectionString: config.database.url,
    maxConnections: config.database.poolMax,
    applicationName: `${SERVER_NAME}-worker`,
  });
  const jobs = await createJobQueue(database, {
    role: "worker",
    onError: (error) => logger.error({ err: error }, "the job queue failed"),
    onWarning: (message) => logger.warn({ message }, "the job queue warns"),
  });

  // The same connection to the git host the api role reads repositories with; a deployment
  // without a git host (ADR-0168) makes none.
  let gitHost: GitHost | undefined;
  if (config.gitHosts.length > 0) {
    const github: GitHubHostOptions = {
      baseUrl: config.github.apiUrl,
      userAgent: userAgentOf(config.version),
      token: async () => config.github.token,
      ...(config.auth === undefined
        ? {}
        : {
            app: { appId: config.auth.github.appId, privateKey: config.auth.github.privateKey },
          }),
    };
    gitHost = createGitHubHost(github, connectGitHub(github));
  }
  const embedder =
    config.meaning.embeddings === undefined
      ? undefined
      : createEmbedderOf(config.meaning.embeddings, userAgentOf(config.version));

  const worker = createWorker(
    {
      mounts: config.mounts,
      indexing: config.indexing,
      embedConcurrency: config.meaning.embeddings?.concurrency ?? 1,
      scope: config.meaning.embeddings?.scope ?? "none",
      embedBounds: config.meaning.embeddings?.bounds ?? {},
      packs: config.packs,
      hub: config.hub.enabled,
    },
    // Ports with a default implementation, as in the api role: a build that layers its own
    // packages on top of this image replaces them here.
    { database, jobs, gitHost, embedder, clock: systemClock, logger },
  );
  const { queues } = await worker.start();
  logger.info(
    {
      queues,
      model: embedder?.model,
      scope: config.meaning.embeddings?.scope,
      // What it embeds within (ADR-0203), said where an operator who set nothing reads it.
      bounds: config.meaning.embeddings?.bounds,
    },
    "worker started",
  );

  await new Promise<void>((resolve) => {
    const shutdown = (signal: string) => {
      logger.info({ signal }, "shutting down");
      resolve();
    };
    process.once("SIGTERM", () => shutdown("SIGTERM"));
    process.once("SIGINT", () => shutdown("SIGINT"));
  });
  // Running jobs get the grace period; unfinished indexing is handed back to the database.
  await worker.close(config.http.shutdownGraceMs);
  await database.close();
  logger.info("shutdown complete");
}
