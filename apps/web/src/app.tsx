import {
  type ComponentType,
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useMemo,
  useState,
} from "react";
import { pageOfRoute, takeSignInStart, track, useAnalyticsPage } from "./analytics.js";
import {
  holdInitialData,
  type InitialData,
  InitialDataContext,
  nextInitialDataHold,
} from "./api/initial-data.js";
import styles from "./app.module.css";
import { SessionProvider, useSession } from "./auth/session.js";
import { Layout } from "./components/layout.js";
import { SignInDialogProvider } from "./components/sign-in-dialog.js";
import { Container, Skeleton } from "./components/ui.js";
import {
  DEFAULT_FEATURES,
  FeaturesContext,
  hasLanding,
  type SiteFeatures,
  useFeatures,
} from "./features.js";
import { I18nContext, LanguagePreferenceContext, messagesFor } from "./i18n/index.js";
import { LANGUAGE_PENDING_ATTRIBUTE, type Language, resolveLanguage } from "./i18n/languages.js";
import { LegalLinksProvider } from "./legal-links.js";
import { type AppLocation, LocationProvider, navigate, useLocation } from "./navigation.js";
import type { AccountPageProps } from "./pages/account.js";
import type { ConnectPageProps } from "./pages/connect.js";
import type { ConsentPageProps } from "./pages/consent.js";
import type { DocsPageProps } from "./pages/docs.js";
import { ExplorePage } from "./pages/explore.js";
import { LandingPage } from "./pages/landing.js";
import type { LegalPageProps } from "./pages/legal.js";
import { ManageGate } from "./pages/manage-gate.js";
import type { MountPageProps } from "./pages/mount.js";
import { LocalOwnerPage } from "./pages/own-packs.js";
import type { OwnerPageProps } from "./pages/owner.js";
import type { SearchPageProps } from "./pages/search.js";
import { BadAddressPage, NotFoundPage } from "./pages/simple.js";
import { SitePageView } from "./pages/site-page.js";
import { StartPage } from "./pages/start.js";
import { matchRoute, PATHS, type Route } from "./router.js";
import { applyHead, buildHead } from "./seo/head.js";
import { SITE, SiteContext, useSitePages } from "./site-config.js";
import type { SiteConfig, SitePage } from "./site-pages.js";

/**
 * The pages that are not on the way of every visitor: the explorer view, the deployment's own
 * pages and the documentation bring the Markdown renderer with them (the documentation its
 * text as well), and the page of an account, the pages of whoever is signed in and the consent
 * page are for the few who go there. In the browser each loads when someone opens it. The
 * server, which renders them, passes the components in instead (entry-server.tsx).
 */
export interface PageComponents {
  readonly mount: ComponentType<MountPageProps>;
  /** The page of a search across the packs (ADR-0075). */
  readonly search: ComponentType<SearchPageProps>;
  readonly legal: ComponentType<LegalPageProps>;
  readonly docs: ComponentType<DocsPageProps>;
  readonly owner: ComponentType<OwnerPageProps>;
  readonly account: ComponentType<AccountPageProps>;
  readonly consent: ComponentType<ConsentPageProps>;
  readonly connect: ComponentType<ConnectPageProps>;
}

const LAZY_PAGES: PageComponents = {
  mount: lazy(() => import("./pages/mount.js").then((module) => ({ default: module.MountPage }))),
  search: lazy(() =>
    import("./pages/search.js").then((module) => ({ default: module.SearchPage })),
  ),
  legal: lazy(() => import("./pages/legal.js").then((module) => ({ default: module.LegalPage }))),
  docs: lazy(() => import("./pages/docs.js").then((module) => ({ default: module.DocsPage }))),
  owner: lazy(() => import("./pages/owner.js").then((module) => ({ default: module.OwnerPage }))),
  account: lazy(() =>
    import("./pages/account.js").then((module) => ({ default: module.AccountPage })),
  ),
  consent: lazy(() =>
    import("./pages/consent.js").then((module) => ({ default: module.ConsentPage })),
  ),
  connect: lazy(() =>
    import("./pages/connect.js").then((module) => ({ default: module.ConnectPage })),
  ),
};

// Only a development build knows this page; in production the import is never reached, so the
// bundler leaves the page and its fixtures out.
const StatesPage = import.meta.env.DEV
  ? lazy(() => import("./pages/states.js").then((module) => ({ default: module.StatesPage })))
  : undefined;
