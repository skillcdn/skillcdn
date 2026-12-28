import {
  type LexemeFrequencies,
  type LicensedEntry,
  type LicenseFact,
  type LicenseKind,
  type RepoFileKind,
  SEARCH_WEIGHTS,
  type SkillFrontMatter,
  serializeSearchQuery,
} from "@skillcdn/core";
import { and, eq, inArray, type SQL, sql } from "drizzle-orm";
import { type Database, drizzleOf } from "../client.js";
import { indexEntries } from "../schema.js";
import type { SnapshotScope } from "./snapshots.js";

export interface EntryRecord {
  readonly searchable: boolean;
  readonly path: string;
  readonly kind: RepoFileKind;
  readonly size: number;
  readonly blobSha: string;
  readonly skillDir: string | null;
  readonly name: string | null;
  readonly title: string | null;
  readonly description: string | null;
  readonly frontMatter: SkillFrontMatter | null;
  /** SHA-256 of the served bytes, in hex; null when they are not stored. */
  readonly digest: string | null;
  readonly servedSize: number | null;
  /** True for a skill the MCP skills extension lists. */
  readonly listed: boolean;
  /** For a skill: what its license allows (ADR-0026); null for every other file. */
  readonly licenseKind: LicenseKind | null;
}

export const entryColumns = {
  searchable: sql<boolean>`${indexEntries.search} is not null`,
  path: indexEntries.path,
  kind: indexEntries.kind,
  size: indexEntries.size,
  blobSha: indexEntries.blobSha,
  skillDir: indexEntries.skillDir,
  name: indexEntries.name,
  title: indexEntries.title,
  description: indexEntries.description,
  frontMatter: indexEntries.frontMatter,
  digest: indexEntries.digest,
  servedSize: indexEntries.servedSize,
  listed: indexEntries.listed,
  licenseKind: indexEntries.licenseKind,
};

export function inSnapshot(scope: SnapshotScope): SQL | undefined {
  return and(
    eq(indexEntries.snapshotId, scope.snapshotId),
    eq(indexEntries.accountId, scope.accountId),
  );
}

/** Restricts to the mounted directory. `starts_with` takes the prefix literally: no wildcards. */
export function underPath(column: typeof indexEntries.path, mountPath: string): SQL | undefined {
  return mountPath.length === 0 ? undefined : sql`starts_with(${column}, ${`${mountPath}/`})`;
}

/** Byte order, so that results come back in the same order whatever the database's collation. */
export const BY_PATH = sql`${indexEntries.path} collate "C"`;

/** Files a repository manifest leaves out are known to the index and served by nothing. */
export const VISIBLE = eq(indexEntries.visible, true);

/**
 * Documents and skills that are searchable: everything `find` can return. Written as the index
 * of the findable entries states it (`index_entries_findable_idx`), without a parameter, so that
 * a statement that asks for them reads that index and not every file of a snapshot.
 */
export const FINDABLE = sql`${indexEntries.visible} and ${indexEntries.search} is not null`;

/**
 * The weights `ts_rank` is given, `{D, C, B, A}`: `SEARCH_WEIGHTS` of @skillcdn/core, in the order
 * the server takes them. The literal is made of the package's own constants, never of an input.
 */
const TS_RANK_WEIGHTS = sql.raw(
  `'{${SEARCH_WEIGHTS.D}, ${SEARCH_WEIGHTS.C}, ${SEARCH_WEIGHTS.B}, ${SEARCH_WEIGHTS.A}}'`,
);

/**
 * The rank of an entry's vector for the query: `ts_rank` over the whole query where every lexeme
 * weighs the same, else the weighed mean of `ts_rank` over each lexeme alone (ADR-0069), which
 * is what `rankSearchVector` of @skillcdn/core computes with the same weights: `ts_rank` averages
 * over the lexemes of a query and divides by the logarithm of the length once, so the weighed
 * mean of the lexemes' ranks is the rank of the weighed query. `vector` is what is ranked: the
 * stored vector unless a statement hands in one it has unpacked already.
 */
export function rankOf(
  lexemes: readonly string[],
  weights: readonly number[] | undefined,
  vector: SQL = sql`${indexEntries.search}`,
): SQL {
  const whole = sql`ts_rank(${TS_RANK_WEIGHTS}, ${vector}, ${serializeSearchQuery(lexemes)}::tsquery, 1)`;
  if (weights === undefined || weights.every((weight) => weight === weights[0])) {
    return whole;
  }
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (!(total > 0)) {
    return whole;
  }
  const terms = sql.join(
    lexemes.map(
      (lexeme, at) =>
        sql`${weights[at] ?? 1}::float8 * ts_rank(${TS_RANK_WEIGHTS}, ${vector}, ${serializeSearchQuery([lexeme])}::tsquery, 1)`,
    ),
    sql` + `,
  );
  return sql`((${terms}) / ${total}::float8)`;
}

