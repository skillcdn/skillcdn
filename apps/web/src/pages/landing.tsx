import type { LandingSection, RestFeatured } from "@skillcdn/core";
import { useEffect, useRef, useState } from "react";
import { track } from "../analytics.js";
import { api } from "../api/client.js";
import { resourceKeys } from "../api/keys.js";
import { useResource } from "../api/use-resource.js";
import { AddressForm } from "../components/address-form.js";
import {
  Planet,
  type PlanetKind,
  PlanetShapes,
  type PlanetTone,
} from "../components/agents-planet.js";
import { AgentsStage } from "../components/agents-stage.js";
import { Ark, ArkShapes } from "../components/ark.js";
import { BrandSymbol } from "../components/brand.js";
import call from "../components/call.module.css";
import { ConsoleDemo } from "../components/console-demo.js";
import glass from "../components/glass.module.css";
import { OrganizationsStrip } from "../components/organizations-strip.js";
import { SearchForm } from "../components/search-form.js";
import { ShowcaseGrid } from "../components/showcase-card.js";
import { Face, STEP_FACES, StartShapes } from "../components/start-faces.js";
import { ArrowIcon, Badge, Container, cx, ExternalIcon, VerifiedMark } from "../components/ui.js";
import { useCloudDrag } from "../components/use-cloud-drag.js";
import { WaitlistLink } from "../components/waitlist-link.js";
import { AUTHORS_GUIDE_SLUG } from "../docs/catalog.js";
import { useFeatures } from "../features.js";
import { useI18n } from "../i18n/index.js";
import { Link } from "../navigation.js";
import { docsHref, PATHS, START_STEPS, startHref } from "../router.js";
import { applyHead, buildHead } from "../seo/head.js";
import { showcaseEntries, showcaseOrganizations } from "../showcase.js";
import { CONSOLE_PACK_ADDRESS, hostOf } from "../site.js";
import styles from "./landing.module.css";

/** The clients named on the first screen, each with its mark from `public/clients/`. */
const CLIENTS = [
  { client: "chatgpt", icon: "openai" },
  { client: "claude", icon: "claude" },
  { client: "cursor", icon: "cursor" },
  { client: "codex", icon: "codex" },
  { client: "gemini", icon: "gemini" },
] as const;

