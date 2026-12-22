import type {
  RestAccountTokens,
  RestAutoConnects,
  RestGrants,
  RestMyRepositories,
  RestRepoTokens,
  RestSessions,
} from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { buttonOf, count } from "../../testing/document.js";
import { type Around, markupOf } from "../../testing/page.js";
import { ACCOUNT, GIT_HOST_USER, signedIn, signedOut } from "../../testing/people.js";
import { resourceKeys } from "../api/keys.js";
import { countryName, placeText, samePlace } from "../components/client-place.js";
import { dateText, whenText } from "../components/when.js";
import { messagesFor } from "../i18n/index.js";
import { LANGUAGES, type Language } from "../i18n/languages.js";
import { type AccountSection, PATHS } from "../router.js";
import { AccountPage } from "./account.js";

/** A section of the account pages, for whoever `around` says is signed in. */
const accountPage = (section: AccountSection, around: Around): string =>
  markupOf(<AccountPage origin="https://skills.example" section={section} />, {
    location: { pathname: `${PATHS.account}/${section}` },
    ...around,
  });

const SEOUL = { address: "203.0.113.7", country: "KR", region: "Seoul", city: "Gangnam-gu" };
const TOKYO = { address: "192.0.2.44", country: "JP", region: "Tokyo", city: "Shibuya" };
const NOWHERE = { address: null, country: null, region: null, city: null };

type Live = RestSessions["items"][number];
type Past = RestSessions["past"][number];

const DESK: Live = {
  id: "a1111111-1111-4111-8111-111111111111",
  current: true,
  createdAt: "2026-12-10T01:00:00.000Z",
  lastSeenAt: "2026-12-13T08:48:00.000Z",
  expiresAt: "2027-01-12T08:48:00.000Z",
  device: "desktop",
  browser: "Chrome",
  browserVersion: "131",
  platform: "Windows",
  platformVersion: null,
  model: null,
  signedInWith: "gh",
  signedInFrom: SEOUL,
  lastSeenFrom: SEOUL,
};
const PHONE: Live = {
  ...DESK,
  id: "a2222222-2222-4222-8222-222222222222",
  current: false,
  device: "phone",
  browser: "Safari",
  browserVersion: "17",
  platform: "iOS",
  platformVersion: "17.5",
  lastSeenFrom: TOKYO,
};
const TABLET: Live = {
  ...DESK,
  id: "a3333333-3333-4333-8333-333333333333",
  current: false,
  device: "tablet",
  browser: "Samsung Internet",
  browserVersion: "23",
  platform: "Android",
  platformVersion: "13",
  model: "SM-X906C",
};
const UNKNOWN: Live = {
  ...DESK,
  id: "a4444444-4444-4444-8444-444444444444",
  current: false,
  device: null,
  browser: null,
  browserVersion: null,
  platform: null,
  platformVersion: null,
  signedInWith: null,
  signedInFrom: NOWHERE,
  lastSeenFrom: NOWHERE,
};
const pastOf = (endedBy: Past["endedBy"], id: string): Past => {
  const { current: _current, expiresAt: _expiresAt, ...facts } = DESK;
  return { ...facts, id, browser: "Firefox", endedAt: "2026-12-07T03:00:00.000Z", endedBy };
};

/** The sessions section as it stands once the browser has the list, for a person of the host. */
const sessionsPage = (language: Language, sessions: RestSessions): string =>
  accountPage("sessions", {
    language,
    session: signedIn(GIT_HOST_USER),
    data: { [resourceKeys.mySessions(GIT_HOST_USER.login)]: { ready: sessions } },
  });

/** The rows of the lists of sessions, each as the page rendered it. */
const rowsOf = (html: string): string[] =>
  html
    .split("<li")
    .slice(1)
    .filter((part) => part.includes("<svg"))
    .map((part) => part.slice(0, part.indexOf("</li>")));

const text = (html: string): string => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

/** A moment as the pages say it within a phrase, reckoned from now as the page is. */
const said = (language: Language, iso: string): string =>
  whenText(messagesFor(language), language, iso, new Date(), true);
