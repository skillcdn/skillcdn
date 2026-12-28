import { describe, expect, it } from "vitest";
import { onTicks, standingAt, standsAs, TICK_MS } from "./agents-play.js";
import { PASS, Part, type Play } from "./agents-score.js";

/** The value of a property at a moment, between keyframes in a line and at rest outside them. */
function valueAt(play: Play, property: string, seconds: number): number {
  const frames = play.keyframes.filter((frame) => property in frame);
  const at = (frame: Keyframe) => play.from + Number(frame.offset) * (play.until - play.from);
  const next = frames.findIndex((frame) => at(frame) > seconds + 1e-9);
  if (next === 0) return Number(frames[0]?.[property]);
  const before = frames.at(next === -1 ? -1 : next - 1);
  const after = next === -1 ? before : frames[next];
  if (before === undefined || after === undefined) throw new Error(`no ${property}`);
  const span = at(after) - at(before);
  const part = span > 0 ? (seconds - at(before)) / span : 0;
  return Number(before[property]) + part * (Number(after[property]) - Number(before[property]));
}

const PLAYS: Record<string, Play> = {
  "in the middle of the pass": new Part("a", { opacity: 0, scale: 1 })
    .to(3.12, 0.4, { opacity: 1 })
    .to(4.6, 0.3, { opacity: 0.2, scale: 0.5 })
    .play(),
  "from the first moment": new Part("b", { opacity: 1 }).to(0, 0.2, { opacity: 0 }).play(),
  "to the last": new Part("c", { opacity: 0 }).to(PASS - 0.2, 0.2, { opacity: 1 }).play(),
  "a jump": new Part("d", { opacity: 0 }).jump(7, { opacity: 1 }).play(),
};

describe("the ticks the scene's parts are taken up at", () => {
  it.each(Object.entries(PLAYS))("keeps every move in its moment: %s", (_name, play) => {
    const ticked = onTicks(play);
    for (const property of ["opacity", "scale"]) {
      if (!play.keyframes.some((frame) => property in frame)) continue;
      for (let at = 0; at <= PASS; at += 0.013) {
        expect(valueAt(ticked, property, at), `${property} at ${at}`).toBeCloseTo(
          valueAt(play, property, at),
          3,
        );
      }
    }
  });

  it.each(Object.entries(PLAYS))("begins and ends a part at a tick: %s", (_name, play) => {
    const ticked = onTicks(play);
    for (const end of [ticked.from, ticked.until]) {
      expect(Math.abs((end * 1000) / TICK_MS - Math.round((end * 1000) / TICK_MS))).toBeLessThan(
        1e-9,
      );
    }
    expect(ticked.from).toBeLessThanOrEqual(play.from);
    expect(ticked.until).toBeGreaterThanOrEqual(play.until);
    const offsets = ticked.keyframes.map((frame) => Number(frame.offset));
    expect(offsets).toEqual([...offsets].sort((a, b) => a - b));
    expect([offsets[0], offsets.at(-1)]).toEqual([0, 1]);
  });

  it("gives a part an animation around its stretch alone", () => {
    const play = onTicks(PLAYS["in the middle of the pass"] as Play);
    const standings = [0, 2499, 2500, 4000, 4999, 5000, 34_000].map((at) => standingAt(play, at));
    expect(standings).toEqual(["before", "before", "moving", "moving", "moving", "after", "after"]);
  });

  it("stands a part as the end of its stretch it is at", () => {
    const play = PLAYS["in the middle of the pass"] as Play;
    expect(Object.fromEntries(standsAs(play, "before"))).toEqual({ opacity: "0", scale: "1" });
    expect(Object.fromEntries(standsAs(play, "after"))).toEqual({ opacity: "0.2", scale: "0.5" });
  });
});
