import { formatAddress, parseAddress } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import {
  ACCOUNT_SECTIONS,
  accountHref,
  addressFromInput,
  browseHref,
  connectHref,
  docsHref,
  localOwnerHref,
  matchRoute,
  mountHref,
  ownerFromInput,
  ownerHref,
  startHref,
  TOKEN_REPOSITORY_PARAM,
  tokensHref,
} from "./router.js";

describe("matchRoute", () => {
  it("knows the pages that exist once per language", () => {
    expect(matchRoute("/", "")).toEqual({ name: "landing" });
    expect(matchRoute("/", "?lang=ko")).toEqual({ name: "landing" });
    expect(matchRoute("/start", "")).toEqual({ name: "start" });
    expect(matchRoute("/start/board", "")).toEqual({ name: "not-found" });
    expect(startHref()).toBe("/start");
    expect(startHref("board")).toBe("/start#board");
    expect(matchRoute("/explore", "")).toEqual({ name: "explore", front: false });
    expect(matchRoute("/explore/", "")).toEqual({ name: "not-found" });
    // Without a landing the browse page is the front page, and the pages beside a landing are
    // that page too (ADR-0168); every other page is where it was.
    const frontless = (path: string) => matchRoute(path, "", false, [], false);
    for (const path of ["/", "/start", "/explore"]) {
      expect(frontless(path), path).toEqual({ name: "explore", front: true });
    }
    expect(frontless("/search")).toEqual({ name: "search", term: undefined });
    expect(frontless("/start/board")).toEqual({ name: "not-found" });
    expect(browseHref(true)).toBe("/explore");
    expect(browseHref(false)).toBe("/");
    // The search across the packs (ADR-0075): the box alone, or the page of a term as written.
    expect(matchRoute("/search", "")).toEqual({ name: "search", term: undefined });
    expect(matchRoute("/search", "?q=x")).toEqual({ name: "search", term: undefined });
    expect(matchRoute("/search/card%20news", "")).toEqual({ name: "search", term: "card news" });
    expect(matchRoute("/search/%EC%B9%B4%EB%93%9C", "")).toEqual({ name: "search", term: "카드" });
    expect(matchRoute("/search/", "")).toEqual({ name: "not-found" });
    expect(matchRoute("/search/a/b", "")).toEqual({ name: "not-found" });
    expect(matchRoute("/search/%E0%A4%A", "")).toEqual({ name: "not-found" });
    expect(matchRoute("/searching", "")).toEqual({ name: "not-found" });
    // The deployment's own pages (ADR-0029).
    expect(matchRoute("/terms", "")).toEqual({ name: "legal", kind: "terms" });
    expect(matchRoute("/privacy", "?lang=ko")).toEqual({ name: "legal", kind: "privacy" });
    expect(matchRoute("/terms/", "")).toEqual({ name: "not-found" });
    expect(matchRoute("/nothing", "")).toEqual({ name: "not-found" });
  });

  it("knows the documentation and its pages, and nothing that is not one of them", () => {
    expect(matchRoute("/docs", "")).toEqual({ name: "docs", slug: undefined });
    expect(matchRoute("/docs", "?lang=ko")).toEqual({ name: "docs", slug: undefined });
    expect(matchRoute("/docs/format", "")).toEqual({ name: "docs", slug: "format" });
    expect(docsHref("format")).toBe("/docs/format");
    expect(docsHref()).toBe("/docs");
    for (const path of [
      "/docs/",
      "/docs/nothing",
      "/docs/format/",
      "/docs/format.md",
      "/docs/Format",
    ]) {
      expect(matchRoute(path, ""), path).toEqual({ name: "not-found" });
    }
  });

  it("reads an address and the view of it from the URL", () => {
    const overview = matchRoute("/gh/Acme/Skills@v2/ads", "?lang=ko");
    expect(overview).toMatchObject({
      name: "mount",
      address: { owner: "acme", repo: "skills", path: "ads" },
      view: { kind: "overview", query: undefined },
    });
    expect(matchRoute("/gh/acme/skills", "?q=%20review%20")).toMatchObject({
      view: { kind: "overview", query: "review" },
    });
    expect(matchRoute("/gh/acme/skills", "?skill=skills/release-notes/SKILL.md")).toMatchObject({
      view: { kind: "skill", path: "skills/release-notes/SKILL.md" },
    });
    expect(matchRoute("/gh/acme/skills", "?file=docs/a%20b.md")).toMatchObject({
      view: { kind: "file", path: "docs/a b.md" },
    });
    // A search result opens a file at a section, by the offset it named; anything else is ignored.
    expect(matchRoute("/gh/acme/skills", "?file=docs/a.md&at=120")).toMatchObject({
      view: { kind: "file", path: "docs/a.md", section: 120 },
    });
    expect(matchRoute("/gh/acme/skills", "?file=docs/a.md&at=-1")).toEqual(
      expect.objectContaining({ view: { kind: "file", path: "docs/a.md" } }),
    );
    expect(matchRoute("/gh/acme/skills", "?file=docs/a.md&at=1e3")).toEqual(
      expect.objectContaining({ view: { kind: "file", path: "docs/a.md" } }),
    );
  });

  it("says which rule a bad address breaks", () => {
    expect(matchRoute("/gh/acme/skills.git", "")).toMatchObject({
      name: "bad-address",
      error: { code: "invalid_repo" },
    });
    // One segment that is not the name of an account is an address with a part missing.
    expect(matchRoute("/gh/-acme", "")).toMatchObject({ name: "bad-address" });
    expect(matchRoute("/gh/", "")).toMatchObject({ name: "bad-address" });
  });

  it("reads one segment under the host as the page of an account", () => {
    expect(matchRoute("/gh/Acme", "?lang=ko")).toEqual({
      name: "owner",
      owner: { host: "gh", owner: "acme" },
    });
    expect(ownerHref({ host: "gh", owner: "acme" })).toBe("/gh/acme");
    // A trailing slash, or anything after the name, is an address, good or bad.
    expect(matchRoute("/gh/acme/", "")).toMatchObject({ name: "bad-address" });
    expect(matchRoute("/gh/acme/skills", "")).toMatchObject({ name: "mount" });
  });

  it("reads an address of a pack served from a directory of the deployment the same way", () => {
    // ADR-0071: `local` is a host of its own, with names as written.
    expect(matchRoute("/local/Acme/Handbook", "?file=docs/a.md")).toEqual({
      name: "mount",
      address: { host: "local", owner: "Acme", repo: "Handbook", path: "" },
      view: { kind: "file", path: "docs/a.md" },
    });
    // One segment short of a pack is the page of its owner, as written (ADR-0168).
    expect(matchRoute("/local/Acme", "")).toEqual({ name: "local-owner", owner: "Acme" });
    expect(localOwnerHref("Acme")).toBe("/local/Acme");
    expect(matchRoute("/local/acme/", "")).toMatchObject({ name: "bad-address" });
    expect(matchRoute("/local/", "")).toMatchObject({ name: "bad-address" });
    expect(matchRoute("/locale/acme/handbook", "")).toEqual({ name: "not-found" });
  });

  it("knows the sections of the account pages, each at one path", () => {
    expect(matchRoute("/account", "")).toEqual({ name: "account", section: "overview" });
    for (const section of ACCOUNT_SECTIONS) {
      expect(matchRoute(accountHref(section), "")).toEqual({ name: "account", section });
    }
    expect(accountHref()).toBe("/account");
    expect(accountHref("repositories")).toBe("/account/repositories");
    // The first section has no second path, and there are no others.
    expect(matchRoute("/account/overview", "")).toEqual({ name: "not-found" });
    expect(matchRoute("/account/", "")).toEqual({ name: "not-found" });
    expect(matchRoute("/account/billing", "")).toEqual({ name: "not-found" });
    expect(matchRoute("/accounts", "")).toEqual({ name: "not-found" });
  });

  it("sends whoever wants a token for a repository to the tokens section, with it chosen", () => {
    const at = (text: string) => {
      const parsed = parseAddress(text);
      if (!parsed.ok) {
        throw new Error(`not an address: ${text}`);
      }
      return tokensHref(parsed.value);
    };
    expect(at("/gh/acme/skills")).toBe("/account/tokens?repository=%2Fgh%2Facme%2Fskills");
    // A token is a repository's: the ref and the path of the page it was asked from are left.
    expect(at("/gh/Acme/Skills@release/1.2:docs")).toBe(at("/gh/acme/skills"));
    const [path, search] = at("/gh/acme/skills").split("?");
    expect(matchRoute(path ?? "", `?${search}`)).toEqual({ name: "account", section: "tokens" });
    expect(new URLSearchParams(search).get(TOKEN_REPOSITORY_PARAM)).toBe("/gh/acme/skills");
  });

  it("has no page to sign in on: signing in is a dialog over any page", () => {
    expect(matchRoute("/login", "")).toEqual({ name: "not-found" });
    // Where the browser leaves for the git host is the server's, not a page.
    expect(matchRoute("/auth/gh/login", "")).toEqual({ name: "not-found" });
    // What asks a page to open the dialog changes nothing about which page it is.
    expect(matchRoute("/explore", "?sign_in=open")).toEqual({ name: "explore", front: false });
    expect(matchRoute("/account/tokens", "?sign_in=denied")).toEqual({
      name: "account",
      section: "tokens",
    });
  });

  it("has one page that asks about a connecting app", () => {
    expect(matchRoute("/oauth/consent", "?request=abc")).toEqual({ name: "consent" });
    expect(matchRoute("/oauth/authorize", "")).toEqual({ name: "not-found" });
  });

  it("has one page that asks about a command, with the code of its address or without one", () => {
    expect(matchRoute(connectHref(), "")).toEqual({ name: "connect", code: undefined });
    for (const code of ["ABCD-EFGH", "a".repeat(16)]) {
      expect(matchRoute(connectHref(code), "?lang=ko")).toEqual({ name: "connect", code });
    }
    for (const path of ["/connect/", "/connect/ABCD/EFGH", `/connect/${"a".repeat(17)}`]) {
      expect(matchRoute(path, ""), path).toEqual({ name: "not-found" });
    }
  });

  it("shows the states page in development only", () => {
    expect(matchRoute("/dev/states", "", true)).toEqual({ name: "states" });
    expect(matchRoute("/dev/states", "")).toEqual({ name: "not-found" });
  });
});

