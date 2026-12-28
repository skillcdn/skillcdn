import { Planet, type PlanetKind, type PlanetTone, toneClass } from "./agents-planet.js";
import styles from "./ark.module.css";
import { cx } from "./ui.js";

// The ark of the builders: a ship of the site's own space, a slender hull under three sails of
// light, with three of the scene's planets on deck, since a planet is an AI employee everywhere
// on the site (`agents-planet.tsx`). It is drawn once as a symbol and shown wherever the way to
// the builders is: under way over a horizon in the builders' section (`ArkVoyage`), and small
// beside the call of the start page (`Ark`), so that the two read as one thing.

/** The hull, a crescent with its bow to the right: along the deck, and back under the keel. */
const HULL =
  "M58 292C128 330 226 346 330 342C432 338 526 304 590 226C560 330 462 402 330 404C204 406 104 366 58 292Z";
/** The deck's edge, which the light of the sails falls on. */
const DECK = "M58 292C128 330 226 346 330 342C432 338 526 304 590 226";
/** The keel, which the light under the ship falls on. */
const KEEL = "M58 292C104 366 204 406 330 404C462 402 560 330 590 226";
/** Two seams of the hull between the deck and the keel. */
const SEAMS = [
  "M66 302C136 348 232 366 330 362C440 358 530 320 584 244",
  "M82 318C146 366 236 386 330 383C448 379 532 334 578 262",
] as const;

/** The sails from the stern to the bow, each a blade of light: filled, and the seams across it. */
const SAILS = [
  {
    name: "aft",
    blade: "M128 312C142 262 138 206 112 154C184 186 236 252 226 331C190 330 156 324 128 312Z",
    seams: ["M134 268C166 262 196 266 220 278", "M136 224C160 218 184 224 204 236"],
  },
  {
    name: "main",
    blade: "M238 332C256 246 250 140 212 40C342 104 428 220 412 326C356 338 296 338 238 332Z",
    seams: [
      "M249 268C306 258 362 262 409 280",
      "M249 204C300 194 348 200 389 218",
      "M240 142C278 134 316 140 348 156",
    ],
  },
  {
    name: "fore",
    blade: "M426 323C444 268 436 206 404 146C488 184 546 238 548 268C514 298 470 316 426 323Z",
    seams: ["M438 268C472 260 506 260 540 262", "M434 220C460 212 488 212 512 218"],
  },
] as const;

/** The lights along the hull: somebody is home. */
const WINDOWS = [
  [188, 366],
  [224, 372],
  [260, 376],
  [296, 377],
  [332, 377],
  [368, 375],
  [404, 370],
] as const;

/** A point of light, as the scene draws what is learned and what is made, in a box of 24. */
const SPARK =
  "M12 1.5c1.1 6.4 4.1 9.4 10.5 10.5C16.1 13.1 13.1 16.1 12 22.5 10.9 16.1 7.9 13.1 1.5 12 7.9 10.9 10.9 7.9 12 1.5Z";

/**
 * The shape the ark is shown from: once on a page that shows one, after `PlanetShapes`, whose
 * planets it carries.
 */
export function ArkShapes() {
  return (
    <svg className={styles.shapes} width="0" height="0" aria-hidden="true">
      <defs>
        <linearGradient id="ark-sail" x1="0.1" y1="0" x2="0.75" y2="1">
          <stop offset="0" className={styles.sailTip} />
          <stop offset="0.5" className={styles.sailBody} />
          <stop offset="1" className={styles.sailFoot} />
        </linearGradient>
        <linearGradient id="ark-hull" x1="0" y1="0" x2="0.35" y2="1">
          <stop offset="0" className={styles.hullTop} />
          <stop offset="0.55" className={styles.hullBody} />
          <stop offset="1" className={styles.hullFoot} />
        </linearGradient>
        <linearGradient id="ark-deck" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" className={styles.deckStern} />
          <stop offset="0.6" className={styles.deckLit} />
          <stop offset="1" className={styles.deckBow} />
        </linearGradient>
        <linearGradient id="ark-keel" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0.08" className={styles.keelEnd} />
          <stop offset="0.5" className={styles.keelLit} />
          <stop offset="0.95" className={styles.keelEnd} />
        </linearGradient>
      </defs>
      <symbol id="ark" viewBox="0 0 640 440">
        {SAILS.map((sail) => (
          <g key={sail.name}>
            <path d={sail.blade} fill="url(#ark-sail)" />
            {sail.seams.map((seam) => (
              <path key={seam} d={seam} className={styles.seam} />
            ))}
          </g>
        ))}
        {/* Who is aboard, before the sails and behind the rail. */}
        <g className={toneClass("aqua")}>
          <use href="#agents-planet-2" x="98" y="226" width="116" height="116" />
        </g>
        <g className={toneClass("violet")}>
          <use href="#agents-planet-0" x="236" y="214" width="156" height="156" />
        </g>
        <g className={toneClass("peach")}>
          <use href="#agents-planet-1" x="404" y="222" width="116" height="116" />
        </g>
        <path d={HULL} fill="url(#ark-hull)" />
        {SEAMS.map((seam) => (
          <path key={seam} d={seam} className={styles.plank} />
        ))}
        {WINDOWS.map(([x, y]) => (
          <circle key={x} cx={x} cy={y} r="4.2" className={styles.window} />
        ))}
        <path d={KEEL} stroke="url(#ark-keel)" className={styles.edge} />
        <path d={DECK} stroke="url(#ark-deck)" className={styles.edge} />
        {/* The light at the masthead, which the others steer by. */}
        <path d={SPARK} transform="translate(186 12) scale(2.1)" className={styles.spark} />
      </symbol>
    </svg>
  );
}

/** The ark by itself; how large is the caller's, through `className`. For the eye alone. */
export function Ark(props: { readonly className?: string | undefined }) {
  return (
    <svg className={cx(styles.ark, props.className)} viewBox="0 0 640 440" aria-hidden="true">
      <use href="#ark" />
    </svg>
  );
}

/** The planets on their way to the ark, each on a course of its own (`.boarder-…`). */
const BOARDERS = [
  ["a", 3, "indigo"],
  ["b", 1, "rose"],
  ["c", 2, "aqua"],
  ["d", 0, "violet"],
  ["e", 1, "peach"],
] as const satisfies readonly (readonly [string, PlanetKind, PlanetTone])[];

/**
 * The ark under way, across the width of the page: it rides over the rim of a world with the
 * light coming up behind it, and planets come in from either side to go aboard. Everything that
 * moves is an HTML element around a drawing, so that it stays the compositor's (gotchas.md);
 * under reduced motion the planets wait where they are, on their way. With its foot the world
 * goes down into the page, and what a builder gets stands on it.
 */
export function ArkVoyage(props: { readonly label: string }) {
  return (
    <div className={styles.voyage} role="img" aria-label={props.label}>
      <i className={styles.stars} />
      <i className={styles.dawn} />
      <i className={styles.world} />
      <i className={styles.rim} />
      {BOARDERS.map(([course, kind, tone]) => (
        <i key={course} className={cx(styles.boarder, styles[`boarder-${course}`])}>
          <Planet kind={kind} tone={tone} />
        </i>
      ))}
      <i className={styles.ship}>
        <i className={styles.wake} />
        <i className={styles.ride}>
          <Ark />
        </i>
      </i>
    </div>
  );
}
