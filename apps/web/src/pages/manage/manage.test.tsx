import type {
  RestAuditEvents,
  RestDirectoryPacks,
  RestLocalAccount,
  RestLocalAccounts,
  RestPackTokens,
  RestPackVersion,
  RestPublications,
  RestUser,
} from "@skillcdn/core";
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
import { lastAdministratorOf, readsOf } from "./people.js";
import { actionText, actorText, queryOf } from "./record.js";
import { isAbsent, isNotYours, reachesOf, reachText, secretReducer, sentenceOf } from "./shared.js";
import { agentLines } from "./tokens.js";

// The pages of an installation's administrators (ADR-0175), as the browser draws them once it
// has the server's answers: each section empty, with a few rows, and refused; and the page of a
// path that is nothing for everyone else.

const ORIGIN = "https://skills.example.test";
const WORDS = { en: manageEn, ko: manageKo } as const;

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
      may: "read",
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
  truncated: false,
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
      expiresAt: "2027-03-04T09:00:00.000Z",
      lastUsedAt: "2026-12-12T21:30:00.000Z",
    },
  ],
};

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

  it("has an address for each section and for a pack, and none for anything else", () => {
    expect(matchRoute("/manage", "")).toEqual({ name: "manage", view: { section: "people" } });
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

describe("People", () => {
  it.each(LANGUAGES)(
    "lists the accounts with their role, state and what they read, in %s",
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
      expect(text).toContain(w.people.state.waiting);
      expect(text).toContain(w.people.noName);
      expect(text).toContain(`${w.reach.owner("harbour")}, atlas/rivers`);
      expect(text).toContain(w.people.reads.admin);
      expect(text).toContain(w.people.you);
      expect(html).toContain(`aria-current="page"`);
      // The menu of the area, with an address for each section.
      for (const section of ["people", "tokens", "packs", "record"]) {
        expect(html).toContain(`href="/manage/${section}"`);
      }
    },
  );

  it("disables the controls that would leave no enabled administrator, and says why", () => {
    // Two administrators, one of them signed in: the other may be disabled.
    const two = page(
      { section: "people" },
      { data: answers({ [keyOf("accounts")]: { ready: { items: [ADA_ACCOUNT, DEV, BEN] } } }) },
    );
    expect(two).not.toContain(manageEn.people.lastAdmin);
    expect(two).toMatch(/aria-label="Disable Dev"(?![^>]*disabled)/);

    // The signed-in administrator is the last one: nothing of theirs leaves the installation
    // without one, and the controls are there, disabled, with the reason beside them.
    const one = page({ section: "people" });
    expect(textOf(one)).toContain(manageEn.people.lastAdmin);
    expect(one).toMatch(
      /aria-label="Disable Ada"[^>]*aria-describedby="last-admin-[^"]+"[^>]*disabled/,
    );
    // A person's own password is changed on their account page, not given here.
    expect(one).not.toContain('aria-label="Reset the password of Ada"');
    expect(one).toContain('aria-label="Reset the password of Ben"');
    expect(lastAdministratorOf({ items: [ADA_ACCOUNT, BEN, CORA] })).toBe(ADA_ACCOUNT.id);

    const other = page(
      { section: "people" },
      {
        data: answers({
          [keyOf("accounts")]: {
            ready: { items: [ADA_ACCOUNT, { ...DEV, disabledAt: null }, BEN] },
          },
        }),
      },
    );
    expect(other).toContain('aria-label="Disable Dev"');
    // Where the other administrator is the last enabled one, theirs is the disabled control.
    const lastIsDev: RestLocalAccounts = {
      items: [{ ...ADA_ACCOUNT, disabledAt: "2026-12-11T09:00:00.000Z" }, DEV, BEN],
    };
    expect(lastAdministratorOf(lastIsDev)).toBe(DEV.id);
    const devLast = page(
      { section: "people" },
      { data: answers({ [keyOf("accounts")]: { ready: lastIsDev } }) },
    );
    expect(devLast).toMatch(
      /aria-label="Disable Dev"[^>]*aria-describedby="last-admin-[^"]+"[^>]*disabled/,
    );
    expect(textOf(devLast)).toContain(manageEn.people.lastAdmin);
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
  });

  it("says what each member reads in words, and every pack for an administrator", () => {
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
    "lists the tokens with their reach, who made them and when they end, in %s",
    (language) => {
      const w = WORDS[language];
      const text = textOf(page({ section: "tokens" }, { language }));
      expect(text).toContain(w.tokens.lead);
      expect(text).toContain(w.tokens.form.title);
      expect(text).toContain("the handbook's author");
      expect(text).toContain("the night reader");
      expect(text).toContain(w.reach.all);
      expect(text).toContain("ada@example.test");
      expect(text).toContain(w.tokens.madeBy.operator);
      expect(text).toContain(w.tokens.form.mays.publish);
      expect(text).toContain(w.tokens.neverUsed);
    },
  );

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
    expect(absent).not.toContain(manageEn.tokens.form.title);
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
    "lists the packs with the commit served, files, publisher and index, in %s",
    (language) => {
      const w = WORDS[language];
      const html = page({ section: "packs" }, { language });
      const text = textOf(html);
      expect(text).toContain(w.packs.lead);
      expect(text).toContain("harbour/tides");
      expect(text).toContain("bbbbbbb");
      expect(text).toContain(w.packs.index.ready);
      expect(text).toContain(w.packs.noCommit);
      expect(text).toContain(w.packs.notPublished);
      expect(text).toContain(w.packs.by.token("the handbook's author"));
      expect(html).toContain('href="/manage/packs/harbour/tides"');
      expect(text).toContain(w.packs.publications.title);
    },
  );

  it("says that there are none, and leaves the record of publications out where nothing is published", () => {
    const empty = textOf(
      page(
        { section: "packs" },
        {
          data: answers({
            [keyOf("packs")]: { ready: { items: [], truncated: false } },
            [keyOf("publications ")]: refusal(404, "not_found", "There is nothing at this path."),
          }),
        },
      ),
    );
    expect(empty).toContain(manageEn.packs.none.title);
    expect(empty).not.toContain(manageEn.packs.publications.title);
  });

  it("shows one pack with its versions, what putting one back does and the way to withdraw it", () => {
    const pack = matchRoute("/manage/packs/harbour/tides", "");
    if (pack.name !== "manage") {
      throw new Error("not the page of a pack");
    }
    const html = page(pack.view);
    const text = textOf(html);
    expect(text).toContain("local/harbour/tides");
    expect(text).toContain(manageEn.packs.pack.back);
    expect(text).toContain(manageEn.packs.pack.versions.current);
    expect(html).toContain('aria-label="Put back the version published');
    expect(text).toContain(manageEn.packs.pack.withdraw.action);
    expect(text).toContain(manageEn.packs.pack.indexNow);
    expect(html).toContain('href="/local/harbour/tides"');
    expect(text).toContain(manageEn.packs.pack.record);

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
});

describe("Record", () => {
  it.each(LANGUAGES)(
    "lists the events in words, the name of an action it has no words for as it is, in %s",
    (language) => {
      const w = WORDS[language];
      const text = textOf(page({ section: "record" }, { language }));
      expect(text).toContain(w.record.lead);
      expect(text).toContain(w.record.actions["pack.restored"]);
      expect(text).toContain("widget.polished");
      expect(text).toContain("ada@example.test");
      expect(text).toContain(w.record.actors.nobody);
      expect(text).toContain("192.0.2.10");
      expect(text).toContain(w.record.outcomes.refused);
      expect(text).toContain(w.record.more);
      // The filters the route offers, and no other.
      expect(text).toContain(w.record.filters.kinds.pack_token);
      expect(text).toContain(w.record.filters.from);
    },
  );

  it("says that nothing is recorded, and what the server refused", () => {
    const empty = textOf(
      page(
        { section: "record" },
        { data: answers({ [keyOf("audit {}")]: { ready: { items: [], nextCursor: null } } }) },
      ),
    );
    expect(empty).toContain(manageEn.record.none.body);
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

  it("asks only for the filters chosen, and says who acted", () => {
    expect(queryOf("all", "", "")).toEqual({});
    expect(queryOf("pack_token", "2026-12-01", "")).toEqual({
      action: "pack_token.",
      from: "2026-12-01",
    });
    expect(queryOf("pack", "", "2026-12-12")).toEqual({ action: "pack.", to: "2026-12-12" });
    expect(actionText(manageKo, "account.made")).toBe(manageKo.record.actions["account.made"]);
    expect(actionText(manageKo, "widget.polished")).toBe("widget.polished");
    expect(actorText(manageEn, { kind: "operator", id: null, label: null })).toBe(
      manageEn.record.actors.operator,
    );
    expect(actorText(manageEn, { kind: "token", id: "x", label: "night" })).toBe("Token night");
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
