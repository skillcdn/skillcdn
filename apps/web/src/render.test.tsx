import {
  REFERENCE_REPOSITORY_ADDRESS,
  type RestBrowse,
  type RestFeatured,
  type RestLegalDocument,
  type RestMount,
  type RestOwner,
  type RestSearch,
  type RestShowcase,
  type RestSkill,
} from "@skillcdn/core";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { count, request, TEMPLATE } from "../testing/document.js";
import { listedSkill, READY_INDEX, REPOSITORY_MOUNT, REVIEW_SKILL } from "../testing/packs.js";
import { App } from "./app.js";
import { DOCS_SECTIONS } from "./docs/catalog.js";
import {
  type AddressPageInput,
  type AddressPageOutput,
  DOCS_ROUTES,
  DOCS_SOURCES,
  docsSocialCard,
  LANGUAGES,
  ORIGIN_PLACEHOLDER,
  renderAddressPage,
  renderDocument,
  renderLandingPage,
  renderLegalPage,
  renderLlmsFullTxt,
  renderLlmsGuidesTxt,
  renderLlmsTxt,
  renderNotFound,
  renderPage,
  renderSearchPage,
  renderShell,
  renderSitePage,
  STATIC_PAGES,
} from "./entry-server.js";
import { messagesFor } from "./i18n/index.js";
import { LANGUAGE_INFO, type Language } from "./i18n/languages.js";
import { START_STEPS } from "./router.js";
import { defaultShowcase } from "./showcase.js";
import {
  CONSOLE_PACK_ADDRESS,
  DEFAULT_SHOWCASE_MEDIA,
  DOCS_PACK_ADDRESS,
  LINKS,
  type LocalizedPath,
  localizedPath,
} from "./site.js";

/** A description that is markup, and closes the element the page's data is written into. */
const HOSTILE = "Reviews <b>changes</b>.</script><script>alert(1)</script>";

const MOUNT: RestMount = {
  ...REPOSITORY_MOUNT,
  index: {
    ...READY_INDEX,
    skillCount: 1,
    documentCount: 1,
    skills: [listedSkill("review", HOSTILE)],
    documents: [{ path: "README.md", title: "Skills", summary: null }],
  },
};

const BROWSE: RestBrowse = {
  status: "ready",
  commit: MOUNT.commit,
  path: "",
  nextCursor: null,
  entries: [
    {
      kind: "skill",
      path: "review/SKILL.md",
      name: "review",
      description: HOSTILE,
      skillCount: 1,
      documentCount: 0,
      size: null,
      manifestPath: null,
      language: null,
    },
  ],
};

const SKILL = {
  ...REVIEW_SKILL,
  skill: { ...REVIEW_SKILL.skill, body: "# Review\n\nLook for **regressions**." },
} satisfies RestSkill;

/** The page of an account: one repository indexed with a skill, and one the host only lists. */
const OWNER: RestOwner = {
  owner: {
    host: "gh",
    login: "Acme",
    name: "Acme, Inc.",
    kind: "organization",
    avatar: "https://avatars.example/acme.png",
    bio: "Tools for teams that ship.",
    url: "https://github.com/Acme",
    publicRepositories: 2,
  },
  indexed: [
    {
      address: "/gh/acme/skills",
      repository: { ...MOUNT.repository, visibility: "public" },
      manifest: null,
      verified: false,
      image: null,
      status: "ready",
      skillCount: 1,
      skills: ["review"],
    },
  ],
  repositories: [
    {
      address: "/gh/acme/notes",
      name: "notes",
      description: "Notes nobody has opened here yet.",
      fork: false,
      archived: false,
      stars: 3,
      pushedAt: "2026-09-01T00:00:00.000Z",
    },
  ],
  nextPage: null,
};

const MEDIA_URL = (letter: string) => `/media/${letter.repeat(64)}`;

/** An operator's showcase: one entry with a clip, words in two languages, and a demo in one. */
const SHOWCASE: RestShowcase = {
  items: [
    {
      id: "spring-ad",
      address: "/gh/acme/skills",
      link: "https://acme.example/spring",
      origin: "builder",
      position: 0,
      width: 640,
      height: 480,
      durationMs: 8000,
      published: "2026-10-01",
      media: {
        clip: { url: MEDIA_URL("a"), type: "video/mp4" },
        animation: null,
        poster: { url: MEDIA_URL("b"), type: "image/webp" },
        reference: { url: MEDIA_URL("c"), type: "image/webp" },
        picture: null,
        social: { url: MEDIA_URL("d"), type: "image/png" },
      },
      // The Korean cut: its own clip, poster and result; the entry's own preview picture.
      cuts: {
        ko: {
          link: "https://acme.example/spring-ko",
          media: {
            clip: { url: MEDIA_URL("f"), type: "video/mp4" },
            animation: null,
            poster: { url: MEDIA_URL("g"), type: "image/webp" },
            social: null,
          },
        },
      },
      texts: {
        en: {
          title: "A spring ad from one picture",
          body: "Show it a picture of your product and get an ad for the season.",
          tags: ["One picture in", "Ready to post"],
          action: "Make one",
          requirement: "Uses a video tool",
          clip: "A bottle on a garden table in spring light.",
          credit: "Made by Acme",
          demo: {
            prompt: "Make a spring ad from this picture.",
            reference: "Reference picture",
            picture: "Product picture",
            question: "What should it say?",
            answer: "Keep it light.",
            plan: "Three scenes in a garden. Here is the plan.",
            approval: "Plan reviewed",
            consent: "Go ahead.",
            working: "Making it…",
            result: "Your spring ad, three scenes in a garden.",
          },
        },
        ko: {
          title: "사진 한 장으로 만드는 봄 광고",
          body: "제품 사진을 보여 주면 계절에 맞는 광고가 나옵니다.",
          tags: [],
          action: "만들어 보기",
          requirement: null,
          clip: null,
          credit: null,
          demo: null,
        },
      },
    },
  ],
  organizations: [
    {
      id: "acme",
      name: "Acme",
      url: "https://acme.example",
      logo: { url: MEDIA_URL("e"), type: "image/png" },
      position: 0,
    },
  ],
};

/** The page of the address `/gh/acme/skills`, for a visitor who asks for it in English unless said. */
const packPage = (
  asked: Pick<AddressPageInput, "data"> & Partial<AddressPageInput>,
): AddressPageOutput =>
  renderAddressPage(TEMPLATE, request({ pathname: "/gh/acme/skills", ...asked }));

// What the build writes into the prerendered files, rendered here without a browser.

