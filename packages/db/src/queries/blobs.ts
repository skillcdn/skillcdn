import { type BlobStore, decodeText } from "@skillcdn/core";
import { and, eq, inArray, isNotNull, notExists, sql } from "drizzle-orm";
import { type Database, type Drizzle, drizzleOf } from "../client.js";
import { lockInstallation } from "../locks.js";
import { blobs, indexEntries } from "../schema.js";
import { deleteUnreferencedSectionVectors } from "./vectors.js";

const HASH_BATCH_SIZE = 1000;

/**
 * The blob-store port on PostgreSQL. It keeps a self-hosted install down to one stateful
 * dependency; an S3 implementation of the same port takes over when bodies outgrow rows.
 *
 * Rows from before bytes were stored hold text only. They are read as they are, count as missing
 * so that the next index fetches their bytes, and keep their text until then.
 */
export function createBlobStore(database: Database): BlobStore {
  const db = drizzleOf(database);
  const row = async (hash: string) => {
    const [found] = await db
      .select({ bytes: blobs.bytes, content: blobs.content })
      .from(blobs)
      .where(eq(blobs.sha, hash))
      .limit(1);
    return found;
  };
  return {
    async read(hash) {
      const found = await row(hash);
      if (found === undefined) return undefined;
      return found.bytes === null ? (found.content ?? undefined) : decodeText(found.bytes);
    },

    async readBytes(hash) {
      const found = await row(hash);
      if (found === undefined) return undefined;
      if (found.bytes !== null) return found.bytes;
      return found.content === null ? undefined : new TextEncoder().encode(found.content);
    },

    async write(hash, bytes) {
      await db
        .insert(blobs)
        .values({ sha: hash, bytes, size: bytes.byteLength })
        .onConflictDoUpdate({
          target: blobs.sha,
          set: { bytes: sql`excluded.bytes`, size: sql`excluded.size` },
          setWhere: sql`${blobs.bytes} is null`,
        });
    },

    async missing(hashes) {
      const missing = new Set(hashes);
      const unique = [...missing];
      for (let start = 0; start < unique.length; start += HASH_BATCH_SIZE) {
        const rows = await db
          .select({ sha: blobs.sha })
          .from(blobs)
          .where(
            and(
              inArray(blobs.sha, unique.slice(start, start + HASH_BATCH_SIZE)),
              isNotNull(blobs.bytes),
            ),
          );
        for (const found of rows) {
          missing.delete(found.sha);
        }
      }
      return missing;
    },
  };
}

export interface StrayBodies {
  /** Bodies removed, which no index names. */
  readonly blobs: number;
  /** Where the next call goes on; `undefined` once the last body was looked at. */
  readonly next: string | undefined;
}

/**
 * Removes the bodies no index names (ADR-0139), of the next `limit` after the hash `after` in
 * their order: what an indexing stored that failed before its index was written. One stored since
 * `before` is left alone, since the indexing that stored it may be under way. Each body looked at
 * costs its row and a lookup among the entries, so that a call costs the same however many there
 * are, and the calls that follow one another see them all.
 */
export async function deleteStrayBodies(
  database: Database,
  options: { readonly after: string; readonly limit: number; readonly before: Date },
): Promise<StrayBodies> {
  const db = drizzleOf(database);
  const looked = await db.execute<{ sha: string; stray: boolean }>(sql`
    with page as (
      select ${blobs.sha} as sha, ${blobs.createdAt} as created_at from ${blobs}
      where ${blobs.sha} > ${options.after} order by ${blobs.sha} limit ${options.limit}
    )
    select sha, created_at < ${options.before.toISOString()}::timestamptz and not exists (
      select 1 from ${indexEntries} where ${indexEntries.blobSha} = page.sha
    ) as stray
    from page order by sha`);
  const stray = looked.rows.filter((row) => row.stray).map((row) => row.sha);
  const removed =
    stray.length === 0 ? 0 : await db.transaction((tx) => deleteUnreferencedBodies(tx, stray));
  return {
    blobs: removed,
    next: looked.rows.length < options.limit ? undefined : looked.rows.at(-1)?.sha,
  };
}

/**
 * Removes those of these bodies that no index entry of any repository names any more, with what
 * was computed from them (ADR-0139), and says how many bodies went. For a transaction that took
 * their entries away, as the last thing it does: it waits for every other one that looks at the
 * names of bodies, so that of two that removed the last two entries of a body the second finds
 * none, and the lock is let go with the transaction.
 */
export async function deleteUnreferencedBodies(
  tx: Drizzle,
  shas: readonly string[],
): Promise<number> {
  if (shas.length === 0) {
    return 0;
  }
  await lockInstallation(tx, "bodies");
  let removed = 0;
  for (let start = 0; start < shas.length; start += HASH_BATCH_SIZE) {
    const batch = shas.slice(start, start + HASH_BATCH_SIZE);
    const rows = await tx
      .delete(blobs)
      .where(
        and(
          sql`${blobs.sha} = any(${sql.param(batch)}::text[])`,
          notExists(
            tx
              .select({ sha: indexEntries.blobSha })
              .from(indexEntries)
              .where(eq(indexEntries.blobSha, blobs.sha)),
          ),
        ),
      )
      .returning({ sha: blobs.sha });
    removed += rows.length;
  }
  await deleteUnreferencedSectionVectors(tx, shas);
  return removed;
}
