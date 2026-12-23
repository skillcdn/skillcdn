import { type Address, parseAddress, type RestLicense, type RestMount } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { buttonOf } from "../../testing/document.js";
import { REPOSITORY_MOUNT, REVIEW_SKILL } from "../../testing/packs.js";
import { markupOf } from "../../testing/page.js";
import { ACCOUNT, GIT_HOST_USER, signedIn, signedOut } from "../../testing/people.js";
import type { InitialResource } from "../api/initial-data.js";
import { resourceKeys } from "../api/keys.js";
import type { Session } from "../auth/session.js";
import { messagesFor } from "../i18n/index.js";
import { LANGUAGES, type Language } from "../i18n/languages.js";
import { MountPage, notFoundHint, offersIndexNow, PrivateHint } from "./mount.js";
import { MountFile } from "./mount-file.js";
import { MountSkill } from "./mount-skill.js";

// Who may have an address indexed now is asked of the server for a repository of a git host
// alone (ADR-0064): a pack of the deployment's own directory has no administrator there, and
// asking for one would only be answered as a name that is nothing.

const address = (written: string) => {
  const parsed = parseAddress(written);
  if (!parsed.ok) throw new Error(`not an address: ${written}`);
  return parsed.value;
};

describe("the way to have a pack indexed now", () => {
  it("is asked for on the page of a repository of a git host", () => {
    expect(offersIndexNow(address("/gh/acme/skills"), GIT_HOST_USER)).toBe(true);
    expect(offersIndexNow(address("/gh/acme/skills@v1"), GIT_HOST_USER)).toBe(true);
  });

  it("is not asked for on the page of a pack of the directory", () => {
    expect(offersIndexNow(address("/local/handbook/security"), GIT_HOST_USER)).toBe(false);
    expect(offersIndexNow(address("/local/handbook/security"), ACCOUNT)).toBe(false);
  });

  it("is not asked for an account of the installation, who is nobody at the git host", () => {
    expect(offersIndexNow(address("/gh/acme/skills"), ACCOUNT)).toBe(false);
  });

  const ADMINISTERS: InitialResource = { ready: { administers: true } };
  const DOES_NOT: InitialResource = { ready: { administers: false } };
  const REFUSED: InitialResource = {
    error: { status: 404, code: "mount.repo_not_found", message: "Not found." },
  };
  it.each<[string, Session, InitialResource, boolean]>([
    ["offered to an administrator", signedIn(GIT_HOST_USER), ADMINISTERS, true],
    ["kept from another person", signedIn(GIT_HOST_USER), DOES_NOT, false],
    ["kept from a person the server refuses", signedIn(GIT_HOST_USER), REFUSED, false],
    ["kept from someone signed out", signedOut("host"), ADMINISTERS, false],
  ])("is %s", (_who, session, answer, offered) => {
    const at = address("/gh/acme/skills");
    const html = markupOf(
      <MountPage
        origin="https://skills.example"
        address={at}
        view={{ kind: "overview", query: undefined }}
      />,
      {
        session,
        data: {
          [resourceKeys.mount(at)]: { ready: REPOSITORY_MOUNT },
          [resourceKeys.myIndex(GIT_HOST_USER.login, at)]: answer,
        },
      },
    );
    expect(html).toContain("Acme/skills");
    expect(buttonOf(html, messagesFor("en").mount.indexNow.button) !== undefined).toBe(offered);
  });
});

// While another commit's index is served, the page is the one place a person is told so
// (ADR-0068): which commit they read, which is the newest, and why that one is not served.
describe("a page served from another index than the newest commit's", () => {
  const { newest, rebuilding } = messagesFor("en").mount;
  const at = address("/gh/acme/skills");
  const page = (state: RestMount["newest"]): string =>
    markupOf(
      <MountPage
        origin="https://skills.example"
        address={at}
        view={{ kind: "overview", query: undefined }}
      />,
      { data: { [resourceKeys.mount(at)]: { ready: { ...REPOSITORY_MOUNT, newest: state } } } },
    );
  const SERVED = REPOSITORY_MOUNT.commit;
  const NEWEST = "b".repeat(40);

  it.each<[string, RestMount["newest"], string, string]>([
    [
      "the newest commit is being indexed",
      { commit: NEWEST, status: "indexing", errorCode: null },
      newest.title("aaaaaaa"),
      newest.indexing("bbbbbbb"),
    ],
    [
      "the newest commit could not be indexed",
      { commit: NEWEST, status: "failed", errorCode: "tree.too_large" },
      newest.title("aaaaaaa"),
      newest.failed("bbbbbbb", "tree.too_large"),
    ],
    [
      "this commit's index is being rebuilt",
      { commit: SERVED, status: "indexing", errorCode: null },
      rebuilding.title,
      rebuilding.body,
    ],
    [
      "this commit's index could not be rebuilt",
      { commit: SERVED, status: "failed", errorCode: "tree.too_large" },
      rebuilding.title,
      rebuilding.failed("tree.too_large"),
    ],
  ])("says that %s", (_what, state, title, body) => {
    const html = page(state);
    expect(html).toContain(title);
    expect(html).toContain(body);
  });

  it("says nothing of it when the newest is served", () => {
    const html = page(null);
    expect(html).not.toContain(newest.title("aaaaaaa"));
    expect(html).not.toContain(rebuilding.title);
  });
});

