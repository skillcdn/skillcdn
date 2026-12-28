import type {
  LegalTexts,
  LicenseFact,
  ShowcaseTexts,
  SkillFrontMatter,
  SnapshotDiagnostic,
} from "@skillcdn/core";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// One file on purpose: drizzle-kit reads it directly. The data model is documented in README.md.

const tsvector = customType<{ data: string }>({
  dataType: () => "tsvector",
});
const bytea = customType<{ data: Uint8Array; driverData: Buffer }>({
  dataType: () => "bytea",
  toDriver: (value) => Buffer.from(value.buffer, value.byteOffset, value.byteLength),
  fromDriver: (value) => new Uint8Array(value.buffer, value.byteOffset, value.byteLength),
});

/**
 * A vector of the `vector` extension, in its text form on the wire. The column names no
 * dimensions, since the vectors of every model share it; the row says its own.
 */
const vector = customType<{ data: Float32Array; driverData: string }>({
  dataType: () => "vector",
  toDriver: (value) => `[${Array.from(value).join(",")}]`,
  fromDriver: (value) => Float32Array.from(value.slice(1, -1).split(","), Number),
});

/**
 * A vector at half precision, two bytes a number, of the same extension from its 0.7.0 on: what
 * is compared to pick and never to rank is kept so, at half the size.
 */
const halfvec = customType<{ data: Float32Array; driverData: string }>({
  dataType: () => "halfvec",
  toDriver: (value) => `[${Array.from(value).join(",")}]`,
  fromDriver: (value) => Float32Array.from(value.slice(1, -1).split(","), Number),
});

const id = () => uuid().primaryKey().default(sql`uuidv7()`);
const instant = () => timestamp({ withTimezone: true, mode: "date" });
const createdAt = () => instant().notNull().defaultNow();

/** The tenant unit: an organization or a user on a git host. */
export const accounts = pgTable(
  "accounts",
  {
    id: id(),
    host: text().notNull(),
    hostAccountId: text().notNull(),
    login: text().notNull(),
    kind: text({ enum: ["organization", "user"] }).notNull(),
    createdAt: createdAt(),
    updatedAt: instant().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("accounts_host_account_key").on(table.host, table.hostAccountId),
    check("accounts_kind_check", sql`${table.kind} in ('organization', 'user')`),
  ],
);

/** A repository, identified by the host's immutable id so renames and transfers keep their index. */
export const repos = pgTable(
  "repos",
  {
    id: id(),
    accountId: uuid()
      .notNull()
      .references(() => accounts.id),
    host: text().notNull(),
    hostRepoId: text().notNull(),
    name: text().notNull(),
    defaultBranch: text().notNull(),
    /** The host's description of the repository, when it has one. */
    description: text(),
    /**
     * What the host reported, or `withdrawn`: public until the host stopped showing it to
     * everyone, gone or private since, and nobody who can see it has said which (ADR-0154).
     */
    visibility: text({ enum: ["public", "private", "withdrawn"] }).notNull(),
    createdAt: createdAt(),
    /** When the newest answer of the host written down here was asked. */
    updatedAt: instant().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("repos_host_repo_key").on(table.host, table.hostRepoId),
    index("repos_account_idx").on(table.accountId),
    check("repos_visibility_check", sql`${table.visibility} in ('public', 'private', 'withdrawn')`),
  ],
);

/**
 * `owner/name` as written in an address (in lower case on a git host; on `local` as the pack's
 * folders spell it, ADR-0198) to the repository it currently names.
 * A lookup index, not tenant data: it is read before the account is known.
 */
export const repoAliases = pgTable(
  "repo_aliases",
  {
    id: id(),
    host: text().notNull(),
    owner: text().notNull(),
    name: text().notNull(),
    repoId: uuid()
      .notNull()
      .references(() => repos.id, { onDelete: "cascade" }),
    /** When the host last confirmed that the alias names this repository. */
    checkedAt: instant().notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("repo_aliases_name_key").on(table.host, table.owner, table.name),
    index("repo_aliases_repo_idx").on(table.repoId),
  ],
);

/**
 * `owner/name` spellings the git host showed nobody in particular a repository under, the last
 * time a request without a credential asked: nothing by that name, or nothing public. Kept so
 * that every process stops asking the host about the name for a while. A lookup index like
 * `repo_aliases`, not tenant data: a name here belongs to no account. Only requests from nobody
 * in particular write it, so a row says the same about a private repository as about a name
 * that is nothing at all.
 */
export const missingRepos = pgTable(
  "missing_repos",
  {
    id: id(),
    host: text().notNull(),
    owner: text().notNull(),
    name: text().notNull(),
    /** When the host last showed the public nothing under the name. */
    checkedAt: instant().notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("missing_repos_name_key").on(table.host, table.owner, table.name),
    index("missing_repos_checked_idx").on(table.checkedAt),
  ],
);

/** Cache of moving refs. The empty ref is the default branch. */
export const repoRefs = pgTable(
  "repo_refs",
  {
    id: id(),
    accountId: uuid()
      .notNull()
      .references(() => accounts.id),
    repoId: uuid()
      .notNull()
      .references(() => repos.id, { onDelete: "cascade" }),
    ref: text().notNull(),
    commitSha: text().notNull(),
    /**
     * The commit the ref was at before `commit_sha`, when that commit has an index: what answers
     * while the index of `commit_sha` is not ready (ADR-0068). Null until the ref moves away from
     * an indexed commit.
     */
    previousCommitSha: text(),
    checkedAt: instant().notNull(),
    /**
     * When the git host last announced that refs of the repository moved, while nobody has asked
     * it where this one points since (ADR-0085); null otherwise. An event establishes nothing
     * (ADR-0038): the note says where the worker looks, and ends when the host is asked.
     */
    announcedAt: instant(),
    createdAt: createdAt(),
  },
  (table) => [uniqueIndex("repo_refs_repo_ref_key").on(table.repoId, table.ref)],
);

/**
 * A ref name, or a pinned commit under the key `repo_refs` gives it, that the git host said is
 * nothing of the repository's own the last time it was asked (ADR-0155): kept so that every
 * process stops asking the host about it for a while. How long is the caller's rule; the host
 * announcing that the repository's refs moved ends it.
 */
export const missingRefs = pgTable(
  "missing_refs",
  {
    id: id(),
    accountId: uuid()
      .notNull()
      .references(() => accounts.id),
    repoId: uuid()
      .notNull()
      .references(() => repos.id, { onDelete: "cascade" }),
    ref: text().notNull(),
    /** When the host was asked and answered nothing. */
    checkedAt: instant().notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("missing_refs_repo_ref_key").on(table.repoId, table.ref),
    index("missing_refs_checked_idx").on(table.checkedAt),
  ],
);

