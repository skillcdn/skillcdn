import { join } from "node:path";
import {
  type Address,
  type Clock,
  formatAddress,
  type IndexLimits,
  LOCAL_HOST_KEY,
  type PackName,
  PUBLISH_NOTES_NAMED,
  packAddress,
  packChanges,
  REST_ROUTES,
  type RestPack,
  type RestPackChanges,
  type RestPackVersion,
  type RestPublished,
  type RestPublisher,
  type RestWithdrawn,
  ROOT_PATH,
} from "@skillcdn/core";
import { type Database, recordPublication } from "@skillcdn/db";
import {
  type DirectoryReview,
  listPackedFiles,
  NO_PACK,
  type PackedFile,
  reviewDirectory,
  TAR_NAMED_FAILURES,
  type TarLimits,
  unpackTar,
  WHAT_MAKES_A_PACK,
} from "@skillcdn/indexer";
import type { PublishConfig } from "../config/config.js";
import type { DirectoryHost } from "../directory/directory-host.js";
import { type PackLocks, packLockKey } from "../directory/pack-locks.js";
import type { SnapshotService } from "../indexer/snapshot-service.js";
import type { Logger } from "../logger.js";
import type { Mount, MountService } from "../mounts/mount-service.js";
import { publishersShown, type StoredPublisher } from "./publishers.js";
import {
  fileTimesOf,
  type ManifestFile,
  type PackManifest,
  type PackStore,
  PackStoreError,
  type Staged,
  setFileTime,
  VERSION_ID,
} from "./store.js";

// Publishing a pack to the deployment's own directory (ADR-0173): an archive is unpacked into
// staging and checked there, by its paths and sizes and by the reading rules; only a tree that
// passed is swapped in, at once, the tree before kept beside its manifest; then what the server
// remembers of the pack is ended, the directory read anew and the new commit's indexing started.
// A kept tree is put back the same way, and a pack is withdrawn by moving its tree away. Each is
// written to the record.

/**
 * Who did it: a token made to publish; or the operator, or an administrator of the installation
 * by their account's id and email (ADR-0175), who put a kept version back and withdraw a pack
 * through the admin API and publish nothing.
 */
export type Publisher =
  | { readonly kind: "operator" }
  | { readonly kind: "token"; readonly id: string; readonly label: string }
  | { readonly kind: "account"; readonly id: string; readonly label: string };

/** One thing that failed, as the answer names it. */
export interface PublishFailure {
  readonly path: string;
  readonly code: string;
  readonly message: string;
}

export type PublishRefusalCode =
  "publish.archive_refused" | "publish.check_failed" | "publish.no_pack";

export type PublishOutcome =
  | { readonly status: "done"; readonly body: RestPublished }
  | {
      readonly status: "refused";
      readonly code: PublishRefusalCode;
      readonly message: string;
      readonly failures: readonly PublishFailure[];
      readonly total: number;
    }
  /** Another publish, restore or withdrawal of the pack is under way. */
  | { readonly status: "in_progress" }
  /** The process unpacks as many uploads as it may, or the file system holds the tree fast. */
  | { readonly status: "busy"; readonly retryAfterSeconds: number }
  /**
   * The directory holds something else under the pack's names: a pack its file system does not
   * tell from this one, or what is no pack (ADR-0198). Nothing was changed.
   */
  | { readonly status: "name_taken" }
  /** No such pack, or no such kept version of it. */
  | { readonly status: "not_found" };

export type WithdrawOutcome =
  | { readonly status: "done"; readonly body: RestWithdrawn }
  | { readonly status: "in_progress" }
  | { readonly status: "busy"; readonly retryAfterSeconds: number }
  | { readonly status: "not_found" };

/** How many uploads a process unpacks at once, unless told otherwise. */
export const PUBLISH_CONCURRENCY = 2;
/** What a caller refused as busy is told to wait. */
const BUSY_RETRY_SECONDS = 5;

