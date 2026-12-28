import { randomBytes } from "node:crypto";
import type { Clock } from "@skillcdn/core";
import {
  type Database,
  deleteAuditEventsBefore,
  deleteEndedSessions,
  deleteExpiredAutoConnect,
  deleteExpiredConnectRequests,
  deleteExpiredOAuth,
  deleteExpiredRepoTokens,
  deletePublicationsBefore,
  deleteStaleMissingRefs,
  deleteStaleMissingRepos,
  deleteStaleRepoPermissions,
  deleteStrayBodies,
  deleteUnusedOAuthClients,
  expireSessions,
} from "@skillcdn/db";
import type { Logger } from "./logger.js";
import type { PackStore } from "./publish/store.js";

/** A registration nobody allowed anything within this long was a one-off. */
const UNUSED_CLIENT_MS = 7 * 24 * 60 * 60_000;
/**
 * An answer of the git host this old is trusted by nothing, whatever the configured lifetime:
 * what a person may see, that a name was nothing to the public, and that a ref was nothing.
 */
const STALE_ANSWER_MS = 24 * 60 * 60_000;
/**
 * How many stored bodies a pass looks at for those no index names (ADR-0139): some tens of
 * milliseconds of the database a pass, and near half a million bodies a day.
 */
export const BODIES_A_PASS = 5000;

/** What a deployment that takes published packs has the janitor remove (ADR-0173). */
export interface JanitorPublishing {
  readonly store: Pick<PackStore, "sweep">;
  /** How long a row of the record is kept; `undefined` keeps every row. */
  readonly recordMs: number | undefined;
  /** How old an upload left unpacked, or a swap left half-way, is before it is taken for abandoned. */
  readonly stagingMs: number;
}

/**
 * Removes what time has ended: codes, tokens and grants past their end, answers of the git host
 * nobody trusts any more, and clients that registered and never came back. A session past its
 * idle time is written down as a past sign-in, and removed once it has been one for as long as
 * those are kept (ADR-0166). None of it is needed for correctness, since every read checks the
 * time itself; this only keeps the tables from growing. Every process may run it: deleting
 * twice deletes once. The events of the audit record older than the deployment keeps them go the
 * same way (ADR-0170), and so do the bodies an indexing stored and no index came to name, a page
 * of the stored bodies a pass (ADR-0139). Where the deployment takes published packs (ADR-0173)
 * it also removes the rows of that record past their time, and the uploads a process left
 * unpacked in the directory.
 */
export class Janitor {
  readonly #database: Database;
  readonly #clock: Clock;
  readonly #logger: Logger;
  readonly #sessionHistoryMs: number;
  readonly #auditRetentionMs: number;
  readonly #publishing: JanitorPublishing | undefined;
  readonly #strayBodyMs: number | undefined;
  /**
   * The hash the next look at the stored bodies goes on after. The first is anywhere among them,
   * so that a process that never runs for long does not look at the same ones each time.
   */
  #bodiesAfter = randomBytes(20).toString("hex");
  #timer: ReturnType<typeof setInterval> | undefined;
  #running: Promise<void> = Promise.resolve();

  constructor(options: {
    readonly database: Database;
    readonly clock: Clock;
    readonly logger: Logger;
    /** How long a session that ended stays as a past sign-in. 0: none is kept. */
    readonly sessionHistoryMs: number;
    /** How long an event of the audit record is kept; 0 or left out, none is removed. */
    readonly auditRetentionMs?: number | undefined;
    readonly publishing?: JanitorPublishing | undefined;
    /**
     * How old a stored body no index names is before it is taken for left behind: no less than
     * one indexing may take. Left out, none is removed.
     */
    readonly strayBodyMs?: number | undefined;
  }) {
    this.#database = options.database;
    this.#clock = options.clock;
    this.#logger = options.logger;
    this.#sessionHistoryMs = options.sessionHistoryMs;
    this.#auditRetentionMs = options.auditRetentionMs ?? 0;
    this.#publishing = options.publishing;
    this.#strayBodyMs = options.strayBodyMs;
  }

  /** Removes the bodies no index names among the next page of those stored, and says how many. */
  async #strayBodies(now: Date): Promise<number> {
    if (this.#strayBodyMs === undefined) {
      return 0;
    }
    const looked = await deleteStrayBodies(this.#database, {
      after: this.#bodiesAfter,
      limit: BODIES_A_PASS,
      before: new Date(now.getTime() - this.#strayBodyMs),
    });
    // Past the last, the next pass begins at the first.
    this.#bodiesAfter = looked.next ?? "";
    return looked.blobs;
  }

  /** One pass. Resolves when it is done, or given up on: a failed pass is the next one's work. */
  sweep(): Promise<void> {
    this.#running = this.#running.then(async () => {
      const now = this.#clock.now();
      const stale = new Date(now.getTime() - STALE_ANSWER_MS);
      try {
        const sessions = await expireSessions(this.#database, now, {
          keep: this.#sessionHistoryMs > 0,
        });
        const pastSessions = await deleteEndedSessions(
          this.#database,
          new Date(now.getTime() - this.#sessionHistoryMs),
        );
        const oauth = await deleteExpiredOAuth(this.#database, now);
        const repoTokens = await deleteExpiredRepoTokens(this.#database, now);
        const connects = await deleteExpiredConnectRequests(this.#database, now);
        const autoConnect = await deleteExpiredAutoConnect(this.#database, now);
        const permissions = await deleteStaleRepoPermissions(this.#database, stale);
        const missing = await deleteStaleMissingRepos(this.#database, stale);
        const missingRefs = await deleteStaleMissingRefs(this.#database, stale);
        const clients = await deleteUnusedOAuthClients(
          this.#database,
          new Date(now.getTime() - UNUSED_CLIENT_MS),
        );
        const auditEvents =
          this.#auditRetentionMs > 0
            ? await deleteAuditEventsBefore(
                this.#database,
                new Date(now.getTime() - this.#auditRetentionMs),
              )
            : 0;
        const publishing = this.#publishing;
        const publications =
          publishing?.recordMs === undefined
            ? 0
            : await deletePublicationsBefore(
                this.#database,
                new Date(now.getTime() - publishing.recordMs),
              );
        const uploads =
          publishing === undefined ? 0 : await publishing.store.sweep(publishing.stagingMs);
        const strayBodies = await this.#strayBodies(now);
        const removed = {
          sessions,
          pastSessions,
          ...oauth,
          repoTokens,
          connects,
          setups: autoConnect.setups,
          assertions: autoConnect.assertions,
          permissions,
          missing,
          missingRefs,
          clients,
          auditEvents,
          publications,
          uploads,
          strayBodies,
        };
        if (Object.values(removed).some((count) => count > 0)) {
          this.#logger.info(removed, "what time has ended was removed");
        }
      } catch (error) {
        this.#logger.warn({ err: error }, "what time has ended was not removed");
      }
    });
    return this.#running;
  }

  start(intervalMs: number): void {
    if (this.#timer === undefined) {
      this.#timer = setInterval(() => void this.sweep(), intervalMs);
      this.#timer.unref();
    }
  }

  /** Stops the timer and waits for a pass that is under way. */
  async close(): Promise<void> {
    clearInterval(this.#timer);
    this.#timer = undefined;
    await this.#running;
  }
}
