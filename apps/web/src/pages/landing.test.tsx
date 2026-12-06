import { describe, expect, it } from "vitest";
import glass from "../components/glass.module.css";
import { renderPage } from "../entry-server.js";
import { noteArrival } from "./landing.js";
import styles from "./landing.module.css";

/** The classes that bring the first screen in: the promise's, the sky's and the scene's. */
const ARRIVAL = [styles.arrive, styles.skyArrive, styles.rise];

/** The classes of the first screen and of the scene's section, as the page was rendered. */
function classesOf(body: string): string[] {
  const firstScreen = body.slice(0, body.indexOf("</h1>"));
  const lists = [...firstScreen.matchAll(/class="([^"]*)"/g)].map((match) => match[1] ?? "");
  lists.push(/<section id="agents" class="([^"]*)"/.exec(body)?.[1] ?? "");
  return lists.flatMap((classes) => classes.split(" "));
}

describe("the front page's first screen", () => {
  it("comes in once a page load, and stands where it rests when the page is come back to", () => {
    for (const name of ARRIVAL) {
      expect(name).toBeTypeOf("string");
    }
    // The server never notes an arrival, so every page it renders plays it, and the browser's
    // first render of a page load is the same.
    for (const body of [renderPage("/", "en").body, renderPage("/", "en").body]) {
      expect(classesOf(body)).toEqual(expect.arrayContaining(ARRIVAL));
    }
    // What the first front page of a load does once it is on the page: one rendered after it,
    // on the way back from another page of the app, has the first screen and the scene as they
    // rest.
    noteArrival();
    const back = renderPage("/", "en").body;
    for (const name of ARRIVAL) {
      expect(classesOf(back)).not.toContain(name);
    }
    expect(classesOf(back)).toEqual(expect.arrayContaining([styles.sky, styles.agents]));
  });
});

describe("the console's window on the front page", () => {
  it("stands where it is as the page scrolls past it, whichever way", () => {
    // A block the scroll brings in sinks out again when the page goes back up. The window's
    // entrance is its hand's play, which starts as it comes into view and does not go back.
    const body = renderPage("/", "en").body;
    const stage = [...body.matchAll(/<div class="([^"]*)"/g)]
      .map((match) => (match[1] ?? "").split(" "))
      .find((classes) => classes.includes(styles.consoleStage ?? "no class"));
    expect(stage).toBeDefined();
    expect(stage).not.toContain(glass.reveal);
  });
});