/** The index of one commit of one repository, and how far building it has come. */
export const snapshots = pgTable(
  "snapshots",
  {
    id: id(),
    accountId: uuid()
      .notNull()
      .references(() => accounts.id),
    repoId: uuid()
      .notNull()
      .references(() => repos.id, { onDelete: "cascade" }),
    commitSha: text().notNull(),
    status: text({ enum: ["pending", "indexing", "ready", "failed"] })
      .notNull()
      .default("pending"),
    attempts: integer().notNull().default(0),
    /** While indexing: after this instant another process may take over. */
    leaseExpiresAt: instant(),
    /**
     * While indexing: the claim that holds it. Renewing, writing, failing and releasing need it,
     * so a holder whose lease ran out cannot undo what its successor did.
     */
    leaseOwner: text(),
    /** After a failure that may pass with time: not before this instant. */
    retryAt: instant(),
    errorCode: text(),
    /**
     * After a failure no retry mends: the version of the reading rules it happened under. Such a
     * failure has no `retryAt`, and is tried again only under newer rules (ADR-0158).
     */
    failedIndexVersion: integer(),
    /** True when the repository was larger than the limits, so the index is partial. */
    truncated: boolean().notNull().default(false),
    fileCount: integer().notNull().default(0),
    indexedFileCount: integer().notNull().default(0),
    indexedBytes: bigint({ mode: "number" }).notNull().default(0),
    /** Skipped manifests and similar findings for the repository author. Capped by the writer. */
    diagnostics: jsonb().$type<SnapshotDiagnostic[]>().notNull().default([]),
    /**
     * The license that governs the repository outside its skills (ADR-0026): its license file,
     * else its root manifest's field. Null before the index is written.
     */
    license: jsonb().$type<LicenseFact>(),
    /**
     * The version of the reading rules the index was written with; 0 before it is written. An
     * index below the rules in force goes back to `pending` when it is next asked for.
     */
    indexVersion: integer().notNull().default(0),
    indexedAt: instant(),
    /**
     * When the index was last read, noted every ten minutes at most; before any read, when the row
     * was made and when its first index was written, which one written again under newer rules
     * leaves as it is: what keeps the index of a commit no ref points at (ADR-0086), and what says
     * which indexes stay where only so many are kept, or room is made for others (ADR-0199). The
     * column arrived with every row of the time at that instant, so that nothing read before the
     * note existed counts as unread.
     */
    readAt: instant().notNull().defaultNow(),
    createdAt: createdAt(),
    updatedAt: instant().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("snapshots_repo_commit_key").on(table.repoId, table.commitSha),
    index("snapshots_account_idx").on(table.accountId),
    check(
      "snapshots_status_check",
      sql`${table.status} in ('pending', 'indexing', 'ready', 'failed')`,
    ),
  ],
);

/** One file of a snapshot. Immutable: rows are inserted and deleted, never updated. */
export const indexEntries = pgTable(
  "index_entries",
  {
    id: id(),
    accountId: uuid()
      .notNull()
      .references(() => accounts.id),
    snapshotId: uuid()
      .notNull()
      .references(() => snapshots.id, { onDelete: "cascade" }),
    path: text().notNull(),
    kind: text({ enum: ["skill", "manifest", "markdown", "json", "other"] }).notNull(),
    size: integer().notNull(),
    blobSha: text().notNull(),
    /** The skill directory that owns the file; for a skill manifest, its own directory. */
    skillDir: text(),
    /** Skill name, or the name a repository manifest gives the repository. */
    name: text(),
    /** Document title. */
    title: text(),
    description: text(),
    frontMatter: jsonb().$type<SkillFrontMatter>(),
    /** Null for files that are listed but not searchable. */
    search: tsvector(),
    /**
     * False for a file the reading rules leave out, outside the skills and the document
     * directories: stored so that the tree is known, never listed, searched or read
     * (docs/specs/skill-repo.md).
     */
    visible: boolean().notNull().default(true),
    /**
     * SHA-256 of the bytes the file is served as, in hex, when they are stored: for a listed
     * skill's `SKILL.md` the assembled document, otherwise the body itself (ADR-0025).
     */
    digest: text(),
    /** The size of what is served, which differs from `size` for an assembled `SKILL.md`. */
    servedSize: integer(),
    /** True for a skill the MCP skills extension lists; the reason it is not is in `front_matter`. */
    listed: boolean().notNull().default(false),
    /**
     * For a skill: what its license allows (ADR-0026). A restrictive skill is described, not
     * served, unless the repository is verified, and the extension lists it only then.
     */
    licenseKind: text({ enum: ["permissive", "restrictive", "none"] }),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("index_entries_snapshot_path_key").on(table.snapshotId, table.path),
    index("index_entries_snapshot_kind_idx").on(table.snapshotId, table.kind),
    index("index_entries_snapshot_skill_dir_idx").on(table.snapshotId, table.skillDir),
    index("index_entries_search_idx").using("gin", table.search),
    // The findable entries alone, a few among the files of a snapshot: what a search across
    // every pack counts and compares is read through this, whatever else is kept (ADR-0090).
    index("index_entries_findable_idx")
      .on(table.snapshotId)
      .where(sql`${table.visible} and ${table.search} is not null`),
    // The entries by their body: whether any entry still names a body is then a lookup, where
    // it read every entry of every repository, when an index goes or a repository is purged
    // (ADR-0139). A body named by many entries is one key here.
    index("index_entries_blob_sha_idx").on(table.blobSha),
    index("index_entries_account_idx").on(table.accountId),
    check(
      "index_entries_kind_check",
      sql`${table.kind} in ('skill', 'manifest', 'markdown', 'json', 'other')`,
    ),
    check(
      "index_entries_license_kind_check",
      sql`${table.licenseKind} is null or ${table.licenseKind} in ('permissive', 'restrictive', 'none')`,
    ),
  ],
);

/**
 * A snapshot whose findable entries are copied to `hub_entries`, as its index was when they were
 * (ADR-0104): `indexed_at` is the snapshot's then, and a snapshot indexed since is not copied,
 * whoever wrote it. `entries` is how many were. Not tenant-scoped: it holds the snapshots the
 * search across packs covers, public all of them when copied, and is read only by that search,
 * which names the snapshots it searches.
 */
export const hubSnapshots = pgTable("hub_snapshots", {
  snapshotId: uuid()
    .primaryKey()
    .references(() => snapshots.id, { onDelete: "cascade" }),
  indexedAt: instant().notNull(),
  entries: integer().notNull(),
  createdAt: createdAt(),
});

/**
 * The findable entries of the snapshots the search across packs covers, each with its search
 * vector (ADR-0104): what the words of that search are counted and matched in, so that a word is
 * not looked up among the entries of every commit a deployment keeps. Copied from
 * `index_entries` with the row of `hub_snapshots` that says so, in one transaction, and dropped
 * with it. Not tenant-scoped, as `hub_snapshots` is not.
 */
export const hubEntries = pgTable(
  "hub_entries",
  {
    snapshotId: uuid()
      .notNull()
      .references(() => hubSnapshots.snapshotId, { onDelete: "cascade" }),
    path: text().notNull(),
    search: tsvector().notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ name: "hub_entries_pkey", columns: [table.snapshotId, table.path] }),
    // Written a snapshot at a time and read by every search: without the list of pending
    // entries, which every search would read through.
    index("hub_entries_search_idx").using("gin", table.search).with({ fastupdate: false }),
  ],
);