const OgCard = import.meta.env.DEV
  ? lazy(() => import("./pages/og-card.js").then((module) => ({ default: module.OgCard })))
  : undefined;

export interface AppProps {
  readonly initialLocation: AppLocation;
  /** The public origin, for URLs a visitor copies and for canonical links. */
  readonly origin: string;
  /**
   * Render only the frame, with a placeholder where the page goes. The prerendered shell for
   * routes that depend on data is made this way.
   */
  readonly shell?: boolean;
  /** Answers the page was rendered with on the server, by resource key. */
  readonly initialData?: InitialData;
  /** The pages that must render at once rather than load: what the server renders. */
  readonly pages?: Partial<PageComponents>;
  /**
   * The language a URL without one is shown in: the visitor's choice (which a URL that forces a
   * language makes) or their browser's, read by the browser entry. The server passes the one the
   * request asked for (ADR-0021); prerendering leaves it out and renders the default.
   */
  readonly preferredLanguage?: Language;
  /**
   * What the deployment has (ADR-0075): the sections of the front page and whether the search
   * is there. The server passes what it was configured with; the browser reads the head; the
   * prerenderer leaves it out and renders everything.
   */
  readonly features?: SiteFeatures;
  /**
   * The configuration of the installation the pages are for (ADR-0099); the one the build was
   * made with unless given, which is what a test does.
   */
  readonly site?: SiteConfig;
}

function pageOf(
  route: Route,
  origin: string,
  pages: PageComponents,
  sitePages: readonly SitePage[],
): ReactNode {
  switch (route.name) {
    case "landing":
      return <LandingPage origin={origin} />;
    case "start":
      return <StartPage origin={origin} />;
    case "explore":
      return <ExplorePage origin={origin} />;
    case "search":
      return <pages.search origin={origin} term={route.term} />;
    case "mount":
      return <pages.mount origin={origin} address={route.address} view={route.view} />;
    case "owner":
      return <pages.owner origin={origin} owner={route.owner} />;
    case "local-owner":
      return <LocalOwnerPage origin={origin} owner={route.owner} />;
    case "account":
      return <pages.account origin={origin} section={route.section} />;
    case "manage":
      return <ManageGate origin={origin} view={route.view} />;
    case "consent":
      return <pages.consent origin={origin} />;
    case "connect":
      return <pages.connect origin={origin} code={route.code} />;
    case "legal":
      return <pages.legal origin={origin} kind={route.kind} />;
    case "docs":
      return <pages.docs origin={origin} slug={route.slug} />;
    case "site": {
      const page = sitePages.find((candidate) => candidate.key === route.key);
      return page === undefined ? <NotFoundPage /> : <SitePageView page={page} origin={origin} />;
    }
    case "bad-address":
      return <BadAddressPage origin={origin} error={route.error} />;
    case "states":
      return StatesPage === undefined ? <NotFoundPage /> : <StatesPage origin={origin} />;
    case "og-card":
      return <NotFoundPage />;
    case "not-found":
      return <NotFoundPage />;
  }
}

/** The routes whose pages write their own heads once they know what they show. */
const OWN_HEAD: ReadonlySet<Route["name"]> = new Set([
  "mount",
  "landing",
  "search",
  "legal",
  "owner",
  "local-owner",
  "account",
  "manage",
  "consent",
  "connect",
]);

