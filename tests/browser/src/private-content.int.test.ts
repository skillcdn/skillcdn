import type { Page } from "playwright-core";
import { describe, expect, inject } from "vitest";
import {
  menuOf,
  operator,
  type Person,
  person,
  signIn,
  signOut,
  takeGrants,
} from "./testing/accounts.js";
import { it } from "./testing/browser.js";
import { PRIVATE_FILE, PRIVATE_FOLDER, PRIVATE_PACK, SECRET } from "./testing/packs.js";

// What a person was shown leaves the browser with their session: nothing kept in the memory of
// the page, of the browser or of another tab brings it back.

const DOCS = "/docs";
const at = (path: string): string => `${inject("accounts")}${path}`;

/** Everything a page says to whoever looks at it, its title included. */
const said = async (page: Page): Promise<string> =>
  `${await page.title()}\n${await page.locator("body").innerText()}`;

/** The words of the private pack that `text` holds. */
const secretsIn = (text: string): string[] =>
  Object.values(SECRET).filter((secret) => text.includes(secret));

/** Those a page says. */
const secretsOn = async (page: Page): Promise<string[]> => secretsIn(await said(page));

/** Someone who may read the private pack, signed in, on the page of its folder. */
async function readerOf(page: Page): Promise<Person> {
  const reader = await person({ reads: [PRIVATE_PACK] });
  await page.goto(at(DOCS));
  await signIn(page, reader);
  await page.goto(at(PRIVATE_FOLDER));
  await page.getByRole("link", { name: "docs/crossing.md" }).waitFor();
  return reader;
}

/** The page of a pack that is not there, which is what anyone else is shown of a private one. */
const notFound = (page: Page) => page.getByText("Pack not found");
/** The account pages of someone who is not signed in. */
const askedToSignIn = (page: Page) => page.getByText("Sign in to see your account.");

describe("after signing out", () => {
  it("neither Back, Forward, a reload nor another tab brings a private pack back", async ({
    browser,
    page,
  }) => {
    const reader = await readerOf(page);
    await page.getByRole("link", { name: "docs/crossing.md" }).click();
    await page.waitForURL(at(PRIVATE_FILE));
    await menuOf(page, reader).waitFor();
    await page.getByText(SECRET.file).waitFor();
    expect(await secretsOn(page)).toEqual(Object.values(SECRET));
    const other = await browser.newPage();
    await other.goto(at(PRIVATE_FILE));
    await other.getByText(SECRET.file).waitFor();

    await signOut(page, reader);
    await notFound(page).waitFor();
    expect(await secretsOn(page)).toEqual([]);
    await page.goBack();
    await page.waitForURL(at(PRIVATE_FOLDER));
    await notFound(page).waitFor();
    expect(await secretsOn(page)).toEqual([]);
    await page.goForward();
    await page.waitForURL(at(PRIVATE_FILE));
    await notFound(page).waitFor();
    expect(await secretsOn(page)).toEqual([]);
    await page.reload();
    await notFound(page).waitFor();
    expect(await secretsOn(page)).toEqual([]);

    // The other tab shows what it was answered until it asks for something again.
    await other.reload();
    await notFound(other).waitFor();
    expect(await secretsOn(other)).toEqual([]);
  });

  it.for([
    { what: "the front page", path: "/" },
    { what: "the results of a search", path: "/search/ford" },
  ])("$what lists a private pack no more", async ({ path }, { page }) => {
    const reader = await readerOf(page);
    await page.goto(at(path));
    await menuOf(page, reader).waitFor();
    await page.getByRole("main").getByText(SECRET.title).first().waitFor();
    await signOut(page, reader);
    // Neither to be seen nor left in the document the server sent.
    await expect
      .poll(async () => secretsIn(`${await said(page)}\n${await page.content()}`))
      .toEqual([]);
  });

  it("the account pages show nobody, Back to them included", async ({ page }) => {
    const reader = await person();
    await page.goto(at(DOCS));
    await signIn(page, reader);
    await page.goto(at("/account"));
    await page.getByRole("main").getByText(reader.email).waitFor();
    await page.getByRole("main").getByRole("button", { name: "Sign out" }).click();
    await page.waitForURL(at("/"));
    expect(await said(page)).not.toContain(reader.email);
    await page.goBack();
    await askedToSignIn(page).waitFor();
    expect(await said(page)).not.toContain(reader.email);
  });
});

describe("after signing in over a page", () => {
  it.for([
    { what: "the page of a private pack", path: PRIVATE_PACK },
    { what: "the front page", path: "/" },
  ])("$what shows what the person may read", async ({ path }, { page }) => {
    const reader = await readerOf(page);
    await signOut(page, reader);
    await page.goto(at(path));
    await signIn(page, reader);
    await page.getByRole("main").getByText(SECRET.title).first().waitFor();
  });
});

describe("after an administrator took the grant of a pack away", () => {
  it("the first thing refused leaves nothing of the pack on its page, and the person signed in", async ({
    page,
  }) => {
    const reader = await readerOf(page);
    await takeGrants(reader);
    await page.getByRole("link", { name: "docs/crossing.md" }).click();
    await notFound(page).waitFor();
    await expect.poll(() => secretsOn(page)).toEqual([]);
    expect(await menuOf(page, reader).count()).toBe(1);
  });
});

describe("after an administrator ended the session", () => {
  it("the first thing a page is refused leaves nothing of a private pack on it", async ({
    page,
  }) => {
    const reader = await readerOf(page);
    await operator("POST", `/accounts/${reader.id}/disable`);
    await page.getByRole("link", { name: "docs/crossing.md" }).click();
    await notFound(page).waitFor();
    expect(await secretsOn(page)).toEqual([]);
    expect(await menuOf(page, reader).count()).toBe(0);
  });

  it("the account pages ask to sign in, one the browser kept for Back included", async ({
    browser,
    page,
  }) => {
    const reader = await person();
    await page.goto(at(DOCS));
    await signIn(page, reader);
    await page.goto(at("/account"));
    await page.getByRole("main").getByText(reader.email).waitFor();
    const left = await browser.newPage();
    await left.goto(at("/account"));
    await left.getByRole("main").getByText(reader.email).waitFor();
    await left.goto(at(DOCS));
    await menuOf(left, reader).waitFor();

    await operator("POST", `/accounts/${reader.id}/disable`);
    await page.getByRole("main").getByRole("link", { name: "Sessions", exact: true }).click();
    await askedToSignIn(page).waitFor();
    expect(await said(page)).not.toContain(reader.email);
    // The browser brings this one back as it was left and loads nothing, so there is no load to
    // wait for.
    await left.goBack({ waitUntil: "commit" });
    await askedToSignIn(left).waitFor();
    expect(await said(left)).not.toContain(reader.email);
  });
});