describe("prerendered pages", () => {
  it("preserves operator recommendations while excluding duplicate picks and retired fixtures", () => {
    const item = (address: string): RestFeatured["items"][number] => ({
      address,
      repository: MOUNT.repository,
      manifest: null,
      verified: false,
      image: address === "/gh/acme/useful" ? "https://pictures.example/useful.png" : null,
      status: "ready",
      skillCount: 1,
      skills: ["review"],
    });
    const items = [
      REFERENCE_REPOSITORY_ADDRESS,
      "/gh/SkillCDN/skills",
      "/gh/acme/useful",
      "/gh/Acme/useful",
      "/gh/skillcdn/skillcdn@release/1.2:skills/hostile",
      "/gh/skillcdn/skillcdn@main/skills/single-skill/references",
      "/gh/skillcdn/skillcdn/skills/hostile-tools",
      "/gh/skillcdn/skills@v1",
    ].map(item);
    const body = renderToString(
      <App
        initialLocation={{ pathname: "/explore", search: "" }}
        origin={ORIGIN_PLACEHOLDER}
        initialData={{ featured: { ready: { items } } }}
      />,
    );
    expect(body.match(/href="\/gh\/acme\/useful"/g)).toHaveLength(1);
    // One card for the reference repository, whichever way it was written (the address form
    // links to it as well, as the example to try), and four cards in all.
    expect(body.match(/<h3[^>]*><a[^>]*href="\/gh\/skillcdn\/skills"/g)).toHaveLength(1);
    expect(body.match(/<h3/g)).toHaveLength(4);
    expect(body).not.toContain('skills/hostile"');
    // Every card carries the owner's picture; the one with a picture of its own shows it, loaded
    // lazily and without a referrer (ADR-0031).
    expect(body.match(/src="https:\/\/avatars\.example\/acme\.png"/g)).toHaveLength(4);
    expect(body.match(/src="https:\/\/pictures\.example\/useful\.png"/g)).toHaveLength(1);
    expect(body).toContain('referrerPolicy="no-referrer"');
    expect(body).not.toContain("single-skill/references");
    expect(body).not.toContain('href="/gh/SkillCDN/skills"');
    expect(body).toContain('href="/gh/skillcdn/skillcdn/skills/hostile-tools"');
    expect(body).toContain('href="/gh/skillcdn/skills@v1"');
  });

  it("leads the front page with the promise alone and the build's own showcase, every entry a real result", () => {
    for (const language of LANGUAGES) {
      const t = messagesFor(language);
      const { body, head } = renderPage("/", language);
      // The first screen is the promise and one line, with nothing to press (ADR-0130); the
      // header before it leads to the start page. The box stands with the packs, after the
      // showcase, over the address field.
      const title = body.indexOf("<h1");
      const firstScreen = body.slice(title, body.indexOf('id="agents"'));
      expect(firstScreen).toContain(t.landing.lead);
      expect(firstScreen).not.toContain("<a ");
      expect(body.slice(0, title)).toContain('href="/start"');
      expect(firstScreen).not.toContain('name="q"');
      expect(body).toContain('name="q"');
      expect(body.indexOf(t.landing.showcase.title)).toBeLessThan(body.indexOf('name="q"'));
      expect(body.indexOf('name="q"')).toBeLessThan(body.indexOf('inputMode="url"'));
      for (const id of ["deck", "site"] as const) {
        const entry = DEFAULT_SHOWCASE_MEDIA.entries[id];
        const words = t.landing.showcase.entries[id];
        expect(body, id).toContain(words.title);
        // The card leads to the pack of the skill that made the result, not to the skill and
        // not to the result.
        expect(body, id).toContain('href="/gh/skillcdn/skills"');
        expect(body, id).not.toContain(`href="${entry.address}"`);
        expect(body, id).not.toContain(`href="${localizedPath(entry.link, language)}"`);
        // A clip stands in a video over its first frame, in the cut of the page's language; a result
        // without one is its poster. (Widened, since the build's entries all carry a clip today
        // and the other branch would narrow away.)
        const media: { readonly clip: LocalizedPath | null; readonly poster: LocalizedPath } =
          entry;
        const poster = localizedPath(media.poster, language);
        if (media.clip === null) expect(body, id).toContain(`src="${poster}"`);
        else {
          expect(body, id).toContain(`src="${localizedPath(media.clip, language)}"`);
          expect(body, id).toContain(`src="${poster}" alt="" aria-hidden="true" loading="lazy"`);
          // A video's own poster is fetched with the page, wherever the card is.
          expect(body, id).not.toContain(`poster="${poster}"`);
        }
      }
      expect(body).toContain(t.landing.showcase.origins.pack);
      // The ad leads, in the cut of the page's language: its clip is loaded only when played,
      // nothing is loaded from elsewhere, and no style is written into the page, the scene of the
      // agent accounts included, for the policy to refuse.
      const ad = DEFAULT_SHOWCASE_MEDIA.entries.ad;
      expect(body).toContain(t.landing.showcase.entries.ad.title);
      expect(body).toContain(`src="${localizedPath(ad.clip, language)}"`);
      expect(body).toContain(`src="${localizedPath(ad.poster, language)}"`);
      expect(body).toContain('preload="none"');
      expect(body.indexOf(t.landing.showcase.entries.ad.title)).toBeLessThan(
        body.indexOf(t.landing.showcase.entries.deck.title),
      );
      expect(body).not.toMatch(/style="|<(?:img|video)[^>]+src="https?:/);
      // The organizations of the build, the console's board in the visitor's words, the way to
      // the console pack, the steps, the builders and the questions.
      expect(body).toContain('src="/organizations/kdxlabs.png"');
      // The promotion calls an agent account an employee, in every language.
      expect(body).not.toMatch(/에이전트 계정|agent account/i);
      // The agent accounts come first after the first screen, before the organizations, with the
      // AI apps named under them; what the scene shows is said once.
      const [said = "missing"] = t.landing.agents.scene.description.split(".");
      expect(body.split(said)).toHaveLength(2);
      expect(body.indexOf(said)).toBeLessThan(body.indexOf(t.landing.clients));
      expect(body.indexOf(t.landing.clients)).toBeLessThan(
        body.indexOf(t.landing.organizations.title),
      );
      expect(body).toContain(t.landing.console.window.columns.in_progress);
      expect(body).toContain(t.landing.console.window.tasks[0]?.title ?? "missing");
      expect(body).toContain(t.landing.console.window.description);
      // The console's bar leads to the step of the start page that brings a console up, with
      // the pack beside it; the packs come before the ways to start, which lead to that page.
      expect(body).toContain('href="/start#board"');
      expect(body).toContain(`href="${CONSOLE_PACK_ADDRESS}"`);
      expect(body.indexOf(t.landing.packs.title)).toBeLessThan(body.indexOf(t.landing.steps.title));
      expect(body).toContain(t.landing.steps.more);
      // The invitation has a single supporting sentence and call. The FAQ and the text for
      // agents carry the details. Every call leads to the same place under the same words.
      const builders = body.slice(body.indexOf('id="builders"'), body.indexOf('id="faq"'));
      expect(builders).toContain(t.landing.builders.title);
      expect(builders).toContain(`${t.landing.builders.beta}</p>`);
      expect(builders).toContain(`role="img" aria-label="${t.landing.builders.picture}"`);
      expect(builders).toContain(t.landing.builders.join);
      expect(count(builders, `href="${LINKS.builders}"`)).toBe(1);
      expect(builders).toContain(t.landing.builders.titleAccent);
      expect(builders).toContain(t.landing.builders.eyebrow);
      expect(builders).toContain(t.landing.builders.lead);
      expect(t.landing.builders.lead).toMatch(/^[^.]+\.$/);
      expect(builders).not.toContain(t.landing.builders.needs);
      for (const gain of t.landing.builders.gains) {
        expect(builders).not.toContain(gain.title);
        expect(builders).not.toContain(gain.body);
      }
      expect(t.landing.organizations.join).toBe(t.landing.builders.join);
      expect(t.landing.cta.join).toBe(t.landing.builders.join);
      for (const called of [
        t.landing.builders.join,
        t.landing.builders.title,
        t.landing.builders.titleAccent,
        t.start.choose.join.title,
      ]) {
        expect(called).not.toMatch(/wait|기다|대기/i);
      }
      // The footer has the builders' chat too, and their organization, which leave the site.
      expect(count(body, `href="${LINKS.builders}"`)).toBe(4);
      const footer = body.slice(body.indexOf("<footer"));
      expect(footer).toContain(`>${t.footer.community}</a>`);
      expect(footer).toContain(`href="${LINKS.buildersOrganization}"`);
      // Nothing counts the builders or names a year.
      expect(builders.replace(/<[^>]*>/g, " ")).not.toMatch(/100|2027|One hundred/);
      // The site names where else it is: its source, its organization, and the builders'.
      expect(head).toContain(
        `"sameAs":["${LINKS.repository}","${LINKS.organization}","${LINKS.buildersOrganization}","${LINKS.builders}"]`,
      );
      for (const item of t.landing.faq.items) expect(head).toContain(item.question);
      // The explorer has the box too, and its own list without the showcase (ADR-0028).
      const explore = renderPage("/explore", language).body;
      expect(explore).toContain('name="q"');
      expect(explore).not.toContain(t.landing.showcase.entries.ad.title);
    }
  });

  it("shows the operator's showcase and organizations on the front page instead of the build's own", () => {
    const t = messagesFor("ko");
    const { html, indexable } = renderLandingPage(
      TEMPLATE,
      request({ language: "ko", search: "?lang=ko", data: { showcase: { ready: SHOWCASE } } }),
    );
    expect(indexable).toBe(true);
    expect(html).toContain('<html lang="ko">');
    expect(html).toContain('data-prerendered="landing" data-lang="ko"');
    // The entry's words in the visitor's language, its clip and poster in that language's cut,
    // whose work it is, and its address, where the card leads rather than to its result; not
    // the build's.
    expect(html).toContain("사진 한 장으로 만드는 봄 광고");
    expect(html).toContain(`src="${MEDIA_URL("f")}"`);
    expect(html).toContain(`src="${MEDIA_URL("g")}"`);
    expect(html).not.toContain(`src="${MEDIA_URL("a")}"`);
    expect(html).not.toContain('href="https://acme.example/spring"');
    expect(html).not.toContain('href="https://acme.example/spring-ko"');
    expect(html).toContain(t.landing.showcase.origins.builder);
    expect(html).toContain('href="/gh/acme/skills"');
    expect(html).not.toContain(DEFAULT_SHOWCASE_MEDIA.entries.ad.poster);
    expect(html).not.toContain(t.landing.showcase.entries.ad.title);
    // The operator's organizations stand in the strip in place of the build's own.
    expect(html).toContain(`src="${MEDIA_URL("e")}"`);
    expect(html).toContain('href="https://acme.example"');
    expect(html).not.toContain("/organizations/kdxlabs.png");
    // The browser continues from the same answer, and the head describes the entry's clip and
    // previews the page with the entry's own picture.
    expect(html).toContain('<script type="application/json" id="skillcdn-data">');
    expect(html).toContain(`"contentUrl":"https://skills.example${MEDIA_URL("f")}"`);
    expect(html).toContain(`content="https://skills.example${MEDIA_URL("d")}"`);
    // The English page shows the entry's own files, since the cut is Korean.
    const english = renderLandingPage(
      TEMPLATE,
      request({ data: { showcase: { ready: SHOWCASE } } }),
    ).html;
    expect(english).toContain(`src="${MEDIA_URL("a")}"`);
    expect(english).toContain(`src="${MEDIA_URL("b")}"`);
    expect(english).not.toContain(`src="${MEDIA_URL("f")}"`);

    // An empty showcase is the build's own, as the prerendered page has it.
    const empty = renderLandingPage(
      TEMPLATE,
      request({ data: { showcase: { ready: { items: [], organizations: [] } } } }),
    ).html;
    expect(empty).toContain(
      `src="${localizedPath(DEFAULT_SHOWCASE_MEDIA.entries.ad.poster, "en")}"`,
    );
    expect(empty).toContain(defaultShowcase()[0]?.texts.en?.title ?? "missing");
    expect(empty).toContain('src="/organizations/kdxlabs.png"');
  });

  it("shows the sections the deployment lists, and the search box only where the deployment searches", () => {
    const t = messagesFor("en");
    const trimmed = renderLandingPage(
      TEMPLATE,
      request({ features: { landingSections: ["packs", "faq"], search: false }, data: {} }),
    ).html;
    expect(trimmed).not.toContain('name="q"');
    expect(trimmed).not.toContain('href="/search"');
    // Without the scene the first screen names the AI apps itself; the header still leads to the
    // start page, and nowhere leads to a search there is not.
    const [scene = "missing"] = t.landing.agents.scene.description.split(".");
    expect(trimmed).not.toContain(scene);
    expect(trimmed).toContain(t.landing.clients);
    expect(trimmed).toContain('href="/start"');
    expect(trimmed).not.toContain(t.landing.showcase.title);
    expect(trimmed).not.toContain(t.landing.console.title);
    expect(trimmed).not.toContain(t.landing.builders.title);
    expect(trimmed).not.toContain(LINKS.builders);
    expect(trimmed).not.toContain(LINKS.buildersOrganization);
    expect(trimmed).toContain(t.landing.packs.title);
    expect(trimmed).toContain(t.landing.faq.title);
    expect(trimmed).toContain(t.landing.title);
    // The console section links the deployment's console only where the deployment names one.
    const withConsole = renderLandingPage(
      TEMPLATE,
      request({ features: { consoleUrl: "https://console.example" }, data: {} }),
    ).html;
    expect(withConsole).toContain('href="https://console.example"');
    expect(withConsole).toContain(t.landing.console.pack.console);
    const withoutConsole = renderLandingPage(TEMPLATE, request({ data: {} })).html;
    expect(withoutConsole).not.toContain('href="https://console.example"');
    // A deployment that shows the organizations and the last call without the builders leads
    // no way to join them: not from the strip, not from the last call, not from the
    // footer.
    const unbuilt = renderLandingPage(
      TEMPLATE,
      request({ features: { landingSections: ["organizations", "console", "cta"] }, data: {} }),
    ).html;
    expect(unbuilt).toContain(t.landing.organizations.title);
    expect(unbuilt).toContain(t.landing.cta.title);
    expect(unbuilt).not.toContain(LINKS.builders);
    expect(unbuilt).not.toContain(LINKS.buildersOrganization);
    expect(unbuilt).toContain(`"sameAs":["${LINKS.repository}","${LINKS.organization}"]`);
    expect(unbuilt).not.toContain('id="ark"');
    // A section the deployment names that is no section is nothing, and the rest stand.
    const odd = renderLandingPage(
      TEMPLATE,
      request({ features: { landingSections: ["packs", "hero"] }, data: {} }),
    ).html;
    expect(odd).toContain(t.landing.showcase.title);
    // A page of the build rendered with the same: the explorer without the box, in the language asked.
    const explore = renderSitePage(
      TEMPLATE,
      request({
        language: "ko",
        pathname: "/explore",
        search: "?lang=ko",
        features: { search: false },
      }),
    );
    expect(explore.indexable).toBe(true);
    expect(explore.html).toContain('<html lang="ko">');
    expect(explore.html).toContain('data-prerendered="explore" data-lang="ko"');
    expect(explore.html).toContain(messagesFor("ko").explore.title);
    expect(explore.html).not.toContain('name="q"');
    // And the start page: a deployment that shows neither the console nor the agents has the
    // first way alone, without the box where it has no search.
    const start = renderSitePage(
      TEMPLATE,
      request({
        pathname: "/start",
        features: { landingSections: ["packs", "faq"], search: false },
      }),
    );
    expect(start.indexable).toBe(true);
    expect(start.html).toContain('data-prerendered="start" data-lang="en"');
    expect(start.html).toContain(t.start.steps.skills.say);
    expect(start.html).toContain("https://skills.example/gh/skillcdn/skills");
    expect(start.html).not.toContain(t.start.steps.board.title);
    expect(start.html).not.toContain(t.start.steps.team.say);
    expect(start.html).not.toContain('name="q"');
    // One way needs no row of the ways at the top.
    expect(start.html).not.toContain('href="#skills"');
    expect(start.html).not.toContain(LINKS.builders);
    // The start page of a deployment with a console and no builders has every way, and neither
    // the two ways over them nor the line beside the second step.
    const alone = renderSitePage(
      TEMPLATE,
      request({ pathname: "/start", features: { landingSections: ["console", "steps"] } }),
    ).html;
    expect(alone).toContain(t.start.steps.board.say);
    expect(alone).not.toContain(t.start.choose.join.title);
    expect(alone).not.toContain(t.start.shared.title);
    expect(alone).not.toContain(LINKS.builders);
    expect(alone).not.toContain('id="ark"');
    // One with builders and no console has the way to them alone over its one way.
    const joining = renderSitePage(
      TEMPLATE,
      request({ pathname: "/start", features: { landingSections: ["builders", "packs"] } }),
    ).html;
    expect(joining).toContain(t.start.choose.join.title);
    expect(joining).not.toContain(t.start.choose.own.title);
    expect(count(joining, `href="${LINKS.builders}"`)).toBe(2);
  });

  it("show the ways to start on a page of their own, each with what it takes and what to say", () => {
    for (const language of LANGUAGES) {
      const t = messagesFor(language);
      const start = renderPage("/start", language);
      expect(start.htmlLang).toBe(language);
      expect(start.routeName).toBe("start");
      expect(start.head).toContain(`<title data-head="">${t.meta.start.title}</title>`);
      expect(start.head).toContain("index,follow");
      expect(start.body).toContain(t.start.title);
      expect(start.body).toContain(`<span>${t.start.titleAccent}</span>`);
      // Every way in the order the router names them, at a glance at the top, each a link to its
      // step below, and then one by one: what it takes, the sentence to copy and what comes of it.
      let last = start.body.indexOf(`href="#${START_STEPS[START_STEPS.length - 1]}"`);
      for (const step of START_STEPS) {
        const words = t.start.steps[step];
        const link = start.body.indexOf(`href="#${step}"`);
        expect(link, step).toBeGreaterThan(-1);
        expect(link, step).toBeLessThanOrEqual(last);
        const at = start.body.indexOf(`id="${step}"`);
        expect(at, step).toBeGreaterThan(last);
        last = at;
        expect(start.body, step).toContain(words.title);
        expect(start.body, step).toContain(words.where);
        expect(start.body, step).toContain(words.say);
        expect(start.body, step).toContain(words.next);
        for (const need of words.needs) expect(start.body, step).toContain(need);
      }
      // The first way connects the reference pack, the second the console pack to a coding
      // agent by its own command; the search box stands in the first.
      const host = ORIGIN_PLACEHOLDER;
      expect(start.body).toContain(`${host}/gh/skillcdn/skills`);
      expect(start.body).toContain(
        `claude mcp add --transport http skillcdn-console ${host}${CONSOLE_PACK_ADDRESS}`,
      );
      expect(start.body).toContain(
        `codex mcp add skillcdn-console --url ${host}${CONSOLE_PACK_ADDRESS}`,
      );
      expect(start.body).toContain('name="q"');
      // Over the ways, the two ways to a console side by side: joining the builders, under the
      // call and the mark the front page gives it and with what it asks for, and the second
      // step. They come before the row of the ways, and the line beside the second step leads
      // to the builders too.
      const chosen = start.body.indexOf(t.start.choose.join.title);
      expect(chosen).toBeGreaterThan(-1);
      expect(chosen).toBeLessThan(start.body.indexOf('href="#skills"'));
      expect(start.body).toContain(t.start.choose.own.title);
      expect(start.body).toContain(t.start.choose.own.go(START_STEPS.indexOf("board") + 1));
      expect(start.body).toContain(`>${t.landing.builders.beta}</small>`);
      expect(start.body).toContain(t.start.choose.join.needs);
      expect(start.body).toContain(t.start.shared.title);
      // Its two calls and no other: the pane's, and the one beside the second step.
      expect(count(start.body, `</i>${t.landing.builders.join}<span`)).toBe(2);
      expect(count(start.body, `href="${LINKS.builders}"`)).toBe(3);
      // An agent account is an employee here as on the front page, and nothing is styled inline.
      expect(start.body).not.toMatch(/에이전트 계정|agent account/i);
      expect(start.body).not.toContain(' style="');
      // The front page's ways to start are the same ones, by their number and by their names.
      expect(t.landing.steps.items).toHaveLength(START_STEPS.length);
      expect(t.landing.steps.items.map((item) => item.title)).toEqual(
        START_STEPS.map((id) => t.start.steps[id].title),
      );
    }
  });

  it("exist once per language, with their content in the HTML itself", () => {
    for (const language of LANGUAGES) {
      const t = messagesFor(language);
      const landing = renderPage("/", language);
      expect(landing.htmlLang).toBe(language);
      expect(landing.routeName).toBe("landing");
      expect(landing.body).toContain(t.landing.title);
      for (const item of t.landing.faq.items) {
        expect(landing.body, item.question).toContain(item.question);
      }
      for (const step of t.landing.steps.items) {
        expect(landing.body, step.title).toContain(step.title);
        expect(landing.body, step.title).toContain(step.body);
      }
      expect(landing.head).toContain(`<title data-head="">${t.meta.landing.title}</title>`);

      const explore = renderPage("/explore", language);
      expect(explore.routeName).toBe("explore");
      expect(explore.body).toContain(t.explore.title);
    }
    expect(STATIC_PAGES.map((page) => page.path)).toEqual(["/", "/start", "/explore", "/search"]);
  });

  // A forced language holds for one page, and a visitor's own needs no word in a URL: every page
  // links to clean URLs, and the switcher still offers the URL of every language, for crawlers
  // and for sharing.
  it.each<[string, string, Language | undefined, Language]>([
    ["the default language", "", undefined, "en"],
    ["a language the URL forces", "?lang=ko", undefined, "ko"],
    ["a visitor's own language", "", "ko", "ko"],
    ["one the URL forces over a visitor's own", "?lang=en", "ko", "en"],
  ])(
    "link to each other without a language, and to the other languages, shown in %s",
    (_, search, preferred, shown) => {
      const body = renderToString(
        <App
          initialLocation={{ pathname: "/", search }}
          origin={ORIGIN_PLACEHOLDER}
          {...(preferred === undefined ? {} : { preferredLanguage: preferred })}
        />,
      );
      expect(body).toContain(messagesFor(shown).landing.title);
      expect(body).toContain('href="/explore"');
      expect(body).not.toContain('href="/explore?lang=');
      expect(body).toContain('hrefLang="en"');
      expect(body).toContain('href="/?lang=ko"');
    },
  );

  it("name the language list for whoever does not see it, where its globe may stand alone", () => {
    // On a narrow phone the header shows the globe without the language's name
    // (language-switcher.module.css): the name is an element of its own, which is what is
    // hidden there, and the control keeps the name its summary carries.
    for (const language of LANGUAGES) {
      const name = `${messagesFor(language).language.label}: ${LANGUAGE_INFO[language].label}`;
      const shown = `<span class="[^"]+">${LANGUAGE_INFO[language].label}</span>`;
      expect(renderPage("/", language).body).toMatch(
        new RegExp(`<summary aria-label="${name}">(?:(?!</summary>).)*${shown}`),
      );
    }
  });

  it("carry a placeholder where the public origin goes", () => {
    const landing = renderPage("/", "en");
    expect(landing.head).toContain(`href="${ORIGIN_PLACEHOLDER}/"`);
    // The host in front of the address field is where the origin reaches the body.
    expect(landing.body).toContain(`${ORIGIN_PLACEHOLDER.replace("https://", "")}/gh/`);
  });

  it("include a frame for pages that render in the browser, and a page for what is missing", () => {
    for (const language of LANGUAGES) {
      const t = messagesFor(language);
      const shell = renderShell(language);
      expect(shell.routeName).toBe("shell");
      expect(shell.head).toContain("noindex");
      expect(shell.body).toContain(t.nav.explore);
      expect(shell.body).not.toContain(t.landing.title);

      const missing = renderNotFound(language);
      expect(missing.routeName).toBe("not-found");
      expect(missing.head).toContain("noindex");
      expect(missing.body).toContain(t.notFound.title);
    }
  });
});

