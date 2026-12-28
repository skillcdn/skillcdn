import {
  Planet,
  type PlanetKind,
  PlanetSymbol,
  type PlanetTone,
  toneClass,
} from "./agents-planet.js";
import styles from "./ark.module.css";
import { BrandSymbol } from "./brand.js";
import { cx } from "./ui.js";

// The vehicle points along the x axis in its own coordinates, so the drive, cabin and
// windows all share one centre line, and so does the fire behind it on the landing page.
const VIEW = "0 0 880 620";
const HEADING = "translate(229 431) rotate(-35)";
const BODY =
  "M24-61Q54-75 147-75H386C495-75 571-41 619-6Q626 0 619 6C571 41 495 75 386 75H147Q54 75 24 61Z";
const WING = "M-41-153L-15-152Q90-131 215-66L46-48L3-84Z";

/** The ark has the form of a rocket. Its small silhouette on the start page shares the
 * same vehicle and the same three crew members as the launch on the landing page. */
export function ArkShapes() {
  return (
    <svg className={styles.shapes} width="0" height="0" aria-hidden="true">
      <defs>
        <linearGradient id="ark-shell" x2="0" y2="1">
          <stop stopColor="var(--ark-sky)" />
          <stop offset=".23" stopColor="var(--ark-light)" />
          <stop offset=".53" stopColor="var(--ark-light)" />
          <stop offset=".82" stopColor="var(--ark-sky)" />
          <stop offset="1" stopColor="var(--ark-shade)" />
        </linearGradient>
        <linearGradient id="ark-blue" x2=".26" y2="1">
          <stop stopColor="var(--color-accent-hover)" />
          <stop offset=".52" stopColor="var(--color-accent-solid)" />
          <stop offset="1" stopColor="var(--ark-steel)" />
        </linearGradient>
        <linearGradient id="ark-engine" x2="0" y2="1">
          <stop stopColor="var(--ark-steel)" />
          <stop offset=".32" stopColor="var(--ark-shade)" />
          <stop offset=".55" stopColor="var(--ark-steel)" />
          <stop offset="1" stopColor="var(--ark-midnight)" />
        </linearGradient>
      </defs>
      <symbol id="ark" viewBox={VIEW} overflow="visible">
        <g transform={HEADING}>
          <Drive />
          <Cabin />
        </g>
      </symbol>
    </svg>
  );
}

function Drive() {
  return (
    <>
      <path d={WING} fill="url(#ark-blue)" stroke="var(--color-accent-hover)" strokeWidth="2" />
      <path d="M-41-153L-15-152Q90-131 215-66L47-94Z" fill="var(--ark-sky)" opacity=".22" />
      <path
        d={WING}
        transform="scale(1 -1)"
        fill="url(#ark-blue)"
        stroke="var(--color-accent)"
        strokeWidth="2"
      />
      <path d="M-41 153L3 84L72 62L33 107Z" fill="var(--ark-midnight)" opacity=".4" />
      <path d="M-65-50L6-37V37L-65 50Z" fill="url(#ark-engine)" />
      <path d="M-65-50V50" stroke="var(--ark-ice)" strokeWidth="7" />
      <path
        d="M-8-50L38-63V63L-8 50Z"
        fill="url(#ark-engine)"
        stroke="var(--color-accent)"
        strokeWidth="2"
      />
      <path d="M0-52V52M12-56V56" fill="none" stroke="var(--ark-midnight)" strokeWidth="5" />
    </>
  );
}

