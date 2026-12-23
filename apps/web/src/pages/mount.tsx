import {
  type Address,
  formatAddress,
  LOCAL_HOST_KEY,
  type RestMount,
  type RestSkill,
  type RestUser,
} from "@skillcdn/core";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { pageOfMount, track, useAnalyticsPage } from "../analytics.js";
import { ApiError, api } from "../api/client.js";
import { resourceKeys } from "../api/keys.js";
import { useResource } from "../api/use-resource.js";
import { type Session, useSession, useUser } from "../auth/session.js";
import { AddressForm } from "../components/address-form.js";
import { ConnectGuide } from "../components/connect-guide.js";
import { ConnectStrip } from "../components/connect-strip.js";
import { ErrorCallout } from "../components/error-callout.js";
import { useSignInDialog } from "../components/sign-in-dialog.js";
import {
  Avatar,
  Badge,
  Button,
  Callout,
  Container,
  cx,
  Picture,
  Skeleton,
  Spinner,
  VerifiedMark,
} from "../components/ui.js";
import ui from "../components/ui.module.css";
import { hasLanding, useFeatures } from "../features.js";
import { useI18n } from "../i18n/index.js";
import { repositoryDescription, repositoryName, translationFor } from "../i18n/repository-text.js";
import { Link } from "../navigation.js";
import { accountHref, browseHref, type MountView } from "../router.js";
import { applyHead, buildHead } from "../seo/head.js";
import { hostTreeUrl } from "./host-links.js";
import { LicenseValue } from "./license.js";
import styles from "./mount.module.css";
import { MountFile } from "./mount-file.js";
import { MountOverview } from "./mount-overview.js";
import { MountGoneContext } from "./mount-part-error.js";
import { MountSkill } from "./mount-skill.js";

/** A small label, then the value in the code face, or in the text face for a value that is words. */
function Fact(props: {
  readonly label: string;
  readonly children: ReactNode;
  readonly plain?: boolean;
}) {
  return (
    <li className={styles.fact}>
      <span className={styles.factLabel}>{props.label}</span>
      {props.plain === true ? (
        <span className={styles.factText}>{props.children}</span>
      ) : (
        <code>{props.children}</code>
      )}
    </li>
  );
}

/**
 * The way for whoever administers the repository at the git host to have it indexed now, with
 * its documents embedded ahead of everything else (ADR-0064). Shown to them alone, which the
 * server says once the session is known: nothing of it is in the server's render.
 */
function IndexNow(props: { readonly address: Address; readonly onAsked: () => void }) {
  const user = useUser();
  return user === undefined || !offersIndexNow(props.address, user) ? null : (
    <IndexNowFor {...props} login={user.login} />
  );
}

/**
 * Whether the page asks the server if `user` may have the address indexed now: a person of the
 * git host the repository is at, which names its administrators. An account of the installation
 * is nobody there, and a pack of the deployment's own directory has no administrator there: it is
 * read now by those of the installation, from their own pages. Asked for either, the server would
 * only refuse, on every page of a pack.
 */
export function offersIndexNow(address: Address, user: RestUser): boolean {
  return address.host !== LOCAL_HOST_KEY && address.host === user.host;
}

function IndexNowFor(props: {
  readonly address: Address;
  readonly login: string;
  readonly onAsked: () => void;
}) {
  const { t } = useI18n();
  const { address, login } = props;
  const mine = useResource(resourceKeys.myIndex(login, address), (signal) =>
    api.myIndex(address, signal),
  );
  const [asked, setAsked] = useState<{
    readonly busy: boolean;
    readonly queued?: boolean;
    readonly error?: ApiError;
  }>({ busy: false });
  // Anyone the server tells nothing, or whom it refuses, sees no way to ask: the page is about
  // the repository, and this is not theirs.
  if (mine.state !== "ready" || !mine.value.administers) {
    return null;
  }
  const ask = () => {
    if (asked.busy) {
      return;
    }
    setAsked({ busy: true });
    api.indexNow(address).then(
      (answer) => {
        track("index_now", { queued: answer.queued });
        setAsked({ busy: false, queued: answer.queued });
        props.onAsked();
      },
      (error: unknown) =>
        setAsked({
          busy: false,
          error:
            error instanceof ApiError ? error : new ApiError(0, "unknown", "Unexpected failure."),
        }),
    );
  };
  return (
    <div className={styles.indexNow}>
      <Button size="sm" onClick={ask} disabled={asked.busy} title={t.mount.indexNow.hint}>
        {asked.busy ? t.common.loading : t.mount.indexNow.button}
      </Button>
      {asked.queued !== undefined && (
        <span className={styles.note}>
          {asked.queued ? t.mount.indexNow.queued : t.mount.indexNow.already}
        </span>
      )}
      {asked.error !== undefined && <ErrorCallout error={asked.error} />}
    </div>
  );
}

