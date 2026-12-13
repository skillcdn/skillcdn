import { and, desc, eq, gte, lt, or, sql } from "drizzle-orm";
import { type Database, drizzleOf } from "../client.js";
import { auditEvents } from "../schema.js";

// The audit record (ADR-0170): what was done through the doors of a deployment, and who was
// refused at them. A row is written once. Nothing here changes one, and only its age removes it.

/** Who acted: the operator's token, a signed-in account, a token somebody made, or nobody. */
export const AUDIT_ACTOR_KINDS = ["operator", "account", "token", "nobody"] as const;
export type AuditActorKind = (typeof AUDIT_ACTOR_KINDS)[number];

/** How it ended: it was done, it was refused, or the deployment failed at it. */
export const AUDIT_OUTCOMES = ["done", "refused", "failed"] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

/** A few facts about an event: flat and small. The caller keeps every secret out of it. */
export type AuditDetails = Readonly<Record<string, string | number | boolean | null>>;

export interface AuditEventRecord {
  readonly id: string;
  readonly createdAt: Date;
  readonly actorKind: AuditActorKind;
  /** The account's or the token's id, where the actor has one. */
  readonly actorId: string | null;
  /** What the actor is called, where it has a name. */
  readonly actorLabel: string | null;
  readonly clientAddress: string | null;
  readonly clientCountry: string | null;
  readonly action: string;
  /** What it was done on: an address, an id, a name. */
  readonly target: string | null;
  readonly outcome: AuditOutcome;
  readonly details: AuditDetails;
}

export interface AuditEventInput {
  readonly actorKind: AuditActorKind;
  readonly actorId?: string | undefined;
  readonly actorLabel?: string | undefined;
  readonly clientAddress?: string | undefined;
  readonly clientCountry?: string | undefined;
  readonly action: string;
  readonly target?: string | undefined;
  readonly outcome: AuditOutcome;
  readonly details?: AuditDetails | undefined;
  readonly now: Date;
}

const columns = {
  id: auditEvents.id,
  createdAt: auditEvents.createdAt,
  actorKind: auditEvents.actorKind,
  actorId: auditEvents.actorId,
  actorLabel: auditEvents.actorLabel,
  clientAddress: auditEvents.clientAddress,
  clientCountry: auditEvents.clientCountry,
  action: auditEvents.action,
  target: auditEvents.target,
  outcome: auditEvents.outcome,
  details: auditEvents.details,
};

/** Writes one event. */
export async function recordAuditEvent(
  database: Database,
  input: AuditEventInput,
): Promise<AuditEventRecord> {
  const [row] = await drizzleOf(database)
    .insert(auditEvents)
    .values({
      actorKind: input.actorKind,
      actorId: input.actorId ?? null,
      actorLabel: input.actorLabel ?? null,
      clientAddress: input.clientAddress ?? null,
      clientCountry: input.clientCountry ?? null,
      action: input.action,
      target: input.target ?? null,
      outcome: input.outcome,
      details: input.details ?? {},
      createdAt: input.now,
    })
    .returning(columns);
  if (row === undefined) {
    throw new Error("the audit event was not written");
  }
  return row;
}

/** Where a page of events ended: the event the next page begins after. */
export interface AuditPosition {
  readonly createdAt: Date;
  readonly id: string;
}

export interface AuditQuery {
  /** Only the actions that begin so: `pack_token.` for everything about the tokens of packs. */
  readonly actionPrefix?: string | undefined;
  /** Only the events at this time or after it. */
  readonly from?: Date | undefined;
  /** Only the events before this time. */
  readonly to?: Date | undefined;
  /** Only the events of one kind of actor: `operator` for what the operator did. */
  readonly actorKind?: AuditActorKind | undefined;
  /** Only the events of one actor with an id: an account, or a token. */
  readonly actorId?: string | undefined;
  /** Only the events older than this one, in the order of the list: the last of the page before. */
  readonly after?: AuditPosition | undefined;
  readonly limit: number;
}

/** The events, newest first; those of one instant in the order of their ids, newest first too. */
export async function listAuditEvents(
  database: Database,
  query: AuditQuery,
): Promise<AuditEventRecord[]> {
  const { actionPrefix, from, to, actorKind, actorId, after } = query;
  return drizzleOf(database)
    .select(columns)
    .from(auditEvents)
    .where(
      and(
        actionPrefix === undefined
          ? undefined
          : sql`starts_with(${auditEvents.action}, ${actionPrefix})`,
        from === undefined ? undefined : gte(auditEvents.createdAt, from),
        to === undefined ? undefined : lt(auditEvents.createdAt, to),
        actorKind === undefined ? undefined : eq(auditEvents.actorKind, actorKind),
        actorId === undefined ? undefined : eq(auditEvents.actorId, actorId),
        after === undefined
          ? undefined
          : or(
              lt(auditEvents.createdAt, after.createdAt),
              and(eq(auditEvents.createdAt, after.createdAt), lt(auditEvents.id, after.id)),
            ),
      ),
    )
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .limit(query.limit);
}

/** Removes the events older than a time, and says how many there were. */
export async function deleteAuditEventsBefore(database: Database, before: Date): Promise<number> {
  const rows = await drizzleOf(database)
    .delete(auditEvents)
    .where(lt(auditEvents.createdAt, before))
    .returning({ id: auditEvents.id });
  return rows.length;
}
