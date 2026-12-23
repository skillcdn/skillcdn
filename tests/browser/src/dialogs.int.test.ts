import type { Locator, Page } from "playwright-core";
import { expect, inject } from "vitest";
import { person, signIn } from "./testing/accounts.js";
import { it } from "./testing/browser.js";

// A dialog as somebody has it who uses the keyboard: they are taken into it, stay in it while
// it is open, leave it with Escape and are back where they were. Both kinds of dialog the pages
// have, the one people sign in from and the one the administrators' pages are worked in.

const at = (path: string): string => `${inject("accounts")}${path}`;

const isFocused = (control: Locator): Promise<boolean> =>
  control.evaluate((element) => element === document.activeElement);

/** What `key` takes the focus to, pressed as often as takes it twice round the dialog. */
async function roundOf(page: Page, dialog: Locator, key: string): Promise<Set<string>> {
  const controls = await dialog.locator("a, button, input, select, textarea").count();
  const been = new Set<string>();
  for (let press = 0; press < 2 * (controls + 1); press += 1) {
    await page.keyboard.press(key);
    been.add(
      await page.evaluate(() => {
        const focused = document.activeElement;
        // Between the last control and the first the focus is on the page as a whole: nothing.
        return focused === null || focused === document.body
          ? "nothing"
          : focused.closest("dialog") === null
            ? "the page behind"
            : "the dialog";
      }),
    );
  }
  return been;
}

it.for([
  { dialog: "the sign-in dialog", path: "/docs", opener: "Sign in", role: undefined },
  {
    dialog: "a dialog of the administrators' pages",
    path: "/manage/people",
    opener: "Add a person",
    role: "admin",
  },
] as const)("$dialog keeps to itself until it is closed", async (kind, { page }) => {
  await page.goto(at("/docs"));
  if (kind.role !== undefined) {
    await signIn(page, await person({ role: kind.role }));
    await page.goto(at(kind.path));
  }
  const opener = page.getByRole("button", { name: kind.opener });
  // The element and not the role, which a dialog loses as it closes: the page takes the element
  // out once it hears of that, and opens no other before.
  const dialog = page.locator("dialog");
  const open = async () => {
    await opener.focus();
    await page.keyboard.press("Enter");
    await dialog.waitFor();
    // Taken to where its work starts.
    expect(await isFocused(dialog.getByLabel("Email"))).toBe(true);
  };

  await open();
  for (const key of ["Tab", "Shift+Tab"]) {
    const been = await roundOf(page, dialog, key);
    expect(been, key).toContain("the dialog");
    expect(been, key).not.toContain("the page behind");
  }
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  expect(await isFocused(opener)).toBe(true);

  // The same press on a link behind, with the dialog over it and without.
  const home = await page.getByRole("link", { name: "SkillCDN home" }).first().boundingBox();
  const press = () => page.mouse.click((home?.x ?? 0) + 5, (home?.y ?? 0) + 5);
  const path = () => page.evaluate(() => window.location.pathname);
  await open();
  await press();
  expect(await path()).toBe(kind.path);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await press();
  expect(await path()).toBe("/");
});
