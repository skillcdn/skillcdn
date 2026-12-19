import {
  formatAddress,
  PACK_TOKEN_DEFAULT_DAYS,
  PACK_TOKEN_LIFETIMES_DAYS,
  PACK_TOKEN_MAX_LABEL_LENGTH,
  type PackTokenAbility,
  parseAddress,
  REPO_TOKEN_DEFAULT_DAYS,
  REPO_TOKEN_LIFETIMES_DAYS,
  REPO_TOKEN_MAX_LABEL_LENGTH,
  type RestMyRepositories,
  type RestNewAccountToken,
  type RestNewRepoToken,
  type RestSessions,
  type RestUser,
  ROOT_PATH,
  type SessionDevice,
} from "@skillcdn/core";
import {
  type ComponentType,
  type FormEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { track } from "../analytics.js";
import { ApiError, api } from "../api/client.js";
import { resourceKeys } from "../api/keys.js";
import { useResource } from "../api/use-resource.js";
import { useSession } from "../auth/session.js";
import { AddServerMessage } from "../components/add-server-message.js";
import { placeText, samePlace } from "../components/client-place.js";
import { CodeBlock, CopyButton } from "../components/code-block.js";
import { tokenSetup } from "../components/connect-clients.js";
import { serverNameOf } from "../components/connect-guide.js";
import { ErrorCallout } from "../components/error-callout.js";
import { useFirstShown } from "../components/first-shown.js";
import {
  NewPasswordFields,
  PasswordField,
  type PasswordProblem,
  problemOf,
  problemText,
} from "../components/local-sign-in.js";
import { useSignInDialog } from "../components/sign-in-dialog.js";
import {
  Avatar,
  Badge,
  Button,
  Callout,
  Container,
  cx,
  EmptyState,
  Skeleton,
} from "../components/ui.js";
import ui from "../components/ui.module.css";
import { When } from "../components/when.js";
import { type SiteFeatures, useFeatures } from "../features.js";
import { useI18n } from "../i18n/index.js";
import type { Messages } from "../i18n/messages/en.js";
import { Link, navigate, useLocation } from "../navigation.js";
import {
  ACCOUNT_SECTIONS,
  type AccountSection,
  accountHref,
  connectHref,
  docsHref,
  ownerHref,
  PATHS,
  TOKEN_REPOSITORY_PARAM,
} from "../router.js";
import { applyHead, buildHead } from "../seo/head.js";
import styles from "./account.module.css";
import { NotFoundPage } from "./simple.js";

export interface AccountPageProps {
  readonly origin: string;
  readonly section: AccountSection;
}

interface SectionProps {
  readonly user: RestUser;
  /** The origin of the deployment: what an address is a path of. */
  readonly origin: string;
}

/**
 * How many rows a list of these pages shows at first, and how many more each time it is asked
 * for more. The server bounds each list (sessions, apps, tokens, a host account's repositories).
 */
export const ROWS_PAGE = 10;

/** The page of the person's account at the git host; an account of the installation has none. */
const profileHref = (user: RestUser): string | undefined =>
  user.host === "local"
    ? undefined
    : ownerHref({ host: user.host, owner: user.login.toLowerCase() });

/**
 * A session that ended somewhere else (signed out in another tab, or the git host took the
 * sign-in back) shows here as a refusal. Asking again who is signed in puts the page in the
 * state it is really in, with the way to sign in again.
 */
function useEndedSession(refused: boolean): void {
  const { refresh } = useSession();
  useEffect(() => {
    if (refused) {
      refresh();
    }
  }, [refused, refresh]);
}

const isRefusal = (error: ApiError | undefined): boolean => error?.status === 401;

/**
 * The sections an account of the installation has (ADR-0171): what stands on a git host, its
 * private repositories, the apps and tokens of its people and auto-connect, is not there; the
 * tokens of its agents are, where the server holds packs of its own (ADR-0178).
 */
const localSectionsOf = (features: SiteFeatures): readonly AccountSection[] =>
  features.packs === "none" ? ["overview", "sessions"] : ["overview", "sessions", "tokens"];

/** The sections the person signed in has, in the order of the menu. */
const sectionsOf = (user: RestUser, features: SiteFeatures): readonly AccountSection[] =>
  user.host === "local" ? localSectionsOf(features) : ACCOUNT_SECTIONS;

/** What a section is called, as the person signed in has it: an account's agents have tokens of their own. */
const sectionTitle = (t: Messages, user: RestUser, section: AccountSection): string =>
  user.host === "local" && section === "tokens"
    ? t.account.localTokens.section
    : t.account.sections[section];

/**
 * A new password for the account signed in, set with its current one. The server ends every
 * other session of the account, and says how many there were.
 */
function ChangePassword({ user }: { readonly user: RestUser }) {
  const { t } = useI18n();
  const p = t.account.password;
  const hint = useId();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [working, setWorking] = useState(false);
  const [outcome, setOutcome] = useState<
    { readonly ended: number } | { readonly problem: PasswordProblem } | undefined
  >(undefined);

  const change = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (working) {
      return;
    }
    if (next !== confirm) {
      setOutcome({ problem: { kind: "mismatch" } });
      return;
    }
    setWorking(true);
    setOutcome(undefined);
    try {
      const changed = await api.setPassword({ current, password: next });
      setOutcome({ ended: changed.ended });
      setCurrent("");
      setNext("");
      setConfirm("");
    } catch (error) {
      setOutcome({ problem: problemOf(error, "wrong") });
    } finally {
      setWorking(false);
    }
  };

  return (
    <form className={styles.tokenForm} onSubmit={change} aria-describedby={hint}>
      <h3 className={styles.subheading}>{p.title}</h3>
      <p id={hint} className={styles.rowText}>
        {p.lead}
      </p>
      {/* The account the password is of, for a password manager to keep the new one under. */}
      <input type="email" name="email" autoComplete="username" value={user.login} readOnly hidden />
      <PasswordField
        label={p.current}
        autoComplete="current-password"
        name="current-password"
        value={current}
        onChange={setCurrent}
        disabled={working}
      />
      <NewPasswordFields
        next={next}
        confirm={confirm}
        onNext={setNext}
        onConfirm={setConfirm}
        disabled={working}
      />
      {outcome !== undefined &&
        ("ended" in outcome ? (
          <Callout>{p.done(outcome.ended)}</Callout>
        ) : (
          <Callout tone="danger">{problemText(t, outcome.problem)}</Callout>
        ))}
      <div className={styles.formActions}>
        <Button type="submit" variant="primary" disabled={working}>
          {working ? p.submitting : p.submit}
        </Button>
      </div>
    </form>
  );
}

/**
 * An account of the installation, as it is kept: its email, its name and its role, which says
 * what it reads; the change of its password; and its sessions.
 */