/**
 * How often something happened to a repository on one day (UTC): a counter per metric and
 * subject, added to and never rewritten. Nothing here identifies a client, and only a public
 * repository has rows: these numbers are meant to be shown.
 */
export const usageDaily = pgTable(
  "usage_daily",
  {
    id: id(),
    accountId: uuid()
      .notNull()
      .references(() => accounts.id),
    repoId: uuid()
      .notNull()
      .references(() => repos.id, { onDelete: "cascade" }),
    day: date({ mode: "string" }).notNull(),
    metric: text({
      enum: ["connection", "tool_call", "skill_load", "file_read", "client"],
    }).notNull(),
    /** What the metric is about: the tool name, the skill directory, the file path, or empty. */
    subject: text().notNull().default(""),
    count: bigint({ mode: "number" }).notNull().default(0),
    createdAt: createdAt(),
    updatedAt: instant().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("usage_daily_key").on(table.repoId, table.day, table.metric, table.subject),
    index("usage_daily_day_metric_idx").on(table.day, table.metric),
    index("usage_daily_account_idx").on(table.accountId),
    check(
      "usage_daily_metric_check",
      sql`${table.metric} in ('connection', 'tool_call', 'skill_load', 'file_read', 'client')`,
    ),
  ],
);

/**
 * How often something happened anywhere on the deployment on one day (UTC), whatever the
 * repository: a counter per metric and subject, added to and never rewritten. Nothing here names
 * a repository or a client, which is why repositories that are not public count here and
 * nowhere else. `client` is the number of distinct clients, `client_app` the number of distinct
 * clients per app name, both written when the day is folded.
 */
export const usageServiceDaily = pgTable(
  "usage_service_daily",
  {
    id: id(),
    day: date({ mode: "string" }).notNull(),
    metric: text({
      enum: ["connection", "tool_call", "skill_load", "file_read", "client", "client_app"],
    }).notNull(),
    /** What the metric is about: the tool name, the name of the client app, or empty. */
    subject: text().notNull().default(""),
    count: bigint({ mode: "number" }).notNull().default(0),
    createdAt: createdAt(),
    updatedAt: instant().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("usage_service_daily_key").on(table.day, table.metric, table.subject),
    check(
      "usage_service_daily_metric_check",
      sql`${table.metric} in ('connection', 'tool_call', 'skill_load', 'file_read', 'client', 'client_app')`,
    ),
  ],
);

/**
 * The distinct clients that used a repository on one day (UTC), while that day is being counted.
 * `client` is a keyed hash of the client's network address under the key of the day, which is
 * derived from the deployment's secret and stored nowhere (ADR-0027); it can be matched within the
 * day by whoever holds the secret and means nothing once the day is folded.
 * Rows and the key are deleted together when the day is folded into `usage_daily` as `client`.
 */
export const usageClients = pgTable(
  "usage_clients",
  {
    id: id(),
    accountId: uuid()
      .notNull()
      .references(() => accounts.id),
    repoId: uuid()
      .notNull()
      .references(() => repos.id, { onDelete: "cascade" }),
    day: date({ mode: "string" }).notNull(),
    client: text().notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("usage_clients_key").on(table.repoId, table.day, table.client),
    index("usage_clients_day_idx").on(table.day),
    index("usage_clients_account_idx").on(table.accountId),
  ],
);

/**
 * The distinct clients seen anywhere on the deployment on the day being counted, whatever the
 * repository: `client` is the same keyed hash as in `usage_clients`, and `app` the name the
 * client app gave itself, empty until it is known. Folded into `usage_service_daily` as `client`
 * and `client_app` when the day is over, and deleted.
 */
export const usageServiceClients = pgTable(
  "usage_service_clients",
  {
    id: id(),
    day: date({ mode: "string" }).notNull(),
    client: text().notNull(),
    app: text().notNull().default(""),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("usage_service_clients_key").on(table.day, table.client),
    index("usage_service_clients_day_idx").on(table.day),
  ],
);

/**
 * The operator's lists (ADR-0026): repositories it vouches for, addresses it features, and
 * repositories it does not serve. Operator data, not tenant data: written through the admin
 * API, read by every process.
 */
export const operatorRepositories = pgTable(
  "operator_repositories",
  {
    id: id(),
    kind: text({ enum: ["verified", "featured", "blocked"] }).notNull(),
    /** Canonical: `/gh/owner/repo`; a featured entry may carry a ref and a path. */
    address: text().notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("operator_repositories_kind_address_key").on(table.kind, table.address),
    check(
      "operator_repositories_kind_check",
      sql`${table.kind} in ('verified', 'featured', 'blocked')`,
    ),
  ],
);

/**
 * File bodies keyed by git blob hash: content-addressed, so the hash is the primary key and one
 * row serves every commit, ref and fork. Not tenant data; reads go through an index entry.
 */
export const blobs = pgTable("blobs", {
  sha: text().primaryKey(),
  /**
   * The body as the repository has it. Rows written before bytes were stored hold `content` only
   * and are read from it until they are written again.
   */
  bytes: bytea(),
  /** The body as text, for rows from before `bytes`; no longer written. */
  content: text(),
  size: integer().notNull(),
  createdAt: createdAt(),
});

/**
 * The vector of the meaning of one section of a file body (ADR-0064), keyed by what it was
 * computed from: the body's git blob hash, the model and its dimensions, the version of the
 * rules that cut the body into sections, and the section's place in that order. Content-addressed
 * like `blobs`, so one row serves every commit, ref and fork that holds the same bytes, and a
 * changed model is a new key. The heading path, offset and length beside the vector name the
 * section as a search result does. Not tenant data: a row is reached only through an index entry
 * the caller may see, joined on the blob hash, never by a hash from user input. The table exists
 * only where the `vector` extension does: its migration creates both or neither.
 */
export const sectionVectors = pgTable(
  "section_vectors",
  {
    blobSha: text().notNull(),
    /** The model's id, as the embedder names it. */
    model: text().notNull(),
    dimensions: integer().notNull(),
    /** `SECTIONING_VERSION` of @skillcdn/core when the sections were cut. */
    sectioningVersion: integer().notNull(),
    /**
     * The section's index in the order `sectionsOf` lists them, from 0; -1 (`HEAD_SECTION` of
     * @skillcdn/core) for the head of a skill, its name and description as one text
     * (ADR-0094), which names no passage: its heading is empty and its length 0.
     */
    section: integer().notNull(),
    /** The heading path, outermost first; empty for the text before the first heading. */
    heading: jsonb().$type<string[]>().notNull(),
    /** Where the section starts and how many characters it has, as `read_repo_file` counts. */
    offset: integer().notNull(),
    length: integer().notNull(),
    vector: vector().notNull(),
    /**
     * SHA-256, in hex, of the text the model was given for the section (ADR-0093): the same
     * text under the same model has the same vector whichever body it stands in, so a section
     * whose text has a vector is given that one and not embedded again. Null for a vector
     * written before the hash was kept, or brought in from elsewhere, which is then never
     * found by its text.
     */
    textHash: text(),
    createdAt: createdAt(),
  },
  (table) => [
    index("section_vectors_text_idx")
      .on(table.model, table.dimensions, table.textHash)
      .where(sql`${table.textHash} is not null`),
    primaryKey({
      name: "section_vectors_pkey",
      columns: [
        table.blobSha,
        table.model,
        table.dimensions,
        table.sectioningVersion,
        table.section,
      ],
    }),
    check(
      "section_vectors_dimensions_check",
      sql`vector_dims(${table.vector}) = ${table.dimensions}`,
    ),
  ],
);