describe("the page of an address", () => {
  it("renders what the address serves, with a head that says so and the data for the browser", () => {
    const { html, indexable } = packPage({
      language: "ko",
      search: "?lang=ko",
      data: { mount: { ready: MOUNT }, browse: { ready: BROWSE } },
    });
    expect(indexable).toBe(true);
    expect(html).toContain('<html lang="ko">');
    expect(html).toContain('<title data-head="">Acme/skills | SkillCDN</title>');
    expect(html).toContain(
      '<link rel="canonical" href="https://skills.example/gh/acme/skills?lang=ko"',
    );
    expect(html).toContain('<meta name="robots" content="index,follow"');
    expect(html).toContain('data-prerendered="mount"');
    expect(html).toContain(">review<");
    // What comes from the repository is text in the page and cannot close the data element.
    expect(html).toContain("&lt;b&gt;changes&lt;/b&gt;");
    expect(html).toContain('<script type="application/json" id="skillcdn-data">');
    expect(html.slice(html.indexOf('id="skillcdn-data"')).match(/<\/script>/g)).toHaveLength(1);
    expect(html).not.toContain("<script>alert");
    // The browser continues with the origin the server rendered for.
    expect(html).toContain("skills.example/gh/acme/skills");
    // The description of the repository, then how to connect an agent: the endpoint, the steps
    // for the common clients, and what the agent is told when it connects. The address under
    // the name is for the pages that do not have the guide.
    const t = messagesFor("ko");
    expect(html).toContain("Skills for the whole team.");
    expect(html).not.toContain(t.mount.use.these);
    expect(html).toContain(t.mount.search.hint);
    expect(html).toContain('aria-describedby="mount-search-hint"');
    expect(html).toContain(t.connect.title);
    expect(html.indexOf(t.connect.title)).toBeLessThan(html.indexOf(">review<"));
    // One tab per client; the first tab's steps are in the HTML, the others render on a click.
    for (const client of Object.values(t.connect.clients)) {
      expect(html).toContain(`>${client.label}<`);
    }
    expect(html).toContain(t.connect.clients.chatgpt.steps[0]);
    // The guide says what to say first; it no longer previews the server instructions.
    expect(html).toContain(t.connect.firstMessage.label);
    expect(html).not.toContain("This server serves");
    // The owner's picture stands above the name; a repository without a picture has no frame
    // for one, and one with a picture shows it over the header (ADR-0031).
    expect(html).toContain('src="https://avatars.example/acme.png"');
    expect(html).not.toContain("pictures.example");
    const pictured = packPage({
      data: {
        mount: { ready: { ...MOUNT, image: "https://pictures.example/banner.png" } },
        browse: { ready: BROWSE },
      },
    }).html;
    expect(pictured.indexOf('src="https://pictures.example/banner.png"')).toBeLessThan(
      pictured.indexOf('src="https://avatars.example/acme.png"'),
    );
  });

  it("renders the page of a pack served from a directory of the deployment, which is at no git host", () => {
    // ADR-0071: the owner has no picture and no page, and nothing of the pack is at a git host.
    const mount: RestMount = {
      ...MOUNT,
      address: "/local/acme/handbook",
      repository: {
        host: "local",
        owner: "acme",
        name: "handbook",
        defaultBranch: "working",
        description: null,
        avatar: "",
      },
      verified: true,
    };
    const { html, indexable } = renderAddressPage(
      TEMPLATE,
      request({
        pathname: "/local/acme/handbook",
        data: { mount: { ready: mount }, browse: { ready: BROWSE } },
      }),
    );
    expect(indexable).toBe(true);
    expect(html).toContain('data-prerendered="mount"');
    expect(html).toContain('<title data-head="">acme/handbook | SkillCDN</title>');
    expect(html).toContain(
      '<link rel="canonical" href="https://skills.example/local/acme/handbook',
    );
    expect(html).toContain("skills.example/local/acme/handbook");
    expect(html).toContain(">review<");
    expect(html).not.toContain("github.com/acme/handbook");
    expect(html).not.toContain("codeRepository");
    expect(html).not.toContain('src=""');
  });

  it("says how the repository is searched, and how far its embedding has come", () => {
    const t = messagesFor("en");
    const render = (search: Extract<RestMount["index"], { status: "ready" }>["search"]) =>
      packPage({
        data: {
          mount: { ready: { ...MOUNT, index: { ...MOUNT.index, search } } },
          browse: { ready: BROWSE },
        },
      }).html;
    // By words alone, as a deployment without an embedding model says.
    const words = render({ meaning: false, embedding: null });
    expect(words).toContain(`>${t.mount.search.mode}<`);
    expect(words).toContain(`>${t.mount.search.words}<`);
    expect(words).toContain(t.mount.search.hint);
    expect(words).not.toContain(t.mount.search.meaning);
    // By words and meaning, with the embedding still going: the page says how far.
    const going = render({
      meaning: true,
      embedding: { status: "in_progress", embedded: 3, total: 12 },
    });
    expect(going).toContain(`>${t.mount.search.meaning}<`);
    expect(going).toContain(t.mount.search.embedding(3, 12));
    expect(going).toContain(t.mount.search.hintMeaning);
    // Complete: nothing to count any more.
    const done = render({ meaning: true, embedding: { status: "complete" } });
    expect(done).toContain(`>${t.mount.search.meaning}<`);
    expect(done).not.toContain("documents embedded");
    // An answer of a deployment older than the field shows no fact at all.
    const older = render(undefined);
    expect(older).not.toContain(`>${t.mount.search.words}<`);
    expect(older).not.toContain(`>${t.mount.search.meaning}<`);
  });

  it("renders a scoped folder from browse data and keeps the connection address", () => {
    const { html, indexable } = packPage({
      search: "?path=team-a",
      data: {
        mount: { ready: MOUNT },
        browse: {
          ready: {
            ...BROWSE,
            path: "team-a",
            entries: [
              {
                kind: "skill",
                path: "team-a/review/SKILL.md",
                name: "Team review",
                description: "Review this team's changes.",
                skillCount: 1,
                documentCount: 0,
                size: null,
                manifestPath: null,
                language: "en",
              },
            ],
          },
        },
      },
    });
    expect(indexable).toBe(false);
    expect(html).toContain('href="/gh/acme/skills?skill=team-a%2Freview%2FSKILL.md"');
    // The crumbs lead back to the connected address, which the folder does not change.
    expect(html).toContain('href="/gh/acme/skills"');
    expect(html).not.toContain("https://skills.example/gh/acme/skills/team-a");
    // The connection guide belongs to the page of the address, not to a folder of it; a folder
    // carries the address itself under the name, and the way to the guide.
    expect(html).toContain(">Team review<");
    expect(html).not.toContain(messagesFor("en").connect.title);
    expect(html).toContain(messagesFor("en").mount.use.these);
    expect(html).toContain('href="/gh/acme/skills#connect-title"');
  });

  it("renders one skill with its instructions, and says so when the index is not there yet", () => {
    const skill = packPage({
      search: "?skill=review%2FSKILL.md",
      data: { mount: { ready: MOUNT }, skill: { ready: SKILL } },
    });
    expect(skill.indexable).toBe(true);
    expect(skill.html).toContain("<strong>regressions</strong>");
    // One outline: the page's title is the one h1, the skill's title is under it, and the
    // document's own title is under that, at the size it was written at.
    expect(skill.html.match(/<h1[ >]/g)).toHaveLength(1);
    expect(skill.html).toMatch(/<h3 class="[^"]+">Review<\/h3>/);
    expect(skill.html).toContain("review · Acme/skills | SkillCDN");
    expect(skill.html).not.toContain(messagesFor("en").skill.translationNote);

    const t = messagesFor("en");
    const indexing = packPage({
      data: { mount: { ready: { ...MOUNT, index: { status: "indexing" } } } },
    });
    expect(indexing.indexable).toBe(false);
    expect(indexing.html).toContain(t.mount.indexing.title);
    expect(indexing.html).toContain('content="noindex,follow"');
  });

  it.each(LANGUAGES)(
    "shows a skill's own metadata apart from the page's facts, under its own heading, in %s",
    (language) => {
      const t = messagesFor(language);
      const { html } = packPage({
        language,
        search: "?skill=review%2FSKILL.md",
        data: {
          mount: { ready: MOUNT },
          skill: {
            ready: {
              ...SKILL,
              skill: {
                ...SKILL.skill,
                license: "Apache-2.0",
                metadata: { License: "MIT", [t.mount.path]: "elsewhere/SKILL.md", author: "Acme" },
              },
            },
          },
        },
      });
      const lists = [...html.matchAll(/<dl[ >][\s\S]*?<\/dl>/g)].map((match) => match[0]);
      const terms = (list: string) =>
        [...list.matchAll(/<dt[^>]*>([^<]*)<\/dt>/g)].map((match) => match[1]);
      const facts = lists.find((list) => terms(list).includes(t.skill.license)) ?? "";
      // The page's facts, each once: an author's field never stands among them.
      expect(terms(facts)).toEqual([t.mount.path, t.skill.license]);
      expect(facts).not.toContain("MIT");
      // The skill's own fields, in a list of their own under a heading that says whose they are.
      const own = lists.find((list) => terms(list).includes("author")) ?? "";
      expect(terms(own)).toEqual(["License", t.mount.path, "author"]);
      const heading = html.indexOf(`>${t.skill.metadata.replaceAll("'", "&#x27;")}<`);
      expect(heading).toBeGreaterThan(-1);
      expect(heading).toBeLessThan(html.indexOf(own));
    },
  );

  it("offers original introductions in each UI language without a repository manifest", () => {
    for (const language of LANGUAGES) {
      const { html } = packPage({
        language,
        data: {
          mount: { ready: MOUNT },
          browse: {
            ready: {
              ...BROWSE,
              overview: {
                path: "README.md",
                title: "Original introduction",
                description: "Choose a skill for the task at hand.",
              },
              entries: [
                {
                  kind: "directory",
                  path: "engineering",
                  name: "Engineering",
                  description: null,
                  skillCount: 1,
                  documentCount: 0,
                  size: null,
                  manifestPath: null,
                  language: null,
                  overviewPath: "engineering/README.md",
                },
              ],
            },
          },
        },
      });
      expect(html).toContain(messagesFor(language).mount.browse.introduction);
      expect(html).toContain("Choose a skill for the task at hand.");
      expect(html).toContain('href="/gh/acme/skills?file=README.md"');
      expect(html).toContain('href="/gh/acme/skills?file=engineering%2FREADME.md"');
      expect(html).not.toContain("file=README.ko.md");
    }
  });

  it("shows indexing for a direct README link until publication is known", () => {
    const { html } = packPage({
      search: "?file=README.md",
      data: {
        mount: { ready: { ...MOUNT, index: { status: "indexing" } } },
      },
    });
    expect(html).toContain(messagesFor("en").mount.indexing.title);
    expect(html).not.toContain(messagesFor("en").errors.generic);
    const ready = packPage({ search: "?file=README.md", data: { mount: { ready: MOUNT } } });
    expect(ready.html).not.toContain(messagesFor("en").mount.indexing.title);
    expect(ready.html).not.toContain(messagesFor("en").errors.generic);
    expect(ready.html).toContain('aria-label="Repository folders"');
    expect(ready.html).toContain(
      `<span class="visually-hidden">${messagesFor("en").common.loading}</span>`,
    );
  });

  it("labels translated skill summaries while preserving the original name and instructions", () => {
    for (const language of LANGUAGES) {
      const translated = packPage({
        language,
        search: "?skill=review%2FSKILL.md",
        data: {
          mount: { ready: MOUNT },
          skill: {
            ready: {
              ...SKILL,
              skill: {
                ...SKILL.skill,
                translations: {
                  [language]: { title: "Display review", description: "Display summary." },
                },
              },
            },
          },
        },
      });
      expect(translated.html).toContain(">Display review</h2>");
      expect(translated.html).toContain(">Display summary.</p>");
      expect(translated.html).toContain(messagesFor(language).skill.translationNote);
      expect(translated.html).toContain("<dd>review</dd>");
      expect(translated.html).toContain("<strong>regressions</strong>");
    }
  });

  it("labels a description-only translation in search and keeps original-language search guidance", () => {
    const t = messagesFor("en");
    const { html } = packPage({
      search: "?q=review",
      data: {
        mount: { ready: MOUNT },
        find: {
          ready: {
            status: "ready",
            query: "review",
            path: "",
            nextCursor: null,
            totals: null,
            items: [
              {
                kind: "skill",
                name: "review",
                directory: "review",
                description: "Reviews changes.",
                translations: { en: { title: null, description: "Display summary." } },
                files: [],
                moreFiles: 0,
              },
            ],
          },
        },
      },
    });
    expect(html).toContain(">review</span>");
    expect(html).toContain(">Display summary.</span>");
    expect(html).toContain(t.skill.translationNote);
    expect(html).toContain(t.mount.search.hint);
    expect(html).toContain('href="/gh/acme/skills?skill=review%2FSKILL.md"');
  });

  it("shows the sections of a document that matched, each opening the file at its heading", () => {
    const t = messagesFor("en");
    const { html } = packPage({
      search: "?q=late+fee",
      data: {
        mount: { ready: MOUNT },
        find: {
          ready: {
            status: "ready",
            query: "late fee",
            path: "",
            nextCursor: null,
            totals: null,
            ranking: { meaning: true, reranked: false },
            items: [
              {
                kind: "document",
                path: "docs/invoicing.md",
                title: "Invoicing",
                summary: "How invoices go out.",
                skillDirectory: null,
                sections: [
                  {
                    heading: ["Invoicing", "Late fees"],
                    offset: 1200,
                    length: 300,
                    excerpt: "A late fee is a fixed amount added after the due date.",
                  },
                  { heading: [], offset: 0, length: 80, excerpt: null },
                ],
              },
            ],
          },
        },
      },
    });
    expect(html).toContain(`aria-label="${t.mount.search.sections}"`);
    expect(html).toContain(">Invoicing › Late fees<");
    expect(html).toContain(">A late fee is a fixed amount added after the due date.<");
    expect(html).toContain('href="/gh/acme/skills?file=docs%2Finvoicing.md&amp;at=1200"');
    expect(html).toContain(`>${t.mount.search.sectionStart}<`);
    expect(html).toContain('href="/gh/acme/skills?file=docs%2Finvoicing.md&amp;at=0"');
  });

  it("explains an address that is nothing, or not an address, with the status left to the server", () => {
    const t = messagesFor("en");
    const missing = renderAddressPage(
      TEMPLATE,
      request({
        pathname: "/gh/acme/none",
        data: {
          mount: { error: { status: 404, code: "mount.repo_not_found", message: "Not there." } },
        },
      }),
    );
    expect(missing.indexable).toBe(false);
    expect(missing.html).toContain("Not there.");
    const bad = renderAddressPage(
      TEMPLATE,
      request({ language: "fr", pathname: "/gh/acme/skills.git", data: {} }),
    );
    expect(bad.indexable).toBe(false);
    expect(bad.html).toContain('<html lang="en">');
    expect(bad.html).toContain('data-prerendered="bad-address"');
    expect(bad.html).toContain(t.address.invalid);
  });

  it("says that a private pack of the server's own is one, and that its AI app reads it with a token (ADR-0180)", () => {
    for (const language of LANGUAGES) {
      const t = messagesFor(language);
      const { html, indexable } = renderAddressPage(
        TEMPLATE,
        request({
          language,
          pathname: "/local/harbour/handbook",
          data: {
            mount: {
              ready: {
                ...MOUNT,
                address: "/local/harbour/handbook",
                repository: {
                  ...MOUNT.repository,
                  host: "local",
                  owner: "harbour",
                  name: "handbook",
                  avatar: "",
                  visibility: "private",
                },
              },
            },
            browse: { ready: BROWSE },
          },
        }),
      );
      expect(indexable).toBe(false);
      expect(html).toContain(`title="${t.privatePack.hint}"`);
      expect(html).not.toContain(t.mount.privateHint);
      // Not the git host's sign-in: a token, which the account page makes.
      expect(html).toContain(t.connect.privatePack.title);
      expect(html).toContain('href="/account/tokens"');
      expect(html).not.toContain(t.connect.private.title);
      expect(html).not.toContain(t.connect.private.signIn.chatgpt);
    }
  });

  it("names a pack of the server's own a pack, and gives it no branch", () => {
    const named = {
      path: "SKILLCDN.md",
      name: "Harbour handbook",
      description: "How the harbour works.",
      language: null,
      translations: {},
    };
    for (const language of LANGUAGES) {
      const t = messagesFor(language);
      const page = (address: string, repository: RestMount["repository"]) =>
        renderAddressPage(
          TEMPLATE,
          request({
            language,
            pathname: address,
            data: {
              mount: {
                ready: {
                  ...MOUNT,
                  address,
                  repository,
                  index: { ...MOUNT.index, manifest: named },
                },
              },
              browse: { ready: BROWSE },
            },
          }),
        ).html;
      const local = page("/local/harbour/handbook", {
        ...MOUNT.repository,
        host: "local",
        owner: "harbour",
        name: "handbook",
        defaultBranch: "working",
        avatar: "",
      });
      expect(local).toContain(`>${t.mount.pack}</span><code>harbour/handbook</code>`);
      expect(local).not.toContain(`>${t.mount.repository}</span>`);
      expect(local).not.toContain(`>${t.mount.defaultBranch}</span>`);
      expect(local).not.toContain("<code>working</code>");
      expect(local).toContain(`>${t.mount.browse.titlePack}</h2>`);
      expect(local).toContain(`aria-label="${t.mount.browse.breadcrumbPack}"`);
      // A repository of a git host keeps its words and its branch.
      const hosted = page("/gh/acme/skills", MOUNT.repository);
      expect(hosted).toContain(`>${t.mount.repository}</span><code>Acme/skills</code>`);
      expect(hosted).toContain(`>${t.mount.defaultBranch}</span><code>main</code>`);
      expect(hosted).toContain(`>${t.mount.browse.title}</h2>`);
      expect(hosted).not.toContain(t.mount.browse.titlePack);
    }
  });

  it("says that a private repository is one, and what its AI app has to do to read it", () => {
    for (const language of LANGUAGES) {
      const t = messagesFor(language);
      const shown = (visibility: "public" | "private") =>
        packPage({
          language,
          data: {
            mount: { ready: { ...MOUNT, repository: { ...MOUNT.repository, visibility } } },
            browse: { ready: BROWSE },
          },
        });
      const mine = shown("private");
      // Nobody else may find it, and nothing about it is offered to a search engine.
      expect(mine.indexable).toBe(false);
      expect(mine.html).toContain('<meta name="robots" content="noindex,follow"');
      expect(mine.html).not.toContain("/social/gh/acme/skills");
      expect(mine.html).toContain(`>${t.mount.private}<`);
      // The guide says the app signs in, and gives the steps that differ for that.
      expect(mine.html).toContain(t.connect.private.title);
      expect(mine.html).toContain(t.connect.private.signIn.chatgpt);
      expect(mine.html).toContain(t.connect.private.steps.chatgpt);
      expect(mine.html).not.toContain(t.connect.clients.chatgpt.steps[1]);
      // And where an agent that cannot sign in gets a token for this very repository.
      expect(mine.html).toContain('href="/account/tokens?repository=%2Fgh%2Facme%2Fskills"');
      expect(mine.html).toContain(t.connect.private.headlessAction);

      const everyones = shown("public");
      expect(everyones.indexable).toBe(true);
      expect(everyones.html).not.toContain(`>${t.mount.private}<`);
      expect(everyones.html).not.toContain(t.connect.private.title);
      expect(everyones.html).not.toContain("/account/tokens");
      expect(everyones.html).toContain(t.connect.clients.chatgpt.steps[1]);
    }
  });

  it("renders the frame of the pages the browser fills in, for nobody in particular", () => {
    for (const language of LANGUAGES) {
      const t = messagesFor(language);
      for (const [pathname, routeName] of [
        ["/account", "account"],
        ["/account/repositories", "account"],
        ["/oauth/consent", "consent"],
        ["/connect", "connect"],
        ["/connect/ABCD-EFGH", "connect"],
      ] as const) {
        const { html, indexable } = renderAddressPage(
          TEMPLATE,
          request({
            language,
            pathname,
            search: pathname === "/oauth/consent" ? "?request=sealed" : "",
            data: {},
          }),
        );
        expect(indexable, pathname).toBe(false);
        expect(html, pathname).toContain(`data-prerendered="${routeName}"`);
        expect(html, pathname).toContain('<meta name="robots" content="noindex,follow"');
        // The server does not know who asks: nothing of a person's is in the document, and the
        // header has no way to sign in until the browser has asked whether there is one. The
        // page that asks for a code asks everyone, so it stands complete.
        expect(html, pathname).toContain(
          pathname === "/connect" ? t.connectCommand.enter.title : t.common.loading,
        );
        expect(html, pathname).not.toContain(t.auth.signIn);
        expect(html, pathname).toContain('id="skillcdn-data">{}</script>');
      }
    }
  });

  it("renders no sign-in dialog, whatever the URL asks: the server does not know who is there", () => {
    for (const language of LANGUAGES) {
      const t = messagesFor(language);
      const { html } = renderAddressPage(
        TEMPLATE,
        request({ language, pathname: "/account", search: "?sign_in=denied", data: {} }),
      );
      expect(html).toContain('data-prerendered="account"');
      // One document for everyone, signed in or not: the dialog and its way out to the git
      // host appear once the browser knows that nobody is.
      expect(html).not.toContain("<dialog");
      expect(html).not.toContain(t.auth.dialog.title);
      expect(html).not.toContain(t.auth.continueWith);
      expect(html).not.toContain("/auth/gh/login");
    }
  });

  it("renders the page of an account with what the host shows everyone, for a crawler to read", () => {
    const render = (language: string, data: Parameters<typeof renderAddressPage>[1]["data"]) =>
      renderAddressPage(TEMPLATE, request({ language, pathname: "/gh/Acme", data }));
    for (const language of LANGUAGES) {
      const t = messagesFor(language);
      const { html, indexable } = render(language, { owner: { ready: OWNER } });
      expect(indexable).toBe(true);
      expect(html).toContain('data-prerendered="owner"');
      // Named as the host spells it, however the path was typed.
      expect(html).toContain('<title data-head="">Acme | SkillCDN</title>');
      // The page itself is in the document, not a frame that waits for the browser.
      expect(html).not.toContain(t.common.loading);
      expect(html).toContain("Acme, Inc.");
      expect(html).toContain(t.owner.indexed);
      expect(html).toContain("Notes nobody has opened here yet.");
      // What is indexed and holds skills is linked for anyone to follow. The rest of the host's
      // list is a way in for a person: a crawler that followed it would have everything indexed.
      const anchor = (href: string) => new RegExp(`<a [^>]*href="${href}"[^>]*>`).exec(html)?.[0];
      expect(anchor("/gh/acme/skills")).toBeDefined();
      expect(anchor("/gh/acme/skills")).not.toContain("nofollow");
      expect(anchor("/gh/acme/notes")).toContain('rel="nofollow"');
      // The browser continues from the answer the server rendered with.
      expect(html).toContain('"owner /gh/acme":{"ready":');
    }

    // Before anything is known the page is its frame, named as its path writes it; an account
    // that is not there is a page that says so. Neither is one to find.
    const frame = render("en", {});
    expect(frame.indexable).toBe(false);
    expect(frame.html).toContain('<title data-head="">acme | SkillCDN</title>');
    const missing = render("en", {
      owner: {
        error: { status: 404, code: "owner.not_found", message: "The account was not found." },
      },
    });
    expect(missing.indexable).toBe(false);
    expect(missing.html).toContain(messagesFor("en").owner.notFound.title);
  });

  it("renders a URL without a language in the one the server chose for the request", () => {
    const t = messagesFor("ko");
    const { html } = packPage({
      language: "ko",
      data: { mount: { ready: MOUNT }, browse: { ready: BROWSE } },
    });
    expect(html).toContain('<html lang="ko">');
    expect(html).toContain('data-prerendered="mount" data-lang="ko"');
    expect(html).toContain(t.connect.title);
    // It is the Korean page, whichever URL served it.
    expect(html).toContain(
      '<link rel="canonical" href="https://skills.example/gh/acme/skills?lang=ko"',
    );
  });

  it("is written into the same document as every prerendered page", () => {
    const html = renderDocument(TEMPLATE, renderPage("/", "ko"));
    expect(html).toContain('<html lang="ko">');
    // The root says what it holds, where no script before the app changes it.
    expect(html).toContain('data-prerendered="landing" data-lang="ko"');
    expect(html).not.toContain("<!--app-");
    expect(html).not.toContain("skillcdn-data");
  });

  it("writes repository text that looks like a replacement pattern as it is", () => {
    // `$&`, `$'` and the like mean something to a string replacement; a page must not.
    const patterns = "Prices in $& and $` or $' for $$1 $<name>";
    const html = renderDocument(TEMPLATE, {
      htmlLang: "en",
      head: `<title>${patterns}</title>`,
      body: `<p>${patterns}</p>`,
      routeName: "landing",
    });
    expect(html).toContain(`<title>${patterns}</title>`);
    expect(html).toContain(`<p>${patterns}</p>`);
    expect(html.match(/<head>/g)).toHaveLength(1);
    expect(html.match(/<body>/g)).toHaveLength(1);

    const address = packPage({
      data: {
        mount: {
          ready: {
            ...MOUNT,
            repository: { ...MOUNT.repository, description: patterns },
          },
        },
      },
    });
    // The same text once as JSON for the browser (with `<` escaped) and once as HTML.
    expect(address.html).toContain('"description":"Prices in $& and $` or $\' for $$1 $');
    expect(address.html).toContain("Prices in $&amp; and $` or $&#x27; for $$1 $&lt;name&gt;");
    expect(address.html.match(/<body>/g)).toHaveLength(1);
  });
});