function Routed(props: {
  readonly origin: string;
  readonly shell: boolean;
  readonly pages: PageComponents;
  readonly preferredLanguage: Language | undefined;
}) {
  const location = useLocation();
  const language = resolveLanguage(location.search, props.preferredLanguage);
  const i18n = useMemo(() => ({ language, t: messagesFor(language) }), [language]);
  const sitePages = useSitePages();
  const route = matchRoute(
    location.pathname,
    location.search,
    import.meta.env.DEV,
    sitePages,
    hasLanding(useFeatures()),
  );
  // Without a landing the pages that stand beside one are the front page (ADR-0168): the
  // address says so too, as the server's redirect does for a document.
  const misplaced = route.name === "explore" && route.front && location.pathname !== PATHS.landing;
  useEffect(() => {
    if (misplaced) {
      navigate(`${PATHS.landing}${window.location.search}`, { replace: true });
    }
  }, [misplaced]);
  const sitePage =
    route.name === "site" ? sitePages.find((page) => page.key === route.key) : undefined;

  // biome-ignore lint/correctness/useExhaustiveDependencies: the route is a function of the location
  useEffect(() => {
    if (!OWN_HEAD.has(route.name)) {
      applyHead(buildHead(route, language, props.origin, undefined, sitePages));
    }
  }, [location.pathname, location.search, language, props.origin]);

  // Analytics are told of the pages that know what they are from their route; the page of an
  // address and the page of an account say so themselves, once the server has answered
  // (src/analytics.ts). A sign-in that left from this tab has completed when the person is
  // back signed in; one that did not complete is forgotten.
  useAnalyticsPage(pageOfRoute(route), props.origin, language);
  const { session, turn } = useSession();
  useEffect(() => {
    if (session.status === "user") {
      if (takeSignInStart()) {
        track("login", { method: "gh" });
      }
    } else if (session.status === "anonymous") {
      takeSignInStart();
    }
  }, [session.status]);

  // A page prerendered in the default language is hidden by public/boot.js until it is rendered
  // in the visitor's language, which has now happened.
  useEffect(() => {
    document.documentElement.removeAttribute(LANGUAGE_PENDING_ATTRIBUTE);
  }, []);

  const placeholder = (
    <Container>
      <div className={styles.placeholder}>
        <Skeleton lines={6} label={i18n.t.common.loading} />
      </div>
    </Container>
  );

  // A picture, not a page: it is rendered without the frame around it.
  if (route.name === "og-card" && OgCard !== undefined) {
    return (
      <I18nContext.Provider value={i18n}>
        <Suspense fallback={null}>
          <OgCard />
        </Suspense>
      </I18nContext.Provider>
    );
  }

  return (
    <I18nContext.Provider value={i18n}>
      {/* The dialog a person signs in from lies over whatever page they are on, so it is held
          here, around all of them: the header and the pages only ask for it. */}
      <SignInDialogProvider origin={props.origin}>
        <Layout wide={route.name === "docs" || sitePage?.wide === true}>
          {props.shell ? (
            placeholder
          ) : (
            // A page starts afresh when somebody else is signed in than before, or nobody any
            // more: whatever it holds was answered for the person it was asked for.
            <Suspense key={turn} fallback={placeholder}>
              {pageOf(route, props.origin, props.pages, sitePages)}
            </Suspense>
          )}
        </Layout>
      </SignInDialogProvider>
    </I18nContext.Provider>
  );
}

const NO_INITIAL_DATA: InitialData = {};

/**
 * The answers the page was rendered with, for as long as they are still the page's to show: at
 * the location it was rendered at, and until somebody else is signed in (`InitialDataHold`).
 * Kept from one render to the next, so that a page that comes back asks again.
 */
function HeldInitialData(props: { readonly data: InitialData; readonly children: ReactNode }) {
  const location = useLocation();
  const { turn } = useSession();
  const here = `${location.pathname}${location.search}`;
  const [hold, setHold] = useState(() => holdInitialData(here));
  const next = nextInitialDataHold(hold, here, turn);
  if (next !== hold) {
    setHold(next);
  }
  return (
    <InitialDataContext.Provider value={next.given ? props.data : NO_INITIAL_DATA}>
      {props.children}
    </InitialDataContext.Provider>
  );
}

export function App(props: AppProps) {
  const [preferred, setPreferred] = useState(props.preferredLanguage);
  const preference = useMemo(() => ({ preferred, setPreferred }), [preferred]);
  const pages = useMemo(() => ({ ...LAZY_PAGES, ...props.pages }), [props.pages]);
  return (
    <SiteContext.Provider value={props.site ?? SITE}>
      <FeaturesContext.Provider value={props.features ?? DEFAULT_FEATURES}>
        <LanguagePreferenceContext.Provider value={preference}>
          <LocationProvider initial={props.initialLocation}>
            {/* Who is signed in is one fact for the whole page: the header, and whatever page
              shows something that is a person's, read it from here. */}
            <SessionProvider>
              <HeldInitialData data={props.initialData ?? NO_INITIAL_DATA}>
                {/* And so are the deployment's terms and privacy policy: the footer links to
                  them, and whoever signs in is told that they agree to them. */}
                <LegalLinksProvider>
                  <Routed
                    origin={props.origin}
                    shell={props.shell === true}
                    pages={pages}
                    preferredLanguage={preferred}
                  />
                </LegalLinksProvider>
              </HeldInitialData>
            </SessionProvider>
          </LocationProvider>
        </LanguagePreferenceContext.Provider>
      </FeaturesContext.Provider>
    </SiteContext.Provider>
  );
}