/** The caret at the end of a question: down while the answer is folded, up once it is open. */
function FaqCaret() {
  return (
    <svg
      className={styles.faqCaret}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

/** Where the steps play: wherever motion is welcome; the line runs across or down as they stand. */
const PLAY_QUERY = "(prefers-reduced-motion: no-preference)";
/** How long the line takes across, and how long a ring and a step's words take to come up. */
const LINE_MS = 1600;
const RING_MS = 400;
const WORDS_MS = 600;
/** How far down the window, in percent, the steps start to play on their way up it. */
const PLAY_LINE = 80;

/**
 * The steps play once a page is loaded, the first time they are on screen: the line runs along
 * them and each lights in turn, while the page scrolls on as it would. A page that opens with
 * them already on screen plays them at once; one that opens past them leaves them lit; and
 * once played, they stay lit however the page scrolls. The play is `Element.animate`, timed by
 * where each number stands on the line. Where the query does not match, the stylesheet's own
 * reveal stands.
 */
function useStepsPlay() {
  const ref = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const timeline = ref.current;
    if (timeline === null || !window.matchMedia(PLAY_QUERY).matches) {
      return;
    }
    const animations: Animation[] = [];
    let timer: number | undefined;
    let starter: IntersectionObserver | undefined;

    const play = () => {
      starter?.disconnect();
      timeline.dataset.hold = "playing";
      animations.length = 0;
      const box = timeline.getBoundingClientRect();
      const numbers = [...timeline.querySelectorAll<HTMLElement>(`.${styles.stepNumber}`)];
      const places = numbers.map((number) => number.getBoundingClientRect());
      const first = places[0];
      const last = places[places.length - 1];
      // Across on a wide screen; down a narrow one, where the rings stand one under another and
      // the line runs from the first ring to the last, as long as the stylesheet is told.
      const down =
        first !== undefined && last !== undefined && places.length > 1 && first.left === last.left;
      const start = down && first ? first.top + first.height / 2 : box.left;
      const length =
        down && first && last
          ? last.top + last.height / 2 - (first.top + first.height / 2)
          : box.width;
      if (down) timeline.style.setProperty("--steps-line", `${length}px`);
      animations.push(
        timeline.animate([{ scale: down ? "1 0" : "0 1" }, { scale: "1 1" }], {
          duration: LINE_MS,
          fill: "both",
          pseudoElement: "::after",
        }),
      );
      let end = LINE_MS;
      numbers.forEach((number, index) => {
        const place = places[index];
        if (place === undefined) return;
        const centre = down ? place.top + place.height / 2 : place.left + place.width / 2;
        const at = length > 0 ? ((centre - start) / length) * LINE_MS : 0;
        animations.push(
          number.animate(
            [
              { opacity: 0, scale: "0.85" },
              { opacity: 1, scale: "1" },
            ],
            {
              duration: RING_MS,
              delay: at,
              easing: "ease-out",
              fill: "both",
              pseudoElement: "::after",
            },
          ),
        );
        for (const words of number.parentElement?.querySelectorAll(":scope > :not(span)") ?? []) {
          animations.push(
            words.animate(
              [
                { opacity: 0, translate: "0 0.75rem" },
                { opacity: 1, translate: "0 0" },
              ],
              { duration: WORDS_MS, delay: at + RING_MS / 3, easing: "ease-out", fill: "both" },
            ),
          );
        }
        end = Math.max(end, at + RING_MS / 3 + WORDS_MS);
      });
      timer = window.setTimeout(() => {
        timeline.dataset.hold = "done";
        for (const animation of animations) animation.cancel();
      }, end);
    };

    // Where the steps stand as the page opens: wholly above the window, they are lit and done
    // with; on screen, they play now; below it, they play once their top comes up past the play
    // line, and never again.
    const rect = timeline.getBoundingClientRect();
    if (rect.bottom <= 0) {
      timeline.dataset.hold = "done";
    } else if (rect.top < (window.innerHeight * PLAY_LINE) / 100) {
      play();
    } else {
      timeline.dataset.hold = "waiting";
      starter = new IntersectionObserver(
        ([entry]) => {
          if (entry === undefined || timeline.dataset.hold !== "waiting") return;
          if (entry.isIntersecting) {
            play();
          } else if (entry.boundingClientRect.bottom <= 0) {
            // Jumped past: lit without the play.
            starter?.disconnect();
            timeline.dataset.hold = "done";
          }
        },
        { rootMargin: `0px 0px -${100 - PLAY_LINE}% 0px` },
      );
      starter.observe(timeline);
    }
    return () => {
      starter?.disconnect();
      window.clearTimeout(timer);
      for (const animation of animations) animation.cancel();
      delete timeline.dataset.hold;
    };
  }, []);
  return ref;
}

/**
 * Whether the first screen has come in since the page was loaded. Its arrival plays once a load,
 * as the steps do: a return to the front page inside the app, from the start page say, shows the
 * first screen where it rests.
 */
let arrived = false;

/** Notes that the first screen has come in: the front page does once it is on the page. */
export function noteArrival(): void {
  arrived = true;
}

/**
 * Whether this front page plays the arrival: the first one of a page load, which the server
 * rendered so and the browser's first render must too. It keeps the answer for as long as it
 * stands, since the arrival ends where the page rests.
 */
function useArrival(): boolean {
  const [arrives] = useState(() => !arrived);
  useEffect(noteArrival, []);
  return arrives;
}

