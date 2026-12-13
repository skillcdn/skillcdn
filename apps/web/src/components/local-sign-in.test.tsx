import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client.js";
import { type Session, SessionContext } from "../auth/session.js";
import { I18nContext, messagesFor } from "../i18n/index.js";
import { LANGUAGES, type Language } from "../i18n/languages.js";
import { LegalLinksContext } from "../legal-links.js";
import { LocationProvider } from "../navigation.js";
import {
  LocalSignIn,
  type LocalSignInStep,
  type PasswordProblem,
  problemOf,
  problemText,
  refusedForOrigin,
  signsInElsewhere,
} from "./local-sign-in.js";
import { SignInDialogProvider, withDialogOpen } from "./sign-in-dialog.js";

// Signing in where the installation keeps accounts of its own (ADR-0171): a real form a password
// manager fills, the errors a person needs, and the password chosen after a first sign-in.

const LOCAL: Session = { status: "anonymous", signsInWith: "local" };
const EMAIL = "dana@example.test";
// Made of one repeated character, as every made-up credential here is.
const HANDED_OVER = "h".repeat(24);

function providers(language: Language, session: Session, children: React.ReactNode): string {
  return renderToStaticMarkup(
    <I18nContext value={{ language, t: messagesFor(language) }}>
      <LocationProvider initial={{ pathname: "/explore", search: "?sign_in=open" }}>
        <SessionContext
          value={{ session, refresh: () => undefined, signOut: async () => undefined }}
        >
          <LegalLinksContext value={{ termsUrl: "https://skills.example/terms" }}>
            <SignInDialogProvider>{children}</SignInDialogProvider>
          </LegalLinksContext>
        </SessionContext>
      </LocationProvider>
    </I18nContext>,
  );
}

/** The form alone, at a step, as a person would find it there. */
const formAt = (language: Language, initial: LocalSignInStep): string =>
  providers(language, { status: "unknown" }, <LocalSignIn initial={initial} />);

const inputs = (html: string): string[] => html.match(/<input[^>]*>/g) ?? [];

