import { REFERENCE_REPOSITORY_ADDRESS } from "@skillcdn/core";
import { type ReactNode, useEffect, useRef } from "react";
import { track } from "../analytics.js";
import { PlanetShapes } from "../components/agents-planet.js";
import { Ark, ArkShapes } from "../components/ark.js";
import { BrandSymbol } from "../components/brand.js";
import { BuildersLink } from "../components/builders-link.js";
import call from "../components/call.module.css";
import { CodeBlock, CopyButton } from "../components/code-block.js";
import { clientConfiguration } from "../components/connect-clients.js";
import glass from "../components/glass.module.css";
import { SearchForm } from "../components/search-form.js";
import { Face, type Look, STEP_FACES, StartShapes } from "../components/start-faces.js";
import { ArrowIcon, Container, cx } from "../components/ui.js";
import { useAway } from "../components/use-away.js";
import { useFeatures } from "../features.js";
import { useI18n } from "../i18n/index.js";
import type { StartStepWords } from "../i18n/messages/start-en.js";
import { Link } from "../navigation.js";
import { PATHS, START_STEPS, type StartStep } from "../router.js";
import { CONSOLE_PACK_ADDRESS } from "../site.js";
import styles from "./start.module.css";

/** The name the connection guide gives the console pack in a client's configuration. */
const CONSOLE_SERVER_NAME = "skillcdn-console";
/** The coding agents the second step names a command for; the pack's page has every app. */
const AGENTS = ["claudeCode", "codex"] as const;

/** The planets adrift beside the question: the two of the front page's first screen. */
const DRIFT_A: Look = [[0, "violet"]];
const DRIFT_B: Look = [[3, "indigo"]];

/** The marks of the moves of a step: what to connect, what to say, and what comes then. */
function MoveIcon(props: { readonly kind: "connect" | "say" | "next" }) {
  const path = {
    connect: "M9 7V3m6 4V3M6 7h12v4a6 6 0 0 1-12 0Zm6 10v4",
    say: "M4 5h16v11H9l-5 4Z",
    next: "M12 3q1 7 8 9q-7 2-8 9q-1-7-8-9q7-2 8-9Z",
  }[props.kind];
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12.5 2.7 2.7L16 9.8" />
    </svg>
  );
}

/** One move of a step, in the order it is made. */
function Move(props: {
  readonly kind: "connect" | "say" | "next";
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <li className={styles.move}>
      <span className={styles.mark}>
        <MoveIcon kind={props.kind} />
      </span>
      <div className={styles.moveBody}>
        <p className={styles.moveTitle}>{props.title}</p>
        {props.children}
      </div>
    </li>
  );
}

/**
 * The sentence to tell an AI, drawn as a message one sends, to copy as it stands. It is words,
 * so it is set in the face of the page and not in the code face, which has no Hangul.
 */
function Say(props: { readonly words: string; readonly step: StartStep }) {
  const { t } = useI18n();
  const shown = useRef<HTMLQuoteElement>(null);
  return (
    <figure className={styles.say}>
      <blockquote ref={shown} className={styles.bubble}>
        {props.words}
      </blockquote>
      <figcaption>
        <CopyButton
          text={props.words}
          target={shown}
          label={t.start.copySentence}
          variant="secondary"
          onCopied={() => track("start_copy", { step: props.step, what: "sentence" })}
        />
      </figcaption>
    </figure>
  );
}

/** One way to start: what comes of it, what to have ready, and the moves that make it. */
function Step(props: {
  readonly id: StartStep;
  readonly number: number;
  readonly words: StartStepWords;
  readonly aside?: ReactNode;
  readonly children: ReactNode;
}) {
  const { t } = useI18n();
  const { words } = props;
  return (
    <li id={props.id} className={styles.step}>
      <div className={styles.rail}>
        <Face look={STEP_FACES[props.id]} className={styles.railFace} />
      </div>
      <div className={styles.body}>
        <header className={styles.stepHead}>
          <p className={styles.meta}>
            <span className={styles.number}>{t.start.step(props.number)}</span>
            <span className={styles.where}>{words.where}</span>
          </p>
          <h2>{words.title}</h2>
          <p className={styles.gain}>{words.gain}</p>
        </header>
        <div className={styles.work}>
          <section className={styles.needs}>
            <h3 className={styles.label}>{t.start.needs}</h3>
            <ul>
              {words.needs.map((need) => (
                <li key={need}>
                  <CheckIcon />
                  <span>{need}</span>
                </li>
              ))}
            </ul>
            {props.aside}
          </section>
          <section className={cx(glass.pane, styles.follow)}>
            <h3 className={styles.label}>{t.start.follow}</h3>
            <ol className={styles.moves}>
              {props.children}
              <Move kind="next" title={t.start.next}>
                <p className={styles.next}>{words.next}</p>
              </Move>
            </ol>
          </section>
        </div>
      </div>
    </li>
  );
}

