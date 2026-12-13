import { and, desc, eq, inArray, lt, or } from "drizzle-orm";
import { type Database, drizzleOf } from "../client.js";
import { type PublicationChanges, publications } from "../schema.js";

// The record of what was published to the deployment's directory of packs (ADR-0173). Rows are
// added by the routes that publish, read by the admin API, and deleted past their time by the
// janitor; no function here changes one.

export type PublicationAction = "publish" | "restore" | "withdraw";
export type PublicationOutcome = "published" | "unchanged" | "restored" | "withdrawn" | "refused";

export interface PublicationInput {
  /** The pack, as `owner/name` in the spelling of an address. */
  readonly pack: string;
  readonly action: PublicationAction;
  readonly outcome: PublicationOutcome;
  /** Why it was refused: the code of the answer. */
  readonly reason?: string | undefined;
  /**
   * Who did it: a token or an administrator's account, by its id and the label it has now (a
   * token's label, an account's email); the operator when left out.
   */
  readonly by?: PublicationActor | undefined;
  readonly clientAddress?: string | undefined;
  readonly commitBefore?: string | undefined;
  readonly commitAfter?: string | undefined;
  readonly version?: string | undefined;
  readonly files?: number | undefined;
  readonly bytes?: number | undefined;
  readonly diagnostics?: number | undefined;
  readonly changes?: PublicationChanges | undefined;
  readonly now: Date;
}

/** A token or an administrator's account, as a row of the record names it. */
export interface PublicationActor {
  readonly kind: "token" | "account";
  readonly id: string;
  readonly label: string;
}

export interface PublicationRecord {
  readonly id: string;
  readonly pack: string;
  readonly action: PublicationAction;
  readonly outcome: PublicationOutcome;
  readonly reason: string | null;
  readonly actor: "operator" | "token" | "account";
  readonly tokenId: string | null;
  readonly tokenLabel: string | null;
  readonly accountId: string | null;
  readonly accountLabel: string | null;
  readonly clientAddress: string | null;
  readonly commitBefore: string | null;
  readonly commitAfter: string | null;
  readonly version: string | null;
  readonly files: number | null;
  readonly bytes: number | null;
  readonly diagnostics: number;
  readonly changes: PublicationChanges | null;
  readonly createdAt: Date;
}

const columns = {
  id: publications.id,
  pack: publications.pack,
  action: publications.action,
  outcome: publications.outcome,
  reason: publications.reason,
  actor: publications.actor,
  tokenId: publications.tokenId,
  tokenLabel: publications.tokenLabel,
  accountId: publications.accountId,
  accountLabel: publications.accountLabel,
  clientAddress: publications.clientAddress,
  commitBefore: publications.commitBefore,
  commitAfter: publications.commitAfter,
  version: publications.version,
  files: publications.files,
  bytes: publications.bytes,
  diagnostics: publications.diagnostics,
  changes: publications.changes,
  createdAt: publications.createdAt,
};

/** Adds a row to the record. */
export async function recordPublication(
  database: Database,
  input: PublicationInput,
): Promise<PublicationRecord> {
  const [row] = await drizzleOf(database)
    .insert(publications)
    .values({
      pack: input.pack,
      action: input.action,
      outcome: input.outcome,
      reason: input.reason ?? null,
      actor: input.by?.kind ?? "operator",
      tokenId: input.by?.kind === "token" ? input.by.id : null,
      tokenLabel: input.by?.kind === "token" ? input.by.label : null,
      accountId: input.by?.kind === "account" ? input.by.id : null,
      accountLabel: input.by?.kind === "account" ? input.by.label : null,
      clientAddress: input.clientAddress ?? null,
      commitBefore: input.commitBefore ?? null,
      commitAfter: input.commitAfter ?? null,
      version: input.version ?? null,
      files: input.files ?? null,
      bytes: input.bytes ?? null,
      diagnostics: input.diagnostics ?? 0,
      changes: input.changes ?? null,
      createdAt: input.now,
    })
    .returning(columns);
  if (row === undefined) {
    throw new Error("publication insert returned no row");
  }
  return row;
}

/** Where a page of the record ends: the row after which the next page begins. */
export interface PublicationCursor {
  readonly createdAt: Date;
  readonly id: string;
}

/**
 * The record, newest first, at most `limit` rows: of one pack when `pack` is given, and after
 * the row `before` names when a page before this one ended there.
 */
export async function listPublications(
  database: Database,
  options: {
    readonly pack?: string | undefined;
    readonly before?: PublicationCursor | undefined;
    readonly limit: number;
  },
): Promise<PublicationRecord[]> {
  const { pack, before } = options;
  return drizzleOf(database)
    .select(columns)
    .from(publications)
    .where(
      and(
        pack === undefined ? undefined : eq(publications.pack, pack),
        before === undefined
          ? undefined
          : or(
              lt(publications.createdAt, before.createdAt),
              and(eq(publications.createdAt, before.createdAt), lt(publications.id, before.id)),
            ),
      ),
    )
    .orderBy(desc(publications.createdAt), desc(publications.id))
    .limit(options.limit);
}

/** The last row of the record of each of these packs that has one, by pack. */
export async function lastPublications(
  database: Database,
  packs: readonly string[],
): Promise<Map<string, PublicationRecord>> {
  if (packs.length === 0) {
    return new Map();
  }
  const rows = await drizzleOf(database)
    .selectDistinctOn([publications.pack], columns)
    .from(publications)
    .where(inArray(publications.pack, [...packs]))
    .orderBy(publications.pack, desc(publications.createdAt), desc(publications.id));
  return new Map(rows.map((row) => [row.pack, row]));
}

/** Removes the rows made before `before`: what the configured time no longer keeps. */
export async function deletePublicationsBefore(database: Database, before: Date): Promise<number> {
  const rows = await drizzleOf(database)
    .delete(publications)
    .where(lt(publications.createdAt, before))
    .returning({ id: publications.id });
  return rows.length;
}