/**
 * The vector of a part of a file body, the mean of the vectors of its sections (ADR-0092): what
 * a search across the packs compares first, to pick the parts whose sections it then compares.
 * A part is a run of consecutive sections, `PART_SECTIONS` of them, and `part` its place in the
 * body, so that a long document is found by the part that says a thing and not by the mean of
 * everything it says. Made in the database from the rows of `section_vectors` under the same
 * key and never by a model: whatever writes or replaces section vectors has these made from
 * them again. Kept at half precision and in the row (`STORAGE MAIN`, set by the migration), not
 * beside it as a section's vector is: every part is read by every search across the packs, and
 * read so it costs a third. Content-addressed and reached as `section_vectors` is, and present
 * only where that table is and the extension has the half-precision type.
 */
export const partVectors = pgTable(
  "part_vectors",
  {
    blobSha: text().notNull(),
    model: text().notNull(),
    dimensions: integer().notNull(),
    sectioningVersion: integer().notNull(),
    /**
     * The part's place in the body, from 0: the sections from `part * PART_SECTIONS` on; -1
     * (`HEAD_PART`) for the head of a skill, a part of its own (ADR-0094).
     */
    part: integer().notNull(),
    /** How many sections the vector is the mean of. */
    sections: integer().notNull(),
    vector: halfvec().notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({
      name: "part_vectors_pkey",
      columns: [table.blobSha, table.model, table.dimensions, table.sectioningVersion, table.part],
    }),
    check("part_vectors_dimensions_check", sql`vector_dims(${table.vector}) = ${table.dimensions}`),
  ],
);

/**
 * The vector of a section at half precision and inside its row (`STORAGE MAIN`, set by the
 * migration): what a search across the packs compares the sections of the parts it picked by
 * (ADR-0103). A section's vector is kept beside its row, and a search that read the sections of
 * two hundred parts read that many vectors from wherever they lay; read from here, they are a
 * few pages a part, in the order they were written. Made in the database from the rows of
 * `section_vectors` under the same key, with the vectors of the parts and dropped with them, and
 * keyed and reached as `section_vectors` is. Present only where `part_vectors` is.
 */
export const sectionHalves = pgTable(
  "section_halves",
  {
    blobSha: text().notNull(),
    model: text().notNull(),
    dimensions: integer().notNull(),
    sectioningVersion: integer().notNull(),
    section: integer().notNull(),
    vector: halfvec().notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({
      name: "section_halves_pkey",
      columns: [
        table.blobSha,
        table.model,
        table.dimensions,
        table.sectioningVersion,
        table.section,
      ],
    }),
    check(
      "section_halves_dimensions_check",
      sql`vector_dims(${table.vector}) = ${table.dimensions}`,
    ),
  ],
);

/**
 * A body some of whose sections have vectors under a key and the rest none yet (ADR-0107). When
 * a commit is indexed, the sections of a changed file whose texts have vectors already are given
 * them at once, so that the file is searched by the meaning of what it still says before the
 * worker reaches it. Whatever asks what is left to embed reads such a body as not embedded, and
 * the worker drops its row when it writes the rest. Content-addressed and keyed as
 * `section_vectors` is, and not tenant data: it names a body and nothing else.
 */
export const unfinishedBodies = pgTable(
  "unfinished_bodies",
  {
    blobSha: text().notNull(),
    model: text().notNull(),
    dimensions: integer().notNull(),
    sectioningVersion: integer().notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({
      name: "unfinished_bodies_pkey",
      columns: [table.blobSha, table.model, table.dimensions, table.sectioningVersion],
    }),
  ],
);

/**
 * How far the sections of one snapshot have been embedded under one key (ADR-0064): the row is
 * written, empty, when the embedding of a commit just indexed is queued (ADR-0126), the worker
 * adds to it as it writes the vectors of each body, and marks it complete when the snapshot's
 * last body is done. A ready snapshot without a complete row under the configured key is what
 * the worker still has to embed; a rebuilt index drops the rows of its snapshot. Tenant-scoped:
 * a snapshot's embedding is the repository's.
 */
export const snapshotEmbeddings = pgTable(
  "snapshot_embeddings",
  {
    snapshotId: uuid()
      .notNull()
      .references(() => snapshots.id, { onDelete: "cascade" }),
    accountId: uuid()
      .notNull()
      .references(() => accounts.id),
    /** The key the vectors were written under: the model, its dimensions and the sectioning rules. */
    model: text().notNull(),
    dimensions: integer().notNull(),
    sectioningVersion: integer().notNull(),
    /** Bodies whose sections were written, sections written, and the tokens the model read for them. */
    bodies: integer().notNull().default(0),
    sections: integer().notNull().default(0),
    tokens: bigint({ mode: "number" }).notNull().default(0),
    /**
     * The bytes of the bodies written, and of what was embedded of a body that a failure left
     * unwritten: what the bounds of the embedding are measured in.
     */
    bytes: bigint({ mode: "number" }).notNull().default(0),
    /** When the snapshot's last body was done; null while the worker is still at it. */
    completedAt: instant(),
    /**
     * When its last slice ended at a bound of the embedding (ADR-0203); null where the last one
     * did not. The sweep takes such a snapshot after every other, the one tried longest ago first.
     */
    heldAt: instant(),
    createdAt: createdAt(),
    updatedAt: instant().notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: "snapshot_embeddings_pkey",
      columns: [table.snapshotId, table.model, table.dimensions, table.sectioningVersion],
    }),
    index("snapshot_embeddings_account_idx").on(table.accountId),
  ],
);

/**
 * What was embedded for one account on one UTC day (ADR-0064): the bytes of the bodies, the
 * sections and the tokens the model read, added to by the worker as it goes, so that a bound per
 * account and day is held against it, and whoever meters a deployment reads it.
 */
export const embeddingUsageDaily = pgTable(
  "embedding_usage_daily",
  {
    accountId: uuid()
      .notNull()
      .references(() => accounts.id),
    day: date({ mode: "string" }).notNull(),
    bytes: bigint({ mode: "number" }).notNull().default(0),
    sections: integer().notNull().default(0),
    tokens: bigint({ mode: "number" }).notNull().default(0),
    createdAt: createdAt(),
    updatedAt: instant().notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: "embedding_usage_daily_pkey", columns: [table.accountId, table.day] }),
  ],
);

/**
 * Media the operator uploaded for the landing showcase (ADR-0028), keyed by the SHA-256 of the
 * bytes: content-addressed, so the hash is the primary key and the name the file is served under,
 * which never changes. Operator data, not tenant data; served to everyone.
 */
export const operatorMedia = pgTable("operator_media", {
  sha: text().primaryKey(),
  contentType: text().notNull(),
  size: integer().notNull(),
  bytes: bytea().notNull(),
  createdAt: createdAt(),
});

