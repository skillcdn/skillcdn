import type {
  RestAuditEvent,
  RestAuditEvents,
  RestDirectoryPacks,
  RestLocalAccount,
  RestLocalAccounts,
  RestPackToken,
  RestPackTokens,
  RestPackVersion,
  RestPackVisibility,
  RestPublications,
  RestUser,
} from "@skillcdn/core";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../api/client.js";
import { type InitialData, InitialDataContext } from "../../api/initial-data.js";
import { resourceKeys } from "../../api/keys.js";
import { type Session, SessionContext } from "../../auth/session.js";
import { I18nContext, messagesFor } from "../../i18n/index.js";
import { LANGUAGES, type Language } from "../../i18n/languages.js";
import { manageEn } from "../../i18n/messages/manage-en.js";
import { manageKo } from "../../i18n/messages/manage-ko.js";
import { LocationProvider } from "../../navigation.js";
import { type ManageView, matchRoute } from "../../router.js";
import { ManageGate } from "../manage-gate.js";
import { ManagePage } from "./manage.js";
import { attentionOf } from "./overview.js";
import { publicationSentence, publisherText } from "./packs.js";
import {
  lastAdministratorOf,
  matchesPerson,
  PEOPLE_FILTERED_FROM,
  PEOPLE_PAGE,
  PersonPanel,
  readsOf,
} from "./people.js";
import { actionText, actorOf, eventSentence, queryOf, targetOf } from "./record.js";
import {
  groupByDay,
  isAbsent,
  isNotYours,
  ManageContext,
  reachesOf,
  reachText,
  secretReducer,
  sentenceOf,
} from "./shared.js";
import { agentLines, endingOf, makerOf } from "./tokens.js";
import { defaultOf, ownerQuestion, ownersOf, packQuestion } from "./visibility.js";

// The pages of an installation's administrators (ADR-0175), as the browser draws them once it
// has the server's answers: each section empty, with a few rows, and refused; a person's panel;
// and the page of a path that is nothing for everyone else.

const ORIGIN = "https://skills.example.test";
const WORDS = { en: manageEn, ko: manageKo } as const;
const DAY_MS = 24 * 60 * 60 * 1000;

const ADA: RestUser = {
  host: "local",
  login: "ada@example.test",
  name: "Ada",
  avatar: "",
  role: "admin",
};

const ADA_ACCOUNT: RestLocalAccount = {
  id: "a1111111-1111-4111-8111-111111111111",
  email: "ada@example.test",
  name: "Ada",
  role: "admin",
  disabledAt: null,
  passwordMustChange: false,
  passwordSetAt: "2026-12-01T09:00:00.000Z",
  createdAt: "2026-12-01T09:00:00.000Z",
  grants: [],
};
const BEN: RestLocalAccount = {
  ...ADA_ACCOUNT,
  id: "b2222222-2222-4222-8222-222222222222",
  email: "ben@example.test",
  name: "Ben",
  role: "member",
  grants: [
    {
      id: "c3333333-3333-4333-8333-333333333333",
      address: "/local/harbour",
      may: "read",
      createdAt: "2026-12-02T09:00:00.000Z",
    },
    {
      id: "c4444444-4444-4444-8444-444444444444",
      address: "/local/atlas/rivers",
      may: "publish",
      createdAt: "2026-12-02T09:00:00.000Z",
    },
  ],
};
const CORA: RestLocalAccount = {
  ...ADA_ACCOUNT,
  id: "d5555555-5555-4555-8555-555555555555",
  email: "cora@example.test",
  name: null,
  role: "member",
  disabledAt: "2026-12-10T09:00:00.000Z",
  passwordMustChange: true,
};
const DEV: RestLocalAccount = {
  ...ADA_ACCOUNT,
  id: "e6666666-6666-4666-8666-666666666666",
  email: "dev@example.test",
  name: "Dev",
};
/** An enabled member who has not chosen a password yet. */
const EVE: RestLocalAccount = {
  ...BEN,
  id: "e7777777-7777-4777-8777-777777777777",
  email: "eve@example.test",
  name: "Eve",
  passwordMustChange: true,
  grants: [],
};

const KEPT: RestPackVersion = {
  id: "20261201T090000000Z-aaaaaaaa",
  commit: "a".repeat(40),
  publishedAt: "2026-12-01T09:00:00.000Z",
  publishedBy: { kind: "account", id: ADA_ACCOUNT.id, label: "ada@example.test" },
  files: 3,
  bytes: 410,
};
const IN_PLACE: RestPackVersion = {
  id: "20261212T090000000Z-bbbbbbbb",
  commit: "b".repeat(40),
  publishedAt: "2026-12-12T09:00:00.000Z",
  publishedBy: { kind: "token", id: null, label: "the handbook's author", account: null },
  files: 4,
  bytes: 2048,
};
const PACKS: RestDirectoryPacks = {
  items: [
    {
      address: "/local/harbour/tides",
      commit: "b".repeat(40),
      index: { status: "ready", errorCode: null },
      embedding: null,
      published: IN_PLACE,
      versions: [KEPT],
      lastPublication: null,
    },
    {
      address: "/local/atlas/rivers",
      commit: null,
      index: null,
      embedding: null,
      published: null,
      versions: [],
      lastPublication: null,
    },
  ],
  nextCursor: null,
  total: 2,
};

/** Who reads each pack (ADR-0180): tides by its owner's setting, rivers by its own. */
const BY_OWNER: RestPackVisibility = {
  own: null,
  owner: "private",
  effective: "private",
  from: "owner",
};
const OWN: RestPackVisibility = { own: "public", owner: null, effective: "public", from: "pack" };
const SEEN: RestDirectoryPacks = {
  ...PACKS,
  items: PACKS.items.map((pack) => ({
    ...pack,
    visibility: pack.address === "/local/harbour/tides" ? BY_OWNER : OWN,
  })),
  visibility: { default: "public", owners: [{ owner: "harbour", visibility: "private" }] },
};

const TOKENS: RestPackTokens = {
  items: [
    {
      id: "f7777777-7777-4777-8777-777777777777",
      address: "/local/harbour/tides",
      may: "publish",
      madeBy: ADA_ACCOUNT.id,
      maker: { email: ADA_ACCOUNT.email, name: ADA_ACCOUNT.name },
      label: "the handbook's author",
      createdAt: "2026-12-03T09:00:00.000Z",
      expiresAt: null,
      lastUsedAt: null,
    },
    {
      id: "f8888888-8888-4888-8888-888888888888",
      address: "/local",
      may: "read",
      madeBy: null,
      maker: null,
      label: "the night reader",
      createdAt: "2026-12-04T09:00:00.000Z",
      expiresAt: new Date(Date.now() + 90 * DAY_MS).toISOString(),
      lastUsedAt: "2026-12-12T21:30:00.000Z",
    },
  ],
  nextCursor: null,
  total: 2,
};
const LABELS = new Map(TOKENS.items.map((token) => [token.id, token.label]));

