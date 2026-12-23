import type { RestPacks, RestRepositoryCard } from "@skillcdn/core";
import { useEffect } from "react";
import { track } from "../analytics.js";
import { type ApiError, api } from "../api/client.js";
import { resourceKeys } from "../api/keys.js";
import { useMorePages } from "../api/use-more-pages.js";
import { type Resource, useResource } from "../api/use-resource.js";
import { useSession } from "../auth/session.js";
import { ErrorCallout } from "../components/error-callout.js";
import { RepositoryGrid } from "../components/repository-card.js";
import { useSignInDialog } from "../components/sign-in-dialog.js";
import { Button, Callout, Container, EmptyState, Skeleton } from "../components/ui.js";
import { hasLanding, useFeatures } from "../features.js";
import { useI18n } from "../i18n/index.js";
import { Link } from "../navigation.js";
import { browseHref, docsHref, localOwnerHref } from "../router.js";
import { applyHead, buildHead } from "../seo/head.js";
import styles from "./own-packs.module.css";

// The packs of the deployment's own directory (ADR-0168), as the browse page and the page of
// an owner list them: the ones this browser may read, a page at a time. The server renders the
// first page with the document; the rest is asked for when someone wants it.

/** Where the documentation says how a pack gets into the directory, and how one is read with a token. */
const DIRECTORY_GUIDE = `${docsHref("self-hosting")}#packs-from-a-directory-of-the-deployment`;
const TOKEN_GUIDE = `${docsHref("permissions")}#packs-of-the-deployments-own-directory`;

const NOTHING: RestPacks = { items: [], nextCursor: null };

export interface OwnPacksState {
  /** The first page, as the server rendered it or the browser asked for it. */
  readonly first: Resource<RestPacks> & { readonly reload: () => void };
  /** Every pack loaded so far, in the listing's order: by owner, then by name. */
  readonly items: readonly RestRepositoryCard[];
  /** Whether there are more to ask for, and the way to. */
  readonly more: {
    readonly cursor: string | null;
    readonly loading: boolean;
    readonly error: ApiError | undefined;
    readonly load: () => void;
  };
}

/** The deployment's own packs that this browser may read: every owner's, or one owner's. */
export function useOwnPacks(owner: string | undefined): OwnPacksState {
  const features = useFeatures();
  const listed = features.packs !== "none";
  const first = useResource(listed ? resourceKeys.packs(owner) : "packs none", (signal) =>
    listed ? api.packs(owner === undefined ? {} : { owner }, signal) : Promise.resolve(NOTHING),
  );
  const pages = useMorePages((cursor, signal) =>
    api.packs(owner === undefined ? { cursor } : { owner, cursor }, signal),
  );
  const loaded = first.state === "ready" ? [first.value, ...pages.pages] : [];
  const cursor = loaded.at(-1)?.nextCursor ?? null;
  return {
    first,
    items: loaded.flatMap((page) => page.items),
    more: {
      cursor,
      loading: pages.loading,
      error: pages.error,
      load: () => pages.loadMore(cursor),
    },
  };
}

/** The way to the rest of a listing, under what is shown of it. */
function More(props: { readonly more: OwnPacksState["more"] }) {
  const { t } = useI18n();
  const { more } = props;
  return (
    <>
      {more.error !== undefined && <ErrorCallout error={more.error} />}
      {more.cursor !== null && (
        <p className={styles.more}>
          <Button disabled={more.loading} onClick={more.load}>
            {more.loading ? t.common.loading : t.browse.own.more}
          </Button>
        </p>
      )}
    </>
  );
}

/**
 * The deployment's own packs on the browse page, under the name of each owner, which leads to
 * the owner's page. A pack the operator features is shown with the featured ones and not again
 * here, and the heading says "other" where that is so. Where there is nothing to list the page
 * says why: no pack is in the directory yet, or the packs here may be private (ADR-0180), as the
 * listing says; a listing that could not be had is not an empty one, and is said and asked for
 * again. Where the installation keeps accounts (ADR-0172), a visitor is offered signing
 * in, under the packs everyone reads too where a pack may be private, and a member no grant
 * covers a pack for is told who decides what they read.
 */