describe("a page of the deployment's own", () => {
  const ENGLISH = {
    title: "Terms of service",
    body: "Be **kind**, and read the [privacy policy](/privacy).\n\n## Scope\n\nEverything here.",
  };
  const TERMS: RestLegalDocument = {
    kind: "terms",
    revised: "2026-10-01",
    texts: { en: ENGLISH, ko: { title: "이용약관", body: "친절하세요." } },
  };

  it("renders the document as Markdown in the visitor's language, with a head that says so", () => {
    const { html, indexable } = renderLegalPage(
      TEMPLATE,
      request({ pathname: "/terms", data: { legal: { ready: TERMS } } }),
    );
    expect(indexable).toBe(true);
    expect(html).toContain('data-prerendered="legal" data-lang="en"');
    expect(html).toContain(">Terms of service</h1>");
    expect(html).toContain("<strong>kind</strong>");
    expect(html).toContain('href="/privacy"');
    // The operator's sections sit right under the page's own title, as deploy/README.md shows
    // them written.
    expect(html).toContain(">Scope</h2>");
    expect(html).toContain(messagesFor("en").legal.revised("2026-10-01"));
    expect(html).toContain('<title data-head="">Terms of service | SkillCDN</title>');
    expect(html).toContain('<script type="application/json" id="skillcdn-data">');
    // The visitor's language when it was written in it, else the default language.
    const korean = renderLegalPage(
      TEMPLATE,
      request({
        language: "ko",
        pathname: "/terms",
        search: "?lang=ko",
        data: { legal: { ready: TERMS } },
      }),
    ).html;
    expect(korean).toContain(">이용약관</h1>");
    expect(korean).toContain("친절하세요.");
    expect(korean).not.toContain("<strong>kind</strong>");
    const fallback = renderLegalPage(
      TEMPLATE,
      request({
        language: "ko",
        pathname: "/terms",
        search: "?lang=ko",
        data: { legal: { ready: { ...TERMS, texts: { en: ENGLISH } } } },
      }),
    ).html;
    expect(fallback).toContain(">Terms of service</h1>");
    expect(fallback).toContain('<html lang="ko">');
  });

  it("is not there when it has not been written", () => {
    const { html, indexable } = renderLegalPage(
      TEMPLATE,
      request({
        pathname: "/privacy",
        data: {
          legal: {
            error: {
              status: 404,
              code: "legal.not_found",
              message: "This page has not been written.",
            },
          },
        },
      }),
    );
    expect(indexable).toBe(false);
    expect(html).toContain(messagesFor("en").notFound.title);
    expect(html).toContain('content="noindex,follow"');
    expect(html).toContain('<title data-head="">Privacy | SkillCDN</title>');
  });
});

