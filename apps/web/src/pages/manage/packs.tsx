import {
  type Address,
  formatAddress,
  type PackVisibility,
  parseAddress,
  type RestDirectoryPack,
  type RestPackVersion,
  type RestPublication,
  type RestPublisher,
} from "@skillcdn/core";
import { type ReactNode, useState } from "react";
import { type ApiError, manageApi } from "../../api/client.js";
import { resourceKeys } from "../../api/keys.js";
import { useMorePages } from "../../api/use-more-pages.js";
import { useResource } from "../../api/use-resource.js";
import { useFirstShown } from "../../components/first-shown.js";
import { ArrowIcon, Badge, Button, EmptyState, Skeleton } from "../../components/ui.js";
import { useNow, When, whenText } from "../../components/when.js";
import { useI18n } from "../../i18n/index.js";
import type { ManageMessages } from "../../i18n/messages/manage-en.js";
import { Link } from "../../navigation.js";
import { manageHref } from "../../router.js";
import account from "../account.module.css";
import { AlertIcon, ChevronIcon, IndexIcon, PackIcon, VersionsIcon } from "./icons.js";
import styles from "./manage.module.css";
import {
  Confirm,
  DayGroups,
  Failure,
  failureOf,
  isAbsent,
  Lead,
  packName,
  Row,
  Rows,
  SECTION_HEADING,
  shortCommit,
  useDirectoryPacks,
  useManage,
  useManageWords,
} from "./shared.js";
import {
  defaultOf,
  fromText,
  OwnerVisibility,
  PackVisibilitySection,
  packOf,
  packQuestion,
  VisibilityBadge,
} from "./visibility.js";

// Packs (ADR-0175): the directory's packs as rows, each with what is served, when it was
// published and by whom, how far it is indexed and who reads it (ADR-0180), with who reads each
// owner's packs and the record of publications under them by day; and one pack's page: its
// facts in small tiles, who reads it and the way to change that, its versions with the one in
// place marked and a way to put another back, its own publications, and, apart at the end in
// the colour of danger, the way to withdraw it.

/** How many rows of the record of publications a page holds. */
const PUBLICATIONS_PAGE = 20;

/** How many packs the list shows at first, and how many more each time it is asked for more. */
export const PACKS_PAGE = 20;

/** Who published, as the phrase after the moment: "by the operator", "with the token …". */
export function publisherText(w: ManageMessages, by: RestPublisher | null): string {
  if (by === null) {
    return w.packs.by.unknown;
  }
  switch (by.kind) {
    case "operator":
      return w.packs.by.operator;
    case "token":
      return by.account === null
        ? w.packs.by.token(by.label)
        : w.packs.by.tokenOf(by.label, by.account.name ?? by.account.email);
    case "account":
      return w.packs.by.account(by.label);
  }
}

/** Who did something to a pack, at the head of a sentence. */
function publisherSubject(w: ManageMessages, by: RestPublisher): string {
  const who = w.packs.publications.who;
  switch (by.kind) {
    case "operator":
      return who.operator;
    case "token":
      return who.token(by.label);
    case "account":
      return who.account(by.label);
  }
}

/** A publication as a sentence: who did what to which pack, or tried to. */
export function publicationSentence(w: ManageMessages, row: RestPublication): string {
  const k = w.packs.publications;
  const forms = row.outcome === "refused" ? k.tried : k.did;
  return `${publisherSubject(w, row.by)} ${forms[row.action](packName(row.address))}`;
}

/** The tone of an index's state: indexed, under way, failed, or none. */
const indexTone = (pack: RestDirectoryPack) => {
  const status = pack.index?.status;
  return status === "ready"
    ? "success"
    : status === "failed"
      ? "danger"
      : status === undefined
        ? "neutral"
        : "warning";
};

function IndexBadge(props: { readonly pack: RestDirectoryPack }) {
  const w = useManageWords();
  const status = props.pack.index?.status;
  return (
    <Badge tone={indexTone(props.pack)}>
      {status === undefined ? w.packs.index.none : w.packs.index[status]}
    </Badge>
  );
}

function filesText(w: ManageMessages, version: RestPackVersion): string {
  return w.packs.files(version.files, w.size(version.bytes));
}

