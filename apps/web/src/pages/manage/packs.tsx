import {
  type Address,
  formatAddress,
  parseAddress,
  type RestDirectoryPack,
  type RestPackVersion,
  type RestPublication,
  type RestPublisher,
} from "@skillcdn/core";
import { useState } from "react";
import { type ApiError, manageApi } from "../../api/client.js";
import { resourceKeys } from "../../api/keys.js";
import { useMorePages } from "../../api/use-more-pages.js";
import { useResource } from "../../api/use-resource.js";
import { Badge, Button, EmptyState, Skeleton } from "../../components/ui.js";
import { useI18n } from "../../i18n/index.js";
import type { ManageMessages } from "../../i18n/messages/manage-en.js";
import { Link } from "../../navigation.js";
import { manageHref } from "../../router.js";
import styles from "./manage.module.css";
import {
  Confirm,
  Failure,
  failureOf,
  isAbsent,
  shortCommit,
  Table,
  useDirectoryPacks,
  useManage,
  useManageWords,
} from "./shared.js";

// Packs (ADR-0175): the directory's packs with what is served and what was published, the
// record of publications below them, and one pack's page with its versions, a version put
// back, the pack withdrawn and indexed now.

/** How many rows of the record of publications a page holds. */
const PUBLICATIONS_PAGE = 25;

/** Who published, in words. */
export function publisherText(w: ManageMessages, by: RestPublisher | null): string {
  if (by === null) {
    return w.packs.unknown;
  }
  switch (by.kind) {
    case "operator":
      return w.packs.by.operator;
    case "token":
      return w.packs.by.token(by.label);
    case "account":
      return w.packs.by.account(by.label);
  }
}

/** When and by whom the tree in place was published, or that it was not published here. */
function publishedText(w: ManageMessages, version: RestPackVersion | null): string {
  if (version === null) {
    return w.packs.notPublished;
  }
  return version.publishedAt === null
    ? publisherText(w, version.publishedBy)
    : w.packs.publishedBy(w.dayTime(version.publishedAt), publisherText(w, version.publishedBy));
}

function IndexBadge(props: { readonly pack: RestDirectoryPack }) {
  const w = useManageWords();
  const status = props.pack.index?.status;
  if (status === undefined) {
    return <Badge>{w.packs.index.none}</Badge>;
  }
  const tone = status === "ready" ? "success" : status === "failed" ? "danger" : "warning";
  return (
    <Badge tone={tone}>
      {w.packs.index[status]}
      {status === "failed" && props.pack.index?.errorCode !== null
        ? ` (${props.pack.index?.errorCode})`
        : ""}
    </Badge>
  );
}

function filesText(w: ManageMessages, version: RestPackVersion | null): string {
  return version === null ? w.packs.unknown : w.packs.files(version.files, w.size(version.bytes));
}