const saidDay = (language: Language, iso: string): string =>
  dateText(messagesFor(language), language, iso, new Date(), true);

describe("the sessions of an account", () => {
  it.each(LANGUAGES)(
    "lists the browsers signed in, this one marked and the others with their way out, in %s",
    (language) => {
      const t = messagesFor(language);
      const s = t.account.sessions;
      const html = sessionsPage(language, {
        items: [DESK, PHONE, TABLET, UNKNOWN],
        past: [],
        idleDays: 30,
        historyDays: 90,
      });
      expect(html).toContain(t.account.sections.sessions);
      expect(html).toContain(s.lead(30));
      expect(html).toContain(s.endOthers);
      const [desk, phone, tablet, unknown] = rowsOf(html);
      // This browser: named, marked, in use now, and with no button to end it here.
      expect(desk).toContain("Chrome 131 · Windows");
      expect(desk).toContain(s.current);
      expect(desk).toContain(s.activeNow);
      expect(desk).toContain(s.devices.desktop);
      expect(desk).not.toContain("<button");
      expect(text(desk ?? "")).toContain(
        `${placeText(SEOUL, language, t.clientPlace.where)} ${t.clientPlace.address("203.0.113.7")}`,
      );
      expect(desk).toContain(countryName("KR", language));
      expect(desk).toContain(s.signedInWith(said(language, DESK.createdAt), "GitHub"));
      // The whole moment is on the element, for whatever reads the page.
      expect(desk).toMatch(new RegExp(`<time [^>]*datetime="${DESK.createdAt}"`, "i"));
      // Seen where it signed in: the place is said once.
      expect(desk?.split("203.0.113.7")).toHaveLength(2);

      // Another browser, seen elsewhere since it signed in: both places, and the way to end it.
      expect(phone).toContain("Safari 17 · iOS 17.5");
      expect(phone).not.toContain(s.current);
      expect(phone).toContain(s.devices.phone);
      expect(phone).toContain(s.lastActive(said(language, PHONE.lastSeenAt)));
      expect(phone).toContain(countryName("JP", language));
      expect(phone).toContain(t.clientPlace.address("192.0.2.44"));
      expect(phone).toContain(
        s.signedInFrom(placeText(SEOUL, language, t.clientPlace.where) ?? ""),
      );
      expect(phone).toContain(t.clientPlace.address("203.0.113.7"));
      expect(phone).toContain(`aria-label="${s.endLabel("Safari 17 · iOS 17.5")}"`);
      expect(phone).toContain(`>${s.end}</button>`);

      expect(tablet).toContain("Samsung Internet 23 · Android 13 · SM-X906C");
      expect(tablet).toContain(s.devices.tablet);

      // A browser that said nothing of itself: named as unknown, and nothing made up about it.
      expect(unknown).toContain(s.unknownBrowser);
      expect(unknown).toContain(s.devices.unknown);
      expect(unknown).toContain(s.signedIn(said(language, UNKNOWN.createdAt)));
      expect(text(unknown ?? "")).not.toContain("IP");
      expect(text(unknown ?? "")).not.toContain("GitHub");
      expect(text(unknown ?? "")).not.toContain("null");
    },
  );

  it("offers to end the others only when there are others", () => {
    const s = messagesFor("en").account.sessions;
    const html = sessionsPage("en", { items: [DESK], past: [], idleDays: 14, historyDays: 90 });
    expect(html).toContain(s.lead(14));
    expect(html).not.toContain(s.endOthers);
    expect(html).not.toContain("<button");
  });

  it.each(LANGUAGES)("says when and how each past sign-in ended, in %s", (language) => {
    const s = messagesFor(language).account.sessions;
    const html = sessionsPage(language, {
      items: [DESK],
      past: [
        pastOf("sign_out", "b1111111-1111-4111-8111-111111111111"),
        pastOf("ended", "b2222222-2222-4222-8222-222222222222"),
        pastOf("expired", "b3333333-3333-4333-8333-333333333333"),
        pastOf("access", "b4444444-4444-4444-8444-444444444444"),
      ],
      idleDays: 30,
      historyDays: 90,
    });
    expect(html).toContain(s.past.title);
    expect(html).toContain(s.past.kept(90));
    const past = rowsOf(html).slice(1);
    expect(past).toHaveLength(4);
    const ended = said(language, "2026-12-07T03:00:00.000Z");
    expect(past[0]).toContain(s.past.endedBy.sign_out(ended, 30));
    expect(past[1]).toContain(s.past.endedBy.ended(ended, 30));
    expect(past[2]).toContain(s.past.endedBy.expired(ended, 30));
    expect(past[3]).toContain(s.past.endedBy.access(ended, 30));
    for (const row of past) {
      expect(row).toContain("Firefox 131 · Windows");
      // Nothing is left to do with a session that ended.
      expect(row).not.toContain("<button");
      expect(row).not.toContain(s.current);
    }
  });

  it("says nothing of past sign-ins where none is kept, and that there are none yet where they are", () => {
    const s = messagesFor("en").account.sessions;
    const none = sessionsPage("en", { items: [DESK], past: [], idleDays: 30, historyDays: 0 });
    expect(none).not.toContain(s.past.title);
    expect(none).not.toContain(s.past.none);
    const yet = sessionsPage("en", { items: [DESK], past: [], idleDays: 30, historyDays: 90 });
    expect(yet).toContain(s.past.title);
    expect(yet).toContain(s.past.none);
    expect(yet).toContain(s.past.kept(90));
  });
});

