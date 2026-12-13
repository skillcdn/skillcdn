import type { RestLocalAccount, RestManageSummary, RestPackToken } from "@skillcdn/core";
import { MANAGE_ATTENTION_MAX, parseAddress } from "@skillcdn/core";
import type { ReactNode } from "react";
import { manageApi } from "../../api/client.js";
import { resourceKeys } from "../../api/keys.js";
import { useResource } from "../../api/use-resource.js";
import { useFirstShown } from "../../components/first-shown.js";
import { Skeleton } from "../../components/ui.js";
import { useNow, When } from "../../components/when.js";
import { useI18n } from "../../i18n/index.js";
import { Link } from "../../navigation.js";
import { manageHref } from "../../router.js";
import account from "../account.module.css";
import { CheckIcon, ChevronIcon, KeyIcon, PackIcon, PeopleIcon } from "./icons.js";
import styles from "./manage.module.css";
import { EventRow } from "./record.js";
import {
  Failure,
  isAbsent,
  Lead,
  packName,
  Row,
  Rows,
  useManage,
  useManageWords,
} from "./shared.js";
import { endingOf } from "./tokens.js";

// Overview (ADR-0175): where the area opens. The server at a glance in three tiles, people,
// tokens and packs, each a way to its section; what needs a look; and the last few events of the
// record as sentences. The tiles and what needs a look are the server's summary (ADR-0183):
// nothing here reads a list.

/** How many events of the record the overview shows. */
const LATEST = 5;

/** How many things that need a look are shown at first, and how many more each time. */
export const ATTENTION_PAGE = 10;

/** A pack whose index failed, as the summary names it. */
type FailedPack = RestManageSummary["attention"]["failed"][number];

/** Something that needs a look: a person without a password, a token near its end, a pack that failed. */
export type Attention =
  | { readonly kind: "waiting"; readonly person: RestLocalAccount }
  | { readonly kind: "ending" | "ended"; readonly token: RestPackToken }
  | { readonly kind: "failed"; readonly pack: FailedPack };

/**
 * What needs a look, at a moment, from the server's summary: the enabled people who have not
 * chosen a password, the tokens that end within a week or ended since, soonest first, and the
 * packs whose index failed.
 */
export function attentionOf(summary: RestManageSummary, now: Date): readonly Attention[] {
  const { attention } = summary;
  const waiting = attention.waiting.map((person) => ({ kind: "waiting", person }) as const);
  const ending = attention.ending.flatMap((token) => {
    const end = endingOf(token, now);
    return end === undefined ? [] : [{ kind: end === "soon" ? "ending" : "ended", token } as const];
  });
  const failed = attention.failed.map((pack) => ({ kind: "failed", pack }) as const);
  return [...waiting, ...ending, ...failed];
}

/** Whether the summary names fewer of a kind than there are, which the sections list whole. */
export function attentionCut(summary: RestManageSummary): boolean {
  const { attention } = summary;
  return (
    (summary.people?.waiting ?? 0) > attention.waiting.length ||
    (summary.tokens?.ending ?? 0) > attention.ending.length ||
    (summary.packs?.failed ?? 0) > attention.failed.length
  );
}

/** A tile of the server at a glance: what it counts, how many, a line under it, and the way in. */
function Tile(props: {
  readonly href: string;
  readonly icon: ReactNode;
  readonly title: string;
  readonly count: string;
  readonly facts: readonly string[];
}) {
  return (
    <Link className={styles.tile} href={props.href}>
      <span className={styles.tileHead}>
        <span className={styles.tileIcon}>{props.icon}</span>
        <span className={styles.tileTitle}>{props.title}</span>
        <ChevronIcon />
      </span>
      <strong className={styles.tileCount}>{props.count}</strong>
      <span className={styles.tileFacts}>
        {props.facts.map((fact) => (
          <span key={fact}>{fact}</span>
        ))}
      </span>
    </Link>
  );
}

export function Overview() {
  const { t } = useI18n();
  const w = useManageWords();
  const o = w.overview;
  const { user } = useManage();
  const summary = useResource(resourceKeys.manage(user.login, "summary"), (signal) =>
    manageApi.summary(signal),
  );
  const now = useNow();
  const summed = summary.state === "ready" ? summary.value : undefined;
  const { people, tokens, packs } = summed ?? {};
  // A token that ended since the summary was read is no longer one that ends soon.
  const ended =
    summed?.attention.ending.filter((token) => endingOf(token, now) === "ended").length ?? 0;
  const soon = Math.max(0, (tokens?.ending ?? 0) - ended);

  return (
    <>
      <Lead>{o.lead}</Lead>
      {summary.state === "error" && <Failure error={summary.error} onRetry={summary.reload} />}
      {summary.state === "loading" && <Skeleton lines={3} label={t.common.loading} />}
      {summed !== undefined && (
        <>
          {/* A part the server does not have, no accounts, tokens or packs of its own, is left out. */}
          <nav className={styles.tiles} aria-label={o.tiles}>
            {people != null && (
              <Tile
                href={manageHref("people")}
                icon={<PeopleIcon />}
                title={w.sections.people}
                count={o.people.count(people.total)}
                facts={[
                  o.people.admins(people.admins),
                  ...(people.disabled > 0 ? [o.people.disabled(people.disabled)] : []),
                ]}
              />
            )}
            {tokens != null && (
              <Tile
                href={manageHref("tokens")}
                icon={<KeyIcon />}
                title={w.sections.tokens}
                count={o.tokens.count(tokens.total)}
                facts={[
                  o.tokens.publish(tokens.publish),
                  ...(soon > 0 ? [o.tokens.ending(soon)] : []),
                  ...(ended > 0 ? [o.tokens.ended(ended)] : []),
                  ...(soon + ended === 0 ? [o.tokens.none] : []),
                ]}
              />
            )}
            {packs != null && (
              <Tile
                href={manageHref("packs")}
                icon={<PackIcon />}
                title={w.sections.packs}
                count={o.packs.count(packs.total)}
                facts={[
                  o.packs.ready(packs.ready),
                  ...(packs.indexing > 0 ? [o.packs.indexing(packs.indexing)] : []),
                  ...(packs.failed > 0 ? [o.packs.failed(packs.failed)] : []),
                ]}
              />
            )}
          </nav>
          <Attentions items={attentionOf(summed, now)} cut={attentionCut(summed)} />
        </>
      )}
      <Latest />
    </>
  );
}

