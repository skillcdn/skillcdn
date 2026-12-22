import { loginPath, type RestAuthorization } from "@skillcdn/core";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buttonOf } from "../../testing/document.js";
import { type Around, markupOf } from "../../testing/page.js";
import { signedOut } from "../../testing/people.js";
import { resourceKeys } from "../api/keys.js";
import { App } from "../app.js";
import { messagesFor } from "../i18n/index.js";
import { PATHS } from "../router.js";
import { ConsentPage } from "./consent.js";

const REQUEST = "sealed";
const t = messagesFor("en");

/** The consent page as it stands once the browser has the request, for a person who signed in. */
function consentPage(
  client: RestAuthorization["client"],
  visible: boolean | null = true,
  scope: readonly string[] = ["read"],
): string {
  const answer: RestAuthorization = {
    client,
    address: "/gh/acme/private-skills",
    scope: [...scope],
    user: {
      host: "gh",
      login: "alice",
      name: null,
      avatar: "https://avatars.example/alice.png",
      role: null,
    },
    visible,
    installUrl: null,
  };
  return renderToString(
    <App
      initialLocation={{ pathname: "/oauth/consent", search: `?request=${REQUEST}` }}
      origin="https://skills.example"
      // The server knows nobody, so the page asks under the key of a person not known yet.
      initialData={{ [resourceKeys.authorization(REQUEST, "?")]: { ready: answer } }}
      pages={{ consent: ConsentPage }}
    />,
  );
}

/** The text of the link the page shows, as a person reads it. */
function shownLink(html: string): string | undefined {
  const code = /<code[^>]*data-redirect-link[^>]*>([^<]*)<\/code>/.exec(html)?.[1];
  return code?.replaceAll("&amp;", "&");
}

describe("the consent page", () => {
  it("shows a link of an app's own whole, beside the scheme that names the app", () => {
    for (const visible of [true, false]) {
      const html = consentPage(
        {
          name: "Example Editor",
          uri: null,
          redirectHost: "somebrowser:",
          redirectUri: "somebrowser:https://elsewhere.example/callback?x=1&y=2",
          loopback: true,
        },
        visible,
      );
      // Who receives the answer is the app that answers to the scheme; where it goes with the
      // link is read from the link itself.
      expect(html).toContain("somebrowser:");
      expect(shownLink(html)).toBe("somebrowser:https://elsewhere.example/callback?x=1&y=2");
    }
  });

  it("keeps the beginning and the end of a long link, and says what was left out", () => {
    const uri = `com.example.app://callback/${"a".repeat(400)}/end?state=yes`;
    const html = consentPage({
      name: "Example Editor",
      uri: null,
      redirectHost: "com.example.app:",
      redirectUri: uri,
      loopback: true,
    });
    const shown = shownLink(html) ?? "";
    expect(shown.length).toBeLessThan(160);
    expect(shown.startsWith("com.example.app://callback/aaa")).toBe(true);
    expect(shown.endsWith("/end?state=yes")).toBe(true);
    expect(shown).toContain("…");
    // The whole of it is there for whoever points at it.
    expect(html).toContain(`title="${uri}"`);
  });

  it("names a web address by its host alone", () => {
    const html = consentPage({
      name: "Example Agent",
      uri: "https://agent.example",
      redirectHost: "agent.example",
      loopback: false,
    });
    expect(html).toContain(t.authorize.returns("agent.example"));
    expect(shownLink(html)).toBeUndefined();
  });

  it("says that the app's name and its page are both the app's own word", () => {
    const named = { name: "Example Agent", redirectHost: "agent.example", loopback: false };
    const withPage = consentPage({ ...named, uri: "https://agent.example/about" });
    expect(withPage).toContain("https://agent.example/about");
    expect(withPage).toContain(t.authorize.selfDescribed);
    expect(withPage).not.toContain(t.authorize.selfNamed);
    // Without a page there is only the name to speak of.
    const nameOnly = consentPage({ ...named, uri: null });
    expect(nameOnly).toContain(t.authorize.selfNamed);
    expect(nameOnly).not.toContain(t.authorize.selfDescribed);
  });

  it("takes the allowing click only once the page has been in front of the person for a moment", () => {
    // A page that opened this one under a person's pointer could otherwise have the second
    // click of a double-click land on the answer. The server renders it waiting.
    const html = consentPage({
      name: "Example Agent",
      uri: null,
      redirectHost: "agent.example",
      loopback: false,
    });
    expect(buttonOf(html, t.authorize.allow)).toContain("disabled");
    expect(buttonOf(html, t.authorize.deny)).toBeDefined();
    expect(buttonOf(html, t.authorize.deny)).not.toContain("disabled");
  });
  it("asks to set auto-connect up when the app asks for express setup, and says what it replaces", () => {
    const client = {
      name: "Example Assistant",
      uri: "https://assistant.example",
      redirectHost: "assistant.example",
      loopback: false,
    };
    const html = consentPage(client, true, ["ema_issuer:manage"]);
    expect(html).toContain(t.authorize.setup.title("Example Assistant"));
    expect(html).toContain(t.authorize.setup.replaces);
    expect(html).not.toContain(t.authorize.what);
    // An ordinary request reads as it always has.
    const ordinary = consentPage(client);
    expect(ordinary).toContain(t.authorize.what);
    expect(ordinary).not.toContain(t.authorize.setup.replaces);
  });

  it("tells the browser, and not the app, that a scope was refused", () => {
    const html = renderToString(
      <App
        initialLocation={{ pathname: "/oauth/consent", search: "?error=invalid_scope" }}
        origin="https://skills.example"
        pages={{ consent: ConsentPage }}
      />,
    );
    expect(html).toContain(t.authorize.errors.invalid_request.title);
    expect(html).toContain("<code>invalid_scope</code>");
  });
});

