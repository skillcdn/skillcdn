// The mini build of zod, as in contracts.ts: these schemas also run in the browser.
import * as z from "zod/mini";
import { LOCAL_HOST_KEY } from "../address.js";
import { REST_ROUTES, restDiagnosticSchema } from "./contracts.js";

// Packs published to the deployment's own directory (docs/specs/rest.md, ADR-0173): what the
// routes under `/api/v1/packs` answer, and what the operator's operations on a pack and lists
// of tokens, packs and publications answer at the admin API. Absent values are `null` on the
// wire, never missing keys.

/** How many paths each list of what a publication changes names; the rest are counted. */
export const PUBLISH_CHANGES_NAMED = 50;
/**
 * How many of the other files a publication changes it names in all, the first in path order
 * across added, changed and removed; the rest are counted.
 */
export const PUBLISH_OTHERS_NAMED = 20;
/** How many notes, warnings and left-out paths an answer names. */
export const PUBLISH_NOTES_NAMED = 50;
/**
 * The extensions by which a file under a skill's folder is taken for one a skill could have an
 * agent run: what a publication names as its script files.
 */
export const PUBLISH_SCRIPT_EXTENSIONS = [
  ".sh",
  ".bash",
  ".zsh",
  ".ps1",
  ".bat",
  ".cmd",
  ".py",
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".rb",
  ".pl",
  ".php",
] as const;

/** A pack of the directory, as the routes that publish name it. */
export interface PackName {
  readonly owner: string;
  readonly name: string;
}

/** The address of a pack of the directory: `/local/<owner>/<name>`. */
export function packAddress(pack: PackName): string {
  return `/${LOCAL_HOST_KEY}/${pack.owner}/${pack.name}`;
}

/** The path a pack is published to and read back from. */
export function packPath(pack: PackName): string {
  return `${REST_ROUTES.packs}${packAddress(pack)}`;
}

/** The path the tree in place is fetched from, as a tar archive. */
export function packArchivePath(pack: PackName): string {
  return `${packPath(pack)}/archive`;
}

const count = z.int().check(z.nonnegative());

/** How long the label of a pack token may be. */
export const PACK_TOKEN_MAX_LABEL_LENGTH = 100;
/** The longest a pack token may be good for, in days; a token may also have no end. */
export const PACK_TOKEN_MAX_DAYS = 366;
/**
 * The lifetimes the pages offer a token an account makes for its own agents (ADR-0178), beside
 * no end (ADR-0181), and what one is given unless it says: a token made for a command that
 * connected with a code too (ADR-0179).
 */
export const PACK_TOKEN_LIFETIMES_DAYS = [7, 30, 90, 365] as const;
export const PACK_TOKEN_DEFAULT_DAYS = 90;

/** What a pack token may do within its reach: read, or publish, which reads too. */
export const PACK_TOKEN_ABILITIES = ["read", "publish"] as const;
export type PackTokenAbility = (typeof PACK_TOKEN_ABILITIES)[number];

/** An account of the installation as a token it made names it: its email and its name. */
export const restTokenAuthorSchema = z.object({
  email: z.string(),
  /** Null for an account given no name. */
  name: z.nullable(z.string()),
});

/**
 * Who published: the operator; a token by its id and the label it had then, with the account
 * that made the token where one did and the token is still there (ADR-0178), its label alone once
 * the token is gone; or an administrator of the installation by their account's id and the email
 * it had then, for a version put back or a pack withdrawn on the administrators' pages.
 */
export const restPublisherSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("operator") }),
  z.object({
    kind: z.literal("token"),
    id: z.nullable(z.string()),
    label: z.string(),
    account: z.nullable(restTokenAuthorSchema),
  }),
  z.object({ kind: z.literal("account"), id: z.nullable(z.string()), label: z.string() }),
]);

/** Paths added, changed and removed: up to {@link PUBLISH_CHANGES_NAMED} of each, and how many in all. */
export const restPackChangeListSchema = z.object({
  added: z.array(z.string()),
  changed: z.array(z.string()),
  removed: z.array(z.string()),
  total: count,
});