/**
 * Where a newcomer starts (ADR-0129): the ways to start, from one skill to a team's console, at
 * a glance at the top and one after another under it, each with what to have ready, what to
 * connect, the one sentence to tell an AI and what the AI does then. How a thing is done is the
 * pack's to say, to the agent that does it. A deployment whose front page shows neither the
 * console nor the agents has the first way alone, and no row at the top. Where the deployment
 * has builders, the two ways to a console stand over the steps, side by side: joining the
 * builders, under the call and the ark the front page gives it, and the step that brings a
 * console up. They are a choice between ways, not a step of their own.
 */
export function StartPage(props: { readonly origin: string }) {
  const { t } = useI18n();
  const copy = t.start;
  const features = useFeatures();
  const shows = (section: "agents" | "console" | "builders") =>
    features.landingSections.includes(section);
  const withConsole = shows("console") || shows("agents");
  // The planets of the head and of the map rest while they are away.
  const page = useAway<HTMLDivElement>(":scope > header, :scope > nav");
  const skillsUrl = `${props.origin}${REFERENCE_REPOSITORY_ADDRESS}`;
  const consoleUrl = `${props.origin}${CONSOLE_PACK_ADDRESS}`;
  const steps = START_STEPS.filter((step) => step === "skills" || withConsole);

  // A link from another page names a step by its fragment, and moving between pages of the app
  // loads no document: the step is brought into view here, at once.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if ((START_STEPS as readonly string[]).includes(id)) {
      document.getElementById(id)?.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }, []);

  const howToConnect = (href: string) => (
    <p className={styles.more}>
      <Link href={href}>
        {copy.howToConnect}
        <ArrowIcon />
      </Link>
    </p>
  );

  const step = (id: StartStep, number: number): ReactNode => {
    const words = copy.steps[id];
    switch (id) {
      case "skills":
        return (
          <Step
            key={id}
            id={id}
            number={number}
            words={words}
            aside={
              features.search && (
                <div className={styles.search}>
                  <h3 className={styles.label}>{copy.search}</h3>
                  <SearchForm from="start" />
                </div>
              )
            }
          >
            <Move kind="connect" title={copy.connectApp}>
              <CodeBlock
                label={copy.address}
                code={skillsUrl}
                copy
                onCopied={() => track("start_copy", { step: id, what: "address" })}
              />
              {howToConnect(REFERENCE_REPOSITORY_ADDRESS)}
            </Move>
            <Move kind="say" title={copy.say}>
              <Say words={words.say} step={id} />
            </Move>
          </Step>
        );
      case "board":
        return (
          <Step
            key={id}
            id={id}
            number={number}
            words={words}
            aside={
              shows("builders") && (
                <div className={styles.shared}>
                  <p className={styles.sharedTitle}>{copy.shared.title}</p>
                  <p>{copy.shared.body}</p>
                  <BuildersLink from="start_board_join" look="plain">
                    {t.landing.builders.join}
                  </BuildersLink>
                </div>
              )
            }
          >
            <Move kind="connect" title={copy.connectAgent}>
              {AGENTS.map((client) => {
                // The console's address is a plain word in every shell, but a command is shown
                // only where it is spelled for all of them (connect-clients.ts).
                const command = clientConfiguration(client, CONSOLE_SERVER_NAME, consoleUrl);
                return (
                  command !== undefined && (
                    <CodeBlock
                      key={client}
                      label={t.connect.clients[client].label}
                      code={command}
                      copy
                      onCopied={() => track("start_copy", { step: id, what: "command", client })}
                    />
                  )
                );
              })}
              {howToConnect(CONSOLE_PACK_ADDRESS)}
            </Move>
            <Move kind="say" title={copy.say}>
              <Say words={words.say} step={id} />
            </Move>
          </Step>
        );
      case "employee":
      case "team":
        return (
          <Step key={id} id={id} number={number} words={words}>
            <Move kind="say" title={copy.sayToAgent}>
              <Say words={words.say} step={id} />
            </Move>
          </Step>
        );
    }
  };

  return (
    <>
      <PlanetShapes />
      <StartShapes />
      {shows("builders") && <ArkShapes />}
      <Container ref={page} className={styles.page}>
        <header className={styles.head}>
          {/* Two of the scene's planets adrift beside the question, as on the front page's first
              screen, so that the page is seen to be of the same site. */}
          <Face look={DRIFT_A} className={cx(styles.drift, styles.driftA)} />
          <Face look={DRIFT_B} className={cx(styles.drift, styles.driftB)} />
          <p className={styles.kicker}>{copy.kicker}</p>
          <h1 className={styles.title}>
            {copy.title} <span>{copy.titleAccent}</span>
          </h1>
          <p className={styles.lead}>{copy.lead}</p>
        </header>
        {shows("builders") && (
          <section className={styles.choose} aria-label={copy.choose.label}>
            <div className={cx(glass.pane, styles.way)}>
              <span className={styles.wayArk}>
                <Ark />
              </span>
              <div className={styles.wayWords}>
                <p className={styles.wayName}>
                  <span>{t.landing.builders.eyebrow}</span>
                  <small>{t.landing.builders.beta}</small>
                </p>
                <h2>{copy.choose.join.title}</h2>
                <p>{copy.choose.join.body}</p>
                <p className={styles.wayNeeds}>
                  <CheckIcon />
                  <span>
                    <b>{copy.needs}</b> {copy.choose.join.needs}
                  </span>
                </p>
              </div>
              <BuildersLink from="start_join" look="primary" className={styles.wayCall}>
                {t.landing.builders.join}
              </BuildersLink>
            </div>
            {withConsole && (
              <div className={cx(glass.pane, styles.way)}>
                <Face look={STEP_FACES.board} className={styles.wayFace} />
                <div className={styles.wayWords}>
                  <p className={styles.wayName}>
                    <span>{copy.step(steps.indexOf("board") + 1)}</span>
                  </p>
                  <h2>{copy.choose.own.title}</h2>
                  <p>{copy.choose.own.body}</p>
                  <p className={styles.wayNeeds}>
                    <CheckIcon />
                    <span>
                      <b>{copy.needs}</b> {copy.choose.own.needs}
                    </span>
                  </p>
                </div>
                <a className={cx(call.ghost, styles.wayCall)} href="#board">
                  {copy.choose.own.go(steps.indexOf("board") + 1)}
                  <ArrowIcon />
                </a>
              </div>
            )}
          </section>
        )}
        {steps.length > 1 && (
          <nav className={styles.map} aria-label={copy.map}>
            <ol>
              {steps.map((id, index) => (
                <li key={id}>
                  <a className={styles.stop} href={`#${id}`}>
                    <Face look={STEP_FACES[id]} className={styles.stopFace} />
                    <span className={styles.number}>{copy.step(index + 1)}</span>
                    <span className={styles.stopTitle}>{copy.steps[id].title}</span>
                    <span className={styles.stopWhere}>{copy.steps[id].where}</span>
                  </a>
                </li>
              ))}
            </ol>
          </nav>
        )}
        <ol className={styles.steps}>{steps.map((id, index) => step(id, index + 1))}</ol>
        {/* The last word, set as the front page ends: the brand's symbol over one line, centred. */}
        <aside className={styles.stuck}>
          <BrandSymbol className={styles.stuckSymbol} />
          <h2>{copy.stuck.title}</h2>
          <p>{copy.stuck.body}</p>
          <p className={styles.stuckLinks}>
            <Link href={PATHS.docs}>
              {copy.stuck.docs}
              <ArrowIcon />
            </Link>
            <Link href={PATHS.explore}>
              {copy.stuck.explore}
              <ArrowIcon />
            </Link>
          </p>
        </aside>
      </Container>
    </>
  );
}
