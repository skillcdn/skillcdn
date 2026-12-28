import { expect, inject } from "vitest";
import { it } from "./testing/browser.js";

// The front page has a lot in motion, and a phone shows one part of it at a time. What moves
// where nobody looks costs as much as what is seen, so it rests until it is near the window.

it("nothing on the front page moves far from the window", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(inject("hosted"));

  /** The parts whose motion time drives, by whether they are within a window's height of it. */
  const moving = () =>
    page.evaluate(() => {
      const near = { yes: 0, no: [] as string[] };
      for (const animation of document.getAnimations()) {
        const target = (animation.effect as KeyframeEffect | null)?.target;
        if (!target || animation.timeline !== document.timeline) continue;
        if (animation.playState !== "running") continue;
        const { top, bottom } = target.getBoundingClientRect();
        if (bottom > -innerHeight && top < 2 * innerHeight) near.yes += 1;
        else near.no.push(target.closest("[class]")?.getAttribute("class") ?? target.tagName);
      }
      return near;
    });
  const rests = expect.poll(moving, { timeout: 10_000 });

  await rests.toMatchObject({ no: [] });
  for (const part of ["#agents", "#faq", "footer"]) {
    await page.locator(part).scrollIntoViewIfNeeded();
    await rests.toMatchObject({ no: [] });
  }
  // And it takes up again where it is seen: this is not a page on which nothing moves.
  await page.locator("#agents").scrollIntoViewIfNeeded();
  await expect.poll(async () => (await moving()).yes).toBeGreaterThan(0);
});