/**
 * What a publication changes for the agents that read the pack, compared with the tree before:
 * the rule files (`SKILLCDN.md`, anywhere), the skills by their folders, the script files under
 * a skill's folder added or changed, and the other files added, changed and removed, of which
 * {@link PUBLISH_OTHERS_NAMED} are named in all. `first` is true where there was no tree before,
 * so that everything is added.
 */
export const restPackChangesSchema = z.object({
  first: z.boolean(),
  rules: restPackChangeListSchema,
  skills: restPackChangeListSchema,
  scripts: z.object({ items: z.array(z.string()), total: count }),
  others: restPackChangeListSchema,
});

/** A note of the check: what an author may want to know and nothing is wrong with. */
export const restPackNoteSchema = z.object({
  subject: z.string(),
  code: z.string(),
  message: z.string(),
});

/** What a publish answers when the pack is in place, and what the operator's restore does. */
export const restPublishedSchema = z.object({
  address: z.string(),
  outcome: z.enum(["published", "unchanged", "restored"]),
  /** True when every file equals the tree in place: nothing was swapped. */
  unchanged: z.boolean(),
  /**
   * The commit the directory holds now; null where the deployment could not read the pack just
   * now or does not serve it, which the `index` route says.
   */
  commit: z.nullable(z.string()),
  /** The commit the address was last resolved to before; null where it never was. */
  previousCommit: z.nullable(z.string()),
  /** The name the tree in place is kept under once it is replaced. */
  version: z.string(),
  files: count,
  bytes: count,
  /** The entries of the archive left out as a reader of a directory leaves them out. */
  leftOut: z.array(z.string()),
  notes: z.array(restPackNoteSchema),
  notesTotal: count,
  warnings: z.array(z.object({ path: z.string(), message: z.string() })),
  warningsTotal: count,
  /** True when the pack is over the indexing limits, so that its index is partial. */
  truncated: z.boolean(),
  changes: restPackChangesSchema,
  /** The path of the `mounts` route of the address, which says when the index is ready. */
  index: z.string(),
});

/** A tree the deployment keeps: the one in place, or one before it. */
export const restPackVersionSchema = z.object({
  id: z.string(),
  /** The commit it was served as; null where it was never read. */
  commit: z.nullable(z.string()),
  /** Null for a tree that came into the directory by other means. */
  publishedAt: z.nullable(z.string()),
  publishedBy: z.nullable(restPublisherSchema),
  files: count,
  bytes: count,
});

/**
 * Who reads a pack of the directory (ADR-0180): everyone who reaches the deployment, or only an
 * administrator, a member a grant covers it for, a pack token that reaches it and the operator.
 */
export const PACK_VISIBILITIES = ["public", "private"] as const;
export type PackVisibility = (typeof PACK_VISIBILITIES)[number];
export const restPackVisibilityValueSchema = z.enum(PACK_VISIBILITIES);

/**
 * A pack's visibility as an administrator reads it: the pack's own setting and its owner's, each
 * null where none is set, what the pack is, and which decided it: the pack's own setting, else
 * the owner's, else the installation's default (`installation`).
 */
export const restPackVisibilitySchema = z.object({
  own: z.nullable(restPackVisibilityValueSchema),
  owner: z.nullable(restPackVisibilityValueSchema),
  effective: restPackVisibilityValueSchema,
  from: z.enum(["pack", "owner", "installation"]),
});

/** What a pack's or an owner's visibility is set to: `null` removes the setting, which then comes from above. */
export const restPackVisibilityRequestSchema = z.object({
  visibility: z.nullable(restPackVisibilityValueSchema),
});

/**
 * What setting a visibility answers: the owner (`/local/<owner>`) or the pack it was set for,
 * the setting now (null where it was removed), and what that makes it: for a pack, what the pack
 * is; for an owner, what each of its packs that has no setting of its own is.
 */
export const restPackVisibilitySetSchema = z.object({
  address: z.string(),
  visibility: z.nullable(restPackVisibilityValueSchema),
  effective: restPackVisibilityValueSchema,
});