function MountHeader(props: {
  readonly origin: string;
  readonly address: Address;
  readonly mount: RestMount | undefined;
  /**
   * What the page shows, for the address under the name; none on the page of the address,
   * which has the guide itself, and while the address cannot be served.
   */
  readonly use: "skill" | "folder" | undefined;
  /** Asks the server about the address again: after an administrator had it indexed now. */
  readonly reload: () => void;
}) {
  const { t, language } = useI18n();
  const { address, mount } = props;
  // A pack of the deployment's own directory is no repository of a git host, and follows the
  // directory's working tree, which is no branch.
  const local = address.host === LOCAL_HOST_KEY;
  const repository =
    mount === undefined
      ? `${address.owner}/${address.repo}`
      : `${mount.repository.owner}/${mount.repository.name}`;
  // A repository with a manifest goes by the name and the description it gives itself, in the
  // visitor's language when it translated them.
  const manifest = mount?.index.status === "ready" ? mount.index.manifest : null;
  const name = (manifest === null ? null : repositoryName(manifest, language)) ?? repository;
  const description =
    manifest === null ? mount?.repository.description : repositoryDescription(manifest, language);
  // Text shown as the author wrote it is in the repository's language, when the manifest says.
  const descriptionLanguage =
    manifest !== null && translationFor(manifest.translations, language)?.description == null
      ? (manifest.language ?? undefined)
      : undefined;

  return (
    <header className={styles.header}>
      {/* The repository's picture over the header when it has one, and its owner's on the lower
          edge of it; without one, the owner's stands alone above the name (ADR-0031). */}
      {mount?.image != null && <Picture className={styles.banner} src={mount.image} eager />}
      {mount !== undefined && (
        <Avatar className={styles.avatar} src={mount.repository.avatar} size="lg" eager />
      )}
      {/* The mark belongs to the name: it says someone vouches for what this address resolves to. */}
      <h1 className={styles.title}>
        {name}
        {mount?.verified === true && (
          <>
            {" "}
            <VerifiedMark label={t.mount.verified} hint={t.mount.verifiedHint} />
          </>
        )}
      </h1>
      {description != null && (
        <p className={styles.description} lang={descriptionLanguage}>
          {description}
        </p>
      )}
      {/* Away from the guide, the address to connect with comes before the facts about the
          commit: the one is what the visitor came for, the other is there for whoever asks. */}
      {props.use !== undefined && (
        <ConnectStrip origin={props.origin} address={address} kind={props.use} />
      )}
      {mount !== undefined && (
        <div className={styles.facts}>
          {/* What the address resolved to, under the name: the branch or ref it follows, the
              commit, and the license, linked to its file where there is one. */}
          <ul className={styles.factList}>
            {/* Said first: who else can open this page is what a person checks before sharing it. */}
            {mount.repository.visibility === "private" && (
              <li>
                {/* A pack of this server's own is private by its setting, not by a git host. */}
                {mount.repository.host === LOCAL_HOST_KEY ? (
                  <Badge title={t.privatePack.hint}>{t.privatePack.mark}</Badge>
                ) : (
                  <Badge title={t.mount.privateHint}>{t.mount.private}</Badge>
                )}
              </li>
            )}
            {!mount.verified && (
              <li>
                <Badge tone="warning" title={t.mount.unverifiedHint}>
                  {t.mount.unverified}
                </Badge>
              </li>
            )}
            {name !== repository && (
              <Fact label={local ? t.mount.pack : t.mount.repository}>{repository}</Fact>
            )}
            {mount.pinned ? (
              <Fact label={t.mount.pinned}>{mount.commit.slice(0, 7)}</Fact>
            ) : (
              <>
                {!local && (
                  <Fact label={mount.ref === null ? t.mount.defaultBranch : t.mount.ref}>
                    {mount.ref ?? mount.repository.defaultBranch}
                  </Fact>
                )}
                <Fact label={t.mount.commit}>{mount.commit.slice(0, 7)}</Fact>
              </>
            )}
            {mount.path !== "" && <Fact label={t.mount.path}>{mount.path}</Fact>}
            {mount.index.status === "ready" && mount.index.license !== undefined && (
              <Fact label={t.mount.license} plain={mount.index.license.name === null}>
                <LicenseValue license={mount.index.license} mount={mount} />
              </Fact>
            )}
            {/* How an agent's search of this repository matches (ADR-0064), and how far the
                embedding of its documents has come while it is still going. */}
            {mount.index.status === "ready" && mount.index.search !== undefined && (
              <Fact label={t.mount.search.mode} plain>
                <span
                  title={
                    mount.index.search.meaning
                      ? t.mount.search.meaningHint
                      : t.mount.search.wordsHint
                  }
                >
                  {mount.index.search.meaning ? t.mount.search.meaning : t.mount.search.words}
                </span>
                {mount.index.search.embedding?.status === "in_progress" && (
                  <span className={styles.factNote}>
                    {t.mount.search.embedding(
                      mount.index.search.embedding.embedded,
                      mount.index.search.embedding.total,
                    )}
                  </span>
                )}
              </Fact>
            )}
          </ul>
          <NewestNotice mount={mount} />
          {hostTreeUrl(mount) !== undefined && (
            <a
              className={styles.hostLink}
              href={hostTreeUrl(mount)}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t.mount.viewOnHost}
            </a>
          )}
          <IndexNow address={address} onAsked={props.reload} />
        </div>
      )}
    </header>
  );
}

