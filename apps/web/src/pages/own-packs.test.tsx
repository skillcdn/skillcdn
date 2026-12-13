import type { RestUser } from "@skillcdn/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type Session, SessionContext } from "../auth/session.js";
import { SignInDialogProvider } from "../components/sign-in-dialog.js";
import { DEFAULT_FEATURES, FeaturesContext, type SiteFeatures } from "../features.js";
import { I18nContext, messagesFor } from "../i18n/index.js";
import { LANGUAGES, type Language } from "../i18n/languages.js";
import { LocationProvider } from "../navigation.js";
import { OwnPacks, type OwnPacksState } from "./own-packs.js";

// What the browse page says where the deployment's own directory lists nothing to this browser
// (ADR-0168), and, where the installation keeps accounts (ADR-0172), what it offers a visitor and
// tells a member no grant covers a pack for.

const EMPTY: OwnPacksState = {
  first: {
    state: "ready",
    value: { items: [], nextCursor: null },
    stalled: false,
    reload: () => undefined,
  },
  items: [],
  more: { cursor: null, loading: false, error: undefined, load: () => undefined },
};

const TOKEN: SiteFeatures = { ...DEFAULT_FEATURES, gitHost: false, packs: "token" };

const account = (role: "admin" | "member"): Session => {
  const user: RestUser = {
    host: "local",
    login: "dana@example.test",
    name: "Dana",
    avatar: "",
    role,
  };
  return { status: "user", user };
};

function emptyBrowse(language: Language, session: Session, features: SiteFeatures = TOKEN): string {
  return renderToStaticMarkup(
    <I18nContext value={{ language, t: messagesFor(language) }}>
      <FeaturesContext value={features}>
        <LocationProvider initial={{ pathname: "/explore", search: "" }}>
          <SessionContext
            value={{ session, refresh: () => undefined, signOut: async () => undefined }}
          >
            <SignInDialogProvider>
              <OwnPacks packs={EMPTY} featured={[]} settled={true} />
            </SignInDialogProvider>
          </SessionContext>
        </LocationProvider>
      </FeaturesContext>
    </I18nContext>,
  );
}

describe("the browse page with nothing to list", () => {
  it.each(LANGUAGES)(
    "offers a visitor signing in where the installation keeps accounts, in %s",
    (language) => {
      const t = messagesFor(language);
      const html = emptyBrowse(language, { status: "anonymous", signsInWith: "local" });
      expect(html).toContain(t.browse.token.title);
      expect(html).toContain(t.browse.token.signIn);
      expect(html).toContain(`>${t.auth.signIn}</button>`);
    },
  );

  it("offers nothing where people sign in at a git host, or before the browser knows", () => {
    const t = messagesFor("en");
    for (const session of [
      { status: "anonymous", signsInWith: "host" },
      { status: "unknown" },
    ] as const) {
      const html = emptyBrowse("en", session);
      expect(html, session.status).toContain(t.browse.token.title);
      expect(html, session.status).toContain(t.browse.token.body);
      expect(html, session.status).not.toContain(t.browse.token.signIn);
      expect(html, session.status).not.toContain("<button");
    }
  });

  it.each(LANGUAGES)("tells a member no grant covers a pack for who decides, in %s", (language) => {
    const t = messagesFor(language);
    const html = emptyBrowse(language, account("member"));
    expect(html).toContain(t.browse.member.title);
    expect(html).toContain(t.browse.member.body);
    expect(html).not.toContain(t.browse.token.title);
    expect(html).not.toContain("<button");
  });

  it("tells an administrator, who reads every pack, that the directory is empty", () => {
    const t = messagesFor("en");
    const html = emptyBrowse("en", account("admin"));
    expect(html).toContain(t.browse.empty.title);
    expect(html).not.toContain(t.browse.member.title);
    expect(html).not.toContain(t.browse.token.title);
  });

  it("says nothing of grants where everyone reads the packs", () => {
    const t = messagesFor("en");
    const html = emptyBrowse("en", account("member"), { ...TOKEN, packs: "public" });
    expect(html).toContain(t.browse.empty.title);
    expect(html).not.toContain(t.browse.member.title);
  });
});
