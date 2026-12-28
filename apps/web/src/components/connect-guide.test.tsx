import { formatAddress, parseAddress, type RestMount } from "@skillcdn/core";
import type { ComponentProps } from "react";
import { describe, expect, it } from "vitest";
import { READY_INDEX, REPOSITORY_MOUNT } from "../../testing/packs.js";
import { type Around, markupOf } from "../../testing/page.js";
import { messagesFor } from "../i18n/index.js";
import { LANGUAGES, type Language } from "../i18n/languages.js";
import { previewPhase, typingClock } from "./connect-animation.js";
import {
  CLIENT_DETAILS,
  CONNECT_CLIENTS,
  type ConnectClient,
  clientConfiguration,
  clientListing,
  clientSignInCommand,
  tokenSetup,
} from "./connect-clients.js";
import {
  ClientGuide,
  ConnectGuide,
  claudeInstallLink,
  cursorInstallLink,
  listingOf,
  serverNameOf,
  vscodeInstallLink,
} from "./connect-guide.js";
import styles from "./connect-guide.module.css";
import { ConnectPreview } from "./connect-preview.js";
import { cx } from "./ui.js";
import ui from "./ui.module.css";

const ORIGIN = "https://skills.example";

const addressOf = (text: string) => {
  const parsed = parseAddress(text);
  if (!parsed.ok) throw new Error(`not an address: ${text}`);
  return parsed.value;
};

/** One step of a client's walkthrough, for a pack anyone reads if `props` say nothing else. */
const preview = (
  client: ConnectClient,
  step: number,
  props: Partial<ComponentProps<typeof ConnectPreview>> = {},
  around: Around = {},
): string =>
  markupOf(
    <ConnectPreview
      client={client}
      step={step}
      name="my-skills"
      description="Skills for tests"
      url={`${ORIGIN}/gh/acme/skills`}
      {...props}
    />,
    around,
  );

/** The guide of one client for the pack at an address, led by `listing` where there is one. */
const guideOf = (
  client: ConnectClient,
  around: Around,
  {
    address = "/gh/acme/skills",
    signIn = false,
    listing,
  }: { readonly address?: string; readonly signIn?: boolean; readonly listing?: string } = {},
): string =>
  markupOf(
    <ClientGuide
      client={client}
      origin={ORIGIN}
      address={addressOf(address)}
      name="skills"
      url={`${ORIGIN}${formatAddress(addressOf(address))}`}
      description="Skills for tests"
      signIn={signIn}
      listing={listing}
    />,
    around,
  );

