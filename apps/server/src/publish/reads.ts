import type {
  PackName,
  RestDirectoryPack,
  RestDirectoryPacks,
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
// (ADR-0173): the two lists behind `GET /admin/v1/packs` and `GET /admin/v1/publications`.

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

  /** The packs on disk, by name, at most `limit`: what the deployment knows of each. */
  async packs(limit: number): Promise<RestDirectoryPacks> {
    const { root, store, database, mounts, embeddingKey } = this.#options;
    const view = await this.#options.visibility.view();
    const listed = await listDirectoryPacks(root, limit + 1);
    const packs = listed.slice(0, limit);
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
    return {
      items,
      truncated: listed.length > limit,
      visibility: {
        default: view.fallback,
        owners: view.owners.map((entry) => ({ ...entry })),
      },
    };
  }
}