function LocalOverview({ user }: SectionProps) {
  const { t } = useI18n();
  const { signOut } = useSession();
  const o = t.account.overview;
  const l = o.local;
  const role = user.role ?? "member";
  // What the role says of reading matters where the packs are read with a token only: where
  // everyone reads them, everyone does.
  const features = useFeatures();
  const reading = features.packs === "token";
  const tokens = localSectionsOf(features).includes("tokens");
  return (
    <>
      <p className={styles.lead}>{l.lead}</p>
      <dl className={styles.facts}>
        <div className={styles.fact}>
          <dt>{l.email}</dt>
          <dd>
            <code>{user.login}</code>
          </dd>
        </div>
        <div className={styles.fact}>
          <dt>{l.name}</dt>
          <dd>{user.name ?? l.noName}</dd>
        </div>
        <div className={styles.fact}>
          <dt>{l.role}</dt>
          <dd>
            <Badge tone={role === "admin" ? "point" : "neutral"}>{l.roles[role]}</Badge>
            {reading && <span className={styles.factNote}>{l.roleBody[role]}</span>}
          </dd>
        </div>
      </dl>
      <ChangePassword user={user} />
      <ul className={styles.ways}>
        <li className={styles.way}>
          <div>
            <h3>{t.account.sections.sessions}</h3>
            <p>{o.sessionsBody}</p>
          </div>
          <Link className={cx(ui.button, ui.secondary, ui.small)} href={accountHref("sessions")}>
            {o.sessionsAction}
          </Link>
        </li>
        {tokens && (
          <li className={styles.way}>
            <div>
              <h3>{t.account.localTokens.section}</h3>
              <p>{t.account.localTokens.overviewBody}</p>
            </div>
            <Link className={cx(ui.button, ui.secondary, ui.small)} href={accountHref("tokens")}>
              {t.account.localTokens.overviewAction}
            </Link>
          </li>
        )}
      </ul>
      <div className={styles.leave}>
        <p>{l.signOutBody}</p>
        <Button
          size="sm"
          onClick={() => {
            void signOut().then(() => navigate(PATHS.landing));
          }}
        >
          {t.auth.signOut}
        </Button>
      </div>
    </>
  );
}

/** Who is signed in, and the ways from here to what is theirs. */
function Overview({ user, origin }: SectionProps) {
  const { t } = useI18n();
  const { signOut } = useSession();
  const o = t.account.overview;
  if (user.host === "local") {
    return <LocalOverview user={user} origin={origin} />;
  }
  const profile = profileHref(user);
  const ways = [
    ...(profile === undefined
      ? []
      : [{ title: o.profile, body: o.profileBody, href: profile, action: o.profileAction }]),
    {
      title: t.account.sections.repositories,
      body: o.repositoriesBody,
      href: accountHref("repositories"),
      action: o.repositoriesAction,
    },
    {
      title: t.account.sections.apps,
      body: o.appsBody,
      href: accountHref("apps"),
      action: o.appsAction,
    },
    {
      title: t.account.sections.sessions,
      body: o.sessionsBody,
      href: accountHref("sessions"),
      action: o.sessionsAction,
    },
    {
      title: t.account.sections.tokens,
      body: o.tokensBody,
      href: accountHref("tokens"),
      action: o.tokensAction,
    },
    {
      title: t.account.sections["auto-connect"],
      body: o.autoConnectBody,
      href: accountHref("auto-connect"),
      action: o.autoConnectAction,
    },
  ];
  return (
    <>
      <div className={styles.identity}>
        <Avatar src={user.avatar} size="lg" eager />
        <div>
          <p className={styles.name}>{user.name ?? user.login}</p>
          <p className={styles.login}>
            <code>{user.login}</code>
          </p>
        </div>
      </div>
      <p className={styles.lead}>{o.lead}</p>
      <ul className={styles.ways}>
        {ways.map((way) => (
          <li key={way.href} className={styles.way}>
            <div>
              <h3>{way.title}</h3>
              <p>{way.body}</p>
            </div>
            <Link className={cx(ui.button, ui.secondary, ui.small)} href={way.href}>
              {way.action}
            </Link>
          </li>
        ))}
      </ul>
      <div className={styles.leave}>
        <p>{o.signOutBody}</p>
        <Button
          size="sm"
          onClick={() => {
            void signOut().then(() => navigate(PATHS.landing));
          }}
        >
          {t.auth.signOut}
        </Button>
      </div>
    </>
  );
}

