import type { Clock } from "@skillcdn/core";
import {
  type AuditActorKind,
  type AuditDetails,
  type AuditEventRecord,
  type AuditOutcome,
  type AuditPosition,
  type Database,
  listAuditEvents,
  recordAuditEvent,
} from "@skillcdn/db";
import type { Logger } from "../logger.js";

// The audit record (ADR-0170): what was done through the doors of a deployment, by whom, from
// where and how it ended, and who was refused at them. One helper writes it, so that every
// route says the same things the same way; nothing changes an event, and only its age removes
// one.

/**
 * What an event can say was done: `<what it was done to>.<what was done>`, whatever the
 * outcome, which the event names beside it. A new action is one line here and one row of the
 * table in `deploy/README.md`.
 */
export const AUDIT_ACTIONS = [
  /** A request to the admin API that presented another token than the operator's, or none. */
  "operator.refused",
  "list_entry.added",
  "list_entry.removed",
  "purge.done",
  "showcase_entry.written",
  "showcase_entry.removed",
  "organization.written",
  "organization.removed",
  "media.uploaded",
  "media.removed",
  "image.written",
  "image.removed",
  "legal_document.written",
  "legal_document.removed",
  "pack_token.made",
  "pack_token.ended",
  /** A pack published to the directory, or an upload refused for what it held (ADR-0182). */
  "pack.published",
  "pack.restored",
  "pack.withdrawn",
  /** Who reads an owner's packs or one pack, set or taken back to the level above (ADR-0180). */
  "pack.visibility_set",
  /** An account of the installation signed in (ADR-0171). */
  "account.signed_in",
  /** A sign-in that was refused: a wrong email or password, or the right one of a disabled account. */
  "account.sign_in_refused",
  /** An account set a password of its own: its first, or another. */
  "account.password_changed",
  "account.made",
  "account.changed",
  /** An account was given a password the server made, which ended its sessions. */
  "account.password_reset",
  "account.disabled",
  "account.enabled",
  /** What an account may read, given or taken away (ADR-0172). */
  "grant.made",
  "grant.removed",
  "index.requested",
  "vectors.imported",
  /** A route that changes something and has not said what: the event names its method and path. */
  "operation.unnamed",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/**
 * Who acted: the operator, known by the operator's token alone; a signed-in account; a token
 * somebody made; or nobody the deployment knows.
 */
export type AuditActor =
  | { readonly kind: "operator" }
  | { readonly kind: "account"; readonly id: string; readonly label?: string | undefined }
  | { readonly kind: "token"; readonly id: string; readonly label?: string | undefined }
  | { readonly kind: "nobody" };

export const OPERATOR: AuditActor = { kind: "operator" };
export const NOBODY: AuditActor = { kind: "nobody" };

/** Where a request came from: its client address and the place a trusted proxy named. */
export interface AuditClient {
  readonly address?: string | undefined;
  readonly country?: string | undefined;
}

export interface AuditEvent {
  readonly actor: AuditActor;
  readonly client?: AuditClient | undefined;
  readonly action: AuditAction;
  /** What it was done on: an address, an id, a name. */
  readonly target?: string | undefined;
  readonly outcome: AuditOutcome;
  /**
   * A few facts worth reading later: flat, small, and never a secret. Not a token, a password
   * or a header, nor a part of one: an event is read by whoever reads the record.
   */
  readonly details?: AuditDetails | undefined;
}

/** What a route said of the event its request will leave (`records` and `noted` of the HTTP layer). */
export interface AuditNote {
  readonly action: AuditAction;
  readonly target?: string | undefined;
  readonly details?: AuditDetails | undefined;
}

/** Who acted, as the list is asked for it: a kind without an id, or one actor by its id. */
export type AuditActorFilter = { readonly kind: "operator" | "nobody" } | { readonly id: string };

/** The actor a list is asked for, from what a request wrote: `operator`, `nobody` or an id. */
export function parseAuditActor(text: string): AuditActorFilter | undefined {
  if (text === "operator" || text === "nobody") {
    return { kind: text };
  }
  return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(text) ? { id: text } : undefined;
}

/** A page of the record, newest first, and where the next begins; `null` at the end. */
export interface AuditPage {
  readonly items: readonly AuditEventRecord[];
  readonly nextCursor: string | null;
}

export interface AuditListQuery {
  readonly actionPrefix?: string | undefined;
  readonly from?: Date | undefined;
  readonly to?: Date | undefined;
  /** Who acted: the operator, nobody the deployment knows, or an account or a token by its id. */
  readonly actor?: AuditActorFilter | undefined;
  /** The `nextCursor` of the page before. */
  readonly cursor?: AuditPosition | undefined;
  readonly limit: number;
}

/** How much of a text an event holds: a name or an address, not everything a request can write. */
const MAX_TEXT = 300;
const MAX_DETAILS = 16;
/**
 * A detail by one of these names is left out, whatever it holds: what would be written under
 * such a name is what an event must never hold. A net under the rule, not the rule.
 */
const SECRET_NAME = /token|secret|password|authorization|cookie/i;

const cut = (text: string): string => (text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) : text);

