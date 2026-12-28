import { expect, inject } from "vitest";
import { person, signIn } from "./testing/accounts.js";
import { it } from "./testing/browser.js";
import { LISTED_PACK, LISTINGS } from "./testing/packs.js";

// A pack says where it is listed, and the tab of the app whose directory that is leads with the
// page there (ADR-0209). Which address is whose, and the words, are held by the tests of the
// workspaces. Here is what a browser alone shows: the tab of an app is on the page once it is
// chosen, and whether its action fits a phone is seen where it is laid out.

/** The width of a phone, and a height that plays no part. */
const PHONE = { width: 390, height: 844 };

it.for(["en", "ko"])(
  "the tab of an app leads with the pack's page in its directory, inside a phone's width, in %s",
  async (language, { page }) => {
    const reader = await person({ reads: [LISTED_PACK] });
    await page.goto(`${inject("accounts")}/docs`);
    await signIn(page, reader);
    await page.setViewportSize(PHONE);
    await page.goto(`${inject("accounts")}${LISTED_PACK}?lang=${language}`);
    await page.getByRole("tab", { name: "Claude", exact: true }).click();
    const panel = page.getByRole("tabpanel");
    const action = panel.locator(`a[href="${LISTINGS.claude}"]`);
    await action.waitFor();
    // It opens beside the page, as an address somebody else wrote.
    expect(await action.getAttribute("target")).toBe("_blank");
    expect(await action.getAttribute("rel")).toBe("noopener nofollow ugc");
    // It lies inside its tab, and the page is no wider than the phone.
    const [button, around] = await Promise.all([action.boundingBox(), panel.boundingBox()]);
    if (button === null || around === null) {
      throw new Error("the action of the listing is not laid out");
    }
    expect(button.x).toBeGreaterThanOrEqual(around.x);
    expect(button.x + button.width).toBeLessThanOrEqual(around.x + around.width);
    expect(
      await page.evaluate(() => {
        const { scrollWidth, clientWidth } = document.documentElement;
        return scrollWidth - clientWidth;
      }),
    ).toBe(0);
    // The steps are under it still, and the address no app's directory holds is shown nowhere:
    // not as a link and not as text.
    await panel.locator('a[href^="https://claude.ai/customize/connectors?"]').waitFor();
    const unknown = new URL(LISTINGS.unknown).host;
    expect(await page.locator(`a[href*="${unknown}"]`).count()).toBe(0);
    expect(await page.locator("body").innerText()).not.toContain(unknown);
  },
);
