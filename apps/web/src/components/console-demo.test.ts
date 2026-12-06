import { describe, expect, it } from "vitest";
import { messagesFor } from "../i18n/index.js";
import { LANGUAGES } from "../i18n/languages.js";
import type { DemoTask } from "../i18n/messages/landing-en.js";
import {
  afterMoment,
  edgeScroll,
  intoView,
  landing,
  momentDelay,
  moved,
  OPEN_STATES,
  pansSideways,
  pressEndsPlay,
  WORKERS,
} from "./console-demo.js";

// The console on the front page plays a few moments of a working day as it comes into view;
// each is a change of the board that a language pack describes.

describe("the moments of the console on the front page", () => {
  it("move a task the board has, or add one it does not, in every language", () => {
    for (const language of LANGUAGES) {
      const words = messagesFor(language).landing.console.window;
      let tasks: readonly DemoTask[] = words.tasks;
      for (const moment of words.play) {
        const before = tasks.length;
        tasks = afterMoment(tasks, moment);
        if (moment.kind === "move") {
          // A moved task comes first, at the top of its column, where a dropped card lands.
          expect(tasks[0]?.number, `${language}: #${moment.task}`).toBe(moment.task);
          expect(tasks[0]?.state).toBe(moment.to);
          expect(tasks).toHaveLength(before);
        } else {
          expect(tasks).toHaveLength(before + 1);
          expect(tasks[0]).toEqual(moment.task);
        }
        expect(moment.feed.length).toBeGreaterThan(0);
      }
      // Every task on the board has a column to stand in.
      for (const task of tasks) {
        expect(words.columns[task.state]).toBeTruthy();
      }
    }
  });

  it("show a card at work under the face of its trade, as the scene of the first screen hires them", () => {
    // Marketing, design and engineering are three agents with three faces; a trade the scene
    // hires nobody for has the fourth, and never one of theirs.
    const face = (category: DemoTask["category"]) => WORKERS[category].join(" ");
    const hired = [face("marketing"), face("design"), face("engineering")];
    expect(new Set(hired).size).toBe(3);
    expect(hired).not.toContain(face("product"));
    expect(hired).not.toContain(face("operations"));
    for (const language of LANGUAGES) {
      const words = messagesFor(language).landing.console.window;
      const scene = messagesFor(language).landing.agents.scene.agents;
      // The scene's three stand in that order, and the board's names of their trades are the same.
      expect(scene.map((agent) => agent.title)).toEqual([
        words.categories.marketing,
        words.categories.design,
        words.categories.engineering,
      ]);
    }
  });

  it("add a task once, whatever is played twice", () => {
    const words = messagesFor("en").landing.console.window;
    const add = words.play.find((moment) => moment.kind === "add");
    if (add === undefined) {
      throw new Error("no moment adds a task");
    }
    const once = afterMoment(words.tasks, add);
    expect(afterMoment(once, add)).toEqual(once);
  });

  it("hold no more than three cards in a column at any point of the play, in every language", () => {
    // The board is as tall as a head and three English cards in the narrowest column
    // (`--console-board-height`): a fourth card scrolls inside the column, where a finger
    // scrolling the page past it is caught.
    for (const language of LANGUAGES) {
      const words = messagesFor(language).landing.console.window;
      let tasks: readonly DemoTask[] = words.tasks;
      for (const moment of [undefined, ...words.play]) {
        tasks = moment === undefined ? tasks : afterMoment(tasks, moment);
        for (const state of OPEN_STATES) {
          const held = tasks.filter((task) => task.state === state).length;
          expect(held, `${language}: ${state}`).toBeLessThanOrEqual(3);
        }
      }
    }
  });

  it("play from the board's first column onwards, so that a board narrower than its columns only turns on", () => {
    // On a phone the board shows its first column and turns to each column a moment plays in: a
    // moment back to a column it has turned past sends it back and on again for nothing.
    for (const language of LANGUAGES) {
      const words = messagesFor(language).landing.console.window;
      let tasks: readonly DemoTask[] = words.tasks;
      let reached = 0;
      for (const moment of words.play) {
        const states =
          moment.kind === "add"
            ? [moment.task.state]
            : [tasks.find((task) => task.number === moment.task)?.state, moment.to];
        for (const state of states) {
          const column = OPEN_STATES.findIndex((open) => open === state);
          expect(column, `${language}: ${state}`).toBeGreaterThanOrEqual(reached);
          reached = column;
        }
        tasks = afterMoment(tasks, moment);
      }
    }
  });

  it("play the first moment soon after the board is in view, and the rest at a reading pace", () => {
    expect(momentDelay(0)).toBeLessThan(momentDelay(1));
    expect(momentDelay(1)).toBe(momentDelay(2));
  });

  it("land a carried card at the top of its column, and where the column will be once the board has scrolled to it", () => {
    const cards = { left: 100, top: 40 };
    expect(landing(cards, 8)).toEqual({ x: 108, y: 48 });
    expect(landing(cards, 8, 60)).toEqual({ x: 48, y: 48 });
  });

  it("put a dropped card first in its column, and leave a board without the card as it was", () => {
    const words = messagesFor("en").landing.console.window;
    const dropped = moved(words.tasks, 20, "idea");
    expect(dropped[0]).toMatchObject({ number: 20, state: "idea" });
    expect(dropped).toHaveLength(words.tasks.length);
    expect(moved(words.tasks, 999, "idea")).toBe(words.tasks);
  });

  it("scroll the board under a held card near its edges, faster towards the edge, and not in the middle", () => {
    // A board from 100 to 500 on the screen, with a zone of 48 at each end.
    expect(edgeScroll(300, 100, 500)).toBe(0);
    expect(edgeScroll(148, 100, 500)).toBe(0);
    expect(edgeScroll(452, 100, 500)).toBe(0);
    // Halfway into a zone the board goes at half speed, at the edge and past it at full speed.
    expect(edgeScroll(124, 100, 500)).toBeCloseTo(-7);
    expect(edgeScroll(100, 100, 500)).toBe(-14);
    expect(edgeScroll(40, 100, 500)).toBe(-14);
    expect(edgeScroll(476, 100, 500)).toBeCloseTo(7);
    expect(edgeScroll(500, 100, 500)).toBe(14);
    expect(edgeScroll(560, 100, 500)).toBe(14);
    // The zone and the speed are the caller's to set.
    expect(edgeScroll(10, 0, 100, 20, 10)).toBe(-5);
  });

  it("bring what the hand reaches for into view first, and leave alone what is in view", () => {
    // A board that shows 0 to 348 of its columns, scrolled 100 along, with 600 more to go.
    const view = { start: 0, end: 348 };
    const room = { back: 100, on: 600 };
    // In view, even close to an edge: the board stays.
    expect(intoView({ start: 20, end: 220 }, view, room)).toBe(0);
    expect(intoView({ start: 146, end: 346 }, view, room)).toBe(0);
    // Past the end, or before the start: it comes in a margin clear of the edge it comes in at.
    expect(intoView({ start: 212, end: 412 }, view, room)).toBe(412 + 12 - 348);
    expect(intoView({ start: -60, end: 140 }, view, room)).toBe(-60 - 12);
    // Longer than the view: it shows from its start.
    expect(intoView({ start: 200, end: 700 }, view, room)).toBe(200 - 12);
    // Never further than the scroller can go, either way.
    expect(intoView({ start: -300, end: -100 }, view, room)).toBe(-100);
    expect(intoView({ start: 900, end: 1100 }, view, room)).toBe(600);
    // The margin is the caller's to set: a list of cards keeps its own padding.
    expect(intoView({ start: 380, end: 460 }, { start: 0, end: 393 }, room, 8)).toBe(460 + 8 - 393);
  });

  it("go on playing under a finger that scrolls the page past the board, and end for a mouse's press", () => {
    // A mouse is pressed on the window only to take the board. On a phone every scroll of the
    // page begins with a press, so a finger's or a pen's ends nothing by itself.
    expect(pressEndsPlay("mouse")).toBe(true);
    expect(pressEndsPlay("touch")).toBe(false);
    expect(pressEndsPlay("pen")).toBe(false);
  });

  it("tell a finger that pans the board sideways from one that scrolls the page or only taps", () => {
    const from = { x: 100, y: 300 };
    // Up or down, even at a slant, is the page going past; a few pixels either way is a tap.
    expect(pansSideways(from, { x: 100, y: 180 })).toBe(false);
    expect(pansSideways(from, { x: 130, y: 200 })).toBe(false);
    expect(pansSideways(from, { x: 106, y: 302 })).toBe(false);
    // Further across than up or down, past the slack, is the board taken to its other columns.
    expect(pansSideways(from, { x: 60, y: 310 })).toBe(true);
    expect(pansSideways(from, { x: 140, y: 290 })).toBe(true);
  });
});
