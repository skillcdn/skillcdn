import type { RestAuditEvent, RestAuditQuery } from "@skillcdn/core";
import { type ReactNode, useId, useRef, useState } from "react";
import { manageApi } from "../../api/client.js";
import { resourceKeys } from "../../api/keys.js";
import { useMorePages } from "../../api/use-more-pages.js";
import { useResource } from "../../api/use-resource.js";
import { Badge, Button, cx, EmptyState, Skeleton } from "../../components/ui.js";
import { dayStart, When } from "../../components/when.js";
import { useI18n } from "../../i18n/index.js";
import type { ManageMessages, RecordEvent, RecordWho } from "../../i18n/messages/manage-en.js";
import account from "../account.module.css";
import {
  GrantIcon,
  IndexIcon,
  KeyIcon,
  LockIcon,
  PackIcon,
  PeopleIcon,
  RecordIcon,
  ShieldIcon,
  SignInIcon,
  VersionsIcon,
} from "./icons.js";
import styles from "./manage.module.css";
import {
  DayGroups,
  Failure,
  isAbsent,
  packName,
  Row,
  reachText,
  useAccounts,
  useManage,
  useManageWords,
  usePackTokens,
  useSettled,
} from "./shared.js";

// Record (ADR-0175): the audit record, newest first, a page at a time, under a heading for each
// day. Each event is a sentence, who did what to what, with the moment, where it came from and,
// for what was refused or failed, a mark in the colour of danger. The filters are the route's
// own: the kind of action, who acted, and a range of days, the reader's days as the list's
// headings are (ADR-0185).

/** How many events a page holds. */
const EVENTS_PAGE = 20;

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

/** What an event says was done, in a word or two; the action's own name where there are none. */
export function actionText(w: ManageMessages, action: string): string {
  return w.record.actions[action] ?? action;
}

/** The first characters of an id, enough to tell one from another. */
const shortId = (id: string): string => id.slice(0, 8);

/**
 * Who acted, as a sentence names them: an account by its email, a token by the label the event
 * kept, else by the first characters of its id.
 */
export function actorOf(event: Pick<RestAuditEvent, "actor">): RecordWho {
  const { actor } = event;
  switch (actor.kind) {
    case "operator":
      return { kind: "operator" };
    case "nobody":
      return { kind: "nobody" };
    case "account":
      return actor.label === null ? { kind: "nobody" } : { kind: "account", name: actor.label };
    case "token": {
      const name = actor.label ?? (actor.id === null ? undefined : shortId(actor.id));
      return name === undefined ? { kind: "nobody" } : { kind: "token", name };
    }
  }
}

/** What an event was done to, in words, and, for a token gone since, the id it had. */
export interface EventTarget {
  readonly on: string | null;
  readonly reach: string | null;
  readonly may: "read" | "publish" | null;
  /** The id of a token the event kept no label of. */
  readonly gone: string | null;
  /** For who reads packs: what it was set to, and whether for an owner or one pack. */
  readonly visibility?: RecordEvent["visibility"];
}

const textOf = (value: unknown): string | null => (typeof value === "string" ? value : null);

/**
 * What an event was done to: a person by their email, a pack by its name, a token by the label
 * the event kept, else by its id; a grant with what it reaches and allows.
 */
export function targetOf(
  w: ManageMessages,
  event: Pick<RestAuditEvent, "action" | "target" | "details">,
): EventTarget {
  const nothing = { on: null, reach: null, may: null, gone: null };
  if (event.action === "pack.visibility_set") {
    // The target is the scope: an owner, `/local/<owner>`, or a pack under it.
    const [, , owner = null, name] = (event.target ?? "").split("/");
    const to = event.details.visibility;
    return {
      ...nothing,
      on: name === undefined ? owner : `${owner}/${name}`,
      visibility:
        to === "public" || to === "private" || to === null
          ? { to: to ?? "unset", owner: name === undefined }
          : null,
    };
  }
  const [kind] = event.action.split(".");
  switch (kind) {
    case "account":
      return { ...nothing, on: event.target };
    case "grant": {
      const address = textOf(event.details.address);
      const may = event.details.may;
      return {
        ...nothing,
        on: event.target,
        reach: address === null ? null : reachText(w, address),
        may: may === "read" || may === "publish" ? may : null,
      };
    }
    case "pack_token": {
      const label = textOf(event.details.label);
      return {
        ...nothing,
        on: label,
        gone: label === null && event.target !== null ? shortId(event.target) : null,
      };
    }
    case "pack":
    case "index":
      return { ...nothing, on: event.target === null ? null : packName(event.target) };
    default:
      return { ...nothing, on: event.target };
  }
}

