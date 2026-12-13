import { formatAddress, parseAddress, type RestFeatured } from "@skillcdn/core";
import { useEffect, useRef, useState } from "react";
import { api } from "../api/client.js";
import { resourceKeys } from "../api/keys.js";
import { type Resource, useResource } from "../api/use-resource.js";
import { AuthorsInvite } from "../components/authors-invite.js";
import { RepositoryGrid } from "../components/repository-card.js";
import { SearchForm } from "../components/search-form.js";
import { Button, Container, Skeleton } from "../components/ui.js";
import { hasLanding, useFeatures } from "../features.js";
import { useI18n } from "../i18n/index.js";
import styles from "./explore.module.css";
import { OwnPacks, useOwnPacks } from "./own-packs.js";

/** Cards per page. The list is the operator's and arrives whole; the page keeps it readable. */
const PAGE_SIZE = 12;

type FeaturedItems = RestFeatured["items"];

/** The featured repositories the page shows: each address once, without what is retired. */
function shownFeatured(items: FeaturedItems): FeaturedItems {
  const seen = new Set<string>();
  return items.filter((item) => {
    const parsed = parseAddress(item.address);
    if (!parsed.ok) return false;
    const address = parsed.value;
    // Retired public examples are now hidden, test-only fixtures, including at named refs.
    if (
      address.owner === "skillcdn" &&
      address.repo === "skillcdn" &&
      /^skills\/(?:single-skill|multi-skill|hostile|with-manifest)(?:\/|$)/.test(address.path)
    )
      return false;
    const canonical = formatAddress(address);
    if (seen.has(canonical)) return false;
    seen.add(canonical);
    return true;
  });
}

/**
 * The operator's featured list (ADR-0026, ADR-0028): what the explorer leads with. It is its own
 * list, apart from the showcase of the front page; a fresh deployment with a git host features
 * the reference repository until the operator features something.
 */
function Featured(props: {
  readonly featured: Resource<RestFeatured>;
  readonly items: FeaturedItems;
}) {
  const { t } = useI18n();
  const { featured, items } = props;
  const [page, setPage] = useState(1);
  const top = useRef<HTMLElement>(null);
  // A new page starts where the list starts, not wherever the buttons were.
  useEffect(() => {
    if (page > 1) top.current?.scrollIntoView({ block: "start", behavior: "instant" });
  }, [page]);

  // The front page works without this list, so a failure to load it is not worth an error.
  if (featured.state === "error") {
    return null;
  }
  const head = (
    <div className={styles.featuredHead}>
      <p className={styles.kicker}>{t.explore.featuredKicker}</p>
      <h2 className={styles.heading}>{t.explore.featured}</h2>
      <p className={styles.featuredLead}>{t.explore.featuredLead}</p>
    </div>
  );
  if (featured.state === "loading") {
    return (
      <section className={styles.featured}>
        {head}
        <Skeleton label={t.common.loading} />
      </section>
    );
  }
  if (items.length === 0) {
    return null;
  }
  const pageCount = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const shown = items.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  return (
    <section className={styles.featured} ref={top}>
      {head}
      <RepositoryGrid items={shown} />
      {pageCount > 1 && (
        <nav className={styles.pagination} aria-label={t.explore.pages}>
          <Button size="sm" disabled={current === 1} onClick={() => setPage(current - 1)}>
            {t.explore.previous}
          </Button>
          <span aria-live="polite">{t.explore.page(current, pageCount)}</span>
          <Button size="sm" disabled={current === pageCount} onClick={() => setPage(current + 1)}>
            {t.explore.next}
          </Button>
        </nav>
      )}
    </section>
  );
}

/**
 * The browse page: the search box, what the operator features, the packs of the deployment's
 * own directory, and the box that opens a repository by its address. Beside a landing it speaks
 * as the landing does; where the deployment has no landing it is the front page (ADR-0168), and
 * says plainly what is here: no terms to try, and nothing that needs a git host where there is
 * none.
 */
export function ExplorePage(props: { readonly origin: string }) {
  const { t } = useI18n();
  const features = useFeatures();
  const landing = hasLanding(features);
  const featured = useResource(resourceKeys.featured(), (signal) => api.featured(signal));
  const items = featured.state === "ready" ? shownFeatured(featured.value.items) : [];
  const own = useOwnPacks(undefined);
  return (
    <Container className={styles.page}>
      <div className={styles.head}>
        {landing && <p className={styles.kicker}>{t.explore.kicker}</p>}
        <h1 className={styles.title}>{landing ? t.explore.title : t.browse.title}</h1>
        <p className={styles.lead}>{landing ? t.explore.lead : t.browse.lead}</p>
        {features.search &&
          (landing ? (
            <SearchForm className={styles.search} from="explore" chips={t.landing.search.chips} />
          ) : (
            <SearchForm
              className={styles.search}
              from="explore"
              placeholder={t.search.plain.placeholder}
            />
          ))}
      </div>
      <Featured featured={featured} items={items} />
      <OwnPacks
        packs={own}
        // What is featured is shown once, above; the heading says so where it is.
        featured={items.map((item) => item.address)}
        // Until the featured list has answered, nobody knows whether the directory is all there is.
        settled={featured.state !== "loading"}
      />
      {features.gitHost && (
        <AuthorsInvite origin={props.origin} className={styles.invite} footnote />
      )}
    </Container>
  );
}
