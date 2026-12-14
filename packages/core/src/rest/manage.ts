// The mini build of zod, as in contracts.ts: these schemas also run in the browser.
import * as z from "zod/mini";
import { ACCOUNT_ROLES } from "./account.js";
import { restPackTokenSchema } from "./packs.js";

// What an administrator of an installation manages (ADR-0172, ADR-0175): the accounts of the
// installation and what each may read, and the audit record, as the operations of the admin API
// answer them, at `/admin/v1` to the operator and under `/api/v1/manage` to an administrator's
// session. The tokens, the packs and the record of publications are in packs.ts. Contract:
// docs/specs/rest.md and deploy/README.md. Absent values are `null` on the wire, never missing
// keys.

/** The administrators' pages (ADR-0175): `/manage`, and a section under it. */
export const MANAGE_PAGE_PATH = "/manage";
/** Where an administrator reaches the operations given to them, by a session. */
export const MANAGE_API_PREFIX = "/api/v1/manage";

/**
 * What an account may read, or publish, as the operations show it: every pack of the directory
 * (`/local`), the packs of one owner (`/local/<owner>`) or one pack (`/local/<owner>/<name>`).
 */
export const restAccountGrantSchema = z.object({
  id: z.string(),
  address: z.string(),
  /** Reading, or publishing, which reads too (ADR-0178). */
  may: z.enum(["read", "publish"]),
  createdAt: z.string(),
});

/** An account of the installation as whoever manages it sees it: never what it signs in with. */
export const restLocalAccountSchema = z.object({
  id: z.string(),
  /** In lower case; what the account signs in with and is named by in the records. */
  email: z.string(),
  name: z.nullable(z.string()),
  role: z.enum(ACCOUNT_ROLES),
  /** When it was disabled; `null` while it may sign in. */
  disabledAt: z.nullable(z.string()),
  /** True while its password is the one the server made, which it has yet to replace. */
  passwordMustChange: z.boolean(),
  passwordSetAt: z.string(),
  createdAt: z.string(),
  /** What a member reads; an administrator reads every pack, whatever is here. */
  grants: z.array(restAccountGrantSchema),
});

const count = z.int().check(z.nonnegative());

/**
 * How many rows a page of the administrators' lists holds unless the request says (ADR-0183):
 * the accounts, the pack tokens and the packs of the directory.
 */
export const MANAGE_PAGE_LIMIT = 20;
/** The most rows such a page holds. */
export const MANAGE_PAGE_MAX = 100;
/** The longest text such a list is searched by. */
export const MANAGE_QUERY_MAX_LENGTH = 200;

/**
 * `GET <prefix>/accounts`: a page of the accounts of the installation, by email (ADR-0183), and
 * how many match the query in all.
 */
export const restLocalAccountsSchema = z.object({
  items: z.array(restLocalAccountSchema),
  /** What `cursor` takes for the next page; `null` at the end. */
  nextCursor: z.nullable(z.string()),
  /** How many accounts match the query, on every page alike. */
  total: count,
});

/** What a page of the accounts is asked for with: every key may be left out. */
export interface RestLocalAccountsQuery {
  /** Only the accounts whose email or name holds this text, in any case. */
  readonly query?: string | undefined;
  /** Only administrators, or only members. */
  readonly role?: (typeof ACCOUNT_ROLES)[number] | undefined;
  /** Only the disabled accounts (`true`), or only those that may sign in (`false`). */
  readonly disabled?: boolean | undefined;
  /** {@link MANAGE_PAGE_LIMIT} unless said, {@link MANAGE_PAGE_MAX} at most. */
  readonly limit?: number | undefined;
  /** The `nextCursor` of the page before. */
  readonly cursor?: string | undefined;
}
/** What a change of an account, or of its grants, answers: the account as it is now. */
export const restLocalAccountItemSchema = z.object({ item: restLocalAccountSchema });
/**
 * What making an account and resetting its password answer: the password the server made, this
 * once, which the person replaces at their first sign-in, and the account.
 */
export const restLocalAccountPasswordSchema = z.object({
  password: z.string(),
  item: restLocalAccountSchema,
});

/** What a grant is asked for with: what it covers, as an address, and what it allows there. */
export interface RestAccountGrantRequest {
  readonly address: string;
  /** `read` when left out. */
  readonly may?: "read" | "publish" | undefined;
}

