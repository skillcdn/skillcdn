import type { RestUser } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { markupOf } from "../../testing/page.js";
import { ACCOUNT, GIT_HOST_USER, signedIn } from "../../testing/people.js";
import { messagesFor } from "../i18n/index.js";
import { LANGUAGES, type Language } from "../i18n/languages.js";
import { PATHS } from "../router.js";
import { UserMenu } from "./user-menu.js";

// The end of the header for whoever is signed in: what stands for them, and their pages.

const menuOf = (user: RestUser, language: Language = "en"): string =>
  markupOf(<UserMenu />, { language, session: signedIn(user) });

describe("the account menu", () => {
  it("stands for an account of the installation by its first letter, and leads to its account alone", () => {
    const t = messagesFor("en");
    const html = menuOf({ ...ACCOUNT, name: "Dana", role: "member" });
    expect(html).toContain('aria-hidden="true">D</span>');
    expect(html).not.toContain("<img");
    expect(html).toContain(`href="${PATHS.account}"`);
    expect(html).toContain(t.auth.account);
    for (const label of [t.auth.profile, t.auth.repositories, t.auth.apps, t.auth.tokens]) {
      expect(html).not.toContain(`>${label}<`);
    }
    // A member is not shown that the administrators' pages exist (ADR-0175).
    expect(html).not.toContain(PATHS.manage);
    expect(html).not.toContain(t.auth.manage);
  });

  it.each(LANGUAGES)(
    "leads an administrator of the installation to the pages that manage it as well, in %s",
    (language) => {
      const html = menuOf({ ...ACCOUNT, role: "admin" }, language);
      expect(html).toContain(`href="${PATHS.account}"`);
      expect(html).toContain(`href="${PATHS.manage}"`);
      expect(html).toContain(`>${messagesFor(language).auth.manage}<`);
    },
  );

  it("shows a person of a git host by their picture, with their pages there", () => {
    const t = messagesFor("en");
    const html = menuOf({ ...GIT_HOST_USER, avatar: "https://avatars.example/octocat.png" });
    expect(html).toContain('src="https://avatars.example/octocat.png"');
    expect(html).toContain(`>${t.auth.repositories}<`);
    expect(html).toContain(`>${t.auth.tokens}<`);
    expect(html).not.toContain(PATHS.manage);
  });
});