function Cabin() {
  return (
    <>
      <path d={BODY} fill="url(#ark-shell)" />
      <path
        d="M24-61Q54-75 147-75Q104-71 80-61V61Q104 71 147 75Q54 75 24 61Z"
        fill="url(#ark-blue)"
      />
      <path
        d="M137-75V75M260-75V75M508-60V60"
        stroke="var(--ark-shade)"
        opacity=".46"
        strokeWidth="2"
      />
      <path d="M507-60Q565-46 619-6Q626 0 619 6Q565 46 507 60Z" fill="url(#ark-blue)" />
      <path d="M507-54Q579-31 616-5Q574-22 507-29Z" fill="var(--ark-sky)" opacity=".48" />
      <path
        d="M104 55H411Q467 53 508 41V60Q450 75 386 75H147Z"
        fill="var(--ark-steel)"
        opacity=".22"
      />
      <g transform="translate(163 -34) scale(2.12)">
        <BrandSymbol />
      </g>
      <Porthole x={311} kind={2} tone="aqua" />
      <Porthole x={384} kind={0} tone="violet" />
      <Porthole x={457} kind={1} tone="peach" />
      <path d="M-28 0L50-13Q115-7 133 0Q115 7 50 13Z" fill="url(#ark-blue)" />
    </>
  );
}

/** Keep the team's faces upright even as the rocket climbs. */
function Porthole(props: {
  readonly x: number;
  readonly kind: PlanetKind;
  readonly tone: PlanetTone;
}) {
  return (
    <g transform={`translate(${props.x} 0) rotate(35)`} className={toneClass(props.tone)}>
      <circle r="32" fill="var(--ark-shade)" />
      <circle cy="2" r="31" fill="var(--ark-midnight)" />
      <use href={`#agents-planet-${props.kind}`} x="-37" y="-35" width="74" height="74" />
    </g>
  );
}

export function Ark(props: { readonly className?: string | undefined }) {
  return (
    <svg className={cx(styles.ark, props.className)} viewBox={VIEW} aria-hidden="true">
      <use href="#ark" />
    </svg>
  );
}
/** The rim of the world the rocket leaves: a shallow arc, highest left of the middle. */
const RIM = "M-10 92Q512 -94 1450 160";

function Horizon() {
  return (
    <svg
      className={styles.horizon}
      viewBox="0 0 1440 176"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="ark-rim">
          <stop stopColor="var(--color-accent)" stopOpacity="0" />
          <stop offset=".3" stopColor="var(--color-accent)" stopOpacity=".5" />
          <stop offset=".52" stopColor="var(--ark-ice)" stopOpacity=".8" />
          <stop offset=".64" stopColor="var(--ark-light)" />
          <stop offset=".76" stopColor="var(--ark-ice)" stopOpacity=".6" />
          <stop offset="1" stopColor="var(--color-accent)" stopOpacity="0" />
        </linearGradient>
        <radialGradient id="ark-world" cx=".64" cy="0" r=".5">
          <stop stopColor="var(--color-accent-hover)" />
          <stop offset=".18" stopColor="var(--ark-steel)" />
          <stop offset=".65" stopColor="var(--ark-midnight)" />
          <stop offset="1" stopColor="var(--ark-night)" />
        </radialGradient>
      </defs>
      <path d={`${RIM}V185H-10Z`} fill="url(#ark-world)" />
      <g fill="none" stroke="url(#ark-rim)">
        <path d={RIM} strokeWidth="2" />
        <path d={RIM} transform="translate(0 6)" opacity=".36" />
      </g>
    </svg>
  );
}

function Sky() {
  return (
    <svg className={styles.sky} width="100%" height="100%" aria-hidden="true">
      <defs>
        <PlanetSymbol kind={4} />
        <PlanetSymbol kind={5} />
        <PlanetSymbol kind={6} />
        <pattern
          id="ark-stars"
          patternUnits="userSpaceOnUse"
          width="374"
          height="240"
          patternTransform="rotate(-21)"
        >
          <path
            d="M14 122h.1M63 45h.1M104 215h.1M256 104h.1M231 80h.1M177 52h.1M319 160h.1M340 201h.1"
            stroke="var(--color-accent-hover)"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
          <path
            d="M57 150h.1M172 197h.1M279 35h.1M358 81h.1"
            stroke="var(--ark-light)"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        </pattern>
        <path id="ark-glint" d="M0-7Q.7-.7 6 0Q.7 .7 0 7Q-.7 .7-6 0Q-.7-.7 0-7Z" />
      </defs>
      <rect width="100%" height="100%" fill="url(#ark-stars)" opacity=".48" />
      <g fill="var(--ark-sky)">
        <use href="#ark-glint" className={styles.outerGlint} x="9%" y="35%" />
        <use href="#ark-glint" x="38%" y="16%" />
        <use href="#ark-glint" x="66%" y="62%" />
        <use href="#ark-glint" className={styles.outerGlint} x="91%" y="46%" />
      </g>
    </svg>
  );
}

