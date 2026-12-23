import { describe, expect, it } from "vitest";
import { markupOf } from "../../testing/page.js";
import { ACCOUNT, signedIn, signedOut } from "../../testing/people.js";
import { ApiError } from "../api/client.js";
import type { Session } from "../auth/session.js";
import type { SiteFeatures } from "../features.js";
import { messagesFor } from "../i18n/index.js";
import { LANGUAGES, type Language } from "../i18n/languages.js";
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

const MEMBER = signedIn({ ...ACCOUNT, role: "member" });

/** What the browse page says, where a token reads the packs unless `packs` says otherwise. */
const emptyBrowse = (
  language: Language,
  session: Session,
  packs: SiteFeatures["packs"] = "token",
): string =>
  markupOf(<OwnPacks packs={EMPTY} featured={[]} settled={true} />, {
    language,
    session,
    features: { gitHost: false, packs },
  });

describe("the browse page with nothing to list", () => {
  it.each(LANGUAGES)(
    "offers a visitor signing in where the installation keeps accounts, in %s",
    (language) => {
      const t = messagesFor(language);
      const html = emptyBrowse(language, signedOut("local"));
      expect(html).toContain(t.browse.token.title);
      expect(html).toContain(t.browse.token.signIn);
      expect(html).toContain(`>${t.auth.signIn}</button>`);
    },
  );

  it("offers nothing where people sign in at a git host, or before the browser knows", () => {
    const t = messagesFor("en");
    for (const session of [signedOut("host"), { status: "unknown" } as const]) {
      const html = emptyBrowse("en", session);
      expect(html, session.status).toContain(t.browse.token.title);
      expect(html, session.status).toContain(t.browse.token.body);
      expect(html, session.status).not.toContain(t.browse.token.signIn);
      expect(html, session.status).not.toContain("<button");
    }
  });

  it.each(LANGUAGES)("tells a member no grant covers a pack for who decides, in %s", (language) => {
    const t = messagesFor(language);
    const html = emptyBrowse(language, MEMBER);
    expect(html).toContain(t.browse.member.title);
    expect(html).toContain(t.browse.member.body);
    expect(html).not.toContain(t.browse.token.title);
    expect(html).not.toContain("<button");
  });

  it("tells an administrator, who reads every pack, that the directory is empty", () => {
    const t = messagesFor("en");
    const html = emptyBrowse("en", signedIn({ ...ACCOUNT, role: "admin" }));
    expect(html).toContain(t.browse.empty.title);
    expect(html).not.toContain(t.browse.member.title);
    expect(html).not.toContain(t.browse.token.title);
  });

  it.each(LANGUAGES)(
    "says that the packs could not be had, and offers to ask again, in %s",
    (language) => {
      const t = messagesFor(language);
      const error = new ApiError(503, "unavailable", "Try again.");
      const failed: OwnPacksState = {
        ...EMPTY,
        first: { state: "error", error, reload: () => undefined },
      };
      const html = markupOf(<OwnPacks packs={failed} featured={[]} settled={true} />, {
        language,
        session: MEMBER,
        features: { gitHost: false, packs: "token" },
      });
      expect(html).toContain(t.errors.title);
      expect(html).toContain(`>${t.common.retry}</button>`);
      expect(html).not.toContain(t.browse.member.title);
      expect(html).not.toContain(t.browse.empty.title);
    },
  );

  it("says nothing of grants where everyone reads the packs", () => {
    const t = messagesFor("en");
    const html = emptyBrowse("en", MEMBER, "public");
    expect(html).toContain(t.browse.empty.title);
    expect(html).not.toContain(t.browse.member.title);
  });
});