/**
 * An entry of the landing showcase (ADR-0028): what the front page leads with, in the operator's
 * words, in every language the operator wrote. Operator data, not tenant data.
 */
export const showcaseEntries = pgTable(
  "showcase_entries",
  {
    id: id(),
    /** The entry's name in the admin API and in the pages. */
    slug: text().notNull(),
    position: integer().notNull().default(0),
    /** Canonical, as the address grammar prints it; a ref and a path are allowed. */
    address: text().notNull(),
    /** Where the result itself is: an https URL or a path of the deployment; null for none. */
    link: text(),
    /** Whose work the entry shows: a result of the pack, or a builder's own running case. */
    origin: text({ enum: ["pack", "builder"] })
      .notNull()
      .default("pack"),
    /** Pixel size of the clip and its poster. */
    width: integer().notNull(),
    height: integer().notNull(),
    durationMs: integer(),
    published: date({ mode: "string" }),
    /** By language tag: the words of the card and of the example conversation. */
    texts: jsonb().$type<Record<string, ShowcaseTexts>>().notNull(),
    /**
     * By language tag, the result cut in that language: its own link, or null for the entry's.
     * The cut's uploads are the rows of `showcase_media` in that language.
     */
    cuts: jsonb().$type<Record<string, { link: string | null }>>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: instant().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("showcase_entries_slug_key").on(table.slug),
    index("showcase_entries_position_idx").on(table.position, table.slug),
    check("showcase_entries_origin_check", sql`${table.origin} in ('pack', 'builder')`),
  ],
);

/**
 * An organization named beside the showcase (ADR-0028): its name, its site and its mark, an
 * upload of the operator's. Operator data, not tenant data.
 */
export const showcaseOrganizations = pgTable(
  "showcase_organizations",
  {
    id: id(),
    /** The organization's name in the admin API. */
    slug: text().notNull(),
    name: text().notNull(),
    url: text().notNull(),
    logoSha: text()
      .notNull()
      .references(() => operatorMedia.sha, { onDelete: "restrict" }),
    position: integer().notNull().default(0),
    createdAt: createdAt(),
    updatedAt: instant().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("showcase_organizations_slug_key").on(table.slug),
    index("showcase_organizations_position_idx").on(table.position, table.slug),
    index("showcase_organizations_logo_idx").on(table.logoSha),
  ],
);

/**
 * The upload in each slot of a showcase entry: the entry's own in the empty language, and a
 * cut's in its language tag. An entry takes its rows with it; an upload that an entry still
 * shows cannot be deleted.
 */
export const showcaseMedia = pgTable(
  "showcase_media",
  {
    entryId: uuid()
      .notNull()
      .references(() => showcaseEntries.id, { onDelete: "cascade" }),
    /** The language tag of the cut the upload belongs to; empty for the entry's own. */
    language: text().notNull().default(""),
    slot: text({
      enum: ["clip", "animation", "poster", "reference", "picture", "social"],
    }).notNull(),
    sha: text()
      .notNull()
      .references(() => operatorMedia.sha, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.entryId, table.language, table.slot] }),
    index("showcase_media_sha_idx").on(table.sha),
    check(
      "showcase_media_slot_check",
      sql`${table.slot} in ('clip', 'animation', 'poster', 'reference', 'picture', 'social')`,
    ),
  ],
);

/**
 * The picture the operator gives an address (ADR-0031), shown in place of the one its repository
 * declares: one of its uploads by hash, or an `https` URL that the reader's browser loads.
 * Exactly one of the two is set. Operator data, not tenant data.
 */
export const operatorImages = pgTable(
  "operator_images",
  {
    id: id(),
    /** Canonical, as the address grammar prints it; a ref and a path are allowed. */
    address: text().notNull(),
    mediaSha: text().references(() => operatorMedia.sha, { onDelete: "restrict" }),
    url: text(),
    createdAt: createdAt(),
    updatedAt: instant().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("operator_images_address_key").on(table.address),
    index("operator_images_media_idx").on(table.mediaSha),
    check(
      "operator_images_source_check",
      sql`(${table.mediaSha} is null) <> (${table.url} is null)`,
    ),
  ],
);

/**
 * A page of the deployment's own (ADR-0029): its terms of service or its privacy policy, written
 * through the admin API as Markdown in each language the operator has, and served at `/terms`
 * and `/privacy`. Operator data, not tenant data.
 */
export const legalDocuments = pgTable(
  "legal_documents",
  {
    id: id(),
    kind: text({ enum: ["terms", "privacy"] }).notNull(),
    /** When the text was last revised, as the operator states it. */
    revised: date({ mode: "string" }),
    /** By language tag: the title, and the body as Markdown. */
    texts: jsonb().$type<Record<string, LegalTexts>>().notNull(),
    createdAt: createdAt(),
    updatedAt: instant().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("legal_documents_kind_key").on(table.kind),
    check("legal_documents_kind_check", sql`${table.kind} in ('terms', 'privacy')`),
  ],
);

/**
 * What was done through a door of the deployment, or refused at one (ADR-0170): who acted, from
 * where, what, on what, and how it ended. A row is written once and never changed, and ends
 * with its age. Not tenant data: the operator reads it through the admin API, and nobody else.
 */
export const auditEvents = pgTable(
  "audit_events",
  {
    id: id(),
    /** Who acted: the operator's token, a signed-in account, a token somebody made, or nobody. */
    actorKind: text({ enum: ["operator", "account", "token", "nobody"] }).notNull(),
    /** The account's or the token's id, where the actor has one, and what it is called. */
    actorId: text(),
    actorLabel: text(),
    /** The client address as resolved behind the trusted proxies, and the place a proxy named. */
    clientAddress: text(),
    clientCountry: text(),
    /** A name of the documented vocabulary: `pack_token.made`. */
    action: text().notNull(),
    /** What it was done on: an address, an id, a name. */
    target: text(),
    outcome: text({ enum: ["done", "refused", "failed"] }).notNull(),
    /** A few facts about it, flat and small, and never a secret. */
    details: jsonb()
      .$type<Readonly<Record<string, string | number | boolean | null>>>()
      .notNull()
      .default({}),
    createdAt: createdAt(),
  },
  (table) => [
    index("audit_events_created_idx").on(table.createdAt, table.id),
    check(
      "audit_events_actor_kind_check",
      sql`${table.actorKind} in ('operator', 'account', 'token', 'nobody')`,
    ),
    check("audit_events_outcome_check", sql`${table.outcome} in ('done', 'refused', 'failed')`),
  ],
);

/**
 * A person who signed in (docs/specs/permissions.md): through a git host, which account of the
 * host they are and what the host calls them; or with an account of the installation
 * (ADR-0171), whose account row is of the host `local` and whose email, role and password are
 * in `local_accounts`. Identity data, not tenant data: what is a person's hangs off the user,
 * and every query on it names the user.
 */
export const users = pgTable(
  "users",
  {
    id: id(),
    accountId: uuid()
      .notNull()
      .references(() => accounts.id),
    /** The name the account goes by at the host, when it gives one besides its login. */
    name: text(),
    lastLoginAt: instant().notNull(),
    createdAt: createdAt(),
    updatedAt: instant().notNull().defaultNow(),
  },
  (table) => [uniqueIndex("users_account_key").on(table.accountId)],
);

