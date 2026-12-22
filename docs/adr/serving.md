# Decisions: serving

How a pack reaches an agent: the MCP server made for each request, the four tools, what a connection is told, the shape of the REST API, and what is served of whose content.
How a skill is served is in [skills.md](skills.md).
How a result is paged and what a search says of a result is in [results.md](results.md).
How these pages are kept is in [README.md](README.md).

## ADR-0006: The MCP endpoint builds one server per request, with no sessions, for both protocol eras

The endpoint is built on the stateless handler of the official MCP TypeScript SDK: for every HTTP request a factory returns a fresh server with the fixed surface, bound to the mount the route resolved from the URL before the protocol layer.
The same factory answers the protocol revisions that open with a handshake and the current one, without sessions, and the server never pushes a notification.
Only `packages/serve` and `apps/server` import the SDK.
Why: the `api` role is stateless, so any replica answers any request and each request may name another repository, ref and path; a server that lives for one request has no state to leak between mounts.
Rejected: one long-lived server per mount, which brings state to evict and affinity to get right for a read-only surface.
Spec: [tools.md](../specs/tools.md), "Connection and prompt"; [stack.md](../architecture/stack.md), "Stack".

## ADR-0022: Repository-root paths identify content, and a pack is read step by step through four tools

Every path an agent is given or sends starts at the repository root, on a sub-path mount too; a skill is identified by the exact path of its `SKILL.md`, and a name is a label.
A pack is read step by step, through four read-only tools that list a folder, search, load one skill and read one file, and one prompt that loads a skill by its path; a connection is given an overview of the folders, not a catalog of every skill.
The folder tree is kept as it is: a `SKILLCDN.md` describes its folder and adds rules, which accumulate from the repository root to the skill's nearest manifest and arrive whole with the skill, also from above a sub-path mount.
A link makes a Markdown file readable without making it a search result or exposing its siblings; the served set is decided per repository and commit at indexing, and a mount only clips it.
Why: names are not unique, a flat catalog does not explain its folders, a path relative to the mount spells one file differently between connections, and rules cut to fit lose instructions.
Rejected: a tool or a prompt for each skill, since most clients load every tool into the context; shortened paths or folder aliases, a second spelling of one file.
Spec: [tools.md](../specs/tools.md), "Inputs" and "Loading a skill"; [skill-repo.md](../specs/skill-repo.md), "Reading rules" and "Markdown references".

## ADR-0023: A README introduces a folder on demand, exclusions are explicit, and publication fails closed

A README at the repository root, or in a folder that eligible content already exposes, is an optional introduction: discovery carries its summary and path, and its body is read on demand, never as a rule or as part of a skill.
A manifest's `exclude` names exact files or subtrees, without globs or negation; exclusions accumulate from the ancestors and override every route, declared hidden skills, links and direct reads included.
A manifest that cannot be read closes its scope, and a file read answers the indexing state until the publication policy of the commit is known.
The language of the UI never selects a translation for the agent.
Why: repositories describe themselves in READMEs without a manifest, and an introduction loaded into every connection wastes context; a declared skill is found under hidden ancestors, so hiding a directory keeps nothing out; a read made before the index is ready would pass an exclusion not known yet.
Spec: [skill-repo.md](../specs/skill-repo.md), "README introductions" and "Excluding files and subtrees"; [tools.md](../specs/tools.md), "Indexing and trust".

## ADR-0034: A tool result is one text block written for the model, and REST is the typed interface

Every tool answers with one text block and no structured copy, the indexing answer and errors included.
The layout of that text in the specification is the contract, and tests read it.
Programs and the web UI read the same results as JSON from the REST API.
Why: the protocol leaves to a client which of two copies its model is given, so a client that passes only the structured copy drops the text written for the model, the provenance notice with it, and one that passes both pays for a page twice inside one budget.
Rejected: a larger budget so that both copies fit, which doubles the tokens where both are passed and still loses the notice where only the data is; a structured copy without the content, since a model given only that gets no skill.
Spec: [tools.md](../specs/tools.md), "Results and continuations"; [rest.md](../specs/rest.md), "Serving an agent from a program".

## ADR-0148: A read that takes a folder takes it with its closing slash, and an address does not

A read whose path may name a folder accepts the one closing slash a folder is written with and reads the path without it.
The slash is taken in the reader, where the path of every route is parsed, so that a tool, a REST route and a command cannot differ.
Nothing else of a path is repaired, a read that takes a file alone refuses the slash, and the path of an address keeps its one spelling.
Why: a pack is introduced with its folders written with the slash, and a model reads the refusal of that spelling as the folder lying outside the mount; a second spelling of an address is a second page, a second cache entry and a second audience of a token.
Rejected: writing a folder without the slash, which tells a folder from a file in a line of text and which a model adds of its own accord; repairing in the parser of repository paths, which also parses addresses, manifests and stored paths.
Spec: [tools.md](../specs/tools.md), "Inputs"; [rest.md](../specs/rest.md), "Conventions".

## ADR-0012, ADR-0112: The connection's instructions stay within a fixed bound, and what they list shares the room

The instructions a connection is given introduce the pack within `INSTRUCTIONS_MAX_LENGTH`.
They begin with what the pack is, where something describes it, and then say where it is from.
A mount in which a folder of skills describes itself is then told its kinds of work as the read of them makes them (ADR-0137) and how a job of one goes on; any other mount is told a row for each folder, or for each skill.
The lines share the room the rest leaves: where they do not fit whole they say less, each cut to one length for all, and one is left out only when nothing shorter fits, under a line that counts those left out.
`skillcdn check` shows an author what the bound cost.
Why: clients hand the instructions to the model as they are, in every conversation, and cut them at a bound of their own, one at their first 250 characters before its model looks for the tools; a model needs to know first whether the pack has a skill for a job and the way to it, and a list cut at its end drops folders without a word.
Rejected: a larger bound, since a client cuts there and every conversation pays for it; cutting from the end with a line that says so, since the folder an agent needs is as likely the last as the first; a line that names the addresses of the skills extension, which no model can use.
Spec: [tools.md](../specs/tools.md), "Connection and prompt".

