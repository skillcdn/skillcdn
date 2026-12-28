import { PASS, PASS_MS, type Play } from "./agents-score.js";

// Who of the scene is moving. A part with an animation has a layer of the compositor's own, from
// the moment the animation is made and through its whole delay, and every one there is adds to
// what a frame costs. So a part is given its animation shortly before its stretch and has none
// before that or after: it stands there by its own style, as the end of the stretch it is at says.
//
// And the browser works the page out anew whenever one of them starts or ends, which some two
// hundred parts do each in their own moment. So they start and end together, at the ticks of one
// clock: a part's stretch is drawn out to the ticks around it, at rest in what was added.

/** The ticks at which parts are taken up and put down. */
export const TICK_MS = 500;
/** How long before its first move, at least, a part is taken up: a tick may come late. */
const AHEAD_MS = 200;

const TIMING: ReadonlySet<string> = new Set(["offset", "easing", "composite"]);

/** What a part is at one end of its stretch, by property. */
export function standsAs(play: Play, standing: "before" | "after"): ReadonlyMap<string, string> {
  const end = standing === "before" ? 0 : 1;
  const out = new Map<string, string>();
  for (const frame of play.keyframes) {
    if (frame.offset !== end) continue;
    for (const [property, value] of Object.entries(frame)) {
      if (!TIMING.has(property)) out.set(property, String(value));
    }
  }
  return out;
}

/** The same moves in the same moments, over a stretch that begins and ends at a tick. */
export function onTicks(play: Play): Play {
  const tick = TICK_MS / 1000;
  const from = Math.max(0, Math.floor((play.from - AHEAD_MS / 1000) / tick) * tick);
  const until = Math.min(PASS, Math.ceil(play.until / tick) * tick);
  const rest = (standing: "before" | "after"): Keyframe => ({
    offset: standing === "before" ? 0 : 1,
    ...Object.fromEntries(standsAs(play, standing)),
  });
  const keyframes = play.keyframes.map((frame) => {
    const at = play.from + Number(frame.offset) * (play.until - play.from);
    return { ...frame, offset: Math.min(1, Math.max(0, (at - from) / (until - from))) };
  });
  return { from, until, keyframes: [rest("before"), ...keyframes, rest("after")] };
}

export type Standing = "before" | "moving" | "after";

/** Where a part is in its play at a moment of the pass, in milliseconds. */
export function standingAt(play: Play, moment: number): Standing {
  if (moment >= play.until * 1000 && play.until < PASS) return "after";
  return moment >= play.from * 1000 ? "moving" : "before";
}

interface Part {
  readonly node: HTMLElement;
  readonly play: Play;
  readonly before: ReadonlyMap<string, string>;
  readonly after: ReadonlyMap<string, string>;
  standing: Standing | undefined;
  animation: Animation | undefined;
}

/** The scene's parts and the time of its pass: played, held at a moment, or put down. */
export interface Cast {
  /** Goes on from where the pass stands, and begins it again whenever it ends. */
  play(): void;
  /** Stops where the pass stands, or at the moment named. */
  hold(moment?: number): void;
  /** Takes every animation and every style off the parts; the pass keeps its moment. */
  rest(): void;
  /** Where the pass stands, in milliseconds. */
  readonly moment: number;
}

/**
 * The time the parts are played by. It starts where the document's timeline does and, unlike that,
 * is never the last frame's: a tick that read an old one would leave a part out until the next.
 */
const now = (): number => performance.now();

/** The parts under their plays, at a moment of the pass. Nothing is on them until they play. */
export function castOf(nodes: Iterable<readonly [HTMLElement, Play]>, from: number): Cast {
  const parts: Part[] = [...nodes].map(([node, play]) => ({
    node,
    play: onTicks(play),
    before: standsAs(play, "before"),
    after: standsAs(play, "after"),
    standing: undefined,
    animation: undefined,
  }));
  /** When the pass that is playing began, on the document's timeline; none while it is held. */
  let began: number | undefined;
  let held = from;
  let timer: number | undefined;
  const moment = () => (began === undefined ? held : now() - began);

  const place = () => {
    const at = moment();
    for (const part of parts) {
      const standing = standingAt(part.play, at);
      if (standing !== part.standing) {
        part.standing = standing;
        if (standing === "moving") {
          // Its last moment holds until the tick after it takes the animation off.
          part.animation = part.node.animate([...part.play.keyframes], {
            delay: part.play.from * 1000,
            duration: (part.play.until - part.play.from) * 1000,
            fill: "both",
          });
        } else {
          for (const [property, value] of part[standing]) {
            part.node.style.setProperty(property, value);
          }
          part.animation?.cancel();
          part.animation = undefined;
        }
      }
      if (part.animation === undefined) continue;
      // All of them from one moment, the pass's, so that they are together to the millisecond.
      if (began === undefined) {
        part.animation.pause();
        part.animation.currentTime = at;
      } else if (part.animation.startTime !== began) {
        part.animation.startTime = began;
      }
    }
  };

  const tick = () => {
    if (began === undefined) return;
    while (moment() >= PASS_MS) began += PASS_MS;
    place();
    // Just past the tick, since a timer may come a hair early.
    timer = window.setTimeout(tick, TICK_MS - (moment() % TICK_MS) + 5);
  };

  return {
    play() {
      if (began !== undefined) return;
      began = now() - held;
      tick();
    },
    hold(at) {
      held = (at ?? moment()) % PASS_MS;
      began = undefined;
      window.clearTimeout(timer);
      place();
    },
    rest() {
      held = moment();
      began = undefined;
      window.clearTimeout(timer);
      for (const part of parts) {
        part.animation?.cancel();
        part.animation = undefined;
        part.standing = undefined;
        for (const property of part.before.keys()) part.node.style.removeProperty(property);
      }
    },
    get moment() {
      return moment();
    },
  };
}
