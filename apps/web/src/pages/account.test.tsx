import type { RestSessions, RestUser } from "@skillcdn/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { InitialDataContext } from "../api/initial-data.js";
import { resourceKeys } from "../api/keys.js";
import { SessionContext } from "../auth/session.js";
import { countryName, placeText, samePlace } from "../components/client-place.js";
import { SignInDialogProvider } from "../components/sign-in-dialog.js";
import { I18nContext, messagesFor } from "../i18n/index.js";
import { LANGUAGES, type Language } from "../i18n/languages.js";
import { LocationProvider } from "../navigation.js";
import { AccountPage } from "./account.js";

const USER: RestUser = {
  host: "gh",
  login: "octo-dev",
  name: null,
  avatar: "https://avatars.example/octo-dev.png",
  role: null,
};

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

/** The sessions section as it stands once the browser has the list, for the person signed in. */
function sessionsPage(language: Language, sessions: RestSessions): string {
  return renderToStaticMarkup(
    <I18nContext value={{ language, t: messagesFor(language) }}>
      <LocationProvider initial={{ pathname: "/account/sessions", search: "" }}>
        <SessionContext
          value={{
            session: { status: "user", user: USER },
            refresh: () => undefined,
            signOut: async () => undefined,
          }}
        >
          <InitialDataContext
            value={{ [resourceKeys.mySessions(USER.login)]: { ready: sessions } }}
          >
            <SignInDialogProvider>
              <AccountPage origin="https://skills.example" section="sessions" />
            </SignInDialogProvider>
          </InitialDataContext>
        </SessionContext>
      </LocationProvider>
    </I18nContext>,
  );
}

/** The rows of the lists of sessions, each as the page rendered it. */
const rowsOf = (html: string): string[] =>
  html
    .split("<li")
    .slice(1)
    .filter((part) => part.includes("<svg"))
    .map((part) => part.slice(0, part.indexOf("</li>")));

const text = (html: string): string => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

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
      expect(desk).toContain(s.signedInWith(DESK.createdAt, "GitHub"));
      // Seen where it signed in: the place is said once.
      expect(desk?.split("203.0.113.7")).toHaveLength(2);

      // Another browser, seen elsewhere since it signed in: both places, and the way to end it.
      expect(phone).toContain("Safari 17 · iOS 17.5");
      expect(phone).not.toContain(s.current);
      expect(phone).toContain(s.devices.phone);
      expect(phone).toContain(s.lastActive(PHONE.lastSeenAt));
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
      expect(unknown).toContain(s.signedIn(UNKNOWN.createdAt));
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
    const ended = "2026-12-07T03:00:00.000Z";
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