/** Where a page ended, as the text a client hands back; and the reverse. */
export function formatAuditCursor(position: AuditPosition): string {
  return `${position.createdAt.getTime()}_${position.id}`;
}

export function parseAuditCursor(text: string): AuditPosition | undefined {
  const match = /^(\d{1,15})_([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(text);
  if (match?.[1] === undefined || match[2] === undefined) {
    return undefined;
  }
  return { createdAt: new Date(Number(match[1])), id: match[2] };
}

export class Audit {
  readonly #database: Database;
  readonly #clock: Clock;
  readonly #logger: Logger;

  constructor(options: {
    readonly database: Database;
    readonly clock: Clock;
    readonly logger: Logger;
  }) {
    this.#database = options.database;
    this.#clock = options.clock;
    this.#logger = options.logger;
  }

  /**
   * Writes one event. It never rejects: what the event is about has happened already, so an
   * event the database did not take is written to the log, whole, where it is not lost.
   */
  async record(event: AuditEvent): Promise<void> {
    const details: Record<string, string | number | boolean | null> = {};
    const dropped: string[] = [];
    for (const [name, value] of Object.entries(event.details ?? {})) {
      if (SECRET_NAME.test(name) || Object.keys(details).length >= MAX_DETAILS) {
        dropped.push(name);
      } else if (typeof value === "string") {
        details[name] = cut(value);
      } else {
        details[name] = typeof value === "number" && !Number.isFinite(value) ? null : value;
      }
    }
    if (dropped.length > 0) {
      this.#logger.error(
        { action: event.action, dropped },
        "an audit event was given details it does not hold: fix the route that wrote them",
      );
    }
    const actor: { kind: AuditActorKind; id?: string | undefined; label?: string | undefined } =
      event.actor;
    const row = {
      actorKind: actor.kind,
      actorId: actor.id === undefined ? undefined : cut(actor.id),
      actorLabel: actor.label === undefined ? undefined : cut(actor.label),
      clientAddress: event.client?.address,
      clientCountry: event.client?.country,
      action: event.action,
      target: event.target === undefined ? undefined : cut(event.target),
      outcome: event.outcome,
      details,
    };
    try {
      await recordAuditEvent(this.#database, { ...row, now: this.#clock.now() });
    } catch (error) {
      this.#logger.error({ err: error, event: row }, "an audit event was not written");
    }
  }

  /** A page of the record, newest first. */
  async list(query: AuditListQuery): Promise<AuditPage> {
    const found = await listAuditEvents(this.#database, {
      actionPrefix: query.actionPrefix,
      from: query.from,
      to: query.to,
      actorKind: query.actor !== undefined && "kind" in query.actor ? query.actor.kind : undefined,
      actorId: query.actor !== undefined && "id" in query.actor ? query.actor.id : undefined,
      after: query.cursor,
      limit: query.limit + 1,
    });
    const items = found.slice(0, query.limit);
    const last = items.at(-1);
    return {
      items,
      nextCursor: found.length > query.limit && last !== undefined ? formatAuditCursor(last) : null,
    };
  }
}