/**
 * While another commit's index is served (ADR-0068), the one place a person is told: which
 * commit the page shows, which commit is the newest, and why the newest is not served. An agent
 * is told once as it connects, the same way.
 */
function NewestNotice(props: { readonly mount: RestMount }) {
  const { t } = useI18n();
  const { mount } = props;
  const newest = mount.newest;
  if (newest == null) return null;
  const failed = newest.status === "failed";
  const code = newest.errorCode ?? "unknown";
  const rebuilding = newest.commit === mount.commit;
  const title = rebuilding
    ? t.mount.rebuilding.title
    : t.mount.newest.title(mount.commit.slice(0, 7));
  let body: string;
  if (rebuilding) {
    body = failed ? t.mount.rebuilding.failed(code) : t.mount.rebuilding.body;
  } else {
    body = failed
      ? t.mount.newest.failed(newest.commit.slice(0, 7), code)
      : t.mount.newest.indexing(newest.commit.slice(0, 7));
  }
  return (
    <Callout {...(failed ? { tone: "warning" as const } : {})} title={title}>
      {body}
    </Callout>
  );
}

/**
 * What stands under an address that was not found, for whoever looks. A repository of a git host
 * may be one to sign in there for, or one the host's app is not installed on. A pack of the
 * deployment's own directory may be private (ADR-0180): signing in may show it, where the
 * installation keeps accounts, and a member reads what an administrator lets them; an
 * administrator reads every pack, and nobody else reads one by signing in. Without a git host an
 * address of one is nothing to anyone, and nothing is said of a host. The server answers the same
 * for each of these and for a name that does not exist (docs/specs/permissions.md), so this says
 * what to try, not what is the case.
 */