describe("the documentation", () => {
  it("is prerendered per language around pages written in English, listed and outlined", () => {
    expect(DOCS_ROUTES[0]?.path).toBe("/docs");
    expect(DOCS_ROUTES.map((route) => route.path)).toContain("/docs/format");
    expect(DOCS_ROUTES.every((route) => route.alternates.join() === "en")).toBe(true);
    for (const language of LANGUAGES) {
      const t = messagesFor(language);
      const index = renderPage("/docs", language);
      expect(index.routeName).toBe("docs");
      expect(index.body).toContain(t.docs.title);
      expect(index.body).toContain('href="/docs/format"');
      // A section of the index is where the breadcrumbs of its pages point.
      expect(index.body).toContain('<section id="reference"');

      const page = renderPage("/docs/format", language);
      expect(page.routeName).toBe("docs");
      expect(page.body).toContain(">The SkillCDN Format</h1>");
      // The text is English; a frame in another language says so, and marks the text.
      if (language === "en") {
        expect(page.body).not.toMatch(/<article[^>]*lang=/);
        expect(page.body).not.toContain(t.docs.inEnglish);
      } else {
        expect(page.body).toMatch(/<article[^>]*lang="en"/);
        expect(page.body).toContain(t.docs.inEnglish);
      }
      // The specification is long, so it is split (ADR-0188): the page lists its sections, each
      // a page under its path, and keeps the one too short to stand alone. Headings carry their
      // ids, the outline points at them, links to other pages are the site's own, and the page
      // says where it is edited and where its Markdown is.
      expect(page.body).toContain('href="/docs/format/licenses"');
      expect(page.body).not.toContain('id="licenses"');
      expect(page.body).toContain('id="open-questions"');
      expect(page.body).toContain('href="#open-questions"');
      expect(page.body).not.toMatch(/href="[^"]*\.\.\//);

      // A section's page: its own title under the page it is part of, its own outline and
      // Markdown, and the same file to edit.
      const part = renderPage("/docs/format/the-format", language);
      expect(part.routeName).toBe("docs");
      expect(part.body).toContain(">The format</h1>");
      expect(part.body).toContain('href="/docs/format">The SkillCDN Format</a>');
      expect(part.body).toContain('id="required"');
      expect(part.body).toContain('href="#required"');
      expect(part.body).toContain('href="/docs/tools');
      expect(part.body).toContain('href="/docs/format/the-format.md"');
      expect(part.body).toContain(
        "github.com/skillcdn/skillcdn/edit/main/docs/specs/skill-repo.md",
      );
      expect(part.body).not.toMatch(/href="[^"]*\.\.\//);
      expect(part.head).toContain(
        `<link rel="canonical" href="${ORIGIN_PLACEHOLDER}/docs/format/the-format"`,
      );
      // Its heading is the first of the page's own: a section under it is one level down.
      expect(part.body).toMatch(/<h2[^>]*id="required"/);
      expect(page.body).toContain('href="/docs/format.md"');
      expect(page.body).toContain(
        "github.com/skillcdn/skillcdn/edit/main/docs/specs/skill-repo.md",
      );
      expect(page.body).toContain('aria-current="page"');
    }
  });

  it("gives every page one title, which names it", () => {
    // A reader that takes the first `<title>` of the markup has to find the page's own: the
    // mark in the footer names the site with a label, and draws no title of its own. The build
    // checks every page it writes; these are one of each kind.
    const paths = ["/", "/start", "/explore", "/docs", "/docs/console", "/docs/format/licenses"];
    for (const language of LANGUAGES) {
      for (const path of paths) {
        const page = renderPage(path, language);
        const titles = `${page.head}${page.body}`.match(/<title[\s>]/g) ?? [];
        expect(titles, path).toHaveLength(1);
      }
    }
    expect(renderPage("/docs/console", "en").head).toContain(
      `<title data-head="">${messagesFor("en").docs.pageTitle("The console")}</title>`,
    );
  });

  // The index, a page of its own and a section of a split page.
  it.each(["/docs", "/docs/use-skills", "/docs/format/the-format"])(
    "names the documentation's own pack on %s where the deployment serves it",
    (path) => {
      const address = `${ORIGIN_PLACEHOLDER}${DOCS_PACK_ADDRESS}`;
      for (const language of LANGUAGES) {
        const page = renderPage(path, language);
        expect(page.body, language).toContain(messagesFor(language).docs.pack.lead);
        // The address is the one link of the line: the page it opens says how an app is connected.
        expect(page.body, language).toContain(`>${address}</a></p>`);
        expect(page.body, language).toContain(`href="${DOCS_PACK_ADDRESS}"`);
      }
      // A deployment with no git host serves no such address, and says nothing of it.
      const closed = renderSitePage(
        TEMPLATE,
        request({ pathname: path, features: { gitHost: false } }),
      ).html;
      expect(closed).toContain("</h1>");
      expect(closed).not.toContain(messagesFor("en").docs.pack.lead);
      expect(closed).not.toContain(DOCS_PACK_ADDRESS);
    },
  );

  it("has a section for the console, with the page that says where it starts", () => {
    expect(DOCS_ROUTES.map((route) => route.path)).toContain("/docs/console");
    for (const language of LANGUAGES) {
      const t = messagesFor(language);
      const index = renderPage("/docs", language);
      expect(index.body).toContain('<section id="console"');
      expect(index.body).toContain(t.docs.sections.console);
      const page = renderPage("/docs/console", language);
      expect(page.body).toContain(">The console</h1>");
      expect(page.body).toContain("https://skillcdn.ai/gh/skillcdn/console");
      expect(page.body).toContain("https://github.com/skillcdn/console/blob/main/docs/start.md");
    }
  });

  it("serves the Markdown of each page beside it, and many pages in one file", () => {
    // Every page has its Markdown, and says where the page is; every page names its Markdown.
    expect(DOCS_SOURCES.map((source) => source.path).sort()).toEqual(
      DOCS_ROUTES.flatMap((route) => (route.markdown === undefined ? [] : [route.markdown])).sort(),
    );
    expect(DOCS_ROUTES.filter((route) => route.markdown === undefined).map((r) => r.path)).toEqual([
      "/docs",
    ]);
    for (const source of DOCS_SOURCES) {
      expect(`${source.canonical}.md`, source.path).toBe(source.path);
      expect(source.file, source.path).toBe(source.path.slice(1));
    }
    // A split page's Markdown is its outline, which leads to the Markdown of each section.
    const format = DOCS_SOURCES.find((source) => source.path === "/docs/format.md");
    expect(format?.text.startsWith("# Spec: the SkillCDN Format")).toBe(true);
    expect(format?.text).toContain(`- [Licenses](${ORIGIN_PLACEHOLDER}/docs/format/licenses.md): `);
    expect(format?.text).not.toContain("## Licenses");
    const part = DOCS_SOURCES.find((source) => source.path === "/docs/format/the-format.md");
    expect(
      part?.text.startsWith(
        `# The SkillCDN Format: The format\n\nPart of [The SkillCDN Format](${ORIGIN_PLACEHOLDER}/docs/format.md).\n`,
      ),
    ).toBe(true);
    expect(part?.text).toContain(`](${ORIGIN_PLACEHOLDER}/docs/tools`);

    // Every page in one file: a split page whole, as its file has it, under its one address.
    const full = renderLlmsFullTxt();
    expect(full).toContain(`Source: ${ORIGIN_PLACEHOLDER}/docs/format.md`);
    expect(full).not.toContain(`Source: ${ORIGIN_PLACEHOLDER}/docs/format/`);
    expect(full).toContain("# Spec: the SkillCDN Format");
    expect(full).toContain("\n## Licenses\n");
    expect(full.indexOf("# Use skills from your AI")).toBeLessThan(
      full.indexOf("# Spec: the SkillCDN Format"),
    );

    // The guides alone (ADR-0189): each of them whole, none of the specifications, and short
    // enough for a tool that fetches a page to hand over in one piece.
    const guides = renderLlmsGuidesTxt();
    const section = DOCS_SECTIONS.find((entry) => entry.id === "guides");
    expect(section?.pages.length).toBeGreaterThan(3);
    for (const page of section?.pages ?? []) {
      expect(guides, page.slug).toContain(`Source: ${ORIGIN_PLACEHOLDER}/docs/${page.slug}.md`);
    }
    expect(guides.match(/^Source: /gm)).toHaveLength(section?.pages.length ?? 0);
    expect(guides).not.toContain("# Spec: ");
    expect(guides).not.toContain("</");
    expect(new TextEncoder().encode(guides).length).toBeLessThan(100_000);
  });

  it("writes the words of the card of a page, and of the index", () => {
    expect(docsSocialCard("ko", "https://skills.example", "format")).toMatchObject({
      kicker: "문서",
      title: "The SkillCDN Format",
      subtitle: "skills.example/docs/format",
      badges: ["레퍼런스"],
      avatar: "",
      verified: false,
      siteName: "SkillCDN",
    });
    expect(docsSocialCard("en", "https://skills.example", "")).toMatchObject({
      kicker: "SkillCDN",
      title: "Documentation",
      subtitle: "skills.example/docs",
      badges: [],
    });
    // A section's page is named with the page it is part of.
    expect(docsSocialCard("en", "https://skills.example", "format/the-format")).toMatchObject({
      kicker: "Documentation · The SkillCDN Format",
      title: "The format",
      subtitle: "skills.example/docs/format/the-format",
      badges: ["Reference"],
    });
    expect(docsSocialCard("fr", "https://skills.example", "nothing")).toBeUndefined();
    expect(docsSocialCard("en", "https://skills.example", "format/nothing")).toBeUndefined();
  });
});