/** When the tree in place was published and by whom, or that it was not published here. */
function Published(props: { readonly version: RestPackVersion | null }) {
  const w = useManageWords();
  const { version } = props;
  if (version === null) {
    return <span>{w.packs.notPublished}</span>;
  }
  return (
    <>
      {version.publishedAt !== null && <When iso={version.publishedAt} say={w.packs.published} />}
      <span className={styles.clip}>{publisherText(w, version.publishedBy)}</span>
    </>
  );
}

export function Packs() {
  const { t } = useI18n();
  const w = useManageWords();
  const k = w.packs;
  const packs = useDirectoryPacks();
  const page = useFirstShown(packs.state === "ready" ? packs.value.items : [], PACKS_PAGE);

  if (packs.state === "error" && isAbsent(packs.error)) {
    return (
      <>
        <Lead>{k.lead}</Lead>
        <EmptyState title={k.unavailable.title}>{k.unavailable.body}</EmptyState>
      </>
    );
  }
  return (
    <>
      <Lead>{k.lead}</Lead>
      {packs.state === "loading" && <Skeleton lines={4} label={t.common.loading} />}
      {packs.state === "error" && <Failure error={packs.error} onRetry={packs.reload} />}
      {packs.state === "ready" &&
        (packs.value.items.length === 0 ? (
          <EmptyState title={k.none.title}>{k.none.body}</EmptyState>
        ) : (
          <>
            <Rows label={k.list}>
              {page.shown.map((pack) => (
                <PackRow key={pack.address} pack={pack} />
              ))}
            </Rows>
            {page.more}
            {packs.value.truncated && <p className={account.hint}>{k.truncated}</p>}
            <OwnerVisibility directory={packs.value} onChanged={packs.reload} />
          </>
        ))}
      <Publications />
    </>
  );
}

