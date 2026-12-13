import type {
  PackName,
  PackVisibility as PackVisibilityValue,
  RestDirectoryPack,
  RestPackVersion,
  RestPublication,
  RestPublications,
  RestPublisher,
} from "@skillcdn/core";
import {
  type Database,
  findSnapshotOfCommit,
  getSnapshotEmbedding,
  lastPublications,
  listPublications,
  type PublicationCursor,
  type PublicationRecord,
  type VectorKey,
} from "@skillcdn/db";
import { listDirectoryPacks } from "../directory/directory-host.js";
import type { PackVisibility } from "../directory/pack-visibility.js";
import type { MountService } from "../mounts/mount-service.js";
import { publishersShown, type StoredPublisher } from "./publishers.js";
import type { PackManifest, PackStore } from "./store.js";

// What the operator reads of the packs of the directory and of what was published to it
// (ADR-0173): the two lists behind `GET /admin/v1/packs` and `GET /admin/v1/publications`,
// each a page at a time (ADR-0183).

/**
 * How many packs of the directory the administrators' list looks at, by owner and then by name:
 * a pack past them is neither listed nor counted. Only the names are read for them; what is
 * known of a pack is read for the packs of the page alone.
 */
export const MANAGED_PACKS_LIMIT = 10_000;

/** What a page of the packs of the directory is asked for with. */
export interface DirectoryPacksQuery {
  /** Only the packs whose `<owner>/<name>` holds this text, in any case. */
  readonly query?: string | undefined;
  /** Only this pack. */
  readonly pack?: PackName | undefined;
  /** The pack the page before ended at; the page starts after it, whether or not it is there. */
  readonly after?: PackName | undefined;
  readonly limit: number;
}

/** A page of the packs of the directory: what is known of each, and who reads the packs. */
export interface DirectoryPacksPage {
  readonly items: readonly RestDirectoryPack[];
  /** The pack the next page starts after, where there is one. */
  readonly next: PackName | undefined;
  /** How many packs the query holds in all. */
  readonly total: number;
  readonly visibility: {
    readonly default: PackVisibilityValue;
    readonly owners: readonly {
      readonly owner: string;
      readonly visibility: PackVisibilityValue;
    }[];
  };
}

/** Whether `pack` comes after `other` in the order of the directory: by owner, then by name. */
const isAfter = (pack: PackName, other: PackName): boolean =>
  pack.owner > other.owner || (pack.owner === other.owner && pack.name > other.name);

export interface PublishReadsOptions {
  /** The directory of packs. */
  readonly root: string;
  /** The server's corner of it, where the deployment takes published packs. */
  readonly store: PackStore | undefined;
  readonly database: Database;
  readonly mounts: Pick<MountService, "lastLocal">;
  /** The key the deployment embeds under, where it embeds. */
  readonly embeddingKey: VectorKey | undefined;
  /** Who reads each pack (ADR-0180), as the list shows it. */
  readonly visibility: Pick<PackVisibility, "view">;
}

/** What a row of the record says of who published, as it is kept. */
const publisherOfRow = (row: PublicationRecord): StoredPublisher =>
  row.actor === "operator"
    ? { kind: "operator" }
    : row.actor === "account"
      ? { kind: "account", id: row.accountId, label: row.accountLabel ?? "" }
      : { kind: "token", id: row.tokenId, label: row.tokenLabel ?? "" };

/** A row of the record as the admin API shows it, with who published shown by `shown`. */
export function publicationBody(
  row: PublicationRecord,
  shown: (by: StoredPublisher) => RestPublisher,
): RestPublication {
  return {
    id: row.id,
    address: `/local/${row.pack}`,
    action: row.action,
    outcome: row.outcome,
    reason: row.reason,
    by: shown(publisherOfRow(row)),
    clientAddress: row.clientAddress,
    commitBefore: row.commitBefore,
    commitAfter: row.commitAfter,
    version: row.version,
    files: row.files,
    bytes: row.bytes,
    diagnostics: row.diagnostics,
    changes: row.changes,
    createdAt: row.createdAt.toISOString(),
  };
}

const CURSOR = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)~([0-9a-f-]{36})$/;

/** What `before` takes: the moment and the id of the last row of a page. `"invalid"` for anything else. */
export function parsePublicationCursor(written: string): PublicationCursor | "invalid" {
  const match = CURSOR.exec(written);
  const createdAt = match?.[1] === undefined ? undefined : new Date(match[1]);
  return match?.[2] === undefined || createdAt === undefined || Number.isNaN(createdAt.getTime())
    ? "invalid"
    : { createdAt, id: match[2] };
}