export function Packs() {
  const { t } = useI18n();
  const w = useManageWords();
  const k = w.packs;
  const packs = useDirectoryPacks();

  if (packs.state === "error" && isAbsent(packs.error)) {
    return (
      <>
        <p className={styles.lead}>{k.lead}</p>
        <EmptyState title={k.unavailable.title}>{k.unavailable.body}</EmptyState>
      </>
    );
  }
  return (
    <>
      <p className={styles.lead}>{k.lead}</p>
      {packs.state === "loading" && <Skeleton lines={4} label={t.common.loading} />}
      {packs.state === "error" && <Failure error={packs.error} onRetry={packs.reload} />}
      {packs.state === "ready" &&
        (packs.value.items.length === 0 ? (
          <EmptyState title={k.none.title}>{k.none.body}</EmptyState>
        ) : (
          <>
            <Table
              head={[k.table.pack, k.table.commit, k.table.files, k.table.published, k.table.index]}
            >
              {packs.value.items.map((pack) => {
                const parsed = parseAddress(pack.address);
                return (
                  <tr key={pack.address}>
                    <td data-label={k.table.pack}>
                      <Link
                        className={styles.mono}
                        href={manageHref("packs", parsed.ok ? parsed.value : undefined)}
                        aria-label={k.manageLabel(pack.address.replace(/^\//, ""))}
                      >
                        {pack.address.replace(/^\/local\//, "")}
                      </Link>
                    </td>
                    <td data-label={k.table.commit}>
                      {pack.commit === null ? (
                        <span className={styles.muted}>{k.noCommit}</span>
                      ) : (
                        <span className={styles.mono}>{shortCommit(pack.commit)}</span>
                      )}
                    </td>
                    <td data-label={k.table.files}>{filesText(w, pack.published)}</td>
                    <td data-label={k.table.published}>{publishedText(w, pack.published)}</td>
                    <td data-label={k.table.index}>
                      <IndexBadge pack={pack} />
                    </td>
                  </tr>
                );
              })}
            </Table>
            {packs.value.truncated && <p className={styles.hint}>{k.truncated}</p>}
          </>
        ))}
      <Publications />
    </>
  );
}

/**
 * The record of publications, newest first, a page at a time: of every pack, or of one. Not
 * shown where the deployment takes no published packs, whose route is then nothing.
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

  return (
    <section className={styles.part} aria-labelledby={`publications-${props.address ?? "all"}`}>
      <h3 id={`publications-${props.address ?? "all"}`} className={styles.subheading}>
        {props.address === undefined ? k.title : w.packs.pack.record}
      </h3>
      {props.address === undefined && <p className={styles.hint}>{k.lead}</p>}
      {first.state === "loading" && <Skeleton lines={3} label={t.common.loading} />}
      {first.state === "error" && <Failure error={first.error} onRetry={first.reload} />}
      {first.state === "ready" &&
        (rows.length === 0 ? (
          <EmptyState title={k.none.title}>{k.none.body}</EmptyState>
        ) : (
          <>
            <Table
              head={[
                k.table.when,
                ...(props.address === undefined ? [k.table.pack] : []),
                k.table.what,
                k.table.by,
                k.table.from,
                k.table.result,
              ]}
            >
              {rows.map((row) => (
                <tr key={row.id}>
                  <td data-label={k.table.when}>{w.dayTime(row.createdAt)}</td>
                  {props.address === undefined && (
                    <td data-label={k.table.pack}>
                      <span className={styles.mono}>{row.address.replace(/^\/local\//, "")}</span>
                    </td>
                  )}
                  <td data-label={k.table.what}>{k.actions[row.action]}</td>
                  <td data-label={k.table.by}>{publisherText(w, row.by)}</td>
                  <td data-label={k.table.from}>
                    {row.clientAddress === null ? (
                      <span className={styles.muted}>{k.nowhere}</span>
                    ) : (
                      <span className={styles.mono}>{row.clientAddress}</span>
                    )}
                  </td>
                  <td data-label={k.table.result}>
                    <Badge
                      tone={
                        row.outcome === "refused"
                          ? "danger"
                          : row.outcome === "withdrawn"
                            ? "warning"
                            : "neutral"
                      }
                    >
                      {row.outcome === "refused" && row.reason !== null
                        ? k.refusedBecause(row.reason)
                        : k.outcomes[row.outcome]}
                    </Badge>
                  </td>
                </tr>
              ))}
            </Table>
            {more.error !== undefined && <Failure error={more.error} />}
            {cursor !== null && (
              <div className={styles.more}>
                <Button size="sm" disabled={more.loading} onClick={() => more.loadMore(cursor)}>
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
  | { readonly kind: "withdraw" };

/** One pack of the directory: what is served, its versions, and what can be done to it. */
export function PackPage(props: { readonly pack: Address }) {
  const { t } = useI18n();
  const w = useManageWords();
  const k = w.packs.pack;
  const packs = useDirectoryPacks();
  const address = formatAddress(props.pack);
  const [asked, setAsked] = useState<Asked>();
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<ApiError>();
  const [said, setSaid] = useState("");
  const [indexing, setIndexing] = useState(false);
  const [indexSaid, setIndexSaid] = useState("");
  const [changes, setChanges] = useState(0);

  if (packs.state === "loading") {
    return <Skeleton lines={5} label={t.common.loading} />;
  }
  if (packs.state === "error") {
    return isAbsent(packs.error) ? (
      <EmptyState title={k.notFound.title}>{k.notFound.body}</EmptyState>
    ) : (
      <Failure error={packs.error} onRetry={packs.reload} />
    );
  }
  const pack = packs.value.items.find((item) => item.address === address);
  if (pack === undefined) {
    return <EmptyState title={k.notFound.title}>{k.notFound.body}</EmptyState>;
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

  const published = pack.published;
  return (
    <>
      <p className="visually-hidden" role="status">
        {said}
      </p>
      {said !== "" && <p className={styles.muted}>{said}</p>}
      {failure !== undefined && asked === undefined && <Failure error={failure} />}

      <dl className={styles.facts}>
        <div className={styles.fact}>
          <dt>{w.packs.table.commit}</dt>
          <dd>
            {pack.commit === null ? (
              <span className={styles.muted}>{w.packs.noCommit}</span>
            ) : (
              <span className={styles.mono}>{shortCommit(pack.commit)}</span>
            )}
          </dd>
        </div>
        <div className={styles.fact}>
          <dt>{w.packs.table.files}</dt>
          <dd>{filesText(w, published)}</dd>
        </div>
        <div className={styles.fact}>
          <dt>{w.packs.table.published}</dt>
          <dd>{publishedText(w, published)}</dd>
        </div>
        <div className={styles.fact}>
          <dt>{w.packs.table.index}</dt>
          <dd>
            <IndexBadge pack={pack} />
          </dd>
        </div>
      </dl>
      <div className={styles.actions}>
        <Link className={styles.back} href={address}>
          {k.openPage}
        </Link>
        <Button size="sm" disabled={indexing} onClick={indexNow}>
          {indexing ? k.indexing : k.indexNow}
        </Button>
        <span className={styles.muted} role="status">
          {indexSaid}
        </span>
      </div>

      {published === null ? (
        <p className={styles.hint}>{k.notPublished}</p>
      ) : (
        <>
          <section className={styles.part} aria-labelledby="pack-versions">
            <h3 id="pack-versions" className={styles.subheading}>
              {k.versions.title}
            </h3>
            <p className={styles.hint}>{k.versions.lead}</p>
            <ul className={styles.versions}>
              <li className={styles.version}>
                <span>
                  {publishedText(w, published)} <Badge tone="success">{k.versions.current}</Badge>
                </span>
              </li>
              {pack.versions.map((version) => {
                const when =
                  version.publishedAt === null ? version.id : w.dayTime(version.publishedAt);
                return (
                  <li key={version.id} className={styles.version}>
                    <span>{publishedText(w, version)}</span>
                    <Button
                      size="sm"
                      aria-label={k.versions.restoreLabel(when)}
                      disabled={working}
                      onClick={() => {
                        setFailure(undefined);
                        setAsked({ kind: "restore", version });
                      }}
                    >
                      {k.versions.restore}
                    </Button>
                  </li>
                );
              })}
            </ul>
            {pack.versions.length === 0 && <p className={styles.hint}>{k.versions.none}</p>}
          </section>
          <section className={styles.part} aria-labelledby="pack-withdraw">
            <h3 id="pack-withdraw" className={styles.subheading}>
              {k.withdraw.title}
            </h3>
            <p className={styles.hint}>{k.withdraw.lead}</p>
            <div className={styles.actions}>
              <Button
                size="sm"
                className={styles.danger}
                disabled={working}
                onClick={() => {
                  setFailure(undefined);
                  setAsked({ kind: "withdraw" });
                }}
              >
                {k.withdraw.action}
              </Button>
            </div>
          </section>
        </>
      )}

      {/* Read again from its first page after each change, as a list of its own. */}
      <Publications key={changes} address={address} />

      {asked !== undefined && (
        <Confirm
          title={
            asked.kind === "restore"
              ? k.versions.confirmTitle(address.replace(/^\//, ""))
              : k.withdraw.confirmTitle(address.replace(/^\//, ""))
          }
          body={
            asked.kind === "restore"
              ? k.versions.confirmBody(
                  asked.version.publishedAt === null
                    ? asked.version.id
                    : w.dayTime(asked.version.publishedAt),
                )
              : k.withdraw.confirmBody
          }
          confirm={asked.kind === "restore" ? k.versions.confirm : k.withdraw.confirm}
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