describe("connection onboarding", () => {
  it.each(LANGUAGES)("ships icons and a readable, localized walkthrough in %s", (language) => {
    const t = messagesFor(language);
    const html = markupOf(
      <ConnectGuide origin={ORIGIN} address={addressOf("/gh/acme/skills")} mount={undefined} />,
      { language },
    );
    expect(html).toContain("/clients/openai.svg");
    expect(html).toContain("/clients/claude.svg");
    expect(html).toContain("/clients/cursor.svg");
    expect(html.match(/data-client="chatgpt"/g)).toHaveLength(3);
    for (const title of t.connect.clients.chatgpt.titles) {
      expect(html).toContain(`aria-label="ChatGPT — ${title}"`);
    }
    expect(html.match(/aria-current="step"/g)).toHaveLength(1);
    expect(html).toContain(t.connect.clients.chatgpt.steps[0]);
    expect(html).toContain("https://skills.example/gh/acme/skills");
    expect(html).not.toContain('style="');
    expect(html).not.toContain("<iframe");
    expect(html).not.toContain("aria-pressed=");
    for (const client of CONNECT_CLIENTS) {
      const icon = CLIENT_DETAILS[client].icon;
      if (icon !== undefined) expect(html).toContain(`/clients/${icon}.svg`);
      for (const step of [0, 1, 2]) {
        const scene = preview(client, step, {}, { language });
        const frame = scene.match(/<div[^>]*data-client="[^"]+"[^>]*>/)?.[0];
        expect(frame).not.toContain("inert");
        expect(frame).not.toContain("aria-hidden");
        expect(scene).toContain('aria-hidden="true"');
        expect(scene).not.toContain('style="');
        expect(scene).toContain(`>${t.connect.clients[client].label}<`);
        expect(scene).not.toContain("chatgpt.com");
        expect(scene).not.toContain("claude.ai");
      }
    }
  });

  it("takes a two-click scene from the first click straight to the second pointer", () => {
    expect(previewPhase(1500, "clicks")).toBe("click");
    expect(previewPhase(1600, "clicks")).toBe("action");
    expect(previewPhase(1600, "click")).toBe("type");
    expect(previewPhase(2300, "clicks")).toBe("submit");
    expect(previewPhase(3000, "clicks")).toBe("done");
    expect(previewPhase(6400, "clicks")).toBe("still");
  });

  it("fills a form in the order a person does, each press after the pointer has arrived", () => {
    expect(previewPhase(0, "fill")).toBe("type");
    expect(typingClock(0, "fill")).toBe(1520);
    expect(previewPhase(2199, "fill")).toBe("type");
    // The list is reached, then opened; its entry sought, then picked; the button aimed at, then pressed.
    expect(
      [2200, 2900, 3200, 3900, 4200, 4900, 5300].map((time) => previewPhase(time, "fill")),
    ).toEqual(["reach", "open", "seek", "pick", "aim", "submit", "done"]);
    // The typed text stays whole from the moment the pointer sets out.
    expect(typingClock(2200, "fill")).toBe(3920);
    expect(typingClock(5000, "fill")).toBe(3920);
    expect(previewPhase(6400, "fill")).toBe("still");
  });

  it("offers the complete name and address as copy targets inside the form", () => {
    const scene = preview("claude", 1, {
      name: "team-skills",
      url: "https://skills.example/gh/acme/skills@release/docs",
    });
    expect(scene).toContain('aria-label="Copy: team-skills"');
    expect(scene).toContain(
      'aria-label="Copy: https://skills.example/gh/acme/skills@release/docs"',
    );
    expect(scene).not.toContain("inert=");
  });

  it.each(LANGUAGES)(
    "offers the shell path under the clients that have a shell in %s, said as what to tell the agent",
    (language) => {
      const t = messagesFor(language);
      for (const client of ["claudeCode", "codex", "gemini", "other"] as const) {
        const html = guideOf(client, { language });
        expect(html, client).toContain(t.connect.shell.lead);
        // The pack as the command takes it, and no sign-in for a public repository.
        expect(html, client).toContain("skillcdn use gh/acme/skills");
        expect(html, client).not.toContain("skillcdn login");
        expect(html, client).toContain('href="/docs/use-skills#from-a-shell-without-mcp"');
      }
      // A private repository: the command signs in too, at this deployment.
      const withSignIn = guideOf("claudeCode", { language }, { signIn: true });
      expect(withSignIn).toContain("skillcdn login --url https://skills.example");
      expect(withSignIn).toContain(t.connect.shell.privateRest);
      // The command is installed from the public registry, or by the line the deployment names
      // where its people do not reach that one (ADR-0191).
      expect(guideOf("claudeCode", { language })).toContain("npm install -g @skillcdn/cli");
      expect(withSignIn).toContain("npm install -g @skillcdn/cli");
      const cliInstall = "npm install -g @skillcdn/cli --registry https://npm.intra.example";
      for (const signIn of [false, true]) {
        const own = guideOf("claudeCode", { language, features: { cliInstall } }, { signIn });
        expect(own).toContain(cliInstall);
        expect(own.split("npm install").length - 1).toBe(1);
        expect(own).toContain("skillcdn use gh/acme/skills");
      }
      // The apps without a shell say nothing of it.
      for (const client of ["chatgpt", "claude", "cursor", "vscode"] as const) {
        expect(guideOf(client, { language }), client).not.toContain(t.connect.shell.lead);
      }
    },
  );

  it.each(["claudeCode", "codex", "gemini"] as const)(
    "keeps %s shell and in-app commands in separate copy targets",
    (client) => {
      const scene = preview(client, 1);
      const launch = client === "claudeCode" ? "claude" : client;
      const check = client === "gemini" ? "/mcp list" : "/mcp";
      expect(scene).toContain(`aria-label="Copy: ${launch}"`);
      expect(scene).toContain(`aria-label="Copy: ${check}"`);
      expect(scene.match(/<button/g)).toHaveLength(2);
      expect(scene).not.toContain(`${launch}\n${check}`);
    },
  );

  it.each(LANGUAGES)(
    "tells every app how to sign in to a private repository, in %s",
    (language) => {
      const t = messagesFor(language);
      const url = "https://skills.example/gh/acme/private";
      const scene = (client: ConnectClient, signIn: boolean, step = 1) =>
        preview(client, step, { name: "team-skills", url, signIn }, { language });
      const p = t.connect.preview;
      // ChatGPT's list comes up on OAuth: for a private repository it is left there, and
      // nothing is chosen from it; for a public one the step is to choose no authentication.
      expect(scene("chatgpt", true)).toContain(`>${p.oauth}<`);
      expect(scene("chatgpt", true)).not.toContain(p.noAuth);
      expect(scene("chatgpt", true)).not.toContain('data-point="option"');
      expect(scene("chatgpt", false)).toContain(p.noAuth);
      expect(scene("other", true)).toContain(`>${p.oauth}<`);
      expect(scene("other", false)).toContain(`>${p.none}<`);

      // Codex signs in as the server is added, and has a shell command for when it did not;
      // Gemini CLI signs in from inside it; Claude Code offers it in the list its check
      // already opens. Each command is a copy target of its own.
      expect(clientSignInCommand("codex", "team-skills")).toBe("codex mcp login team-skills");
      expect(clientSignInCommand("gemini", "team-skills")).toBe("/mcp auth team-skills");
      expect(clientSignInCommand("claudeCode", "team-skills")).toBeUndefined();
      expect(scene("codex", true)).toBe(scene("codex", false));
      expect(scene("gemini", true)).toContain(
        `aria-label="${t.common.copy}: /mcp auth team-skills"`,
      );
      expect(scene("gemini", true)).not.toContain("/mcp list");
      expect(scene("claudeCode", true)).toBe(scene("claudeCode", false));
      expect(scene("codex", false)).not.toContain("mcp login");
      // The add command of Codex says which address the sign-in is for, where one is needed.
      expect(scene("codex", true, 0)).toContain(
        `codex mcp add team-skills --url ${url} --oauth-resource ${url}`,
      );
      expect(scene("codex", false, 0)).not.toContain("--oauth-resource");

      // Every app has a sentence that says how it starts the sign-in, and the two apps whose
      // second step names an authentication choice have that step written for a private one.
      for (const client of CONNECT_CLIENTS) {
        expect(t.connect.private.signIn[client].length, client).toBeGreaterThan(0);
      }
      expect(Object.keys(t.connect.private.steps).sort()).toEqual(["chatgpt", "other"]);
    },
  );

  it("writes what an agent is given with a token: a command where a client takes one, else the header", () => {
    const url = "https://skills.example/gh/acme/private";
    const token = "scdn_repo_example";
    expect(tokenSetup("claudeCode", "team-skills", url, token)).toBe(
      `claude mcp add --transport http team-skills ${url} --header "Authorization: Bearer ${token}"`,
    );
    // Codex reads the token from a variable, so that no file of its own holds it.
    expect(tokenSetup("codex", "team-skills", url, token).split("\n")).toEqual([
      `export SKILLCDN_TOKEN=${token}`,
      `codex mcp add team-skills --url ${url} --bearer-token-env-var SKILLCDN_TOKEN`,
    ]);
    expect(tokenSetup("other", "team-skills", url, token)).toBe(`Authorization: Bearer ${token}`);
  });

  it("keeps the mounted endpoint intact in install links and configurations", () => {
    const url = "https://skills.example/gh/acme/skills@release/1.2:docs";
    const name = "team-skills";
    const cursor = new URL(cursorInstallLink(name, url));
    expect(cursor.searchParams.get("name")).toBe(name);
    expect(JSON.parse(atob(cursor.searchParams.get("config") ?? ""))).toEqual({ url });
    expect(
      JSON.parse(decodeURIComponent(vscodeInstallLink(name, url).split("?")[1] ?? "")),
    ).toEqual({ name, type: "http", url });
    const claude = new URL(claudeInstallLink(name, url));
    expect(`${claude.origin}${claude.pathname}`).toBe("https://claude.ai/customize/connectors");
    expect(claude.searchParams.get("modal")).toBe("add-custom-connector");
    expect(claude.searchParams.get("connectorName")).toBe(name);
    expect(claude.searchParams.get("connectorUrl")).toBe(url);
    expect(JSON.parse(clientConfiguration("cursor", name, url))).toEqual({
      mcpServers: { [name]: { url } },
    });
    expect(JSON.parse(clientConfiguration("vscode", name, url))).toEqual({
      servers: { [name]: { type: "http", url } },
    });
    expect(clientConfiguration("codex", name, url)).toBe(`codex mcp add ${name} --url ${url}`);
    expect(clientConfiguration("codex", name, url, true)).toBe(
      `codex mcp add ${name} --url ${url} --oauth-resource ${url}`,
    );
    // No other client is told anything more for a server that asks to sign in.
    for (const client of ["claudeCode", "gemini", "cursor", "vscode", "other"] as const) {
      expect(clientConfiguration(client, name, url, true)).toBe(
        clientConfiguration(client, name, url),
      );
    }
    expect(clientConfiguration("claudeCode", name, url)).toBe(
      `claude mcp add --transport http ${name} ${url}`,
    );
    expect(clientConfiguration("gemini", name, url)).toBe(
      `gemini mcp add --transport http ${name} ${url}`,
    );
  });

  it("names a server after its address when its manifest's name has nothing of a slug", () => {
    const hangul = String.fromCodePoint(0xbcf4, 0xc548);
    const local = addressOf("/local/handbook/security");
    expect(serverNameOf(local, hangul)).toBe("security");
    expect(serverNameOf(addressOf("/gh/acme/skills"), hangul)).toBe("skills");
    expect(serverNameOf(addressOf("/gh/acme/skills/docs/guides"), hangul)).toBe("guides");
    expect(serverNameOf(local, "Team Skills")).toBe("team-skills");
    expect(serverNameOf(local)).toBe("security");
  });

  it("shows installation then enabled tools in Cursor, with no unexpected manual editor", () => {
    const install = preview("cursor", 0);
    const enabled = preview("cursor", 1);
    expect(install).toContain(messagesFor("en").connect.preview.install);
    expect(install).toContain("https://skills.example/gh/acme/skills");
    expect(enabled).toContain(messagesFor("en").connect.preview.enabled);
    expect(enabled).toContain("read_repo_file");
    expect(enabled).not.toContain(".cursor/mcp.json");
  });
});

