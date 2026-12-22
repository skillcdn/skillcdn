import { describe, expect, it } from "vitest";
import { markupOf } from "../../testing/page.js";
import { GIT_HOST_USER, signedIn, signedOut } from "../../testing/people.js";
import type { Session } from "../auth/session.js";
import { messagesFor } from "../i18n/index.js";
import { LANGUAGES, type Language } from "../i18n/languages.js";

/** A page as the server sent the browser to it, for whoever the session says is there. */
const render = (language: Language, pathname: string, search: string, session: Session): string =>
  markupOf(<p>the page</p>, {
    language,
    location: { pathname, search },
    session,
    legal: { termsUrl: "https://skills.example/terms" },
  });

const ANONYMOUS = signedOut("host");

describe("the sign-in dialog", () => {
  it.each(LANGUAGES)(
    "opens over the page the server asked it on, with the one way out and back to that page, in %s",
    (language) => {
      const t = messagesFor(language);
      const html = render(
        language,
        "/gh/acme/private-skills",
        "?skill=a%20b&sign_in=open",
        ANONYMOUS,
      );
      expect(html).toContain("<p>the page</p>");
      expect(html.match(/<dialog[ >]/g)).toHaveLength(1);
      // The page has its own first heading; the dialog is named by a second one.
      expect(html).not.toMatch(/<h1[ >]/);
      expect(html).toContain(t.auth.dialog.title);
      expect(html).toContain(t.auth.dialog.lead);
      expect(html).toContain(`aria-label="${t.auth.dialog.close}"`);
      expect(html).toContain(t.auth.continueWith);
      // Back to the page as it was, without what asked for the dialog.
      expect(html).toContain(
        'href="/auth/gh/login?return_to=%2Fgh%2Facme%2Fprivate-skills%3Fskill%3Da%2520b"',
      );
      expect(html).toContain(t.auth.agreement.termsName);
      for (const failure of Object.values(t.auth.failures)) {
        expect(html).not.toContain(failure.title);
      }
      expect(html).not.toContain('style="');
    },
  );

  it.each(LANGUAGES)(
    "says why a sign-in did not complete, and offers it again, in %s",
    (language) => {
      const t = messagesFor(language);
      for (const failure of ["expired", "failed"] as const) {
        const html = render(language, "/explore", `?sign_in=${failure}`, ANONYMOUS);
        expect(html, failure).toContain(t.auth.failures[failure].title);
        expect(html, failure).toContain(t.auth.failures[failure].body);
        expect(html, failure).toContain('href="/auth/gh/login?return_to=%2Fexplore"');
      }
    },
  );

  it("only offers it again to someone who cancelled at the git host, which they know they did", () => {
    const t = messagesFor("en");
    const html = render("en", "/explore", "?sign_in=denied", ANONYMOUS);
    expect(html).toContain('href="/auth/gh/login?return_to=%2Fexplore"');
    for (const failure of Object.values(t.auth.failures)) {
      expect(html).not.toContain(failure.title);
    }
    expect(html).toBe(render("en", "/explore", "?sign_in=open", ANONYMOUS));
  });

  it("stays shut on a page that was not asked, and for a word it does not know", () => {
    for (const search of [
      "",
      "?lang=ko",
      "?sign_in=",
      "?sign_in=server_on_fire",
      "?error=denied",
    ]) {
      const html = render("en", "/explore", search, ANONYMOUS);
      expect(html, search).toBe("<p>the page</p>");
    }
  });

  it("offers nothing before it knows who is there, to someone signed in, or where nobody signs in", () => {
    for (const session of [
      { status: "unknown" },
      signedIn(GIT_HOST_USER),
      { status: "disabled" },
    ] as const) {
      const html = render("en", "/explore", "?sign_in=denied", session);
      expect(html, session.status).toBe("<p>the page</p>");
    }
  });
});