/** An event as one sentence, in the reader's language. */
export function eventSentence(w: ManageMessages, event: RestAuditEvent): string {
  const target = targetOf(w, event);
  return w.record.sentence({
    action: event.action,
    who: actorOf(event),
    on: target.on,
    reach: target.reach,
    may: target.may,
    visibility: target.visibility ?? null,
    done: event.outcome === "done",
    named: actionText(w, event.action),
  });
}

/** The drawing of an event's kind. */
function EventIcon(props: { readonly action: string }) {
  const { action } = props;
  if (action.startsWith("account.sign") || action === "account.password_changed") {
    return <SignInIcon />;
  }
  if (action === "pack.restored") {
    return <VersionsIcon />;
  }
  if (action === "pack.visibility_set") {
    return <LockIcon />;
  }
  const icons: Record<string, () => ReactNode> = {
    account: PeopleIcon,
    grant: GrantIcon,
    pack_token: KeyIcon,
    pack: PackIcon,
    index: IndexIcon,
    operator: ShieldIcon,
  };
  const Icon = icons[action.split(".")[0] ?? ""] ?? RecordIcon;
  return <Icon />;
}

/**
 * One event as a row: its drawing, the sentence, and, quieter, when, from where and, for a
 * token the event kept no label of, the id it had. What was refused or failed is marked in the colour of
 * danger; what was done is not marked at all.
 */
export function EventRow(props: {
  readonly event: RestAuditEvent;
  /** Whether the day is said with the time: in a list that has no heading for each day. */
  readonly withDay?: boolean;
}) {
  const w = useManageWords();
  const r = w.record;
  const { event } = props;
  const failed = event.outcome !== "done";
  const target = targetOf(w, event);
  const from = event.client.address;
  return (
    <Row
      icon={<EventIcon action={event.action} />}
      tone={failed ? "danger" : undefined}
      iconLabel={actionText(w, event.action)}
      title={
        <>
          <span className={styles.sentence}>{eventSentence(w, event)}</span>
          {event.outcome !== "done" && <Badge tone="danger">{r.outcomes[event.outcome]}</Badge>}
        </>
      }
      lines={[
        <>
          <When iso={event.createdAt} show={props.withDay === true ? "moment" : "time"} />
          {from !== null && (
            <span className={styles.mono}>
              {event.client.country === null ? from : `${from} · ${event.client.country}`}
            </span>
          )}
          {target.gone !== null && <span>{r.goneToken(target.gone)}</span>}
        </>,
      ]}
    />
  );
}

/**
 * The query a choice of filters asks: only what was chosen, and the days as the moments they
 * begin and end in the reader's time zone, the end being the start of the day after, which the
 * route leaves out (ADR-0185).
 */
export function queryOf(kind: RecordKind, from: string, to: string, who = ""): RestAuditQuery {
  const prefix = RECORD_KINDS.find((candidate) => candidate.kind === kind)?.prefix;
  return {
    ...(prefix === undefined ? {} : { action: prefix }),
    ...(from === "" ? {} : { from: dayStart(from).toISOString() }),
    ...(to === "" ? {} : { to: dayStart(to, 1).toISOString() }),
    ...(who === "" ? {} : { actor: who }),
  };
}

