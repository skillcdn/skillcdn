import { formatAddress, parseAddress } from "@skillcdn/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DEFAULT_FEATURES, FeaturesContext } from "../features.js";
import { I18nContext, messagesFor } from "../i18n/index.js";
import { previewPhase, typingClock } from "./connect-animation.js";
import {
  CLIENT_DETAILS,
  CONNECT_CLIENTS,
  clientConfiguration,
  clientSignInCommand,
  tokenSetup,
} from "./connect-clients.js";
import {
  ClientGuide,
  ConnectGuide,
  claudeInstallLink,
  cursorInstallLink,
  serverNameOf,
  vscodeInstallLink,
} from "./connect-guide.js";
import { ConnectPreview } from "./connect-preview.js";

const parsed = parseAddress("/gh/acme/skills");
if (!parsed.ok) throw new Error("Invalid test address");
const address = parsed.value;

describe("connection onboarding", () => {
  it.each(["en", "ko"] as const)(
    "ships icons and a readable, localized walkthrough in %s",
    (language) => {
      const t = messagesFor(language);
      const html = renderToStaticMarkup(
        <I18nContext value={{ language, t }}>
          <ConnectGuide origin="https://skills.example" address={address} mount={undefined} />
        </I18nContext>,
      );
      expect(html).toContain("/clients/openai.svg");
      expect(html).toContain("/clients/claude.svg");
      expect(html).toContain("/clients/cursor.svg");
      expect(html).toContain('data-client="chatgpt"');
      expect(html.match(/data-client="chatgpt"/g)).toHaveLength(3);
      for (const title of t.connect.clients.chatgpt.titles) {
        expect(html).toContain(`aria-label="ChatGPT — ${title}"`);
      }
      expect(html).toContain('aria-current="step"');
      expect(html).toContain(t.connect.clients.chatgpt.steps[0]);
      expect(html).toContain("https://skills.example/gh/acme/skills");
      expect(html).not.toContain('style="');
      expect(html).not.toContain("<iframe");
      expect(html).not.toContain("aria-pressed=");
      expect(html.match(/aria-current="step"/g)).toHaveLength(1);
      for (const client of CONNECT_CLIENTS) {
        const icon = CLIENT_DETAILS[client].icon;
        if (icon !== undefined) expect(html).toContain(`/clients/${icon}.svg`);
        for (const step of [0, 1, 2]) {
          const scene = renderToStaticMarkup(
            <I18nContext value={{ language, t }}>
              <ConnectPreview
                client={client}
                step={step}
                name="my-skills"
                description="Skills for tests"
                url="https://skills.example/gh/acme/skills"
              />
            </I18nContext>,
          );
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
    },
  );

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
    const scene = renderToStaticMarkup(
      <ConnectPreview
        client="claude"
        step={1}
        name="team-skills"
        description="Skills for tests"
        url="https://skills.example/gh/acme/skills@release/docs"
      />,
    );
    expect(scene).toContain('aria-label="Copy: team-skills"');
    expect(scene).toContain(
      'aria-label="Copy: https://skills.example/gh/acme/skills@release/docs"',
    );
    expect(scene).not.toContain("inert=");
  });

  it.each(["en", "ko"] as const)(
    "offers the shell path under the clients that have a shell in %s, said as what to tell the agent",
    (language) => {
      const t = messagesFor(language);
      const guideOf = (
        client: (typeof CONNECT_CLIENTS)[number],
        signIn: boolean,
        cliInstall = DEFAULT_FEATURES.cliInstall,
      ) =>
        renderToStaticMarkup(
          <I18nContext value={{ language, t }}>
            <FeaturesContext value={{ ...DEFAULT_FEATURES, cliInstall }}>
              <ClientGuide
                client={client}
                origin="https://skills.example"
                address={address}
                name="skills"
                url="https://skills.example/gh/acme/skills"
                description="Skills for tests"
                signIn={signIn}
              />
            </FeaturesContext>
          </I18nContext>,
        );
      for (const client of ["claudeCode", "codex", "gemini", "other"] as const) {
        const html = guideOf(client, false);
        expect(html, client).toContain(t.connect.shell.lead);
        // The pack as the command takes it, and no sign-in for a public repository.
        expect(html, client).toContain("skillcdn use gh/acme/skills");
        expect(html, client).not.toContain("skillcdn login");
        expect(html, client).toContain('href="/docs/use-skills#from-a-shell-without-mcp"');
      }
      // A private repository: the command signs in too, at this deployment.
      const withSignIn = guideOf("claudeCode", true);
      expect(withSignIn).toContain("skillcdn login --url https://skills.example");
      expect(withSignIn).toContain(t.connect.shell.privateRest);
      // The command is installed from the public registry, or by the line the deployment names
      // where its people do not reach that one (ADR-0191).
      expect(guideOf("claudeCode", false)).toContain("npm install -g @skillcdn/cli");
      expect(withSignIn).toContain("npm install -g @skillcdn/cli");
      const mirror = "npm install -g @skillcdn/cli --registry https://npm.intra.example";
      for (const signIn of [false, true]) {
        const own = guideOf("claudeCode", signIn, mirror);
        expect(own).toContain(mirror);
        expect(own.split("npm install").length - 1).toBe(1);
        expect(own).toContain("skillcdn use gh/acme/skills");
      }
      // The apps without a shell say nothing of it.
      for (const client of ["chatgpt", "claude", "cursor", "vscode"] as const) {
        expect(guideOf(client, false), client).not.toContain(t.connect.shell.lead);
      }
    },
  );

  it.each(["claudeCode", "codex", "gemini"] as const)(
    "keeps %s shell and in-app commands in separate copy targets",
    (client) => {
      const scene = renderToStaticMarkup(
        <ConnectPreview
          client={client}
          step={1}
          name="my-skills"
          description="Skills for tests"
          url="https://skills.example"
        />,
      );
      const launch = client === "claudeCode" ? "claude" : client;
      const check = client === "gemini" ? "/mcp list" : "/mcp";
      expect(scene).toContain(`aria-label="Copy: ${launch}"`);
      expect(scene).toContain(`aria-label="Copy: ${check}"`);
      expect(scene.match(/<button/g)).toHaveLength(2);
      expect(scene).not.toContain(`${launch}\n${check}`);
    },
  );

  it.each(["en", "ko"] as const)(
    "tells every app how to sign in to a private repository, in %s",
    (language) => {
      const t = messagesFor(language);
      const scene = (client: (typeof CONNECT_CLIENTS)[number], signIn: boolean) =>
        renderToStaticMarkup(
          <I18nContext value={{ language, t }}>
            <ConnectPreview
              client={client}
              step={1}
              name="team-skills"
              description="Skills for tests"
              url="https://skills.example/gh/acme/private"
              signIn={signIn}
            />
          </I18nContext>,
        );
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
      const added = (signIn: boolean) =>
        renderToStaticMarkup(
          <I18nContext value={{ language, t }}>
            <ConnectPreview
              client="codex"
              step={0}
              name="team-skills"
              description="Skills for tests"
              url="https://skills.example/gh/acme/private"
              signIn={signIn}
            />
          </I18nContext>,
        );
      const address = "https://skills.example/gh/acme/private";
      expect(added(true)).toContain(
        `codex mcp add team-skills --url ${address} --oauth-resource ${address}`,
      );
      expect(added(false)).not.toContain("--oauth-resource");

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
    expect(serverNameOf(address, "Team Skills")).toBe(name);
    expect(serverNameOf(address, String.fromCodePoint(0xd300))).toBe("skills");
  });

  it("names a server after its address when its manifest's name has nothing of a slug", () => {
    const hangul = String.fromCodePoint(0xbcf4, 0xc548);
    const local = parseAddress("/local/handbook/security");
    const folder = parseAddress("/gh/acme/skills/docs/guides");
    if (!local.ok || !folder.ok) throw new Error("the addresses parse");
    expect(serverNameOf(local.value, hangul)).toBe("security");
    expect(serverNameOf(folder.value, hangul)).toBe("guides");
    expect(serverNameOf(local.value, "Team Skills")).toBe("team-skills");
    expect(serverNameOf(local.value)).toBe("security");
  });

  it("shows installation then enabled tools in Cursor, with no unexpected manual editor", () => {
    const install = renderToStaticMarkup(
      <ConnectPreview
        client="cursor"
        step={0}
        name="my-skills"
        description="Skills for tests"
        url="https://skills.example/gh/acme/skills"
      />,
    );
    const enabled = renderToStaticMarkup(
      <ConnectPreview
        client="cursor"
        step={1}
        name="my-skills"
        description="Skills for tests"
        url="https://skills.example/gh/acme/skills"
      />,
    );
    expect(install).toContain(messagesFor("en").connect.preview.install);
    expect(install).toContain("https://skills.example/gh/acme/skills");
    expect(enabled).toContain(messagesFor("en").connect.preview.enabled);
    expect(enabled).toContain("read_repo_file");
    expect(enabled).not.toContain(".cursor/mcp.json");
  });
});