describe("the license of a pack", () => {
  const at = address("/gh/acme/skills");
  const page = (license: RestLicense): string =>
    markupOf(
      <MountPage
        origin="https://skills.example"
        address={at}
        view={{ kind: "overview", query: undefined }}
      />,
      {
        language: "ko",
        data: {
          [resourceKeys.mount(at)]: {
            ready: { ...REPOSITORY_MOUNT, index: { ...REPOSITORY_MOUNT.index, license } },
          },
        },
      },
    );

  it("is code where it is a name, and the visitor's words where there is none", () => {
    const { licenseNone, licenseUnrecognized } = messagesFor("ko").skill;
    const html = (kind: RestLicense["kind"], name: string | null) =>
      page({ kind, name, source: null });
    expect(html("permissive", "MIT")).toContain("<code>MIT</code>");
    for (const [shown, words] of [
      [html("none", null), licenseNone],
      [html("restrictive", null), licenseUnrecognized],
    ] as const) {
      expect(shown).toContain(`>${words}</span>`);
      expect(shown).not.toContain(`<code>${words}`);
    }
  });
});

describe("the page of a skill", () => {
  const at = address("/gh/acme/skills");
  const PATH = "review/SKILL.md";
  const page = (answer: InitialResource): string =>
    markupOf(<MountSkill address={at} mount={REPOSITORY_MOUNT} path={PATH} />, {
      data: { [resourceKeys.skill(at, PATH)]: answer },
    });

  it("leads to the source of a skill its license keeps, and shows none of its text", () => {
    const { skill } = REVIEW_SKILL;
    const sourceUrl = "https://github.com/Acme/skills/blob/main/review/SKILL.md";
    const license = { kind: "proprietary", name: "All rights reserved", source: null } as const;
    const shown = page({
      ready: {
        ...REVIEW_SKILL,
        skill: {
          ...skill,
          body: "The steps of a review.",
          ruleChain: [{ path: "SKILLCDN.md", body: "The rules of the house.", truncated: false }],
          files: [],
          serving: { license, full: false, sourceUrl },
        },
      },
    });
    expect(shown).toContain(skill.description);
    expect(shown).toContain("All rights reserved");
    expect(shown).toContain(`href="${sourceUrl}"`);
    expect(shown).not.toContain("The steps of a review.");
    expect(shown).not.toContain("The rules of the house.");
    // Its files are kept back with its text, which is not to say that there are none.
    const words = messagesFor("en").skill;
    expect(shown).not.toContain(words.noFiles);
    expect(shown).toContain(words.browseFiles);
  });

  it("offers each skill a name stands for, where it stands for more than one", () => {
    const html = page({
      error: {
        status: 409,
        code: "skill.ambiguous",
        message: "More than one skill.",
        directories: ["", "team/review"],
      },
    });
    expect(html).toContain('href="/gh/acme/skills?skill=SKILL.md"');
    expect(html).toContain('href="/gh/acme/skills?skill=team%2Freview%2FSKILL.md"');
  });
});

describe("the page of a file", () => {
  it("shows a Markdown file as it reads, its links in the pack and its pictures at the commit", () => {
    const at = address("/gh/acme/skills");
    const path = "docs/guide.md";
    const content =
      "---\ntitle: <b>Guide</b>\n---\n# Guide\n\n[Next](next.md) [Out](../../x.md) ![Map](../art/map.png)";
    const html = markupOf(<MountFile address={at} mount={REPOSITORY_MOUNT} path={path} />, {
      data: {
        [resourceKeys.file(at, path)]: {
          ready: {
            kind: "file",
            path,
            content,
            offset: 0,
            nextOffset: null,
            totalLength: content.length,
          },
        },
      },
    });
    // The front matter is text as it was written, neither a heading nor a rule across the page.
    expect(html).toContain("title: &lt;b&gt;Guide&lt;/b&gt;");
    expect(html).not.toContain("<hr");
    expect(html).toContain('href="/gh/acme/skills?file=docs%2Fnext.md"');
    expect(html).toContain("<span>Out</span>");
    expect(html).toContain(
      `src="https://raw.githubusercontent.com/Acme/skills/${REPOSITORY_MOUNT.commit}/art/map.png"`,
    );
  });
});

