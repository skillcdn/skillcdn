import { type BrowserContext, chromium, type Page } from "playwright-core";
import { test as base, expect, inject } from "vitest";

// A person's browser, a fresh one for each test: the cookies, the history and the storage of
// nobody before. An error its pages leave on the console fails the test, whatever else the test
// looks at: a policy that was violated, a render that did not match the server's, an error
// nobody caught.
//
// A page is at rest once its header says whether someone is signed in: until then what the
// server rendered may give way to "Loading…" and come back. A test that reads a whole page, and
// not one sentence it waits for, waits for the header first.

/** An answer the server gave on purpose, which the browser notes as a failed load. */
const REFUSAL = /^Failed to load resource: the server responded with a status of 40[134] /;

/** Whether what was refused is a page or a question to the server, and not a part of a page. */
const isAsked = (url: string, pages: ReadonlySet<string>): boolean =>
  pages.has(url) || new URL(url).pathname.startsWith("/api/");

/** Collects what the pages of a browser complain of. */
function complaintsOf(context: BrowserContext): string[] {
  const complaints: string[] = [];
  const documents = new Set<string>();
  context.on("request", (request) => {
    if (request.isNavigationRequest()) {
      documents.add(request.url());
    }
  });
  context.on("console", (message) => {
    const { url } = message.location();
    const refused = REFUSAL.test(message.text()) && isAsked(url, documents);
    if (message.type() === "error" && !refused) {
      complaints.push(`${message.text()} (${url})`);
    }
  });
  context.on("weberror", (error) => {
    complaints.push(String(error.error()));
  });
  return complaints;
}

interface Fixtures {
  /** One person's browser, with as many tabs as the test opens. */
  readonly browser: BrowserContext;
  /** Its first tab. */
  readonly page: Page;
}

export const it = base.extend<Fixtures>({
  // biome-ignore lint/correctness/noEmptyPattern: Vitest reads what a fixture needs from its first parameter
  browser: async ({}, use) => {
    const connected = await chromium.connect(inject("browser"));
    try {
      const context = await connected.newContext({ locale: "en-US" });
      const complaints = complaintsOf(context);
      await use(context);
      expect(complaints, "errors on the console of the pages").toEqual([]);
    } finally {
      await connected.close();
    }
  },
  page: async ({ browser }, use) => use(await browser.newPage()),
});