const EVENTS: RestAuditEvents = {
  items: [
    {
      id: "1",
      createdAt: "2026-12-12T10:00:00.000Z",
      actor: { kind: "account", id: ADA_ACCOUNT.id, label: "ada@example.test" },
      client: { address: "192.0.2.10", country: null },
      action: "pack.restored",
      target: "/local/harbour/tides",
      outcome: "done",
      details: {},
    },
    {
      id: "2",
      createdAt: "2026-12-12T09:00:00.000Z",
      actor: { kind: "nobody", id: null, label: null },
      client: { address: null, country: null },
      action: "widget.polished",
      target: null,
      outcome: "refused",
      details: { status: 401 },
    },
  ],
  nextCursor: "cursor-1",
};

const PUBLICATIONS: RestPublications = { items: [], nextCursor: null };

const refusal = (status: number, code: string, message: string) => ({
  error: { status, code, message },
});

/** What the server answers each key with: the defaults here, and what a test says instead. */
function answers(more: InitialData = {}): InitialData {
  const key = (what: string) => resourceKeys.manage(ADA.login, what);
  return {
    [key("accounts")]: { ready: { items: [ADA_ACCOUNT, BEN, CORA] } },
    [key("packs")]: { ready: PACKS },
    [key("pack-tokens")]: { ready: TOKENS },
    [key("publications ")]: { ready: PUBLICATIONS },
    [key("publications /local/harbour/tides")]: { ready: PUBLICATIONS },
    [key("audit {}")]: { ready: EVENTS },
    [key("audit latest")]: { ready: EVENTS },
    ...more,
  };
}

const keyOf = (what: string) => resourceKeys.manage(ADA.login, what);

function page(
  view: ManageView,
  options: { readonly language?: Language; readonly data?: InitialData } = {},
): string {
  const language = options.language ?? "en";
  return renderToStaticMarkup(
    <I18nContext value={{ language, t: messagesFor(language) }}>
      <LocationProvider initial={{ pathname: "/manage/people", search: "" }}>
        <InitialDataContext value={options.data ?? answers()}>
          <ManagePage origin={ORIGIN} view={view} user={ADA} />
        </InitialDataContext>
      </LocationProvider>
    </I18nContext>,
  );
}

/** A part of the area by itself, as the browser draws it inside the area. */
function inArea(node: ReactNode, language: Language = "en"): string {
  return renderToStaticMarkup(
    <I18nContext value={{ language, t: messagesFor(language) }}>
      <LocationProvider initial={{ pathname: "/manage/people", search: "" }}>
        <InitialDataContext value={answers()}>
          <ManageContext value={{ user: ADA, origin: ORIGIN, refuse: () => false }}>
            {node}
          </ManageContext>
        </InitialDataContext>
      </LocationProvider>
    </I18nContext>,
  );
}

function gate(session: Session, language: Language = "en"): string {
  return renderToStaticMarkup(
    <I18nContext value={{ language, t: messagesFor(language) }}>
      <LocationProvider initial={{ pathname: "/manage/people", search: "" }}>
        <SessionContext
          value={{ session, refresh: () => undefined, signOut: async () => undefined }}
        >
          <ManageGate origin={ORIGIN} view={{ section: "people" }} />
        </SessionContext>
      </LocationProvider>
    </I18nContext>,
  );
}

/** The text of a page, without its tags: what a person reads. */
const textOf = (html: string): string =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

const noop = () => undefined;

describe("the way into the administrators' pages", () => {
  it.each(LANGUAGES)(
    "is the page of nothing to everyone but an administrator, in %s",
    (language) => {
      const t = messagesFor(language);
      const w = WORDS[language];
      const sessions: Session[] = [
        { status: "anonymous", signsInWith: "local" },
        { status: "disabled" },
        { status: "user", user: { ...ADA, login: "ben@example.test", role: "member" } },
        {
          status: "user",
          user: { host: "gh", login: "octocat", name: null, avatar: "", role: null },
        },
      ];
      for (const session of sessions) {
        const html = gate(session, language);
        expect(html, session.status).toContain(t.notFound.title);
        // No word of the area, and so no hint that it exists.
        expect(html, session.status).not.toContain(w.title);
        expect(html, session.status).not.toContain(w.sections.people);
      }
    },
  );

  it("says nothing yet while the browser has not asked who is signed in, as the server renders it", () => {
    const html = gate({ status: "unknown" });
    expect(html).not.toContain(messagesFor("en").notFound.title);
    expect(html).not.toContain(manageEn.title);
    expect(html).toContain(messagesFor("en").common.loading);
  });

  it("loads the area for an administrator of the installation", () => {
    const html = gate({ status: "user", user: ADA });
    expect(html).not.toContain(messagesFor("en").notFound.title);
  });

  it("opens on the overview, has an address for each section and for a pack, and none for anything else", () => {
    expect(matchRoute("/manage", "")).toEqual({ name: "manage", view: { section: "overview" } });
    for (const section of ["people", "tokens", "packs", "record"] as const) {
      expect(matchRoute(`/manage/${section}`, "?lang=ko")).toEqual({
        name: "manage",
        view: { section },
      });
    }
    expect(matchRoute("/manage/packs/harbour/tides", "")).toMatchObject({
      name: "manage",
      view: { section: "packs", pack: { host: "local", owner: "harbour", repo: "tides" } },
    });
    for (const path of [
      "/manage/",
      "/manage/overview",
      "/manage/settings",
      "/manage/people/ada",
      "/manage/packs/harbour",
      "/manage/packs/harbour/tides/more",
      "/manage/packs/../tides",
      "/manage/tokens/harbour/tides",
      "/managed",
    ]) {
      expect(matchRoute(path, ""), path).toEqual({ name: "not-found" });
    }
  });
});