/** Where on the page a planet floats, which planet it is, and whether a moon goes round it. */
const FLOATERS = {
  heroA: [0, "violet", true],
  heroB: [3, "indigo", false],
  showcase: [1, "peach", false],
  console: [3, "rose", false],
  faq: [2, "indigo", false],
  ctaA: [1, "violet", true],
} as const satisfies Record<string, readonly [PlanetKind, PlanetTone, boolean]>;

/**
 * One of the agents' planets, adrift in the room beside a section: the faces of the scene, seen
 * about the page. Three motions make the drift, one an element so that none undoes another: the
 * page's scroll lifts the slot, the sway carries it sideways, the planet bobs and tilts. Each is
 * an HTML element, the planet's own bob too: a transform animated on the drawing itself, or a
 * moon carried along a path, is recalculated on the main thread every frame, and the same motion
 * on an element around it is the compositor's. The moon goes round on two of them, one across
 * and one up and down, a quarter of a turn apart. Where a planet is, how large, how near and how
 * slowly it drifts is its slot's, in the styles.
 */
function Floater(props: { readonly at: keyof typeof FLOATERS }) {
  const [kind, tone, moon] = FLOATERS[props.at];
  return (
    <span className={cx(styles.floater, styles[`floater-${props.at}`])} aria-hidden="true">
      <i className={styles.floaterSway}>
        {moon && (
          <i className={styles.floaterOrbit}>
            <b>
              <b />
            </b>
          </i>
        )}
        <i className={styles.floaterBob}>
          <Planet kind={kind} tone={tone} />
        </i>
      </i>
    </span>
  );
}

/** A star that comes and goes in the room between the planets. */
function Twinkle(props: { readonly at: string }) {
  return <i className={cx(styles.twinkle, styles[`twinkle-${props.at}`])} aria-hidden="true" />;
}

/** The AI apps the packs and the console work in, named with their marks in one quiet row. */
function Clients() {
  const { t } = useI18n();
  return (
    <div className={styles.clients}>
      <span>{t.landing.clients}</span>
      <div>
        {CLIENTS.map(({ client, icon }) => (
          <span key={client}>
            <img src={`/clients/${icon}.svg`} alt="" width="20" height="20" />
            {t.connect.clients[client].label}
          </span>
        ))}
      </div>
    </div>
  );
}

function SectionHead(props: {
  readonly kicker: string;
  readonly title: string;
  readonly lead?: string;
  readonly centered?: boolean;
}) {
  return (
    <div
      className={cx(styles.sectionHead, props.centered === true && styles.centered, glass.reveal)}
    >
      <p className={styles.kicker}>{props.kicker}</p>
      <h2>{props.title}</h2>
      {props.lead !== undefined && <p className={styles.sectionLead}>{props.lead}</p>}
    </div>
  );
}

/**
 * The well-known packs, as the explorer features them, in a loose cloud rather than a grid: a
 * glance at what is there, and the way to all of it. The list is the operator's; a failure to
 * load it leaves the address field to speak for the section.
 */
function PackCloud() {
  const featured = useResource("featured", (signal) => api.featured(signal));
  if (featured.state !== "ready") {
    return null;
  }
  const seen = new Set<string>();
  const items = featured.value.items.filter((item) => {
    const key = `${item.repository.owner}/${item.repository.name}`.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return item.status === "ready";
  });
  if (items.length === 0) {
    return null;
  }
  return <Cloud items={items.slice(0, 9)} />;
}

