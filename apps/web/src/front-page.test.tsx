import type { RestFeatured, RestMount, RestPacks, RestSearch } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import {
  renderAddressPage,
  renderLandingPage,
  renderLlmsTxt,
  renderSearchPage,
  renderSitePage,
  siteSocialCard,
  TEMPLATE_MARKERS,
} from "./entry-server.js";
import type { FeaturesInput } from "./features.js";
import { messagesFor } from "./i18n/index.js";

// The front page of a deployment is its landing or its browse page (ADR-0168): the landing
// where it shows a section of one, else the browse page, in plain words, with the packs of the
// deployment's own directory; and a deployment without a git host offers nothing that needs one.

const TEMPLATE = `<!doctype html>\n${TEMPLATE_MARKERS.htmlLang}<head>${TEMPLATE_MARKERS.head}</head><body>${TEMPLATE_MARKERS.root}</body></html>`;
const ORIGIN = "https://skills.example";
const t = messagesFor("en");

type Card = RestFeatured["items"][number];

/** A pack of the deployment's own directory on a card, as the listing answers it. */
const pack = (owner: string, name: string): Card => ({
  address: `/local/${owner}/${name}`,
  repository: {
    host: "local",
    owner,
    name,
    defaultBranch: "",
    description: null,
    avatar: "",
    visibility: "public",
  },
  manifest: {
    name: `The ${name} pack`,
    description: `What ${owner} wrote about ${name}.`,
    translations: {},
  },
  verified: true,
  image: null,
  status: "ready",
  skillCount: 0,
  documentCount: 4,
  skills: [],
});

/** A pack of the directory that not everyone reads (ADR-0180), as one who may read it is shown it. */
const privatePack = (owner: string, name: string): Card => {
  const card = pack(owner, name);
  return { ...card, repository: { ...card.repository, visibility: "private" } };
};

const PEOPLE = pack("handbook", "people");
const SECURITY = pack("handbook", "security");
const DEVICE = pack("manuals", "device");
const PACKS: RestPacks = { items: [PEOPLE, SECURITY, DEVICE], nextCursor: null };
const NO_PACKS: RestPacks = { items: [], nextCursor: null };
const NOTHING_FEATURED: RestFeatured = { items: [] };

/** The page at a path of a deployment with these features, rendered with these lists. */
function pageAt(
  pathname: string,
  features: FeaturesInput,
  data: { readonly featured?: RestFeatured; readonly packs?: RestPacks } = {},
) {
  return renderAddressPage(TEMPLATE, {
    language: "en",
    origin: ORIGIN,
    pathname,
    search: "",
    features,
    data: {
      ...(data.featured === undefined ? {} : { featured: { ready: data.featured } }),
      ...(data.packs === undefined ? {} : { packs: { ready: data.packs } }),
    },
  });
}

/** The header of a rendered page: what its bar leads to. */
function headerOf(html: string): string {
  return /<header[^>]*>.*?<\/header>/s.exec(html)?.[0] ?? "";
}

const count = (html: string, text: string): number => html.split(text).length - 1;

