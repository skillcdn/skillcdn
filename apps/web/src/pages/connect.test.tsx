import type { RestConnectView } from "@skillcdn/core";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { resourceKeys } from "../api/keys.js";
import { App } from "../app.js";
import { countryName } from "../components/client-place.js";
import { messagesFor } from "../i18n/index.js";
import { LANGUAGES, type Language } from "../i18n/languages.js";
import { ConnectPage } from "./connect.js";

const CODE = "ABCD-EFGH";
const t = messagesFor("en");

const VIEW: RestConnectView = {
  code: CODE,
  agent: "A command on a laptop",
  address: "/gh/acme/private-skills",
  may: "read",
  createdAt: "2026-12-08T12:00:00.000Z",
  expiresAt: "2026-12-08T12:15:00.000Z",
  from: { address: "203.0.113.7", country: "KR", region: "Seoul", city: "Gangnam-gu" },
  command: { version: "0.7.0", platform: "Linux" },
  sameAddress: true,
  approved: false,
  user: {
    host: "gh",
    login: "alice",
    name: null,
    avatar: "https://avatars.example/alice.png",
    role: null,
  },
  visible: true,
  installUrl: null,
};

/** The page as it stands once the browser has what asks, in a language. */
function connectPage(view: RestConnectView, language: Language = "en"): string {
  return renderToString(
    <App
      initialLocation={{
        pathname: `/connect/${CODE}`,
        search: language === "en" ? "" : `?lang=${language}`,
      }}
      origin="https://skills.example"
      // The server knows nobody, so the page asks under the key of a person not known yet.
      initialData={{ [resourceKeys.connection(CODE, undefined)]: { ready: view } }}
      pages={{ connect: ConnectPage }}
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

/** What a person reads on the page: its text without its markup, as the characters they are. */
const text = (html: string): string =>
  html
    .replace(/<!--.*?-->/g, "")
    .replace(/<[^>]*>/g, " ")
    .replaceAll("&#x27;", "'")
    .replace(/\s+/g, " ");

describe("the page that connects a command", () => {
  it("takes the approving click only once the page has been in front of the person for a moment", () => {
    const html = connectPage(VIEW);
    expect(buttonOf(html, t.connectCommand.approve)).toContain("disabled");
    expect(buttonOf(html, t.connectCommand.deny)).toBeDefined();
    expect(buttonOf(html, t.connectCommand.deny)).not.toContain("disabled");
  });

  it.each(LANGUAGES)(
    "says when the request was made, where it came from and what sent it, in %s",
    (language) => {
      const k = messagesFor(language).connectCommand;
      const place = messagesFor(language).clientPlace;
      const read = text(connectPage(VIEW, language));
      expect(read).toContain(`${k.labels.asked} ${k.asked(VIEW.createdAt, VIEW.expiresAt)}`);
      expect(read).toContain(k.labels.from);
      expect(read).toContain(countryName("KR", language));
      expect(read).toContain("Gangnam-gu");
      expect(read).toContain(place.address("203.0.113.7"));
      expect(read).toContain(`${k.labels.program} skillcdn 0.7.0 · Linux`);
    },
  );

  it.each(LANGUAGES)(
    "is calm about a request from this browser's address, and careful about one from another, in %s",
    (language) => {
      const k = messagesFor(language).connectCommand;
      const same = text(connectPage(VIEW, language));
      expect(same).toContain(k.sameAddress);
      expect(same).not.toContain(k.otherAddress.title);

      const other = text(connectPage({ ...VIEW, sameAddress: false }, language));
      expect(other).toContain(k.otherAddress.title);
      expect(other).toContain(k.otherAddress.body);
      expect(other).not.toContain(k.sameAddress);
      // The warning is said, and the answer is still the person's to give.
      expect(
        buttonOf(connectPage({ ...VIEW, sameAddress: false }), t.connectCommand.deny),
      ).not.toContain("disabled");

      const unknown = text(connectPage({ ...VIEW, sameAddress: null }, language));
      expect(unknown).not.toContain(k.sameAddress);
      expect(unknown).not.toContain(k.otherAddress.title);
    },
  );

  it("leaves out what is not known of a request, and says nothing in its place", () => {
    const k = t.connectCommand;
    const read = text(
      connectPage({
        ...VIEW,
        from: { address: null, country: null, region: null, city: null },
        command: null,
        sameAddress: null,
      }),
    );
    expect(read).toContain(k.labels.asked);
    expect(read).not.toContain(`${k.labels.from} `);
    expect(read).not.toContain(k.labels.program);
    expect(read).not.toContain("null");
    expect(read).not.toContain("IP");
    // The address alone, where nothing in front names places; the command without its version.
    const bare = text(
      connectPage({
        ...VIEW,
        from: { address: "2001:db8::7", country: null, region: null, city: null },
        command: { version: null, platform: null },
      }),
    );
    expect(bare).toContain(`${k.labels.from} ${t.clientPlace.address("2001:db8::7")}`);
    expect(bare).toContain(`${k.labels.program} skillcdn `);
  });

  /** A request for packs of the server's own directory, seen by an account of the installation. */
  const LOCAL: RestConnectView = {
    ...VIEW,
    address: "/local/atlas/rivers",
    user: { host: "local", login: "dana@example.test", name: "Dana", avatar: "", role: "member" },
  };

  it.each(LANGUAGES)(
    "asks an account to approve what it is granted, to read or to publish, under a name and a lifetime, in %s",
    (language) => {
      const k = messagesFor(language).connectCommand;
      const html = connectPage(LOCAL, language);
      const read = text(html);
      expect(read).toContain(`${k.local.packs.one} local/atlas/rivers`);
      expect(read).toContain(`${k.local.may} ${k.local.read}`);
      expect(read).toContain(k.local.what.read);
      // The token is named and given a lifetime as for a repository, no end included (ADR-0181).
      expect(read).toContain(k.local.nameHint);
      expect(html).toContain('id="connect-name"');
      expect(html).toContain('id="connect-expires"');
      const never = messagesFor(language).account.tokens.form.never;
      expect(html).toContain(`<option value="never">${never}</option>`);
      expect(html).toMatch(/<option value="90" selected=""/);
      expect(html).not.toContain("<img");
      expect(buttonOf(html, k.approve)).toBeDefined();

      const publish = text(
        connectPage({ ...LOCAL, address: "/local/atlas", may: "publish" }, language),
      );
      expect(publish).toContain(`${k.local.packs.owner} local/atlas`);
      expect(publish).toContain(`${k.local.may} ${k.local.publish}`);
      expect(publish).toContain(k.local.what.publish);
      const every = text(connectPage({ ...LOCAL, address: "/local" }, language));
      expect(every).toContain(`${k.local.packs.every} local`);
    },
  );

  it.each(LANGUAGES)(
    "offers nothing to approve where what is asked is not granted, and says who decides, in %s",
    (language) => {
      const k = messagesFor(language).connectCommand;
      const html = connectPage({ ...LOCAL, may: "publish", visible: false }, language);
      expect(text(html)).toContain(k.local.notCovered.title);
      expect(text(html)).toContain(k.local.notCovered.body);
      expect(buttonOf(html, k.approve)).toBeUndefined();
      expect(buttonOf(html, k.refused.recheck)).toBeDefined();
      expect(buttonOf(html, k.deny)).toBeDefined();
      expect(text(html)).not.toContain(k.notVisible.title);
    },
  );

  it("says nothing of where the request came from to someone who has nothing to approve", () => {
    const k = t.connectCommand;
    const read = text(connectPage({ ...VIEW, visible: false, sameAddress: false }));
    expect(read).toContain(k.notVisible.title);
    expect(read).not.toContain(k.otherAddress.title);
    // What asks and from where is still shown: it is what the person looks at before saying no.
    expect(read).toContain(t.clientPlace.address("203.0.113.7"));
  });
});