describe("the lines the guide gives to run, for an address a shell reads more of", () => {
  /** The guide of one client as its reader sees the text: what the markup escapes, unescaped. */
  const guide = (language: Language, client: ConnectClient, address: string, signIn = false) =>
    guideOf(client, { language }, { address, signIn })
      .replaceAll("&#x27;", "'")
      .replaceAll("&quot;", '"')
      .replaceAll("&amp;", "&");

  it.each(LANGUAGES)(
    "spells the pack in the message for an agent with a shell in %s, or gives it to be quoted",
    (language) => {
      // `( )` as they are, and a space, `$` and `;` percent-encoded: in single quotes.
      let html = guide(language, "claudeCode", "/gh/acme/skills@feat(x)/a%20b%24c%3Bd");
      expect(html).toContain("skillcdn use 'gh/acme/skills@feat(x)/a%20b%24c%3Bd'");
      expect(html).not.toContain("skillcdn use gh/");
      // A single quote as well: in double quotes, for a private repository too.
      html = guide(language, "codex", "/gh/acme/skills@it's(x)/docs", true);
      expect(html).toContain(`skillcdn use "gh/acme/skills@it's(x)/docs"`);
      expect(html).toContain("skillcdn login --url https://skills.example");
      // A single quote beside a `!` has no spelling every shell takes: no line to run, and the
      // pack given in quotes, as data for the agent to quote for its own shell.
      html = guide(language, "other", "/gh/acme/skills@it's!/docs");
      expect(html).not.toMatch(/skillcdn use ["'g]/);
      expect(html).toContain(`"gh/acme/skills@it's!/docs"`);
      // A plain address is unchanged.
      expect(guide(language, "gemini", "/gh/acme/skills@main/docs")).toContain(
        "skillcdn use gh/acme/skills@main/docs",
      );
    },
  );

  it("spells the address in the commands of the terminal clients, or gives none and says so", () => {
    const parens = `${ORIGIN}/gh/acme/skills@feat(x)/a%20b`;
    expect(clientConfiguration("claudeCode", "skills", parens)).toBe(
      `claude mcp add --transport http skills '${parens}'`,
    );
    expect(clientConfiguration("codex", "skills", parens, true)).toBe(
      `codex mcp add skills --url '${parens}' --oauth-resource '${parens}'`,
    );
    expect(clientConfiguration("gemini", "skills", parens)).toBe(
      `gemini mcp add --transport http skills '${parens}'`,
    );
    const quote = `${ORIGIN}/gh/acme/skills@it's(x)`;
    expect(clientConfiguration("claudeCode", "skills", quote)).toBe(
      `claude mcp add --transport http skills "${quote}"`,
    );
    const none = `${ORIGIN}/gh/acme/skills@it's!`;
    for (const client of ["claudeCode", "codex", "gemini"] as const) {
      expect(clientConfiguration(client, "skills", none), client).toBeUndefined();
    }
    // A configuration file is no line of a shell.
    expect(JSON.parse(clientConfiguration("cursor", "skills", none))).toEqual({
      mcpServers: { skills: { url: none } },
    });
    // The guide then shows the address to add by hand, and says why there is no command.
    const html = guide("en", "claudeCode", "/gh/acme/skills@it's!");
    expect(html).not.toContain("claude mcp add");
    expect(html).toContain(messagesFor("en").connect.noCommand);
    expect(html).toContain(`<code>${none}</code>`);
    expect(preview("codex", 0, { url: none })).not.toContain("codex mcp add");
  });

  it("writes the address into VS Code's command with a single quote escaped inside its JSON", () => {
    const html = guide("en", "vscode", "/gh/acme/skills@it's(x)");
    const command = /code --add-mcp '[^\n<]*/.exec(html)?.[0] ?? "";
    const word = command.slice("code --add-mcp '".length);
    // One word in single quotes, with no other single quote in it to end it early.
    expect(word.endsWith("'")).toBe(true);
    expect(word.slice(0, -1)).not.toContain("'");
    expect(JSON.parse(word.slice(0, -1))).toEqual({
      name: "skills",
      type: "http",
      url: `${ORIGIN}/gh/acme/skills@it's(x)`,
    });
  });
});

describe("the page of a client's directory that a pack names as its listing (ADR-0209)", () => {
  /** A page of Claude's directory, in the shape its documentation gives. */
  const LISTED = "https://claude.ai/directory/connectors/acme-skills";
  /** An address of a directory no client of the guide keeps. */
  const UNKNOWN = "https://directory.example/connectors/acme-skills";
  const PLAIN = addressOf("/gh/acme/skills");

  /** What `/gh/acme/skills` serves when its manifest names `listings`, or says nothing of them. */
  const mountNaming = (listings?: readonly string[]): RestMount => ({
    ...REPOSITORY_MOUNT,
    index: {
      ...READY_INDEX,
      manifest: {
        path: "SKILLCDN.md",
        name: "Acme skills",
        description: "Skills for tests",
        language: null,
        translations: {},
        ...(listings === undefined ? {} : { listings: [...listings] }),
      },
    },
  });

  it.each<[string, string, string]>([
    ["the address its documentation gives", LISTED, LISTED],
    ["one with a query and a fragment", `${LISTED}?from=pack#about`, `${LISTED}?from=pack#about`],
    ["the directory itself", "https://claude.ai/directory/", "https://claude.ai/directory/"],
    ["the host in capitals", "https://CLAUDE.AI/directory/connectors/acme-skills", LISTED],
    [
      "the port of https written out",
      "https://claude.ai:443/directory/connectors/acme-skills",
      LISTED,
    ],
    [
      "segments that stay in the directory",
      "https://claude.ai/directory/./connectors/../connectors/acme-skills",
      LISTED,
    ],
    [
      "backslashes where the browser reads slashes",
      "https://claude.ai\\directory\\connectors\\acme-skills",
      LISTED,
    ],
  ])(
    "takes %s as a page of Claude's directory, as the browser reads it",
    (_what, listing, opened) => {
      expect(clientListing("claude", [listing])).toBe(opened);
    },
  );

  it.each<[string, string]>([
    ["a longer host that begins as the client's", "https://claude.ai.example.com/directory/acme"],
    ["the client's host as a folder of another", "https://example.com/claude.ai/directory/acme"],
    ["the client's host as the user of another", "https://claude.ai@example.com/directory/acme"],
    [
      "the client's host and a password before another",
      "https://claude.ai:aaaaaaaa@example.com/directory/acme",
    ],
    ["the client's host with a dot after it", "https://claude.ai./directory/acme"],
    [
      "a host with a letter of another script",
      `https://cl${String.fromCodePoint(0x430)}ude.ai/directory/acme`,
    ],
    ["a host under the client's", "https://directory.claude.ai/directory/acme"],
    ["a host that ends as the client's", "https://notclaude.ai/directory/acme"],
    ["another scheme", "http://claude.ai/directory/acme"],
    ["a scheme that runs a script", "javascript://claude.ai/directory/%0Aalert(1)"],
    ["a port", "https://claude.ai:8443/directory/acme"],
    ["a user", "https://someone@claude.ai/directory/acme"],
    ["a user and a password", "https://someone:aaaaaaaa@claude.ai/directory/acme"],
    [
      "the prefix as a query of another host",
      "https://example.com/?next=https://claude.ai/directory/acme",
    ],
    ["the prefix as a query", "https://claude.ai/?/directory/acme"],
    ["the prefix as a fragment", "https://claude.ai/#/directory/acme"],
    ["the prefix further down the path", "https://claude.ai/redirect/directory/acme"],
    ["the prefix without its slash", "https://claude.ai/directory"],
    ["the prefix in another case", "https://claude.ai/Directory/acme"],
    ["a longer first folder", "https://claude.ai/directory-of-mine/acme"],
    [
      "a path that leaves the directory again",
      "https://claude.ai/directory/../customize/connectors?modal=add-custom-connector",
    ],
    [
      "a path that leaves it by an encoded segment",
      "https://claude.ai/directory/%2e%2e/customize/connectors",
    ],
    ["a backslash before another host", "https://claude.ai\\@example.com/directory/acme"],
    ["an address without a scheme", "claude.ai/directory/acme"],
    ["an address that begins with its slashes", "//claude.ai/directory/acme"],
    ["a path alone", "/directory/acme"],
    ["nothing", ""],
  ])("takes %s as nobody's", (_what, listing) => {
    expect(clientListing("claude", [listing])).toBeUndefined();
    // Nor does it keep the next address from being found.
    expect(clientListing("claude", [listing, LISTED])).toBe(LISTED);
  });

  it("gives a client the first address that is its own, and a client without a directory none", () => {
    const second = "https://claude.ai/directory/connectors/acme-second";
    expect(clientListing("claude", [UNKNOWN, LISTED, second])).toBe(LISTED);
    expect(clientListing("claude", [UNKNOWN])).toBeUndefined();
    expect(clientListing("claude", [])).toBeUndefined();
    for (const client of CONNECT_CLIENTS) {
      if (client !== "claude") {
        expect(clientListing(client, [UNKNOWN, LISTED, second]), client).toBeUndefined();
      }
    }
  });

  it("is of the repository's own address: the page of a folder or of a version has none", () => {
    const mount = mountNaming([UNKNOWN, LISTED]);
    expect(listingOf("claude", PLAIN, mount)).toBe(LISTED);
    for (const address of [
      "/gh/acme/skills/docs",
      "/gh/acme/skills@main",
      "/gh/acme/skills@v1",
      `/gh/acme/skills@${"a".repeat(40)}`,
      "/gh/acme/skills@main/docs",
    ]) {
      expect(listingOf("claude", addressOf(address), mount), address).toBeUndefined();
    }
    // Nothing to lead with: no answer yet, no index, no manifest, or a manifest that names none.
    expect(listingOf("claude", PLAIN, undefined)).toBeUndefined();
    expect(
      listingOf("claude", PLAIN, { ...REPOSITORY_MOUNT, index: { status: "indexing" } }),
    ).toBeUndefined();
    expect(listingOf("claude", PLAIN, REPOSITORY_MOUNT)).toBeUndefined();
    expect(listingOf("claude", PLAIN, mountNaming())).toBeUndefined();
    expect(listingOf("claude", PLAIN, mountNaming([]))).toBeUndefined();
  });

  it.each(LANGUAGES)(
    "leads the tab with one action and one line, over the steps as they were, in %s",
    (language) => {
      const t = messagesFor(language);
      const without = guideOf("claude", { language });
      const led = guideOf("claude", { language }, { listing: LISTED });
      // What was there is there still after what the listing puts first: the guide opens (after
      // the pictures React asks the browser for early), and then it leads. One thing differs, and
      // nothing else to the letter: the link that fills the app's dialog is the second action
      // of the tab now, and is drawn as one.
      const open = /^(?:<link[^>]*>)*<div[^>]*>/.exec(without)?.[0] ?? "";
      const alone = without.slice(open.length);
      const first = cx(ui.button, ui.primary, styles.openLink);
      const second = cx(ui.button, ui.secondary, styles.openLink);
      expect(alone.split(first)).toHaveLength(2);
      const steps = alone.replace(first, second);
      expect(open).not.toBe("");
      expect(led.startsWith(open)).toBe(true);
      expect(led.endsWith(steps)).toBe(true);
      const lead = led.slice(open.length, led.length - steps.length);
      // One link, which opens beside the page and is marked as an address somebody else wrote.
      const links = lead.match(/<a [^>]*>/g) ?? [];
      expect(links).toHaveLength(1);
      expect(links[0]).toContain(`href="${LISTED}"`);
      expect(links[0]).toContain('target="_blank"');
      expect(links[0]).toContain('rel="noopener nofollow ugc"');
      // Its words, then one line, then the heading the steps stand under; and no other word.
      const label = t.connect.clients.claude.label;
      const arrow = String.fromCodePoint(0x2197);
      expect(lead.replace(/<[^>]*>/g, "")).toBe(
        `${t.connect.listing.open(label)}${arrow}${t.connect.listing.note}${t.connect.listing.yourself}`,
      );
      expect(lead).toMatch(/<h3[^>]*>[^<]+<\/h3>$/);
      expect(lead).not.toContain('style="');
    },
  );

  it("says what the page is in words made from the client's name, and vouches for nothing", () => {
    const en = messagesFor("en").connect.listing;
    expect(en.open("Claude")).toBe("Open in the Claude directory");
    expect(en.note).toBe("The directory page this pack names as its listing.");
    expect(en.yourself).toBe("Connect it yourself");
    for (const language of LANGUAGES) {
      const { open, note, yourself } = messagesFor(language).connect.listing;
      // A second client with a directory needs no sentence of its own.
      expect(open("Cursor"), language).toBe(open("Claude").replace("Claude", "Cursor"));
      expect(open("Cursor"), language).toContain("Cursor");
      expect(`${open("Claude")} ${note} ${yourself}`, language).not.toMatch(/verified|official/i);
    }
  });

  it.each(LANGUAGES)(
    "shows an address no client knows nowhere, and leaves every tab as it is without one, in %s",
    (language) => {
      const unclaimed = mountNaming([
        UNKNOWN,
        "https://claude.ai.example.com/directory/connectors/acme-skills",
        "http://claude.ai/directory/connectors/acme-skills",
      ]);
      const guide = (mount: RestMount) =>
        markupOf(<ConnectGuide origin={ORIGIN} address={PLAIN} mount={mount} />, { language });
      // The guide as it opens, with the tab of the first client: the same to the letter.
      expect(guide(unclaimed)).toBe(guide(mountNaming()));
      // Nor does the tab of a client the listing is not of say anything of it.
      expect(guide(mountNaming([LISTED]))).toBe(guide(mountNaming()));
      for (const client of CONNECT_CLIENTS) {
        const listing = listingOf(client, PLAIN, unclaimed);
        expect(listing, client).toBeUndefined();
        const html = guideOf(client, { language }, { listing });
        expect(html, client).toBe(guideOf(client, { language }));
        expect(html, client).not.toContain("directory.example");
        expect(html, client).not.toContain(messagesFor(language).connect.listing.yourself);
      }
    },
  );
});