export interface PublishingOptions {
  readonly store: PackStore;
  readonly locks: PackLocks;
  readonly database: Database;
  readonly clock: Clock;
  readonly logger: Logger;
  /** The limits a pack is read under: what the check of an upload reads by. */
  readonly limits: IndexLimits;
  readonly config: Pick<PublishConfig, "maxBytes" | "maxFileBytes" | "maxFiles" | "keep">;
  readonly host: Pick<DirectoryHost, "forget">;
  readonly mounts: Pick<
    MountService,
    "forgetLocal" | "withdrawLocal" | "lastLocal" | "resolveGranted"
  >;
  readonly snapshots: Pick<SnapshotService, "warm">;
  /** What the process keeps of the search across packs, let go of when a pack is withdrawn. */
  readonly onWithdrawn?: (() => void) | undefined;
  /** How many uploads are unpacked at once; {@link PUBLISH_CONCURRENCY} when left out. */
  readonly concurrency?: number | undefined;
}

const publisherOf = (by: Publisher): StoredPublisher =>
  by.kind === "operator" ? { kind: "operator" } : { kind: by.kind, id: by.id, label: by.label };

const versionOf =
  (shown: (by: StoredPublisher) => RestPublisher) =>
  (manifest: PackManifest): RestPackVersion => ({
    id: manifest.id,
    commit: manifest.commit,
    publishedAt: manifest.publishedAt,
    publishedBy: manifest.publishedBy === null ? null : shown(manifest.publishedBy),
    files: manifest.files.length,
    bytes: manifest.bytes,
  });

type Digested = { readonly path: string; readonly sha256: string };

const sameFiles = (a: readonly Digested[], b: readonly Digested[]): boolean => {
  if (a.length !== b.length) {
    return false;
  }
  const digests = new Map(a.map((file) => [file.path, file.sha256]));
  return b.every((file) => digests.get(file.path) === file.sha256);
};

export class Publishing {
  readonly #options: PublishingOptions;
  /** The packs something is being done to, by the key of their lock. */
  readonly #underWay = new Set<string>();
  #unpacking = 0;
  #revision = 0;

  constructor(options: PublishingOptions) {
    this.#options = options;
  }

  /**
   * A number that changes whenever this process put a tree in place or took one away: what was
   * read of the directory under another number, the names of its packs for one, is read again
   * (ADR-0173). It says nothing of what another process did.
   */
  get revision(): number {
    return this.#revision;
  }