export function AuditRecord() {
  const w = useManageWords();
  const r = w.record;
  const f = r.filters;
  const id = useId();
  const [kind, setKind] = useState<RecordKind>("all");
  const [who, setWho] = useState("");
  // The name of who was chosen, which stays offered while a search finds others.
  const [whoName, setWhoName] = useState("");
  const [find, setFind] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const query = queryOf(kind, from, to, who);
  const filtered = Object.keys(query).length > 0;
  // The people and tokens to choose from, a page of each, which the server finds as the person
  // types once there are more than a page.
  const found = useSettled(find.trim());
  const question = { query: found };
  const accounts = useAccounts(question);
  const tokens = usePackTokens(question);
  const people = accounts.items;
  const agents = tokens.error !== undefined && isAbsent(tokens.error) ? [] : tokens.items;
  const wide = useRef(false);
  if (found === "" && (accounts.total > people.length || tokens.total > tokens.items.length)) {
    wide.current = true;
  }
  const chosenElsewhere =
    who !== "" &&
    !["operator", "nobody"].includes(who) &&
    !people.some((person) => person.id === who) &&
    !agents.some((token) => token.id === who);

  return (
    <>
      <p className={account.lead}>{r.lead}</p>
      {/* Each choice applies at once: there is nothing to send. */}
      <form
        className={styles.filters}
        aria-label={f.label}
        onSubmit={(event) => event.preventDefault()}
      >
        <div className={styles.filter}>
          <label htmlFor={`${id}-kind`}>{f.kind}</label>
          <select
            id={`${id}-kind`}
            className={styles.control}
            value={kind}
            onChange={(event) => setKind(event.target.value as RecordKind)}
          >
            {RECORD_KINDS.map((option) => (
              <option key={option.kind} value={option.kind}>
                {f.kinds[option.kind]}
              </option>
            ))}
          </select>
        </div>
        {(wide.current || find !== "") && (
          <div className={styles.filter}>
            <label htmlFor={`${id}-find`}>{f.find}</label>
            <input
              id={`${id}-find`}
              type="search"
              className={styles.control}
              autoComplete="off"
              spellCheck={false}
              value={find}
              onChange={(event) => setFind(event.target.value)}
            />
          </div>
        )}
        <div className={styles.filter}>
          <label htmlFor={`${id}-who`}>{f.who}</label>
          <select
            id={`${id}-who`}
            className={styles.control}
            value={who}
            onChange={(event) => {
              setWho(event.target.value);
              setWhoName(event.target.selectedOptions[0]?.textContent ?? "");
            }}
          >
            <option value="">{f.everyone}</option>
            <option value="operator">{f.operator}</option>
            {chosenElsewhere && <option value={who}>{whoName}</option>}
            {people.length > 0 && (
              <optgroup label={f.people}>
                {people.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.email}
                  </option>
                ))}
              </optgroup>
            )}
            {agents.length > 0 && (
              <optgroup label={f.tokens}>
                {agents.map((token) => (
                  <option key={token.id} value={token.id}>
                    {token.label}
                  </option>
                ))}
              </optgroup>
            )}
            <option value="nobody">{f.nobody}</option>
          </select>
        </div>
        {/* The two days wrap together, so that neither is left on a row alone. */}
        <div className={styles.filterDates}>
          <div className={cx(styles.filter, styles.filterDate)}>
            <label htmlFor={`${id}-from`}>{f.from}</label>
            <input
              id={`${id}-from`}
              className={styles.control}
              type="date"
              value={from}
              max={to === "" ? undefined : to}
              onChange={(event) => setFrom(event.target.value)}
            />
          </div>
          <div className={cx(styles.filter, styles.filterDate)}>
            <label htmlFor={`${id}-to`}>{f.to}</label>
            <input
              id={`${id}-to`}
              className={styles.control}
              type="date"
              value={to}
              min={from === "" ? undefined : from}
              onChange={(event) => setTo(event.target.value)}
            />
          </div>
        </div>
        {filtered && (
          <Button
            size="sm"
            variant="ghost"
            className={styles.filterClear}
            onClick={() => {
              setKind("all");
              setWho("");
              setFind("");
              setFrom("");
              setTo("");
            }}
          >
            {f.clear}
          </Button>
        )}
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
      <DayGroups items={events} row={(event) => <EventRow key={event.id} event={event} />} />
      {more.error !== undefined && <Failure error={more.error} />}
      {cursor !== null && (
        <div className={styles.more}>
          <Button disabled={more.loading} onClick={() => more.loadMore(cursor)}>
            {more.loading ? t.common.loading : r.more}
          </Button>
        </div>
      )}
    </>
  );
}