describe("the lines the guide gives to run, for an address a shell reads more of", () => {
  const origin = "https://skills.example";
  const addressOf = (text: string) => {
    const read = parseAddress(text);
    if (!read.ok) throw new Error(`not an address: ${text}`);
    return read.value;
  };
  /** The guide of one client as its reader sees the text: what the markup escapes, unescaped. */
  const guide = (
    language: "en" | "ko",
    client: (typeof CONNECT_CLIENTS)[number],
    text: string,
    signIn = false,
  ) =>
    renderToStaticMarkup(
      <I18nContext value={{ language, t: messagesFor(language) }}>
        <ClientGuide
          client={client}
          origin={origin}
          address={addressOf(text)}
          name="skills"
          url={`${origin}${formatAddress(addressOf(text))}`}
          description="Skills for tests"
          signIn={signIn}
        />
      </I18nContext>,
    )
      .replaceAll("&#x27;", "'")
      .replaceAll("&quot;", '"')
      .replaceAll("&amp;", "&");

  it.each(["en", "ko"] as const)(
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
    const parens = `${origin}/gh/acme/skills@feat(x)/a%20b`;
    expect(clientConfiguration("claudeCode", "skills", parens)).toBe(
      `claude mcp add --transport http skills '${parens}'`,
    );
    expect(clientConfiguration("codex", "skills", parens, true)).toBe(
      `codex mcp add skills --url '${parens}' --oauth-resource '${parens}'`,
    );
    expect(clientConfiguration("gemini", "skills", parens)).toBe(
      `gemini mcp add --transport http skills '${parens}'`,
    );
    const quote = `${origin}/gh/acme/skills@it's(x)`;
    expect(clientConfiguration("claudeCode", "skills", quote)).toBe(
      `claude mcp add --transport http skills "${quote}"`,
    );
    const none = `${origin}/gh/acme/skills@it's!`;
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
    const preview = renderToStaticMarkup(
      <ConnectPreview client="codex" step={0} name="skills" description="d" url={none} />,
    );
    expect(preview).not.toContain("codex mcp add");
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
      url: `${origin}/gh/acme/skills@it's(x)`,
    });
  });
});