describe("the front page of a deployment", () => {
  it("is the landing where the deployment shows one, with the pages beside it in the header", () => {
    const { html } = renderLandingPage(TEMPLATE, {
      language: "en",
      origin: ORIGIN,
      pathname: "/",
      search: "",
      data: {},
    });
    expect(html).toContain('data-prerendered="landing"');
    expect(html).toContain(t.landing.title);
    const header = headerOf(html);
    for (const label of [t.nav.start, t.nav.explore, t.nav.search, t.nav.docs, t.nav.github]) {
      expect(header, label).toContain(`>${label}</a>`);
    }
    expect(html).toContain(t.footer.tagline);
    // The search box of the landing offers terms to try.
    expect(html).toContain(t.landing.search.chips[0]);
  });

  it("is the browse page where the deployment shows no landing, in plain words", () => {
    const page = pageAt(
      "/",
      { landingSections: [], packs: "public" },
      { featured: NOTHING_FEATURED, packs: PACKS },
    );
    const { html } = page;
    expect(page.indexable).toBe(true);
    expect(html).toContain('data-prerendered="explore"');
    expect(html).toContain(`>${t.browse.metaTitle}</title>`);
    expect(html).toContain(`<link rel="canonical" href="${ORIGIN}/"`);
    expect(html).toContain(`>${t.browse.title}</h1>`);
    expect(html).toContain(t.browse.lead.replace("'", "&#x27;"));
    expect(html).not.toContain(t.explore.title);
    expect(html).not.toContain(t.landing.title);

    // The header leads to the search and the documentation, and to nothing beside a landing.
    const header = headerOf(html);
    expect(header).toContain(`>${t.nav.search}</a>`);
    expect(header).toContain(`>${t.nav.docs}</a>`);
    for (const label of [t.nav.start, t.nav.explore, t.nav.github]) {
      expect(header, label).not.toContain(`>${label}</a>`);
    }
    expect(html).not.toContain('href="/start"');
    expect(html).not.toContain('href="/explore"');
    expect(html).not.toContain(t.footer.tagline);

    // The search box says what it searches, and suggests nothing.
    expect(html).toContain('name="q"');
    expect(html).toContain(`placeholder="${t.search.plain.placeholder}"`);
    for (const chip of t.landing.search.chips) {
      expect(html, chip).not.toContain(chip);
    }

    // The deployment's own packs, under the name of each owner, which leads to the owner's page.
    expect(html).toContain(`>${t.browse.own.title}</h2>`);
    expect(count(html, 'href="/local/handbook"')).toBe(1);
    expect(count(html, 'href="/local/manuals"')).toBe(1);
    for (const item of PACKS.items) {
      expect(count(html, `href="${item.address}"`), item.address).toBe(1);
    }
    // With a git host a repository is still opened by its address.
    expect(html).toContain(t.landing.authors.title);
  });

  it("is that page at the addresses that stand beside a landing, too", () => {
    for (const pathname of ["/explore", "/start"]) {
      const page = pageAt(pathname, { landingSections: [] }, { featured: NOTHING_FEATURED });
      expect(page.html, pathname).toContain('data-prerendered="explore"');
      expect(page.html, pathname).toContain(`<link rel="canonical" href="${ORIGIN}/"`);
      expect(page.html, pathname).toContain(`>${t.browse.title}</h1>`);
    }
    // The server renders its other pages of the build the same way.
    const site = renderSitePage(TEMPLATE, {
      language: "en",
      origin: ORIGIN,
      pathname: "/",
      search: "",
      features: { landingSections: [] },
    });
    expect(site.html).toContain('data-prerendered="explore"');
    // And the landing's renderer, asked for a front page there is no landing for.
    const asked = renderLandingPage(TEMPLATE, {
      language: "en",
      origin: ORIGIN,
      pathname: "/",
      search: "",
      features: { landingSections: [] },
      data: {},
    });
    expect(asked.html).toContain('data-prerendered="explore"');
    expect(asked.html).not.toContain(t.landing.title);
  });

  it("offers nothing that needs a git host where the deployment has none", () => {
    const { html } = pageAt(
      "/",
      { landingSections: [], gitHost: false, packs: "public" },
      { featured: NOTHING_FEATURED, packs: PACKS },
    );
    expect(html).toContain(`>${t.browse.own.title}</h2>`);
    expect(html).not.toContain(t.landing.authors.title);
    expect(html).not.toContain(`placeholder="${t.address.placeholder}"`);
    const header = headerOf(html);
    for (const label of [t.nav.start, t.nav.explore, t.nav.github]) {
      expect(header, label).not.toContain(`>${label}</a>`);
    }
  });

  it("shows a pack once: with the featured ones where it is featured, else under its owner", () => {
    const some = pageAt(
      "/",
      { landingSections: [], gitHost: false, packs: "public" },
      { featured: { items: [SECURITY] }, packs: PACKS },
    ).html;
    for (const item of PACKS.items) {
      expect(count(some, `href="${item.address}"`), item.address).toBe(1);
    }
    // The heading stays true: what is listed under it is the rest.
    expect(some).toContain(`>${t.browse.own.titleAfterFeatured}</h2>`);
    expect(some).not.toContain(`>${t.browse.own.title}</h2>`);
    expect(some).toContain(t.explore.featured);

    // An owner whose every pack is featured has no group, and a directory that is featured
    // whole has no section of its own.
    const owner = pageAt(
      "/",
      { landingSections: [], gitHost: false, packs: "public" },
      { featured: { items: [DEVICE] }, packs: PACKS },
    ).html;
    expect(count(owner, 'href="/local/manuals"')).toBe(0);
    expect(count(owner, 'href="/local/handbook"')).toBe(1);
    const whole = pageAt(
      "/",
      { landingSections: [], gitHost: false, packs: "public" },
      { featured: { items: PACKS.items }, packs: PACKS },
    ).html;
    expect(whole).not.toContain(t.browse.own.titleAfterFeatured);
    expect(whole).not.toContain(`>${t.browse.own.title}</h2>`);
    for (const item of PACKS.items) {
      expect(count(whole, `href="${item.address}"`), item.address).toBe(1);
    }
  });

  it("offers the rest of a long listing, and says why there is nothing to list", () => {
    const long = pageAt(
      "/",
      { landingSections: [], gitHost: false, packs: "public" },
      { featured: NOTHING_FEATURED, packs: { ...PACKS, nextCursor: "bWFudWFscy9kZXZpY2U" } },
    ).html;
    expect(long).toContain(`>${t.browse.own.more}</button>`);

    // No pack in the directory yet: what a pack is, and where the documentation says more.
    const empty = pageAt(
      "/",
      { landingSections: [], gitHost: false, packs: "public" },
      { featured: NOTHING_FEATURED, packs: NO_PACKS },
    ).html;
    expect(empty).toContain(t.browse.empty.title);
    expect(empty).toContain('href="/docs/self-hosting#packs-from-a-directory-of-the-deployment"');
    expect(empty).not.toContain(t.browse.token.title);
    // With something featured the page is not empty, and says nothing of the directory.
    const featured = pageAt(
      "/",
      { landingSections: [], packs: "public" },
      { featured: { items: [{ ...PEOPLE, address: "/gh/acme/skills" }] }, packs: NO_PACKS },
    ).html;
    expect(featured).not.toContain(t.browse.empty.title);

    // Packs read with a token: a browser is shown none, and told how they are read.
    const guarded = pageAt(
      "/",
      { landingSections: [], gitHost: false, packs: "token" },
      { featured: NOTHING_FEATURED, packs: NO_PACKS },
    ).html;
    expect(guarded).toContain(t.browse.token.title);
    expect(guarded).toContain('href="/docs/permissions#packs-of-the-deployments-own-directory"');
    expect(guarded).not.toContain(t.browse.empty.title);
  });

  it("marks a private pack to whoever is shown it, and says why the page is empty where a pack may be private (ADR-0180)", () => {
    // A visitor is shown what everyone reads: no pack is marked.
    const visitor = pageAt(
      "/",
      { landingSections: [], gitHost: false, packs: "public" },
      { featured: NOTHING_FEATURED, packs: { ...PACKS, restricted: true } },
    ).html;
    expect(visitor).toContain(`>${t.browse.own.title}</h2>`);
    expect(visitor).not.toContain(`>${t.privatePack.mark}</span>`);
    expect(visitor).not.toContain(t.browse.token.title);
    // A member a grant covers a private pack for is shown it too, marked.
    const member = pageAt(
      "/",
      { landingSections: [], gitHost: false, packs: "public" },
      {
        featured: NOTHING_FEATURED,
        packs: {
          items: [PEOPLE, privatePack("handbook", "security"), DEVICE],
          nextCursor: null,
          restricted: true,
        },
      },
    ).html;
    expect(count(member, `>${t.privatePack.mark}</span>`)).toBe(1);
    expect(member).toContain(`title="${t.privatePack.hint}"`);
    // Nothing to list where a pack may be private: the page says how a private pack is read,
    // whatever the installation's default; where none may be, that the directory is empty.
    const hidden = pageAt(
      "/",
      { landingSections: [], gitHost: false, packs: "public" },
      { featured: NOTHING_FEATURED, packs: { ...NO_PACKS, restricted: true } },
    ).html;
    expect(hidden).toContain(t.browse.token.title);
    expect(hidden).not.toContain(t.browse.empty.title);
    const open = pageAt(
      "/",
      { landingSections: [], gitHost: false, packs: "token" },
      { featured: NOTHING_FEATURED, packs: { ...NO_PACKS, restricted: false } },
    ).html;
    expect(open).toContain(t.browse.empty.title);
    expect(open).not.toContain(t.browse.token.title);
  });

  it("lists the deployment's own packs on the browse page beside a landing, which keeps its words", () => {
    const page = pageAt(
      "/explore",
      { packs: "public" },
      { featured: NOTHING_FEATURED, packs: PACKS },
    );
    const { html } = page;
    expect(html).toContain('data-prerendered="explore"');
    expect(html).toContain(`<link rel="canonical" href="${ORIGIN}/explore"`);
    expect(html).toContain(t.explore.title);
    expect(html).toContain(t.landing.search.chips[0]);
    expect(html).toContain(`>${t.browse.own.title}</h2>`);
    expect(count(html, `href="${DEVICE.address}"`)).toBe(1);
    expect(headerOf(html)).toContain(`>${t.nav.explore}</a>`);
    // A deployment without a directory of packs lists none and asks for none.
    const without = pageAt("/explore", {}, { featured: NOTHING_FEATURED }).html;
    expect(without).not.toContain(t.browse.own.title);
    expect(without).not.toContain(t.browse.empty.title);
  });

  it("says on a card how many documents a pack holds, and no count of no skills beside it", () => {
    const both: Card = { ...DEVICE, skillCount: 2, skills: ["fault-diagnosis", "setup"] };
    const { html } = pageAt(
      "/",
      { landingSections: [], packs: "public" },
      { featured: NOTHING_FEATURED, packs: { items: [PEOPLE, both], nextCursor: null } },
    );
    expect(count(html, t.explore.featuredDocuments(4))).toBe(2);
    expect(count(html, t.explore.featuredSkills(2))).toBe(1);
    expect(html).not.toContain(t.explore.featuredSkills(0));
    // A card of an answer without the count says what it said before there was one.
    const { documentCount: _, ...older } = PEOPLE;
    const before = pageAt(
      "/",
      { landingSections: [], packs: "public" },
      { featured: NOTHING_FEATURED, packs: { items: [older], nextCursor: null } },
    ).html;
    expect(before).toContain(t.explore.featuredSkills(0));
    expect(before).not.toContain(t.explore.featuredDocuments(4));
  });
});