/**
 * The fire: three tongues one in another, each solid where it leaves the engine and gone at its
 * end. It is long enough to cross the rim while it still covers it, so that the rocket is seen to
 * climb from this side of the world, and it ends over the ground.
 */
function Exhaust() {
  return (
    <svg viewBox={VIEW} aria-hidden="true">
      <defs>
        <linearGradient id="ark-plume" gradientUnits="userSpaceOnUse" x1="-62" x2="-720">
          <stop stopColor="var(--color-accent-hover)" />
          <stop offset=".5" stopColor="var(--color-accent-solid)" stopOpacity=".9" />
          <stop offset="1" stopColor="var(--color-accent-solid)" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="ark-flame" gradientUnits="userSpaceOnUse" x1="-62" x2="-510">
          <stop stopColor="var(--ark-ice)" />
          <stop offset=".5" stopColor="var(--color-accent-hover)" stopOpacity=".85" />
          <stop offset="1" stopColor="var(--color-accent)" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="ark-heart" gradientUnits="userSpaceOnUse" x1="-62" x2="-315">
          <stop stopColor="var(--ark-light)" />
          <stop offset=".45" stopColor="var(--ark-light)" stopOpacity=".8" />
          <stop offset="1" stopColor="var(--ark-ice)" stopOpacity="0" />
        </linearGradient>
        <radialGradient id="ark-thrust">
          <stop stopColor="var(--ark-ice)" stopOpacity=".5" />
          <stop offset=".45" stopColor="var(--color-accent)" stopOpacity=".22" />
          <stop offset="1" stopColor="var(--color-accent)" stopOpacity="0" />
        </radialGradient>
      </defs>
      <g transform={HEADING}>
        <ellipse cx="-230" rx="380" ry="170" fill="url(#ark-thrust)" />
        <path
          d="M-62-42C-130-57-230-53-350-34C-480-14-610-4-720 0C-610 4-480 14-350 34C-230 53-130 57-62 42Z"
          fill="url(#ark-plume)"
        />
        <path
          d="M-62-33C-120-42-200-36-290-22C-380-9-450-3-510 0C-450 3-380 9-290 22C-200 36-120 42-62 33Z"
          fill="url(#ark-flame)"
        />
        <path
          d="M-62-21C-100-26-150-21-205-12C-250-5-285-2-315 0C-285 2-250 5-205 12C-150 21-100 26-62 21Z"
          fill="url(#ark-heart)"
        />
      </g>
    </svg>
  );
}

/**
 * The rocket under way over the rim of a world, with planets about it: a picture with one label.
 * Only the HTML elements around the drawings move, by transform and opacity, and rest while the
 * section is away (`useAway`); where it stands without motion is the picture itself.
 */
export function ArkVoyage(props: { readonly label: string }) {
  return (
    <div className={styles.voyage} role="img" aria-label={props.label}>
      <Sky />
      <Horizon />
      <div className={styles.fleet}>
        <div className={styles.far}>
          <Planet kind={4} tone="peach" />
        </div>
        <div className={styles.meteor}>
          <i />
        </div>
        <div className={styles.destination}>
          <Planet kind={6} tone="indigo" />
        </div>
        <div className={styles.near}>
          <div>
            <Planet kind={5} tone="violet" />
          </div>
        </div>
        <div className={styles.rocket}>
          <div className={styles.climb}>
            <div className={styles.exhaust}>
              <Exhaust />
            </div>
            <Ark />
          </div>
        </div>
      </div>
    </div>
  );
}