describe("the page of a search across the packs", () => {
  const found: RestSearch = {
    status: "ready",
    query: "release notes",
    packs: 3,
    items: [
      {
        address: "/gh/acme/skills",
        repository: "Acme/skills",
        pack: { kind: "skills", verified: true, skills: 2 },
        item: {
          kind: "skill",
          path: "skills/release-notes/SKILL.md",
          name: "release-notes",
          directory: "skills/release-notes",
          description: "Writes the notes of a release.",
          translations: { ko: { title: "릴리스 노트", description: "릴리스의 노트를 씁니다." } },
          files: [],
          moreFiles: 0,
        },
      },
      {
        address: "/gh/acme/handbook",
        repository: "Acme/handbook",
        pack: { kind: "documents", verified: false, skills: 0 },
        item: {
          kind: "document",
          path: "docs/releases.md",
          title: "Releases",
          summary: null,
          skillDirectory: null,
          sections: [
            { heading: ["Releases", "2.0"], offset: 120, length: 400, excerpt: "The 2.0 release." },
          ],
        },
      },
      {
        address: "/gh/other/repo",
        repository: "other/repo",
        item: {
          kind: "document",
          path: "README.md",
          title: null,
          summary: "A readme.",
          skillDirectory: null,
        },
      },
    ],
    ranking: { meaning: true, reranked: false },
  };
  const render = (results: RestSearch, language: "en" | "ko" = "en") =>
    renderSearchPage(
      TEMPLATE,
      request({
        language,
        pathname: "/search/release%20notes",
        search: language === "ko" ? "?lang=ko" : "",
        data: { results: { ready: results } },
      }),
    );

  it("renders the results, each in its pack, and is indexable once it has enough to show", () => {
    const t = messagesFor("en");
    const { html, indexable } = render(found);
    expect(indexable).toBe(true);
    expect(html).toContain('data-prerendered="search"');
    expect(html).toContain(
      `<title data-head="">${t.meta.search.resultsTitle("release notes")}</title>`,
    );
    expect(html).toContain('<script type="application/json" id="skillcdn-data">');
    // The skill, the document at its section, the readme of a bare repository: what each is,
    // where it is, and the ways on.
    expect(html).toContain("release-notes");
    expect(html).toContain("Acme/skills");
    expect(html).toContain(t.packKinds.skills);
    expect(html).toContain(t.packKinds.documents);
    expect(html).toContain(t.packKinds.repository);
    expect(html).toContain("skill=skills%2Frelease-notes%2FSKILL.md");
    expect(html).toContain("file=docs%2Freleases.md&amp;at=120");
    expect(html).toContain("Releases › 2.0");
    expect(html).toContain('href="/gh/acme/skills?q=release+notes"');
    expect(html).toContain(t.search.actions.moreRepository);
    expect(html).toContain(t.search.found(3, 3));
    expect(html).toContain(t.search.ranking.meaning);
    // The skill in the visitor's language, as the explorer shows it.
    expect(render(found, "ko").html).toContain("릴리스 노트");
    // What is left of a search whose words ran out of time: shown, said to be that, not listed.
    const left = render({ ...found, ranking: { meaning: true, reranked: false, words: false } });
    expect(left.html).toContain(t.search.ranking.meaningAlone);
    expect(left.html).not.toContain(t.search.ranking.meaning);
    expect(left.indexable).toBe(false);
    // Fewer than a page needs: a page like any search, not one to list; none: said so.
    const few = render({ ...found, items: found.items.slice(0, 2) });
    expect(few.indexable).toBe(false);
    const none = render({ ...found, items: [] });
    expect(none.html).toContain(t.search.none);
  });

  it("marks a result in a private pack, which only whoever may read it is shown (ADR-0180)", () => {
    const t = messagesFor("en");
    const [first, ...rest] = found.items;
    if (first === undefined) {
      throw new Error("the fixture has a first result");
    }
    const mine = render({
      ...found,
      items: [
        {
          ...first,
          address: "/local/harbour/handbook",
          repository: "harbour/handbook",
          pack: { kind: "skills", verified: true, skills: 2, visibility: "private" },
        },
        ...rest,
      ],
    });
    expect(count(mine.html, `>${t.privatePack.mark}</span>`)).toBe(1);
    expect(mine.html).toContain(`title="${t.privatePack.hint}"`);
    expect(render(found).html).not.toContain(`>${t.privatePack.mark}</span>`);
  });

  it("is the page of the box alone without a term, and says what went wrong with the search", () => {
    const t = messagesFor("ko");
    const bare = renderPage("/search", "ko");
    expect(bare.routeName).toBe("search");
    expect(bare.body).toContain('name="q"');
    expect(bare.body).toContain(t.search.bare.title);
    expect(bare.head).toContain(`<title data-head="">${t.meta.search.title}</title>`);
    expect(bare.head).toContain(`rel="canonical" href="${ORIGIN_PLACEHOLDER}/search?lang=ko"`);
    const busy = renderSearchPage(
      TEMPLATE,
      request({
        pathname: "/search/release%20notes",
        data: { results: { error: { status: 503, code: "search.busy", message: "Busy." } } },
      }),
    );
    expect(busy.indexable).toBe(false);
    expect(busy.html).toContain(messagesFor("en").errors.codes["search.busy"].title);
  });
});