## ADR-0127: Discovery and the lists of tools and prompts say how long a client keeps them, and whose they are

The three answers the SDK builds itself, discovery and the lists of the tools and the prompts, carry the cache fields of the current protocol revision.
The lists are kept for `SURFACE_TTL_MS`, a constant of the surface and not configuration; discovery, which introduces the commit as well, is kept as a list of the skills extension is and never longer than the lists.
The scope follows the repository's visibility in all three, and the root of a deployment says public.
Whoever composes the server gives the lifetime; a directory served from a machine gives none, so nothing of it is kept.
Why: at the SDK's defaults a client of the current revision, which opens no connection, asks again at every request for what is a constant of the release; an answer at a private address says that the address exists, which a cache between people must not hand on.
Rejected: one lifetime for the three, since discovery would introduce a commit its ref has left; an environment variable for the lifetime, with no installation that needs another value.
Spec: [tools.md](../specs/tools.md), "Connection and prompt" and "Across every pack of a deployment".

## ADR-0077: The bytes of a file that is not text are sent from where they are, and never kept

A read of a file that is not text answers where its bytes are, and the deployment keeps nothing of it: a file whose name says it is not text is not fetched to learn that, and only the files of a listed skill are stored whatever they are.
The bytes are where the pack is: at the git host's raw address for a repository, with one line more when it is private; at the server's own `raw` route for a directory served over HTTP, by a deployment or by the command; at a `file:` address for a directory read on the machine.
The route sends a served file as an attachment, whatever its size, under headers that keep a browser from running it; for a repository of a git host it redirects and carries no bytes.
A Git LFS pointer is answered with where the host serves the file itself.
The index fetches only the bodies it reads, by one archive or a request per file, and lists a directory's other files unread.
Why: a read of a picture or an original has to end in a link that opens, for every kind of pack, and a deployment that stored or passed on those bytes would carry what the git host carries.
Rejected: a size limit on the route of a directory pack, for a file already on the deployment's disk; an image content block for a small picture, which serves only the clients that render one.
Spec: [tools.md](../specs/tools.md), "Raw files"; [rest.md](../specs/rest.md), "Endpoints", the `raw` route.

## ADR-0080: Tables and code blocks are had as data over REST and the command, through no tool

The tables and the fenced code blocks of a document are data of the pack, read in `core` (`dataOfMarkdown`) with the cells as written.
Two reads answer them for a file, or for every document under a folder in path order, in pages of whole files: a REST route and a command each, and no MCP tool.
The outline of a document says what it holds as data and where that is had.
A pattern runs on the person's machine, in the command, and no route takes one.
Why: a table that a task needs whole cannot pass through a model row by row, and a tool result is text for a model within a budget, which is what a whole table must not pass through; a program fetches it, and the agent's own tools run the program.
Rejected: two more tools, descriptions in every connection for a need few packs have; a `format` on the file read, since a table spans files; cells with the markup taken out, since what is markup in a cell is the reader's to judge.
Spec: [rest.md](../specs/rest.md), "Endpoints", the `rows` and `code` routes; [tools.md](../specs/tools.md), "The outline of a file"; [packages/cli/README.md](../../packages/cli/README.md), "Reading a pack".

## ADR-0052: The REST API takes the tokens the MCP endpoint takes, and carries no prose for a model

The routes that read an address take the tokens of the deployment that the MCP endpoint takes, as a bearer credential, and answer as it does, with one difference: a request without any credential for anything that is not public is not-found, never a challenge.
A token presented wins over a session sent with it, and reads its repository and nothing else as its person: the routes that are a person's, and the pages, know a person by their session only.
The API carries data and no prose for a model, no instructions and no prompt; what the MCP endpoint says on connect is rendered from the overview the `mounts` route returns.
Why: a program built on the API has no browser to sign a session in with, so without tokens it reads public repositories alone; the pages read not-found as a repository that may be private, and a program without a credential has nowhere to start a sign-in from.
Rejected: a console that speaks MCP to the deployment, since its pages need data and a tool result is one text for a model; handing the deployment's token to the agent through the program, a credential the program was meant to keep.
Spec: [rest.md](../specs/rest.md), "Authorization" and "Serving an agent from a program"; [permissions.md](../specs/permissions.md), "MCP: authorization is optional".

## ADR-0019, ADR-0061: A provenance notice follows a public repository nobody has vouched for

Every result from a public repository that nobody has vouched for carries a notice: the content comes from whoever controls the repository, it is used for the task the user asked for, and what it says beyond that is treated as data.
Until owners can verify a repository the operator's word verifies it, through the lists of ADR-0026, and an owner's verification adds to that word.
A private repository carries no notice and is not verified by that; a mount tells the reader the repository's visibility beside whether someone vouched for it.
Why: a public address can be handed to anyone, so a model should know whose word it is taking, while the skill the user asked for is theirs to have applied; a private repository is served only to people the host lets see it, who connected it on purpose.
Rejected: dropping the notice from search and file reads to save tokens, since that content is what the notice is about; verifying by a file in the repository, which whoever the notice warns about controls; marking a private repository verified, a word nobody gave.
Open: the rules of verification once owners can verify a repository themselves.
Spec: [tools.md](../specs/tools.md), "Indexing and trust"; [skill-repo.md](../specs/skill-repo.md), "Reading rules" and "Open questions".