/**
 * Full-text search inside a mount, by the lexemes of a query as `queryLexemes` of @skillcdn/core
 * read it with the pack's word rules (ADR-0063). An entry matches when its stored vector holds
 * any of them; `ts_rank` decides the order, as `rankSearchVector` computes it in memory, each
 * lexeme weighing what `weights` says of it (ADR-0069), a skill ranked as a document is: what a
 * skill counts for over one is said once, where the results are put in one order (ADR-0095).
 * Returns nothing for no lexemes (a query of stop words or punctuation alone): the caller decides
 * what to show instead.
 */
export async function searchEntries(
  database: Database,
  scope: SnapshotScope,
  mountPath: string,
  lexemes: readonly string[],
  limit?: number,
  weights?: readonly number[],
): Promise<EntryRecord[]> {
  if (lexemes.length === 0) {
    return [];
  }
  // The query in the text form of a tsquery, every lexeme quoted: the server parses it once.
  const tsquery = sql`${serializeSearchQuery(lexemes)}::tsquery`;
  const rank = rankOf(lexemes, weights);
  const queryRows = drizzleOf(database)
    .select(entryColumns)
    .from(indexEntries)
    .where(
      and(
        inSnapshot(scope),
        underPath(indexEntries.path, mountPath),
        VISIBLE,
        sql`${indexEntries.search} @@ ${tsquery}`,
      ),
    )
    .orderBy(sql`${rank} desc`, BY_PATH);
  return limit === undefined ? queryRows : queryRows.limit(limit);
}

/**
 * How many findable entries there are under `mountPath`, and how many of them hold each lexeme
 * (ADR-0069): what a query's words are weighed by, counted in one pass over the mount's entries,
 * as the memory index counts them.
 */
export async function countLexemes(
  database: Database,
  scope: SnapshotScope,
  mountPath: string,
  lexemes: readonly string[],
): Promise<LexemeFrequencies> {
  const findable = and(inSnapshot(scope), underPath(indexEntries.path, mountPath), FINDABLE);
  if (lexemes.length === 0) {
    const [row] = await drizzleOf(database)
      .select({ total: sql<number>`count(*)::int` })
      .from(indexEntries)
      .where(findable);
    return { total: row?.total ?? 0, counts: [] };
  }
  const counted = sql.join(
    lexemes.map(
      (lexeme) =>
        sql`(count(*) filter (where ${indexEntries.search} @@ ${serializeSearchQuery([lexeme])}::tsquery))::int`,
    ),
    sql`, `,
  );
  const [row] = await drizzleOf(database)
    .select({ total: sql<number>`count(*)::int`, counts: sql<number[]>`array[${counted}]::int[]` })
    .from(indexEntries)
    .where(findable);
  return { total: row?.total ?? 0, counts: row?.counts ?? lexemes.map(() => 0) };
}

/** The bounded index's served tree, shared by browsing, reference resolution and rule ancestry. */
export async function servedEntries(
  database: Database,
  scope: SnapshotScope,
): Promise<EntryRecord[]> {
  return drizzleOf(database)
    .select(entryColumns)
    .from(indexEntries)
    .where(and(inSnapshot(scope), VISIBLE))
    .orderBy(BY_PATH);
}

/**
 * What a snapshot's index says about licenses below the repository's own (ADR-0026): its skills,
 * each with its directory and the license the index resolved for it, and its manifests, each with
 * its `license` field. It is what `licenseOfPath` of `core` reads to say which license a path
 * stands under, for a caller that reads no more of the served tree than that.
 */
export async function licensedEntries(
  database: Database,
  scope: SnapshotScope,
): Promise<LicensedEntry[]> {
  const rows = await drizzleOf(database)
    .select({
      path: indexEntries.path,
      kind: indexEntries.kind,
      skillDir: indexEntries.skillDir,
      license: sql<string | null>`${indexEntries.frontMatter}->>'license'`,
      licenseFact: sql<LicenseFact | null>`${indexEntries.frontMatter}->'licenseFact'`,
    })
    .from(indexEntries)
    .where(and(inSnapshot(scope), inArray(indexEntries.kind, ["skill", "manifest"]), VISIBLE))
    .orderBy(BY_PATH);
  return rows.map((row) => ({
    path: row.path,
    kind: row.kind,
    skillDir: row.skillDir ?? undefined,
    license: row.license ?? undefined,
    licenseFact: row.licenseFact ?? undefined,
  }));
}