describe("Overview", () => {
  it.each(LANGUAGES)(
    "counts people, tokens and packs, says nothing needs a look, and shows the latest events, in %s",
    (language) => {
      const w = WORDS[language];
      const html = page({ section: "overview" }, { language });
      const text = textOf(html);
      expect(text).toContain(w.overview.lead);
      expect(text).toContain(w.overview.people.count(3));
      expect(text).toContain(w.overview.people.admins(1));
      expect(text).toContain(w.overview.people.disabled(1));
      expect(text).toContain(w.overview.tokens.count(2));
      expect(text).toContain(w.overview.tokens.publish(1));
      expect(text).toContain(w.overview.packs.count(2));
      expect(text).toContain(w.overview.packs.ready(1));
      // A disabled person who has not chosen a password needs no look: they cannot sign in.
      expect(text).toContain(w.overview.attention.none);
      expect(text).toContain(w.overview.latest.title);
      expect(text).toContain(eventSentence(w, EVENTS.items[0] as RestAuditEvent, LABELS));
      // Each tile is the way to its section, and the latest events lead to the whole record.
      for (const section of ["people", "tokens", "packs", "record"]) {
        expect(html).toContain(`href="/manage/${section}"`);
      }
      expect(html).toContain(`aria-current="page" href="/manage"`);
    },
  );

  it("lists what needs a look: a person without a password, tokens near their end, a failed index", () => {
    const now = new Date("2026-12-13T12:00:00.000Z");
    const soon: RestPackToken = {
      ...(TOKENS.items[0] as RestPackToken),
      id: "f9999999-9999-4999-8999-999999999991",
      label: "soon",
      expiresAt: new Date(now.getTime() + 2 * DAY_MS).toISOString(),
    };
    const gone: RestPackToken = {
      ...soon,
      id: "f9999999-9999-4999-8999-999999999992",
      label: "gone",
      expiresAt: new Date(now.getTime() - DAY_MS).toISOString(),
    };
    const later: RestPackToken = {
      ...soon,
      id: "f9999999-9999-4999-8999-999999999993",
      label: "later",
      expiresAt: new Date(now.getTime() + 30 * DAY_MS).toISOString(),
    };
    const failed = {
      ...(PACKS.items[1] as RestDirectoryPacks["items"][number]),
      index: { status: "failed" as const, errorCode: "index.too_large" },
    };
    const items = attentionOf([ADA_ACCOUNT, CORA, EVE], [later, soon, gone], [failed], now);
    expect(items.map((item) => item.kind)).toEqual(["waiting", "ended", "ending", "failed"]);
    expect(attentionOf([ADA_ACCOUNT, BEN], [later], PACKS.items, now)).toEqual([]);

    const text = textOf(
      page(
        { section: "overview" },
        {
          data: answers({
            [keyOf("accounts")]: { ready: { items: [ADA_ACCOUNT, EVE] } },
            [keyOf("pack-tokens")]: {
              ready: {
                items: [
                  {
                    ...soon,
                    expiresAt: new Date(Date.now() + 2 * DAY_MS).toISOString(),
                  },
                ],
              },
            },
            [keyOf("packs")]: { ready: { items: [failed], nextCursor: null, total: 1 } },
          }),
        },
      ),
    );
    expect(text).toContain(manageEn.overview.attention.waiting("Eve"));
    expect(text).toContain(manageEn.overview.attention.ending("soon"));
    expect(text).toContain(manageEn.overview.attention.failed("atlas/rivers"));
    expect(text).toContain(manageEn.overview.attention.code("index.too_large"));
    expect(text).not.toContain(manageEn.overview.attention.none);
  });

  it("leaves out what the server does not have, and the record where it keeps none", () => {
    const text = textOf(
      page(
        { section: "overview" },
        {
          data: answers({
            [keyOf("pack-tokens")]: refusal(404, "not_found", "There is nothing at this path."),
            [keyOf("audit latest")]: refusal(404, "not_found", "There is nothing at this path."),
          }),
        },
      ),
    );
    expect(text).toContain(manageEn.overview.people.count(3));
    expect(text).not.toContain(manageEn.overview.tokens.count(2));
    expect(text).not.toContain(manageEn.overview.latest.title);
  });
});