describe("the sign-in dialog of an installation that keeps accounts", () => {
  it.each(LANGUAGES)(
    "asks for an email and a password in a form a password manager fills, in %s",
    (language) => {
      const t = messagesFor(language);
      const html = providers(language, LOCAL, <p>the page</p>);
      expect(html).toContain("<p>the page</p>");
      expect(html.match(/<dialog[ >]/g)).toHaveLength(1);
      expect(html).toContain(t.auth.dialog.title);
      expect(html.match(/<form[ >]/g)).toHaveLength(1);
      const [email, password] = inputs(html);
      expect(email).toContain('type="email"');
      expect(email).toContain('autoComplete="username"');
      expect(email).toContain('name="email"');
      expect(password).toContain('type="password"');
      expect(password).toContain('autoComplete="current-password"');
      // Each field is named by its label.
      for (const field of [email, password]) {
        const id = /id="([^"]+)"/.exec(field ?? "")?.[1];
        expect(html).toContain(`for="${id}"`);
      }
      expect(html).toContain(`>${t.auth.local.email}</label>`);
      expect(html).toContain(`>${t.auth.local.password}</label>`);
      expect(html).toContain(`type="submit"`);
      expect(html).toContain(t.auth.local.submit);
      // Nobody registers and nothing is mailed: the dialog says whom to ask.
      expect(html).toContain(t.auth.local.help);
      // No way out to a git host, and nothing of one.
      expect(html).not.toContain("/auth/gh/login");
      expect(html).not.toContain(t.auth.continueWith);
      expect(html).not.toContain('style="');
    },
  );

  it("says nothing of a git host's failed sign-in, which there is none of", () => {
    const t = messagesFor("en");
    for (const failure of ["expired", "failed"] as const) {
      const html = renderToStaticMarkup(
        <I18nContext value={{ language: "en", t }}>
          <LocationProvider initial={{ pathname: "/explore", search: `?sign_in=${failure}` }}>
            <SessionContext
              value={{ session: LOCAL, refresh: () => undefined, signOut: async () => undefined }}
            >
              <SignInDialogProvider>
                <p>the page</p>
              </SignInDialogProvider>
            </SessionContext>
          </LocationProvider>
        </I18nContext>,
      );
      expect(html, failure).toContain(t.auth.local.submit);
      expect(html, failure).not.toContain(t.auth.failures[failure].title);
    }
  });

  it.each(LANGUAGES)("tells each refusal in one sentence, in %s", (language) => {
    const t = messagesFor(language);
    const cases: readonly [PasswordProblem, string][] = [
      [{ kind: "refused" }, t.auth.local.problems.refused],
      [{ kind: "limited", minutes: 7 }, t.auth.local.problems.limited(7)],
      [{ kind: "disabled" }, t.auth.local.problems.disabled],
      [{ kind: "busy" }, t.auth.local.problems.busy],
      [{ kind: "expired" }, t.auth.local.problems.expired],
    ];
    for (const [problem, sentence] of cases) {
      const html = formAt(language, { step: "credentials", problem });
      expect(html, problem.kind).toContain('role="alert"');
      expect(html, problem.kind).toContain(sentence);
      // The form stays, to try again.
      expect(html, problem.kind).toContain('autoComplete="current-password"');
    }
    expect(t.auth.local.problems.limited(7)).toContain("7");
    // A limit is told as services tell it, not by how it is counted: no place, no address.
    for (const sentence of [
      t.auth.local.problems.limited(7),
      t.auth.local.problems.limited(1),
      t.errors.codes["request.limited"].body,
    ]) {
      expect(sentence).not.toMatch(/\bhere\b|address|이곳|여기|주소/);
    }
    expect(formAt(language, { step: "credentials" })).not.toContain('role="alert"');
  });

  it.each(LANGUAGES)(
    "has a password of one's own chosen after a first sign-in, before anything else, in %s",
    (language) => {
      const t = messagesFor(language);
      const html = formAt(language, { step: "choose", email: EMAIL, current: HANDED_OVER });
      expect(html).toContain(t.auth.local.choose.title);
      expect(html).toContain(t.auth.local.choose.lead);
      const fields = inputs(html);
      // The account, for a password manager to keep the new password under, and not to change.
      const [account, next, confirm] = fields;
      expect(account).toContain('autoComplete="username"');
      expect(account).toContain(`value="${EMAIL}"`);
      expect(account).toContain("readOnly");
      for (const field of [next, confirm]) {
        expect(field).toContain('type="password"');
        expect(field).toContain('autoComplete="new-password"');
        expect(field).toContain('minLength="10"');
      }
      expect(fields).toHaveLength(3);
      expect(html).toContain(t.auth.password.hint(10));
      expect(html).toContain(t.auth.local.choose.submit);
      expect(html).toContain(t.auth.local.choose.back);
      // The password handed over is held by the form and shown nowhere.
      expect(html).not.toContain(HANDED_OVER);
      expect(html).not.toContain('autoComplete="current-password"');

      for (const [problem, sentence] of [
        [{ kind: "mismatch" }, t.auth.password.problems.mismatch],
        [{ kind: "length" }, t.auth.password.problems.length(10, 256)],
        [{ kind: "email" }, t.auth.password.problems.email],
        [{ kind: "unchanged" }, t.auth.password.problems.unchanged],
      ] as const) {
        const refused = formAt(language, {
          step: "choose",
          email: EMAIL,
          current: HANDED_OVER,
          problem,
        });
        expect(refused, problem.kind).toContain(sentence);
        expect(refused, problem.kind).toContain('autoComplete="new-password"');
      }
    },
  );
});