/** What needs a look, as rows each with the way to it; a quiet line where there is nothing. */
function Attentions(props: { readonly items: readonly Attention[]; readonly cut: boolean }) {
  const w = useManageWords();
  const a = w.overview.attention;
  const page = useFirstShown(props.items, ATTENTION_PAGE);
  return (
    <section className={styles.section} aria-labelledby="manage-attention">
      <h3 id="manage-attention" className={account.subheading}>
        {a.title}
      </h3>
      {props.items.length === 0 ? (
        <div className={styles.allClear}>
          <span className={styles.allClearIcon}>
            <CheckIcon />
          </span>
          <div>
            <p className={styles.allClearTitle}>{a.none}</p>
            <p className={account.hint}>{a.noneBody}</p>
          </div>
        </div>
      ) : (
        <>
          <Rows label={a.label}>
            {page.shown.map((item) => (
              <AttentionRow key={keyOf(item)} item={item} />
            ))}
          </Rows>
          {page.more}
          {props.cut && <p className={account.hint}>{a.notAll(MANAGE_ATTENTION_MAX)}</p>}
        </>
      )}
    </section>
  );
}

const keyOf = (item: Attention): string =>
  item.kind === "waiting"
    ? `person-${item.person.id}`
    : item.kind === "failed"
      ? `pack-${item.pack.address}`
      : `token-${item.token.id}`;

/** One thing that needs a look: what it is, why, and the way to it. */
function AttentionRow(props: { readonly item: Attention }) {
  const w = useManageWords();
  const a = w.overview.attention;
  const { item } = props;
  const view = (href: string, what: string) => (
    <Link className={styles.ghostLink} href={href} aria-label={a.viewLabel(what)}>
      {a.view}
      <ChevronIcon />
    </Link>
  );
  switch (item.kind) {
    case "waiting": {
      const title = a.waiting(item.person.name ?? item.person.email);
      return (
        <Row
          icon={<PeopleIcon />}
          tone="warning"
          title={<span className={styles.sentence}>{title}</span>}
          lines={[
            <>
              {item.person.name === null ? null : (
                <span className={styles.clip}>{item.person.email}</span>
              )}
              <When iso={item.person.createdAt} show="day" say={a.added} />
            </>,
          ]}
          action={view(manageHref("people"), title)}
        />
      );
    }
    case "ending":
    case "ended": {
      const title = item.kind === "ending" ? a.ending(item.token.label) : a.ended(item.token.label);
      return (
        <Row
          icon={<KeyIcon />}
          tone={item.kind === "ended" ? "danger" : "warning"}
          title={<span className={styles.sentence}>{title}</span>}
          lines={[
            item.token.expiresAt === null ? null : (
              <When
                key="ends"
                iso={item.token.expiresAt}
                say={item.kind === "ended" ? w.tokens.endedAt : w.tokens.ends}
              />
            ),
          ]}
          action={view(manageHref("tokens"), title)}
        />
      );
    }
    case "failed": {
      const name = packName(item.pack.address);
      const title = a.failed(name);
      const parsed = parseAddress(item.pack.address);
      return (
        <Row
          icon={<PackIcon />}
          tone="danger"
          title={<span className={styles.sentence}>{title}</span>}
          lines={[
            item.pack.errorCode === null ? null : (
              <span key="code">{a.code(item.pack.errorCode)}</span>
            ),
          ]}
          action={view(manageHref("packs", parsed.ok ? parsed.value : undefined), title)}
        />
      );
    }
  }
}

/** The last few events of the record, with the way to the whole of it. */
function Latest() {
  const w = useManageWords();
  const l = w.overview.latest;
  const { user } = useManage();
  const latest = useResource(resourceKeys.manage(user.login, "audit latest"), (signal) =>
    manageApi.auditEvents({ limit: LATEST }, signal),
  );
  if (latest.state === "error" && isAbsent(latest.error)) {
    return null;
  }
  return (
    <section className={styles.section} aria-labelledby="manage-latest">
      <div className={styles.sectionHeadRow}>
        <h3 id="manage-latest" className={account.subheading}>
          {l.title}
        </h3>
        <Link className={styles.ghostLink} href={manageHref("record")}>
          {l.all}
          <ChevronIcon />
        </Link>
      </div>
      {latest.state === "loading" && <Skeleton lines={3} label={w.overview.latest.title} />}
      {latest.state === "error" && <Failure error={latest.error} onRetry={latest.reload} />}
      {latest.state === "ready" &&
        (latest.value.items.length === 0 ? (
          <p className={account.hint}>{w.record.none.body}</p>
        ) : (
          <Rows label={l.title}>
            {latest.value.items.map((event) => (
              <EventRow key={event.id} event={event} withDay />
            ))}
          </Rows>
        ))}
    </section>
  );
}