/** A pack of the directory as its publisher sees it, and as the operator reads one. */
export const restPackSchema = z.object({
  address: z.string(),
  /** The commit the deployment last resolved the address to; null when it has not read it. */
  commit: z.nullable(z.string()),
  /** The tree in place; null when the directory holds no such pack, or one that was never published. */
  published: z.nullable(restPackVersionSchema),
  /** The trees before it, newest first. */
  versions: z.array(restPackVersionSchema),
  index: z.string(),
  /** Who reads it (ADR-0180): in the operator's and an administrator's read, not the publisher's. */
  visibility: z.optional(restPackVisibilitySchema),
});

/** What the operator's withdrawal of a pack answers. */
export const restWithdrawnSchema = z.object({
  address: z.string(),
  outcome: z.literal("withdrawn"),
  /** The commit it was served as; null where it was never read. */
  commit: z.nullable(z.string()),
  /** The name its tree is kept under, with the withdrawn packs. */
  version: z.string(),
  files: count,
  bytes: count,
});

/** A publish or a restore refused for what it held: the error of the REST API, with what failed. */
export const restPublishRefusedSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    /** What failed, entry by entry where it can be said: path, code and message. */
    failures: z.array(restDiagnosticSchema),
    /** How many failed in all, `failures` being the first of them. */
    total: count,
  }),
});

/** A token of the directory's packs, as the operator's list shows it: never its secret. */
export const restPackTokenSchema = z.object({
  id: z.string(),
  /** What it reaches: `/local/<owner>/<name>`, `/local/<owner>` or `/local`. */
  address: z.string(),
  may: z.enum(PACK_TOKEN_ABILITIES),
  /** The account that made it, by its id; null for one the operator made. */
  madeBy: z.nullable(z.string()),
  /** The account that made it, as people know it; null for one the operator made. */
  maker: z.nullable(restTokenAuthorSchema),
  label: z.string(),
  createdAt: z.string(),
  expiresAt: z.nullable(z.string()),
  lastUsedAt: z.nullable(z.string()),
});
/**
 * `GET <prefix>/pack-tokens`: a page of the tokens that have not ended, newest first
 * (ADR-0183), and how many match the query in all.
 */
export const restPackTokensSchema = z.object({
  items: z.array(restPackTokenSchema),
  /** What `cursor` takes for the next page; `null` at the end. */
  nextCursor: z.nullable(z.string()),
  /** How many tokens match the query, on every page alike. */
  total: count,
});

/** What a page of the pack tokens is asked for with: every key may be left out. */
export interface RestPackTokensQuery {
  /** Only the tokens whose label holds this text, in any case. */
  readonly query?: string | undefined;
  /** 20 unless said, 100 at most. */
  readonly limit?: number | undefined;
  /** The `nextCursor` of the page before. */
  readonly cursor?: string | undefined;
}
/** A token just made: the secret, this once, and the token as the list shows it. */
export const restNewPackTokenSchema = z.object({ token: z.string(), item: restPackTokenSchema });

/**
 * A token an account of the installation made for its own agents (ADR-0178), as its list shows
 * it: never its secret. It holds only while the account still may do what it asks.
 */
export const restAccountTokenSchema = z.object({
  id: z.string(),
  /** What it reaches: `/local/<owner>/<name>`, `/local/<owner>` or `/local`. */
  address: z.string(),
  may: z.enum(PACK_TOKEN_ABILITIES),
  label: z.string(),
  createdAt: z.string(),
  /** `null` for a token without an end. */
  expiresAt: z.nullable(z.string()),
  lastUsedAt: z.nullable(z.string()),
});

/**
 * `GET /api/v1/me/pack-tokens`: the tokens the account made for its agents, newest first, how
 * many it may hold at once, what it may hand out, and whether the deployment takes packs
 * published to it.
 */