  #address(pack: PackName): Address {
    return {
      host: LOCAL_HOST_KEY,
      owner: pack.owner,
      repo: pack.name,
      ref: undefined,
      path: ROOT_PATH,
    };
  }

  #limits(): TarLimits {
    const { maxBytes, maxFileBytes, maxFiles } = this.#options.config;
    return { maxBytes, maxFileBytes, maxFiles };
  }

  /** One thing at a time per pack: the work, or `in_progress` when something is under way. */
  async #alone<T>(pack: PackName, work: () => Promise<T>): Promise<T | { status: "in_progress" }> {
    const key = packLockKey(pack.owner, pack.name);
    if (this.#underWay.has(key)) {
      return { status: "in_progress" };
    }
    this.#underWay.add(key);
    try {
      return await work();
    } finally {
      this.#underWay.delete(key);
    }
  }

  #locked<T>(pack: PackName, work: () => Promise<T>): Promise<T> {
    return this.#options.locks.run(packLockKey(pack.owner, pack.name), work);
  }

  /**
   * The tree in place with a manifest that says what is on disk: the one kept of it, or one
   * made now of a tree that came by other means, which is kept from here on. `before` is the
   * name of the tree about to replace it, where one is, which a name made now stays before.
   */
  async #current(pack: PackName, before?: string): Promise<PackManifest | undefined> {
    const { store } = this.#options;
    const inPlace = await store.inPlace(pack);
    if (inPlace === undefined) {
      return undefined;
    }
    if (inPlace.manifest !== undefined) {
      return inPlace.manifest;
    }
    const described = await store.describe(inPlace.directory, before);
    await store.adopt(pack, described);
    return described;
  }

  /** The commit the deployment last resolved the pack to. */
  async #lastCommit(pack: PackName): Promise<string | undefined> {
    return (await this.#options.mounts.lastLocal({ owner: pack.owner, repo: pack.name }))?.commit;
  }

  /**
   * After a tree was put in place: ends what is remembered of the pack, reads the directory
   * anew and starts indexing the commit it finds. The mount is nothing where the directory
   * could not be read just now: the next request reads it.
   */
  async #renew(pack: PackName): Promise<Mount | undefined> {
    const { host, mounts, snapshots, logger } = this.#options;
    const address = this.#address(pack);
    host.forget({ owner: pack.owner, repo: pack.name });
    await mounts.forgetLocal({ owner: pack.owner, repo: pack.name });
    try {
      const mount = await mounts.resolveGranted(address);
      snapshots.warm(mount).catch((error: unknown) => {
        logger.warn({ err: error, address: formatAddress(address) }, "could not start indexing");
      });
      return mount;
    } catch (error) {
      logger.warn(
        { err: error, address: formatAddress(address) },
        "a published pack could not be read at once; the next request reads it",
      );
      return undefined;
    }
  }

  async #record(
    pack: PackName,
    by: Publisher,
    clientAddress: string | undefined,
    row: Omit<Parameters<typeof recordPublication>[1], "pack" | "by" | "clientAddress" | "now">,
  ): Promise<void> {
    const { database, clock, logger } = this.#options;
    try {
      await recordPublication(database, {
        ...row,
        pack: `${pack.owner}/${pack.name}`,
        by: by.kind === "operator" ? undefined : by,
        clientAddress,
        now: clock.now(),
      });
    } catch (error) {
      // What happened to the directory happened: the caller is told, and the log says the row is missing.
      logger.error(
        { err: error, address: packAddress(pack), action: row.action, outcome: row.outcome },
        "a publication could not be written to the record",
      );
    }
  }

  async #refuse(
    pack: PackName,
    by: Publisher,
    clientAddress: string | undefined,
    action: "publish" | "restore",
    refusal: {
      readonly code: PublishRefusalCode;
      readonly message: string;
      readonly failures: readonly PublishFailure[];
      readonly total: number;
    },
  ): Promise<PublishOutcome> {
    await this.#record(pack, by, clientAddress, {
      action,
      outcome: "refused",
      reason: refusal.code,
      diagnostics: refusal.total,
    });
    this.#options.logger.info(
      { address: packAddress(pack), action, reason: refusal.code, failures: refusal.total },
      "a publication was refused for what it held",
    );
    return { status: "refused", ...refusal };
  }

  /** What the reading rules say of a tree: a refusal, or the review to answer with. */
  async #reviewed(tree: string): Promise<
    | { readonly ok: true; readonly review: DirectoryReview }
    | {
        readonly ok: false;
        readonly code: PublishRefusalCode;
        readonly message: string;
        readonly failures: readonly PublishFailure[];
        readonly total: number;
      }
  > {
    const review = await reviewDirectory({ directory: tree, limits: this.#options.limits });
    if (review === undefined || !review.pack) {
      return {
        ok: false,
        code: "publish.no_pack",
        message: `The tree ${NO_PACK} ${WHAT_MAKES_A_PACK.join(" ")} Send the directory of the pack itself.`,
        failures: [],
        total: 0,
      };
    }
    if (review.diagnostics.length > 0) {
      return {
        ok: false,
        code: "publish.check_failed",
        message:
          "The pack has diagnostics, as `skillcdn check` names them. Nothing was changed; mend them and publish again.",
        failures: review.diagnostics.slice(0, TAR_NAMED_FAILURES).map((diagnostic) => ({
          path: diagnostic.path,
          code: diagnostic.code,
          message: diagnostic.message,
        })),
        total: review.diagnostics.length,
      };
    }
    return { ok: true, review };
  }

  /**
   * Gives every staged file the time the commit will read it by: a file whose bytes equal the
   * one in place keeps the time it has there, so that a file the reading rules do not read, told
   * by its size and time (ADR-0077), stays the same file; one whose bytes changed under the same
   * size and time gets a new time, so that it is another.
   */
  async #settleTimes(
    tree: string,
    files: readonly { readonly path: string; readonly size: number; readonly sha256: string }[],
    before: PackManifest | undefined,
  ): Promise<ManifestFile[]> {
    const staged = await fileTimesOf(tree);
    const was = new Map((before?.files ?? []).map((file) => [file.path, file]));
    const now = this.#options.clock.now().getTime();
    const settled: ManifestFile[] = [];
    for (const file of files) {
      const there = was.get(file.path);
      let mtimeMs = staged.get(file.path) ?? now;
      if (there !== undefined && there.sha256 === file.sha256) {
        if (mtimeMs !== there.mtimeMs) {
          mtimeMs = there.mtimeMs;
          await setFileTime(join(tree, file.path), mtimeMs);
        }
      } else if (there !== undefined && there.size === file.size && there.mtimeMs === mtimeMs) {
        mtimeMs = Math.max(now, there.mtimeMs + 1);
        await setFileTime(join(tree, file.path), mtimeMs);
      }
      settled.push({ path: file.path, size: file.size, sha256: file.sha256, mtimeMs });
    }
    return settled;
  }

  /** Publishes the archive `source` yields as the pack: see the top of this file. */
  async publish(
    pack: PackName,
    source: AsyncIterable<Uint8Array>,
    by: Publisher,
    clientAddress: string | undefined,
  ): Promise<PublishOutcome> {
    return this.#alone(pack, async (): Promise<PublishOutcome> => {
      if (this.#unpacking >= (this.#options.concurrency ?? PUBLISH_CONCURRENCY)) {
        return { status: "busy", retryAfterSeconds: BUSY_RETRY_SECONDS };
      }
      this.#unpacking += 1;
      const { store } = this.#options;
      let staged: Staged | undefined;
      try {
        staged = await store.stage();
        const unpacked = await unpackTar({
          source,
          directory: staged.tree,
          limits: this.#limits(),
        });
        if (!unpacked.ok) {
          return await this.#refuse(pack, by, clientAddress, "publish", {
            code: "publish.archive_refused",
            message: "The archive was refused. Nothing was changed; the failures say what to mend.",
            failures: unpacked.error.failures,
            total: unpacked.error.total,
          });
        }
        const reviewed = await this.#reviewed(staged.tree);
        if (!reviewed.ok) {
          return await this.#refuse(pack, by, clientAddress, "publish", reviewed);
        }
        return await this.#place(pack, by, clientAddress, {
          action: "publish",
          id: staged.id,
          tree: staged.tree,
          files: unpacked.value.files,
          bytes: unpacked.value.bytes,
          leftOut: unpacked.value.leftOut,
          review: reviewed.review,
        });
      } finally {
        this.#unpacking -= 1;
        if (staged !== undefined) {
          await store.discard(staged).catch((error: unknown) => {
            this.#options.logger.warn({ err: error }, "a staging directory could not be removed");
          });
        }
      }
    });
  }

  /** Puts a kept version back in place, as a publish of it, checked by the reading rules again. */
  async restore(
    pack: PackName,
    version: string,
    by: Publisher,
    clientAddress: string | undefined,
  ): Promise<PublishOutcome> {
    if (!VERSION_ID.test(version)) {
      return { status: "not_found" };
    }
    return this.#alone(pack, async (): Promise<PublishOutcome> => {
      const { store } = this.#options;
      const kept = (await store.versions(pack)).find((manifest) => manifest.id === version);
      if (kept === undefined) {
        return { status: "not_found" };
      }
      const { tree } = store.versionOf(pack, version);
      const reviewed = await this.#reviewed(tree);
      if (!reviewed.ok) {
        return this.#refuse(pack, by, clientAddress, "restore", reviewed);
      }
      return this.#place(pack, by, clientAddress, {
        action: "restore",
        id: store.newId(),
        restored: version,
        tree,
        files: kept.files,
        bytes: kept.bytes,
        leftOut: [],
        review: reviewed.review,
      });
    });
  }

  /** Swaps a checked tree in, renews what the server knows of the pack, and answers. */
  async #place(
    pack: PackName,
    by: Publisher,
    clientAddress: string | undefined,
    input: {
      readonly action: "publish" | "restore";
      /** The name the tree is kept under once it is replaced. */
      readonly id: string;
      /** The kept version the tree is, when it is one put back. */
      readonly restored?: string;
      readonly tree: string;
      readonly files: readonly {
        readonly path: string;
        readonly size: number;
        readonly sha256: string;
      }[];
      readonly bytes: number;
      readonly leftOut: readonly string[];
      readonly review: DirectoryReview;
    },
  ): Promise<PublishOutcome> {
    const { store, clock, config, logger } = this.#options;
    const { review } = input;
    // Read, and hashed where nothing was known of it, before the lock is taken: a reader waits
    // for the swap, not for the hashing of a tree.
    const before = await this.#current(pack, input.id);
    const commitBefore = await this.#lastCommit(pack);
    const answered = (
      outcome: RestPublished["outcome"],
      commit: string | undefined,
      version: string,
      changes: RestPackChanges,
    ): RestPublished => ({
      address: packAddress(pack),
      outcome,
      unchanged: outcome === "unchanged",
      commit: commit ?? null,
      previousCommit: commitBefore ?? null,
      version,
      files: input.files.length,
      bytes: input.bytes,
      leftOut: [...input.leftOut],
      notes: review.notes.slice(0, PUBLISH_NOTES_NAMED).map((note) => ({ ...note })),
      notesTotal: review.notes.length,
      warnings: review.warnings.slice(0, PUBLISH_NOTES_NAMED).map((warning) => ({ ...warning })),
      warningsTotal: review.warnings.length,
      truncated: review.truncated,
      changes,
      index: `${REST_ROUTES.mounts}${packAddress(pack)}`,
    });

    if (
      input.action === "publish" &&
      before !== undefined &&
      sameFiles(before.files, input.files)
    ) {
      // Nothing to swap. The commit is the one the directory holds, read now where it was not.
      const mount =
        commitBefore === undefined
          ? await this.#options.mounts.resolveGranted(this.#address(pack)).catch(() => undefined)
          : undefined;
      const commit = commitBefore ?? mount?.commit;
      const changes = packChanges(before.files, input.files);
      await this.#record(pack, by, clientAddress, {
        action: "publish",
        outcome: "unchanged",
        commitBefore: commit,
        commitAfter: commit,
        version: before.id,
        files: input.files.length,
        bytes: input.bytes,
        changes,
      });
      return { status: "done", body: answered("unchanged", commit, before.id, changes) };
    }

    const files = await this.#settleTimes(input.tree, input.files, before);
    const manifest: PackManifest = {
      format: 1,
      id: input.id,
      commit: null,
      publishedAt: clock.now().toISOString(),
      publishedBy: publisherOf(by),
      files,
      bytes: input.bytes,
    };
    try {
      await this.#locked(pack, async () => {
        // The tree in place as it is now: one changed by other means since it was read above
        // is kept as it is, under a manifest of its own.
        const inPlace = await store.inPlace(pack);
        const replaced =
          inPlace === undefined
            ? undefined
            : (inPlace.manifest ?? (await store.describe(inPlace.directory, input.id)));
        await store.swap(pack, input.tree, manifest, replaced);
        this.#options.host.forget({ owner: pack.owner, repo: pack.name });
      });
    } catch (error) {
      if (error instanceof PackStoreError && error.code === "busy") {
        return { status: "busy", retryAfterSeconds: BUSY_RETRY_SECONDS };
      }
      if (error instanceof PackStoreError && error.code === "name_taken") {
        // Answered and logged, as a publish that found the pack busy is, and not written to the
        // record, which is of what was done to a pack and of what an upload was refused for.
        logger.info(
          { address: packAddress(pack), action: input.action },
          "a publication was refused: the directory holds something else under the pack's names",
        );
        return { status: "name_taken" };
      }
      throw error;
    }
    if (input.restored !== undefined) {
      await store.dropVersion(pack, input.restored);
    }
    // A pack that cannot be read just now, or that the deployment does not serve, is in place
    // all the same: the answer names no commit, and the next request reads the directory.
    let mount: Mount | undefined;
    try {
      mount = await this.#renew(pack);
    } finally {
      // Whatever came of reading it, the directory holds another tree than before, and what
      // was asked of the pack until now was answered from what is remembered no more.
      this.#revision += 1;
    }
    if (mount !== undefined) {
      await store.noteCommit(pack, manifest.id, mount.commit);
    }
    const pruned = await store.prune(pack, config.keep).catch((error: unknown) => {
      logger.warn({ err: error, address: packAddress(pack) }, "kept versions could not be pruned");
      return 0;
    });
    const changes = packChanges(before?.files, files);
    const outcome = input.action === "publish" ? "published" : "restored";
    await this.#record(pack, by, clientAddress, {
      action: input.action,
      outcome,
      commitBefore,
      commitAfter: mount?.commit,
      version: manifest.id,
      files: files.length,
      bytes: input.bytes,
      changes,
    });
    logger.info(
      {
        address: packAddress(pack),
        action: input.action,
        commit: mount?.commit,
        commitBefore,
        version: manifest.id,
        files: files.length,
        bytes: input.bytes,
        pruned,
        by: by.kind === "operator" ? "operator" : by.id,
      },
      "a pack was put in place",
    );
    return { status: "done", body: answered(outcome, mount?.commit, manifest.id, changes) };
  }

  /** Withdraws the pack: its tree leaves the directory, and the server forgets it at once. */
  async withdraw(
    pack: PackName,
    by: Publisher,
    clientAddress: string | undefined,
  ): Promise<WithdrawOutcome> {
    return this.#alone(pack, async (): Promise<WithdrawOutcome> => {
      const { store, mounts, host, logger } = this.#options;
      const current = await this.#current(pack);
      if (current === undefined) {
        return { status: "not_found" };
      }
      const commit = await this.#lastCommit(pack);
      const manifest: PackManifest = { ...current, commit: commit ?? current.commit };
      try {
        await this.#locked(pack, async () => {
          await store.withdraw(pack, manifest);
          host.forget({ owner: pack.owner, repo: pack.name });
        });
      } catch (error) {
        if (error instanceof PackStoreError && error.code === "busy") {
          return { status: "busy", retryAfterSeconds: BUSY_RETRY_SECONDS };
        }
        throw error;
      }
      // The directory holds the pack no more: its names are read again by whoever lists them.
      this.#revision += 1;
      await mounts.withdrawLocal({ owner: pack.owner, repo: pack.name });
      this.#options.onWithdrawn?.();
      await this.#record(pack, by, clientAddress, {
        action: "withdraw",
        outcome: "withdrawn",
        commitBefore: manifest.commit ?? undefined,
        version: manifest.id,
        files: manifest.files.length,
        bytes: manifest.bytes,
      });
      logger.info(
        {
          address: packAddress(pack),
          commit: manifest.commit,
          version: manifest.id,
          by: by.kind === "operator" ? "operator" : by.id,
        },
        "a pack was withdrawn",
      );
      return {
        status: "done",
        body: {
          address: packAddress(pack),
          outcome: "withdrawn",
          commit: manifest.commit,
          version: manifest.id,
          files: manifest.files.length,
          bytes: manifest.bytes,
        },
      };
    });
  }

  /** The pack as its publisher sees it; nothing where the directory holds none and keeps none. */
  async describe(pack: PackName): Promise<RestPack | undefined> {
    const { store } = this.#options;
    const inPlace = await store.inPlace(pack);
    const versions = await store.versions(pack);
    if (inPlace === undefined && versions.length === 0) {
      return undefined;
    }
    const commit = inPlace === undefined ? undefined : await this.#lastCommit(pack);
    const shown = versionOf(
      await publishersShown(this.#options.database, [
        inPlace?.manifest?.publishedBy ?? null,
        ...versions.map((kept) => kept.publishedBy),
      ]),
    );
    return {
      address: packAddress(pack),
      commit: commit ?? null,
      published:
        inPlace?.manifest === undefined || inPlace.manifest.publishedAt === null
          ? null
          : shown({ ...inPlace.manifest, commit: commit ?? inPlace.manifest.commit }),
      versions: versions.map(shown),
      index: `${REST_ROUTES.mounts}${packAddress(pack)}`,
    };
  }

  /** The files of the tree in place, for its archive; nothing where the directory holds no such pack. */
  async files(pack: PackName): Promise<PackedFile[] | undefined> {
    const inPlace = await this.#options.store.inPlace(pack);
    if (inPlace === undefined) {
      return undefined;
    }
    return this.#locked(pack, async () => (await listPackedFiles(inPlace.directory)).files);
  }
}