/** One pack as a row: its name, its index, what is served, and when it was published. */
function PackRow(props: { readonly pack: RestDirectoryPack }) {
  const w = useManageWords();
  const k = w.packs;
  const { pack } = props;
  const parsed = parseAddress(pack.address);
  const href = manageHref("packs", parsed.ok ? parsed.value : undefined);
  const name = packName(pack.address);
  const failed = pack.index?.status === "failed";
  return (
    <Row
      icon={<PackIcon />}
      tone={failed ? "danger" : undefined}
      title={
        <>
          <Link className={styles.rowLink} href={href}>
            {name}
          </Link>
          <IndexBadge pack={pack} />
          {pack.visibility !== undefined && <VisibilityBadge value={pack.visibility.effective} />}
        </>
      }
      lines={[
        <>
          {pack.visibility !== undefined && (
            <span>{fromText(w, pack.address, pack.visibility)}</span>
          )}
          {pack.published !== null && <span>{filesText(w, pack.published)}</span>}
          {pack.commit === null ? (
            <span>{k.noCommit}</span>
          ) : (
            <span className={styles.mono} title={pack.commit}>
              {shortCommit(pack.commit)}
            </span>
          )}
          {failed && pack.index?.errorCode != null && (
            <span className={styles.textDanger}>{pack.index.errorCode}</span>
          )}
        </>,
        <Published key="published" version={pack.published} />,
      ]}
      action={
        <Link
          className={styles.ghostLink}
          href={href}
          aria-label={k.manageLabel(pack.address.replace(/^\//, ""))}
        >
          {k.manage}
          <ChevronIcon />
        </Link>
      }
    />
  );
}

/** The drawing of what was done to a pack. */
function PublicationIcon(props: { readonly row: RestPublication }) {
  if (props.row.outcome === "refused") {
    return <AlertIcon />;
  }
  return props.row.action === "restore" ? <VersionsIcon /> : <PackIcon />;
}

/** One publication as a row: the sentence, and, quieter, when, from where and what changed. */
function PublicationRow(props: { readonly row: RestPublication }) {
  const w = useManageWords();
  const k = w.packs.publications;
  const { row } = props;
  const refused = row.outcome === "refused";
  return (
    <Row
      icon={<PublicationIcon row={row} />}
      tone={refused ? "danger" : undefined}
      title={
        <>
          <span className={styles.sentence}>{publicationSentence(w, row)}</span>
          {refused && <Badge tone="danger">{k.refused}</Badge>}
          {row.outcome === "unchanged" && <Badge>{k.unchanged}</Badge>}
        </>
      }
      lines={[
        <>
          <When iso={row.createdAt} show="time" />
          {row.clientAddress !== null && <span className={styles.mono}>{row.clientAddress}</span>}
          {row.commitAfter !== null && row.commitBefore !== row.commitAfter && (
            <span className={styles.mono}>
              {row.commitBefore === null
                ? shortCommit(row.commitAfter)
                : k.commits(shortCommit(row.commitBefore), shortCommit(row.commitAfter))}
            </span>
          )}
          {row.files !== null && row.bytes !== null && (
            <span>{w.packs.files(row.files, w.size(row.bytes))}</span>
          )}
          {refused && row.reason !== null && (
            <span className={styles.textDanger}>{k.because(row.reason)}</span>
          )}
        </>,
      ]}
    />
  );
}

/**
 * The record of publications, newest first under a heading for each day, a page at a time: of
 * every pack, or of one. Not shown where the deployment takes no published packs, whose route
 * is then nothing.
 */
function Publications(props: { readonly address?: string }) {
  const { t } = useI18n();
  const w = useManageWords();
  const k = w.packs.publications;
  const { user } = useManage();
  const query = { address: props.address, limit: PUBLICATIONS_PAGE };
  const first = useResource(
    resourceKeys.manage(user.login, `publications ${props.address ?? ""}`),
    (signal) => manageApi.publications(query, signal),
  );
  const more = useMorePages((cursor, signal) =>
    manageApi.publications({ ...query, before: cursor }, signal),
  );

  if (first.state === "error" && isAbsent(first.error)) {
    return null;
  }
  const pages = first.state === "ready" ? [first.value, ...more.pages] : [];
  const rows: RestPublication[] = pages.flatMap((page) => page.items);
  const cursor = pages.at(-1)?.nextCursor ?? null;
  const heading = `publications-${props.address ?? "all"}`;

  return (
    <section className={styles.section} aria-labelledby={heading}>
      <div className={styles.sectionHead}>
        <h3 id={heading} className={account.subheading}>
          {props.address === undefined ? k.title : w.packs.pack.record}
        </h3>
        {props.address === undefined && <p className={account.hint}>{k.lead}</p>}
      </div>
      {first.state === "loading" && <Skeleton lines={3} label={t.common.loading} />}
      {first.state === "error" && <Failure error={first.error} onRetry={first.reload} />}
      {first.state === "ready" &&
        (rows.length === 0 ? (
          <EmptyState title={k.none.title}>{k.none.body}</EmptyState>
        ) : (
          <>
            <DayGroups items={rows} row={(row) => <PublicationRow key={row.id} row={row} />} />
            {more.error !== undefined && <Failure error={more.error} />}
            {cursor !== null && (
              <div className={styles.more}>
                <Button disabled={more.loading} onClick={() => more.loadMore(cursor)}>
                  {more.loading ? t.common.loading : k.more}
                </Button>
              </div>
            )}
          </>
        ))}
    </section>
  );
}

/** A question asked before a version is put back or the pack withdrawn. */
type Asked =
  | { readonly kind: "restore"; readonly version: RestPackVersion }
  | { readonly kind: "withdraw" }
  | { readonly kind: "visibility"; readonly setting: PackVisibility | null };

/** One fact of a pack in a small tile: what it is, and its value. */
function Fact(props: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className={styles.factTile}>
      <dt>{props.label}</dt>
      <dd>{props.children}</dd>
    </div>
  );
}

/**
 * One pack of the directory: its address with the way to its page and to index it now, its
 * facts, its versions, its own publications, and the way to withdraw it, apart at the end.
 */
export function PackPage(props: { readonly pack: Address }) {
  const { t, language } = useI18n();
  const w = useManageWords();
  const k = w.packs.pack;
  const packs = useDirectoryPacks();
  const now = useNow();
  const address = formatAddress(props.pack);
  const name = address.replace(/^\//, "");
  const [asked, setAsked] = useState<Asked>();
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<ApiError>();
  const [said, setSaid] = useState("");
  const [indexing, setIndexing] = useState(false);
  const [indexSaid, setIndexSaid] = useState("");
  const [changes, setChanges] = useState(0);

  const head = (actions?: ReactNode) => (
    <>
      <Link className={styles.back} href={manageHref("packs")}>
        {k.back}
      </Link>
      <div className={styles.pageHead}>
        <h2 id={SECTION_HEADING} className={styles.pageTitle} tabIndex={-1}>
          {name}
        </h2>
        {actions}
      </div>
    </>
  );

  if (packs.state === "loading") {
    return (
      <>
        {head()}
        <Skeleton lines={5} label={t.common.loading} />
      </>
    );
  }
  if (packs.state === "error") {
    return (
      <>
        {head()}
        {isAbsent(packs.error) ? (
          <EmptyState title={k.notFound.title}>{k.notFound.body}</EmptyState>
        ) : (
          <Failure error={packs.error} onRetry={packs.reload} />
        )}
      </>
    );
  }
  const pack = packs.value.items.find((item) => item.address === address);
  if (pack === undefined) {
    return (
      <>
        {head()}
        <EmptyState title={k.notFound.title}>{k.notFound.body}</EmptyState>
      </>
    );
  }

  /** Runs what is done to the pack; once it is done, says so and reads the pack again. */
  const run = (work: () => Promise<unknown>, done: string) => {
    if (working) {
      return;
    }
    setWorking(true);
    setFailure(undefined);
    setSaid("");
    work().then(
      () => {
        setWorking(false);
        setAsked(undefined);
        setSaid(done);
        setChanges((count) => count + 1);
        packs.reload();
      },
      (error: unknown) => {
        setWorking(false);
        setFailure(failureOf(error));
      },
    );
  };

  const indexNow = () => {
    setIndexing(true);
    setIndexSaid("");
    setFailure(undefined);
    manageApi.indexAddressNow(props.pack).then(
      (answer) => {
        setIndexing(false);
        setIndexSaid(answer.queued ? k.queued : k.alreadyQueued);
      },
      (error: unknown) => {
        setIndexing(false);
        setFailure(failureOf(error));
      },
    );
  };

  /** A version as people know it: when it was published, else its name. */
  const whenOf = (version: RestPackVersion): string =>
    version.publishedAt === null
      ? version.id
      : whenText(t, language, version.publishedAt, now, true);
  const published = pack.published;
  return (
    <>
      {head(
        <div className={styles.pageActions}>
          <Link className={styles.openLink} href={address}>
            {k.openPage}
            <ArrowIcon />
          </Link>
          <Button disabled={indexing} onClick={indexNow}>
            <IndexIcon />
            {indexing ? k.indexing : k.indexNow}
          </Button>
        </div>,
      )}
      <p className="visually-hidden" role="status">
        {said}
      </p>
      {said !== "" && <p className={styles.said}>{said}</p>}
      {indexSaid !== "" && (
        <p className={styles.said} role="status">
          {indexSaid}
        </p>
      )}
      {failure !== undefined && asked === undefined && <Failure error={failure} />}

      <dl className={styles.factTiles} aria-label={k.facts}>
        <Fact label={w.packs.commit}>
          {pack.commit === null ? (
            <span className={styles.quiet}>{w.packs.noCommit}</span>
          ) : (
            <span className={styles.mono} title={pack.commit}>
              {shortCommit(pack.commit)}
            </span>
          )}
        </Fact>
        <Fact label={w.packs.sizeTitle}>
          {published === null ? (
            <span className={styles.quiet}>{w.packs.unknown}</span>
          ) : (
            filesText(w, published)
          )}
        </Fact>
        <Fact label={k.lastPublished}>
          {published === null || published.publishedAt === null ? (
            <span className={styles.quiet}>{w.packs.notPublished}</span>
          ) : (
            <When iso={published.publishedAt} />
          )}
        </Fact>
        <Fact label={w.packs.index.title}>
          <IndexBadge pack={pack} />
        </Fact>
      </dl>

      {pack.visibility !== undefined && (
        // Drawn again from what the server says once a change is read back.
        <PackVisibilitySection
          key={`${pack.visibility.own}`}
          pack={pack}
          visibility={pack.visibility}
          fallback={defaultOf(packs.value)}
          working={working}
          onAsk={(setting) => {
            setFailure(undefined);
            setAsked({ kind: "visibility", setting });
          }}
        />
      )}

      {published === null ? (
        <p className={account.hint}>{k.notPublished}</p>
      ) : (
        <section className={styles.section} aria-labelledby="pack-versions">
          <div className={styles.sectionHead}>
            <h3 id="pack-versions" className={account.subheading}>
              {k.versions.title}
            </h3>
            <p className={account.hint}>{k.versions.lead}</p>
          </div>
          <Rows>
            <VersionRow version={published} current />
            {pack.versions.map((version) => (
              <VersionRow
                key={version.id}
                version={version}
                action={
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={k.versions.restoreLabel(whenOf(version))}
                    disabled={working}
                    onClick={() => {
                      setFailure(undefined);
                      setAsked({ kind: "restore", version });
                    }}
                  >
                    {k.versions.restore}
                  </Button>
                }
              />
            ))}
          </Rows>
          {pack.versions.length === 0 && <p className={account.hint}>{k.versions.none}</p>}
        </section>
      )}

      {/* Read again from its first page after each change, as a list of its own. */}
      <Publications key={changes} address={address} />

      {published !== null && (
        <section className={styles.dangerZone} aria-labelledby="pack-withdraw">
          <div className={styles.dangerText}>
            <h3 id="pack-withdraw" className={account.subheading}>
              {k.withdraw.title}
            </h3>
            <p>{k.withdraw.lead}</p>
          </div>
          <Button
            className={styles.danger}
            disabled={working}
            onClick={() => {
              setFailure(undefined);
              setAsked({ kind: "withdraw" });
            }}
          >
            {k.withdraw.action}
          </Button>
        </section>
      )}

      {asked !== undefined && asked.kind === "visibility" && pack.visibility !== undefined && (
        <VisibilityConfirm
          question={packQuestion(
            w,
            address,
            pack.visibility,
            defaultOf(packs.value),
            asked.setting,
          )}
          working={working}
          failure={failure}
          onClose={() => {
            setAsked(undefined);
            setFailure(undefined);
          }}
          onConfirm={(said) =>
            run(() => manageApi.setPackVisibility(packOf(address), asked.setting), said)
          }
        />
      )}
      {asked !== undefined && asked.kind !== "visibility" && (
        <Confirm
          title={
            asked.kind === "restore" ? k.versions.confirmTitle(name) : k.withdraw.confirmTitle(name)
          }
          body={
            asked.kind === "restore"
              ? k.versions.confirmBody(whenOf(asked.version))
              : k.withdraw.confirmBody
          }
          confirm={asked.kind === "restore" ? k.versions.confirm : k.withdraw.confirm}
          tone={asked.kind === "restore" ? "change" : "danger"}
          working={working}
          failure={failure}
          onClose={() => {
            setAsked(undefined);
            setFailure(undefined);
          }}
          onConfirm={() =>
            asked.kind === "restore"
              ? run(() => manageApi.restorePack(props.pack, asked.version.id), k.said.restored)
              : run(() => manageApi.withdrawPack(props.pack), k.said.withdrawn)
          }
        />
      )}
    </>
  );
}

/** The question before a pack's setting changes, as {@link packQuestion} puts it. */
function VisibilityConfirm(props: {
  readonly question: ReturnType<typeof packQuestion>;
  readonly working: boolean;
  readonly failure: ApiError | undefined;
  readonly onConfirm: (said: string) => void;
  readonly onClose: () => void;
}) {
  const { question } = props;
  return (
    <Confirm
      title={question.title}
      body={question.body}
      confirm={question.confirm}
      tone={question.tone}
      working={props.working}
      failure={props.failure}
      onConfirm={() => props.onConfirm(question.said)}
      onClose={props.onClose}
    />
  );
}

/** One version of a pack as a row: when and by whom it was published, and what it holds. */
function VersionRow(props: {
  readonly version: RestPackVersion;
  readonly current?: boolean;
  readonly action?: ReactNode;
}) {
  const w = useManageWords();
  const k = w.packs.pack.versions;
  const { version } = props;
  return (
    <Row
      icon={<VersionsIcon />}
      tone={props.current === true ? "current" : undefined}
      title={
        <>
          {version.publishedAt === null ? (
            <span className={styles.mono}>{version.id}</span>
          ) : (
            <When iso={version.publishedAt} say={w.packs.published} className={styles.strong} />
          )}
          {props.current === true && <Badge tone="success">{k.current}</Badge>}
        </>
      }
      lines={[
        <>
          <span className={styles.clip}>{publisherText(w, version.publishedBy)}</span>
          {version.commit !== null && (
            <span className={styles.mono} title={version.commit}>
              {shortCommit(version.commit)}
            </span>
          )}
          <span>{filesText(w, version)}</span>
        </>,
      ]}
      action={props.action}
    />
  );
}