export const restAccountTokensSchema = z.object({
  items: z.array(restAccountTokenSchema),
  limit: count,
  /**
   * What a token of the account may reach and do: its grants, each as an address with what it
   * allows; `/local` with `publish` for an administrator.
   */
  grants: z.array(z.object({ address: z.string(), may: z.enum(PACK_TOKEN_ABILITIES) })),
  /** Whether packs are published to this deployment: a token that publishes does nothing otherwise. */
  publishing: z.boolean(),
});

/** What `POST /api/v1/me/pack-tokens` is sent. */
export const restAccountTokenRequestSchema = z.object({
  /** `/local/<owner>/<name>`, `/local/<owner>` or `/local`, within a grant of the account. */
  address: z.string(),
  /** Read when left out; publish only where a grant of the account allows it. */
  may: z.optional(z.enum(PACK_TOKEN_ABILITIES)),
  label: z.string(),
  /**
   * From a day to {@link PACK_TOKEN_MAX_DAYS}, or `null` for a token without an end, which the
   * account's grants still bound at every use (ADR-0181); {@link PACK_TOKEN_DEFAULT_DAYS} when
   * left out.
   */
  expiresInDays: z.optional(z.nullable(z.int())),
});

/** The answer to `POST /api/v1/me/pack-tokens`: the secret, this once, and what is stored about it. */
export const restNewAccountTokenSchema = z.object({
  token: z.string(),
  item: restAccountTokenSchema,
});

/** One row of the record of publications. */
export const restPublicationSchema = z.object({
  id: z.string(),
  address: z.string(),
  action: z.enum(["publish", "restore", "withdraw"]),
  outcome: z.enum(["published", "unchanged", "restored", "withdrawn", "refused"]),
  /** The code of the answer that refused it. */
  reason: z.nullable(z.string()),
  by: restPublisherSchema,
  clientAddress: z.nullable(z.string()),
  commitBefore: z.nullable(z.string()),
  commitAfter: z.nullable(z.string()),
  version: z.nullable(z.string()),
  files: z.nullable(count),
  bytes: z.nullable(count),
  diagnostics: count,
  changes: z.nullable(restPackChangesSchema),
  createdAt: z.string(),
});
export const restPublicationsSchema = z.object({
  items: z.array(restPublicationSchema),
  /** What `before` takes to continue; null at the end. */
  nextCursor: z.nullable(z.string()),
});

/** A pack of the directory, as the operator's list shows it. */
export const restDirectoryPackSchema = z.object({
  address: z.string(),
  /** The commit the deployment last resolved the address to; null when it has not read it. */
  commit: z.nullable(z.string()),
  /** The index of that commit: null where there is none yet. */
  index: z.nullable(
    z.object({
      status: z.enum(["pending", "indexing", "ready", "failed"]),
      errorCode: z.nullable(z.string()),
    }),
  ),
  /**
   * The embedding of that index for the search by meaning: null where the deployment embeds
   * nothing or the commit has no index.
   */
  embedding: z.nullable(z.object({ status: z.enum(["none", "under_way", "completed"]) })),
  /** The tree in place, when it was published. */
  published: z.nullable(restPackVersionSchema),
  /** The trees kept before it, newest first. */
  versions: z.array(restPackVersionSchema),
  lastPublication: z.nullable(restPublicationSchema),
  /** Who reads it (ADR-0180); absent from the answer of a server older than that. */
  visibility: z.optional(restPackVisibilitySchema),
});
/**
 * `GET <prefix>/packs`: a page of the packs of the directory, by owner and then by name
 * (ADR-0183), and how many match the query in all.
 */
export const restDirectoryPacksSchema = z.object({
  items: z.array(restDirectoryPackSchema),
  /** What `cursor` takes for the next page; `null` at the end. */
  nextCursor: z.nullable(z.string()),
  /** How many packs match the query, on every page alike. */
  total: count,
  /**
   * Who reads the directory's packs above a pack's own setting (ADR-0180): the installation's
   * default, and every owner given a setting of its own, by name, whether or not a pack of the
   * owner is listed. Absent from the answer of a server older than that.
   */
  visibility: z.optional(
    z.object({
      default: restPackVisibilityValueSchema,
      owners: z.array(z.object({ owner: z.string(), visibility: restPackVisibilityValueSchema })),
    }),
  ),
});

