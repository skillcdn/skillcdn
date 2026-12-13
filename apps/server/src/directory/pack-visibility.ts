import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import type { Clock } from "@skillcdn/core";
import {
  type Database,
  listLocalRepositories,
  listPackVisibility,
  type PackVisibilityValue,
  setLocalRepositoriesVisibility,
  setPackVisibility,
} from "@skillcdn/db";
import type { Logger } from "../logger.js";

// Who reads a pack of the deployment's own directory (ADR-0180). A pack is public, read by
// everyone who reaches the deployment, or private, read by an administrator, by a member a
// grant covers it for, by a pack token that reaches it and by the operator at the admin API.
// Which it is comes from its own setting, else its owner's, else the installation's default,
// which is `PACKS_ACCESS`. The settings are read on every request that needs them, whole and in
// one statement, so that a change holds from the next request on in every process; and where
// they cannot be read, every pack is private.

/** Who reads a pack: everyone, or only those given it. */
export type PackVisibilityKind = PackVisibilityValue;

/** A pack as the directory names it. */
export interface PackOfDirectory {
  readonly owner: string;
  readonly name: string;
}

/** Where a pack's visibility comes from: its own setting, its owner's, or the installation's default. */
export type VisibilitySource = "pack" | "owner" | "installation";

/** What a pack's visibility is made of, as the operator and an administrator are shown it. */
export interface PackVisibilityFacts {
  /** The pack's own setting; null where it has none. */
  readonly own: PackVisibilityKind | null;
  /** Its owner's setting; null where the owner has none. */
  readonly owner: PackVisibilityKind | null;
  /** What the pack is, from the first of them there is, else the installation's default. */
  readonly effective: PackVisibilityKind;
  readonly from: VisibilitySource;
}

/** The settings as one request reads them: what decides every pack it looks at. */
export interface PackVisibilityView {
  /** Who reads the pack now. */
  effective(pack: PackOfDirectory): PackVisibilityKind;
  /** What the pack's visibility is made of. */
  facts(pack: PackOfDirectory): PackVisibilityFacts;
  /** The owners that have a setting of their own, with it, by owner. */
  readonly owners: readonly { readonly owner: string; readonly visibility: PackVisibilityKind }[];
  /** The installation's default, which a pack takes where neither it nor its owner has a setting. */
  readonly fallback: PackVisibilityKind;
  /**
   * Whether a pack may be private here, whether or not the directory holds one: the default is
   * private, or a setting is. What it says is the installation's configuration, never a pack.
   */
  readonly restricted: boolean;
  /** Changes whenever a setting does: what is kept under it is kept for these settings alone. */
  readonly revision: string;
}

export interface PackVisibilityOptions {
  readonly database: Database;
  readonly clock: Clock;
  readonly logger: Logger;
  /** The installation's default: `public` where `PACKS_ACCESS` is, `private` where it is `token`. */
  readonly fallback: PackVisibilityKind;
}

/** What a setting is kept under: an owner's has no name. */
const keyOf = (owner: string, name: string | null): string => `${owner}/${name ?? ""}`;

/** The view of settings that could not be read: every pack is private, and nothing is kept. */
function closedView(fallback: PackVisibilityKind): PackVisibilityView {
  return {
    effective: () => "private",
    facts: () => ({ own: null, owner: null, effective: "private", from: "installation" }),
    owners: [],
    fallback,
    restricted: true,
    revision: "closed",
  };
}

/** The view of the settings there are, over the installation's default. */
export function viewOf(
  settings: readonly {
    readonly owner: string;
    readonly name: string | null;
    readonly visibility: PackVisibilityKind;
  }[],
  fallback: PackVisibilityKind,
): PackVisibilityView {
  const byKey = new Map(settings.map((row) => [keyOf(row.owner, row.name), row.visibility]));
  const facts = (pack: PackOfDirectory): PackVisibilityFacts => {
    const own = byKey.get(keyOf(pack.owner, pack.name)) ?? null;
    const owner = byKey.get(keyOf(pack.owner, null)) ?? null;
    return own !== null
      ? { own, owner, effective: own, from: "pack" }
      : owner !== null
        ? { own, owner, effective: owner, from: "owner" }
        : { own, owner, effective: fallback, from: "installation" };
  };
  return {
    effective: (pack) => facts(pack).effective,
    facts,
    owners: settings
      .filter((row) => row.name === null)
      .map((row) => ({ owner: row.owner, visibility: row.visibility })),
    fallback,
    restricted: fallback === "private" || settings.some((row) => row.visibility === "private"),
    revision: createHash("sha256")
      .update(
        [
          fallback,
          ...settings.map((row) => `${keyOf(row.owner, row.name)}=${row.visibility}`),
        ].join("\n"),
      )
      .digest("base64url")
      .slice(0, 22),
  };
}

export class PackVisibility {
  readonly #options: PackVisibilityOptions;
  /** What one request read of the settings: read once for it, and for no other request. */
  readonly #requests = new AsyncLocalStorage<{ view?: Promise<PackVisibilityView> | undefined }>();

  constructor(options: PackVisibilityOptions) {
    this.#options = options;
  }

  /**
   * Runs the work of one request, which then reads the settings once however many packs it
   * decides: every request reads them anew, and none reads what another read.
   */
  run<T>(work: () => T): T {
    return this.#requests.run({}, work);
  }

  /** The installation's default. */
  get fallback(): PackVisibilityKind {
    return this.#options.fallback;
  }

  /**
   * The settings as they are now, read in one statement. Where they cannot be read, a view in
   * which every pack is private: no answer is no, as everywhere a permission is asked.
   */
  view(): Promise<PackVisibilityView> {
    const request = this.#requests.getStore();
    if (request === undefined) {
      return this.#read();
    }
    request.view ??= this.#read();
    return request.view;
  }

  async #read(): Promise<PackVisibilityView> {
    const { database, logger, fallback } = this.#options;
    try {
      return viewOf(await listPackVisibility(database), fallback);
    } catch (error) {
      logger.warn({ err: error }, "who reads the packs could not be read: every pack is private");
      return closedView(fallback);
    }
  }

  /** Who reads one pack now; private where the settings cannot be read. */
  async of(pack: PackOfDirectory): Promise<PackVisibilityKind> {
    return (await this.view()).effective(pack);
  }

  /**
   * Sets who reads one pack (`name`) or every pack of an owner, or removes the setting (`null`),
   * and writes down the packs the deployment resolved as they now are, so that what is listed
   * and searched from the database, and what the worker embeds, follows at once.
   */
  async set(
    scope: { readonly owner: string; readonly name: string | null },
    visibility: PackVisibilityKind | null,
  ): Promise<void> {
    const { database, clock } = this.#options;
    await setPackVisibility(database, scope, visibility, clock.now());
    // What this request read before the change is of the settings before it.
    const request = this.#requests.getStore();
    if (request !== undefined) {
      request.view = undefined;
    }
    await this.#writeDown(scope.owner);
  }

  /**
   * Writes down every pack the deployment resolved as its settings say now: at start, so that a
   * default changed since the last run holds for what was written down under the one before.
   */
  async reconcile(): Promise<void> {
    await this.#writeDown(undefined);
  }

  async #writeDown(owner: string | undefined): Promise<void> {
    const { database, clock, fallback } = this.#options;
    const view = viewOf(await listPackVisibility(database), fallback);
    const rows = await listLocalRepositories(database, owner);
    const now = clock.now();
    for (const kind of ["private", "public"] as const) {
      await setLocalRepositoriesVisibility(
        database,
        rows.filter((row) => view.effective(row) === kind),
        kind,
        now,
      );
    }
  }
}