describe("mountHref", () => {
  it("round-trips through matchRoute", () => {
    const parsed = addressFromInput("acme/skills@release/1.2:docs");
    if (!parsed.ok) {
      throw new Error("expected an address");
    }
    for (const view of [
      { kind: "overview", query: undefined },
      { kind: "overview", query: "blameless review" },
      { kind: "overview", query: "review", path: "marketing/skills" },
      { kind: "skill", path: "skills/release notes/SKILL.md" },
      { kind: "file", path: "docs/a&b=c?.md" },
      { kind: "file", path: "docs/a.md", section: 1200 },
    ] as const) {
      const [pathname = "", search = ""] = mountHref(parsed.value, view).split("?");
      expect(matchRoute(pathname, `?${search}`)).toEqual({
        name: "mount",
        address: parsed.value,
        view,
      });
    }
  });
});

describe("addressFromInput", () => {
  const canonical = (input: string) => {
    const parsed = addressFromInput(input);
    return parsed.ok ? formatAddress(parsed.value) : parsed.error.code;
  };

  it("accepts the ways people write a repository", () => {
    expect(canonical("acme/skills")).toBe("/gh/acme/skills");
    expect(canonical("  Acme/Skills@v2/ads ")).toBe("/gh/acme/skills@v2/ads");
    expect(canonical("/gh/acme/skills")).toBe("/gh/acme/skills");
    expect(canonical("gh/acme/skills")).toBe("/gh/acme/skills");
    expect(canonical("https://skillcdn.example/gh/acme/skills@main")).toBe("/gh/acme/skills@main");
    // A pack served from a machine is written with its host, never taken for a GitHub account.
    expect(canonical("local/packs/acme")).toBe("/local/packs/acme");
  });

  it("accepts the URL of a repository page on GitHub", () => {
    expect(canonical("https://github.com/acme/skills")).toBe("/gh/acme/skills");
    expect(canonical("https://github.com/acme/skills.git")).toBe("/gh/acme/skills");
    expect(canonical("https://github.com/acme/skills/")).toBe("/gh/acme/skills");
    expect(canonical("https://github.com/acme/skills/tree/v2")).toBe("/gh/acme/skills@v2");
    expect(canonical("https://github.com/acme/skills/tree/main/skills/ads?tab=readme#x")).toBe(
      "/gh/acme/skills@main/skills/ads",
    );
  });

  it("reports what is wrong with the rest", () => {
    expect(canonical("")).toBe("missing_repo");
    expect(canonical("acme")).toBe("missing_repo");
    expect(canonical("acme/skills/../../etc")).toBe("dot_segment");
    expect(canonical("-acme/skills")).toBe("invalid_owner");
  });
});

describe("ownerFromInput", () => {
  it("reads the name of an account, however it was written, and nothing longer", () => {
    for (const input of [
      "acme",
      " Acme ",
      "gh/acme",
      "/gh/acme/",
      "https://github.com/Acme",
      "https://github.com/acme/",
      "https://skillcdn.example/gh/acme",
    ]) {
      expect(ownerFromInput(input), input).toEqual({ host: "gh", owner: "acme" });
    }
    for (const input of ["", "acme/skills", "https://github.com/acme/skills", "-acme", "a b"]) {
      expect(ownerFromInput(input), input).toBeUndefined();
    }
  });
});
