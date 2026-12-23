import type { Page } from "playwright-core";
import { describe, expect, inject } from "vitest";
import { menuOf, person, signIn } from "./testing/accounts.js";
import { it } from "./testing/browser.js";
import { PRIVATE_PACK } from "./testing/packs.js";

// How often the pages of somebody signed in ask the server who that is: as they load, and when
// something refused may mean that the session ended elsewhere. No page asks by a clock, and what
// is refused in the ordinary way does not double what the server is asked.

const at = (path: string): string => `${inject("accounts")}${path}`;

/** Counts what the page asks of the API from here on, by path. */
function questionsOf(page: Page): Map<string, number> {
  const asked = new Map<string, number>();
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/api/")) {
      asked.set(pathname, (asked.get(pathname) ?? 0) + 1);
    }
  });
  return asked;
}

/** Goes to a file the pack does not hold, as a link on the page would, and waits to be told so. */
async function openMissing(page: Page, name: string): Promise<void> {
  const refused = page.waitForResponse((response) => response.url().includes(name));
  await page.evaluate((path) => {
    history.pushState(null, "", path);
    dispatchEvent(new PopStateEvent("popstate"));
  }, `${PRIVATE_PACK}?file=docs%2F${name}.md`);
  expect((await refused).status()).toBe(404);
  await page.getByRole("main").getByText("File not found").waitFor();
}

describe("a page of somebody signed in", () => {
  it("asks once who they are for several things refused in a row", async ({ page }) => {
    const reader = await person({ reads: [PRIVATE_PACK] });
    await page.goto(at("/docs"));
    await signIn(page, reader);
    await page.goto(at(PRIVATE_PACK));
    await menuOf(page, reader).waitFor();
    const asked = questionsOf(page);
    for (const name of ["one", "two", "three", "four"]) {
      await openMissing(page, name);
    }
    await expect.poll(() => asked.get("/api/v1/me")).toBe(1);
    // And the page they are on is not asked for again.
    expect(asked.get(`/api/v1/mounts${PRIVATE_PACK}`)).toBeUndefined();
    expect(await menuOf(page, reader).count()).toBe(1);
  });

  it("stays theirs, and asks for nothing again, while the server cannot say", async ({ page }) => {
    const reader = await person({ reads: [PRIVATE_PACK] });
    await page.goto(at("/docs"));
    await signIn(page, reader);
    await page.goto(at(PRIVATE_PACK));
    await menuOf(page, reader).waitFor();
    // What a server in trouble, or something in front of it, answers in place of the API.
    await page.route("**/api/v1/me", (route) => route.fulfill({ body: "<p>One moment.</p>" }));
    const asked = questionsOf(page);
    const answered = page.waitForResponse((response) => response.url().endsWith("/api/v1/me"));
    await openMissing(page, "one");
    await answered;
    await openMissing(page, "two");
    expect(await menuOf(page, reader).count()).toBe(1);
    expect(asked.get(`/api/v1/mounts${PRIVATE_PACK}`)).toBeUndefined();
  });
});