/** The private repositories the person can reach through the git host's app, and how to add more. */
function Repositories({ user }: SectionProps) {
  const { t } = useI18n();
  const r = t.account.repositories;
  const listed = useResource(resourceKeys.myRepositories(user.login), (signal) =>
    api.myRepositories(signal),
  );
  useEndedSession(listed.state === "error" && isRefusal(listed.error));
  const installUrl = listed.state === "ready" ? listed.value.installUrl : null;
  return (
    <>
      <p className={styles.lead}>{r.lead}</p>
      <ol className={styles.steps}>
        {r.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <div className={styles.actions}>
        {installUrl !== null && (
          <a
            className={cx(ui.button, ui.primary)}
            href={installUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            {r.install}
            <span aria-hidden="true">↗</span>
          </a>
        )}
        <Button onClick={listed.reload} disabled={listed.state === "loading"}>
          {r.refresh}
        </Button>
      </div>
      {installUrl !== null && <p className={styles.hint}>{r.installHint}</p>}

      {listed.state === "loading" && <Skeleton lines={4} label={t.common.loading} />}
      {listed.state === "error" && <ErrorCallout error={listed.error} onRetry={listed.reload} />}
      {listed.state === "ready" &&
        (listed.value.installations.length === 0 ? (
          <EmptyState title={r.none.title}>{r.none.body}</EmptyState>
        ) : (
          <ul className={styles.installations}>
            {listed.value.installations.map((installation) => (
              <li key={installation.account.login} className={styles.installation}>
                <div className={styles.installationHead}>
                  <Avatar src={installation.account.avatar} size="sm" />
                  <strong>{installation.account.login}</strong>
                  <span className={styles.selection}>{r.selection[installation.selection]}</span>
                  {installation.manageUrl !== null && (
                    <a href={installation.manageUrl} target="_blank" rel="noopener noreferrer">
                      {r.manage}
                      <span aria-hidden="true"> ↗</span>
                    </a>
                  )}
                </div>
                <InstalledRepositories repositories={installation.repositories} />
                {installation.truncated && <p className={styles.hint}>{r.truncated}</p>}
              </li>
            ))}
            {listed.value.truncated && <li className={styles.hint}>{r.moreInstallations}</li>}
          </ul>
        ))}
    </>
  );
}

/** The repositories an installation of the app reaches, a page at a time. */
function InstalledRepositories(props: {
  readonly repositories: RestMyRepositories["installations"][number]["repositories"];
}) {
  const { t } = useI18n();
  const r = t.account.repositories;
  const page = useFirstShown(props.repositories, ROWS_PAGE);
  return (
    <>
      <ul className={styles.rows}>
        {page.shown.map((repository) => (
          <li key={repository.address} className={styles.row}>
            <div className={styles.rowHead}>
              <Link className={styles.rowLink} href={repository.address}>
                {`${repository.owner}/${repository.name}`}
              </Link>
              <Badge>{r[repository.visibility]}</Badge>
            </div>
            {repository.description !== null && (
              <p className={styles.rowText}>{repository.description}</p>
            )}
          </li>
        ))}
      </ul>
      {page.more}
    </>
  );
}

/** The apps the person allowed to read a private address as them, and the way to take that back. */
function Apps({ user }: SectionProps) {
  const { t } = useI18n();
  const a = t.account.apps;
  const grants = useResource(resourceKeys.myGrants(user.login), (signal) => api.myGrants(signal));
  const [removing, setRemoving] = useState<string>();
  const [removed, setRemoved] = useState(false);
  const [failure, setFailure] = useState<ApiError>();
  useEndedSession((grants.state === "error" && isRefusal(grants.error)) || isRefusal(failure));
  const page = useFirstShown(grants.state === "ready" ? grants.value.items : [], ROWS_PAGE);

  const remove = (id: string) => {
    setRemoving(id);
    setFailure(undefined);
    api.removeGrant(id).then(
      () => {
        setRemoving(undefined);
        setRemoved(true);
        grants.reload();
      },
      (error: unknown) => {
        setRemoving(undefined);
        setFailure(
          error instanceof ApiError ? error : new ApiError(0, "unknown", "Unexpected failure."),
        );
      },
    );
  };

  return (
    <>
      <p className={styles.lead}>{a.lead}</p>
      {/* Said to whoever cannot see the row go, too. */}
      <p className="visually-hidden" role="status">
        {removed ? a.removed : ""}
      </p>
      {failure !== undefined && <ErrorCallout error={failure} />}
      {grants.state === "loading" && <Skeleton lines={3} label={t.common.loading} />}
      {grants.state === "error" && <ErrorCallout error={grants.error} onRetry={grants.reload} />}
      {grants.state === "ready" &&
        (grants.value.items.length === 0 ? (
          <EmptyState title={a.none.title}>{a.none.body}</EmptyState>
        ) : (
          <>
            <ul className={styles.rows}>
              {page.shown.map((grant) => (
                <li key={grant.id} className={cx(styles.row, styles.grant)}>
                  <div>
                    <div className={styles.rowHead}>
                      <strong>{grant.client.name}</strong>
                      {/* The app's own word for where it lives: shown, never followed for it. */}
                      {grant.client.uri !== null && (
                        <span className={styles.selection}>{grant.client.uri}</span>
                      )}
                    </div>
                    <p className={styles.rowText}>
                      <Link href={grant.address}>{grant.address.replace(/^\/gh\//, "")}</Link>
                    </p>
                    <p className={styles.rowMeta}>
                      <When iso={grant.createdAt} show="day" say={a.connected} />
                      {grant.lastUsedAt === null ? (
                        <span>{a.neverUsed}</span>
                      ) : (
                        <When iso={grant.lastUsedAt} say={a.lastUsed} />
                      )}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    disabled={removing !== undefined}
                    aria-label={a.removeLabel(grant.client.name, grant.address)}
                    onClick={() => remove(grant.id)}
                  >
                    {a.remove}
                  </Button>
                </li>
              ))}
            </ul>
            {page.more}
          </>
        ))}
    </>
  );
}

type ListedSessions = RestSessions;
type LiveSession = ListedSessions["items"][number];
type PastSession = ListedSessions["past"][number];

/**
 * The kind of device a browser said it runs on, drawn: a screen on a stand, a phone, a tablet,
 * and the window of a browser for one that did not say.
 */
function DeviceIcon({ device }: { readonly device: SessionDevice | null }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {device === "desktop" && (
        <>
          <rect x="3" y="4" width="18" height="12" rx="2" />
          <path d="M8.5 20h7M12 16v4" />
        </>
      )}
      {device === "phone" && (
        <>
          <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
          <path d="M11 18.25h2" />
        </>
      )}
      {device === "tablet" && (
        <>
          <rect x="4.5" y="2.5" width="15" height="19" rx="2.5" />
          <path d="M11 18.25h2" />
        </>
      )}
      {device === null && (
        <>
          <rect x="3" y="4.5" width="18" height="15" rx="2" />
          <path d="M3 9h18M6 6.75h.01M8.5 6.75h.01" />
        </>
      )}
    </svg>
  );
}

/**
 * One session, living or past, by what its browser said of itself and where it was: the name
 * line, and under it what happened last and where, then the sign-in. A fact that is not known
 * is left out; nothing is put in its place.
 */
function SessionFacts(props: {
  readonly session: LiveSession | PastSession;
  /** The first line under the name: that it is in use, when it last was, or how it ended. */
  readonly latest: ReactNode;
  readonly name: string;
  readonly current?: boolean;
}) {
  const { t, language } = useI18n();
  const s = t.account.sessions;
  const { session } = props;
  const seen = session.lastSeenFrom;
  const from = session.signedInFrom;
  const placeOf = (place: typeof seen) => placeText(place, language, t.clientPlace.where);
  const seenPlace = placeOf(seen);
  // Where it signed in is said again only when it was seen somewhere else since.
  const moved = !samePlace(seen, from);
  const fromPlace = moved ? placeOf(from) : undefined;
  const host = session.signedInWith === null ? undefined : s.hosts[session.signedInWith];
  return (
    <div className={styles.sessionFacts}>
      <div className={styles.rowHead}>
        <strong className={styles.sessionName}>{props.name}</strong>
        {props.current === true && <Badge tone="success">{s.current}</Badge>}
      </div>
      <p className={cx(styles.rowMeta, styles.sessionMeta)}>
        <span>{props.latest}</span>
        {seenPlace !== undefined && <span>{seenPlace}</span>}
        {seen.address !== null && <span>{t.clientPlace.address(seen.address)}</span>}
      </p>
      <p className={cx(styles.rowMeta, styles.sessionMeta)}>
        <When
          iso={session.createdAt}
          say={host === undefined ? s.signedIn : (when) => s.signedInWith(when, host)}
        />
        {fromPlace !== undefined && <span>{s.signedInFrom(fromPlace)}</span>}
        {moved && from.address !== null && <span>{t.clientPlace.address(from.address)}</span>}
      </p>
    </div>
  );
}

/**
 * The browsers the person is signed in on, and their past sign-ins (ADR-0166): which one this
 * is, what each said it is and where it was, and the way to sign any other out. A session has
 * no fixed end; it lasts while it is used, so this list is where a person finds one they do not
 * know and ends it.
 */
function Sessions({ user }: SectionProps) {
  const { t } = useI18n();
  const s = t.account.sessions;
  const sessions = useResource(resourceKeys.mySessions(user.login), (signal) =>
    api.mySessions(signal),
  );
  const [working, setWorking] = useState(false);
  const [said, setSaid] = useState("");
  const [failure, setFailure] = useState<ApiError>();
  useEndedSession((sessions.state === "error" && isRefusal(sessions.error)) || isRefusal(failure));

  /** Ends sessions; once they ended, says so and reads the list again. No question is asked first. */
  const end = (work: () => Promise<unknown>, done: string) => {
    if (working) {
      return;
    }
    setWorking(true);
    setFailure(undefined);
    setSaid("");
    work().then(
      () => {
        setWorking(false);
        setSaid(done);
        sessions.reload();
      },
      (error: unknown) => {
        setWorking(false);
        const problem = failureOf(error);
        // One that ended meanwhile, here or elsewhere, is what was asked for: the list says so.
        if (problem.code !== "session.not_found") {
          setFailure(problem);
        }
        sessions.reload();
      },
    );
  };

  const nameOf = (session: LiveSession | PastSession): string =>
    [
      session.browser === null
        ? s.unknownBrowser
        : [session.browser, session.browserVersion].filter((part) => part !== null).join(" "),
      session.platform === null
        ? null
        : [session.platform, session.platformVersion].filter((part) => part !== null).join(" "),
      session.model,
    ]
      .filter((part) => part !== null)
      .join(" · ");

  const listed = sessions.state === "ready" ? sessions.value : undefined;
  const others = listed?.items.some((item) => !item.current) === true;
  const livePage = useFirstShown(listed?.items ?? [], ROWS_PAGE);
  const pastPage = useFirstShown(listed?.past ?? [], ROWS_PAGE);

  return (
    <>
      <div className={styles.sessionsHead}>
        <p className={styles.lead}>{listed === undefined ? "" : s.lead(listed.idleDays)}</p>
        {others && (
          <Button
            size="sm"
            disabled={working}
            onClick={() => end(() => api.endOtherSessions(), s.endedOthers)}
          >
            {s.endOthers}
          </Button>
        )}
      </div>
      {/* Said to whoever cannot see the row go, too. */}
      <p className="visually-hidden" role="status">
        {said}
      </p>
      {failure !== undefined && <ErrorCallout error={failure} />}
      {sessions.state === "loading" && <Skeleton lines={4} label={t.common.loading} />}
      {sessions.state === "error" && (
        <ErrorCallout error={sessions.error} onRetry={sessions.reload} />
      )}
      {listed !== undefined && (
        <>
          <ul className={styles.sessions}>
            {livePage.shown.map((item) => {
              const name = nameOf(item);
              const kind = s.devices[item.device ?? "unknown"];
              return (
                <li key={item.id} className={styles.session}>
                  <span
                    className={cx(styles.sessionIcon, item.current && styles.sessionIconCurrent)}
                    title={kind}
                  >
                    <DeviceIcon device={item.device} />
                    <span className="visually-hidden">{kind}</span>
                  </span>
                  <SessionFacts
                    session={item}
                    name={name}
                    current={item.current}
                    latest={
                      item.current ? s.activeNow : <When iso={item.lastSeenAt} say={s.lastActive} />
                    }
                  />
                  {!item.current && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className={styles.sessionEnd}
                      disabled={working}
                      aria-label={s.endLabel(name)}
                      onClick={() => end(() => api.endSession(item.id), s.ended)}
                    >
                      {s.end}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          {livePage.more}
          {/* Where no past sign-in is kept, there is nothing to say of them. */}
          {(listed.past.length > 0 || listed.historyDays > 0) && (
            <>
              <h3 className={styles.subheading}>{s.past.title}</h3>
              {listed.past.length === 0 ? (
                <p className={styles.hint}>{s.past.none}</p>
              ) : (
                <>
                  <ul className={cx(styles.sessions, styles.pastSessions)}>
                    {pastPage.shown.map((past) => {
                      const kind = s.devices[past.device ?? "unknown"];
                      return (
                        <li key={past.id} className={styles.session}>
                          <span className={styles.sessionIcon} title={kind}>
                            <DeviceIcon device={past.device} />
                            <span className="visually-hidden">{kind}</span>
                          </span>
                          <SessionFacts
                            session={past}
                            name={nameOf(past)}
                            latest={
                              <When
                                iso={past.endedAt}
                                say={(when) => s.past.endedBy[past.endedBy](when, listed.idleDays)}
                              />
                            }
                          />
                        </li>
                      );
                    })}
                  </ul>
                  {pastPage.more}
                </>
              )}
              {listed.historyDays > 0 && (
                <p className={styles.hint}>{s.past.kept(listed.historyDays)}</p>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}

/** A repository as an address names it, when the text is the address of one and nothing more. */
function repositoryOf(text: string | null): string | undefined {
  const parsed = text === null ? undefined : parseAddress(text);
  return parsed?.ok === true && parsed.value.ref === undefined && parsed.value.path === ROOT_PATH
    ? formatAddress(parsed.value)
    : undefined;
}

/** How a repository is written where it is read, not typed: without the host's key. */
const shortName = (address: string): string => address.replace(/^\/gh\//, "");

/**
 * A message for an agent's own chat, as the connection guide shows its first message: the
 * sentence in the text face, the commands under it on lines of their own, and the whole to copy.
 */
function ConnectMessage({
  message,
  copyLabel,
}: {
  readonly message: string;
  readonly copyLabel: string;
}) {
  const [sentence, ...commands] = message.split("\n");
  const shown = useRef<HTMLDivElement>(null);
  return (
    <div className={styles.message}>
      <div ref={shown} className={styles.messageWords}>
        <p>{sentence}</p>
        <p className={styles.messageCommands}>
          {commands.map((line) => (
            <code key={line}>{line}</code>
          ))}
        </p>
      </div>
      <div>
        <CopyButton text={message} target={shown} label={copyLabel} variant="secondary" size="md" />
      </div>
    </div>
  );
}

const failureOf = (error: unknown): ApiError =>
  error instanceof ApiError ? error : new ApiError(0, "unknown", "Unexpected failure.");

/** The tokens of the person signed in: for a repository of a git host, or for the packs of the server. */
function Tokens({ user, origin }: SectionProps) {
  if (user.host === "local") {
    return <LocalTokens user={user} origin={origin} />;
  }
  return <RepositoryTokens user={user} origin={origin} />;
}

/** How a reach of the directory is read: every pack, or the owner or the pack, without the host. */
const reachText = (address: string, every: string): string =>
  address === "/local" ? every : address.replace(/^\/local\//, "");

/**
 * The tokens an account of the installation made for its agents (ADR-0178), and those a command
 * received when the account approved its code (ADR-0179): the way to make one within what the
 * account is granted, read or publish where a grant allows, and an end; the secret on the page
 * once, with the line that hands it to an agent; and the way to end one. The server decides what
 * a token may reach; the page offers what the grants say and shows what the server answers.
 */
function LocalTokens({ user, origin }: SectionProps) {
  const { t } = useI18n();
  const { cliInstall } = useFeatures();
  const k = t.account.localTokens;
  const dates = t.account.tokens;
  const tokens = useResource(resourceKeys.myPackTokens(user.login), (signal) =>
    api.myPackTokens(signal),
  );
  const [typed, setTyped] = useState<string>();
  const [may, setMay] = useState<PackTokenAbility>("read");
  const [label, setLabel] = useState("");
  /** The lifetime chosen, in days; `null` for a token without an end (ADR-0181). */
  const [days, setDays] = useState<number | null>(PACK_TOKEN_DEFAULT_DAYS);
  const [making, setMaking] = useState(false);
  const [made, setMade] = useState<RestNewAccountToken>();
  const [ending, setEnding] = useState<string>();
  const [ended, setEnded] = useState(false);
  const [failure, setFailure] = useState<ApiError>();
  useEndedSession((tokens.state === "error" && isRefusal(tokens.error)) || isRefusal(failure));

  const listed = tokens.state === "ready" ? tokens.value : undefined;
  const grants = listed?.grants ?? [];
  const address = typed ?? grants[0]?.address ?? "";
  // Publishing is offered where the server takes it and some grant allows it; the server
  // decides whether this one does.
  const publishable =
    listed?.publishing === true && grants.some((grant) => grant.may === "publish");
  const page = useFirstShown(listed?.items ?? [], ROWS_PAGE);

  const make = (event: FormEvent) => {
    event.preventDefault();
    if (address.trim() === "" || label.trim() === "" || making) {
      return;
    }
    setMaking(true);
    setFailure(undefined);
    setEnded(false);
    api
      .makeMyPackToken({
        address: address.trim(),
        may: publishable ? may : "read",
        label: label.trim(),
        expiresInDays: days,
      })
      .then(
        (token) => {
          setMaking(false);
          setMade(token);
          setLabel("");
          tokens.reload();
        },
        (error: unknown) => {
          setMaking(false);
          setFailure(failureOf(error));
        },
      );
  };

  const end = (id: string) => {
    setEnding(id);
    setFailure(undefined);
    api.endMyPackToken(id).then(
      () => {
        setEnding(undefined);
        setEnded(true);
        // A secret that no longer opens anything is not worth showing.
        setMade((current) => (current?.item.id === id ? undefined : current));
        tokens.reload();
      },
      (error: unknown) => {
        setEnding(undefined);
        setFailure(failureOf(error));
      },
    );
  };

  // Where nothing is read with a token and nothing is published, the server makes none.
  if (tokens.state === "error" && tokens.error.status === 404) {
    return (
      <EmptyState title={k.unavailable.title}>
        <p>{k.unavailable.body}</p>
      </EmptyState>
    );
  }
  // The command asks for what a grant covers: to read, the first grant; to publish, the first
  // grant that publishes, since a request to publish beyond it is not approved.
  const reachOfLine = (grant: { readonly address: string } | undefined) =>
    (grant?.address ?? "/local/<owner>/<name>").replace(/^\//, "");
  const connecting = reachOfLine(grants[0]);
  const connectingToPublish = reachOfLine(grants.find((grant) => grant.may === "publish"));

  return (
    <>
      <p className={styles.lead}>{k.lead}</p>
      {/* Said to whoever cannot see the row go, too. */}
      <p className="visually-hidden" role="status">
        {ended ? k.ended : ""}
      </p>
      {failure !== undefined && <ErrorCallout error={failure} />}
      {tokens.state === "loading" && <Skeleton lines={4} label={t.common.loading} />}
      {tokens.state === "error" && <ErrorCallout error={tokens.error} onRetry={tokens.reload} />}

      {made !== undefined && (
        <div className={styles.made}>
          <Callout tone="warning" title={k.made.title}>
            {k.made.body}
          </Callout>
          <CodeBlock code={made.token} label={k.made.token} copy />
          <h3 className={styles.subheading}>{k.made.give}</h3>
          <AddServerMessage origin={origin} address={made.item.address} token={made.token} />
          <p className={styles.rowText}>{k.made.giveBody}</p>
          <CodeBlock
            code={`skillcdn login --url ${origin} ${made.item.address.replace(/^\//, "")} --token-stdin`}
            label={k.made.command}
            copy
          />
          <div className={styles.formActions}>
            <Button size="sm" onClick={() => setMade(undefined)}>
              {k.made.done}
            </Button>
          </div>
        </div>
      )}

      {listed !== undefined &&
        (grants.length === 0 ? (
          <EmptyState title={k.noGrants.title}>
            <p>{k.noGrants.body}</p>
          </EmptyState>
        ) : (
          <>
            {/* As the console says it: what to tell an agent, which runs the command itself. */}
            <div className={styles.tokenForm}>
              <h3 className={styles.subheading}>{k.connect.title}</h3>
              <p className={styles.rowText}>{k.connect.body}</p>
              <ConnectMessage
                message={k.connect.quote(origin, connecting, cliInstall)}
                copyLabel={k.connect.copy}
              />
              {publishable && (
                <>
                  <p className={styles.rowText}>{k.connect.publish}</p>
                  <ConnectMessage
                    message={k.connect.quote(
                      origin,
                      `${connectingToPublish} --publish`,
                      cliInstall,
                    )}
                    copyLabel={k.connect.copy}
                  />
                </>
              )}
              <p className={styles.rowText}>{k.connect.rest}</p>
              <p className={styles.rowText}>{k.connect.byHand}</p>
              <CodeBlock
                code={`${cliInstall}\nskillcdn login --url ${origin} ${connecting}`}
                copy
              />
              {publishable && <p className={styles.hint}>{k.connect.byHandPublish}</p>}
            </div>
            <form className={styles.tokenForm} onSubmit={make}>
              <h3 className={styles.subheading}>{k.form.title}</h3>
              <p className={styles.rowText}>{k.granted}</p>
              <ul className={styles.grantList}>
                {grants.map((grant) => (
                  <li key={grant.address}>
                    <code>{reachText(grant.address, k.every)}</code>{" "}
                    <span>{grant.may === "publish" ? k.grantPublish : k.grantRead}</span>
                  </li>
                ))}
              </ul>
              <div className={styles.fields}>
                <div className={styles.field}>
                  <label htmlFor="pack-token-address">{k.form.address}</label>
                  <input
                    id="pack-token-address"
                    className={styles.control}
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    list="pack-token-grants"
                    aria-describedby="pack-token-address-hint"
                    value={address}
                    disabled={making}
                    onChange={(event) => setTyped(event.target.value)}
                  />
                  <datalist id="pack-token-grants">
                    {grants.map((grant) => (
                      <option key={grant.address} value={grant.address} />
                    ))}
                  </datalist>
                </div>
                {publishable && (
                  <div className={styles.field}>
                    <label htmlFor="pack-token-may">{k.form.may}</label>
                    <select
                      id="pack-token-may"
                      className={styles.control}
                      value={may}
                      disabled={making}
                      onChange={(event) =>
                        setMay(event.target.value === "publish" ? "publish" : "read")
                      }
                    >
                      <option value="read">{k.form.read}</option>
                      <option value="publish">{k.form.publish}</option>
                    </select>
                  </div>
                )}
                <div className={styles.field}>
                  <label htmlFor="pack-token-name">{k.form.name}</label>
                  <input
                    id="pack-token-name"
                    className={styles.control}
                    type="text"
                    autoComplete="off"
                    maxLength={PACK_TOKEN_MAX_LABEL_LENGTH}
                    placeholder={k.form.namePlaceholder}
                    value={label}
                    disabled={making}
                    onChange={(event) => setLabel(event.target.value)}
                  />
                </div>
                <div className={styles.field}>
                  <label htmlFor="pack-token-expires">{k.form.expires}</label>
                  <select
                    id="pack-token-expires"
                    className={styles.control}
                    value={days ?? "never"}
                    disabled={making}
                    onChange={(event) =>
                      setDays(event.target.value === "never" ? null : Number(event.target.value))
                    }
                  >
                    {PACK_TOKEN_LIFETIMES_DAYS.map((lifetime) => (
                      <option key={lifetime} value={lifetime}>
                        {dates.form.lifetime(lifetime)}
                      </option>
                    ))}
                    <option value="never">{dates.form.never}</option>
                  </select>
                </div>
              </div>
              <p id="pack-token-address-hint" className={styles.hint}>
                {k.form.addressHint} {k.form.nameHint}
              </p>
              <div className={styles.formActions}>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={making || label.trim() === "" || address.trim() === ""}
                >
                  {making ? k.form.making : k.form.make}
                </Button>
              </div>
            </form>
          </>
        ))}

      {listed !== undefined && (
        <>
          <h3 className={styles.subheading}>{k.list}</h3>
          {listed.items.length === 0 ? (
            <EmptyState title={k.none.title}>{k.none.body}</EmptyState>
          ) : (
            <>
              <ul className={styles.rows}>
                {page.shown.map((token) => {
                  const reach = reachText(token.address, k.every);
                  return (
                    <li key={token.id} className={cx(styles.row, styles.grant)}>
                      <div>
                        <div className={styles.rowHead}>
                          <strong>{token.label}</strong>
                          <Badge tone={token.may === "publish" ? "warning" : "neutral"}>
                            {token.may === "publish" ? k.publishes : k.reads}
                          </Badge>
                        </div>
                        <p className={styles.rowText}>
                          <code>{reach}</code>
                        </p>
                        <p className={styles.rowMeta}>
                          <When iso={token.createdAt} show="day" say={dates.madeAt} />
                          {token.expiresAt === null ? (
                            <span>{dates.noEnd}</span>
                          ) : (
                            <When iso={token.expiresAt} show="day" say={dates.expiresAt} />
                          )}
                          {token.lastUsedAt === null ? (
                            <span>{dates.neverUsed}</span>
                          ) : (
                            <When iso={token.lastUsedAt} say={dates.lastUsed} />
                          )}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        disabled={ending !== undefined}
                        aria-label={k.endLabel(token.label, reach)}
                        onClick={() => end(token.id)}
                      >
                        {k.end}
                      </Button>
                    </li>
                  );
                })}
              </ul>
              {page.more}
            </>
          )}
        </>
      )}
    </>
  );
}

/**
 * The tokens the person made for agents that have nobody to sign in, the way to make one and
 * the way to take one back. A token's secret is on the page once, right after it was made.
 */
function RepositoryTokens({ user, origin }: SectionProps) {
  const { t } = useI18n();
  const { cliInstall } = useFeatures();
  const k = t.account.tokens;
  const location = useLocation();
  const tokens = useResource(resourceKeys.myTokens(user.login), (signal) => api.myTokens(signal));
  const mine = useResource(resourceKeys.myRepositories(user.login), (signal) =>
    api.myRepositories(signal),
  );
  const [chosen, setChosen] = useState<string>();
  const [label, setLabel] = useState("");
  /** The lifetime chosen, in days; `null` for a token without an end. */
  const [days, setDays] = useState<number | null>(REPO_TOKEN_DEFAULT_DAYS);
  const [making, setMaking] = useState(false);
  const [made, setMade] = useState<RestNewRepoToken>();
  const [removing, setRemoving] = useState<string>();
  const [removed, setRemoved] = useState(false);
  const [failure, setFailure] = useState<ApiError>();
  useEndedSession(
    (tokens.state === "error" && isRefusal(tokens.error)) ||
      (mine.state === "error" && isRefusal(mine.error)) ||
      isRefusal(failure),
  );
  const page = useFirstShown(tokens.state === "ready" ? tokens.value.items : [], ROWS_PAGE);

  // The page of a private repository sends people here with its address, which is then the
  // first choice; the rest are the private repositories the app is installed on for them.
  const wanted = repositoryOf(new URLSearchParams(location.search).get(TOKEN_REPOSITORY_PARAM));
  const listed =
    mine.state === "ready"
      ? mine.value.installations.flatMap((installation) =>
          installation.repositories
            .filter((repository) => repository.visibility === "private")
            .map((repository) => repository.address),
        )
      : [];
  const choices = [...new Set([...(wanted === undefined ? [] : [wanted]), ...listed])];
  const address = chosen !== undefined && choices.includes(chosen) ? chosen : choices[0];

  const make = (event: FormEvent) => {
    event.preventDefault();
    if (address === undefined || label.trim() === "" || making) {
      return;
    }
    setMaking(true);
    setFailure(undefined);
    setRemoved(false);
    api.makeToken({ address, label: label.trim(), expiresInDays: days }).then(
      (token) => {
        track("token_create");
        setMaking(false);
        setMade(token);
        setLabel("");
        tokens.reload();
      },
      (error: unknown) => {
        setMaking(false);
        setFailure(failureOf(error));
      },
    );
  };

  const remove = (id: string) => {
    setRemoving(id);
    setFailure(undefined);
    api.removeToken(id).then(
      () => {
        setRemoving(undefined);
        setRemoved(true);
        // A secret that no longer opens anything is not worth showing.
        setMade((current) => (current?.item.id === id ? undefined : current));
        tokens.reload();
      },
      (error: unknown) => {
        setRemoving(undefined);
        setFailure(failureOf(error));
      },
    );
  };

  const madeFor = made === undefined ? undefined : parseAddress(made.item.address);
  const agent =
    made === undefined || madeFor?.ok !== true
      ? undefined
      : { name: serverNameOf(madeFor.value), url: `${origin}${made.item.address}` };

  return (
    <>
      <p className={styles.lead}>{k.lead}</p>
      {/* Said to whoever cannot see the row go, too. */}
      <p className="visually-hidden" role="status">
        {removed ? k.removed : ""}
      </p>
      {failure !== undefined && <ErrorCallout error={failure} />}

      {/* The skillcdn command needs none of this: it connects with a code a person approves. */}
      <div className={styles.tokenForm}>
        <h3 className={styles.subheading}>{k.connect.title}</h3>
        <p className={styles.rowText}>{k.connect.body}</p>
        <ConnectMessage
          message={k.connect.quote(
            origin,
            address === undefined ? "gh/<owner>/<repo>" : address.replace(/^\//, ""),
            cliInstall,
          )}
          copyLabel={k.connect.copy}
        />
        <p className={styles.rowText}>{k.connect.rest}</p>
        <p className={styles.rowText}>{k.connect.yourself}</p>
        <p className={styles.rowText}>
          {k.connect.byHand} <Link href={connectHref()}>{k.connect.enter}</Link>
        </p>
      </div>

      {made !== undefined && agent !== undefined && (
        <div className={styles.made}>
          <Callout tone="warning" title={k.made.title}>
            {k.made.body}
          </Callout>
          <CodeBlock code={made.token} label={k.made.token} copy />
          <h3 className={styles.subheading}>{k.made.give}</h3>
          <p className={styles.rowText}>{k.made.giveBody(shortName(made.item.address))}</p>
          <CodeBlock
            code={tokenSetup("claudeCode", agent.name, agent.url, made.token)}
            label={k.made.claudeCode}
            copy
          />
          <CodeBlock
            code={tokenSetup("codex", agent.name, agent.url, made.token)}
            label={k.made.codex}
            copy
          />
          <CodeBlock
            code={`skillcdn login --url ${origin} ${made.item.address.replace(/^\//, "")} --token-stdin`}
            label={k.made.command}
            copy
          />
          <p className={styles.rowText}>{k.made.commandHint}</p>
          <p className={styles.rowText}>{k.made.otherHint}</p>
          <CodeBlock code={agent.url} label={k.made.address} copy />
          <CodeBlock
            code={tokenSetup("other", agent.name, agent.url, made.token)}
            label={k.made.other}
            copy
          />
          <div className={styles.formActions}>
            <Button size="sm" onClick={() => setMade(undefined)}>
              {k.made.done}
            </Button>
          </div>
        </div>
      )}

      {mine.state === "loading" && <Skeleton lines={3} label={t.common.loading} />}
      {mine.state === "error" && <ErrorCallout error={mine.error} onRetry={mine.reload} />}
      {mine.state === "ready" &&
        (address === undefined ? (
          <EmptyState title={k.noRepositories.title}>
            <p>{k.noRepositories.body}</p>
            <p>
              <Link
                className={cx(ui.button, ui.secondary, ui.small)}
                href={accountHref("repositories")}
              >
                {k.noRepositories.action}
              </Link>
            </p>
          </EmptyState>
        ) : (
          <form className={styles.tokenForm} onSubmit={make}>
            <h3 className={styles.subheading}>{k.form.title}</h3>
            <div className={styles.fields}>
              <div className={styles.field}>
                <label htmlFor="token-repository">{k.form.repository}</label>
                <select
                  id="token-repository"
                  className={styles.control}
                  value={address}
                  disabled={making}
                  onChange={(event) => setChosen(event.target.value)}
                >
                  {choices.map((choice) => (
                    <option key={choice} value={choice}>
                      {shortName(choice)}
                    </option>
                  ))}
                </select>
              </div>
              <div className={styles.field}>
                <label htmlFor="token-name">{k.form.name}</label>
                <input
                  id="token-name"
                  className={styles.control}
                  type="text"
                  autoComplete="off"
                  maxLength={REPO_TOKEN_MAX_LABEL_LENGTH}
                  placeholder={k.form.namePlaceholder}
                  aria-describedby="token-name-hint"
                  value={label}
                  disabled={making}
                  onChange={(event) => setLabel(event.target.value)}
                />
              </div>
              <div className={styles.field}>
                <label htmlFor="token-expires">{k.form.expires}</label>
                <select
                  id="token-expires"
                  className={styles.control}
                  value={days ?? "never"}
                  disabled={making}
                  onChange={(event) =>
                    setDays(event.target.value === "never" ? null : Number(event.target.value))
                  }
                >
                  {REPO_TOKEN_LIFETIMES_DAYS.map((lifetime) => (
                    <option key={lifetime} value={lifetime}>
                      {k.form.lifetime(lifetime)}
                    </option>
                  ))}
                  <option value="never">{k.form.never}</option>
                </select>
              </div>
            </div>
            <p id="token-name-hint" className={styles.hint}>
              {k.form.nameHint}
            </p>
            <div className={styles.formActions}>
              <Button type="submit" variant="primary" disabled={making || label.trim() === ""}>
                {making ? k.form.making : k.form.make}
              </Button>
            </div>
          </form>
        ))}

      <h3 className={styles.subheading}>{k.list}</h3>
      {tokens.state === "loading" && <Skeleton lines={3} label={t.common.loading} />}
      {tokens.state === "error" && <ErrorCallout error={tokens.error} onRetry={tokens.reload} />}
      {tokens.state === "ready" &&
        (tokens.value.items.length === 0 ? (
          <EmptyState title={k.none.title}>{k.none.body}</EmptyState>
        ) : (
          <>
            <ul className={styles.rows}>
              {page.shown.map((token) => (
                <li key={token.id} className={cx(styles.row, styles.grant)}>
                  <div>
                    <div className={styles.rowHead}>
                      <strong>{token.label}</strong>
                    </div>
                    <p className={styles.rowText}>
                      <Link href={token.address}>{shortName(token.address)}</Link>
                    </p>
                    <p className={styles.rowMeta}>
                      <When iso={token.createdAt} show="day" say={k.madeAt} />
                      {token.expiresAt === null ? (
                        <span>{k.noEnd}</span>
                      ) : (
                        <When iso={token.expiresAt} show="day" say={k.expiresAt} />
                      )}
                      {token.lastUsedAt === null ? (
                        <span>{k.neverUsed}</span>
                      ) : (
                        <When iso={token.lastUsedAt} say={k.lastUsed} />
                      )}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    disabled={removing !== undefined}
                    aria-label={k.removeLabel(token.label, shortName(token.address))}
                    onClick={() => remove(token.id)}
                  >
                    {k.remove}
                  </Button>
                </li>
              ))}
            </ul>
            {page.more}
          </>
        ))}
    </>
  );
}

/** The guide that walks an administrator through auto-connect, as the documentation names it. */
const AUTO_CONNECT_GUIDE = "auto-connect";

/**
 * What the person lets an organization's members read through their AI app, as them
 * (ADR-0153): the repositories they allowed, each with the tenant id its assertions name and
 * the issuers it trusts, turned on or off. Express setup does the same from the app; this is the
 * way by hand, and where either is changed or undone.
 */
function AutoConnect({ user }: SectionProps) {
  const { t } = useI18n();
  const c = t.account.autoConnect;
  const grants = useResource(resourceKeys.myAutoConnect(user.login), (signal) =>
    api.myAutoConnect(signal),
  );
  const mine = useResource(resourceKeys.myRepositories(user.login), (signal) =>
    api.myRepositories(signal),
  );
  const [chosen, setChosen] = useState<string>();
  /** The issuer, and the tenant of it, typed under each grant, by the grant's id. */
  const [typed, setTyped] = useState<
    Readonly<Record<string, { readonly issuer: string; readonly tenant: string }>>
  >({});
  const [working, setWorking] = useState(false);
  const [said, setSaid] = useState("");
  const [failure, setFailure] = useState<ApiError>();
  useEndedSession(
    (grants.state === "error" && isRefusal(grants.error)) ||
      (mine.state === "error" && isRefusal(mine.error)) ||
      isRefusal(failure),
  );

  const held = grants.state === "ready" ? grants.value.items : [];
  const issuerLimit = grants.state === "ready" ? grants.value.issuerLimit : 0;
  // The private repositories the app is installed on for them, but for those allowed already.
  const allowed = new Set(held.map((grant) => grant.address));
  const choices =
    mine.state === "ready"
      ? [
          ...new Set(
            mine.value.installations.flatMap((installation) =>
              installation.repositories
                .filter((repository) => repository.visibility === "private")
                .map((repository) => repository.address),
            ),
          ),
        ].filter((choice) => !allowed.has(choice))
      : [];
  const address = chosen !== undefined && choices.includes(chosen) ? chosen : choices[0];

  /** Makes a change; once it is made, says so and lists the grants as they are now. */
  const change = (work: () => Promise<unknown>, done: string, after?: () => void) => {
    if (working) {
      return;
    }
    setWorking(true);
    setFailure(undefined);
    setSaid("");
    work().then(
      () => {
        setWorking(false);
        setSaid(done);
        after?.();
        grants.reload();
      },
      (error: unknown) => {
        setWorking(false);
        setFailure(failureOf(error));
      },
    );
  };

  const make = (event: FormEvent) => {
    event.preventDefault();
    if (address !== undefined) {
      change(
        () => api.makeAutoConnect(address),
        c.changed,
        () => setChosen(undefined),
      );
    }
  };

  const addIssuer = (event: FormEvent, grantId: string) => {
    event.preventDefault();
    const issuer = (typed[grantId]?.issuer ?? "").trim();
    const tenant = (typed[grantId]?.tenant ?? "").trim();
    if (issuer !== "") {
      change(
        () => api.addAutoConnectIssuer(grantId, issuer, tenant),
        c.changed,
        () => setTyped((current) => ({ ...current, [grantId]: { issuer: "", tenant: "" } })),
      );
    }
  };

  return (
    <>
      <p className={styles.lead}>{c.lead}</p>
      <p className={styles.rowText}>
        {c.fromApp} <Link href={docsHref(AUTO_CONNECT_GUIDE)}>{c.guide}</Link>
      </p>
      {/* Said to whoever cannot see the change on the page, too. */}
      <p className="visually-hidden" role="status">
        {said}
      </p>
      {failure !== undefined && <ErrorCallout error={failure} />}

      {(mine.state === "loading" || grants.state === "loading") && (
        <Skeleton lines={3} label={t.common.loading} />
      )}
      {mine.state === "error" && <ErrorCallout error={mine.error} onRetry={mine.reload} />}
      {mine.state === "ready" &&
        grants.state === "ready" &&
        (address === undefined ? (
          <EmptyState title={c.noRepositories.title}>
            <p>{c.noRepositories.body}</p>
            <p>
              <Link
                className={cx(ui.button, ui.secondary, ui.small)}
                href={accountHref("repositories")}
              >
                {c.noRepositories.action}
              </Link>
            </p>
          </EmptyState>
        ) : (
          <form className={styles.tokenForm} onSubmit={make}>
            <h3 className={styles.subheading}>{c.form.title}</h3>
            <div className={styles.fields}>
              <div className={styles.field}>
                <label htmlFor="auto-connect-repository">{c.form.repository}</label>
                <select
                  id="auto-connect-repository"
                  className={styles.control}
                  value={address}
                  disabled={working}
                  aria-describedby="auto-connect-repository-hint"
                  onChange={(event) => setChosen(event.target.value)}
                >
                  {choices.map((choice) => (
                    <option key={choice} value={choice}>
                      {shortName(choice)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <p id="auto-connect-repository-hint" className={styles.hint}>
              {c.form.hint}
            </p>
            <div className={styles.formActions}>
              <Button type="submit" variant="primary" disabled={working}>
                {working ? c.form.making : c.form.make}
              </Button>
            </div>
          </form>
        ))}

      <h3 className={styles.subheading}>{c.list}</h3>
      {grants.state === "error" && <ErrorCallout error={grants.error} onRetry={grants.reload} />}
      {grants.state === "ready" &&
        (held.length === 0 ? (
          <EmptyState title={c.none.title}>{c.none.body}</EmptyState>
        ) : (
          <ul className={styles.rows}>
            {held.map((grant) => {
              const name = shortName(grant.address);
              const field = `auto-connect-issuer-${grant.id}`;
              const tenantField = `auto-connect-issuer-tenant-${grant.id}`;
              const { issuer, tenant } = typed[grant.id] ?? { issuer: "", tenant: "" };
              return (
                <li key={grant.id} className={styles.tokenForm}>
                  <div className={styles.rowHead}>
                    <Link className={styles.rowLink} href={grant.address}>
                      {name}
                    </Link>
                    <Badge tone={grant.enabled ? "success" : "neutral"}>
                      {grant.enabled ? c.on : c.off}
                    </Badge>
                  </div>
                  <p className={styles.rowMeta}>
                    <When iso={grant.createdAt} show="day" say={c.madeAt} />
                    {grant.lastUsedAt === null ? (
                      <span>{c.neverUsed}</span>
                    ) : (
                      <When iso={grant.lastUsedAt} say={c.lastUsed} />
                    )}
                  </p>
                  <CodeBlock code={grant.tenant} label={c.tenant} copy />
                  <p className={styles.hint}>{c.tenantHint}</p>
                  <h4 className={styles.subheading}>{c.issuers}</h4>
                  {grant.issuers.length === 0 ? (
                    <p className={styles.hint}>{c.noIssuers}</p>
                  ) : (
                    <ul className={styles.rows}>
                      {grant.issuers.map((trusted) => (
                        <li key={trusted.id} className={cx(styles.row, styles.grant)}>
                          <div>
                            <code className={styles.rowLink}>{trusted.issuer}</code>
                            {trusted.tenant !== null && (
                              <p className={styles.rowMeta}>
                                {c.issuerTenantShown(trusted.tenant)}
                              </p>
                            )}
                          </div>
                          <Button
                            size="sm"
                            disabled={working}
                            aria-label={c.removeIssuerLabel(trusted.issuer)}
                            onClick={() =>
                              change(
                                () => api.removeAutoConnectIssuer(grant.id, trusted.id),
                                c.changed,
                              )
                            }
                          >
                            {c.removeIssuer}
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {grant.issuers.length < issuerLimit && (
                    <form
                      className={styles.issuerForm}
                      onSubmit={(event) => addIssuer(event, grant.id)}
                    >
                      <div className={styles.field}>
                        <label htmlFor={field}>{c.issuer}</label>
                        <input
                          id={field}
                          className={styles.control}
                          type="url"
                          inputMode="url"
                          autoComplete="off"
                          spellCheck={false}
                          placeholder="https://"
                          aria-describedby={`${field}-hint`}
                          value={issuer}
                          disabled={working}
                          onChange={(event) => {
                            const value = event.target.value;
                            setTyped((current) => ({
                              ...current,
                              [grant.id]: { issuer: value, tenant },
                            }));
                          }}
                        />
                      </div>
                      <p id={`${field}-hint`} className={styles.hint}>
                        {c.issuerHint}
                      </p>
                      <div className={styles.field}>
                        <label htmlFor={tenantField}>{c.issuerTenant}</label>
                        <input
                          id={tenantField}
                          className={styles.control}
                          type="text"
                          autoComplete="off"
                          spellCheck={false}
                          maxLength={256}
                          aria-describedby={`${tenantField}-hint`}
                          value={tenant}
                          disabled={working}
                          onChange={(event) => {
                            const value = event.target.value;
                            setTyped((current) => ({
                              ...current,
                              [grant.id]: { issuer, tenant: value },
                            }));
                          }}
                        />
                      </div>
                      <p id={`${tenantField}-hint`} className={styles.hint}>
                        {c.issuerTenantHint}
                      </p>
                      <div className={styles.formActions}>
                        <Button type="submit" size="sm" disabled={working || issuer.trim() === ""}>
                          {working ? c.addingIssuer : c.addIssuer}
                        </Button>
                      </div>
                    </form>
                  )}
                  {!grant.enabled && <p className={styles.hint}>{c.turnOnHint}</p>}
                  <div className={styles.formActions}>
                    <Button
                      size="sm"
                      variant={grant.enabled ? "secondary" : "primary"}
                      disabled={working}
                      aria-label={grant.enabled ? c.turnOffLabel(name) : c.turnOnLabel(name)}
                      onClick={() =>
                        change(() => api.changeAutoConnect(grant.id, !grant.enabled), c.changed)
                      }
                    >
                      {grant.enabled ? c.turnOff : c.turnOn}
                    </Button>
                    <Button
                      size="sm"
                      disabled={working}
                      aria-label={c.removeLabel(name)}
                      onClick={() => change(() => api.removeAutoConnect(grant.id), c.removed)}
                    >
                      {c.remove}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        ))}
    </>
  );
}

/**
 * What each section of the account pages shows. A feature that belongs to a person adds its
 * section to `ACCOUNT_SECTIONS` in the router, its words to the packs, and its page here; the
 * menu, the paths and the sign-in around it are already there.
 */
const SECTION_PAGES: Record<AccountSection, ComponentType<SectionProps>> = {
  overview: Overview,
  repositories: Repositories,
  apps: Apps,
  sessions: Sessions,
  tokens: Tokens,
  "auto-connect": AutoConnect,
};

/** The pages of whoever is signed in: one menu down the side, one section beside it. */
export function AccountPage(props: AccountPageProps) {
  const { t, language } = useI18n();
  const { session } = useSession();
  const openSignIn = useSignInDialog();
  const { section, origin } = props;
  const features = useFeatures();

  useEffect(() => {
    applyHead(buildHead({ name: "account", section }, language, origin));
  }, [section, language, origin]);

  // Nothing here is anyone's until somebody is signed in: the sign-in dialog opens over the
  // page by itself, and signing in from it comes back to this section as it was asked for.
  const signedOut = session.status === "anonymous";
  useEffect(() => {
    if (signedOut) {
      openSignIn();
    }
  }, [signedOut, openSignIn]);

  // Where nobody can sign in there are no such pages.
  if (session.status === "disabled") {
    return <NotFoundPage />;
  }
  if (signedOut) {
    // What is left for someone who closed the dialog: what the page is, and the way back to it.
    return (
      <Container className={styles.page}>
        <h1 className={styles.title}>{t.account.title}</h1>
        <div className={styles.signedOut}>
          <Callout
            action={
              <Button
                size="sm"
                onClick={() => {
                  track("sign_in_open", { from: "account" });
                  openSignIn();
                }}
              >
                {t.auth.signIn}
              </Button>
            }
          >
            {t.auth.accountSignedOut}
          </Callout>
        </div>
      </Container>
    );
  }
  if (session.status !== "user") {
    return (
      <Container className={styles.page}>
        <Skeleton lines={6} label={t.common.loading} />
      </Container>
    );
  }

  const sections = sectionsOf(session.user, features);
  // A section of what the person does not have is a page that is not there.
  if (!sections.includes(section)) {
    return <NotFoundPage />;
  }
  const Section = SECTION_PAGES[section];
  return (
    <Container className={styles.page}>
      <h1 className={styles.title}>{t.account.title}</h1>
      <div className={styles.layout}>
        <nav className={styles.nav} aria-label={t.account.navigation}>
          <ul>
            {sections.map((name) => (
              <li key={name}>
                <Link href={accountHref(name)} aria-current={name === section ? "page" : undefined}>
                  {sectionTitle(t, session.user, name)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <section className={styles.panel} aria-labelledby="account-section">
          <h2 id="account-section" className={styles.heading}>
            {sectionTitle(t, session.user, section)}
          </h2>
          <Section key={`${section} ${session.user.login}`} user={session.user} origin={origin} />
        </section>
      </div>
    </Container>
  );
}
