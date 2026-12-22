# Decisions: cli

The `skillcdn` command: how it reads a pack, how its commands and its help are laid out, what it prints to be run and shows at a terminal, what of it other programs import, how it reaches a deployment, and how it serves a directory.
How these pages are kept is in [README.md](README.md).

## ADR-0055: The command reads a pack as a deployment serves it, from a directory first, in the tools' words

Each read of the MCP surface is a command that prints the text the matching tool gives a model, from the same renderers of `core` with the reads named as the commands (`ToolWords`), or the matching REST route's JSON with `--json`.
A pack is a directory on this machine first, read as the indexer reads a commit into an index in memory and by the reader a deployment reads with, as a verified mount (ADR-0053); a deployment is the next source (ADR-0056), and the commands do not change for it.
A test of the server holds the two answers equal for one commit.
The command itself is thin: arguments, output and exit codes, which are a contract.
Why: an agent with a shell and no MCP connection, or no deployment within reach, needs the same skills, and an agent that learned one surface reads the other.
Rejected: words of the command's own for each result, a second rendering to keep in step with the tools'.
Spec: [packages/cli/README.md](../../packages/cli/README.md), "Reading a pack" and "Exit codes and limits"; [tools.md](../specs/tools.md), "Browse and search".

## ADR-0131: The commands are one table with a bounded help, and `skills` lists the skills alone

The commands are one table: a row says whom a command is for, what follows its name, what it answers and the options it takes; the help's list, the options a command refuses and the names a mistyped word is answered with are read from it.
A command is added as a row, a page of help and a case of the dispatch; an operator's commands stand under one word with verbs (`admin`), one line of the list.
Tests hold the help within its bounds, and a mistake is answered with a sentence and the usage lines, as a usage error.
The pack comes first when one is given; in a directory bound to a pack a bare word is the command's own argument.
`skillcdn skills` lists the skills and counts the documents outside them.
What a read prints to be run is a whole line (ADR-0135).
Why: agents read the help most, and every byte printed is context spent; an option read and dropped answers another question than the one asked.
Rejected: nouns over the commands (`skillcdn pack skills`), since every checkout's agreement names them as they are; a flag of `skills` that lists the documents, since `browse` and `find` are that read; the whole page after a misuse, which is one command away.
Spec: [packages/cli/README.md](../../packages/cli/README.md), "Reading a pack", "A private pack, and a bound directory" and "The operator's commands"; [packages/cli/AGENTS.md](../../packages/cli/AGENTS.md), "Rules".

## ADR-0135, ADR-0152: A line printed to run is spelled once, in core, for bash, zsh and PowerShell alike, or not printed

What a read tells its reader to run next is a whole line, with the pack as it was given and where it is read, made by whoever names the reads: the command, or a program with commands of its own through the options of `readPack` and `ToolWords`.
Each word is spelled so that bash, zsh and PowerShell all take it whole and expand nothing in it.
Where a word has no spelling all three take, no line is printed: a sentence says what to run, and a page then names its cursor.
`shellLine` of `core` makes the line, or nothing, for the command and the web pages alike, and the command's package exports the same function.
Why: an agent runs the line in whichever shell it has, and some of its words are the pack's, so a line one shell reads as something else is worse than none; two copies of the spelling drift apart.
Rejected: bash's spelling wherever the three share none; asking the environment which shell runs the command, which it does not say; a line for each shell, since every page would end with two.
Spec: [packages/cli/README.md](../../packages/cli/README.md), "The reads as a library"; [packages/cli/AGENTS.md](../../packages/cli/AGENTS.md), "Rules"; [connect-guide.md](../../apps/web/connect-guide.md), "Behavior".

## ADR-0110: The reads of the command are a library for programs with commands of their own

`@skillcdn/cli` has a library entry point beside its command: `readPack` does one read as the command does and answers its text, in the caller's words for the reads, and the command calls the same function.
The lines that read on are the caller's to make, and what goes wrong is thrown for the caller to say; printing, files and exit codes are the caller's.
A pack at a deployment comes from `openDeployment`, over the client, and the entry point imports nothing that indexes, serves or reads the file system.
Only what every command that reads a pack prints the same is in the library, and that text is a public surface.
Why: a copy of the layer between a pack and the printed text drifts from the command with every change.
Rejected: the layer in `core`, since it pages through a pack, which is input and output; the layer in the client, since the same reads print a directory on the machine.
Spec: [packages/cli/README.md](../../packages/cli/README.md), "The reads as a library".

## ADR-0142: The line an agent is given to run has a light entry point of its own, `@skillcdn/cli/line`

`@skillcdn/cli/line` is the line alone: `shellLine`, the sentences that stand in its place where it has no spelling, and what is shown at a terminal (ADR-0150).
It loads the address scheme of `core` and nothing else, and the main entry point exports the same names as the same values; tests hold both.
`@skillcdn/core/address` exports the check of the characters the line refuses a word for.
Why: a program with commands of its own prints such a line from commands that read no pack, at every step of an agent, and importing the reads for it loads the whole of `core` with its parsers; sentences each program writes for itself drift from the command's.
Rejected: an entry point of `core` for the text-safety check alone, which leads to one for every module (ADR-0140); exporting the reason alone and leaving each program to build its sentences.
Spec: [packages/cli/README.md](../../packages/cli/README.md), "The reads as a library"; [packages/core/README.md](../../packages/core/README.md), "Entry points".

