import styles from "./agents-stage.module.css";
import { cx } from "./ui.js";

// The faces of the agent accounts on the front page: small planets, flat and of two tones, drawn
// as the reference console draws the avatar of an agent account (skillcdn/console, its
// `avatar.ts`, set 1): the lighter tone left of the middle, the next darker right of it.
// Each is drawn once as a symbol and shown wherever it is needed; the colours are the
// tones of whatever shows it (`--t0` to `--t4`, and `--a0`, `--a1` for what stands beside it), so
// one shape has many faces.

/** The four regulars. Only the voyage draws the other three shapes. */
const PLANETS = [0, 1, 2, 3] as const;
export type PlanetKind = (typeof PLANETS)[number] | 4 | 5 | 6;
/** The ramps a planet is drawn in, each one of the console's. */
export type PlanetTone = "violet" | "peach" | "aqua" | "indigo" | "rose";

/** The colour of a tone of the ramp in use. */
const tone = (n: number): string => `var(--t${n})`;

/**
 * The wavy bands of the first planet, their upper edges a wave as long as 26 and 2.4 high, as the
 * console's set lays them (worked out once here, so that the server and the browser draw the same).
 */
const WAVE_MIDDLE =
  "M-4 41.6L-2 42.5L0 42.9L2 42.7L4 42.1L6 41.1L8 39.9L10 38.9L12 38.3L14 38.1L16 38.5L18 39.4L20 40.5L22 41.6L24 42.5L26 42.9L28 42.7L30 42.1L32 41.1L34 39.9L36 38.9L38 38.3L40 38.1L42 38.5L44 39.4L46 40.5L48 41.6L50 42.5L52 42.9L54 42.7L56 42.1L58 41.1L60 39.9L62 38.9L64 38.3L66 38.1L68 38.5L70 39.4L72 40.5L74 41.6L76 42.5L78 42.9L80 42.7L82 42.1L84 41.1L86 39.9L88 38.9L90 38.3L92 38.1L94 38.5L96 39.4L98 40.5L100 41.6L102 42.5L104 42.9L104 54L-4 54Z";
const WAVE_LOW =
  "M-4 65.9L-2 65L0 64.6L2 64.8L4 65.4L6 66.4L8 67.6L10 68.6L12 69.2L14 69.4L16 69L18 68.1L20 67L22 65.9L24 65L26 64.6L28 64.8L30 65.4L32 66.4L34 67.6L36 68.6L38 69.2L40 69.4L42 69L44 68.1L46 67L48 65.9L50 65L52 64.6L54 64.8L56 65.4L58 66.4L60 67.6L62 68.6L64 69.2L66 69.4L68 69L70 68.1L72 67L74 65.9L76 65L78 64.6L80 64.8L82 65.4L84 66.4L86 67.6L88 68.6L90 69.2L92 69.4L94 69L96 68.1L98 67L100 65.9L102 65L104 64.6L104 110L-4 110Z";

/** A ring: an oval with a smaller one cut out of it. */
const RING = "M10 50a40 11 0 1 0 80 0a40 11 0 1 0-80 0ZM18 50a32 8 0 1 1 64 0a32 8 0 1 1-64 0Z";

/** A four-pointed sparkle, its sides curved in toward its middle, and the half right of its middle. */
function sparkle(x: number, y: number, size: number, half = false): string {
  const p = size * 0.16;
  const right = `M${x} ${y - size}Q${x + p} ${y - p} ${x + size} ${y}Q${x + p} ${y + p} ${x} ${y + size}`;
  return half
    ? `${right}Z`
    : `${right}Q${x - p} ${y + p} ${x - size} ${y}Q${x - p} ${y - p} ${x} ${y - size}Z`;
}

/** A band of a tilted planet: a slanted strip, cut to the body. */
const slant = (from: number, to: number): string => `M${from} -10H${to}L-10 ${to}V${from}Z`;