export function notFoundHint(
  address: Address,
  gitHost: boolean,
  session: Session,
): "host-signed-out" | "host-signed-in" | "pack-signed-out" | "pack-signed-in" | undefined {
  if (address.host === LOCAL_HOST_KEY) {
    if (session.status === "anonymous") {
      return session.signsInWith === "local" ? "pack-signed-out" : undefined;
    }
    return session.status === "user" && session.user.role === "member"
      ? "pack-signed-in"
      : undefined;
  }
  if (!gitHost) {
    return undefined;
  }
  return session.status === "anonymous"
    ? "host-signed-out"
    : session.status === "user"
      ? "host-signed-in"
      : undefined;
}

/** The hint {@link notFoundHint} chooses, with the way on it offers. */
export function PrivateHint(props: { readonly address: Address }) {
  const { t } = useI18n();
  const { session } = useSession();
  const features = useFeatures();
  const openSignIn = useSignInDialog();
  // The dialog opens over this page, which shows itself again once they are signed in: at the
  // git host, or as an account of the installation, as the deployment signs people in.
  const signIn = (
    <Button
      size="sm"
      onClick={() => {
        track("sign_in_open", { from: "private" });
        openSignIn();
      }}
    >
      {t.auth.signIn}
    </Button>
  );
  switch (notFoundHint(props.address, features.gitHost, session)) {
    case "pack-signed-out":
      return <Callout action={signIn}>{t.auth.privatePack.signedOut}</Callout>;
    case "pack-signed-in":
      return <Callout>{t.auth.privatePack.signedIn}</Callout>;
    case "host-signed-out":
      return <Callout action={signIn}>{t.auth.privateSignedOut}</Callout>;
    case "host-signed-in":
      return (
        <Callout
          action={
            <Link
              className={cx(ui.button, ui.secondary, ui.small)}
              href={accountHref("repositories")}
            >
              {t.auth.privateManage}
            </Link>
          }
        >
          {t.auth.privateSignedIn}
        </Callout>
      );
    default:
      return null;
  }
}

function MountBody(props: {
  readonly address: Address;
  readonly view: MountView;
  readonly mount: RestMount;
  readonly stalled: boolean;
  readonly onSkill: (skill: RestSkill | undefined) => void;
}) {
  const { t } = useI18n();
  const { address, view, mount } = props;

  // Every read needs the indexed publication policy, including direct README links.
  if (mount.index.status === "indexing") {
    return (
      <Callout
        title={t.mount.indexing.title}
        action={props.stalled ? undefined : <Spinner label={t.common.loading} />}
      >
        {props.stalled ? t.mount.indexing.slow : t.mount.indexing.body}
      </Callout>
    );
  }
  if (mount.index.status === "failed") {
    return (
      <Callout tone="warning" title={t.mount.failed.title}>
        {t.mount.failed.body(mount.index.errorCode)}
      </Callout>
    );
  }
  if (view.kind === "file") {
    return <MountFile address={address} mount={mount} path={view.path} section={view.section} />;
  }
  return view.kind === "skill" ? (
    <MountSkill
      key={view.path}
      address={address}
      mount={mount}
      path={view.path}
      onLoaded={props.onSkill}
    />
  ) : (
    <MountOverview
      key={`${view.path ?? address.path} ${view.query ?? ""}`}
      address={address}
      index={mount.index}
      query={view.query}
      path={view.path ?? address.path}
    />
  );
}

export interface MountPageProps {
  readonly origin: string;
  readonly address: Address;
  readonly view: MountView;
}