describe("who the consent page has a question for", () => {
  const AGENT = {
    name: "Example Agent",
    uri: null,
    redirectHost: "agent.example",
    loopback: false,
  };

  /** The page at a query of its own, for whoever `around` says is there. */
  const pageAt = (search: string, around: Around = {}): string =>
    markupOf(<ConsentPage origin="https://skills.example" />, {
      location: { pathname: PATHS.consent, search },
      ...around,
    });

  // Only an address its person can open is allowed, and nothing is allowed on no answer of the
  // git host either (docs/specs/permissions.md): the server refuses the approval, and the page
  // offers none.
  it.each([
    { where: "the account cannot open the address", visible: false, words: "notVisible" },
    { where: "the git host could not be asked", visible: null, words: "unknown" },
  ] as const)("offers nothing to allow where $where", ({ visible, words }) => {
    const html = consentPage(AGENT, visible);
    expect(html).toContain(t.authorize[words].title);
    expect(html).not.toContain(t.authorize.what);
    expect(buttonOf(html, t.authorize.allow)).toBeUndefined();
    // What is left is to look again, or to go back to the app with a no.
    expect(buttonOf(html, t.authorize.refused.recheck)).toBeDefined();
    expect(buttonOf(html, t.authorize.refused.back)).toBeDefined();
  });

  it.each([
    { length: "short", request: REQUEST, back: `${PATHS.consent}?request=${REQUEST}` },
    // Longer than a sign-in carries: the request waits in the tab, and the way back says so.
    { length: "long", request: "a".repeat(1500), back: `${PATHS.consent}?resume=1` },
  ])("asks nobody signed in to sign in and come back to a $length request", ({ request, back }) => {
    const answer: RestAuthorization = {
      client: AGENT,
      address: "/gh/acme/private-skills",
      scope: ["read"],
      user: null,
      visible: null,
      installUrl: null,
    };
    const html = pageAt(`?request=${request}`, {
      session: signedOut("host"),
      legal: {},
      data: { [resourceKeys.authorization(request, undefined)]: { ready: answer } },
    });
    expect(html).toContain(t.authorize.signIn.title("Example Agent"));
    expect(html).toContain(`href="${loginPath(back)}"`);
    expect(buttonOf(html, t.authorize.allow)).toBeUndefined();
  });

  it.each([
    ["?error=invalid_client", "invalid_client"],
    ["?error=invalid_redirect_uri", "invalid_redirect_uri"],
    ["", "missing"],
    // A word the server never sends is somebody else's, and is not put before the person.
    ["?error=call+this+number", "missing"],
  ] as const)("says in words of its own what is wrong with a request at %j", (search, problem) => {
    const html = pageAt(search);
    expect(html).toContain(t.authorize.errors[problem].title);
    expect(html).not.toContain("call this number");
  });

  it("tells a request that has expired from a server that did not answer", () => {
    const failed = (status: number, code: string) =>
      pageAt(`?request=${REQUEST}`, {
        data: {
          [resourceKeys.authorization(REQUEST, "?")]: { error: { status, code, message: "No." } },
        },
      });
    const expired = t.authorize.errors.expired.title;
    expect(failed(400, "oauth.invalid_request")).toContain(expired);
    const unavailable = failed(503, "mount.unavailable");
    expect(unavailable).not.toContain(expired);
    expect(buttonOf(unavailable, t.common.retry)).toBeDefined();
  });
});