/** What `POST <prefix>/accounts` is sent. */
export interface RestLocalAccountRequest {
  readonly email: string;
  readonly role: (typeof ACCOUNT_ROLES)[number];
  readonly name?: string | undefined;
  readonly grants?: readonly RestAccountGrantRequest[] | undefined;
}

/** What `PATCH <prefix>/accounts/<id>` is sent: a name, `null` for none, a role, or both. */
export interface RestLocalAccountChange {
  readonly name?: string | null | undefined;
  readonly role?: (typeof ACCOUNT_ROLES)[number] | undefined;
}

/** Who acted, as an event of the audit record names them (ADR-0170). */
export const AUDIT_ACTOR_KINDS = ["operator", "account", "token", "nobody"] as const;
/** How an event ended. */
export const AUDIT_OUTCOMES = ["done", "refused", "failed"] as const;

/**
 * One event of the audit record: when; who acted, the account's or the token's id and the email
 * or the label it had then where there is one; from where; what, an action of the server's
 * vocabulary (`pack_token.made`); on what; how it ended; and a few flat details, never a secret.
 */
export const restAuditEventSchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  actor: z.object({
    kind: z.enum(AUDIT_ACTOR_KINDS),
    id: z.nullable(z.string()),
    label: z.nullable(z.string()),
  }),
  client: z.object({ address: z.nullable(z.string()), country: z.nullable(z.string()) }),
  action: z.string(),
  target: z.nullable(z.string()),
  outcome: z.enum(AUDIT_OUTCOMES),
  details: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
});

/** `GET <prefix>/audit`: a page of the record, newest first. */
export const restAuditEventsSchema = z.object({
  items: z.array(restAuditEventSchema),
  /** What `cursor` takes for the next page; `null` at the end. */
  nextCursor: z.nullable(z.string()),
});

/**
 * What a page of the audit record is asked for with: the start of an action's name, the first
 * and last days (`YYYY-MM-DD` in UTC, both included) or instants with their offset (the later
 * excluded), who acted, how many, and where the page before ended.
 */
export interface RestAuditQuery {
  readonly action?: string | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  /** `operator`, `nobody`, or the id of an account or a token: only what that actor did. */
  readonly actor?: string | undefined;
  readonly limit?: number | undefined;
  readonly cursor?: string | undefined;
}

/** How many days before its end a token is said to end soon, on the overview and in Tokens. */
export const MANAGE_ENDING_SOON_DAYS = 7;

/** How many of each kind of thing that needs a look the summary names (ADR-0183). */
export const MANAGE_ATTENTION_MAX = 20;

/**
 * `GET <prefix>/summary`: the installation at a glance, for the overview of the administrators'
 * pages (ADR-0183). The counts of the people, the tokens that have not ended and the directory's
 * packs, each `null` where the server has none of them; and what needs a look, each kind at most
 * `MANAGE_ATTENTION_MAX`: the enabled people who have not chosen a password, by email, the
 * tokens that end within `MANAGE_ENDING_SOON_DAYS`, soonest first, and the packs whose index
 * failed, by owner and then by name. The counts say how many there are past those named.
 */
export const restManageSummarySchema = z.object({
  people: z.nullable(z.object({ total: count, admins: count, disabled: count, waiting: count })),
  tokens: z.nullable(z.object({ total: count, publish: count, ending: count })),
  packs: z.nullable(z.object({ total: count, ready: count, indexing: count, failed: count })),
  attention: z.object({
    waiting: z.array(restLocalAccountSchema),
    ending: z.array(restPackTokenSchema),
    failed: z.array(z.object({ address: z.string(), errorCode: z.nullable(z.string()) })),
  }),
});

export type RestManageSummary = z.infer<typeof restManageSummarySchema>;
export type RestAccountGrant = z.infer<typeof restAccountGrantSchema>;
export type RestLocalAccount = z.infer<typeof restLocalAccountSchema>;
export type RestLocalAccounts = z.infer<typeof restLocalAccountsSchema>;
export type RestLocalAccountItem = z.infer<typeof restLocalAccountItemSchema>;
export type RestLocalAccountPassword = z.infer<typeof restLocalAccountPasswordSchema>;
export type RestAuditEvent = z.infer<typeof restAuditEventSchema>;
export type RestAuditEvents = z.infer<typeof restAuditEventsSchema>;
