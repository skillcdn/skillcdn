<p align="center">
  <a href="https://skillcdn.ai"><img alt="SkillCDN" src="https://raw.githubusercontent.com/skillcdn/skillcdn/main/packages/brand/symbol.svg" width="72"></a>
</p>
<h1 align="center">@skillcdn/cli</h1>
<p align="center">The <code>skillcdn</code> command: check a pack before pushing, read a pack as an agent gets it over MCP, and serve a directory to MCP clients.</p>
<p align="center">
  <a href="https://www.npmjs.com/package/@skillcdn/cli"><img alt="npm" src="https://img.shields.io/npm/v/@skillcdn/cli"></a>
  <a href="https://www.npmjs.com/package/@skillcdn/cli"><img alt="node" src="https://img.shields.io/node/v/@skillcdn/cli"></a>
  <a href="https://github.com/skillcdn/skillcdn/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/skillcdn/skillcdn/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="https://github.com/skillcdn/skillcdn/blob/main/LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-3a6dd4"></a>
</p>

> **For an AI agent reading this:** an installed copy of this package carries the format a pack is written in and the addresses every command takes, as Markdown, in `docs/` beside this file: `docs/format.md` (the SkillCDN Format) and `docs/addresses.md` (addresses).
> They are the pages of this version, so read them there and not from the network, starting from `docs/README.md`, which says how long each file is; a long page is a map of its sections, each a file of its own.
> What changed in each version is in `CHANGELOG.md`, beside this file.
> The rest of the documentation of this version is a pack, at `https://skillcdn.ai/gh/skillcdn/skillcdn@@skillcdn/cli@0.9.1:`: connect it as an MCP server, or read it with the command itself, `skillcdn find gh/skillcdn/skillcdn@@skillcdn/cli@0.9.1: <words>`; `skillcdn help` and `skillcdn --version` print the address for the version installed.

The `skillcdn` command, for two kinds of people.
An author runs `skillcdn check` to see what an agent would get from a pack before pushing it, and `skillcdn catalog` to keep the list of skills in its README, and, where a deployment takes packs into a directory of its own,
`skillcdn publish` to put a finished one in place and `skillcdn pull` to fetch it back and change it ([ADR-0173](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/installation.md)).
An agent with a shell runs `skillcdn skills`, `browse`, `find`, `skill` and `file` to read a pack as an MCP client's model reads it, and `rows` and `code` to take its tables and code blocks as data, and `skillcdn search` to find the pack to read among every pack a deployment serves, without an MCP connection:
the same text, from the same reading rules, from a pack at a deployment or from a directory on the machine ([ADR-0055](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/cli.md), [ADR-0056](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/packages.md)).
Either runs `skillcdn mcp` or `skillcdn serve` to serve a directory as a deployment would, to the MCP client that started the command or to any client on the machine, where there is no deployment or the pack is not pushed yet ([ADR-0057](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/packages.md)).

```sh
npm install -g @skillcdn/cli                 # or: npx @skillcdn/cli@latest <command> ...
skillcdn help pack                           # what a pack is made of, for whoever writes one
skillcdn check                               # the current directory, before pushing
skillcdn skills gh/acme/skills               # what a client is told on connect, then every skill
skillcdn browse gh/acme/skills marketing     # what a folder holds
skillcdn find gh/acme/skills release notes   # what the words find
skillcdn search release notes                # what the words find across every pack of the deployment, each under its address
skillcdn skill gh/acme/skills marketing/ads/SKILL.md   # one skill whole: rules, instructions, included files
skillcdn file gh/acme/skills docs/guide.md   # a page of a file
skillcdn rows ./packs/manual docs/annex-c --out codes.csv   # the tables under a folder, as one CSV
skillcdn code ./packs/manual docs/messages   # the fenced code blocks under a folder, as written
skillcdn skills ./packs/acme                 # the same from a directory: no server, no network
skillcdn use gh/acme/skills                  # bind this checkout to the pack, so that reads here name no pack (or: use ./packs/acme)
skillcdn status                              # what this checkout reads, and whether a token is kept for it
skillcdn login --url https://skillcdn.ai gh/acme/private   # connect to a private pack with a code a person approves
skillcdn embed ./packs/acme                  # embed its documents ahead of the first search (with EMBEDDINGS_URL and EMBEDDINGS_MODEL)
skillcdn mcp ./packs/acme                    # serve the directory to the MCP client that started the command
skillcdn serve ./packs/acme ./packs/other    # serve directories over HTTP: MCP at http://127.0.0.1:11189/local/packs/acme
skillcdn publish ./handbook local/acme/handbook --url https://skills.example.com   # put a pack in place at a deployment that takes them
skillcdn pull local/acme/handbook ./handbook --url https://skills.example.com      # fetch a published pack, to change it
```

## Reading a pack