/** What a page of the packs of the directory is asked for with: every key may be left out. */
export interface RestDirectoryPacksQuery {
  /** Only the packs whose `<owner>/<name>` holds this text, in any case. */
  readonly query?: string | undefined;
  /** Only this pack, `/local/<owner>/<name>`: a page of it alone, or of nothing. */
  readonly address?: string | undefined;
  /** 20 unless said, 100 at most. */
  readonly limit?: number | undefined;
  /** The `nextCursor` of the page before. */
  readonly cursor?: string | undefined;
}

/**
 * An owner of the directory's packs as the administrators set who reads its packs (ADR-0180,
 * ADR-0183): its own setting, `null` where it follows the installation's default, how many
 * packs it has, and how many of them have a setting of their own, which the owner's leaves as
 * they are.
 */
export const restPackOwnerSchema = z.object({
  owner: z.string(),
  visibility: z.nullable(restPackVisibilityValueSchema),
  packs: count,
  apart: count,
});

/**
 * `GET <prefix>/pack-owners`: the owners of the directory's packs, and those given a setting
 * that have none, by name, a page at a time as the packs are (ADR-0183), with the installation's
 * `default`.
 */
export const restPackOwnersSchema = z.object({
  items: z.array(restPackOwnerSchema),
  nextCursor: z.nullable(z.string()),
  total: count,
  default: restPackVisibilityValueSchema,
});

/** What a page of the owners is asked for with: every key may be left out. */
export interface RestPackOwnersQuery {
  /** Only the owners whose name holds this text, in any case. */
  readonly query?: string | undefined;
  /** 20 unless said, 100 at most. */
  readonly limit?: number | undefined;
  /** The `nextCursor` of the page before. */
  readonly cursor?: string | undefined;
}

export type RestPackOwner = z.infer<typeof restPackOwnerSchema>;
export type RestPackOwners = z.infer<typeof restPackOwnersSchema>;
export type RestPublisher = z.infer<typeof restPublisherSchema>;
export type RestPackChangeList = z.infer<typeof restPackChangeListSchema>;
export type RestPackChanges = z.infer<typeof restPackChangesSchema>;
export type RestPackNote = z.infer<typeof restPackNoteSchema>;
export type RestPublished = z.infer<typeof restPublishedSchema>;
export type RestPackVersion = z.infer<typeof restPackVersionSchema>;
export type RestPack = z.infer<typeof restPackSchema>;
export type RestWithdrawn = z.infer<typeof restWithdrawnSchema>;
export type RestPublishRefused = z.infer<typeof restPublishRefusedSchema>;
export type RestTokenAuthor = z.infer<typeof restTokenAuthorSchema>;
export type RestAccountToken = z.infer<typeof restAccountTokenSchema>;
export type RestAccountTokens = z.infer<typeof restAccountTokensSchema>;
export type RestAccountTokenRequest = z.infer<typeof restAccountTokenRequestSchema>;
export type RestNewAccountToken = z.infer<typeof restNewAccountTokenSchema>;
export type RestPackToken = z.infer<typeof restPackTokenSchema>;
export type RestPackTokens = z.infer<typeof restPackTokensSchema>;
export type RestNewPackToken = z.infer<typeof restNewPackTokenSchema>;
export type RestPublication = z.infer<typeof restPublicationSchema>;
export type RestPublications = z.infer<typeof restPublicationsSchema>;
export type RestDirectoryPack = z.infer<typeof restDirectoryPackSchema>;
export type RestDirectoryPacks = z.infer<typeof restDirectoryPacksSchema>;
export type RestPackVisibility = z.infer<typeof restPackVisibilitySchema>;
export type RestPackVisibilityRequest = z.infer<typeof restPackVisibilityRequestSchema>;
export type RestPackVisibilitySet = z.infer<typeof restPackVisibilitySetSchema>;