## ADR-0150, ADR-0184: At a terminal a control character is shown as a placeholder, by a rule other programs import

Where standard output or standard error is a terminal, the command writes a control character as the replacement character, whoever's text it is; through a pipe or into a file every byte goes as it is.
The module that holds the process says which output is a terminal, and the protocol `skillcdn mcp` speaks is not text for one.
The rule is one function, `shownAtTerminal`, exported by the line entry point (ADR-0142) and the main one; its module imports nothing, and when to call it is the caller's.
Why: a pack's text is written by whoever can push to its repository, and a terminal takes a control character as a command that can rewrite what was printed, a line to run among it; an agent or a script reads a pipe byte for byte.
Rejected: the same at a pipe, since a script would read other bytes than the pack holds; refusing such text at indexing, since a deployment would serve less than the pack for a matter of where text is shown; dropping the characters or writing them as escapes, since one hides that something was there and the other looks like the pack's own text.
Spec: [packages/cli/README.md](../../packages/cli/README.md), "Reading a pack" and "The reads as a library".

## ADR-0163: A binding reads a directory outside its checkout only where it is a pack

A directory that `.skillcdn.json` names (ADR-0056) is read where it is in the directory that holds the file, or below it; one outside is read only where it is a pack, with a manifest at its root as a regular file.
The two are compared with every link resolved, and the manifest is looked at without following one.
A refused read ends as a pack that cannot be read and says how to read the directory; `use` writes no binding a read would refuse, and `status` says of one that it is not read.
A directory named on the command line is read wherever it is.
Why: the file is committed, so a read that names no pack follows what the checkout's author wrote, into a folder nobody typed; a manifest says a folder was written to be read by agents, and nothing a checkout carries can put one outside it.
Rejected: never reading outside the checkout, since a pack not yet pushed is used from the project beside it; asking at a terminal, since under an agent nobody answers; a list of allowed directories in the person's configuration, a second file for what the manifest says.
Spec: [packages/cli/README.md](../../packages/cli/README.md), "A private pack, and a bound directory"; [security.md](../architecture/security.md), "Security model".

## ADR-0176: The command speaks plain HTTP to a deployment on this machine or a private network, and to no other

An origin is written `https://` or `http://`: `https://` is spoken to any host, `http://` only to this machine, to an address of a private network, and to a name at least one address of which is one.
A host the person's own environment lists (`SKILLCDN_PLAIN_HTTP`) is spoken to whatever it resolves to; no option and no file of a checkout can say it.
Any other origin written `http://` is a usage error before anything is sent, and no token is kept for it.
The transport of a run asks, once for each origin, so every command that sends anything passes it; the rule is the command's, not the client's, and does not hold for the embeddings server, the reranker or the registry.
Why: an installation on a closed network has no TLS in front of it, while a token must not cross the internet because an origin was written with the wrong scheme; the rule guards against that accident, not against whoever answers for a name.
Rejected: a name taken only where every address of it is private, which refuses machines of a private network that has IPv6; a switch for plain HTTP everywhere, which is set once and stays set; a warning in place of the refusal, since by then the token is sent.
Spec: [packages/cli/README.md](../../packages/cli/README.md), "A deployment without TLS"; [security.md](../architecture/security.md), "Security model".

## ADR-0121: The command writes the table of a pack's skills into its README, between two comments

`skillcdn catalog` makes the table of a directory's skills that a search would list, a row for each with the first sentence of its description, and writes it between two comments of a file, touching nothing else of it.
A region lists the skills under the folder its file stands in, or under the one its opening comment names.
A check writes nothing and fails when a region is not what writing would make it, so a job holds the README to the pack.
None of this is the format: the comments mean something to the command alone, and the index and the server know nothing of them.
Why: the list a person reads at the git host is otherwise a copy kept by hand, which nothing holds to the skills.
Rejected: an option of `check` for the regions, since `check` reports what an agent would get; a template for the row, since one shape every pack's readers know is worth more than a language for shapes; writing at a heading without comments, since the command would have to guess where the list ends.
Spec: [packages/cli/README.md](../../packages/cli/README.md), "The table of skills in a README".

## ADR-0151, ADR-0164: The local server answers only at its own names, and to no page of another origin

`skillcdn serve` answers a request only when the host it is addressed to is `localhost`, an IP address or a name of its own: the host it listens on, the names it is given (`--allow-host`) and, only where it listens beyond the loopback, the machine's own name.
A request that carries an origin is answered only when that is the origin it was addressed to; one without, as a command, an agent and an MCP client send it, is answered, and no CORS headers are sent.
Where the server listens and what it is called are two options, and `@skillcdn/serve` is handed the machine's name and asks the system for none.
Every answer of the address routes, a deployment's too, says to take it as the type it names.
Why: the server signs no one in and reads a machine's own files, so a page open in a browser, or one whose host name was made to resolve to the machine, must not read it; a machine on a network of its own is called by its name.
Rejected: a token for the local server, a sign-in on a server whose point is to have none; answering at any name that resolves to the machine, which is the name a page made resolve here; a wildcard for the names, which turns the check off.
Spec: [packages/cli/README.md](../../packages/cli/README.md), "Serving a directory"; [packages/serve/README.md](../../packages/serve/README.md), "What it exports"; [rest.md](../specs/rest.md), "Conventions".