describe("llms.txt", () => {
  it("describes the site in plain Markdown, per language", () => {
    for (const language of LANGUAGES) {
      const t = messagesFor(language);
      const text = renderLlmsTxt(language);
      expect(text.startsWith(`# ${t.meta.siteName}\n\n> ${t.meta.landing.description}\n`)).toBe(
        true,
      );
      expect(text).toContain(`## ${t.landing.faq.title}`);
      expect(text).toContain(`${ORIGIN_PLACEHOLDER}/gh/owner/repo`);
      // What the site is, in one plain sentence, and what there is to make, with its address.
      expect(text).toContain(t.meta.landing.about);
      expect(text).toContain(`${ORIGIN_PLACEHOLDER}${REFERENCE_REPOSITORY_ADDRESS}`);
      expect(text).toContain(t.landing.showcase.entries.deck.title);
      expect(text).toContain(`${ORIGIN_PLACEHOLDER}${DEFAULT_SHOWCASE_MEDIA.entries.deck.link}`);
      expect(text).toContain(`${ORIGIN_PLACEHOLDER}${CONSOLE_PACK_ADDRESS}`);
      expect(text).toContain(`${ORIGIN_PLACEHOLDER}/search`);
      // The builders: the call, what it asks for, what a builder gets, and their questions.
      expect(text).toContain(`[${t.landing.builders.join}](${LINKS.builders})`);
      expect(text).toContain(t.landing.builders.needs);
      expect(text).toContain(t.landing.builders.gains[3]?.title ?? "missing");
      expect(text).toContain(`](${ORIGIN_PLACEHOLDER}/start`);
      const theirs = t.landing.faq.items.filter((item) => item.for === "builders");
      expect(theirs.length).toBeGreaterThan(0);
      for (const item of theirs) expect(text).toContain(item.question);
      // Where the deployment does not show them, neither they nor their questions are told of,
      // here, on the page or in what the page gives a search engine to read.
      const without = { landingSections: ["console", "faq"] } as const;
      const quiet = [
        renderLlmsTxt(language, undefined, without),
        renderLandingPage(TEMPLATE, {
          language,
          origin: "https://skills.example",
          pathname: "/",
          search: "",
          data: {},
          features: without,
        }).html,
      ];
      for (const page of quiet) {
        expect(page).toContain(t.landing.faq.items[0]?.question ?? "missing");
        expect(page).not.toContain(`](${LINKS.builders})`);
        expect(page).not.toContain(`href="${LINKS.builders}"`);
        for (const item of theirs) expect(page).not.toContain(item.question);
      }
      // The documentation, each page as Markdown with the sections of a split one under it,
      // then the files that hold many pages: the guides, short, before all of it, long.
      expect(text).toContain(`](${ORIGIN_PLACEHOLDER}/docs/format.md): `);
      expect(text).toContain(`\n  - [Licenses](${ORIGIN_PLACEHOLDER}/docs/format/licenses.md)\n`);
      expect(text).toContain(`](${ORIGIN_PLACEHOLDER}/docs/console.md): `);
      // Each says how long it is, as the build made it, so that a reader can weigh the fetch.
      const kilobytes = (file: string): number =>
        Math.round(new TextEncoder().encode(file).length / 1024);
      expect(text).toContain(
        `## Optional\n\n- [${t.docs.guidesInOne}](${ORIGIN_PLACEHOLDER}/llms-guides.txt): ${t.docs.guidesInOneNote} ${t.docs.inOneSize(kilobytes(renderLlmsGuidesTxt()))}\n- [${t.docs.allInOne}](${ORIGIN_PLACEHOLDER}/llms-full.txt): ${t.docs.allInOneNote} ${t.docs.inOneSize(kilobytes(renderLlmsFullTxt()))}\n`,
      );
      // What the site is, is said once: the first screen's line repeats the description's.
      expect(text.split(t.landing.lead).length - 1).toBeLessThanOrEqual(1);
      expect(text).not.toContain("</");
    }
  });

  it("says where an agent connects for the documentation, right after what the site is", () => {
    for (const language of LANGUAGES) {
      const t = messagesFor(language);
      const line = `${t.docs.pack.llms} ${ORIGIN_PLACEHOLDER}${DOCS_PACK_ADDRESS}\n`;
      // Before the first section, on a deployment with a landing and on one without.
      for (const features of [undefined, { landingSections: [] as string[] }]) {
        const text = renderLlmsTxt(language, undefined, features);
        expect(text).toContain(line);
        expect(text.indexOf(line)).toBeLessThan(text.indexOf("\n## "));
      }
      // A deployment with no git host serves no such address.
      expect(renderLlmsTxt(language, undefined, { gitHost: false })).not.toContain(
        DOCS_PACK_ADDRESS,
      );
    }
  });

  it("names the operator's showcase when there is one", () => {
    const text = renderLlmsTxt("en", SHOWCASE);
    expect(text).toContain(
      `- [A spring ad from one picture](${ORIGIN_PLACEHOLDER}/gh/acme/skills): Show it a picture`,
    );
    expect(text).toContain("Uses a video tool.");
    expect(text).toContain("[Make one](https://acme.example/spring)");
    expect(text).not.toContain(messagesFor("en").landing.showcase.entries.ad.title);
    // In Korean the result is the Korean cut's.
    expect(renderLlmsTxt("ko", SHOWCASE)).toContain("](https://acme.example/spring-ko)");
  });
});