// A file the pages do not show is no dead end: it is opened where its bytes are, at its host or
// from the deployment itself (ADR-0077). One that is not there has nowhere to be opened.
describe("a file the page cannot show", () => {
  const PACK_MOUNT: RestMount = {
    ...REPOSITORY_MOUNT,
    address: "/local/acme/skills",
    repository: { ...REPOSITORY_MOUNT.repository, host: "local", owner: "acme" },
  };
  const AT_HOST = `https://github.com/Acme/skills/blob/${REPOSITORY_MOUNT.commit}/art/v%3F%231.png`;
  const HERE = "/api/v1/raw/local/acme/skills?path=art%2Fv%3F%231.png";

  it.each<[string, number, string, RestMount, string | undefined]>([
    ["one over the size that is read", 413, "file.too_large", REPOSITORY_MOUNT, AT_HOST],
    ["one that is no text", 415, "file.not_text", REPOSITORY_MOUNT, AT_HOST],
    ["one of the deployment's own pack", 415, "file.not_text", PACK_MOUNT, HERE],
    ["one that is not there", 404, "file.not_found", REPOSITORY_MOUNT, undefined],
  ])("leads to where its bytes are, or nowhere: %s", (_which, status, code, mount, link) => {
    const at = address(mount.address);
    const path = "art/v?#1.png";
    const html = markupOf(<MountFile address={at} mount={mount} path={path} />, {
      data: { [resourceKeys.file(at, path)]: { error: { status, code, message: "Not shown." } } },
    });
    const words = messagesFor("en").file.openAtSource;
    const found = html.split("<a ").find((anchor) => anchor.includes(`>${words}</a>`));
    expect(/href="([^"]*)"/.exec(found ?? "")?.[1]).toBe(link);
  });
});

// Under an address that was not found the page says what to try, never what is the case: a
// private pack and a name that is nothing are one answer (docs/specs/permissions.md). A pack of
// the directory is spoken of in its own words, with nothing of a git host.

const MEMBER = signedIn({ ...ACCOUNT, role: "member" });
const ADMINISTRATOR = signedIn({ ...ACCOUNT, role: "admin" });
const GIT_HOST_PERSON = signedIn(GIT_HOST_USER);
const PACK = address("/local/harbour/handbook");
const REPOSITORY = address("/gh/acme/skills");

const hintAt = (language: Language, at: Address, session: Session, gitHost: boolean): string =>
  markupOf(<PrivateHint address={at} />, { language, session, features: { gitHost } });

describe("what stands under an address that was not found", () => {
  it("offers a pack of the directory signing in where the installation keeps accounts", () => {
    expect(notFoundHint(PACK, false, signedOut("local"))).toBe("pack-signed-out");
    expect(notFoundHint(PACK, true, signedOut("local"))).toBe("pack-signed-out");
    // A member reads what an administrator lets them; an administrator reads every pack.
    expect(notFoundHint(PACK, false, MEMBER)).toBe("pack-signed-in");
    expect(notFoundHint(PACK, false, ADMINISTRATOR)).toBeUndefined();
  });

  it("says nothing more of a pack where signing in shows none", () => {
    // Nobody signs in, or not yet known: the answer itself is all there is.
    expect(notFoundHint(PACK, false, { status: "disabled" })).toBeUndefined();
    expect(notFoundHint(PACK, false, { status: "unknown" })).toBeUndefined();
    // A person of a git host reads no private pack of the directory by signing in.
    expect(notFoundHint(PACK, true, signedOut("host"))).toBeUndefined();
    expect(notFoundHint(PACK, true, GIT_HOST_PERSON)).toBeUndefined();
  });

  it("leaves a repository of a git host as it was, and says nothing of one where there is none", () => {
    expect(notFoundHint(REPOSITORY, true, signedOut("host"))).toBe("host-signed-out");
    expect(notFoundHint(REPOSITORY, true, GIT_HOST_PERSON)).toBe("host-signed-in");
    expect(notFoundHint(REPOSITORY, true, { status: "disabled" })).toBeUndefined();
    for (const session of [signedOut("local"), MEMBER, ADMINISTRATOR]) {
      expect(notFoundHint(REPOSITORY, false, session), session.status).toBeUndefined();
    }
  });

  it.each(LANGUAGES)("speaks of a pack, and of no git host, in %s", (language) => {
    const t = messagesFor(language);
    const visitor = hintAt(language, PACK, signedOut("local"), false);
    expect(visitor).toContain(t.auth.privatePack.signedOut);
    expect(visitor).toContain(`>${t.auth.signIn}</button>`);
    const member = hintAt(language, PACK, MEMBER, false);
    expect(member).toContain(t.auth.privatePack.signedIn);
    expect(member).not.toContain("<button");
    expect(member).not.toContain("<a ");
    for (const html of [visitor, member]) {
      expect(html).not.toContain("GitHub");
      expect(html).not.toContain(t.auth.privateSignedOut);
      expect(html).not.toContain(t.auth.privateSignedIn);
    }
    for (const sentence of Object.values(t.auth.privatePack)) {
      expect(sentence).not.toContain("GitHub");
    }
    expect(t.errors.packNotFound.title).not.toBe(t.errors.codes["mount.repo_not_found"].title);
    // Nothing stands under the answer where nothing more is to be said.
    expect(hintAt(language, PACK, { status: "disabled" }, false)).toBe("");
    expect(hintAt(language, REPOSITORY, signedOut("local"), false)).toBe("");
    // A repository of a git host is spoken of as before.
    expect(hintAt(language, REPOSITORY, signedOut("host"), true)).toContain(
      t.auth.privateSignedOut,
    );
  });
});