/**
 * A section of the account pages as an account of the installation finds it: a deployment
 * without a git host, whose packs a token reads unless `features` says otherwise.
 */
const localPage = (
  language: Language,
  section: AccountSection,
  { features, ...around }: Omit<Around, "language"> = {},
): string =>
  accountPage(section, {
    language,
    session: signedIn(ACCOUNT),
    features: { gitHost: false, packs: "token", ...features },
    ...around,
  });

describe("the account of an installation's own", () => {
  it.each(LANGUAGES)(
    "shows its email, name and role, and the way to change its password, in %s",
    (language) => {
      const t = messagesFor(language);
      const l = t.account.overview.local;
      const html = localPage(language, "overview");
      expect(html).toContain(l.lead);
      expect(html).toContain(`>${l.email}</dt>`);
      expect(html).toContain("<code>dana@example.test</code>");
      expect(html).toContain(`>${l.name}</dt>`);
      expect(html).toContain(">Dana</dd>");
      expect(html).toContain(`>${l.role}</dt>`);
      expect(html).toContain(l.roles.member);
      expect(html).toContain(l.roleBody.member);
      // The password, changed with the current one, in a form a password manager understands.
      expect(html).toContain(t.account.password.title);
      expect(html).toContain(t.account.password.lead);
      const fields = html.match(/<input[^>]*>/g) ?? [];
      expect(fields[0]).toContain('autoComplete="username"');
      expect(fields[0]).toContain('value="dana@example.test"');
      expect(fields[0]).toContain("hidden");
      expect(fields[1]).toContain('autoComplete="current-password"');
      expect(fields[2]).toContain('autoComplete="new-password"');
      expect(fields[3]).toContain('autoComplete="new-password"');
      expect(html).toContain(t.account.password.submit);
      // Only what such an account has: no profile at a git host, no repositories or apps, and
      // the tokens of its agents rather than a person's.
      expect(html).toContain(`href="${PATHS.account}/sessions"`);
      expect(html).toContain(`href="${PATHS.account}/tokens"`);
      expect(html).toContain(t.account.localTokens.section);
      expect(html).not.toContain(t.account.overview.tokensBody);
      for (const section of ["repositories", "apps", "auto-connect"]) {
        expect(html, section).not.toContain(`href="${PATHS.account}/${section}"`);
      }
      expect(html).not.toContain(t.account.overview.lead);
      expect(html).not.toContain(t.account.overview.profileAction);
      expect(html).not.toContain("<img");
    },
  );

  it("says an administrator reads every pack, and says nothing of reading where everyone reads", () => {
    const l = messagesFor("en").account.overview.local;
    const admin = localPage("en", "overview", {
      session: signedIn({ ...ACCOUNT, name: null, role: "admin" }),
    });
    expect(admin).toContain(l.roles.admin);
    expect(admin).toContain(l.roleBody.admin);
    expect(admin).toContain(`>${l.noName}</dd>`);
    const everyone = localPage("en", "overview", { features: { packs: "public" } });
    expect(everyone).toContain(l.roles.member);
    expect(everyone).not.toContain(l.roleBody.member);
  });

  it("has no section of what stands on a git host, and no tokens where the server holds no packs", () => {
    const t = messagesFor("en");
    for (const section of ["repositories", "apps", "auto-connect"] as const) {
      const html = localPage("en", section);
      expect(html, section).toContain(t.notFound.title);
      expect(html, section).not.toContain(t.account.sections[section]);
    }
    const none = { features: { packs: "none" } } as const;
    expect(localPage("en", "tokens", none)).toContain(t.notFound.title);
    expect(localPage("en", "overview", none)).not.toContain(`href="${PATHS.account}/tokens"`);
  });

  /** The tokens section of an account of the installation, once the browser has the list. */
  const tokensPage = (
    language: Language,
    tokens: Partial<RestAccountTokens>,
    features: Around["features"] = {},
  ): string =>
    localPage(language, "tokens", {
      features,
      data: {
        [resourceKeys.myPackTokens(ACCOUNT.login)]: {
          ready: { items: [], limit: 50, grants: [], publishing: true, ...tokens },
        },
      },
    });
  const READ_ATLAS = { address: "/local/atlas", may: "read" } as const;

  const TOKEN = {
    id: "b1111111-1111-4111-8111-111111111111",
    address: "/local/atlas/rivers",
    may: "publish" as const,
    label: "rivers agent",
    createdAt: "2026-12-10T01:00:00.000Z",
    expiresAt: "2027-03-10T01:00:00.000Z",
    lastUsedAt: null,
  };

  it.each(LANGUAGES)(
    "offers the tokens of its agents within what it is granted, in %s",
    (language) => {
      const t = messagesFor(language);
      const k = t.account.localTokens;
      const empty = text(tokensPage(language, { grants: [READ_ATLAS] }));
      expect(empty).toContain(k.section);
      expect(empty).toContain(k.lead);
      expect(empty).toContain("skillcdn login --url https://skills.example local/atlas");
      // Publishing is offered only where a grant allows it.
      expect(empty).not.toContain("--publish");
      expect(empty).not.toContain(k.form.publish);
      expect(empty).toContain(k.form.title);
      // A token may have no end, which the grants still bound (ADR-0181).
      expect(empty).toContain(t.account.tokens.form.never);
      expect(empty).toContain(k.none.title);
      // What to tell an agent comes first, as the console says it, then the commands by hand.
      expect(empty).toContain(k.connect.body);
      expect(empty).toContain(k.connect.rest);
      expect(empty).toContain(
        "npm install -g @skillcdn/cli skillcdn login --url https://skills.example local/atlas",
      );
      expect(empty).toContain(k.connect.byHand);
      expect(empty).not.toContain(t.account.tokens.lead);
      // A deployment whose people do not reach the registry names its own line (ADR-0191),
      // which the message for the agent and the commands by hand both say.
      const own = text(
        tokensPage(
          language,
          { grants: [READ_ATLAS] },
          { cliInstall: "npm install -g //files/tools/skillcdn-cli.tgz" },
        ),
      );
      expect(own).not.toContain("npm install -g @skillcdn/cli");
      expect(
        own.split(
          "npm install -g //files/tools/skillcdn-cli.tgz skillcdn login --url https://skills.example local/atlas",
        ).length - 1,
      ).toBe(2);

      const reader = {
        ...TOKEN,
        id: "b2222222-2222-4222-8222-222222222222",
        may: "read" as const,
        label: "atlas reader",
      };
      const held = tokensPage(language, {
        items: [TOKEN, reader],
        grants: [{ address: "/local/atlas", may: "publish" }],
      });
      expect(text(held)).toContain(
        "skillcdn login --url https://skills.example local/atlas --publish",
      );
      expect(held).toContain(k.form.publish);
      expect(text(held)).toContain(TOKEN.label);
      // Every token says what it may do: publishing in the caution tone, reading quietly.
      expect(text(held)).toContain(`${TOKEN.label} ${k.publishes}`);
      expect(text(held)).toContain(`${reader.label} ${k.reads}`);
      expect(held).toContain(t.account.tokens.madeAt(saidDay(language, TOKEN.createdAt)));
      expect(held).toContain(t.account.tokens.expiresAt(saidDay(language, TOKEN.expiresAt)));
      expect(held).toContain(k.endLabel(TOKEN.label, "atlas/rivers"));
      expect(held).not.toContain(k.none.title);

      // To publish, the command asks for what a grant that publishes covers.
      const mixed = text(
        tokensPage(language, {
          grants: [
            { address: "/local/atlas/manual", may: "read" },
            { address: "/local/harbour", may: "publish" },
          ],
        }),
      );
      expect(mixed).toContain("skillcdn login --url https://skills.example local/atlas/manual");
      expect(mixed).toContain(
        "skillcdn login --url https://skills.example local/harbour --publish",
      );
      expect(mixed).not.toContain("local/atlas/manual --publish");
    },
  );

  it.each(LANGUAGES)("says who decides where nothing is granted, in %s", (language) => {
    const k = messagesFor(language).account.localTokens;
    const html = text(tokensPage(language, { grants: [], publishing: false }));
    expect(html).toContain(k.noGrants.title);
    expect(html).toContain(k.noGrants.body);
    expect(html).not.toContain(k.form.title);
    const unavailable = text(
      localPage(language, "tokens", {
        data: {
          [resourceKeys.myPackTokens(ACCOUNT.login)]: {
            error: { status: 404, code: "not_found", message: "Nothing here." },
          },
        },
      }),
    );
    expect(unavailable).toContain(k.unavailable.title);
    expect(unavailable).not.toContain(k.form.title);
  });

  it.each(LANGUAGES)(
    "says that a session signed in with an email and a password, in %s",
    (language) => {
      const s = messagesFor(language).account.sessions;
      const html = localPage(language, "sessions", {
        data: {
          [resourceKeys.mySessions(ACCOUNT.login)]: {
            ready: {
              items: [{ ...DESK, signedInWith: "local" }],
              past: [],
              idleDays: 30,
              historyDays: 90,
            },
          },
        },
      });
      expect(html).toContain(s.signedInWith(said(language, DESK.createdAt), s.hosts.local));
      expect(html).not.toContain("GitHub");
    },
  );
});

