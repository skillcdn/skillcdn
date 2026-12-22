import { type Address, parseAddress } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { markupOf } from "../../testing/page.js";
import { ACCOUNT, GIT_HOST_USER, signedIn, signedOut } from "../../testing/people.js";
import type { Session } from "../auth/session.js";
import { messagesFor } from "../i18n/index.js";
import { LANGUAGES, type Language } from "../i18n/languages.js";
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

const MEMBER = signedIn({ ...ACCOUNT, role: "member" });
const ADMINISTRATOR = signedIn({ ...ACCOUNT, role: "admin" });
const GIT_HOST_PERSON = signedIn(GIT_HOST_USER);
const PACK = address("/local/harbour/handbook");
const REPOSITORY = address("/gh/acme/skills");

const hintAt = (language: Language, at: Address, session: Session, gitHost: boolean): string =>
  markupOf(<PrivateHint address={at} />, { language, session, features: { gitHost } });

describe("what stands under an address that was not found", () => {
  it("offers a pack of the directory signing in where the installation keeps accounts", () => {
    expect(notFoundHint(PACK, false, signedOut("local"))).toBe("pack-signed-out");
    expect(notFoundHint(PACK, true, signedOut("local"))).toBe("pack-signed-out");
    // A member reads what an administrator lets them; an administrator reads every pack.
    expect(notFoundHint(PACK, false, MEMBER)).toBe("pack-signed-in");
    expect(notFoundHint(PACK, false, ADMINISTRATOR)).toBeUndefined();
  });

  it("says nothing more of a pack where signing in shows none", () => {
    // Nobody signs in, or not yet known: the answer itself is all there is.
    expect(notFoundHint(PACK, false, { status: "disabled" })).toBeUndefined();
    expect(notFoundHint(PACK, false, { status: "unknown" })).toBeUndefined();
    // A person of a git host reads no private pack of the directory by signing in.
    expect(notFoundHint(PACK, true, signedOut("host"))).toBeUndefined();
    expect(notFoundHint(PACK, true, GIT_HOST_PERSON)).toBeUndefined();
  });

  it("leaves a repository of a git host as it was, and says nothing of one where there is none", () => {
    expect(notFoundHint(REPOSITORY, true, signedOut("host"))).toBe("host-signed-out");
    expect(notFoundHint(REPOSITORY, true, GIT_HOST_PERSON)).toBe("host-signed-in");
    expect(notFoundHint(REPOSITORY, true, { status: "disabled" })).toBeUndefined();
    for (const session of [signedOut("local"), MEMBER, ADMINISTRATOR]) {
      expect(notFoundHint(REPOSITORY, false, session), session.status).toBeUndefined();
    }
  });

  it.each(LANGUAGES)("speaks of a pack, and of no git host, in %s", (language) => {
    const t = messagesFor(language);
    const visitor = hintAt(language, PACK, signedOut("local"), false);
    expect(visitor).toContain(t.auth.privatePack.signedOut);
    expect(visitor).toContain(`>${t.auth.signIn}</button>`);
    const member = hintAt(language, PACK, MEMBER, false);
    expect(member).toContain(t.auth.privatePack.signedIn);
    expect(member).not.toContain("<button");
    expect(member).not.toContain("<a ");
    for (const html of [visitor, member]) {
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
    expect(hintAt(language, REPOSITORY, signedOut("local"), false)).toBe("");
    // A repository of a git host is spoken of as before.
    expect(hintAt(language, REPOSITORY, signedOut("host"), true)).toContain(
      t.auth.privateSignedOut,
    );
  });
});