/** What lies on a planet's surface, in the tones from `by` on: once for each half. */
function Surface(props: { readonly kind: PlanetKind; readonly by: number }) {
  const { kind, by } = props;
  switch (kind) {
    case 0:
      return (
        <>
          <rect x="20" y="20" width="60" height="60" fill={tone(1 + by)} />
          <rect x="20" y="10" width="60" height="21.5" fill={tone(2 + by)} />
          <path d={WAVE_MIDDLE} fill={tone(by)} />
          <path d={WAVE_LOW} fill={tone(2 + by)} />
        </>
      );
    case 1:
      return (
        <>
          <rect x="20" y="20" width="60" height="60" fill={tone(by)} />
          <rect x="20" y="10" width="60" height="20.7" fill={tone(1 + by)} />
          <rect x="20" y="38.4" width="60" height="7.7" fill={tone(1 + by)} />
          <rect x="20" y="53.9" width="60" height="7.7" fill={tone(1 + by)} />
          <rect x="20" y="69.3" width="60" height="20.7" fill={tone(1 + by)} />
        </>
      );
    case 2:
      return (
        <>
          <rect x="20" y="20" width="60" height="60" fill={tone(1 + by)} />
          <circle cx="38" cy="40" r="6.2" fill={tone(2 + by)} />
          <circle cx="38" cy="40" r="3" fill={tone(3 + by)} />
          <circle cx="63" cy="45" r="4.6" fill={tone(2 + by)} />
          <circle cx="42" cy="63" r="5.2" fill={tone(2 + by)} />
          <rect x="53" y="31" width="3.4" height="3.4" rx="0.4" fill={tone(2 + by)} />
          <rect x="30" y="54" width="3" height="3" rx="0.4" fill={tone(2 + by)} />
          <rect x="58" y="57" width="3" height="3" rx="0.4" fill={tone(2 + by)} />
          <circle cx="50" cy="80" r="7.5" fill={tone(2 + by)} />
        </>
      );
    case 3:
      return (
        <>
          <rect x="20" y="20" width="60" height="60" fill={tone(1 + by)} />
          <path d={slant(78, 90)} fill={tone(2 + by)} />
          <path d={slant(102, 114)} fill={tone(by)} />
          <path d={slant(126, 138)} fill={tone(2 + by)} />
        </>
      );
    case 4:
      // Day and night.
      return (
        <>
          <circle cx="50" cy="50" r="28" fill={tone(by)} />
          <circle cx="64" cy="40" r="27" fill={tone(1 + by)} />
          <circle cx="70" cy="34" r="10" fill={tone(2 + by)} />
        </>
      );
    case 5:
      // The eye of a storm.
      return (
        <>
          <circle cx="50" cy="50" r="28" fill={tone(by)} />
          <path d="M20 20H80V31H20ZM20 46.5H80V53.5H20ZM20 69H80V80H20Z" fill={tone(1 + by)} />
          <ellipse cx="50" cy="50" rx="15.5" ry="9.5" fill={tone(1 + by)} />
          <ellipse cx="50" cy="50" rx="8.5" ry="5" fill={tone(by)} />
        </>
      );
    case 6:
      // Continents.
      return (
        <g fill={tone(1 + by)}>
          <circle cx="50" cy="50" r="28" fill={tone(by)} />
          <rect x="38" y="31" width="70" height="12" rx="6" />
          <rect x="-20" y="47" width="74" height="11" rx="5.5" />
          <path d="M20 67H80V80H20Z" />
        </g>
      );
  }
}

/** A planet, its left half in one tone and its right half in the next, cut to its body. */
function Body(props: { readonly kind: PlanetKind }) {
  return (
    <g clipPath="url(#agents-body)">
      <Surface kind={props.kind} by={0} />
      <g clipPath="url(#agents-right)">
        <Surface kind={props.kind} by={1} />
      </g>
    </g>
  );
}