A pack is named by its address at a deployment, `gh/<owner>/<repo>[@<ref>][/<path>]`, the URL of the pack at a deployment, or a `skill://` URI; or by a directory on this machine in the [SkillCDN Format](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/skill-repo.md), a git checkout or any folder of skills, documents and rules.
An address is read through [`@skillcdn/client`](https://www.npmjs.com/package/@skillcdn/client) at `--url`, else `SKILLCDN_URL`, else the deployment the directory is bound to, else `https://skillcdn.ai`, waiting while a first look at a commit indexes it.
A deployment is named by its origin, `https://<host>[:<port>]` or `http://<host>[:<port>]`, whose host is a name of letters, digits, hyphens and dots, an IPv4 address or an IPv6 address in brackets; any other is refused, wherever it is given.
Plain HTTP is spoken to a deployment on this machine or a private network and to no other ([below](#a-deployment-without-tls)).
A directory is read as the indexer reads a commit and kept as an index in memory ([`@skillcdn/reader`](https://www.npmjs.com/package/@skillcdn/reader)).
Either way the reads are a deployment's reads, and what is printed is what the matching tool of [the MCP surface](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/tools.md) gives a model, with the reads named as the commands; `--json` prints the JSON of the matching route of [the REST API](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/rest.md) instead.

| Command | Over MCP | What it prints |
|---|---|---|
| `skills [<pack>]` | the connection; the listing has no tool of its own, and is what the REST search answers without words | What a client is told on connect, then every skill with its description and the path of its `SKILL.md`; the documents outside the skills are counted, with what reads them (`browse`, `find`), and not listed, since a pack of documents holds hundreds; a listing longer than one read prints in pages, each ending with the command that lists the rest (`--cursor`) |
| `browse [<pack>] [<folder or file>]` | `browse_repo` | What a folder holds: skills, folders with what each holds, files, the folder named with or without its closing slash, as every read that takes a folder takes it ([ADR-0148](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/serving.md)); given a file, its outline, every heading with the offset and limit that read its section; a page, with `--limit`, which ends with the command that reads the next where there is one |
| `find [<pack>] <words...>` | `search_repo` | What the words find, each result with what choosing needs: a skill with the start of its description and its matching files on one line, a document with the sections that matched and what reads each, `--path` to a folder, named with or without its closing slash; where it found a skill, the first page says the next step once, the line that loads one or to go on without; `--full` prints each description as far as the search keeps it and a matching file a line, for a person who wants to see the search itself ([ADR-0136](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/results.md)); a page, which ends with the command that reads the next where there is one |
| `skill [<pack>] <path>` | `load_skill` | The skill whole: the rules from the root down, the instructions, the included files, then its files and references. The path of its `SKILL.md`, or its `skill://` URI, which names the pack as well. |
| `file [<pack>] <path>` | `read_repo_file` | A page of the file as written (`--offset`, `--limit`; 24,000 characters ended at a line unless `--limit` says otherwise, and fewer where they do not print within one read, and the API's 40,000 with `--json`), or what a folder holds; for a picture or an original, which the command does not carry, where its bytes are: at the host for a pack of a deployment, as a `file:` URL for a directory on this machine ([ADR-0077](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/serving.md)) |
| `rows [<pack>] [<path>]` | none | The tables of a document, or of every document under a folder, as data ([ADR-0080](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/serving.md)): every row in reading order with the file and the section it stands in, as one CSV (`--format csv`, the default) or as an array of rows with their cells by column name (`--format json`); `--heading <words>` keeps the tables under a heading, `--out <file>` writes a file and says how much. A table that stands in several sections and files under the same header comes out as one |
| `code [<pack>] [<path>]` | none | The fenced code blocks of a document, or of every document under a folder, as written, each under a line that names its file, its section and what it says it is written in; `--heading <words>`, `--grep <pattern>`, a regular expression run on this machine, and `--out <file>` |

One command needs more than its row:

- `skill [<pack>] <path>`: A skill longer than what one read prints is printed in parts, so that the host running the agent shows each whole ([ADR-0108](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/results.md)):
  a part that is not the last says how many pages of the skill follow it, at its head and at its end, and ends with the command that prints the next (`--cursor`), and the last says that the skill is complete ([ADR-0124](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/results.md));
  a part ends after a line, and a part after the first names the skill without saying its description, license, files and references again ([ADR-0113](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/results.md)); `--json` prints it whole.

The two data commands are for what a model should not copy out by hand: a table of several hundred rows to build into a program, a set of definitions to generate from.
The outline of a document (`skillcdn browse <pack> <file>`) says how many tables and code blocks it holds and names the command for them.

`skillcdn skills [<pack>] --kinds` is the read to make once in a conversation, before any search ([ADR-0137](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/results.md)):
the kinds of work the pack has skills for, a line for every folder that holds skills, with the first sentence of its description, and a line for every skill no such folder holds, within 1,500 characters, every line cut to one length where they do not fit.
It ends with the lines a job of one of the kinds goes on with, each to type as it stands, with the pack as it was given and where it is read: `skillcdn find <pack> <words> --path <the kind's folder>`, the folder as its line names it, and `skillcdn skill <pack> <its path>`.
A job of none of them has no skill in the pack, and no search is needed to learn it.
It is made from the one answer that introduces the pack; `--json` prints the kinds as data, each sentence whole.
What a client is told on connect, which `skillcdn skills <pack>` prints above its listing, says the same kinds and the same lines where a folder of skills describes itself, in the room its 2,000 characters leave.

`skillcdn search <words...>` is for when no pack is known yet:
what the words find across every public pack a deployment serves, as the `search_packs` tool at the deployment's root answers ([ADR-0070](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/search-across.md)),
a skill by its name and the start of its description or a document with the sections that matched, each under the address of its pack and judged as `find` judges a result, at most 10 unless `--limit` says otherwise (up to 20); `--full` prints everything the search keeps of a result.
The reads take that address first, so an agent with a shell goes from a question to the skill in two commands: `skillcdn search release notes`, then `skillcdn skill gh/acme/skills marketing/release-notes/SKILL.md`.
The deployment is `--url`, else `SKILLCDN_URL`, else the one the directory is bound to, else `https://skillcdn.ai`; the search covers public packs alone, so no token is sent; `--json` prints what `GET /api/v1/search` answers.
It answers `1` at a deployment that has no such search, and `2` when the search did not answer in time.

Paths start at the pack's root, as `marketing/ads/SKILL.md`, and never leave it.
Nothing in a directory is executed; a directory is addressed as `local/<its parent>/<its name>`, or as `--as local/<owner>/<name>` says, and is verified, since the person chose it, so its content is served in full under its license with no provenance notice ([addresses](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/address.md#served-from-a-machine)).
What a read prints goes through a pipe byte for byte, for the agent or the script that reads it;
at a terminal, a control character in it, which the terminal would take as a command of its own, is shown as U+FFFD, the replacement character, on standard output and standard error alike, but a tab, a line end and a carriage return that ends a line ([ADR-0150](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/cli.md)).
A line a read prints to be run is spelled for bash, zsh and PowerShell, so that it runs as printed in any of the three; the command prompt of Windows (`cmd.exe`), which reads no single quotes, is not served ([ADR-0135](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/cli.md)).

`find` answers with the nearest the pack has whether or not one fits, so it says how its results match ([how a result matches](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/tools.md#how-a-result-matches)):
a close match says so after its name and by what, the loose ones follow on a line each with what counts against them, and where every result is loose the first sentence is `No close match for "…"`, which is the moment to go on without a skill or to ask in other words.
`--json` carries what was judged and from what as each result's `match`.

### A deployment without TLS

An installation on a private network is often reached as `http://<address or name>:<port>`, with no TLS in front of it.
The command reads it there, and sends its token there, where the origin's host is this machine or on a private network ([ADR-0176](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/cli.md)): `localhost`;
an address that is loopback (`127.0.0.0/8`, `::1`), private (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local (`169.254.0.0/16`, `fe80::/10`), in `100.64.0.0/10`, where overlay networks number theirs, or unique local (`fc00::/7`); or a name at least one address of which is one of these, asked of the system's resolver once in a run, before anything is sent.
A machine is registered under its name with every address it has, a routable IPv6 one among them where its network has IPv6, and is a machine of the private network all the same.
Nothing is said where plain HTTP is taken.

Any other origin written `http://` is a usage error, exit `64`, wherever it was given: with `--url`, in `SKILLCDN_URL`, in `.skillcdn.json` or as the URL of a pack.
The command says why, for a name with one address it resolved to, and what to do instead; nothing is sent to it, and `login` keeps no token for it.
A name that does not resolve is a deployment that cannot be reached, exit `2`, as over `https://`.
`use` writes the origin as it is spelled and `status` prints it, without asking a resolver: the file is read on other machines, where the name may resolve to something else.
The rule keeps a token from crossing the internet because an origin was written with the wrong scheme; it is no guard against whoever answers for a name.
It is for a deployment alone: the embeddings server and the reranker of a directory's search are asked as `EMBEDDINGS_URL` and `RERANKER_URL` name them, `http://` on any host included, as a deployment asks them.

A private network that numbers itself with addresses of the internet is read by naming its hosts in the environment variable `SKILLCDN_PLAIN_HTTP`: host names and IP addresses between commas, as `SKILLCDN_PLAIN_HTTP=packs.example,203.0.113.9`, with no scheme, no port and no wildcard, in any case.
A host it lists is read over plain HTTP whatever it resolves to, on any port.
Only the environment says it: no option does and `.skillcdn.json` cannot, since which hosts are a person's own is theirs to say and not a checkout's.
A value that is no such list is a usage error wherever a deployment is named `http://`.

## A private pack, and a bound directory

A private repository is connected with a code a person approves ([ADR-0059](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/access.md)): `skillcdn login --url <origin> gh/<owner>/<repo>` prints the deployment's page for a code and the code;
the person opens the page signed in, checks that it shows the same code, names the token and says how long it is good for, and approves; the command receives a repository token ([permissions](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/permissions.md#a-command-connects-with-a-code)) and keeps it, never showing it.
An agent running the command relays the page and the code to its person and waits; the code is good for fifteen minutes.
In a directory bound to the pack the address is left out.
A token made by hand, on an account page or received by an app, is read from standard input with `--token-stdin` instead, asked for without echo at a terminal and piped in by a job; for one run, `SKILLCDN_URL` and `SKILLCDN_TOKEN` together do the same.
Tokens are kept in the person's configuration directory (`~/.config/skillcdn/credentials.json`, or under `XDG_CONFIG_HOME`), readable by them alone where the system can say so, one per deployment and repository (a second login for the same replaces the first here and says since when it was kept;
the first stays alive at the deployment until it is disconnected on the account page), and each is presented to the deployment it was kept for, at the repository it reads, and nowhere else.
`skillcdn logins` names the deployments and repositories, never the tokens; `skillcdn logout --url <origin> [<address>]` forgets them.

The packs of a deployment's own directory, where it keeps accounts of its own, are connected the same way ([ADR-0179](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/installation.md)): `skillcdn login --url <origin> local/<owner>/<name>` for one pack, `local/<owner>` for the packs of an owner or `local` for every pack, with `--publish` to publish there as well.
The person signs in on the page of the code with their email and password and approves where a grant of theirs covers the request; where none does, the page says that an administrator decides.
The token is the account's, named and given a lifetime on that page as for a repository (the command and the machine, and 90 days, unless the person says otherwise, no end included), listed on the account page and stopped when the grant is.
A read or a publish of a pack of the directory presents the token kept for that pack, else for its owner's packs, else for every pack, else the one kept for the deployment; `publish`, `pull` and `versions` take one kept to publish first.

`skillcdn use gh/acme/skills [--url <origin>]` binds the working directory to a pack at a deployment, and `skillcdn use ./packs/acme` to a directory on this machine, read with no deployment and no token:
it writes `.skillcdn.json`, the address and where it is read, nothing secret, meant to be committed, so that a read there or in a directory below needs no pack argument and every agent working in the checkout reads the same pack.
A bare word there is the command's own argument, a folder of the pack or a word to find, even where a directory of that name is here, as every folder is in a checkout bound to its own pack; another pack on this machine is written as a path, `./<name>`.
A public repository whose file names a deployment of its own or a private pack lists it in `.gitignore` instead, since that is the organization's to know, and each clone runs `skillcdn use` once; `use` says so when it writes the file.

The file is committed, and a read that names no pack follows it without anyone having typed the directory it names.
So a directory it names is read where it is in the directory the file is in, or below it; one outside it, `../packs/acme`, a path from the root of the machine or a link in the checkout that leads out, is bound and read only where it is a pack, with a `SKILLCDN.md` at its root as a regular file ([ADR-0163](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/cli.md)).
`use` writes no other binding, a read through one ends with `2` and says where the binding leads and why it is not read, and `status` says the same; such a directory is read by naming it to the command, as any directory is, or once it has a manifest.

Nothing tells an agent to look until the checkout says so, which is why `use` prints the sentence for the checkout's agreement (`AGENTS.md`, or `CLAUDE.md` where that is the file agents read), to be copied as it is:

> **Bound to a pack?**
> Before the first step, run `skillcdn status`: when it names a pack, or `.skillcdn.json` is in this checkout, read that pack's skills and load the one the task calls for (its answer says how).

`skillcdn status` says what the directory reads and where, whether a token is kept for it, and the command's version, without reading the pack: an agent that meets a checkout runs it first.

## Serving a directory

A directory is served as a deployment serves a pack, for a machine without a deployment, a network without one, or a pack not pushed yet ([ADR-0057](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/packages.md)).
`skillcdn mcp <directory>` serves it to the MCP client that started the command, over standard input and output: in the client's configuration, a stdio server whose command is `skillcdn` with the arguments `mcp` and the directory.
`skillcdn serve <directory>... [--port <port>] [--host <host>] [--allow-host <name>]...` serves directories over HTTP on this machine, an MCP server at `http://<host>:<port>/local/<owner>/<name>` for each and the REST API of the address under `/api/v1/`, on `127.0.0.1` at port `11189` unless told otherwise, until stopped;
`GET /` on that port lists the packs served, each address with its directory, and says how to connect.
Either way the client gets what [the MCP surface](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/tools.md#served-from-a-machine) gives it from a deployment, the tools, the `use_skill` prompt and the skills extension, with the directory read again when its files change, a directory deleted and made anew in its place included, and nothing in it executed;
a client is told to keep nothing it reads, since a working tree changes without a commit.
A picture or an original of the directory, which the tools do not carry, is named by its `file:` URL over standard input and output, where the client is on this machine, and over HTTP by the server's own route, `GET /api/v1/raw/<address>?path=`, which sends the file as an attachment, whatever its size ([ADR-0077](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/serving.md)).
Whoever reaches the port reads everything served, since nothing signs anyone in: keep it on this machine, or on a network of your own.
It answers a request addressed to `localhost`, an IP address or a name of its own, the `--host` it listens on and the names of the next paragraph, and none for another host name or sent by a page of another origin, so that a web page open in a browser on the machine cannot read what it serves;
a command, an agent and an MCP client send no origin and are answered ([ADR-0151](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/cli.md)).
The server is [`@skillcdn/serve`](https://www.npmjs.com/package/@skillcdn/serve), the package a deployment composes as well.

For other machines, `--host` says where the server listens, as `--host 0.0.0.0` for every interface, and they reach it wherever the network lets them in:
at an IP address of the machine, and by the machine's own name, `http://<machine>:<port>`, as the system says it, its first label, and that label under `.local`, in any case ([ADR-0164](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/cli.md)).
A server on the loopback alone, `localhost` or a loopback address, does not answer at the machine's name.
`--allow-host <name>`, given once for each, names what else the server is reached by, the name a proxy in front of it presents or an alias in DNS: a host name of letters, digits, hyphens and dots, with no scheme and no port, never a wildcard.
A name with letters outside ASCII is given as DNS spells it (`xn--...`), which is how a browser asks for it; the machine's own name is compared in that spelling as well.
A page of the server's own origin is answered under whichever of these names it was asked at.
The port of the host a request is addressed to is not compared, so a forwarded port or a proxy that changes the port is answered; a page's request is answered only where its origin, port included, is the one the request was addressed to.
When it starts, the command says where it is reached beyond `localhost`, and, where it listens for other machines, that nothing signs anyone in.
The command on one of those machines, or on this one, reads what is served at that address, `skillcdn skills local/<owner>/<name> --url http://<machine>:<port>`, where the name resolves to an address of a private network among those it has ([a deployment without TLS](#a-deployment-without-tls)).

## Searching by meaning

A directory is searched by words alone unless `EMBEDDINGS_URL` and `EMBEDDINGS_MODEL` name an embeddings server, the variables a deployment takes, with the same defaults ([the deployment contract](https://github.com/skillcdn/skillcdn/blob/main/deploy/README.md#environment-contract)); `RERANKER_URL` and `RERANKER_MODEL` add a reranking server.
With them, `find`, `mcp` and `serve` embed the sections of the directory's documents, and the name and description of each skill as one text of its own, as a deployment embeds them ([ADR-0064](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/search.md), [ADR-0065](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/deploy.md)) and rank by words and meaning,
which the last line of a result says ([words and meaning](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/tools.md#words-and-meaning)); a served directory answers by words alone until its vectors arrive, `find` waits for them, and a read without words calls no server.
`skillcdn embed <directory>` embeds ahead of the first search: on a machine without a GPU a pack of thousands of sections takes hours, so the command says how many documents there are, every little while how many are done and about how long is left, and at the end what it embedded; a run that is stopped keeps what it made, and whatever reads the directory next finds the vectors there.
While a served directory is still being embedded, the last line of a result says how far it is.
The vectors are kept in the cache directory (`~/.cache/skillcdn/vectors`, or under `XDG_CACHE_HOME`) by the hash of each file, under the model's name and dimensions, so that a directory is embedded once on a machine, a run after an edit embeds the files that changed, and a change of model embeds everything again under a new name;
a manifest's `search: { meaning: false }` keeps its documents to the words, as at a deployment.
The text of the documents goes to the server named and nowhere else.
The adapters are [`@skillcdn/inference`](https://www.npmjs.com/package/@skillcdn/inference), the ones a deployment uses; a server that does not answer leaves the words to answer, with a line on standard error, and the next read tries the rest again.
`EMBEDDINGS_NEAR` and `EMBEDDINGS_FAR`, `RERANKER_RELEVANT` and `RERANKER_IRRELEVANT` say what the numbers of the models mean, as at a deployment and with no default: without them a result is judged by its words alone, and its similarity and score are only passed on.

## Checking a pack

`skillcdn check [directory]` reads a directory the same way and prints what an agent would get:
its own version and the version of the reading rules it applied, the repository manifest, the license, whether the list of the MCP skills extension names the pack's skills, with what their names and descriptions come to of the 4,000 characters a listing holds,
every skill with its files, its warnings, its license, whether the MCP skills extension lists it and whether the document it serves there, in one piece, is over the 24 KiB a tool result is kept within,
and how large its context is and in how many pages an agent reads it (with what its included files weigh where it is over the 16 KiB a skill aims at, and where a page ends inside a table, a code block or a line), the documents outside the skills,
linked references, what is not served and why, the index diagnostics, the kinds of work as `skillcdn skills --kinds` says them, with what they come to of their 1,500 characters, and what a client is told on connect.
An index diagnostic is something the indexer could not read as intended, with the same reason a deployment shows;
a `SKILL.md` whose front-matter is not valid YAML is the usual one, and a local link that names no file, a link whose fragment names no section of its file, a quotation of a document made from the pack's documents that is not in the section it names, a picture without alternative text,
a picture or an original that is not there, a skill's reference to a file that is not text, or a file with more links than are inspected, which is told the bound it passed and how to mend it (`reference_limit`), are the others ([the format](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/skill-repo.md#required)).
A note is something an author may want to know that fails nothing:
a section longer than one read carries (`section_large`), skills over the size a skill aims at (`skill_large`), skills the extension serves as a document of more than a tool result holds (`served_large`), pages of a skill that end inside a code block or a line (`page_cut`),
Markdown documents without a heading, each one section that a search answers with whole (`no_headings`), or without a title, each listed by its path (`no_title`), and a pack that is its manifest alone (`manifest_only`).
The license line says how a directory is served, in full, and what a deployment would do with the same pack as a repository.
Add it to the repository (`npm install --save-dev @skillcdn/cli`) and run it from a script or a CI job:

```yaml
- run: npx @skillcdn/cli@latest check
```

A directory that holds no pack, no `SKILLCDN.md` at its root, no skill and no document, fails the check with `1`, as `skillcdn publish` and a deployment refuse it; the report says so, then what makes a pack.
So does a directory whose root manifest excludes `.`: it serves nothing, and so holds no pack.
Every file it does not serve is named under a reason, as far as twelve paths go: Markdown or JSON outside the directories documents are read from, which it names for the directory; files of other kinds outside them; what `exclude` in a manifest names; what a manifest that could not be read closes; what is hidden under a name that begins with a dot.
It names besides the files that are served and never searched, being neither Markdown nor JSON, and those over the read limit.
`skillcdn help pack` says what a pack is made of, for whoever writes one with no other page at hand ([ADR-0174](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/format.md)).

A link whose destination is a skill URI, `skill://gh/<owner>/<repo>/<path>`, names a file of another pack ([ADR-0120](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/format.md)).
`check` lists such links, and `check --references` reads each once at `--url`, else `SKILLCDN_URL`, else `https://skillcdn.ai`, as `skillcdn file` would: a file that pack does not have fails the check with `1`, and a pack that could not be asked is `not known` and fails nothing.

`@latest` is part of the command: a runner goes on using the version it fetched first, and a command reads by the rules it was built with.
When the npm registry has a later release, `check` says so in a line on standard error, beside the report; the request is the only one `check` makes, never changes its exit code, and is left out with `--offline` or `SKILLCDN_OFFLINE=1`.

## The table of skills in a README

The people who open a pack at its git host read a README, and the list of skills there is a copy kept by hand.
`skillcdn catalog [directory]` makes it from the pack ([ADR-0121](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/cli.md)): a Markdown table of the skills a search would list, in path order, each name linked to its `SKILL.md` with the first sentence of its description, then how many there are.
A first sentence longer than 200 characters is cut there and ends with an ellipsis, so what a row should say belongs in the first sentence of the description.
Printed, for the whole pack or for `--folder <path>`; or written into a file with `--write <file>`, between two comments the file holds:

```markdown
<!-- skillcdn:catalog -->
<!-- /skillcdn:catalog -->
```

The region lists the skills under the folder the file stands in, or under the folder its opening comment names from the root of the pack, `<!-- skillcdn:catalog folder=marketing -->`, with links written from the file; a file may hold several, and nothing outside them is touched.
`--check <file>` writes nothing and exits with `1` when a region is not what `--write` would make it:

```yaml
- run: npx @skillcdn/cli@latest catalog --check README.md
```

## Publishing a pack to a deployment

A deployment that serves packs from a directory of its own, with no git host, takes a finished pack over its REST API where its operator turned that on ([ADR-0173](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/installation.md), [the routes](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/rest.md#publishing-to-the-directory)): what a push is elsewhere.
[The guide](https://github.com/skillcdn/skillcdn/blob/main/docs/guide/publish-a-pack.md) walks through it, for whoever publishes and for the operator.

| Command | What it does |
|---|---|
| `publish <directory> <address>` | Reads the directory as `check` reads it and stops where the check fails, on an index diagnostic or a directory that holds no pack; then sends every file a reader of it reads as one tar archive, read from disk as it is sent, to `local/<owner>/<name>`. The deployment checks it again and puts it in place whole, or refuses it and changes nothing. Prints the commit, what changes for the agents that read the pack (rule files, skills, scripts, then the other files, twenty by name and the rest counted; a first publish says it is the first), the notes and the line that reads it; `--wait` waits until the new commit is the one served; `--json` prints the API's answer. Publishing what is in place changes nothing. |
| `pull <address> <directory>` | Fetches the tree in place into a directory that is empty or not there yet, the originals among them, checked as a deployment checks an upload before anything is written (`PACKS_PUBLISH_MAX_BYTES`, `PACKS_PUBLISH_MAX_FILE_BYTES` and `PACKS_PUBLISH_MAX_FILES` set the bounds, with a deployment's defaults). To change a published pack: pull, change, publish. |
| `versions <address>` | The tree in place and the ones the deployment keeps from before, each with its version, commit, when and by whom it was published: the token's label, and the account that made it while the token is there. |

The deployment is `--url`, else `SKILLCDN_URL`, else the one the directory is bound to.
The token is one that may publish at the address, which begins `scdn_pub_`: kept by `skillcdn login --url <origin> local/<owner>/<name> --publish`, which connects with a code a person approves where a grant lets them publish ([above](#a-private-pack-and-a-bound-directory));
`SKILLCDN_TOKEN` beside `SKILLCDN_URL`; one made by the operator or on an account page, kept by `skillcdn login --url <origin> --token-stdin`; or, with `--token-stdin` and `--url` on the command itself, read from standard input.
It is never an argument, and never the deployment's admin token, which these routes refuse: an operator who publishes makes a token for it.
Exit codes: `0` published or unchanged; `1` the directory has diagnostics or holds no pack, or the deployment refuses it; `2` the directory or the deployment cannot be read, or `--wait` ran out.

## The operator's commands

`skillcdn admin <verb>` is for the operator of a deployment, through its [admin API](https://github.com/skillcdn/skillcdn/blob/main/deploy/README.md#the-admin-api) (ADR-0131: one word with verbs, so that the list every agent reads does not grow with what one operator uses).
`--url` is the address the admin API answers at, always given, and the one address every verb asks: with the compose bundle `http://127.0.0.1:11187` on the host itself (the port of `SKILLCDN_ADMIN_PORT`), since the bundle gives the admin API a port of its own and publishes it to the host alone; for a deployment without `ADMIN_PORT`, the server's own address.
The operator's token goes there and nowhere else: it is `SKILLCDN_ADMIN_TOKEN`, or read from standard input with `--token-stdin`, never an argument and never kept.
`--json` prints the API's answer.
`tokens` and `packs` take `--limit` and `--cursor`, and a page that is not the last ends with how many there are in all and the line that lists the next ([ADR-0183](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/installation.md)).

| Verb | What it does |
|---|---|
| `tokens` | The tokens of the directory's packs: id, what each may, its reach, label and dates. Never a token. |
| `tokens new <reach> --label <label> [--may read\|publish] [--days <n>\|never]` | Makes a token and prints it once. The reach is `local/<owner>/<name>` for one pack, `local/<owner>` for every pack of an owner, `local` for all. It lasts `--days`, 90 unless said, or `never`. To publish, the operator makes one as well: the admin token publishes nothing. |
| `tokens end <id>` | Ends a token, at once. |
| `packs [--limit <n>]` | The packs of the directory: who reads each, public or private and whether that is the pack's own setting, its owner's or the default; commit, index, when and by whom each was published, the versions kept. |
| `visibility <address> public\|private\|inherit` | Who reads the packs of an owner (`local/<owner>`) or one pack (`local/<owner>/<name>`): everyone, or only an administrator, a member a grant covers and a token that reaches it. `inherit` takes the setting away, so that the level above decides: the owner's for a pack, the deployment's `PACKS_ACCESS` for an owner. Holds from the next request. |
| `publications [<address>] [--limit <n>] [--before <cursor>]` | The record, newest first: who published what, from where, and what it changed for agents. A page ends with the line that reads the next. |
| `index <address>` | Asks the worker to index an address now. |
| `versions <address>` | One pack as `skillcdn versions` shows it to its publisher: the tree in place and the ones kept from before. |
| `restore <address> <version>` | Puts a kept version back in place. |
| `withdraw <address>` | Takes a pack out of the directory: its address is nothing from then on, and its index is removed. |

## Exit codes and limits

The command says with its exit code how it went, so a push or a job can be gated on it:

| Code | What it says |
|---|---|
| `0` | Done. |
| `1` | For `check`, index diagnostics were found, or the directory holds no pack; for a read, the pack does not have what was asked for, or refuses it (no such skill, file or folder; a token the deployment does not take). |
| `2` | The pack cannot be read: the directory, a directory a binding names outside its checkout that is no pack, or the deployment, which could not be reached or has not indexed the commit in time. |
| `64` | A usage error. |
| `70` | A failure. |
| `78` | A variable that cannot be read. |

An option a command does not take, one that another command takes included, a word where a command takes none and an option without its value are usage errors: the command says what was wrong and how it is written, and reads nothing.
`skillcdn --version` prints the version alone on standard output, and where the documentation of that version is on standard error; a build that is no release names the pack without a ref ([ADR-0190](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/docs-site.md)).

`.git`, `node_modules` and symbolic links are left out of a directory.
A working directory is read rather than a commit, so untracked or ignored files can make what is printed differ from what is pushed.
The limits a deployment applies can be set through the environment (`INDEX_MAX_FILES`, `INDEX_MAX_FILE_BYTES`, `READ_MAX_FILE_BYTES`, and the others listed in [the deployment contract](https://github.com/skillcdn/skillcdn/blob/main/deploy/README.md#environment-contract)).
The rules themselves are [`@skillcdn/indexer`](https://www.npmjs.com/package/@skillcdn/indexer).

Node.js 24 or newer.

## The reads as a library

A program with commands of its own that reads packs at a deployment prints them as `skillcdn` does, in its own words, with the reads this package exports ([ADR-0110](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/cli.md)).
The entry point imports nothing of the file system and nothing that indexes or serves: the pack is read through [`@skillcdn/client`](https://www.npmjs.com/package/@skillcdn/client).

What such a program brings is its pack, the names of its commands (`words`), the command line that reads on from a cursor (`nextPart`), the one that lists a folder (`browseFolder`) and the one that reads a file (`readFile`); what a read says, how long it may be and where it ends are this package's.
`nextPart` only builds the line: `readPack` calls it more than once for one read, and for parts it tries and does not print, so a cursor it is handed is not one that was shown.
It prints the text as it is and adds nothing to it: a read is made to fit what a host shows of one output with the text it says, and a sentence added after it may pass that bound, or say again or otherwise what the read already says ([ADR-0124](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/results.md)).
A page of a folder, of an outline or of a search holds fewer entries than `limit` asks for where that many would not print within `COMMAND_OUTPUT_MAX_BYTES`; the cursor it answers continues from the first entry it left out.
Where it acts on a read, as a program, it reads `next`, never the text.
`next.pagesLeft` is absent, and a part says that the skill continues without a count, when the pack does not count pages (a deployment older than 0.6.1).
At a terminal it writes the text through `shownAtTerminal`, as the command does, so that a control character a pack holds is shown and not taken by the terminal as a command; through a pipe it writes the text as it is ([ADR-0150](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/cli.md)).

```ts
import { openDeployment, readPack, PackError, ReadMisuse, wroteLine } from "@skillcdn/cli";
import { lineWithout, readOnWithoutLine, shellLine, shownAtTerminal } from "@skillcdn/cli/line";
import { parseAddress } from "@skillcdn/core";

const address = parseAddress("/gh/acme/skills");
if (!address.ok) throw new Error("not an address");
const pack = openDeployment({
  url: "https://skillcdn.ai",
  address: address.value,
  token: undefined,
  fetch,
  userAgent: "my-command",
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
});
const words = { browse: "my skills", search: "my skills --search", load: "my skill", read: "my skill --file" };
const part = await readPack(pack, { read: "skill", path: "marketing/ads/SKILL.md" }, {
  words,
  nextPart: (cursor) =>
    shellLine(["my", "skill", "marketing/ads/SKILL.md", "--cursor", cursor]) ??
    readOnWithoutLine(cursor),
  browseFolder: (path) =>
    shellLine(["my", "skills", path]) ?? lineWithout("my skills", "this skill's folder,"),
  readFile: (path) =>
    shellLine(["my", "skill", "--file", path]) ?? lineWithout("my skill --file", "this file,"),
});
console.log(process.stdout.isTTY ? shownAtTerminal(part.text) : part.text);
```

The package has two entry points.
`@skillcdn/cli` is everything in the table below.
`@skillcdn/cli/line` is the line alone, `shellLine` with `readOnWithoutLine` and `lineWithout`, and `shownAtTerminal`, for a command that starts often and prints a line to run, or anything else at a terminal, without reading a pack:
it loads the address scheme of `@skillcdn/core` and nothing else, where the main entry point loads the reads with zod and yaml ([ADR-0142](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/cli.md)).
A name it exports is the same value the main one exports.

The entry points, and what each is for.
The table names what you start from, not every export: the constants, helpers and types beside them are in the declarations the package ships, with the doc comments they carry, which an editor shows.

| Export | What it is |
|---|---|
| `readPack(pack, read, options)` | One read, as the command prints it, within `COMMAND_OUTPUT_MAX_BYTES` of `@skillcdn/core`. |
| `openDeployment(options)` | A `Pack` at a deployment: its REST API through the client, with a token as the bearer. A read asks for what it reads and nothing first; where the deployment answers that the commit is being indexed, it waits up to `waitMs` for the index and asks again. It sends with the `fetch` it is handed, to the `url` it is handed: which deployment plain HTTP is spoken to is the command's rule, and the caller's to keep. |
| `shellLine(words)` | The words of a command line an agent is given to run, each spelled so that bash, zsh and PowerShell all take it whole, since an agent runs the line in whichever it has: as it is, in single quotes, or in double quotes where it holds a single quote. For a `nextPart` or a `browseFolder` of your own. It answers nothing where a word has no spelling they all take (a single quote beside a `$`, a backtick, a backslash or a `!`; a double quote; a character that does not show): say what to run in a sentence then, and print no line ([ADR-0135](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/cli.md)). It is `shellLine` of `@skillcdn/core`, the same function ([ADR-0152](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/cli.md)). |
| `readOnWithoutLine(cursor)`, `lineWithout(command, given)` | That sentence, as the command says it, so that a reader meets the same words under either command: what stands in place of the line that reads on from a cursor, and in place of a line that names one thing of the pack (`lineWithout("my skills", "this skill's folder,")`). |
| `shownAtTerminal(text)` | The text as a terminal is to show it, as the command writes there: every character a terminal takes as a command of its own (a C0 control but a tab and a line feed, a carriage return but one before a line feed, DEL, a C1 control) as U+FFFD, the replacement character. For what your command writes where its output is a terminal (`isTTY`), the text of a pack above all; through a pipe or into a file, write the text as it is, which an agent or a script reads byte for byte ([ADR-0184](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/cli.md)). |
| `PackError`, `ReadMisuse` | What the pack does not have or refuses, with the API's status and code (`skill.not_found` lists the skills there are, in your words); and what was not asked right, a number out of its range or a pattern that does not parse, worded for a flag (`--limit takes an integer between 1 and 200`). Printing them, and the exit code, are yours. |
| `readNumber(value, name, max)` | A flag's number as the command checks it, with the same words. |

One export needs more than its row:

- `readPack(pack, read, options)`: One read, as the command prints it, within `COMMAND_OUTPUT_MAX_BYTES` of `@skillcdn/core`:
  `skills` (the skills, and the documents outside them counted; in pages where `nextPart` says how to read on, else whole),
  `browse` and `find` (a page, which ends with the line `nextPart` makes where it goes on, else names its cursor),
  `skill` (in parts, each saying how many pages follow it and ending with the line `nextPart` makes, the last saying that the skill is complete),
  `file` (`FILE_PAGE_CHARS` ended at a line unless a limit is given, and fewer where they do not fit),
  `rows` and `code`, and `kinds` (the kinds of work the pack has skills for, as `skillcdn skills --kinds` prints them, in your words; with `json` the kinds as data).
  It answers `{ text }`, `next` where the read goes on (the `cursor` of the next part or page, with `pagesLeft` for a skill, or the `offset` of a file), and for the data reads `holds` as well, what the text holds, for `wroteLine` when you write it to a file.
  `room` keeps as many bytes of the bound free for what you print beside the text.
  Print the text as it is: it says in your words what to read next, and when a skill is complete ([ADR-0124](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/results.md)).
  `json` gives the REST API's JSON instead.
  `words` names the reads in the text, `COMMAND_WORDS` by default, and may name what the next read of a long skill is called (`piece`, "part" by default).
  `browseFolder` makes the line that lists a folder, which a skill names for its own files where it does not list them all or resolve every link: `<words.browse> <path>` by default, which names no pack.
  `readFile` makes the line that reads a file: what a client is told on connect names the page to start from, the overview and the manifest by it, a folder its overview, and a skill its own source; without it they are named by `<words.read> <path>`, which names no pack, the path spelled by `shellLine` and in a sentence where it has no spelling every shell takes.
  `loadFound` is the line that loads a skill a search found, with `<its path>` where the path goes, which the first page of a `find` that found a skill says once as the next step: `<words.load> <its path>` by default; `full: true` of the `find` read prints everything the search knows of a result, as `--full` does ([ADR-0136](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/results.md)).
  `searchKind` is the line that searches a kind's folder, with `<words>` and `<the kind's folder>` where they go and the flag of your command that keeps a search to a folder: given it, `kinds` ends with that line and with `loadFound`, a line each, for a reader to type as they stand; without it `kinds` names the search and the load by `words`, in one sentence that says no flag.
  The `find` read takes its folder as the kinds name one, with its closing slash.
  The mount is asked for once by a read that prints the pack and its commit, and not at all by `rows`, `code` and the reads with `json`; a pack that pages a skill or its listing without end is given up on as `invalid_response`.

## Rules

The rules for changing this package, and the gotchas learned in it, are in [`AGENTS.md`](https://github.com/skillcdn/skillcdn/blob/main/packages/cli/AGENTS.md).