describe("the page of an owner of the deployment's own packs", () => {
  it("lists the owner's packs, and is a page to find where everyone reads them", () => {
    const owned: RestPacks = { items: [PEOPLE, SECURITY], nextCursor: null };
    const page = pageAt(
      "/local/handbook",
      { landingSections: [], gitHost: false, packs: "public" },
      { packs: owned },
    );
    expect(page.indexable).toBe(true);
    expect(page.html).toContain('data-prerendered="local-owner"');
    expect(page.html).toContain(`>${t.browse.owner.metaTitle("handbook")}</title>`);
    expect(page.html).toContain(">handbook</h1>");
    expect(count(page.html, `href="${PEOPLE.address}"`)).toBe(1);
    expect(count(page.html, `href="${SECURITY.address}"`)).toBe(1);
    // The way back is the front page, which lists every pack.
    expect(page.html).toContain(`>${t.browse.owner.all}</a>`);
    expect(page.html).not.toContain('href="/explore"');

    // A page that shows a private pack is its reader's, and nobody's to find, whatever the
    // installation's default (ADR-0180); the pack says that it is private.
    for (const packs of ["token", "public"] as const) {
      const mine = pageAt(
        "/local/handbook",
        { landingSections: [], gitHost: false, packs },
        { packs: { items: [PEOPLE, privatePack("handbook", "security")], nextCursor: null } },
      );
      expect(mine.indexable, packs).toBe(false);
      expect(mine.html).toContain(">handbook</h1>");
      expect(count(mine.html, `>${t.privatePack.mark}</span>`)).toBe(1);
    }
    // Where a private pack is shown to nobody, the packs everyone reads are a page to find.
    const everyones = pageAt(
      "/local/handbook",
      { landingSections: [], gitHost: false, packs: "token" },
      { packs: owned },
    );
    expect(everyones.indexable).toBe(true);
    expect(everyones.html).not.toContain(`>${t.privatePack.mark}</span>`);
  });

  it("says that nothing is under a name that owns nothing the request may read", () => {
    const page = pageAt(
      "/local/nobody",
      { landingSections: [], gitHost: false, packs: "public" },
      { packs: NO_PACKS },
    );
    expect(page.indexable).toBe(false);
    expect(page.html).toContain(t.browse.owner.notFound.title);
    expect(page.html).not.toContain(">nobody</h1>");
  });
});