/** What stands beside a planet, drawn in two tones as the planet is, each split at its middle. */
function Accent(props: { readonly kind: PlanetKind; readonly before: boolean }) {
  switch (props.kind) {
    case 5:
    case 0:
      return (
        <g transform="rotate(-14 50 50)">
          <g clipPath={props.before ? "url(#agents-lower)" : undefined}>
            <path d={RING} fillRule="evenodd" fill="var(--a0)" />
            <path d={RING} fillRule="evenodd" fill="var(--a1)" clipPath="url(#agents-right)" />
          </g>
        </g>
      );
    case 2:
      return props.before ? (
        <>
          <path d={sparkle(76, 23, 9)} fill="var(--a0)" />
          <path d={sparkle(76, 23, 9, true)} fill="var(--a1)" />
          <path d={sparkle(85, 36, 4)} fill="var(--a0)" />
          <path d={sparkle(85, 36, 4, true)} fill="var(--a1)" />
        </>
      ) : null;
    case 3:
      return props.before ? (
        <>
          <circle cx="74.5" cy="27.5" r="9.4" fill="var(--a0)" />
          <path d="M74.5 18.1a9.4 9.4 0 0 1 0 18.8Z" fill="var(--a1)" />
        </>
      ) : null;
    case 6:
      return props.before ? (
        <>
          <circle cx="75" cy="26" r="7.6" fill="var(--a0)" />
          <path d="M75 18.4a7.6 7.6 0 0 1 0 15.2Z" fill="var(--a1)" />
          <circle cx="24" cy="75" r="5.2" fill="var(--a0)" />
          <path d="M24 69.8a5.2 5.2 0 0 1 0 10.4Z" fill="var(--a1)" />
        </>
      ) : null;
    default:
      return null;
  }
}

/** Define a shape once, in the SVG that owns it. */
export function PlanetSymbol({ kind }: { readonly kind: PlanetKind }) {
  return (
    <symbol id={`agents-planet-${kind}`} viewBox="0 0 100 100">
      <Accent kind={kind} before={false} />
      <Body kind={kind} />
      <Accent kind={kind} before={true} />
    </symbol>
  );
}

/** The shapes the planets are shown from: once on the page, before whatever shows one. */
export function PlanetShapes() {
  return (
    <svg className={styles.shapes} width="0" height="0" aria-hidden="true">
      <defs>
        <clipPath id="agents-body">
          <circle cx="50" cy="50" r="27" />
        </clipPath>
        <clipPath id="agents-right">
          <rect x="50" y="-20" width="80" height="140" />
        </clipPath>
        <clipPath id="agents-lower">
          <rect x="-20" y="50" width="140" height="70" />
        </clipPath>
      </defs>
      {PLANETS.map((kind) => (
        <PlanetSymbol key={kind} kind={kind} />
      ))}
    </svg>
  );
}

/**
 * The class that gives what is inside it the tones of a ramp: for a planet that stands within a
 * drawing of its own (`<use href="#agents-planet-0">` in a group of this class).
 */
export function toneClass(tone: PlanetTone): string | undefined {
  return styles[`tone-${tone}`];
}

/** A planet by itself, in the tones of one of the ramps. */
export function Planet(props: {
  readonly kind: PlanetKind;
  readonly tone: PlanetTone;
  readonly className?: string | undefined;
}) {
  return (
    <svg
      className={cx(styles.planet, styles[`tone-${props.tone}`], props.className)}
      viewBox="0 0 100 100"
      aria-hidden="true"
    >
      <use href={`#agents-planet-${props.kind}`} />
    </svg>
  );
}

/** The avatar of an agent account: its planet on a graphite tile. */
export function PlanetTile(props: {
  readonly kind: PlanetKind;
  readonly tone: PlanetTone;
  readonly className?: string | undefined;
}) {
  return (
    <span className={cx(styles.tile, props.className)}>
      <Planet kind={props.kind} tone={props.tone} />
    </span>
  );
}