describe("People", () => {
  it.each(LANGUAGES)(
    "lists the people as rows with their role, state and what they reach, in %s",
    (language) => {
      const w = WORDS[language];
      const html = page({ section: "people" }, { language });
      const text = textOf(html);
      expect(html).toContain(`<h1`);
      expect(text).toContain(w.title);
      expect(text).toContain(w.people.lead);
      for (const email of ["ada@example.test", "ben@example.test", "cora@example.test"]) {
        expect(text).toContain(email);
      }
      expect(text).toContain(w.people.form.roles.admin);
      expect(text).toContain(w.people.state.disabled);
      expect(text).toContain(w.people.noName);
      // What a member reaches, as chips; the one that publishes says so.
      expect(text).toContain(w.reach.owner("harbour"));
      expect(text).toContain(`atlas/rivers ${w.people.publishes}`);
      expect(text).toContain(w.people.reads.admin);
      expect(text).toContain(w.people.you);
      expect(text).toContain(w.people.add);
      expect(html).toContain(`aria-label="${w.people.manageLabel("Ben")}"`);
      expect(html).toContain(`aria-current="page"`);
      // A short list is neither searched nor narrowed.
      expect(html).not.toContain(`aria-label="${w.people.search}"`);
      // The menu of the area, with an address for each section and the overview first.
      expect(html).toContain('href="/manage"');
      for (const section of ["people", "tokens", "packs", "record"]) {
        expect(html).toContain(`href="/manage/${section}"`);
      }
    },
  );

  it("is searched and narrowed once the list is long, by name, email, role and state", () => {
    const many = Array.from({ length: PEOPLE_FILTERED_FROM }, (_, index) => ({
      ...BEN,
      id: `b0000000-0000-4000-8000-00000000000${index}`,
      email: `person${index}@example.test`,
      name: `Person ${index}`,
    }));
    const text = textOf(
      page(
        { section: "people" },
        { data: answers({ [keyOf("accounts")]: { ready: { items: [ADA_ACCOUNT, ...many] } } }) },
      ),
    );
    expect(text).toContain(manageEn.people.filters.all);
    expect(text).toContain(manageEn.people.filters.admin);

    expect(matchesPerson(BEN, "", "all")).toBe(true);
    expect(matchesPerson(BEN, "BEN@", "all")).toBe(true);
    expect(matchesPerson(BEN, "be", "member")).toBe(true);
    expect(matchesPerson(BEN, "", "admin")).toBe(false);
    expect(matchesPerson(CORA, "", "member")).toBe(false);
    expect(matchesPerson(CORA, "cora", "disabled")).toBe(true);
    expect(matchesPerson(ADA_ACCOUNT, "nobody", "all")).toBe(false);
  });

  it("shows a long list of people a page at a time, with how many are left", () => {
    const many = Array.from({ length: PEOPLE_PAGE + 4 }, (_, index) => ({
      ...BEN,
      id: `b0000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      email: `person${index}@example.test`,
      name: `Person ${index}`,
    }));
    const html = page(
      { section: "people" },
      { data: answers({ [keyOf("accounts")]: { ready: { items: [ADA_ACCOUNT, ...many] } } }) },
    );
    const text = textOf(html);
    expect(text).toContain(`person${PEOPLE_PAGE - 2}@example.test`);
    expect(text).not.toContain(`person${PEOPLE_PAGE - 1}@example.test`);
    expect(text).toContain(manageEn.people.shown(PEOPLE_PAGE + 5));
    expect(text).toContain(messagesFor("en").common.showMore(5));
  });

  it("disables in a person's panel what would leave no enabled administrator, and says why beside it", () => {
    // The signed-in administrator is the last one: nothing of theirs leaves the installation
    // without one, and the controls are there, disabled, with the reason beside them.
    const one = inArea(
      <PersonPanel
        person={ADA_ACCOUNT}
        yours
        isLast
        reaches={[]}
        onChanged={noop}
        onClose={noop}
      />,
    );
    expect(textOf(one)).toContain(manageEn.people.panel.lastAdmin);
    expect(one).toMatch(
      /aria-label="Disable Ada"[^>]*aria-describedby="last-admin-[^"]+"[^>]*disabled/,
    );
    expect(one).toMatch(/<fieldset[^>]*aria-describedby="last-admin-[^"]+"[^>]*disabled/);
    // A person's own password is changed on their account page, not given here.
    expect(one).not.toContain('aria-label="Reset the password of Ada"');
    expect(textOf(one)).toContain(manageEn.people.panel.self);
    expect(
      lastAdministratorOf({ items: [ADA_ACCOUNT, BEN, CORA], nextCursor: null, total: 3 }),
    ).toBe(ADA_ACCOUNT.id);

    // Where the other administrator is the last enabled one, theirs is the disabled control.
    const lastIsDev: RestLocalAccounts = {
      items: [{ ...ADA_ACCOUNT, disabledAt: "2026-12-11T09:00:00.000Z" }, DEV, BEN],
      nextCursor: null,
      total: 3,
    };
    expect(lastAdministratorOf(lastIsDev)).toBe(DEV.id);
    expect(
      lastAdministratorOf({ items: [ADA_ACCOUNT, DEV, BEN], nextCursor: null, total: 3 }),
    ).toBeUndefined();
    const dev = inArea(
      <PersonPanel
        person={DEV}
        yours={false}
        isLast={false}
        reaches={[]}
        onChanged={noop}
        onClose={noop}
      />,
    );
    expect(dev).toMatch(/aria-label="Disable Dev"(?![^>]*disabled)/);
    expect(dev).toContain('aria-label="Reset the password of Dev"');
    expect(textOf(dev)).not.toContain(manageEn.people.panel.lastAdmin);
  });

  it("gives packs to read or to publish in a person's panel, and changes one from the other", () => {
    const html = inArea(
      <PersonPanel
        person={BEN}
        yours={false}
        isLast={false}
        reaches={reachesOf(manageEn, ["/local/harbour/tides", "/local/atlas/rivers"])}
        onChanged={noop}
        onClose={noop}
      />,
    );
    const text = textOf(html);
    expect(text).toContain(manageEn.people.panel.grants);
    expect(html).toContain(
      `aria-label="${manageEn.people.panel.letPublishLabel("Every pack of harbour")}"`,
    );
    expect(html).toContain(`aria-label="${manageEn.people.panel.readOnlyLabel("atlas/rivers")}"`);
    expect(html).toContain(`aria-label="${manageEn.people.panel.removeLabel("atlas/rivers")}"`);
    expect(text).toContain(manageEn.people.form.mays.publish);
    expect(text).toContain(manageEn.people.panel.giveMore);
    // What the member holds already is not offered again.
    expect(text).toContain(manageEn.reach.pack("harbour", "tides"));
    expect(text).toContain(manageEn.people.panel.access);
    expect(
      textOf(
        inArea(
          <PersonPanel
            person={CORA}
            yours={false}
            isLast={false}
            reaches={[]}
            onChanged={noop}
            onClose={noop}
          />,
          "ko",
        ),
      ),
    ).toContain(manageKo.people.enable.action);
  });

  it("says that there is nobody yet, and what the server refused, in its sentence", () => {
    const empty = textOf(
      page(
        { section: "people" },
        { data: answers({ [keyOf("accounts")]: { ready: { items: [] } } }) },
      ),
    );
    expect(empty).toContain(manageEn.people.none.title);

    const failed = textOf(
      page(
        { section: "people" },
        {
          data: answers({
            [keyOf("accounts")]: refusal(500, "internal", "Something broke on the server."),
          }),
        },
      ),
    );
    expect(failed).toContain(manageEn.failed);
    expect(failed).toContain("Something broke on the server.");

    // Too many requests is said as every page says it.
    const limited = textOf(
      page(
        { section: "people" },
        { data: answers({ [keyOf("accounts")]: refusal(429, "request.limited", "Slow down.") }) },
      ),
    );
    expect(limited).toContain(messagesFor("en").errors.codes["request.limited"]?.title ?? "?");
  });

  it("says what each member reaches in words, and every pack for an administrator", () => {
    expect(readsOf(manageEn, BEN)).toBe("Every pack of harbour, atlas/rivers");
    expect(readsOf(manageEn, CORA)).toBe(manageEn.people.reads.none);
    expect(readsOf(manageKo, ADA_ACCOUNT)).toBe(manageKo.people.reads.admin);
  });
});

describe("a secret on the administrators' pages", () => {
  it("is kept while its box is open and forgotten once it is closed", () => {
    const shown = {
      title: "t",
      body: "b",
      label: "l",
      secret: "p".repeat(23),
    };
    const open = secretReducer(undefined, { type: "shown", shown });
    expect(open?.secret).toBe("p".repeat(23));
    expect(secretReducer(open, { type: "closed" })).toBeUndefined();
    // A new secret takes the place of the one before: one is shown at a time.
    const next = secretReducer(open, {
      type: "shown",
      shown: { ...shown, secret: "q".repeat(23) },
    });
    expect(next?.secret).toBe("q".repeat(23));
  });

  it("is never on a page drawn from what the server lists", () => {
    // The lists hold no secret: a page drawn from them shows none, whatever was made before.
    const tokens = page({ section: "tokens" });
    expect(tokens).not.toContain("scdn_");
    expect(textOf(tokens)).not.toContain(manageEn.tokens.made.title);
    expect(textOf(page({ section: "people" }))).not.toContain(manageEn.people.made.password);
  });
});

describe("Tokens", () => {
  it.each(LANGUAGES)(
    "lists the tokens as rows with what they may do, their reach, who made them and when they end, in %s",
    (language) => {
      const w = WORDS[language];
      const html = page({ section: "tokens" }, { language });
      const text = textOf(html);
      expect(text).toContain(w.tokens.lead);
      expect(text).toContain(w.tokens.make);
      expect(text).toContain("the handbook's author");
      expect(text).toContain("the night reader");
      expect(text).toContain(w.reach.all);
      expect(text).toContain(w.tokens.madeBy("Ada (ada@example.test)"));
      expect(text).toContain(w.tokens.madeBy(w.tokens.operator));
      expect(text).toContain(w.tokens.mays.publish);
      expect(text).toContain(w.tokens.mays.read);
      expect(text).toContain(w.tokens.neverUsed);
      expect(text).toContain(w.tokens.noEnd);
      expect(html).toContain(`aria-label="${w.tokens.end.label("the night reader")}"`);
      expect(text).toContain(w.tokens.end.action);
    },
  );

  it("says who made a token, and whether it ended or ends within a week", () => {
    const made = TOKENS.items[0] as RestPackToken;
    expect(makerOf(manageEn, made)).toBe("Ada (ada@example.test)");
    expect(makerOf(manageEn, { ...made, maker: { email: "ada@example.test", name: null } })).toBe(
      "ada@example.test",
    );
    expect(makerOf(manageEn, { ...made, maker: null })).toBe(manageEn.tokens.unknown);
    expect(makerOf(manageKo, TOKENS.items[1] as RestPackToken)).toBe(manageKo.tokens.operator);

    const now = new Date("2026-12-13T12:00:00.000Z");
    expect(endingOf({ expiresAt: null }, now)).toBeUndefined();
    expect(endingOf({ expiresAt: "2026-12-13T11:00:00.000Z" }, now)).toBe("ended");
    expect(endingOf({ expiresAt: "2026-12-19T12:00:00.000Z" }, now)).toBe("soon");
    expect(endingOf({ expiresAt: "2026-12-21T12:00:00.000Z" }, now)).toBeUndefined();
  });

  it("says that there are none, and that the server makes none where its route is nothing", () => {
    const empty = textOf(
      page(
        { section: "tokens" },
        { data: answers({ [keyOf("pack-tokens")]: { ready: { items: [] } } }) },
      ),
    );
    expect(empty).toContain(manageEn.tokens.none.title);

    const absent = textOf(
      page(
        { section: "tokens" },
        {
          data: answers({
            [keyOf("pack-tokens")]: refusal(404, "not_found", "There is nothing at this path."),
          }),
        },
      ),
    );
    expect(absent).toContain(manageEn.tokens.unavailable.title);
    expect(absent).not.toContain(manageEn.tokens.make);
  });

  it("gives an agent the line that publishes, the server it reads and the header it sends", () => {
    const token = `scdn_pub_${"p".repeat(32)}`;
    const one = agentLines(ORIGIN, token, { address: "/local/harbour/tides", may: "publish" });
    expect(one.publish).toBe(
      `SKILLCDN_URL=${ORIGIN} SKILLCDN_TOKEN=${token} skillcdn publish ./tides local/harbour/tides --wait`,
    );
    expect(one.server).toBe(`${ORIGIN}/local/harbour/tides`);
    expect(one.read).toBe(`Authorization: Bearer ${token}`);

    const owner = agentLines(ORIGIN, token, { address: "/local/harbour", may: "publish" });
    expect(owner.publish).toContain("skillcdn publish ./<pack> local/harbour/<name> --wait");
    expect(owner.server).toBeUndefined();

    const reader = agentLines(ORIGIN, token, { address: "/local", may: "read" });
    expect(reader.publish).toBeUndefined();
    expect(reader.read).toBe(`Authorization: Bearer ${token}`);
  });
});

describe("Packs", () => {
  it.each(LANGUAGES)(
    "lists the packs as rows with the commit served, files, publisher and index, in %s",
    (language) => {
      const w = WORDS[language];
      const html = page({ section: "packs" }, { language });
      const text = textOf(html);
      expect(text).toContain(w.packs.lead);
      expect(text).toContain("harbour/tides");
      expect(text).toContain("bbbbbbb");
      expect(text).toContain(w.packs.index.ready);
      expect(text).toContain(w.packs.index.none);
      expect(text).toContain(w.packs.noCommit);
      expect(text).toContain(w.packs.notPublished);
      expect(text).toContain(w.packs.by.token("the handbook's author"));
      expect(text).toContain(w.packs.files(4, w.size(2048)));
      expect(html).toContain('href="/manage/packs/harbour/tides"');
      expect(html).toContain(`aria-label="${w.packs.manageLabel("local/harbour/tides")}"`);
      expect(text).toContain(w.packs.publications.title);
    },
  );

  it("says who published and what was done to a pack as a sentence", () => {
    expect(publisherText(manageEn, null)).toBe(manageEn.packs.by.unknown);
    expect(
      publisherText(manageEn, {
        kind: "token",
        id: null,
        label: "night",
        account: { email: "ada@example.test", name: "Ada" },
      }),
    ).toBe(manageEn.packs.by.tokenOf("night", "Ada"));
    const row: RestPublications["items"][number] = {
      id: "p1",
      address: "/local/harbour/tides",
      action: "publish",
      outcome: "refused",
      reason: "publish.invalid",
      by: { kind: "operator" },
      clientAddress: null,
      commitBefore: null,
      commitAfter: null,
      version: null,
      files: null,
      bytes: null,
      diagnostics: 1,
      createdAt: "2026-12-12T09:00:00.000Z",
    } as RestPublications["items"][number];
    expect(publicationSentence(manageEn, row)).toBe("The operator tried to publish harbour/tides");
    expect(publicationSentence(manageKo, { ...row, outcome: "published" })).toBe(
      "서버 관리자가 harbour/tides 팩을 게시했어요",
    );
  });

  it("says that there are none, and leaves the record of publications out where nothing is published", () => {
    const empty = textOf(
      page(
        { section: "packs" },
        {
          data: answers({
            [keyOf("packs")]: { ready: { items: [], nextCursor: null, total: 0 } },
            [keyOf("publications ")]: refusal(404, "not_found", "There is nothing at this path."),
          }),
        },
      ),
    );
    expect(empty).toContain(manageEn.packs.none.title);
    expect(empty).not.toContain(manageEn.packs.publications.title);
  });

  it("shows one pack with its facts, versions, the way to put one back and, apart, to withdraw it", () => {
    const pack = matchRoute("/manage/packs/harbour/tides", "");
    if (pack.name !== "manage") {
      throw new Error("not the page of a pack");
    }
    const html = page(pack.view);
    const text = textOf(html);
    expect(text).toContain("local/harbour/tides");
    expect(text).toContain(manageEn.packs.pack.back);
    expect(text).toContain(manageEn.packs.commit);
    expect(text).toContain(manageEn.packs.pack.lastPublished);
    expect(text).toContain(manageEn.packs.pack.versions.current);
    expect(html).toContain('aria-label="Put back the version published');
    expect(text).toContain(manageEn.packs.pack.withdraw.title);
    expect(text).toContain(manageEn.packs.pack.withdraw.action);
    expect(text).toContain(manageEn.packs.pack.indexNow);
    expect(html).toContain('href="/local/harbour/tides"');
    expect(text).toContain(manageEn.packs.pack.record);
    // The pack's heading is the section's, where the focus goes back to.
    expect(html).toMatch(/<h2 id="manage-section"[^>]*>local\/harbour\/tides<\/h2>/);

    // A pack that was copied in, not published, has nothing to put back or withdraw.
    const rivers = matchRoute("/manage/packs/atlas/rivers", "");
    if (rivers.name !== "manage") {
      throw new Error("not the page of a pack");
    }
    const copied = textOf(
      page(rivers.view, {
        data: answers({ [keyOf("publications /local/atlas/rivers")]: { ready: PUBLICATIONS } }),
      }),
    );
    expect(copied).toContain(manageEn.packs.pack.notPublished);
    expect(copied).not.toContain(manageEn.packs.pack.withdraw.action);

    const none = matchRoute("/manage/packs/harbour/nothing", "");
    if (none.name !== "manage") {
      throw new Error("not the page of a pack");
    }
    expect(textOf(page(none.view))).toContain(manageEn.packs.pack.notFound.title);
  });

  it.each(LANGUAGES)(
    "says who reads each pack and where that comes from, and who reads each owner's, in %s",
    (language) => {
      const k = WORDS[language].packs.visibility;
      const html = page(
        { section: "packs" },
        { language, data: answers({ [keyOf("packs")]: { ready: SEEN } }) },
      );
      const text = textOf(html);
      expect(text).toContain(k.private);
      expect(text).toContain(k.public);
      expect(text).toContain(k.from.owner("harbour"));
      expect(text).toContain(k.from.pack);
      // Each owner a row: harbour by its own setting, atlas by the default with a pack apart.
      expect(text).toContain(k.owners.title);
      expect(text).toContain(k.owners.lead(k.state.public));
      expect(text).toContain(k.owners.set);
      expect(text).toContain(k.owners.fromDefault);
      expect(text).toContain(k.owners.apart(1));
      expect(html).toContain(`aria-label="${k.owners.changeLabel("harbour")}"`);
      expect(html).toContain(`aria-label="${k.owners.changeLabel("atlas")}"`);
    },
  );

  it("leaves who reads a pack out where the server does not say it", () => {
    expect(textOf(page({ section: "packs" }))).not.toContain(
      manageEn.packs.visibility.owners.title,
    );
    const pack = matchRoute("/manage/packs/harbour/tides", "");
    if (pack.name !== "manage") {
      throw new Error("not the page of a pack");
    }
    expect(textOf(page(pack.view))).not.toContain(manageEn.packs.visibility.lead);
  });

  it.each(LANGUAGES)(
    "gives a pack's page who reads it, and a choice applied once it is another, in %s",
    (language) => {
      const k = WORDS[language].packs.visibility;
      const data = answers({
        [keyOf("packs")]: { ready: SEEN },
        [keyOf("publications /local/atlas/rivers")]: { ready: PUBLICATIONS },
      });
      const tides = matchRoute("/manage/packs/harbour/tides", "");
      const rivers = matchRoute("/manage/packs/atlas/rivers", "");
      if (tides.name !== "manage" || rivers.name !== "manage") {
        throw new Error("not the page of a pack");
      }
      const html = page(tides.view, { language, data });
      const text = textOf(html);
      expect(text).toContain(k.title);
      expect(text).toContain(k.lead);
      expect(text).toContain(k.from.owner("harbour"));
      expect(text).toContain(k.follow.owner("harbour", k.state.private));
      expect(html).toMatch(/checked="" value="follow"/);
      expect(html).toContain(`<button disabled="" type="submit"`);
      // A pack set apart under an owner with no setting follows the default when it follows.
      const own = page(rivers.view, { language, data });
      expect(textOf(own)).toContain(k.from.pack);
      expect(textOf(own)).toContain(k.follow.installation(k.state.public));
      expect(own).toMatch(/checked="" value="public"/);
    },
  );

  it("asks before a pack's setting changes, saying who stops or starts reading it", () => {
    const k = manageEn.packs.visibility;
    const opened = packQuestion(manageEn, "/local/harbour/tides", BY_OWNER, "public", "public");
    expect(opened).toEqual({
      title: "Make harbour/tides public?",
      body: k.confirm.becomesPublic,
      confirm: "Make public",
      tone: "danger",
      said: "harbour/tides is public now.",
    });
    const kept = packQuestion(manageEn, "/local/harbour/tides", BY_OWNER, "public", "private");
    expect(kept.body).toBe("It stays private: who reads it does not change.");
    expect(kept.tone).toBe("change");
    const following = packQuestion(manageKo, "/local/harbour/tides", BY_OWNER, "public", null);
    expect(following.title).toBe("harbour/tides 팩이 harbour의 설정을 따르게 할까요?");
    expect(following.body).toBe(
      "지금처럼 비공개로 남아요. 읽는 사람은 바뀌지 않아요. 앞으로는 harbour의 설정을 따라요.",
    );
    const closed = packQuestion(manageEn, "/local/atlas/rivers", OWN, "private", null);
    expect(closed.title).toBe("Let atlas/rivers follow the server's default?");
    expect(closed.body).toBe(
      `${k.confirm.becomesPrivate} From now on it follows the server's default.`,
    );
    expect(closed.tone).toBe("change");
  });

  it("asks before an owner's setting changes, counting the packs it changes and those apart", () => {
    const o = manageEn.packs.visibility.owners;
    const [tides, rivers] = SEEN.items;
    if (tides === undefined || rivers === undefined) {
      throw new Error("two packs");
    }
    const opened = ownerQuestion(manageEn, "harbour", [tides], "public", null);
    expect(opened.title).toBe("Let the packs of harbour follow the server's default?");
    expect(opened.body).toBe(o.becomesPublic(1));
    expect(opened.tone).toBe("danger");
    const apart = ownerQuestion(manageEn, "atlas", [rivers], "public", "private");
    expect(apart.body).toBe(`${o.unchanged} ${o.kept(1)}`);
    expect(apart.tone).toBe("change");
    expect(apart.confirm).toBe("Make private");
    expect(ownerQuestion(manageKo, "harbour", [tides], "public", "private").said).toBe(
      manageKo.packs.visibility.owners.said.private("harbour"),
    );
  });

  it("takes the default and the owners from the list, and from its packs where it says none", () => {
    expect(defaultOf(SEEN)).toBe("public");
    expect(defaultOf(PACKS)).toBe("public");
    const closed: RestDirectoryPacks = {
      items: SEEN.items.map((pack) => ({
        ...pack,
        visibility: { own: null, owner: null, effective: "private", from: "installation" },
      })),
      nextCursor: null,
      total: SEEN.items.length,
    };
    expect(defaultOf(closed)).toBe("private");
    expect(
      ownersOf({
        ...SEEN,
        visibility: { default: "public", owners: [{ owner: "manuals", visibility: "private" }] },
      }),
    ).toEqual(["atlas", "harbour", "manuals"]);
  });
});

describe("Record", () => {
  it.each(LANGUAGES)(
    "lists the events as sentences under their day, the refused marked, with a way to older ones, in %s",
    (language) => {
      const w = WORDS[language];
      const html = page({ section: "record" }, { language });
      const text = textOf(html);
      expect(text).toContain(w.record.lead);
      expect(text).toContain(
        w.record.sentence({
          action: "pack.restored",
          who: { kind: "account", name: "ada@example.test" },
          on: "harbour/tides",
          reach: null,
          may: null,
          done: true,
          named: actionText(w, "pack.restored"),
        }),
      );
      // An action without words is named as it is.
      expect(text).toContain("widget.polished");
      expect(text).toContain("192.0.2.10");
      expect(text).toContain(w.record.outcomes.refused);
      expect(html).toMatch(/<h3 id="[^"]+"[^>]*>[^<]+<\/h3>/);
      expect(text).toContain(w.record.more);
      // The filters the route offers, and no other; the days are said to be UTC days.
      expect(text).toContain(w.record.filters.kinds.pack_token);
      expect(text).toContain(w.record.filters.who);
      expect(text).toContain(w.record.filters.from);
      expect(text).toContain(w.record.filters.hint);
    },
  );

  it("says that nothing is recorded, what the server refused, and offers no more at the end", () => {
    const empty = textOf(
      page(
        { section: "record" },
        { data: answers({ [keyOf("audit {}")]: { ready: { items: [], nextCursor: null } } }) },
      ),
    );
    expect(empty).toContain(manageEn.record.none.body);
    const last = textOf(
      page(
        { section: "record" },
        { data: answers({ [keyOf("audit {}")]: { ready: { ...EVENTS, nextCursor: null } } }) },
      ),
    );
    expect(last).not.toContain(manageEn.record.more);
    const failed = textOf(
      page(
        { section: "record" },
        {
          data: answers({
            [keyOf("audit {}")]: refusal(400, "audit.invalid_query", "from and to are days."),
          }),
        },
      ),
    );
    expect(failed).toContain("from and to are days.");
  });

  it("gathers events under the day they happened on, keeping their order", () => {
    const at = (id: string, createdAt: string) => ({ id, createdAt });
    const days = groupByDay([
      at("a", "2026-12-12T10:30:00.000Z"),
      at("b", "2026-12-12T10:00:00.000Z"),
      at("c", "2026-12-09T10:00:00.000Z"),
    ]);
    expect(days.map((day) => day.items.map((item) => item.id))).toEqual([["a", "b"], ["c"]]);
    expect(groupByDay([])).toEqual([]);
  });

  it("names a token by the label the event kept, else by the list, else as one no longer here", () => {
    const made: RestAuditEvent = {
      id: "3",
      createdAt: "2026-12-12T10:00:00.000Z",
      actor: { kind: "account", id: ADA_ACCOUNT.id, label: "ada@example.test" },
      client: { address: null, country: null },
      action: "pack_token.made",
      target: "f9999999-9999-4999-8999-999999999999",
      outcome: "done",
      details: { address: "/local/harbour", label: "the manual's helper", may: "read" },
    };
    expect(eventSentence(manageEn, made, LABELS)).toBe(
      'ada@example.test made the token "the manual\'s helper"',
    );
    expect(eventSentence(manageKo, made, LABELS)).toBe(
      "ada@example.test 님이 ‘the manual's helper’ 토큰을 만들었어요",
    );
    const listed = {
      ...made,
      action: "pack_token.ended",
      target: TOKENS.items[0]?.id ?? null,
      details: {},
    };
    expect(eventSentence(manageEn, listed, LABELS)).toBe(
      'ada@example.test disconnected the token "the handbook\'s author"',
    );
    expect(eventSentence(manageKo, listed, LABELS)).toBe(
      "ada@example.test 님이 토큰 ‘the handbook's author’의 연결을 끊었어요",
    );
    const gone = { ...listed, target: "f0000000-0000-4000-8000-000000000000" };
    expect(targetOf(manageEn, gone, LABELS).gone).toBe("f0000000");
    expect(eventSentence(manageEn, gone, LABELS)).toBe("ada@example.test disconnected a token");
    // An event a token did names it by its label, or by the list where it kept none.
    expect(
      actorOf({ actor: { kind: "token", id: TOKENS.items[1]?.id ?? null, label: null } }, LABELS),
    ).toEqual({ kind: "token", name: "the night reader" });
  });

  it("says grants and refusals as sentences", () => {
    const grant: RestAuditEvent = {
      id: "4",
      createdAt: "2026-12-12T10:00:00.000Z",
      actor: { kind: "operator", id: null, label: null },
      client: { address: null, country: null },
      action: "grant.made",
      target: "ben@example.test",
      outcome: "done",
      details: { address: "/local/harbour", may: "publish" },
    };
    expect(eventSentence(manageEn, grant, LABELS)).toBe(
      "The operator let ben@example.test publish Every pack of harbour",
    );
    expect(eventSentence(manageKo, grant, LABELS)).toBe(
      "서버 관리자가 ben@example.test 님에게 harbour의 모든 팩 게시를 허용했어요",
    );
    const refused = {
      ...grant,
      action: "account.disabled",
      actor: { kind: "account" as const, id: ADA_ACCOUNT.id, label: "ada@example.test" },
      outcome: "refused" as const,
      details: {},
    };
    expect(eventSentence(manageEn, refused, LABELS)).toBe(
      "ada@example.test tried to disable ben@example.test",
    );
    expect(eventSentence(manageKo, refused, LABELS)).toBe(
      "ada@example.test 님이 ben@example.test 님의 계정 사용을 중지하려 했어요",
    );
  });

  it("says who reads a pack or an owner's packs as it was set", () => {
    const set: RestAuditEvent = {
      id: "5",
      createdAt: "2026-12-12T10:00:00.000Z",
      actor: { kind: "account", id: ADA_ACCOUNT.id, label: "ada@example.test" },
      client: { address: null, country: null },
      action: "pack.visibility_set",
      target: "/local/handbook/security",
      outcome: "done",
      details: { visibility: "private" },
    };
    expect(eventSentence(manageEn, set, LABELS)).toBe(
      "ada@example.test made handbook/security private",
    );
    expect(eventSentence(manageKo, set, LABELS)).toBe(
      "ada@example.test 님이 handbook/security 팩을 비공개로 바꿨어요",
    );
    const owner = { ...set, target: "/local/manuals", details: { visibility: "public" } };
    expect(eventSentence(manageEn, owner, LABELS)).toBe(
      "ada@example.test made every pack of manuals public",
    );
    expect(eventSentence(manageKo, owner, LABELS)).toBe(
      "ada@example.test 님이 manuals의 모든 팩을 공개로 바꿨어요",
    );
    const unset = { ...owner, details: { visibility: null } };
    expect(eventSentence(manageEn, unset, LABELS)).toBe(
      "ada@example.test let every pack of manuals follow the server's default",
    );
    expect(eventSentence(manageKo, unset, LABELS)).toBe(
      "ada@example.test 님이 manuals의 모든 팩이 서버 기본값을 따르게 했어요",
    );
    expect(eventSentence(manageEn, { ...set, details: { visibility: null } }, LABELS)).toBe(
      "ada@example.test let handbook/security follow the setting above",
    );
    expect(eventSentence(manageEn, { ...set, outcome: "refused" }, LABELS)).toBe(
      "ada@example.test tried to make handbook/security private",
    );
    // An event that kept no setting still says what it was about.
    expect(eventSentence(manageEn, { ...set, details: {} }, LABELS)).toBe(
      "ada@example.test changed who reads handbook/security",
    );
    expect(actionText(manageKo, "pack.visibility_set")).toBe("공개 범위 설정");
  });

  it("asks only for the filters chosen", () => {
    expect(queryOf("all", "", "")).toEqual({});
    expect(queryOf("pack_token", "2026-12-01", "")).toEqual({
      action: "pack_token.",
      from: "2026-12-01",
    });
    expect(queryOf("pack", "", "2026-12-12")).toEqual({ action: "pack.", to: "2026-12-12" });
    expect(queryOf("all", "", "", ADA_ACCOUNT.id)).toEqual({ actor: ADA_ACCOUNT.id });
    expect(actionText(manageKo, "account.made")).toBe(manageKo.record.actions["account.made"]);
    expect(actionText(manageKo, "widget.polished")).toBe("widget.polished");
  });
});

describe("what the administrators' pages share", () => {
  it("turns into nothing on an answer that the area is not the person's, and on that alone", () => {
    expect(isNotYours(new ApiError(401, "auth.required", "Sign in to continue."))).toBe(true);
    expect(isNotYours(new ApiError(403, "manage.forbidden", "Only an administrator."))).toBe(true);
    expect(isNotYours(new ApiError(403, "auth.forbidden_origin", "From the site."))).toBe(false);
    expect(isNotYours(new ApiError(409, "account.last_admin", "Last."))).toBe(false);
    expect(isAbsent(new ApiError(404, "not_found", "Nothing."))).toBe(true);
    expect(isAbsent(new ApiError(404, "publish.not_found", "No such pack."))).toBe(false);
  });

  it("says a refusal in our words where it knows the code, else in the server's", () => {
    const t = messagesFor("ko");
    expect(sentenceOf(manageKo, t, new ApiError(409, "account.last_admin", "Last."))).toBe(
      manageKo.errors["account.last_admin"],
    );
    expect(sentenceOf(manageKo, t, new ApiError(400, "account.invalid", "An account takes."))).toBe(
      "An account takes.",
    );
    expect(sentenceOf(manageKo, t, new ApiError(0, "network", ""))).toBe(t.errors.network);
  });

  it("offers every pack, each owner's and each pack, and says each in words", () => {
    const reaches = reachesOf(manageEn, ["/local/harbour/tides", "/local/atlas/rivers"]);
    expect(reaches.map((reach) => reach.address)).toEqual([
      "/local",
      "/local/atlas",
      "/local/harbour",
      "/local/atlas/rivers",
      "/local/harbour/tides",
    ]);
    expect(reachText(manageKo, "/local")).toBe(manageKo.reach.all);
    expect(reachText(manageKo, "/local/harbour")).toBe(manageKo.reach.owner("harbour"));
    expect(reachText(manageEn, "/local/harbour/tides")).toBe("harbour/tides");
  });

  it("has every word in both languages, none left empty and none copied", () => {
    const shape = (value: unknown, path = ""): Record<string, string> =>
      typeof value === "object" && value !== null
        ? Object.assign(
            {},
            ...Object.entries(value).map(([key, child]) =>
              shape(child, path === "" ? key : `${path}.${key}`),
            ),
          )
        : { [path]: typeof value };
    expect(shape(manageKo)).toEqual(shape(manageEn));
    const strings = (value: unknown): string[] =>
      typeof value === "string"
        ? [value]
        : typeof value === "object" && value !== null
          ? Object.values(value).flatMap(strings)
          : [];
    for (const text of [...strings(manageEn), ...strings(manageKo)]) {
      expect(text.trim().length).toBeGreaterThan(0);
    }
    const english = new Set(strings(manageEn).filter((text) => text.includes(" ")));
    expect(strings(manageKo).filter((text) => english.has(text))).toEqual([]);
  });
});