const versionOf = (
  shown: (by: StoredPublisher) => RestPublisher,
  manifest: PackManifest,
  commit?: string | undefined,
): RestPackVersion => ({
  id: manifest.id,
  commit: commit ?? manifest.commit,
  publishedAt: manifest.publishedAt,
  publishedBy: manifest.publishedBy === null ? null : shown(manifest.publishedBy),
  files: manifest.files.length,
  bytes: manifest.bytes,
});

export class PublishReads {
  readonly #options: PublishReadsOptions;

  constructor(options: PublishReadsOptions) {
    this.#options = options;
  }

  /** The record, newest first: of one pack when asked, a page of `limit` rows after `before`. */
  async publications(query: {
    readonly pack?: PackName | undefined;
    readonly before?: PublicationCursor | undefined;
    readonly limit: number;
  }): Promise<RestPublications> {
    const rows = await listPublications(this.#options.database, {
      pack: query.pack === undefined ? undefined : `${query.pack.owner}/${query.pack.name}`,
      before: query.before,
      // One more than asked, to know whether a page follows.
      limit: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    const shown = await publishersShown(this.#options.database, page.map(publisherOfRow));
    return {
      items: page.map((row) => publicationBody(row, shown)),
      nextCursor:
        rows.length > query.limit && last !== undefined
          ? `${last.createdAt.toISOString()}~${last.id}`
          : null,
    };
  }

  /**
   * A page of the packs on disk, by owner and then by name, that the query holds: what the
   * deployment knows of each, and how many the query holds in all.
   */
  async packs(query: DirectoryPacksQuery): Promise<DirectoryPacksPage> {
    const { root, store, database, mounts, embeddingKey } = this.#options;
    const view = await this.#options.visibility.view();
    const wanted = query.query?.toLowerCase();
    const named = query.pack;
    const matching = (await listDirectoryPacks(root, MANAGED_PACKS_LIMIT)).filter(
      (pack) =>
        (named === undefined || (pack.owner === named.owner && pack.name === named.name)) &&
        (wanted === undefined || `${pack.owner}/${pack.name}`.toLowerCase().includes(wanted)),
    );
    const { after } = query;
    const rest = after === undefined ? matching : matching.filter((pack) => isAfter(pack, after));
    const packs = rest.slice(0, query.limit);
    const last = await lastPublications(
      database,
      packs.map((pack) => `${pack.owner}/${pack.name}`),
    );
    const items: RestDirectoryPack[] = [];
    for (const pack of packs) {
      const known = await mounts.lastLocal({ owner: pack.owner, repo: pack.name });
      const commit = known?.commit;
      const scope =
        known === undefined
          ? undefined
          : { accountId: known.repo.accountId, repoId: known.repo.id };
      const snapshot =
        scope === undefined || commit === undefined
          ? undefined
          : await findSnapshotOfCommit(database, scope, commit);
      const embedded =
        snapshot === undefined || embeddingKey === undefined
          ? undefined
          : await getSnapshotEmbedding(
              database,
              { snapshotId: snapshot.id, accountId: snapshot.accountId },
              embeddingKey,
            );
      const manifest = await store?.manifestOf(pack);
      const kept = store === undefined ? [] : await store.versions(pack);
      const publication = last.get(`${pack.owner}/${pack.name}`);
      const shown = await publishersShown(database, [
        manifest?.publishedBy ?? null,
        ...kept.map((version) => version.publishedBy),
        publication === undefined ? null : publisherOfRow(publication),
      ]);
      items.push({
        address: `/local/${pack.owner}/${pack.name}`,
        commit: commit ?? null,
        index:
          snapshot === undefined
            ? null
            : { status: snapshot.status, errorCode: snapshot.errorCode },
        embedding:
          snapshot === undefined || embeddingKey === undefined
            ? null
            : {
                status:
                  embedded === undefined
                    ? "none"
                    : embedded.completedAt === null
                      ? "under_way"
                      : "completed",
              },
        published:
          manifest === undefined || manifest.publishedAt === null
            ? null
            : versionOf(shown, manifest, commit),
        versions: kept.map((version) => versionOf(shown, version)),
        lastPublication: publication === undefined ? null : publicationBody(publication, shown),
        visibility: { ...view.facts(pack) },
      });
    }
    const end = packs.at(-1);
    return {
      items,
      next: rest.length > query.limit ? end : undefined,
      total: matching.length,
      visibility: {
        default: view.fallback,
        owners: view.owners.map((entry) => ({ ...entry })),
      },
    };
  }
}