describe("what a person of a git host lets apps and agents read", () => {
  const t = messagesFor("en");
  const { login } = GIT_HOST_USER;

  /** A section for a person of the git host, once the browser has what `data` answers. */
  const hostPage = (section: AccountSection, data: Around["data"] = {}, search = ""): string =>
    accountPage(section, {
      session: signedIn(GIT_HOST_USER),
      location: { pathname: `${PATHS.account}/${section}`, search },
      data,
    });

  const repository = (name: string, visibility: "public" | "private") => ({
    address: `/gh/acme/${name}`,
    owner: "acme",
    name,
    description: null,
    visibility,
  });
  /** The app is installed on two private repositories of an account, and on one everyone reads. */
  const MINE: RestMyRepositories = {
    installUrl: null,
    truncated: false,
    installations: [
      {
        account: { login: "acme", kind: "organization", avatar: "" },
        manageUrl: null,
        selection: "selected",
        repositories: [
          repository("notes", "private"),
          repository("website", "public"),
          repository("plans", "private"),
        ],
        truncated: false,
      },
    ],
  };
  const mine = { [resourceKeys.myRepositories(login)]: { ready: MINE } };
  const FACTS = {
    address: "/gh/acme/notes",
    createdAt: "2026-12-10T01:00:00.000Z",
    lastUsedAt: null,
  };

  /** The repositories a form offers, in its order. */
  const offered = (html: string): string[] =>
    [...html.matchAll(/<option value="(\/[^"]*)"/g)].map((match) => match[1] ?? "");

  it("lists each app with what it reads, its page as its own word, and the way to take it back", () => {
    const grants: RestGrants = {
      items: [
        { ...FACTS, id: "c1", client: { name: "Example Agent", uri: "https://agent.example/me" } },
        { ...FACTS, id: "c2", client: { name: "Example Editor", uri: null } },
      ],
    };
    const html = hostPage("apps", { [resourceKeys.myGrants(login)]: { ready: grants } });
    for (const name of ["Example Agent", "Example Editor"]) {
      expect(html).toContain(`<strong>${name}</strong>`);
      expect(html).toContain(`aria-label="${t.account.apps.removeLabel(name, FACTS.address)}"`);
    }
    expect(count(html, `href="${FACTS.address}"`)).toBe(2);
    // Anyone can register an app: the page it names is read, and never a link to follow.
    expect(html).toContain(">https://agent.example/me<");
    expect(html).not.toContain('href="https://agent.example');
  });

  it("offers a token for the private repositories, the one the page was opened for first", () => {
    const tokens = { [resourceKeys.myTokens(login)]: { ready: { items: [], limit: 50 } } };
    const page = (search: string) => hostPage("tokens", { ...mine, ...tokens }, search);
    expect(offered(page(""))).toEqual(["/gh/acme/notes", "/gh/acme/plans"]);
    for (const wanted of ["/gh/acme/plans", "/gh/acme/drafts"]) {
      const html = page(`?repository=${encodeURIComponent(wanted)}`);
      expect(offered(html)[0]).toBe(wanted);
      expect(new Set(offered(html))).toEqual(new Set([wanted, "/gh/acme/notes", "/gh/acme/plans"]));
    }
  });

  it.each([
    "/gh/acme/drafts@main",
    "/gh/acme/drafts/docs",
    "/gh/acme/drafts@$(id)",
    "https://elsewhere.example/gh/acme/drafts",
    "drafts",
  ])("takes nothing but the address of a repository from the page's URL, not %j", (wanted) => {
    const html = hostPage("tokens", mine, `?repository=${encodeURIComponent(wanted)}`);
    expect(offered(html)).toEqual(["/gh/acme/notes", "/gh/acme/plans"]);
    // The lines to hand to an agent name the repository too, and would be run as they stand.
    expect(html).toContain("gh/acme/notes</code>");
    expect(html).not.toContain("drafts");
  });

  it("says of each token whether it ends, and how to end it", () => {
    const token = { ...FACTS, id: "d1", label: "nightly", expiresAt: "2027-03-10T01:00:00.000Z" };
    const tokens: RestRepoTokens = {
      items: [token, { ...token, id: "d2", label: "server", expiresAt: null }],
      limit: 50,
    };
    const html = hostPage("tokens", { ...mine, [resourceKeys.myTokens(login)]: { ready: tokens } });
    const k = t.account.tokens;
    const rows = html.split("<li").filter((row) => row.includes(k.neverUsed));
    expect(rows).toHaveLength(2);
    expect(text(rows[0] ?? "")).toContain(k.expiresAt(saidDay("en", token.expiresAt)));
    expect(rows[0]).not.toContain(k.noEnd);
    expect(rows[1]).toContain(k.noEnd);
    for (const label of ["nightly", "server"]) {
      expect(html).toContain(`aria-label="${k.removeLabel(label, "acme/notes")}"`);
    }
  });

  it("offers auto-connect for a private repository not allowed yet, and an issuer up to the limit", () => {
    const issuer = (id: string) => ({
      id,
      issuer: `https://${id}.example`,
      tenant: null,
      createdAt: FACTS.createdAt,
    });
    const grant = { ...FACTS, id: "e1", tenant: "f1", enabled: true, issuers: [issuer("first")] };
    const page = (items: RestAutoConnects["items"]) =>
      hostPage("auto-connect", {
        ...mine,
        [resourceKeys.myAutoConnect(login)]: { ready: { items, limit: 20, issuerLimit: 2 } },
      });
    const c = t.account.autoConnect;
    expect(offered(page([]))).toEqual(["/gh/acme/notes", "/gh/acme/plans"]);
    const one = page([grant]);
    expect(offered(one)).toEqual(["/gh/acme/plans"]);
    expect(one).toContain(c.turnOffLabel("acme/notes"));
    expect(one).toContain(c.removeIssuerLabel("https://first.example"));
    expect(buttonOf(one, c.addIssuer)).toBeDefined();
    const full = page([{ ...grant, enabled: false, issuers: [issuer("first"), issuer("second")] }]);
    expect(buttonOf(full, c.addIssuer)).toBeUndefined();
    // Turned off it says so, and what turning it on takes.
    expect(full).toContain(`>${c.off}<`);
    expect(full).toContain(c.turnOnLabel("acme/notes"));
    expect(full).toContain(c.turnOnHint);
  });

  it.each([
    ["repositories", resourceKeys.myRepositories(login), t.account.repositories.none.title],
    ["apps", resourceKeys.myGrants(login), t.account.apps.none.title],
    ["sessions", resourceKeys.mySessions(login), t.account.sessions.endOthers],
    ["tokens", resourceKeys.myTokens(login), t.account.tokens.none.title],
    ["auto-connect", resourceKeys.myAutoConnect(login), t.account.autoConnect.none.title],
  ] as const)(
    "says that the server did not answer for the %s, not that there are none",
    (section, key, none) => {
      const html = hostPage(section, {
        ...mine,
        [key]: { error: { status: 503, code: "server.unavailable", message: "Not now." } },
      });
      expect(html).toContain(t.errors.generic);
      expect(buttonOf(html, t.common.retry)).toBeDefined();
      expect(html).not.toContain(none);
    },
  );

  it("shows someone signed out nothing of an account, and is no page where nobody signs in", () => {
    const grants = { [resourceKeys.myGrants(login)]: { ready: { items: [] } } };
    const signedOutPage = accountPage("apps", { session: signedOut("host"), data: grants });
    expect(signedOutPage).toContain(t.auth.accountSignedOut);
    expect(signedOutPage).not.toContain(t.account.apps.lead);
    const nobody = accountPage("apps", { session: { status: "disabled" }, data: grants });
    expect(nobody).toContain(t.notFound.title);
    expect(nobody).not.toContain(t.account.title);
  });
});

