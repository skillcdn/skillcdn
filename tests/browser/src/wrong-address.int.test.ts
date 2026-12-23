import type { Page } from "playwright-core";
import { expect, inject } from "vitest";
import { it } from "./testing/browser.js";
import { PRIVATE_PACK } from "./testing/packs.js";

// What someone who is signed out finds at an address that leads to nothing they may see. That
// none of these pages leaves anything on the console is what every test here checks (browser.ts).

/**
 * The page at a path, as the server sent it and as it reads once the browser knows that nobody
 * is signed in, which is when it says `says`; without the name it was asked by.
 */
async function shown(page: Page, path: string, name: string, says: string) {
  const answer = await page.goto(`${inject("accounts")}${path}`);
  await page.getByRole("banner").getByRole("button", { name: "Sign in" }).waitFor();
  await page.getByText(says).waitFor();
  const unnamed = (text: string | undefined) => text?.replaceAll(name, "<name>");
  return {
    status: answer?.status(),
    caching: answer?.headers()["cache-control"],
    sent: unnamed(await answer?.text()),
    title: unnamed(await page.title()),
    reads: unnamed(await page.locator("body").ariaSnapshot()),
  };
}

it.for([
  {
    what: "a pack",
    theirs: PRIVATE_PACK,
    name: "ford",
    says: "Is it private? Sign in to open a pack your account may read.",
  },
  {
    what: "an owner",
    theirs: "/local/valley",
    name: "valley",
    says: "Nothing is here under this name, or nothing you may read.",
  },
])("$what that is not theirs is the page of a name that is nothing", async (kind, { page }) => {
  const nobody = kind.theirs.replace(kind.name, "nobody");
  const refused = await shown(page, kind.theirs, kind.name, kind.says);
  const nothing = await shown(page, nobody, "nobody", kind.says);
  expect(refused).toEqual(nothing);
  expect(refused.status).toBe(404);
});

it.for([
  { path: "/local/valley/ford//docs", says: "The address has an empty segment." },
  { path: "/local/valley/ford%00", says: "The address contains a control or invisible character." },
])("an address that is not one says what is wrong with it: $path", async (kind, { page }) => {
  const { status, reads } = await shown(page, kind.path, "ford", kind.says);
  expect(status).toBe(404);
  expect(reads).toContain("That is not a valid address.");
});
