import { createHash } from "node:crypto";
import type { BrowserContext, Page } from "playwright-core";
import { describe, expect, inject } from "vitest";
import { fillIn, person } from "./testing/accounts.js";
import { it } from "./testing/browser.js";
import { APP_PATH, REPOSITORY } from "./testing/git-host.js";
import { PRIVATE_PACK } from "./testing/packs.js";

// The two pages on which a person gives access away, and their buttons: what a press sends,
// where the browser ends up, and that the second press of a double click sends nothing.

const VERIFIER = "v".repeat(43);

/** What the pages of a browser post to an address that ends in `path`, as they post it. */
function postedTo(browser: BrowserContext, path: string): unknown[] {
  const bodies: unknown[] = [];
  browser.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname.endsWith(path)) {
      bodies.push(request.postDataJSON());
    }
  });
  return bodies;
}

/** Asks the server for something, as a program does that is no browser. */
async function ask(url: string, body: unknown, status: number) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(status);
  return (await response.json()) as Record<string, string>;
}

/** The answer's button, once the page has been in front of the person long enough to take it. */
const doubleClick = (page: Page, name: string) => page.getByRole("button", { name }).dblclick();

describe("an app that asks for access", () => {
  it.for([
    { press: "Allow", approve: true },
    { press: "Cancel", approve: false },
  ])(
    "$press sends one answer and leads back to the app",
    async ({ press, approve }, { browser, page }) => {
      // The picture of the person who is signed in is the one thing of these pages from elsewhere.
      await browser.route("https://avatars.githubusercontent.com/**", (route) =>
        route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg"/>',
        }),
      );
      const answers = postedTo(browser, "/oauth/decision");
      const origin = inject("hosted");
      const back = `${inject("gitHost")}${APP_PATH}`;
      const { client_id } = await ask(
        `${origin}/oauth/register`,
        { client_name: "An app", redirect_uris: [back], token_endpoint_auth_method: "none" },
        201,
      );
      await page.goto(
        `${origin}/oauth/authorize?${new URLSearchParams({
          response_type: "code",
          client_id: client_id ?? "",
          redirect_uri: back,
          state: "the state of the app",
          code_challenge: createHash("sha256").update(VERIFIER).digest("base64url"),
          code_challenge_method: "S256",
          resource: `${origin}${REPOSITORY}`,
        })}`,
      );
      await page.getByRole("link", { name: "Continue with GitHub" }).click();
      await page.getByRole("heading", { name: "Allow An app to read this repository?" }).waitFor();
      const request = new URL(page.url()).searchParams.get("request");

      await doubleClick(page, press);
      await page.getByRole("heading", { name: "Back at the app" }).waitFor();
      expect(answers).toEqual([{ request, approve }]);
      const at = new URL(page.url());
      expect(`${at.origin}${at.pathname}`).toBe(back);
      expect(at.searchParams.get("state")).toBe("the state of the app");
      expect([at.searchParams.has("code"), at.searchParams.get("error")]).toEqual(
        approve ? [true, null] : [false, "access_denied"],
      );
    },
  );
});

describe("a command that asks to connect", () => {
  it.for([
    { press: "Approve", approve: true, says: "A command is connected as you" },
    { press: "Not mine", approve: false, says: "Nothing was connected" },
  ])("$press sends one answer and says what became of it", async (answer, { browser, page }) => {
    const answers = postedTo(browser, "/decision");
    const api = `${inject("accounts")}/api/v1/connect`;
    const asked = await ask(api, { address: PRIVATE_PACK, agent: "A command" }, 201);
    await page.goto(asked.url ?? "");
    // The page has the form itself: nothing else is on it for someone signed out.
    await fillIn(page.getByRole("main"), await person({ reads: [PRIVATE_PACK] }));
    await page.getByRole("heading", { name: "Connect A command?" }).waitFor();

    await doubleClick(page, answer.press);
    await page.getByText(answer.says).waitFor();
    expect(answers).toEqual([
      answer.approve ? { approve: true, expiresInDays: 90 } : { approve: false },
    ]);
    expect(page.url()).toBe(asked.url);
    const claimed = await ask(`${api}/claim`, { secret: asked.secret }, answer.approve ? 200 : 404);
    expect(claimed.status).toBe(answer.approve ? "connected" : undefined);
  });
});