export function OwnPacks(props: {
  readonly packs: OwnPacksState;
  /** The addresses the page shows as featured. */
  readonly featured: readonly string[];
  /** Whether the featured list has answered: an empty directory is said only once it has. */
  readonly settled: boolean;
}) {
  const { t } = useI18n();
  const features = useFeatures();
  const { session } = useSession();
  const openSignIn = useSignInDialog();
  const { packs, featured, settled } = props;
  if (features.packs === "none") {
    return null;
  }
  if (packs.first.state === "error") {
    return (
      <section className={styles.section}>
        <ErrorCallout error={packs.first.error} onRetry={packs.first.reload} />
      </section>
    );
  }
  if (packs.first.state === "loading") {
    return (
      <section className={styles.section}>
        <Skeleton label={t.common.loading} />
      </section>
    );
  }
  // An account of the installation is told by its role: an administrator reads every pack, so
  // to one an empty list is an empty directory; a member reads what grants cover.
  const account =
    session.status === "user" && session.user.host === "local" ? session.user.role : null;
  // Whether a pack may be private here, as the listing says; a server that does not say is
  // taken at its default.
  const restricted =
    packs.first.state === "ready"
      ? (packs.first.value.restricted ?? features.packs === "token")
      : features.packs === "token";
  // Known only once the browser has asked who is there; the server renders the rest alone.
  const offered = restricted && session.status === "anonymous" && session.signsInWith === "local";
  const signIn = (
    <>
      <p>{t.browse.token.signIn}</p>
      <Button
        size="sm"
        variant="primary"
        onClick={() => {
          track("sign_in_open", { from: "browse" });
          openSignIn();
        }}
      >
        {t.auth.signIn}
      </Button>
    </>
  );
  if (packs.items.length === 0) {
    if (restricted && account === "member") {
      return (
        <section className={styles.section}>
          <EmptyState title={t.browse.member.title}>{t.browse.member.body}</EmptyState>
        </section>
      );
    }
    if (restricted && account !== "admin") {
      return (
        <section className={styles.section}>
          <EmptyState title={t.browse.token.title} action={offered ? signIn : undefined}>
            {t.browse.token.body} <Link href={TOKEN_GUIDE}>{t.browse.token.guide}</Link>
          </EmptyState>
        </section>
      );
    }
    // With something featured the page is not empty, and says nothing of the directory.
    return settled && featured.length === 0 ? (
      <section className={styles.section}>
        <EmptyState title={t.browse.empty.title}>
          {t.browse.empty.body} <Link href={DIRECTORY_GUIDE}>{t.browse.empty.guide}</Link>
        </EmptyState>
      </section>
    ) : null;
  }
  const shown = packs.items.filter((item) => !featured.includes(item.address));
  if (shown.length === 0 && packs.more.cursor === null) {
    return null;
  }
  const owners = [...new Set(shown.map((item) => item.repository.owner))];
  return (
    <section className={styles.section} aria-labelledby="own-packs">
      <h2 id="own-packs" className={styles.heading}>
        {featured.length > 0 ? t.browse.own.titleAfterFeatured : t.browse.own.title}
      </h2>
      {owners.map((owner) => (
        <div key={owner} className={styles.group}>
          <h3 className={styles.owner}>
            <Link href={localOwnerHref(owner)}>{owner}</Link>
          </h3>
          <RepositoryGrid items={shown.filter((item) => item.repository.owner === owner)} />
        </div>
      ))}
      <More more={packs.more} />
      {offered && <div className={styles.signIn}>{signIn}</div>}
    </section>
  );
}

export interface LocalOwnerPageProps {
  readonly origin: string;
  readonly owner: string;
}

/**
 * The page of an owner of the deployment's own packs (ADR-0168): the owner's packs this browser
 * may read. An owner none of whose packs it may read is shown as a name nothing is under, which
 * is what a name nobody has is shown as.
 */
export function LocalOwnerPage(props: LocalOwnerPageProps) {
  const { t, language } = useI18n();
  const { owner, origin } = props;
  const landing = hasLanding(useFeatures());
  const packs = useOwnPacks(owner);
  const { first } = packs;
  const found = first.state === "ready" && first.value.items.length > 0;
  // The head offers the page to search engines only once it is known to be one, and only where
  // it shows no private pack (ADR-0180), as the server says it.
  const indexable =
    found && first.value.items.every((item) => item.repository.visibility !== "private");
  useEffect(() => {
    applyHead(
      buildHead({ name: "local-owner", owner }, language, origin, { localOwner: indexable }),
    );
  }, [owner, language, origin, indexable]);

  if (first.state === "loading") {
    return (
      <Container className={styles.page}>
        <Skeleton lines={6} label={t.common.loading} />
      </Container>
    );
  }
  if (first.state === "error") {
    return (
      <Container className={styles.page}>
        <ErrorCallout error={first.error} onRetry={first.reload} />
      </Container>
    );
  }
  const all = (
    <p className={styles.all}>
      <Link href={browseHref(landing)}>
        <span aria-hidden="true">← </span>
        {t.browse.owner.all}
      </Link>
    </p>
  );
  if (!found) {
    return (
      <Container className={styles.page}>
        <Callout title={t.browse.owner.notFound.title}>{t.browse.owner.notFound.body}</Callout>
        {all}
      </Container>
    );
  }
  return (
    <Container className={styles.page}>
      <header className={styles.header}>
        <p className={styles.kicker}>{t.browse.owner.kicker}</p>
        <h1 className={styles.title}>{owner}</h1>
      </header>
      <section className={styles.section}>
        <RepositoryGrid items={packs.items} />
        <More more={packs.more} />
      </section>
      {all}
    </Container>
  );
}
