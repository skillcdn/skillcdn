import type { RestDirectoryPack, RestLocalAccount, RestPackToken } from "@skillcdn/core";
import { parseAddress } from "@skillcdn/core";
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
import { EventRow, useTokenLabels } from "./record.js";
import {
  Failure,
  isAbsent,
  Lead,
  packName,
  Row,
  Rows,
  useAccounts,
  useDirectoryPacks,
  useManage,
  useManageWords,
  usePackTokens,
} from "./shared.js";
import { endingOf } from "./tokens.js";

// Overview (ADR-0175): where the area opens. The server at a glance in three tiles, people,
// tokens and packs, each a way to its section; what needs a look, from what the sections list
// already; and the last few events of the record as sentences. Nothing here is asked of the
// server that the sections do not ask too.

/** How many events of the record the overview shows. */
const LATEST = 5;

/** How many things that need a look are shown at first, and how many more each time. */
export const ATTENTION_PAGE = 10;

/** Something that needs a look: a person without a password, a token near its end, a pack that failed. */
export type Attention =
  | { readonly kind: "waiting"; readonly person: RestLocalAccount }
  | { readonly kind: "ending" | "ended"; readonly token: RestPackToken }
  | { readonly kind: "failed"; readonly pack: RestDirectoryPack };

/**
 * What needs a look, at a moment: the enabled people who have not chosen a password, the tokens
 * that ended or end within a week, soonest first, and the packs whose index failed.
 */
export function attentionOf(
  people: readonly RestLocalAccount[],
  tokens: readonly RestPackToken[],
  packs: readonly RestDirectoryPack[],
  now: Date,
): readonly Attention[] {
  const waiting = people
    .filter((person) => person.disabledAt === null && person.passwordMustChange)
    .map((person) => ({ kind: "waiting", person }) as const);
  const ending = tokens
    .flatMap((token) => {
      const end = endingOf(token, now);
      return end === undefined
        ? []
        : [{ kind: end === "soon" ? "ending" : "ended", token } as const];
    })
    .sort((a, b) => (a.token.expiresAt ?? "").localeCompare(b.token.expiresAt ?? ""));
  const failed = packs
    .filter((pack) => pack.index?.status === "failed")
    .map((pack) => ({ kind: "failed", pack }) as const);
  return [...waiting, ...ending, ...failed];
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
  const accounts = useAccounts();
  const tokens = usePackTokens();
  const packs = useDirectoryPacks();
  const now = useNow();

  const people = accounts.state === "ready" ? accounts.value.items : undefined;
  const agents = tokens.state === "ready" ? tokens.value.items : undefined;
  const served = packs.state === "ready" ? packs.value.items : undefined;
  // A part the server does not have, no tokens or no packs of its own, is left out.
  const noTokens = tokens.state === "error" && isAbsent(tokens.error);
  const noPacks = packs.state === "error" && isAbsent(packs.error);
  const loading =
    accounts.state === "loading" || tokens.state === "loading" || packs.state === "loading";

  const ends = (agents ?? []).map((token) => endingOf(token, now));
  const index = (served ?? []).map((pack) => pack.index?.status);
  const count = (values: readonly unknown[], value: unknown) =>
    values.filter((candidate) => candidate === value).length;

  return (
    <>
      <Lead>{o.lead}</Lead>
      {accounts.state === "error" && <Failure error={accounts.error} onRetry={accounts.reload} />}
      {loading ? (
        <Skeleton lines={3} label={t.common.loading} />
      ) : (
        <>
          <nav className={styles.tiles} aria-label={o.tiles}>
            {people !== undefined && (
              <Tile
                href={manageHref("people")}
                icon={<PeopleIcon />}
                title={w.sections.people}
                count={o.people.count(people.length)}
                facts={[
                  o.people.admins(people.filter((person) => person.role === "admin").length),
                  ...[people.filter((person) => person.disabledAt !== null).length]
                    .filter((disabled) => disabled > 0)
                    .map(o.people.disabled),
                ]}
              />
            )}
            {agents !== undefined && (
              <Tile
                href={manageHref("tokens")}
                icon={<KeyIcon />}
                title={w.sections.tokens}
                count={o.tokens.count(agents.length)}
                facts={[
                  o.tokens.publish(agents.filter((token) => token.may === "publish").length),
                  ...(count(ends, "soon") > 0 ? [o.tokens.ending(count(ends, "soon"))] : []),
                  ...(count(ends, "ended") > 0 ? [o.tokens.ended(count(ends, "ended"))] : []),
                  ...(count(ends, "soon") + count(ends, "ended") === 0 ? [o.tokens.none] : []),
                ]}
              />
            )}
            {served !== undefined && (
              <Tile
                href={manageHref("packs")}
                icon={<PackIcon />}
                title={w.sections.packs}
                count={o.packs.count(served.length)}
                facts={[
                  o.packs.ready(count(index, "ready")),
                  ...(count(index, "pending") + count(index, "indexing") > 0
                    ? [o.packs.indexing(count(index, "pending") + count(index, "indexing"))]
                    : []),
                  ...(count(index, "failed") > 0 ? [o.packs.failed(count(index, "failed"))] : []),
                ]}
              />
            )}
          </nav>
          <Attentions
            items={attentionOf(
              people ?? [],
              noTokens ? [] : (agents ?? []),
              noPacks ? [] : (served ?? []),
              now,
            )}
          />
        </>
      )}
      <Latest />
    </>
  );
}

/** What needs a look, as rows each with the way to it; a quiet line where there is nothing. */
function Attentions(props: { readonly items: readonly Attention[] }) {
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
            item.pack.index?.errorCode == null ? null : (
              <span key="code">{a.code(item.pack.index.errorCode)}</span>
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
  const labels = useTokenLabels();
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
              <EventRow key={event.id} event={event} labels={labels} withDay />
            ))}
          </Rows>
        ))}
    </section>
  );
}
