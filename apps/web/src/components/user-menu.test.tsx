import type { RestUser } from "@skillcdn/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SessionContext } from "../auth/session.js";
import { I18nContext, messagesFor } from "../i18n/index.js";
import type { Language } from "../i18n/languages.js";
import { LocationProvider } from "../navigation.js";
import { PATHS } from "../router.js";
import { SignInDialogProvider } from "./sign-in-dialog.js";
import { UserMenu } from "./user-menu.js";

// The end of the header for whoever is signed in: what stands for them, and their pages.

function menuOf(user: RestUser, language: Language = "en"): string {
  return renderToStaticMarkup(
    <I18nContext value={{ language, t: messagesFor(language) }}>
      <LocationProvider initial={{ pathname: "/", search: "" }}>
        <SessionContext
          value={{
            session: { status: "user", user },
            refresh: () => undefined,
            signOut: async () => undefined,
          }}
        >
          <SignInDialogProvider>
            <UserMenu />
          </SignInDialogProvider>
        </SessionContext>
      </LocationProvider>
    </I18nContext>,
  );
}

describe("the account menu", () => {
  it("stands for an account of the installation by its first letter, and leads to its account alone", () => {
    const t = messagesFor("en");
    const html = menuOf({
      host: "local",
      login: "dana@example.test",
      name: "Dana",
      avatar: "",
      role: "member",
    });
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

  it("leads an administrator of the installation to the pages that manage it as well", () => {
    for (const language of ["en", "ko"] as const) {
      const html = menuOf(
        { host: "local", login: "ada@example.test", name: "Ada", avatar: "", role: "admin" },
        language,
      );
      expect(html).toContain(`href="${PATHS.account}"`);
      expect(html).toContain(`href="${PATHS.manage}/people"`);
      expect(html).toContain(`>${messagesFor(language).auth.manage}<`);
    }
  });

  it("shows a person of a git host by their picture, with their pages there", () => {
    const t = messagesFor("en");
    const html = menuOf({
      host: "gh",
      login: "octocat",
      name: null,
      avatar: "https://avatars.example/octocat.png",
      role: null,
    });
    expect(html).toContain('src="https://avatars.example/octocat.png"');
    expect(html).toContain(`>${t.auth.repositories}<`);
    expect(html).toContain(`>${t.auth.tokens}<`);
    expect(html).not.toContain(PATHS.manage);
  });
});
