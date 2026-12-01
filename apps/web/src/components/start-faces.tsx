import type { StartStep } from "../router.js";
import { Planet, type PlanetKind, type PlanetTone, toneClass } from "./agents-planet.js";
import styles from "./start-faces.module.css";
import { cx } from "./ui.js";

/** What a face shows: one of the start page's own drawings, or planets of the front page's scene. */
export type Look = "skill" | "board" | readonly (readonly [PlanetKind, PlanetTone])[];

/**
 * The face of each way to start: a skill is a sentence sent in an AI app and answered with one,
 * a console of one's own a card of its board, the first employee the ringed planet the
 * scene hires first, and a team three planets together. The first two are what the reader does,
 * the last two the AI employees themselves. The front page's steps and the start page show the
 * same faces, so that one leads into the other.
 */
export const STEP_FACES: Readonly<Record<StartStep, Look>> = {
  skills: "skill",
  board: "board",
  employee: [[0, "violet"]],
  team: [
    [0, "violet"],
    [1, "peach"],
    [2, "aqua"],
  ],
};

/** What is learned, as the scene of the front page draws it: a point of light, in a box of 24. */
const SPARK =
  "M12 1.5c1.1 6.4 4.1 9.4 10.5 10.5C16.1 13.1 13.1 16.1 12 22.5 10.9 16.1 7.9 13.1 1.5 12 7.9 10.9 10.9 7.9 12 1.5Z";

/**
 * A message as the page's `.bubble` draws one: its corners rounded a little, and the one it is
 * sent from, `tail` (the bottom right or the bottom left), nearly square.
 */
function message(x: number, y: number, w: number, h: number, tail: "right" | "left"): string {
  const r = 6;
  const br = tail === "right" ? 1.5 : r;
  const bl = tail === "left" ? 1.5 : r;
  return [
    `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}`,
    `V${y + h - br}A${br} ${br} 0 0 1 ${x + w - br} ${y + h}`,
    `H${x + bl}A${bl} ${bl} 0 0 1 ${x} ${y + h - bl}`,
    `V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`,
  ].join("");
}

/** A line of words in a drawing: a bar as tall as a small letter. */
function Words(props: {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly fill: string;
}) {
  return <rect x={props.x} y={props.y} width={props.width} height="3.4" rx="1" fill={props.fill} />;
}

/**
 * The start page's own drawings, once on a page, made of what the front page shows and kept to
 * a few shapes: the first a sentence sent in an AI app and its answer, with the spark of the
 * scene for what a skill gives it; the second a card of the console's board, lifted from its
 * place in the column, with its badges and the face of the agent at work on it. They are drawn
 * as small as a planet, so that the four stand in a row as equals. A page that shows a face
 * renders these once, beside `PlanetShapes`.
 */
export function StartShapes() {
  return (
    <svg className={styles.shapes} width="0" height="0" aria-hidden="true">
      <defs>
        <linearGradient id="start-sent" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" className={styles.sentFrom} />
          <stop offset="1" className={styles.sentTo} />
        </linearGradient>
        <clipPath id="start-tile">
          <rect x="62" y="46" width="12" height="12" rx="2.4" />
        </clipPath>
      </defs>
      <symbol id="start-skill" viewBox="0 0 100 100">
        <path d={message(38, 20, 44, 20, "right")} fill="url(#start-sent)" />
        <Words x={46} y={28.3} width={22} fill="var(--color-accent-contrast)" />
        <path d={message(18, 48, 50, 28, "left")} fill="var(--console-sheet-hover)" />
        <Words x={27} y={57} width={32} fill="var(--console-neutral)" />
        <Words x={27} y={64} width={20} fill="var(--console-neutral)" />
        <path d={SPARK} transform="translate(59 39) scale(0.58)" className={styles.spark} />
      </symbol>
      <symbol id="start-board" viewBox="0 0 100 100">
        {/* Where the card stood in its column, left pale while it is lifted. */}
        <rect x="20" y="40" width="54" height="34" rx="5" className={styles.place} />
        <g transform="rotate(-6 50 50)" className={styles.carried}>
          <rect x="26" y="30" width="54" height="34" rx="5" fill="var(--console-sheet-hover)" />
          <rect x="33" y="38" width="28" height="4.4" rx="1.2" fill="var(--console-text)" />
          <rect
            x="33"
            y="49"
            width="14"
            height="7"
            rx="2"
            fill="var(--console-category-marketing)"
          />
          <rect x="49" y="49" width="10" height="7" rx="2" fill="var(--console-neutral)" />
          <rect x="62" y="46" width="12" height="12" rx="2.4" fill="var(--agents-tile)" />
          <g className={toneClass("violet")} clipPath="url(#start-tile)">
            <use href="#agents-planet-0" x="60" y="44" width="16" height="16" />
          </g>
        </g>
      </symbol>
    </svg>
  );
}

/** A face on a light of its own tone; its size is the caller's, through `className`. */
export function Face(props: { readonly look: Look; readonly className?: string }) {
  const { look } = props;
  if (typeof look === "string") {
    return (
      <span className={cx(styles.face, styles[`halo-${look}`], props.className)} aria-hidden="true">
        <span>
          <svg className={styles.drawing} viewBox="0 0 100 100" aria-hidden="true">
            <use href={`#start-${look}`} />
          </svg>
        </span>
      </span>
    );
  }
  const [first] = look;
  return (
    <span
      className={cx(
        styles.face,
        look.length > 1 && styles.crowd,
        first !== undefined && styles[`halo-${first[1]}`],
        props.className,
      )}
      aria-hidden="true"
    >
      {look.map(([kind, tone]) => (
        <span key={`${kind}-${tone}`}>
          <Planet kind={kind} tone={tone} />
        </span>
      ))}
    </span>
  );
}
