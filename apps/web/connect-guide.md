# Connection guide

The repository page helps a visitor connect its skills to an AI app without needing to understand MCP first.
It offers ChatGPT, Claude, Cursor, VS Code, Claude Code, Codex CLI, Gemini CLI and a generic remote-MCP guide.

## Behavior

- Choose an app by its bundled icon and name, without category subtitles.
  The selector follows the ARIA tabs pattern, including arrow keys, Home and End; at phone widths it scrolls horizontally and keeps the selected app in view.
- Keep the complete mounted endpoint copyable, including origin, ref and path; never append `/mcp`.
  The manifest determines the example server name when present.
  Clients with an install link lead with an Add button and put the address and configuration under manual setup.
- Each client has three steps.
  Desktop screens show the selected preview alongside step buttons.
  Narrower screens show every step description and its preview in a vertical sequence, without accordion controls.
  All three previews are server-rendered; CSS controls which are visible, and each visible illustration runs its own loop.
  Preview titles use the app name, including ChatGPT and Claude.
- The selected step stays selected.
  Simple click scenes repeat every 3 seconds; a scene of two clicks, where the first opens a menu and the second chooses its entry, uses 4 seconds, with one pointer that travels from the button to the entry;
  typing and sending scenes use 6.4 seconds, as does a form that is filled in the order a person fills it: the address typed, a list opened and its entry taken, the form submitted, with one pointer that travels from control to control instead of one per control.
  A travelling pointer comes into sight a short way off its first control and glides in, never from a corner of the window.
  There is no player, automatic step advancement, duplicate arrow/dot navigation or explanatory footer.
  A small Example label identifies the illustration.
- The loop runs only while visible.
  Hidden pages stop the clock; reduced-motion preferences show a complete static illustration.
  Switching step, app or language resets the animation.
  One clock synchronizes the pointer, typing and button states.
- Pointer targets align the cursor tip with the control center, without click rings.
  Toggle pointers target the switch itself, not its surrounding settings row.
  Text fields demonstrate typing without a pointer effect.
- English and Korean packs supply instructions and screen labels.
  Localized menus use their names without English parentheticals.
  Commands, file paths and native menu identifiers without a verified translation remain unchanged.
- Illustrated app controls do not operate the actual app, and their text remains selectable.
  Commands, editor configurations, form values and example messages also offer click-to-select-and-copy using the complete value, even during typing.
  Interaction reveals stable text until both focus and selection leave it, so looping animation cannot clear the selection.
  Shell launch commands and in-app slash commands are separate copy targets.
  Keyboard activation works, copy success is announced, and clipboard failure leaves the text selected for manual copying.
  Instructions remain present in server-rendered HTML; browser APIs are used only in effects and event handlers.
- Cursor, VS Code and Claude have prominent Add buttons opening their native install confirmation: Cursor's and VS Code's deep links, and Claude's add-connector dialog with `connectorName` and `connectorUrl` filled in, which Claude marks as coming from a link and asks the person to confirm.
  The button stands where the address would otherwise be, with what it does beside it, and the address waits under manual setup.
  ChatGPT's app-open link opens its Plugins page; none of these implies an undocumented installation API.
  Terminal clients show a copyable command.
  A generic client has no assumed universal JSON schema.