describe("the sign-in at another address than the installation's own", () => {
  const PUBLIC = "http://127.0.0.1:11360";

  it("tells another origin from the one people sign in at", () => {
    expect(signsInElsewhere("http://localhost:11360", PUBLIC)).toBe(true);
    expect(signsInElsewhere("http://10.0.0.7:11360", PUBLIC)).toBe(true);
    expect(signsInElsewhere("https://127.0.0.1:11360", PUBLIC)).toBe(true);
    expect(signsInElsewhere(PUBLIC, PUBLIC)).toBe(false);
    expect(signsInElsewhere(PUBLIC, `${PUBLIC}/`)).toBe(false);
    // An origin that is no URL compares with nothing: the form stays.
    expect(signsInElsewhere(PUBLIC, "")).toBe(false);
  });

  it("takes the server's refusal for the origin as the same", () => {
    expect(refusedForOrigin(new ApiError(403, "auth.forbidden_origin", "From the site."))).toBe(
      true,
    );
    expect(refusedForOrigin(new ApiError(401, "sign_in.refused", "Wrong."))).toBe(false);
    expect(refusedForOrigin(new Error("auth.forbidden_origin"))).toBe(false);
  });

  it.each(LANGUAGES)(
    "says where people sign in, and links to this page there, in %s",
    (language) => {
      const t = messagesFor(language);
      const html = providers(
        language,
        { status: "unknown" },
        <LocalSignIn
          initial={{ step: "elsewhere" }}
          signInAt={{ origin: PUBLIC, path: "/local/harbour/handbook?sign_in=open" }}
        />,
      );
      expect(html).toContain(t.auth.local.elsewhere.body("127.0.0.1:11360"));
      expect(html).toContain(
        `href="${PUBLIC}/local/harbour/handbook?sign_in=open">${t.auth.local.elsewhere.open("127.0.0.1:11360")}</a>`,
      );
      // No form to fill in where it would only be refused.
      expect(inputs(html)).toEqual([]);
      expect(html).not.toContain("<form");
      // Without the origin there is nothing to lead to, and the form is shown.
      const unknown = providers(language, { status: "unknown" }, <LocalSignIn />);
      expect(unknown).toContain('autoComplete="current-password"');
      expect(unknown).not.toContain(t.auth.local.elsewhere.body("127.0.0.1:11360"));
    },
  );

  it("opens the dialog over the same page at the other origin", () => {
    expect(withDialogOpen("/explore")).toBe("/explore?sign_in=open");
    expect(withDialogOpen("/search/tides?lang=ko")).toBe("/search/tides?lang=ko&sign_in=open");
  });
});

describe("what a refusal of the server stands for", () => {
  it("reads the code, and the time to wait from the answer", () => {
    const refused = new ApiError(401, "sign_in.refused", "The email or the password is wrong.");
    expect(problemOf(refused, "refused")).toEqual({ kind: "refused" });
    expect(problemOf(refused, "expired")).toEqual({ kind: "expired" });
    expect(problemOf(refused, "wrong")).toEqual({ kind: "wrong" });
    expect(
      problemOf(
        new ApiError(429, "request.limited", "Too many requests.", { retryAfterSeconds: 310 }),
        "refused",
      ),
    ).toEqual({ kind: "limited", minutes: 6 });
    expect(problemOf(new ApiError(429, "request.limited", "Too many."), "refused")).toEqual({
      kind: "limited",
      minutes: 1,
    });
    expect(problemOf(new ApiError(403, "account.disabled", "Disabled."), "refused")).toEqual({
      kind: "disabled",
    });
    expect(problemOf(new ApiError(503, "sign_in.busy", "Busy."), "refused")).toEqual({
      kind: "busy",
    });
    expect(problemOf(new ApiError(400, "password.length", "Length."), "expired")).toEqual({
      kind: "length",
    });
    expect(problemOf(new ApiError(400, "password.is_email", "Email."), "expired")).toEqual({
      kind: "email",
    });
    expect(problemOf(new ApiError(400, "password.unchanged", "Same."), "wrong")).toEqual({
      kind: "unchanged",
    });
    // Anything else is a sign-in that did not work, never a word of the server's.
    expect(problemOf(new ApiError(0, "network", "No answer."), "refused")).toEqual({
      kind: "failed",
    });
    expect(problemOf(new Error("boom"), "refused")).toEqual({ kind: "failed" });
    const t = messagesFor("en");
    expect(problemText(t, { kind: "wrong" })).toBe(t.account.password.wrong);
    expect(problemText(t, { kind: "failed" })).toBe(t.auth.local.problems.failed);
  });
});
