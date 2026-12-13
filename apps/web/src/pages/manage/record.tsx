import type { RestAuditEvent, RestAuditQuery } from "@skillcdn/core";
import { type FormEvent, useId, useState } from "react";
import { manageApi } from "../../api/client.js";
import { resourceKeys } from "../../api/keys.js";
import { useMorePages } from "../../api/use-more-pages.js";
import { useResource } from "../../api/use-resource.js";
import { Badge, Button, EmptyState, Skeleton } from "../../components/ui.js";
import { useI18n } from "../../i18n/index.js";
import type { ManageMessages } from "../../i18n/messages/manage-en.js";
import styles from "./manage.module.css";
import { Failure, isAbsent, Table, useManage, useManageWords } from "./shared.js";

// Record (ADR-0175): the audit record, newest first, a page at a time, with the filters the
// route offers and no other: the start of an action's name and a range of days.

/** How many events a page holds. */
const EVENTS_PAGE = 50;

/** The kinds of action the filter offers, by the start of their names; the first is all of them. */
export const RECORD_KINDS = [
  { kind: "all", prefix: undefined },
  { kind: "account", prefix: "account." },
  { kind: "grant", prefix: "grant." },
  { kind: "pack_token", prefix: "pack_token." },
  { kind: "pack", prefix: "pack." },
  { kind: "index", prefix: "index." },
  { kind: "operator", prefix: "operator." },
] as const;
type RecordKind = (typeof RECORD_KINDS)[number]["kind"];

/** What an event says was done, in words; the action's own name where the table has none. */
export function actionText(w: ManageMessages, action: string): string {
  return w.record.actions[action] ?? action;
}

/** Who acted, in words. */
export function actorText(w: ManageMessages, actor: RestAuditEvent["actor"]): string {
  switch (actor.kind) {
    case "operator":
      return w.record.actors.operator;
    case "account":
      return actor.label === null ? w.record.actors.nobody : w.record.actors.account(actor.label);
    case "token":
      return w.record.actors.token(actor.label ?? actor.id ?? "");
    case "nobody":
      return w.record.actors.nobody;
  }
}

/** The query a choice of filters asks: only what was chosen. */
export function queryOf(kind: RecordKind, from: string, to: string): RestAuditQuery {
  const prefix = RECORD_KINDS.find((candidate) => candidate.kind === kind)?.prefix;
  return {
    ...(prefix === undefined ? {} : { action: prefix }),
    ...(from === "" ? {} : { from }),
    ...(to === "" ? {} : { to }),
  };
}

export function AuditRecord() {
  const w = useManageWords();
  const r = w.record;
  const id = useId();
  const [kind, setKind] = useState<RecordKind>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [query, setQuery] = useState<RestAuditQuery>({});

  const apply = (event: FormEvent) => {
    event.preventDefault();
    setQuery(queryOf(kind, from, to));
  };
  const filtered = Object.keys(query).length > 0;

  return (
    <>
      <p className={styles.lead}>{r.lead}</p>
      <form className={styles.form} onSubmit={apply} aria-label={r.filters.what}>
        <div className={styles.filters}>
          <div className={styles.field}>
            <label htmlFor={`${id}-kind`}>{r.filters.what}</label>
            <select
              id={`${id}-kind`}
              className={styles.control}
              value={kind}
              onChange={(event) => setKind(event.target.value as RecordKind)}
            >
              {RECORD_KINDS.map((option) => (
                <option key={option.kind} value={option.kind}>
                  {r.filters.kinds[option.kind]}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.field}>
            <label htmlFor={`${id}-from`}>{r.filters.from}</label>
            <input
              id={`${id}-from`}
              className={styles.control}
              type="date"
              aria-describedby={`${id}-hint`}
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </div>
          <div className={styles.field}>
            <label htmlFor={`${id}-to`}>{r.filters.to}</label>
            <input
              id={`${id}-to`}
              className={styles.control}
              type="date"
              aria-describedby={`${id}-hint`}
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          </div>
          <div className={styles.actions}>
            <Button type="submit" size="sm" variant="primary">
              {r.filters.show}
            </Button>
            <Button
              size="sm"
              disabled={!filtered && kind === "all" && from === "" && to === ""}
              onClick={() => {
                setKind("all");
                setFrom("");
                setTo("");
                setQuery({});
              }}
            >
              {r.filters.clear}
            </Button>
          </div>
        </div>
        <p id={`${id}-hint`} className={styles.hint}>
          {r.filters.hint}
        </p>
      </form>
      {/* A list of its own for each choice of filters, read from its first page. */}
      <Events key={JSON.stringify(query)} query={query} filtered={filtered} />
    </>
  );
}

function Events(props: { readonly query: RestAuditQuery; readonly filtered: boolean }) {
  const { t } = useI18n();
  const w = useManageWords();
  const r = w.record;
  const { user } = useManage();
  const query = { ...props.query, limit: EVENTS_PAGE };
  const first = useResource(
    resourceKeys.manage(user.login, `audit ${JSON.stringify(props.query)}`),
    (signal) => manageApi.auditEvents(query, signal),
  );
  const more = useMorePages((cursor, signal) =>
    manageApi.auditEvents({ ...query, cursor }, signal),
  );

  if (first.state === "loading") {
    return <Skeleton lines={6} label={t.common.loading} />;
  }
  if (first.state === "error") {
    return isAbsent(first.error) ? (
      <EmptyState title={r.unavailable.title}>{r.unavailable.body}</EmptyState>
    ) : (
      <Failure error={first.error} onRetry={first.reload} />
    );
  }
  const pages = [first.value, ...more.pages];
  const events = pages.flatMap((page) => page.items);
  const cursor = pages.at(-1)?.nextCursor ?? null;
  if (events.length === 0) {
    return (
      <EmptyState title={r.none.title}>{props.filtered ? r.none.filtered : r.none.body}</EmptyState>
    );
  }
  return (
    <>
      <Table
        head={[r.table.when, r.table.who, r.table.what, r.table.on, r.table.from, r.table.outcome]}
      >
        {events.map((event) => (
          <tr key={event.id}>
            <td data-label={r.table.when}>{w.dayTime(event.createdAt)}</td>
            <td data-label={r.table.who}>{actorText(w, event.actor)}</td>
            <td data-label={r.table.what}>
              {w.record.actions[event.action] === undefined ? (
                <code className={styles.mono}>{event.action}</code>
              ) : (
                actionText(w, event.action)
              )}
            </td>
            <td data-label={r.table.on}>
              {event.target === null ? (
                <span className={styles.muted}>{r.nowhere}</span>
              ) : (
                <span className={styles.mono}>{event.target}</span>
              )}
            </td>
            <td data-label={r.table.from}>
              {event.client.address === null ? (
                <span className={styles.muted}>{r.nowhere}</span>
              ) : (
                <span className={styles.mono}>
                  {event.client.address}
                  {event.client.country === null ? "" : ` · ${event.client.country}`}
                </span>
              )}
            </td>
            <td data-label={r.table.outcome}>
              <Badge
                tone={
                  event.outcome === "done"
                    ? "success"
                    : event.outcome === "refused"
                      ? "warning"
                      : "danger"
                }
              >
                {r.outcomes[event.outcome]}
              </Badge>
            </td>
          </tr>
        ))}
      </Table>
      {more.error !== undefined && <Failure error={more.error} />}
      {cursor !== null && (
        <div className={styles.more}>
          <Button size="sm" disabled={more.loading} onClick={() => more.loadMore(cursor)}>
            {more.loading ? t.common.loading : r.more}
          </Button>
        </div>
      )}
    </>
  );
}