/**
 * What the git host issued a user at sign-in, encrypted by the caller before it reaches this
 * package: used on the server to ask the host what the user can see, and for nothing else.
 */
export const userCredentials = pgTable(
  "user_credentials",
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Ciphertext. */
    accessToken: text().notNull(),
    /** Null for a token the host issued without an expiry. */
    accessExpiresAt: instant(),
    /** Ciphertext; null when the host issues none. */
    refreshToken: text(),
    refreshExpiresAt: instant(),
    createdAt: createdAt(),
    updatedAt: instant().notNull().defaultNow(),
  },
  (table) => [uniqueIndex("user_credentials_user_key").on(table.userId)],
);

/**
 * A browser a user is signed in on, and once it ended, a past sign-in of theirs (ADR-0166). The
 * cookie holds the token; the row holds its hash while the session lives, and none once it
 * ended. What the browser said of itself when it signed in, where it signed in from and where it
 * was last seen are kept as they were sent or as a trusted proxy named them, for the person to
 * recognize the session by; nothing here is read to decide anything.
 */
export const sessions = pgTable(
  "sessions",
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Null once the session ended: no token opens an ended session. */
    tokenHash: text(),
    expiresAt: instant().notNull(),
    lastSeenAt: instant().notNull(),
    /** How the person signed in: the key of the git host, or `local` for an email and a password. */
    signedInWith: text(),
    /** The browser's `user-agent` at sign-in, cut. */
    userAgent: text(),
    /** Its low-entropy client hints at sign-in: `sec-ch-ua` and `sec-ch-ua-platform` as sent, cut. */
    uaBrands: text(),
    uaMobile: boolean(),
    uaPlatform: text(),
    /** Where it signed in from: the client address, and the place a trusted proxy named. */
    signedInAddress: text(),
    signedInCountry: text(),
    signedInRegion: text(),
    signedInCity: text(),
    /** Where it was last seen, written when the session is noted as used. */
    address: text(),
    country: text(),
    region: text(),
    city: text(),
    /** When it ended, and how; null while it lives. A session past `expiresAt` ended then. */
    endedAt: instant(),
    endedBy: text({ enum: ["sign_out", "ended", "expired", "access"] }),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("sessions_token_hash_key").on(table.tokenHash),
    index("sessions_user_idx").on(table.userId),
    index("sessions_expires_idx").on(table.expiresAt),
    check(
      "sessions_ended_by_check",
      sql`${table.endedBy} in ('sign_out', 'ended', 'expired', 'access')`,
    ),
  ],
);

/**
 * A client that asks people for access over OAuth: one that registered itself, or the copy of
 * the metadata document a client identifies itself with. What it says about itself is its own
 * word. Not tenant data: a client belongs to nobody here.
 */
export const oauthClients = pgTable(
  "oauth_clients",
  {
    id: id(),
    /** What the client is called in requests: issued at registration, or the document's URL. */
    clientId: text().notNull(),
    source: text({ enum: ["registration", "document"] }).notNull(),
    name: text().notNull(),
    /** The client's own page, when it names one. */
    uri: text(),
    redirectUris: jsonb().$type<string[]>().notNull(),
    /** How the client proves itself at the token endpoint. */
    authMethod: text({ enum: ["none", "client_secret_basic", "client_secret_post"] }).notNull(),
    /** The hash of the secret issued at registration, for a client that proves itself with one. */
    secretHash: text(),
    /** For a document: until when the copy stands before it is fetched again. */
    freshUntil: instant(),
    createdAt: createdAt(),
    updatedAt: instant().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("oauth_clients_client_id_key").on(table.clientId),
    check("oauth_clients_source_check", sql`${table.source} in ('registration', 'document')`),
    check(
      "oauth_clients_auth_method_check",
      sql`${table.authMethod} in ('none', 'client_secret_basic', 'client_secret_post')`,
    ),
  ],
);

/**
 * An authorization code on its way from the consent page to the token endpoint: short-lived,
 * stored as a hash, and deleted by the exchange that uses it.
 */