describe("the other pages of a deployment without a landing or a git host", () => {
  const BARE: FeaturesInput = { landingSections: [], gitHost: false, packs: "public" };

  it("searches in plain words, without terms to try or the box that opens a repository", () => {
    const { html } = renderSearchPage(TEMPLATE, {
      language: "en",
      origin: ORIGIN,
      pathname: "/search",
      search: "",
      features: BARE,
      data: {},
    });
    expect(html).toContain(`>${t.search.plain.title}</h1>`);
    expect(html).toContain(t.search.plain.lead);
    expect(html).toContain(`placeholder="${t.search.plain.placeholder}"`);
    expect(html).not.toContain(t.search.bare.title);
    expect(html).not.toContain(t.landing.search.chips[0]);
    expect(html).not.toContain(t.search.aside.address.title);
    // The legend of the kinds speaks of packs, as every page here does, in every language.
    for (const language of ["en", "ko"] as const) {
      const words = messagesFor(language);
      const legend = renderSearchPage(TEMPLATE, {
        language,
        origin: ORIGIN,
        pathname: "/search",
        search: language === "ko" ? "?lang=ko" : "",
        features: BARE,
        data: {},
      }).html;
      for (const kind of ["skills", "documents", "repository"] as const) {
        expect(legend).toContain(`<dd>${words.packKindsPlain.legend[kind]}</dd>`);
        expect(legend).not.toContain(`<dd>${words.packKinds.legend[kind]}</dd>`);
      }
      expect(legend).toContain(`>${words.packKindsPlain.repository}</span>`);
    }
    expect(messagesFor("ko").packKindsPlain.legend.skills).not.toContain("저장소");
    // Beside a landing, with a git host, the page is as it was.
    const usual = renderSearchPage(TEMPLATE, {
      language: "en",
      origin: ORIGIN,
      pathname: "/search",
      search: "",
      data: {},
    }).html;
    expect(usual).toContain(t.search.bare.title);
    expect(usual).toContain(t.landing.search.chips[0]);
    expect(usual).toContain(t.search.aside.address.title);
    expect(usual).toContain(`<dd>${t.packKinds.legend.repository}</dd>`);
  });

  it("calls a result's pack read without a manifest a pack, and leads into it as one", () => {
    const results: RestSearch = {
      status: "ready",
      query: "handover",
      packs: 1,
      items: [
        {
          address: "/local/notes/shifts",
          repository: "notes/shifts",
          pack: { kind: "repository", verified: true, skills: 0 },
          item: {
            kind: "document",
            path: "docs/handover.md",
            title: "Handover",
            summary: null,
            skillDirectory: null,
            sections: [
              { heading: ["Handover"], offset: 0, length: 80, excerpt: "What to hand over." },
            ],
          },
        },
      ],
      ranking: { meaning: false, reranked: false },
    };
    const searched = (features: FeaturesInput | undefined) =>
      renderSearchPage(TEMPLATE, {
        language: "en",
        origin: ORIGIN,
        pathname: "/search/handover",
        search: "",
        ...(features === undefined ? {} : { features }),
        data: { results: { ready: results } },
      }).html;
    const html = searched(BARE);
    expect(html).toContain(`>${t.packKindsPlain.repository}</span>`);
    expect(html).toContain(`>${t.search.actions.pack}</a>`);
    expect(html).toContain(`>${t.search.actions.more}</a>`);
    expect(html).not.toContain(t.search.actions.repository);
    expect(html).not.toContain(t.search.actions.moreRepository);
    // With a git host such a result is a repository, as before.
    const usual = searched(undefined);
    expect(usual).toContain(`>${t.search.actions.repository}</a>`);
    expect(usual).toContain(`>${t.packKinds.repository}</span>`);
  });

  it("calls a pack read without a manifest a pack on its card", () => {
    const bare: Card = { ...PEOPLE, manifest: null };
    const { html } = pageAt("/", BARE, {
      featured: NOTHING_FEATURED,
      packs: { items: [bare], nextCursor: null },
    });
    expect(html).toContain(`>${t.packKindsPlain.repository}</span>`);
    expect(html).not.toContain(`>${t.packKinds.repository}</span>`);
  });

  it("answers an address of a git host without the field that opens one, and leads to the packs", () => {
    const { html } = renderAddressPage(TEMPLATE, {
      language: "en",
      origin: ORIGIN,
      pathname: "/gh/acme/skills",
      search: "",
      features: BARE,
      data: {
        mount: {
          error: { status: 404, code: "mount.repo_not_found", message: "Not found." },
        },
      },
    });
    expect(html).toContain(t.errors.codes["mount.repo_not_found"].title);
    expect(html).toContain(t.mount.lost.plainLead);
    expect(html).toContain(`>${t.mount.lost.packs}`);
    expect(html).not.toContain(`placeholder="${t.address.placeholder}"`);
    expect(html).not.toContain('href="/explore"');
    // What is not an address at all is explained without the field as well.
    const bad = renderAddressPage(TEMPLATE, {
      language: "en",
      origin: ORIGIN,
      pathname: "/gh/acme",
      search: "",
      features: BARE,
      data: {},
    }).html;
    expect(bad).not.toContain(`placeholder="${t.address.placeholder}"`);
  });

  it("calls a pack of the directory that is not found a pack, one answer for missing and private", () => {
    for (const features of [BARE, { packs: "public" as const }]) {
      for (const language of ["en", "ko"] as const) {
        const words = messagesFor(language);
        const { html } = renderAddressPage(TEMPLATE, {
          language,
          origin: ORIGIN,
          pathname: "/local/harbour/nothing",
          search: language === "ko" ? "?lang=ko" : "",
          features,
          data: {
            mount: {
              error: { status: 404, code: "mount.repo_not_found", message: "Not found." },
            },
          },
        });
        expect(html).toContain(words.errors.packNotFound.title);
        expect(html).toContain(words.errors.packNotFound.body);
        expect(html).not.toContain(words.errors.codes["mount.repo_not_found"].title);
      }
    }
    expect(messagesFor("ko").errors.packNotFound.title).toContain("팩");
  });

  it("leads the connect guide with the apps that run on the person's own machine", () => {
    const mount: RestMount = {
      address: PEOPLE.address,
      repository: PEOPLE.repository,
      ref: null,
      pinned: false,
      commit: "b".repeat(40),
      path: "",
      verified: true,
      image: null,
      index: {
        status: "ready",
        truncated: false,
        manifest: null,
        skillCount: 0,
        documentCount: 0,
        skills: [],
        documents: [],
        diagnostics: [],
      },
    };
    const guide = (features: FeaturesInput): string =>
      renderAddressPage(TEMPLATE, {
        language: "en",
        origin: ORIGIN,
        pathname: PEOPLE.address,
        search: "",
        features,
        data: { mount: { ready: mount } },
      }).html;
    const order = (html: string): number[] =>
      [t.connect.clients.cursor.label, t.connect.clients.chatgpt.label].map((label) =>
        html.indexOf(`>${label}<`),
      );
    const [cursor = -1, chatgpt = -1] = order(guide(BARE));
    expect(cursor).toBeGreaterThan(-1);
    expect(cursor).toBeLessThan(chatgpt);
    const [usualCursor = -1, usualChatgpt = -1] = order(guide({ packs: "public" }));
    expect(usualChatgpt).toBeGreaterThan(-1);
    expect(usualChatgpt).toBeLessThan(usualCursor);
  });

  it("says in llms.txt and on the site's card what the deployment is, not what a landing promises", () => {
    const text = renderLlmsTxt("en", undefined, BARE);
    expect(text).toContain(`> ${t.browse.metaDescription}`);
    expect(text).toContain(t.search.plain.lead);
    expect(text).not.toContain("/gh/owner/repo");
    expect(text).not.toContain(t.landing.showcase.title);
    expect(text).not.toContain("/start");
    expect(text).toContain("/docs/format.md");
    // With a git host a repository is opened by its address.
    expect(renderLlmsTxt("en", undefined, { landingSections: [] })).toContain("/gh/owner/repo");
    // Beside a landing the text is the landing's, whatever else the deployment has.
    expect(renderLlmsTxt("en", undefined, { packs: "public" })).toContain(t.landing.showcase.title);

    expect(siteSocialCard("ko", ORIGIN)).toMatchObject({
      title: messagesFor("ko").browse.title,
      subtitle: "skills.example",
      description: messagesFor("ko").browse.lead,
    });
  });
});
