import { toneClass } from "./agents-planet.js";
import styles from "./ark.module.css";
import { cx } from "./ui.js";

// The ark of the builders: a vessel of the site's own space, drawn flat and of two tones as the
// planets are (`agents-planet.tsx`), with three of the scene's planets aboard, since a planet is
// an AI employee everywhere on the site. It is still being built: the planks of its stern are
// not laid yet, the ribs show, and the spark of the scene stands where the work is. It is drawn
// once as a symbol and shown wherever the way to the builders is, large beside the builders'
// words and small beside each call that leads there, so that they read as one thing.

/** The hull, bow to the left and both ends upturned: the line of its deck, and the keel under it. */
const HULL =
  "M10 68C20 84 36 96 58 96H274C290 96 302 86 310 70C308 122 264 172 168 172C86 172 28 140 10 68Z";
/** The deck's edge, as far as it is built: left of the middle, and across it to where the work is. */
const RAIL = "M10 68C20 84 36 96 58 96H170";
const RAIL_FAR = "M150 96H236";
/** The planks: where each begins and ends down the hull, and how far along it is laid. */
const PLANKS = [
  [60, 116, 240],
  [116, 135, 214],
  [135, 154, 228],
  [154, 176, 200],
] as const;
/** Where the hull's two tones meet, as a planet's do at its middle. */
const MIDDLE = 160;
/** The ribs of the part still open: how far along the hull each stands, and where its tip is. */
const RIBS = [
  [232, 82],
  [250, 82],
  [268, 82],
  [286, 76],
  [300, 66],
] as const;

/** What is learned and what is made, as the scene draws it: a point of light, in a box of 24. */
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
        <clipPath id="ark-hull">
          <path d={HULL} />
        </clipPath>
        <clipPath id="ark-far">
          <rect x={MIDDLE} y="0" width="200" height="190" />
        </clipPath>
        <clipPath id="ark-open">
          <rect x="200" y="40" width="120" height="150" />
        </clipPath>
      </defs>
      <symbol id="ark" viewBox="0 0 320 190">
        {/* The way it goes: a faint orbit behind it, and a few stars. */}
        <ellipse
          cx="160"
          cy="100"
          rx="156"
          ry="42"
          transform="rotate(-9 160 100)"
          className={styles.orbit}
        />
        <path d={SPARK} transform="translate(22 20) scale(0.42)" className={styles.star} />
        <path d={SPARK} transform="translate(284 24) scale(0.34)" className={styles.star} />
        <path d={SPARK} transform="translate(44 150) scale(0.3)" className={styles.star} />
        {/* Who is aboard, behind the rail: the three the scene hires, the first of them in front. */}
        <g className={toneClass("peach")}>
          <use href="#agents-planet-1" x="118" y="26" width="92" height="92" />
        </g>
        <g className={toneClass("aqua")}>
          <use href="#agents-planet-2" x="172" y="36" width="80" height="80" />
        </g>
        <g className={toneClass("violet")}>
          <use href="#agents-planet-0" x="42" y="10" width="120" height="120" />
        </g>
        <g className={toneClass("indigo")}>
          {/* The ribs of the stern stand bare, their tips over the deck. */}
          <g className={styles.ribs}>
            {RIBS.map(([x, tip]) => (
              <rect key={x} x={x} y={tip} width="3" height="18" rx="1.5" />
            ))}
            <g clipPath="url(#ark-hull)">
              {RIBS.map(([x]) => (
                <rect key={x} x={x} y="60" width="3" height="120" />
              ))}
            </g>
          </g>
          <g clipPath="url(#ark-hull)">
            {PLANKS.map(([from, to, laid], index) => (
              <g key={from}>
                <rect
                  x="0"
                  y={from}
                  width={laid}
                  height={to - from}
                  fill={index % 2 === 0 ? "var(--t1)" : "var(--t2)"}
                />
                <rect
                  x={MIDDLE}
                  y={from}
                  width={laid - MIDDLE}
                  height={to - from}
                  fill={index % 2 === 0 ? "var(--t2)" : "var(--t3)"}
                />
              </g>
            ))}
            {/* Where the planks to come will lie. */}
            {PLANKS.slice(1).map(([from]) => (
              <path key={from} d={`M200 ${from}H320`} className={styles.toCome} />
            ))}
          </g>
          <path d={HULL} clipPath="url(#ark-open)" className={styles.toCome} />
          <path d={RAIL} className={styles.rail} />
          <path d={RAIL_FAR} clipPath="url(#ark-far)" className={styles.railFar} />
        </g>
        {/* Where the work is: the spark of the scene, at the end of the plank being laid. */}
        <path d={SPARK} transform="translate(226 92) scale(1.15)" className={styles.spark} />
        <path d={SPARK} transform="translate(222 138) scale(0.5)" className={styles.spark} />
      </symbol>
    </svg>
  );
}

/**
 * The ark, on a light of its own; how large is the caller's, through `className`. It rides a
 * little where motion is welcome, the whole of it as one layer. With `label` it is a picture
 * that is read out; without, it is for the eye alone, beside words that say the same.
 */
export function Ark(props: { readonly className?: string; readonly label?: string }) {
  const drawing = (
    <span className={styles.ride}>
      <svg className={styles.drawing} viewBox="0 0 320 190" aria-hidden="true">
        <use href="#ark" />
      </svg>
    </span>
  );
  return props.label === undefined ? (
    <span className={cx(styles.ark, props.className)} aria-hidden="true">
      {drawing}
    </span>
  ) : (
    <span className={cx(styles.ark, props.className)} role="img" aria-label={props.label}>
      {drawing}
    </span>
  );
}