export const oauthCodes = pgTable(
  "oauth_codes",
  {
    id: id(),
    codeHash: text().notNull(),
    oauthClientId: uuid()
      .notNull()
      .references(() => oauthClients.id, { onDelete: "cascade" }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    redirectUri: text().notNull(),
    codeChallenge: text().notNull(),
    scope: text().notNull(),
    /** The resource as the client named it, and the canonical address it is. */
    resource: text().notNull(),
    address: text().notNull(),
    expiresAt: instant().notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("oauth_codes_code_hash_key").on(table.codeHash),
    index("oauth_codes_expires_idx").on(table.expiresAt),
  ],
);

/**
 * What a user allowed a client: to read one address as them. Tokens are issued under it and go
 * with it when the user takes it back.
 */
export const oauthGrants = pgTable(
  "oauth_grants",
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    oauthClientId: uuid()
      .notNull()
      .references(() => oauthClients.id, { onDelete: "cascade" }),
    /** Canonical, as the address grammar prints it: the only address its tokens are good for. */
    address: text().notNull(),
    /** The resource as the client named it. */
    resource: text().notNull(),
    scope: text().notNull(),
    lastUsedAt: instant(),
    /** When its newest refresh token expires: past that, nothing can renew it. */
    expiresAt: instant().notNull(),
    /**
     * For an access token issued for an identity assertion (ADR-0153): the trusted issuer of the
     * auto-connect grant it was issued under. Null for what a person allowed on the consent page.
     * Removing the issuer, or the grant it belongs to, ends the token.
     */
    autoConnectIssuerId: uuid().references(() => autoConnectIssuers.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (table) => [
    index("oauth_grants_user_idx").on(table.userId),
    index("oauth_grants_client_idx").on(table.oauthClientId),
    index("oauth_grants_expires_idx").on(table.expiresAt),
    index("oauth_grants_auto_connect_issuer_idx").on(table.autoConnectIssuerId),
  ],
);

/**
 * An access token and the refresh token issued with it, as hashes. A refresh token is used
 * once: `rotated_at` says when, and the row stays so that a second use is recognized. An access
 * token issued for an identity assertion has no refresh token (ADR-0153).
 */
export const oauthTokens = pgTable(
  "oauth_tokens",
  {
    id: id(),
    grantId: uuid()
      .notNull()
      .references(() => oauthGrants.id, { onDelete: "cascade" }),
    accessHash: text().notNull(),
    accessExpiresAt: instant().notNull(),
    refreshHash: text(),
    refreshExpiresAt: instant(),
    rotatedAt: instant(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("oauth_tokens_access_hash_key").on(table.accessHash),
    uniqueIndex("oauth_tokens_refresh_hash_key").on(table.refreshHash),
    index("oauth_tokens_grant_idx").on(table.grantId),
    index("oauth_tokens_refresh_expires_idx").on(table.refreshExpiresAt),
  ],
);

/**
 * The permission cache: what the git host last answered when asked whether a user can see a
 * repository, and when. Only the yes or no is kept, and only for a short while.
 */
export const repoPermissions = pgTable(
  "repo_permissions",
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    repoId: uuid()
      .notNull()
      .references(() => repos.id, { onDelete: "cascade" }),
    allowed: boolean().notNull(),
    checkedAt: instant().notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("repo_permissions_user_repo_key").on(table.userId, table.repoId),
    index("repo_permissions_checked_idx").on(table.checkedAt),
  ],
);

/**
 * A token a user made for one repository, for an agent that has nobody to sign in
 * (docs/specs/permissions.md). The row holds the hash of the secret. Whoever presents the
 * secret reads as the user who made it, at the addresses of that repository, until it expires
 * or is taken back: what the user may see is asked of the git host on every request, as ever.
 */
export const repoTokens = pgTable(
  "repo_tokens",
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    repoId: uuid()
      .notNull()
      .references(() => repos.id, { onDelete: "cascade" }),
    /** Canonical, as the address grammar prints a repository: the name the token was made under. */
    address: text().notNull(),
    /** What its maker calls it. */
    label: text().notNull(),
    tokenHash: text().notNull(),
    /** When it ends; null for a token made without an end (ADR-0060). */
    expiresAt: instant(),
    lastUsedAt: instant(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("repo_tokens_token_hash_key").on(table.tokenHash),
    index("repo_tokens_user_idx").on(table.userId),
    index("repo_tokens_expires_idx").on(table.expiresAt),
  ],
);

/**
 * An auto-connect grant (ADR-0153): a user lets the members an identity provider vouches for
 * read one repository through apps, as that user, the way a repository token reads as its
 * maker. One per user and repository. The tenant is an opaque id of the grant that its maker
 * copies into an identity provider, and an assertion names it to choose the grant.
 */
export const autoConnectGrants = pgTable(
  "auto_connect_grants",
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    repoId: uuid()
      .notNull()
      .references(() => repos.id, { onDelete: "cascade" }),
    /** Canonical, as the address grammar prints a repository: the name the grant was made under. */
    address: text().notNull(),
    tenant: text().notNull(),
    enabled: boolean().notNull(),
    /** When an access token was last issued under it; never a member's identity. */
    lastUsedAt: instant(),
    createdAt: createdAt(),
    updatedAt: instant().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("auto_connect_grants_user_repo_key").on(table.userId, table.repoId),
    uniqueIndex("auto_connect_grants_tenant_key").on(table.tenant),
    index("auto_connect_grants_address_idx").on(table.address),
  ],
);

/**
 * An issuer of identity assertions an auto-connect grant trusts, as the exact string an
 * assertion's `iss` must be. One issuer is trusted at most once per repository, whoever made the
 * grant: `repo_id` is the grant's, kept here for that rule.
 */
export const autoConnectIssuers = pgTable(
  "auto_connect_issuers",
  {
    id: id(),
    grantId: uuid()
      .notNull()
      .references(() => autoConnectGrants.id, { onDelete: "cascade" }),
    repoId: uuid()
      .notNull()
      .references(() => repos.id, { onDelete: "cascade" }),
    issuer: text().notNull(),
    /**
     * The tenant of the issuer an assertion must name (its `tenant` claim), for an issuer several
     * tenants share; `null` for an issuer that is one tenant, whose assertions name none.
     */
    tenant: text(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("auto_connect_issuers_repo_issuer_key").on(table.repoId, table.issuer),
    index("auto_connect_issuers_grant_idx").on(table.grantId),
    index("auto_connect_issuers_issuer_idx").on(table.issuer),
  ],
);

/**
 * A token of express setup (ADR-0153): issued to the one client allowed to ask for it, after the
 * user approved on the consent page, good once and only at the setup endpoint, for a few
 * minutes. The row holds the hash, and goes with its use or its time.
 */
export const autoConnectSetups = pgTable(
  "auto_connect_setups",
  {
    id: id(),
    tokenHash: text().notNull(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    oauthClientId: uuid()
      .notNull()
      .references(() => oauthClients.id, { onDelete: "cascade" }),
    /** Canonical, as the address grammar prints a repository: the one the user approved for. */
    address: text().notNull(),
    expiresAt: instant().notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("auto_connect_setups_token_hash_key").on(table.tokenHash),
    index("auto_connect_setups_expires_idx").on(table.expiresAt),
  ],
);

/**
 * An identity assertion that was accepted (ADR-0153), kept until it would have expired so that
 * it is accepted once: the SHA-256 of its issuer and its `jti`, and nothing about whom it named.
 * Keyed by that hash. Not tenant data: it is read before any grant is known to be the one.
 */
export const seenAssertions = pgTable(
  "seen_assertions",
  {
    key: text().primaryKey(),
    expiresAt: instant().notNull(),
    createdAt: createdAt(),
  },
  (table) => [index("seen_assertions_expires_idx").on(table.expiresAt)],
);

/**
 * A command asking to connect (ADR-0059): the code a person reads, the hash of the secret the
 * command claims with, the repository it asks to read, what it calls itself and where the request
 * came from; once a person approved, who, under what name and for how long. The token is made
 * when the command claims it, so no secret rests here meanwhile. Rows end with their time, or
 * with the claim.
 */
export const connectRequests = pgTable(
  "connect_requests",
  {
    id: id(),
    /** As the person reads it: `ABCD-EFGH`. */
    code: text().notNull(),
    secretHash: text().notNull(),
    /** Canonical, as the address grammar prints a repository: what the token will be good at. */
    address: text().notNull(),
    /** What the command calls itself and where it runs: its own word. */
    agent: text().notNull(),
    /**
     * What the token is to do (ADR-0179): read, or publish, which reads too. Only a pack of the
     * deployment's own directory is ever published to; a repository of a git host is read.
     */
    may: text({ enum: ["read", "publish"] })
      .notNull()
      .default("read"),
    /**
     * Where the request came from (ADR-0167): the client address, the place a trusted proxy
     * named, and the command's `user-agent`, cut. Shown to the person who approves.
     */
    fromAddress: text(),
    fromCountry: text(),
    fromRegion: text(),
    fromCity: text(),
    userAgent: text(),
    expiresAt: instant().notNull(),
    /** The person who approved, once one did; the token is made as them when the command claims. */
    approvedBy: uuid().references(() => users.id, { onDelete: "cascade" }),
    approvedAt: instant(),
    /** What the token is to be called, and how many days it is to be good for. */
    label: text(),
    expiresInDays: integer(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("connect_requests_code_key").on(table.code),
    uniqueIndex("connect_requests_secret_hash_key").on(table.secretHash),
    index("connect_requests_expires_idx").on(table.expiresAt),
    check("connect_requests_may_check", sql`${table.may} in ('read', 'publish')`),
  ],
);

/**
 * A token for the packs of the deployment's own directory (ADR-0088, ADR-0173), made by the
 * operator or by an account of the installation (ADR-0178): the hash of the secret, what it
 * reaches and what it may do there. `pack` is its reach in the spelling of an address:
 * `owner/name` for one pack, `owner` alone for every pack under that owner, those that are not
 * there yet included, or none for every pack of the directory. Not tenant data: a pack of the
 * directory belongs to the deployment. A token an account made is found by its maker as well, and
 * holds only while that account still may do what it asks (ADR-0178).
 */
export const packTokens = pgTable(
  "pack_tokens",
  {
    id: id(),
    pack: text(),
    /** What it may do within its reach: read, or publish, which reads too. */
    may: text({ enum: ["read", "publish"] })
      .notNull()
      .default("read"),
    /** The account that made it; none for one the operator made. */
    madeBy: uuid(),
    /** What the operator calls it: whose agent holds it. */
    label: text().notNull(),
    tokenHash: text().notNull(),
    /** When it ends; null for a token made without an end. */
    expiresAt: instant(),
    lastUsedAt: instant(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("pack_tokens_token_hash_key").on(table.tokenHash),
    index("pack_tokens_expires_idx").on(table.expiresAt),
    index("pack_tokens_made_by_idx").on(table.madeBy),
    check("pack_tokens_may_check", sql`${table.may} in ('read', 'publish')`),
  ],
);

/** What a publication changes for the agents that read the pack, as the answer to it says it. */
export interface PublicationChanges {
  /** Whether nothing was in place before it, so that every file is added. */
  readonly first: boolean;
  readonly rules: PublicationChangeList;
  readonly skills: PublicationChangeList;
  /** Files under a skill's folder that a skill could have an agent run, added or changed. */
  readonly scripts: { readonly items: string[]; readonly total: number };
  /** The other files added, changed and removed, the first of them in path order by name. */
  readonly others: PublicationChangeList;
}

/** Paths added, changed and removed: the first of each by name, and how many in all. */
export interface PublicationChangeList {
  readonly added: string[];
  readonly changed: string[];
  readonly removed: string[];
  readonly total: number;
}

/**
 * The record of what was published to the deployment's directory of packs (ADR-0173): one row
 * for every publish, restore and withdrawal, and for every upload that was refused for what it
 * held. Rows are added and, past their time, deleted by the janitor; nothing changes one. Not
 * tenant data: a pack of the directory belongs to the deployment, the routes that publish write
 * here, and only the admin API reads it.
 */
export const publications = pgTable(
  "publications",
  {
    id: id(),
    /** The pack, as `owner/name` in the spelling of an address. */
    pack: text().notNull(),
    action: text({ enum: ["publish", "restore", "withdraw"] }).notNull(),
    outcome: text({
      enum: ["published", "unchanged", "restored", "withdrawn", "refused"],
    }).notNull(),
    /** Why it was refused: the code of the answer. */
    reason: text(),
    actor: text({ enum: ["operator", "token", "account"] }).notNull(),
    /** The token that did it, by its id and by the label it had then: the row outlives the token. */
    tokenId: uuid(),
    tokenLabel: text(),
    /**
     * The administrator's account that did it (ADR-0175), by its id and by the email it had then,
     * without a reference: the row outlives the account as it outlives a token.
     */
    accountId: uuid(),
    accountLabel: text(),
    clientAddress: text(),
    commitBefore: text(),
    commitAfter: text(),
    /** The tree it put in place or took away, by the name it is kept under. */
    version: text(),
    files: integer(),
    bytes: bigint({ mode: "number" }),
    /** How many diagnostics the reading rules gave of an upload that was refused for them. */
    diagnostics: integer().notNull().default(0),
    changes: jsonb().$type<PublicationChanges>(),
    createdAt: createdAt(),
  },
  (table) => [
    index("publications_created_idx").on(table.createdAt),
    index("publications_pack_created_idx").on(table.pack, table.createdAt),
    check("publications_action_check", sql`${table.action} in ('publish', 'restore', 'withdraw')`),
    check(
      "publications_outcome_check",
      sql`${table.outcome} in ('published', 'unchanged', 'restored', 'withdrawn', 'refused')`,
    ),
    check("publications_actor_check", sql`${table.actor} in ('operator', 'token', 'account')`),
  ],
);

/**
 * What an account of the installation has beside its `users` row (ADR-0171): the email it signs
 * in with, its role, and its password as a hash that says how it was made. Nobody registers:
 * a row is made by the operator or by an administrator, with a password the server made, which
 * the account replaces before anything else is answered to it. Identity data, keyed by the user
 * it is of; a row is found by the email a sign-in names, before anybody is known.
 */
export const localAccounts = pgTable(
  "local_accounts",
  {
    userId: uuid()
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    /** In lower case, which is how it is compared. */
    email: text().notNull(),
    role: text({ enum: ["admin", "member"] }).notNull(),
    /** scrypt, with its cost and its salt in the one string. Never a password. */
    passwordHash: text().notNull(),
    /** True while the password is one the server made: it opens nothing but the setting of another. */
    passwordMustChange: boolean().notNull(),
    passwordSetAt: instant().notNull(),
    /** When the account was disabled; null while it may sign in. */
    disabledAt: instant(),
    /** The administrator who made the account; null for the operator. */
    createdBy: uuid().references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: instant().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("local_accounts_email_key").on(table.email),
    check("local_accounts_role_check", sql`${table.role} in ('admin', 'member')`),
    check("local_accounts_email_check", sql`${table.email} = lower(${table.email})`),
  ],
);

/**
 * What an account of the installation may do with the packs of the deployment's own directory
 * (ADR-0172): a scope, every pack (no owner), the packs of one owner (no pack) or one pack, and
 * what it allows there, reading or publishing, which reads too (ADR-0178). One grant a scope:
 * giving another for the same packs changes what it allows. An administrator needs none.
 * Identity data: every query names the user.
 */
export const accountGrants = pgTable(
  "account_grants",
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The owner whose packs the grant covers, as an address spells it; null for every pack. */
    owner: text(),
    /** The one pack of that owner; null for every pack of the owner. */
    pack: text(),
    may: text({ enum: ["read", "publish"] }).notNull(),
    /** The administrator who made the grant; null for the operator. */
    createdBy: uuid().references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (table) => [
    unique("account_grants_scope_key").on(table.userId, table.owner, table.pack).nullsNotDistinct(),
    check("account_grants_may_check", sql`${table.may} in ('read', 'publish')`),
    check("account_grants_scope_check", sql`${table.pack} is null or ${table.owner} is not null`),
  ],
);

/**
 * Who reads a pack of the deployment's own directory, where the installation said so (ADR-0180):
 * a row for one pack, or for every pack of an owner, those published later included, with an
 * empty `name`. A pack without a row of its own takes its owner's, and an owner without one the
 * installation's default, which is configuration and no row. Not tenant-scoped: the directory is
 * the deployment's, and the rows are read before anything of a pack is.
 */
export const packVisibility = pgTable(
  "pack_visibility",
  {
    /** The owner, as an address spells it. */
    owner: text().notNull(),
    /** The pack of that owner; empty for every pack of the owner. */
    name: text().notNull().default(""),
    visibility: text({ enum: ["public", "private"] }).notNull(),
    createdAt: createdAt(),
    updatedAt: instant().notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.owner, table.name] }),
    check("pack_visibility_visibility_check", sql`${table.visibility} in ('public', 'private')`),
  ],
);
