import type { Page } from "playwright-core";
import { describe, expect, inject } from "vitest";
import { menuOf, operator, person, signIn, signOut } from "./testing/accounts.js";
import { it } from "./testing/browser.js";
import { PRIVATE_FILE, PRIVATE_FOLDER, PRIVATE_PACK, SECRET } from "./testing/packs.js";

// What a person was shown leaves the browser with their session: nothing kept in the memory of
// the page, of the browser or of another tab brings it back.

const DOCS = "/docs";
const at = (path: string): string => `${inject("accounts")}${path}`;

/** Everything a page says to whoever looks at it, its title included. */
const said = async (page: Page): Promise<string> =>
  `${await page.title()}\n${await page.locator("body").innerText()}`;

/** The words of the private pack that a page says. */
async function secretsOn(page: Page): Promise<string[]> {
  const words = await said(page);
  return Object.values(SECRET).filter((secret) => words.includes(secret));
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
    const reader = await person({ reads: [PRIVATE_PACK] });
    await page.goto(at(DOCS));
    await signIn(page, reader);
    await page.goto(at(PRIVATE_FOLDER));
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

describe("after an administrator ended the session", () => {
  it("the pages that were open show nothing more of a private pack", async ({ page }) => {
    const reader = await person({ reads: [PRIVATE_PACK] });
    await page.goto(at(DOCS));
    await signIn(page, reader);
    await page.goto(at(PRIVATE_FOLDER));
    await page.getByRole("link", { name: "docs/crossing.md" }).waitFor();
    await operator("POST", `/accounts/${reader.id}/disable`);
    await page.getByRole("link", { name: "docs/crossing.md" }).click();
    await page.getByText("It does not exist, or it is private.").waitFor();
    expect(await secretsOn(page)).not.toContain(SECRET.file);
    await page.reload();
    await notFound(page).waitFor();
    expect(await secretsOn(page)).toEqual([]);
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
