import { type Address, parseAddress, type RestUser } from "@skillcdn/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type Session, SessionContext } from "../auth/session.js";
import { SignInDialogProvider } from "../components/sign-in-dialog.js";
import { DEFAULT_FEATURES, FeaturesContext } from "../features.js";
import { I18nContext, messagesFor } from "../i18n/index.js";
import { LANGUAGES, type Language } from "../i18n/languages.js";
import { LocationProvider } from "../navigation.js";
import { notFoundHint, offersIndexNow, PrivateHint } from "./mount.js";

// Who may have an address indexed now is asked of the server for a repository of a git host
// alone (ADR-0064): a pack of the deployment's own directory has no administrator there, and
// asking for one would only be answered as a name that is nothing.

const address = (written: string) => {
  const parsed = parseAddress(written);
  if (!parsed.ok) throw new Error(`not an address: ${written}`);
  return parsed.value;
};

describe("the way to have a pack indexed now", () => {
  it("is asked for on the page of a repository of a git host", () => {
    expect(offersIndexNow(address("/gh/acme/skills"))).toBe(true);
    expect(offersIndexNow(address("/gh/acme/skills@v1"))).toBe(true);
  });

  it("is not asked for on the page of a pack of the directory", () => {
    expect(offersIndexNow(address("/local/handbook/security"))).toBe(false);
  });
});

// Under an address that was not found the page says what to try, never what is the case: a
// private pack and a name that is nothing are one answer (docs/specs/permissions.md). A pack of
// the directory is spoken of in its own words, with nothing of a git host.

const account = (role: RestUser["role"]): Session => ({
  status: "user",
  user: { host: "local", login: "dana@example.test", name: null, avatar: "", role },
});
const AT_HOST: Session = { status: "anonymous", signsInWith: "host" };
const AS_ACCOUNT: Session = { status: "anonymous", signsInWith: "local" };
const GITHUB_PERSON: Session = {
  status: "user",
  user: { host: "gh", login: "octo-dev", name: null, avatar: "", role: null },
};
const PACK = address("/local/harbour/handbook");
const REPOSITORY = address("/gh/acme/skills");

function hintAt(language: Language, at: Address, session: Session, gitHost: boolean): string {
  return renderToStaticMarkup(
    <I18nContext value={{ language, t: messagesFor(language) }}>
      <FeaturesContext value={{ ...DEFAULT_FEATURES, gitHost }}>
        <LocationProvider initial={{ pathname: "/local/harbour/handbook", search: "" }}>
          <SessionContext
            value={{ session, refresh: () => undefined, signOut: async () => undefined }}
          >
            <SignInDialogProvider>
              <PrivateHint address={at} />
            </SignInDialogProvider>
          </SessionContext>
        </LocationProvider>
      </FeaturesContext>
    </I18nContext>,
  );
}

describe("what stands under an address that was not found", () => {
  it("offers a pack of the directory signing in where the installation keeps accounts", () => {
    expect(notFoundHint(PACK, false, AS_ACCOUNT)).toBe("pack-signed-out");
    expect(notFoundHint(PACK, true, AS_ACCOUNT)).toBe("pack-signed-out");
    // A member reads what an administrator lets them; an administrator reads every pack.
    expect(notFoundHint(PACK, false, account("member"))).toBe("pack-signed-in");
    expect(notFoundHint(PACK, false, account("admin"))).toBeUndefined();
  });

  it("says nothing more of a pack where signing in shows none", () => {
    // Nobody signs in, or not yet known: the answer itself is all there is.
    expect(notFoundHint(PACK, false, { status: "disabled" })).toBeUndefined();
    expect(notFoundHint(PACK, false, { status: "unknown" })).toBeUndefined();
    // A person of a git host reads no private pack of the directory by signing in.
    expect(notFoundHint(PACK, true, AT_HOST)).toBeUndefined();
    expect(notFoundHint(PACK, true, GITHUB_PERSON)).toBeUndefined();
  });

  it("leaves a repository of a git host as it was, and says nothing of one where there is none", () => {
    expect(notFoundHint(REPOSITORY, true, AT_HOST)).toBe("host-signed-out");
    expect(notFoundHint(REPOSITORY, true, GITHUB_PERSON)).toBe("host-signed-in");
    expect(notFoundHint(REPOSITORY, true, { status: "disabled" })).toBeUndefined();
    for (const session of [AS_ACCOUNT, account("member"), account("admin")]) {
      expect(notFoundHint(REPOSITORY, false, session), session.status).toBeUndefined();
    }
  });

  it.each(LANGUAGES)("speaks of a pack, and of no git host, in %s", (language) => {
    const t = messagesFor(language);
    const signedOut = hintAt(language, PACK, AS_ACCOUNT, false);
    expect(signedOut).toContain(t.auth.privatePack.signedOut);
    expect(signedOut).toContain(`>${t.auth.signIn}</button>`);
    const signedIn = hintAt(language, PACK, account("member"), false);
    expect(signedIn).toContain(t.auth.privatePack.signedIn);
    expect(signedIn).not.toContain("<button");
    expect(signedIn).not.toContain("<a ");
    for (const html of [signedOut, signedIn]) {
      expect(html).not.toContain("GitHub");
      expect(html).not.toContain(t.auth.privateSignedOut);
      expect(html).not.toContain(t.auth.privateSignedIn);
    }
    for (const sentence of Object.values(t.auth.privatePack)) {
      expect(sentence).not.toContain("GitHub");
    }
    expect(t.errors.packNotFound.title).not.toBe(t.errors.codes["mount.repo_not_found"].title);
    // Nothing stands under the answer where nothing more is to be said.
    expect(hintAt(language, PACK, { status: "disabled" }, false)).toBe("");
    expect(hintAt(language, REPOSITORY, AS_ACCOUNT, false)).toBe("");
    // A repository of a git host is spoken of as before.
    expect(hintAt(language, REPOSITORY, AT_HOST, true)).toContain(t.auth.privateSignedOut);
  });
});
