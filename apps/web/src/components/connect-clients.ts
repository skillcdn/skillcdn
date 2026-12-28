import { shellLine } from "@skillcdn/core";

export const CONNECT_CLIENTS = [
  "chatgpt",
  "claude",
  "cursor",
  "vscode",
  "claudeCode",
  "codex",
  "gemini",
  "other",
] as const;

export type ConnectClient = (typeof CONNECT_CLIENTS)[number];

export const CLIENT_DETAILS: Record<
  ConnectClient,
  {
    readonly icon: string | undefined;
    readonly docs: string | undefined;
    readonly web: string | undefined;
  }
> = {
  chatgpt: {
    icon: "openai",
    docs: "https://developers.openai.com/plugins/deploy/connect-chatgpt",
    // The Plugins page, where the first step starts; the app has the same page.
    web: "https://chatgpt.com/plugins",
  },
  claude: {
    icon: "claude",
    docs: "https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp",
    // The guide leads with an install link instead (`claudeInstallLink`), which opens the
    // add-connector dialog with the name and the address filled in.
    web: undefined,
  },
  cursor: { icon: "cursor", docs: "https://cursor.com/help/customization/mcp", web: undefined },
  vscode: {
    icon: "vscode",
    docs: "https://code.visualstudio.com/docs/agent-customization/mcp-servers",
    web: undefined,
  },
  claudeCode: { icon: "claude", docs: "https://code.claude.com/docs/en/mcp", web: undefined },
  codex: {
    icon: "codex",
    docs: "https://learn.chatgpt.com/docs/extend/mcp?surface=cli",
    web: undefined,
  },
  gemini: {
    icon: "gemini",
    docs: "https://geminicli.com/docs/cli/tutorials/mcp-setup/",
    web: undefined,
  },
  other: { icon: undefined, docs: undefined, web: undefined },
};

/** Where the pages of a client's directory are: a host, and how the path of such a page begins. */
export interface DirectoryPrefix {
  readonly host: string;
  readonly path: string;
}

/**
 * The directories the guide knows, by client. A pack names the addresses where it is listed and
 * says nothing of whose they are (ADR-0209): a client's one-step link opens one only where it
 * stands under a line of this list, so a line is taken from the client's own documentation or
 * from a listing seen there, and is never a guess. A client without a line keeps its own link.
 */
export const CLIENT_DIRECTORIES: {
  readonly [client in ConnectClient]?: readonly DirectoryPrefix[];
} = {
  // Claude's connector documentation, "Directory connector listing URL": a published connector
  // keeps the address `https://claude.ai/directory/connectors/<slug>` (apps/web/connect-guide.md).
  claude: [{ host: "claude.ai", path: "/directory/" }],
};

/**
 * The first of `listings` that is a page of the client's directory, as the browser opens it, or
 * `undefined`. An address is read by the URL parser, as a link is, and is such a page only over
 * `https`, at exactly the host of the directory, with no other port and no user, and where its
 * path begins as the directory's does. So a host that only looks like the client's, or the
 * directory's address somewhere else in another, is nobody's; and what is opened is what was
 * compared, the parser's reading, not the text a pack wrote.
 */
export function clientListing(
  client: ConnectClient,
  listings: readonly string[],
): string | undefined {
  const prefixes = CLIENT_DIRECTORIES[client] ?? [];
  for (const listing of listings) {
    const url = parsedUrl(listing);
    if (
      url !== undefined &&
      url.protocol === "https:" &&
      url.username === "" &&
      url.password === "" &&
      // `host` holds the port too, where the address names another than the scheme's own.
      prefixes.some((prefix) => url.host === prefix.host && url.pathname.startsWith(prefix.path))
    ) {
      return url.href;
    }
  }
  return undefined;
}

function parsedUrl(text: string): URL | undefined {
  try {
    return new URL(text);
  } catch {
    return undefined;
  }
}

export function isTerminalClient(client: ConnectClient): boolean {
  return client === "claudeCode" || client === "codex" || client === "gemini";
}

/**
 * What a person types to make a terminal client sign in to a server that asks for it, where
 * the client has a command for that: a private repository is read as its person
 * (apps/web/connect-guide.md). `undefined` where the client asks by itself. Codex CLI signs in
 * from its add command already; its own command is for when that did not happen.
 */
export function clientSignInCommand(client: ConnectClient, name: string): string | undefined {
  switch (client) {
    case "codex":
      return `codex mcp login ${name}`;
    case "gemini":
      return `/mcp auth ${name}`;
    default:
      return undefined;
  }
}

/** The name of the variable a terminal client reads a token from, where it reads one from there. */
export const TOKEN_VARIABLE = "SKILLCDN_TOKEN";

/**
 * How an agent that has nobody to sign in is given a token it sends with every request
 * (apps/web/connect-guide.md): the command of the two terminal clients that take one, and the
 * header itself for everything else.
 */
export function tokenSetup(
  client: "claudeCode" | "codex" | "other",
  name: string,
  url: string,
  token: string,
): string {
  switch (client) {
    case "claudeCode":
      return `claude mcp add --transport http ${name} ${url} --header "Authorization: Bearer ${token}"`;
    case "codex":
      // Codex reads the token from the environment, so that it is in no configuration file.
      return [
        `export ${TOKEN_VARIABLE}=${token}`,
        `codex mcp add ${name} --url ${url} --bearer-token-env-var ${TOKEN_VARIABLE}`,
      ].join("\n");
    default:
      return `Authorization: Bearer ${token}`;
  }
}

/**
 * The same complete endpoint is used in copyable setup and the illustrated preview. `signIn`
 * says that the server asks its clients to sign in, as a private repository does: Codex CLI is
 * then told which address the sign-in is for, because the server issues a token for one address
 * and not every version of the client says which by itself. A terminal client's command spells
 * the endpoint for every shell, whose ref or path may hold `( ) ' ! *` (`shellLine`), and is
 * `undefined` where no spelling is taken by all of them: the guide then gives the endpoint alone.
 */
export function clientConfiguration(
  client: Exclude<ConnectClient, "claudeCode" | "codex" | "gemini">,
  name: string,
  url: string,
  signIn?: boolean,
): string;
export function clientConfiguration(
  client: ConnectClient,
  name: string,
  url: string,
  signIn?: boolean,
): string | undefined;
export function clientConfiguration(
  client: ConnectClient,
  name: string,
  url: string,
  signIn = false,
): string | undefined {
  const word = shellLine([url]);
  switch (client) {
    case "claudeCode":
      return word === undefined ? undefined : `claude mcp add --transport http ${name} ${word}`;
    case "codex":
      if (word === undefined) {
        return undefined;
      }
      return signIn
        ? `codex mcp add ${name} --url ${word} --oauth-resource ${word}`
        : `codex mcp add ${name} --url ${word}`;
    case "gemini":
      return word === undefined ? undefined : `gemini mcp add --transport http ${name} ${word}`;
    case "vscode":
      return JSON.stringify({ servers: { [name]: { type: "http", url } } }, null, 2);
    default:
      return JSON.stringify({ mcpServers: { [name]: { url } } }, null, 2);
  }
}

/**
 * VS Code's command that adds the server, its JSON one word in single quotes. A single quote of
 * the endpoint would end that word early, so it is written as the JSON escape for it, as is
 * anything outside printable ASCII: every shell hands those on as they are, and the editor reads
 * the same JSON back.
 */
export function vscodeAddCommand(name: string, url: string): string {
  const json = JSON.stringify({ name, type: "http", url }).replace(
    /[^ -~]|'/g,
    (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
  return `code --add-mcp '${json}'`;
}