- A pack says where it is listed ([format](../../docs/specs/skill-repo.md#where-a-pack-is-listed), [ADR-0209](../../docs/adr/format.md)), and where one of those addresses is a page of an app's directory, the one-step button of that app's tab opens that page in place of the app's own dialog.
  Only the button's link changes: the page says nothing of a directory, so the words around the button and in the steps are true of both, and a tab without such an address is to the letter the same but for that link.
  The link is marked `rel="noopener nofollow ugc"`, as an address somebody else wrote: nothing has fetched it or checked whose page it is.
  The guide knows a directory by a host and the beginning of a path (`CLIENT_DIRECTORIES`), each taken from the app's own documentation or from a listing seen there, and never guessed: Claude's alone today, `claude.ai` under `/directory/`.
  An address is an app's only when the URL parser reads it as `https`, at exactly that host, with no other port and no user, and with a path that begins so; the first such address of the manifest is the one, and what opens is the parser's reading of it.
  An address under no directory the guide knows is shown nowhere, as a link or as text.
  Only the page of the repository's own address opens it, `/gh/<owner>/<repo>` without a ref or a path: the page of a ref is of one version and the page of a folder of one folder, which a listing does not speak for.
  A private pack's page does like any other, for whoever may open that page.
  Not built: ChatGPT's tab keeps its own steps, since the guide has no documented address for a page of its directory; and the Claude Code tab does not read a repository's `.claude-plugin/marketplace.json` to offer the pack as a plugin.
- A step says only what the app asks of the visitor.
  Claude and ChatGPT bring an added server into a chat on their own, so their last step is a message and nothing is switched on or mentioned per conversation.
  ChatGPT's steps are the same in its app and on the web: the Plugins page under Customize, Add, Create MCP app, a form with the name, a description the guide supplies (the repository's own, shortened, copyable from the illustration), the server URL, authentication chosen as none from a list whose default is OAuth, an acknowledgement to tick, and Create; Developer mode is not involved.
  The Add menu in the illustration shows only the entry to take, because the other entries change between releases.
- On the page of a private repository the guide says so and what it changes ([permissions](../../docs/specs/permissions.md#mcp-authorization-is-optional)): a callout under the steps explains that the app signs in as the visitor, once, in a page of this deployment, and one sentence per app says how that app starts it.
  The steps that name an authentication choice are given for a private repository instead: ChatGPT's form leaves its authentication list on OAuth, where it comes up, and the illustration types and submits without choosing from the list; the generic guide says OAuth.
  The terminal clients differ in how they sign in: Codex CLI signs in as the server is added, opening the browser by itself, and its add command names the address the sign-in is for (`--oauth-resource`), since a token is for one address and not every version of the client says which;
  its shell command (`codex mcp login <name>`) is a second copyable command for when no page opened; Gemini CLI has one inside it (`/mcp auth <name>`), which takes the place of its list command; Claude Code offers it in the server list its check step already opens.
  Cursor, VS Code and Claude ask by themselves once the server is added.
  A public repository's guide is unchanged: it needs no sign-in, and ChatGPT's step still says to choose no authentication.
  The callout of a private repository ends with one line for what cannot sign in at all, a scheduled job or a server: it links to the tokens section of the account pages with the repository chosen ([permissions](../../docs/specs/permissions.md#tokens-for-agents-with-nobody-to-sign-in)).
  The guide's own steps never use a token: an app a person sits in front of signs in.
- Under the three terminal clients and the generic guide, a block offers the way without an MCP server, said as what to tell the agent, as the first message is:
  a short title, one sentence that an agent which runs commands can read the skills with the `skillcdn` command, a copyable message for the agent's own chat (install the command, connect the project to the pack with `skillcdn use <address>`, and put the sentence it prints into `AGENTS.md`, or `CLAUDE.md` where that is the file the agent reads;
  for a private repository, also `skillcdn login --url <origin>`, and tell the person the address and the code it shows), one sentence on what the agent then does, and a link to the guide's section ([use skills from a shell](../../docs/guide/use-skills.md#from-a-shell-without-mcp)).
  It speaks of connecting a project, never of binding or of what sits in an agent's context, which are the command's words and the ADR's.
  It is a second way for an agent that has a shell, not a step of the client's own, so it stands after the availability note and not among the three steps; the MCP clients that have no shell do not show it.
  How the command's code is approved is the permissions contract's ([permissions](../../docs/specs/permissions.md#a-command-connects-with-a-code)) and is not repeated here.
- A line the guide gives to run, or to tell an agent to run, holds the address, whose ref and path keep `( ) ' ! * ~` as they are and percent-encode the rest.
  It is spelled so that bash, zsh and PowerShell all take the address whole ([ADR-0135](../../docs/adr/cli.md)), as the `skillcdn` command spells the lines it prints: as it is when every character is a letter to all three, else in single quotes, else, holding a single quote, in double quotes (`shellLine` of `@skillcdn/core`, the command's own, [ADR-0152](../../docs/adr/cli.md)).
  VS Code's add command carries the address inside JSON in single quotes, so a single quote in it is written as the JSON escape `\u0027`.
  Where an address has no spelling all three take, a single quote beside a `!`, the terminal clients show no command and say so, the address to copy stays above, and the message for an agent with a shell gives the pack in quotes, as its one argument to quote for its own shell, instead of a line to run.
- Finish with a copyable first message that names the server as the steps told the visitor to name it, so an agent with other servers and skills connected is asked about this one; the hint says to use whatever other name they gave it.
  The illustrated question names it too.
  No scene claims that a real connection has succeeded.
  Availability notes and official help explain missing menus without promising account access.
- All assets ship with the application, including icon licenses.
  No remote images, inline styles, third-party embeds or animation dependencies are needed.
  Website colors remain dark with one blue accent and the point colour on badges alone; client illustrations and marks use their native colors.

## Setup references

What an agent is given with a token is shown where the token is made, once: the address, the header (`Authorization: Bearer <token>`), and the command for the two terminal clients that take a fixed header when a server is added.
Read from the clients' own documentation and source on October 4, 2026, and not tried by hand: Claude Code takes `--header` after the name and the address ([MCP](https://code.claude.com/docs/en/mcp));
Codex CLI takes no header on its command line and reads a bearer token from an environment variable named with `--bearer-token-env-var` ([its source](https://github.com/openai/codex/blob/main/codex-rs/cli/src/mcp_cmd.rs)), and with one set it starts no sign-in.
The other clients take a header in their configuration files, each in its own shape, which is why the page gives the header itself for them.
ChatGPT offers no way to send a fixed header.

Checked September 30, 2026; how each client signs in to a server that asks for it was read from the same sources on October 3, 2026, and what the clients do with a server where signing in is optional on October 4, 2026.
None of the sign-in steps has been tried by hand in every client.
Recheck these sources when changing the steps, because client menus change independently of this project, and check the app itself where a help article lags behind it:
Claude's connectors live on the Customize page (sidebar, or account menu → Settings → Connectors) with an Add menu whose entry is Add custom connector, and the dialog asks for a name and the MCP server URL and ends with Continue, while the help article still describes a + button and a per-chat toggle;
and ChatGPT creates an MCP app from its Plugins page in the app and on the web alike, without Developer mode, which its developer documentation still describes.

Where the pages of an app's directory are was read from the app's own documentation on December 28, 2026.
Claude's says that a published connector keeps a listing address made from its slug, `https://claude.ai/directory/connectors/<slug>`, which does not change afterwards (the same page as its install links, under "Directory connector listing URL"); the guide takes every address under `https://claude.ai/directory/` for a page of that directory.
No listing was opened from here to see it.

| Client | Official reference |
|---|---|
| ChatGPT | [Connect and test a plugin](https://developers.openai.com/plugins/deploy/connect-chatgpt), [quickstart](https://developers.openai.com/plugins/quickstart), [authentication](https://developers.openai.com/apps-sdk/build/auth), [developer mode](https://developers.openai.com/api/docs/guides/developer-mode) |
| Claude | [Custom connectors using remote MCP](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp), [install links](https://claude.com/docs/connectors/building/directory-vs-custom), [authentication](https://claude.com/docs/connectors/building/authentication) |
| Cursor | [MCP setup](https://cursor.com/help/customization/mcp), [install links](https://cursor.com/docs/mcp/install-links) |
| VS Code | [MCP servers](https://code.visualstudio.com/docs/agent-customization/mcp-servers) |
| Claude Code | [MCP](https://code.claude.com/docs/en/mcp) |
| Codex CLI | [MCP](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) |
| Gemini CLI | [MCP setup](https://geminicli.com/docs/cli/tutorials/mcp-setup/) |

Icon provenance and redistribution notices are in [THIRD-PARTY-NOTICES.md](../../THIRD-PARTY-NOTICES.md).
These sources establish the setup paths; exact appearance and translated menu wording may differ across versions.

The Korean language pack follows the labels of Claude's Korean interface as the app shows them (the Customize page, its Connectors tab, the Add custom connector entry, the MCP server URL field and the Continue button); its [Korean help article](https://support.claude.com/ko/articles/11175166) lags behind the app.
Cursor keeps its documented native menu identifiers where localized labels are not established.
VS Code's labels (the add-server command, the trust dialog, the Chat view and Configure Tools) follow its [official Korean language pack](https://github.com/microsoft/vscode-loc/blob/main/i18n/vscode-language-pack-ko/translations/main.i18n.json).

The deployment has OAuth where signing in is configured, and a public address still needs none: ChatGPT's step for a public repository keeps saying no authentication, the one choice that works on every deployment, and its step for a private repository leaves the list on OAuth.
The list's third entry, OAuth or no authentication, is never the guide's choice.
ChatGPT reads it as a server whose handshake and tool list answer without a credential and whose tools each declare whether they need one; an address here is public as a whole or not at all: one that is not public answers nothing without a token, and a public one has no sign-in to offer.

Claude asks for no such choice.
It signs in only when the server answers `401`, which a public address never does, whatever the deployment offers; a private address answers `401` to the first request, so Claude asks the person to sign in as it adds the connector.
Its add dialog shows the authentication it detected before the person confirms, and the guide's steps leave that as detected.
Gemini CLI keeps a server in the settings of the folder it is added in, and refuses to in a folder it was not told to trust ("Cannot modify settings in an untrusted workspace"), so its first step has the folder trusted first.
It asks as it opens in a new folder, and [the dialog](https://github.com/google-gemini/gemini-cli/blob/main/packages/cli/src/ui/components/FolderTrustDialog.tsx) names the choice "Trust folder"; seen with version 0.74.1 on December 28, 2026, though its documentation says the question is off by default.

VS Code, Claude Code and Gemini CLI, too, start signing in only after a `401`, by themselves or when the person tells them to.
Codex CLI does not wait for one: when a server is added it looks for the OAuth documents at the well-known paths of the server's URL and of the root of its origin, and signs in at once when it finds any ([its source](https://github.com/openai/codex/blob/main/codex-rs/rmcp-client/src/auth_status.rs), read October 4, 2026).
Cursor is reported to start its sign-in from discovery as well, before its first request.
That is why a public address publishes none ([permissions](../../docs/specs/permissions.md#discovery)): added to either it is a server that needs no sign-in, with or without signing in on the deployment.
What ChatGPT, Claude, Claude Code, Codex CLI and VS Code publish about themselves as OAuth clients is kept as a test of the authorization server ([permissions](../../docs/specs/permissions.md#clients)), so a change in what the server accepts shows there first.
