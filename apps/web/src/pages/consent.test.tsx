import type { RestAuthorization } from "@skillcdn/core";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { resourceKeys } from "../api/keys.js";
import { App } from "../app.js";
import { messagesFor } from "../i18n/index.js";
import { ConsentPage } from "./consent.js";

const REQUEST = "sealed";
const t = messagesFor("en");

/** The consent page as it stands once the browser has the request, for a person who signed in. */
function consentPage(client: RestAuthorization["client"], visible = true): string {
  const answer: RestAuthorization = {
    client,
    address: "/gh/acme/private-skills",
    scope: ["read"],
    user: { host: "gh", login: "alice", name: null, avatar: "https://avatars.example/alice.png" },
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

/** The opening tag of the button that says `label`, as the page was rendered. */
function buttonOf(html: string, label: string): string | undefined {
  return html
    .split("<button")
    .slice(1)
    .find((part) => part.slice(0, part.indexOf("</button>")).includes(`>${label}`))
    ?.split(">")[0];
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
});