/** The cloud itself: the pills, which can be pulled about with the pointer. */
function Cloud(props: { readonly items: RestFeatured["items"] }) {
  const { t } = useI18n();
  const cloud = useCloudDrag<HTMLUListElement>();
  return (
    <ul ref={cloud} className={styles.cloud}>
      {props.items.map((item) => (
        <li key={item.address}>
          {/* The sway is a layer of its own; the pill's tilt is drawn inside it, so that its
              edges are rasterized at their angle rather than turned afterwards. */}
          <span className={styles.sway}>
            <Link className={styles.pill} href={item.address}>
              <span className={styles.pillOwner}>{item.repository.owner}/</span>
              <span className={styles.pillName}>{item.repository.name}</span>
              {item.verified && (
                <VerifiedMark label={t.mount.verified} hint={t.mount.verifiedHint} />
              )}
              {item.skillCount !== null && item.skillCount > 0 && (
                <span className={styles.pillCount}>{t.landing.packs.skills(item.skillCount)}</span>
              )}
            </Link>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function LandingPage(props: { readonly origin: string }) {
  const { t, language } = useI18n();
  const copy = t.landing;
  const features = useFeatures();
  const host = hostOf(props.origin);
  // The operator's showcase and organizations (ADR-0028), which the server hands to a rendered
  // page; while they are not there, and when there are none, the build's own stand.
  const showcase = useResource(resourceKeys.showcase(), (signal) => api.showcase(signal));
  const loaded = showcase.state === "ready" ? showcase.value : undefined;
  const entries = showcaseEntries(loaded, language);
  const organizations = showcaseOrganizations(loaded);
  const shows = (section: LandingSection) => features.landingSections.includes(section);
  const stepsRef = useStepsPlay();
  // Where the scene follows, the first screen comes in, once a page load.
  const arrives = useArrival() && shows("agents");

  // The head describes the showcase the page shows: the same head the server writes.
  const builders = features.landingSections.includes("builders");
  useEffect(() => {
    applyHead(
      buildHead({ name: "landing" }, language, props.origin, { showcase: loaded, builders }),
    );
  }, [language, props.origin, loaded, builders]);

  return (
    <div className={styles.page}>
      <PlanetShapes />
      {shows("builders") && <ArkShapes />}
      <section className={styles.hero}>
        {/* The planets and stars of the first screen, which come in with the promise. */}
        <div className={cx(styles.sky, arrives && styles.skyArrive)}>
          <Floater at="heroA" />
          <Floater at="heroB" />
          <Twinkle at="heroA" />
          <Twinkle at="heroB" />
        </div>
        {/* Where the scene follows, the promise comes in alone first and makes room for it. */}
        <Container className={cx(arrives && styles.arrive)}>
          <p className={styles.eyebrow}>{copy.eyebrow}</p>
          <h1 className={styles.title}>
            {copy.title}
            <span>{copy.titleAccent}</span>
          </h1>
          {/* The promise and one line, and nothing to press (ADR-0130): the scene under it is
              what the line says, and the header's first link is the way to start. */}
          <p className={styles.lead}>{copy.lead}</p>
          {/* Under the scene where the page shows it; here where it does not. */}
          {!shows("agents") && <Clients />}
        </Container>
      </section>

      {shows("agents") && (
        <section id="agents" className={cx(styles.agents, arrives && styles.rise)}>
          <div className={styles.agentsStage}>
            {/* Remounted per language, since what is typed and where lines break is measured. */}
            <AgentsStage key={language} />
          </div>
          <Container>
            <Clients />
          </Container>
        </section>
      )}

      {shows("organizations") && (
        <OrganizationsStrip organizations={organizations} join={shows("builders")} />
      )}

      {shows("showcase") && (
        <section id="showcase" className={styles.showcase}>
          <Container>
            <SectionHead
              kicker={copy.showcase.eyebrow}
              title={copy.showcase.title}
              lead={copy.showcase.lead}
            />
            {/* The planet rests on the corner of the grid, over the card under it. */}
            <div className={styles.showcaseStage}>
              <ShowcaseGrid entries={entries} language={language} />
              <Floater at="showcase" />
            </div>
          </Container>
        </section>
      )}

      {shows("console") && (
        <section id="console" className={styles.console}>
          <Floater at="console" />
          <Container>
            <SectionHead
              kicker={copy.console.eyebrow}
              title={copy.console.title}
              lead={copy.console.lead}
              centered
            />
            {/* No reveal: one that the scroll drives sinks out again whenever the page goes back
                up, and the window's entrance is its hand's play, which does not go back. */}
            <div className={styles.consoleStage}>
              {/* Remounted per language, since the board's words become its state. */}
              <ConsoleDemo key={language} />
            </div>
            <ul className={styles.points}>
              {copy.console.points.map((point, index) => (
                <li
                  key={point.title}
                  className={cx(
                    glass.reveal,
                    index === 1 && glass.late,
                    index === 2 && glass.later,
                  )}
                >
                  <h3>{point.title}</h3>
                  <p>{point.body}</p>
                </li>
              ))}
            </ul>
            <div className={cx(glass.pane, styles.packBar, glass.reveal)}>
              <p>
                {copy.console.pack.lead}
                <code>{`${host}${CONSOLE_PACK_ADDRESS}`}</code>
              </p>
              <div className={styles.packBarActions}>
                <Link
                  className={call.primary}
                  href={startHref("board")}
                  onClick={() => track("cta_click", { id: "console_start" })}
                >
                  {copy.console.pack.guide}
                  <ArrowIcon />
                </Link>
                <Link
                  className={call.ghost}
                  href={CONSOLE_PACK_ADDRESS}
                  onClick={() => track("cta_click", { id: "console_pack" })}
                >
                  {copy.console.pack.open}
                </Link>
                {features.consoleUrl !== undefined && (
                  // The console itself, for whoever has a seat there; a deployment without one
                  // says nothing of it.
                  <a
                    className={call.ghost}
                    href={features.consoleUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => track("cta_click", { id: "console_open" })}
                  >
                    {copy.console.pack.console}
                    <ExternalIcon />
                  </a>
                )}
              </div>
            </div>
          </Container>
        </section>
      )}

      {shows("packs") && (
        <section id="packs" className={styles.packs}>
          {/* The room a pill of the cloud may be pulled about in, less the words beside it. */}
          <Container className={styles.packsGrid} data-cloud-area="">
            <div className={glass.reveal} data-cloud-avoid="">
              <SectionHead
                kicker={copy.packs.eyebrow}
                title={copy.packs.title}
                lead={copy.packs.lead}
              />
              {/* The search across the packs stands here, with the packs it searches. */}
              {features.search && (
                <SearchForm
                  className={styles.packsSearch}
                  from="landing"
                  placeholder={copy.search.placeholder}
                  chips={copy.search.chips}
                />
              )}
              <AddressForm origin={props.origin} label={copy.authors.check} />
              <p className={styles.packsAll}>
                <Link
                  href={PATHS.explore}
                  onClick={() => track("cta_click", { id: "featured_all" })}
                >
                  {copy.packs.all}
                  <ArrowIcon />
                </Link>
              </p>
            </div>
            <div className={cx(styles.cloudSide, glass.reveal, glass.late)}>
              <PackCloud />
            </div>
          </Container>
        </section>
      )}

      {shows("steps") && (
        <section id="steps" className={styles.steps}>
          <Twinkle at="steps" />
          <Container>
            <SectionHead kicker={copy.steps.eyebrow} title={copy.steps.title} />
            <StartShapes />
            <ol className={styles.timeline} ref={stepsRef}>
              {copy.steps.items.map((step, index) => {
                // The start page shows each way with the same face, so one leads into the other.
                const id = START_STEPS[index];
                return (
                  <li key={step.title}>
                    <span className={styles.stepNumber} aria-hidden="true">
                      {index + 1}
                    </span>
                    {id !== undefined && (
                      <div className={styles.stepFace}>
                        <Face look={STEP_FACES[id]} className={styles.stepFaceArt} />
                      </div>
                    )}
                    <h3>{step.title}</h3>
                    <p>{step.body}</p>
                  </li>
                );
              })}
            </ol>
            {/* What each takes, and what to tell an AI, is the start page's (ADR-0129). */}
            <div className={cx(styles.actions, styles.stepsMore, glass.reveal)}>
              <Link
                className={call.primary}
                href={startHref()}
                onClick={() => track("cta_click", { id: "steps_start" })}
              >
                {copy.steps.more}
                <ArrowIcon />
              </Link>
            </div>
          </Container>
        </section>
      )}

      {shows("builders") && (
        <section id="builders" className={styles.builders}>
          <Container>
            <div className={cx(glass.pane, styles.buildersPanel, glass.reveal)}>
              {/* The promise and the one call beside the ark itself; under them what a builder
                  gets, and what follows the call. */}
              <div className={styles.buildersHead}>
                <div className={styles.buildersWords}>
                  <p className={styles.buildersName}>
                    <span className={styles.kicker}>{copy.builders.eyebrow}</span>
                    <Badge tone="point">{copy.builders.beta}</Badge>
                  </p>
                  <h2>{copy.builders.title}</h2>
                  <p className={styles.sectionLead}>{copy.builders.lead}</p>
                  <div className={styles.buildersCall}>
                    <WaitlistLink from="builders_join" className={cx(call.primary, call.large)}>
                      {copy.builders.join}
                      <ExternalIcon />
                    </WaitlistLink>
                    <p className={styles.buildersNote}>{copy.builders.joinNote}</p>
                  </div>
                </div>
                <Ark className={styles.buildersArk} label={copy.builders.picture} />
              </div>
              <ul className={styles.features}>
                {copy.builders.features.map((feature) => (
                  <li key={feature.title}>
                    <h3>{feature.title}</h3>
                    <p>{feature.body}</p>
                  </li>
                ))}
              </ul>
              <div className={styles.boarding}>
                <h3>{copy.builders.path.title}</h3>
                <ol>
                  {copy.builders.path.steps.map((step) => (
                    <li key={step.title}>
                      <strong>{step.title}</strong>
                      <span>{step.body}</span>
                    </li>
                  ))}
                </ol>
                {/* Whoever would rather not wait brings a console up alone: the start page's
                    second step, where the console's own bar leads too. */}
                <p className={styles.buildersOwn}>
                  {copy.builders.own.before}
                  <Link
                    href={startHref("board")}
                    onClick={() => track("cta_click", { id: "builders_own" })}
                  >
                    {copy.builders.own.link}
                  </Link>
                  {copy.builders.own.after}
                </p>
              </div>
            </div>
          </Container>
        </section>
      )}

      {shows("faq") && (
        <section id="faq" className={styles.faqSection}>
          <Floater at="faq" />
          <Container className={styles.faqGrid}>
            <h2 className={glass.reveal}>{copy.faq.title}</h2>
            <div className={glass.reveal}>
              {copy.faq.items.map((item) => (
                <details key={item.question} className={styles.faqItem}>
                  <summary>
                    {item.question}
                    <FaqCaret />
                  </summary>
                  <p>{item.answer}</p>
                </details>
              ))}
            </div>
          </Container>
        </section>
      )}

      {shows("cta") && (
        <section className={styles.cta}>
          <Floater at="ctaA" />
          <Twinkle at="ctaA" />
          <Container className={glass.reveal}>
            <BrandSymbol className={styles.ctaSymbol} />
            <h2>{copy.cta.title}</h2>
            <div className={cx(styles.actions, styles.centered)}>
              <Link
                className={cx(call.primary, call.large)}
                href={startHref()}
                onClick={() => track("cta_click", { id: "start" })}
              >
                {copy.start}
                <ArrowIcon />
              </Link>
              {shows("builders") && (
                <WaitlistLink from="cta_join" className={cx(call.ghost, call.large)}>
                  {copy.cta.join}
                  <ExternalIcon />
                </WaitlistLink>
              )}
            </div>
            <p className={styles.share}>
              <Link href={docsHref(AUTHORS_GUIDE_SLUG)}>
                {copy.cta.share}
                <ArrowIcon />
              </Link>
            </p>
          </Container>
        </section>
      )}
    </div>
  );
}
