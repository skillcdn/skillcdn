import { join, resolve } from "node:path";
import { type PackName, packAddress } from "@skillcdn/core";
import { type Database, listLocalRepositories, removeLocalRepository } from "@skillcdn/db";
import type { Logger } from "../logger.js";
import { generationOf, swapSettled, swapUnderWay } from "../publish/store.js";
import { foldersIn, packFolder } from "./pack-folder.js";

// What the deployment keeps of the packs of its directory, held to the directory (ADR-0198). A
// repository's row, the names that lead to it, its index and what was counted of its use are a
// pack's, and a pack is a folder the directory lists under its names. A row under names the
// directory lists no folder by is of no pack: one written down before packs were opened under
// the names of their folders alone, or one whose folder was taken away by other means. It is
// removed when a role starts, before the role lists, searches or serves anything from it.
//
// Nothing is removed on the word of a directory that cannot say: one that cannot be listed, and
// one that lists nothing, which is what a volume that is not mounted looks like. Nor in the
// instant a publish exchanges the tree of a pack (ADR-0173), in which its folder is in neither
// place.

export interface PackRecordsOptions {
  readonly database: Database;
  /** The directory of packs. */
  readonly root: string;
  readonly logger: Logger;
}

/** How often a pack is looked at again because its tree was exchanged while it was looked at. */
const LOOKS = 3;

/**
 * Whether the directory lists the folder of a pack, told apart from the instant in which its
 * tree is exchanged, as a reader of the tree tells (`directory-host.ts`). Nothing where that
 * cannot be told now: a swap that lasts longer than a reader waits, or one after the other.
 */
async function listedNow(root: string, pack: PackName): Promise<boolean | undefined> {
  for (let look = 0; look < LOOKS; look += 1) {
    await swapSettled(root, pack);
    if (await swapUnderWay(root, pack)) {
      return undefined;
    }
    const before = await generationOf(root, pack);
    if ((await packFolder(root, pack)) !== undefined) {
      return true;
    }
    if (!(await swapUnderWay(root, pack)) && (await generationOf(root, pack)) === before) {
      return false;
    }
  }
  return undefined;
}

/**
 * Removes what is kept of every pack of the directory that the directory lists no folder of,
 * and answers how many rows went. See the top of this file for what removes nothing.
 */
export async function reconcilePackRecords(options: PackRecordsOptions): Promise<number> {
  const { database, logger } = options;
  const root = resolve(options.root);
  const rows = await listLocalRepositories(database);
  if (rows.length === 0) {
    return 0;
  }
  const owners = await foldersIn(root);
  if (owners === undefined || owners.length === 0) {
    logger.warn(
      { records: rows.length },
      "the directory of packs cannot be listed or lists no owner; what is kept of its packs is left as it is",
    );
    return 0;
  }
  /** What each owner's folder lists, read once. */
  const listings = new Map<string, readonly string[] | undefined>();
  let removed = 0;
  for (const row of rows) {
    const pack = { owner: row.owner, name: row.name };
    if (owners.includes(pack.owner)) {
      if (!listings.has(pack.owner)) {
        listings.set(pack.owner, await foldersIn(join(root, pack.owner)));
      }
      const names = listings.get(pack.owner);
      // An owner's folder that cannot be listed, or lists nothing, says nothing of its packs.
      if (names === undefined || names.length === 0 || names.includes(pack.name)) {
        continue;
      }
      if ((await listedNow(root, pack)) !== false) {
        continue;
      }
    }
    if (await removeLocalRepository(database, row)) {
      removed += 1;
      logger.info(
        { address: packAddress(pack) },
        "removed what was kept of a pack the directory lists no folder of",
      );
    }
  }
  return removed;
}