/** The explorer view of one address: what it serves, and how to connect an agent to it. */
export function MountPage(props: MountPageProps) {
  const { t, language } = useI18n();
  const { address, view, origin } = props;
  const features = useFeatures();
  const landing = hasLanding(features);
  // Asked again while the commit is being indexed, and while its documents are being embedded,
  // so that the page shows the search catching up.
  const key = resourceKeys.mount(address);
  const asked = useResource(
    key,
    (signal) => api.mount(address, signal),
    (value) =>
      value.index.status === "indexing" ||
      (value.index.status === "ready" && value.index.search?.embedding?.status === "in_progress"),
  );
  // A part of the page that is told that nothing is at the address any more, since a grant was
  // taken away or the pack made private while the page was open, was told what the page as a
  // whole would be: it says so, and nothing is asked of the server for it.
  const [gone, setGone] = useState<{ readonly key: string; readonly error: ApiError }>();
  const onGone = useCallback((error: ApiError) => setGone({ key, error }), [key]);
  const mount =
    gone?.key === key
      ? {
          state: "error" as const,
          error: gone.error,
          reload: () => {
            setGone(undefined);
            asked.reload();
          },
        }
      : asked;
  const [skill, setSkill] = useState<RestSkill | undefined>(undefined);
  const loaded = mount.state === "ready" ? mount.value : undefined;

  // The head says what this view shows, once it knows: the same head the server writes.
  useEffect(() => {
    applyHead(
      buildHead({ name: "mount", address, view }, language, origin, {
        mount: loaded,
        skill: view.kind === "skill" ? skill : undefined,
      }),
    );
  }, [address, view, language, origin, loaded, skill]);

  // And so do analytics, once the server has answered: the address when the repository is
  // public, a name for it otherwise (src/analytics.ts).
  useAnalyticsPage(
    pageOfMount(address, view, {
      mount: loaded,
      error: mount.state === "error" ? mount.error : undefined,
      skillLoaded: skill !== undefined,
    }),
    origin,
    language,
  );

  // Name and description, then how to connect an agent, then what it serves. The guide is for
  // the address as a whole, so it is on the page of the address: a folder, a skill, a file or
  // a search is what the visitor came for, and carries the address under the name instead,
  // which leads back to the guide.
  const atRoot =
    view.kind === "overview" &&
    view.query === undefined &&
    (view.path === undefined || view.path === address.path);
  const use =
    atRoot || mount.state === "error" ? undefined : view.kind === "skill" ? "skill" : "folder";

  return (
    <Container className={styles.page}>
      <MountHeader
        origin={origin}
        address={address}
        mount={loaded}
        use={use}
        reload={mount.reload}
      />
      {atRoot && mount.state !== "error" && (
        <ConnectGuide origin={origin} address={address} mount={loaded} />
      )}
      <div className={styles.content}>
        {mount.state === "loading" && <Skeleton lines={6} label={t.common.loading} />}
        {mount.state === "error" && (
          <ErrorCallout
            error={mount.error}
            onRetry={mount.reload}
            {...(address.host === LOCAL_HOST_KEY ? { about: "pack" as const } : {})}
          />
        )}
        {mount.state === "error" && mount.error.code === "mount.repo_not_found" && (
          <PrivateHint address={address} />
        )}
        {/* An address that resolves to nothing is, most of the time, a slip of a character: the
            address stays in a field to fix, and the featured skills are a way out. */}
        {mount.state === "error" && mount.error.status === 404 && (
          <div className={styles.lost}>
            <p className={styles.note}>{landing ? t.mount.lost.lead : t.mount.lost.plainLead}</p>
            {/* The field opens a repository of a git host: without one (ADR-0168) there is none. */}
            {features.gitHost && (
              <AddressForm
                origin={origin}
                initialValue={formatAddress(address).replace(/^\/gh\//, "")}
              />
            )}
            <p className={styles.note}>
              <Link href={browseHref(landing)}>
                {landing ? t.mount.lost.explore : t.mount.lost.packs}
                <span aria-hidden="true"> →</span>
              </Link>
            </p>
          </div>
        )}
        {mount.state === "ready" && (
          <>
            {mount.value.index.status === "ready" && mount.value.index.truncated && (
              <Callout tone="warning">
                {address.host === LOCAL_HOST_KEY ? t.mount.truncatedPack : t.mount.truncated}
              </Callout>
            )}
            <MountGoneContext value={onGone}>
              <MountBody
                address={address}
                view={view}
                mount={mount.value}
                stalled={mount.stalled}
                onSkill={setSkill}
              />
            </MountGoneContext>
          </>
        )}
      </div>
    </Container>
  );
}
