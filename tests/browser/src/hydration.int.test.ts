import { expect, inject } from "vitest";
import { it } from "./testing/browser.js";

// The server sends a page whole, and the browser takes it over once the script of the page has
// arrived. What the page learns in the meantime must not take the text away again.

it("a page stays on the screen while its script is on its way", async ({ page }) => {
  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (document.querySelector("main")?.textContent.trim() === "Loading…") {
        document.documentElement.dataset.blinked = "yes";
      }
    }).observe(document, { childList: true, subtree: true });
  });
  // The script of this page alone waits until the page has been told who is signed in.
  const told = page.waitForResponse(/\/api\/v1\/me$/);
  let held = 0;
  await page.route(/\/assets\/docs-[^/]*\.js$/, async (route) => {
    held += 1;
    await (await told).finished();
    // Time enough for the page to make something of the answer.
    await new Promise((later) => setTimeout(later, 200));
    await route.continue();
  });
  await page.goto(`${inject("accounts")}/docs`);
  await page.getByRole("banner").getByRole("button", { name: "Sign in" }).waitFor();
  expect(held).toBe(1);
  await page.getByRole("main").getByRole("heading", { level: 1 }).waitFor();
  expect(await page.evaluate(() => document.documentElement.dataset.blinked)).toBeUndefined();
});