describe("where a client was, as words", () => {
  const join = messagesFor("en").clientPlace.where;

  it("names the city, the region and the country that are known, and nothing for none", () => {
    expect(placeText(SEOUL, "en", join)).toBe(`Gangnam-gu, Seoul, ${countryName("KR", "en")}`);
    expect(placeText({ ...NOWHERE, country: "KR" }, "en", join)).toBe(countryName("KR", "en"));
    expect(placeText({ ...NOWHERE, city: "Seoul" }, "en", join)).toBe("Seoul");
    // A region that repeats the city is said once.
    expect(placeText({ ...NOWHERE, city: "Seoul", region: "Seoul" }, "en", join)).toBe("Seoul");
    expect(placeText(NOWHERE, "en", join)).toBeUndefined();
    expect(placeText({ ...NOWHERE, address: "203.0.113.7" }, "en", join)).toBeUndefined();
    // From the largest to the smallest in Korean.
    expect(placeText(SEOUL, "ko", messagesFor("ko").clientPlace.where)).toBe(
      `${countryName("KR", "ko")} Seoul Gangnam-gu`,
    );
  });

  it("names a country by its code where no name is known, and a subdivision by its country", () => {
    expect(countryName("US-CA", "en")).toBe(countryName("US", "en"));
    expect(countryName("US", "en")).not.toBe("US");
    expect(countryName("!!", "en")).toBe("!!");
    expect(countryName("", "en")).toBe("");
  });

  it("tells a place from another by everything said of each", () => {
    expect(samePlace(SEOUL, { ...SEOUL })).toBe(true);
    expect(samePlace(SEOUL, { ...SEOUL, address: "203.0.113.8" })).toBe(false);
    expect(samePlace(SEOUL, TOKYO)).toBe(false);
    expect(samePlace(NOWHERE, NOWHERE)).toBe(true);
  });
});
