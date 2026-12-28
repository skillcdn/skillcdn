import { type ReactNode, useEffect, useState } from "react";
import type { AnalyticsState } from "../analytics.js";
import { hasLanding, useFeatures } from "../features.js";
import { useI18n } from "../i18n/index.js";
import { useLegalLinks } from "../legal-links.js";
import { Link } from "../navigation.js";
import { PATHS } from "../router.js";
import { LINKS } from "../site.js";
import { useSitePages } from "../site-config.js";
import { sitePageHref, sitePageLabel } from "../site-pages.js";
import { BrandLogo } from "./brand.js";
import { ConsentBanner } from "./consent-banner.js";
import { LanguageSwitcher } from "./language-switcher.js";
import styles from "./layout.module.css";
import { cx } from "./ui.js";
import { UserMenu } from "./user-menu.js";

export function Layout(props: {
  readonly children: ReactNode;
  /** A page wider than the others, with the header and the footer as wide as it. */
  readonly wide?: boolean;
}) {
  const { t, language } = useI18n();
  const features = useFeatures();
  // A deployment without a landing (ADR-0168) has no start page and no browse page beside its
  // front page, which is the browse page; and nothing in its frame speaks for the service.
  const landing = hasLanding(features);
  // The pages of the installation's own that ask for a place in the menu (ADR-0099).
  const sitePages = useSitePages().filter((page) => page.menu === true);
  // The deployment's own pages are written into the head by the server, so they are known only
  // once the page is up: until then, as in prerendered markup, the footer has none.
  const legal = useLegalLinks() ?? {};
  // So is what the bootstrap left about analytics: the footer offers the choice once the page is
  // up, to everyone who has one to make (ADR-0051).
  const [analytics, setAnalytics] = useState<AnalyticsState | undefined>(undefined);
  const [choices, setChoices] = useState(false);
  useEffect(() => {
    setAnalytics(window.skillcdnAnalytics);
  }, []);
  // Where the deployment shows the builders, the footer has their chat and their organization,
  // which leave the site.
  const community = features.landingSections.includes("builders")
    ? [
        { href: LINKS.builders, label: t.footer.community },
        { href: LINKS.buildersOrganization, label: t.footer.builders },
      ]
    : [];
  const links = [
    ...(legal.termsUrl === undefined ? [] : [{ href: legal.termsUrl, label: t.footer.terms }]),
    ...(legal.privacyUrl === undefined
      ? []
      : [{ href: legal.privacyUrl, label: t.footer.privacy }]),
    ...(legal.contactEmail === undefined
      ? []
      : [{ href: `mailto:${legal.contactEmail}`, label: t.footer.contact }]),
  ];
  const offersChoice = analytics !== undefined && !analytics.refused;
  return (
    <div className={cx(styles.page, props.wide === true && styles.wide)}>
      {/* The field and the far light. It is an element and not another background layer on the
          page because it has to move at its own speed, and only a transform moves without asking
          the main thread for a repaint on every frame. */}
      <div className={styles.room} aria-hidden="true" />
      <a className={styles.skip} href="#content">
        {t.nav.skipToContent}
      </a>
      <header className={styles.header}>
        <div className={styles.bar}>
          <Link className={styles.brand} href={PATHS.landing} aria-label={t.nav.home}>
            <BrandLogo className={styles.logo} />
          </Link>
          <nav className={cx(styles.nav, !landing && styles.navPlain)} aria-label={t.nav.main}>
            {landing && <Link href={PATHS.start}>{t.nav.start}</Link>}
            {landing && <Link href={PATHS.explore}>{t.nav.explore}</Link>}
            {features.search && <Link href={PATHS.search}>{t.nav.search}</Link>}
            <Link href={PATHS.docs}>{t.nav.docs}</Link>
            {sitePages.map((page) => (
              <Link key={page.key} href={sitePageHref(page.key)}>
                {sitePageLabel(page, language)}
              </Link>
            ))}
            {landing && <a href={LINKS.repository}>{t.nav.github}</a>}
          </nav>
          <div className={styles.controls}>
            <LanguageSwitcher />
            <UserMenu />
          </div>
        </div>
      </header>
      <main id="content" className={styles.main}>
        {props.children}
      </main>
      <footer className={styles.footer}>
        <div className={styles.footerInner}>
          {/* The name and the deployment's own pages share one line, at the two ends of the
              page: where its builders are, its terms, its privacy policy and whom to write to,
              each only where the deployment has it. What the site promises sits under them,
              quietly. */}
          <div className={styles.footerTop}>
            <p className={styles.footerBrand}>
              <BrandLogo className={styles.logo} label={t.meta.siteName} />
            </p>
            {(community.length > 0 || links.length > 0 || offersChoice) && (
              <ul className={styles.footerLinks}>
                {community.map((link) => (
                  <li key={link.href}>
                    <a href={link.href} target="_blank" rel="noopener noreferrer">
                      {link.label}
                    </a>
                  </li>
                ))}
                {links.map((link) => (
                  <li key={link.href}>
                    <a href={link.href}>{link.label}</a>
                  </li>
                ))}
                {offersChoice && (
                  <li>
                    <button type="button" onClick={() => setChoices(true)}>
                      {t.consent.choices}
                    </button>
                  </li>
                )}
              </ul>
            )}
          </div>
          {landing && <p className={styles.footerNote}>{t.footer.tagline}</p>}
        </div>
      </footer>
      <ConsentBanner analytics={analytics} choices={choices} onClose={() => setChoices(false)} />
    </div>
  );
}
