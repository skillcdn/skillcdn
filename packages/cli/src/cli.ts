import { readFileSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  rmdir,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { Readable, type Writable } from "node:stream";
import { parseArgs } from "node:util";
import { ApiError, createClient, type FetchLike, type SkillCdnClient } from "@skillcdn/client";
import {
  type Address,
  BROWSE_DEFAULT_LIMIT,
  BROWSE_MAX_LIMIT,
  type Clock,
  COMMAND_OUTPUT_MAX_BYTES,
  FIND_DEFAULT_LIMIT,
  FIND_MAX_LIMIT,
  formatAddress,
  HUB_DEFAULT_LIMIT,
  HUB_MAX_LIMIT,
  hubResultOf,
  type IndexLimits,
  isGitHostAddress,
  KINDS_MAX_LENGTH,
  MANAGE_PAGE_MAX,
  parseAddress,
  parseSkillUri,
  READ_FILE_DEFAULT_LIMIT,
  READ_FILE_MAX_LIMIT,
  type RestConnectClaimed,
  type RestConnectStarted,
  type RestMount,
  type RestPublished,
  ROOT_PATH,
  renderHubResult,
} from "@skillcdn/core";
import {
  checkDirectory,
  listPackedFiles,
  NO_PACK,
  openWorkingTreeFile,
  type PackReferenceAsked,
  type PackReferenceVerdict,
  packFiles,
  readDirectory,
  readIndexLimits,
  reviewDirectory,
  type TarLimits,
  unpackTar,
  WHAT_MAKES_A_PACK,
} from "@skillcdn/indexer";
import {
  createEmbeddingsApi,
  createRerankApi,
  inferenceFetch,
  withQueryCache,
} from "@skillcdn/inference";
import { ReaderInputError } from "@skillcdn/reader";
import {
  createLocalApp,
  listenOn,
  listensBeyondLoopback,
  localNames,
  type ServeLogger,
  serveOverStdio,
} from "@skillcdn/serve";
import { catalogTable, writeCatalogRegions } from "./catalog.js";
import {
  type CredentialStore,
  createMemoryStore,
  EMPTY_CREDENTIALS,
  keptAt,
  type Login,
  localReachIn,
  loginAt,
  originOf,
  repositoryOf,
  withLogin,
  withoutLogin,
} from "./credentials.js";
import {
  type BindingRefusal,
  boundDirectoryRefusal,
  createMemoryDirectoryStore,
  DIRECTORY_FILE,
  type DirectorySettings,
  type DirectoryStore,
} from "./directory.js";
import { documentationLine } from "./documentation.js";
import { lineWithout, readOnWithoutLine, shellLine } from "./line.js";
import {
  type LocalMeaning,
  type LocalMount,
  localAddress,
  localReader,
  type MountedDirectory,
  mountDirectory,
  openDirectory,
  watchDirectory,
} from "./local.js";
import { type Pack, PackError } from "./pack.js";
import {
  type AddressesOf,
  beforeSending,
  handedIn,
  PLAIN_HTTP_VARIABLE,
  refusedBy,
  runTransport,
  systemAddresses,
} from "./plain-http.js";
import {
  failureLines,
  newTokenText,
  packsText,
  publicationsText,
  publishedText,
  sizeOf,
  tokensText,
  versionsText,
  visibilitySetText,
  withdrawnText,
} from "./publish.js";
import {
  COMMAND_WORDS,
  FILE_PAGE_CHARS,
  type PackRead,
  ReadMisuse,
  readNumber,
  readPack,
  wroteLine,
} from "./read.js";
import { asPackError, openDeployment } from "./remote.js";
import { shownAtTerminal } from "./terminal.js";
import { createMemoryVectorCache, type VectorCache } from "./vectors.js";

/** What the command reads and writes, handed in so that a test runs it without a process. */
export interface CliIo {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  /**
   * Which of the two outputs is a terminal: what is written to one has its control characters
   * shown as a placeholder, and what goes through a pipe is written as it is. Neither when left
   * out.
   */
  readonly terminal?: { readonly stdout: boolean; readonly stderr: boolean } | undefined;
  /** Where a relative directory is resolved from; the process's directory when left out. */
  readonly cwd?: string | undefined;
  /** How a deployment is reached; the platform's `fetch` when left out. */
  readonly fetch?: FetchLike | undefined;
  /**
   * The addresses a host name resolves to, asked before anything is sent to a deployment named
   * by one over `http://` (ADR-0176); the system's resolver when left out.
   */
  readonly addresses?: AddressesOf | undefined;
  /** All of standard input, for a token given to `login`. */
  readonly readStdin?: (() => Promise<string>) | undefined;
  /** Where the logins are kept; nowhere, for this run only, when left out. */
  readonly store?: CredentialStore | undefined;
  /** What the working directory says of the pack it reads; nothing, when left out. */
  readonly directory?: DirectoryStore | undefined;
  readonly sleep?: ((ms: number) => Promise<void>) | undefined;
  readonly now?: (() => Date) | undefined;
  /** What the command calls itself to a deployment. */
  readonly userAgent?: string | undefined;
  /**
   * What the command calls itself to a person, when it asks to connect: the agent it runs
   * under and the machine, as `Claude Code on a laptop`. "An agent" when left out.
   */
  readonly agentName?: string | undefined;
  /**
   * Keeps a server running until the person stops it, and resolves then. Left out, `serve`
   * returns as soon as it is serving, and `mcp` when the client closes its end.
   */
  readonly hold?: (() => Promise<void>) | undefined;
  /** The process's standard input and output, which `mcp` speaks the protocol over. */
  readonly streams?: { readonly stdin: Readable; readonly stdout: Writable } | undefined;
  /**
   * This machine's own name, which `serve` answers at where it listens beyond the loopback
   * (ADR-0164); no such name when left out.
   */
  readonly hostname?: string | undefined;
  /** How `serve` listens on its host and port; over HTTP when left out. */
  readonly listen?: typeof listenOn | undefined;
  /**
   * Where the vectors of a directory's sections are kept between runs, for the search by
   * meaning; in memory, for this run only, when left out.
   */
  readonly vectors?: VectorCache | undefined;
}

// Exit codes, as the server's roles use them: 64 for a usage error, 78 for configuration that
// cannot be read, 70 for an internal failure. `check` itself answers 0, 1 or 2; a read answers
// 1 for what the pack does not have or refuses, and 2 for a pack that cannot be read at all.
export const EXIT_MISSING = 1;
export const EXIT_UNREADABLE = 2;
export const EXIT_USAGE = 64;
export const EXIT_FAILURE = 70;
export const EXIT_CONFIG = 78;

/** Where a pack is read when nothing says otherwise. */
export const DEFAULT_ORIGIN = "https://skillcdn.ai";

/** Where `serve` listens when nothing says otherwise: this machine alone. */
export const DEFAULT_HOST = "127.0.0.1";
export const DEFAULT_PORT = 11189;

export { COMMAND_WORDS, FILE_PAGE_CHARS, OUTPUT_CHARS } from "./read.js";

// The commands are one table (ADR-0131): a row says whom a command is for, what follows its name,
// one line of what it answers and the options it takes. The list `skillcdn help` prints, the
// options a command refuses and the names a mistyped one is answered with are all read from it,
// so a command is added as a row here, a page in HELP and a case in `runCli`.

/** Whom a command is for: the headings of the list, in its order. */
const GROUPS = [
  { key: "read", title: "Read a pack" },
  { key: "write", title: "Write a pack" },
  { key: "publish", title: "Publish a pack" },
  { key: "serve", title: "Serve a directory" },
  { key: "connect", title: "Connect" },
  { key: "operate", title: "Operate a deployment" },
] as const;

interface CommandRow {
  readonly group: (typeof GROUPS)[number]["key"];
  /** What follows the name on its line of the list. */
  readonly takes: string;
  /** One line of what it answers; its page of help says the rest. */
  readonly summary: string;
  /** The options it takes beside --help. Any other is refused, one of another command too. */
  readonly options: readonly Exclude<keyof typeof OPTIONS, "help">[];
}

/** Every command, in the order its group lists it. Recorded in `surface/command.txt`. */
export const TABLE = {
  status: {
    group: "read",
    takes: "",
    summary: "What this directory reads, and what to run next.",
    options: [],
  },
  skills: {
    group: "read",
    takes: "[<pack>]",
    summary: "What a client is told on connect, then every skill.",
    options: ["as", "url", "json", "cursor", "kinds"],
  },
  find: {
    group: "read",
    takes: "[<pack>] <words...>",
    summary: "What the words find in the pack.",
    options: ["as", "url", "json", "cursor", "limit", "path", "full"],
  },
  browse: {
    group: "read",
    takes: "[<pack>] [<folder>]",
    summary: "What a folder holds, or the outline of a file.",
    options: ["as", "url", "json", "cursor", "limit"],
  },
  skill: {
    group: "read",
    takes: "[<pack>] <path>",
    summary: "A skill whole: rules, instructions and includes.",
    options: ["as", "url", "json", "cursor"],
  },
  file: {
    group: "read",
    takes: "[<pack>] <path>",
    summary: "A page of a file, or what a folder holds.",
    options: ["as", "url", "json", "offset", "limit"],
  },
  rows: {
    group: "read",
    takes: "[<pack>] [<path>]",
    summary: "The tables under a path, as CSV or JSON.",
    options: ["as", "url", "json", "heading", "format", "out"],
  },
  code: {
    group: "read",
    takes: "[<pack>] [<path>]",
    summary: "The fenced code blocks under a path.",
    options: ["as", "url", "json", "heading", "grep", "out"],
  },
  search: {
    group: "read",
    takes: "<words...>",
    summary: "What the words find across a deployment's packs.",
    options: ["url", "json", "limit", "full"],
  },
  check: {
    group: "write",
    takes: "[<directory>]",
    summary: "What an agent would get from it.",
    options: ["references", "offline", "url"],
  },
  catalog: {
    group: "write",
    takes: "[<directory>]",
    summary: "Its skills as a table for a README.",
    options: ["folder", "write", "check"],
  },
  publish: {
    group: "publish",
    takes: "<directory> <address>",
    summary: "Check a directory and put it in place.",
    options: ["url", "json", "wait", "token-stdin"],
  },
  pull: {
    group: "publish",
    takes: "<address> <directory>",
    summary: "Fetch a published pack to change it.",
    options: ["url", "token-stdin"],
  },
  versions: {
    group: "publish",
    takes: "<address>",
    summary: "What is in place, and what is kept.",
    options: ["url", "json", "token-stdin"],
  },
  mcp: {
    group: "serve",
    takes: "<directory>",
    summary: "To the MCP client that started it.",
    options: ["as"],
  },
  serve: {
    group: "serve",
    takes: "<directory>...",
    summary: "Over HTTP on this machine: MCP and the REST API.",
    options: ["as", "port", "host", "allow-host"],
  },
  embed: {
    group: "serve",
    takes: "<directory>",
    summary: "Embed its documents ahead of the first search.",
    options: ["as"],
  },
  use: {
    group: "connect",
    takes: "<address>|<directory>",
    summary: "Bind this directory to a pack: reads here need no <pack>.",
    options: ["url", "as"],
  },
  login: {
    group: "connect",
    takes: "--url <origin> [<address>]",
    summary: "Connect with a code a person approves.",
    options: ["url", "agent", "token-stdin", "publish"],
  },
  logout: {
    group: "connect",
    takes: "--url <origin> [<address>]",
    summary: "Forget the tokens kept there.",
    options: ["url"],
  },
  logins: {
    group: "connect",
    takes: "",
    summary: "Where a token is kept.",
    options: [],
  },
  admin: {
    group: "operate",
    takes: "<verb>",
    summary: "The operator's commands.",
    options: ["url", "json", "token-stdin", "limit", "cursor", "label", "may", "days", "before"],
  },
} as const satisfies Record<string, CommandRow>;

type Command = keyof typeof TABLE;
const COMMANDS = Object.keys(TABLE) as Command[];

/**
 * The sentence a checkout's agreement carries (AGENTS.md, or CLAUDE.md where that is the file
 * agents read), so that the agents working in it read the pack it is bound to before they start:
 * what `use` prints, and what the guide says. It has them run `skillcdn status` before the first
 * step, as the console's sentence has them run `console whoami`, and ends on what that answers,
 * which names the read to run next. The console's runs found both of the shape this one had: a
 * condition nobody tested was passed over, and a sentence ending on the help had the help read
 * whole.
 */
export const AGREEMENT_SENTENCE =
  "**Bound to a pack?** Before the first step, run `skillcdn status`: when it names a pack, or `.skillcdn.json` is in this checkout, read that pack's skills and load the one the task calls for (its answer says how).";

/**
 * What `use` says of the file it wrote, before anything commits it: whether it is committed. A
 * file that names a deployment of the organization's own or a private pack tells whoever reads
 * a public repository what the organization keeps to itself, as a console's binding file would
 * tell of its console.
 */
export const COMMIT_LINE =
  "Commit it, so that every clone reads the same pack, unless the repository is public and the file names a deployment of your own or a private pack: then list it in .gitignore, and run skillcdn use in each clone.";

/** What `use` says after binding: how the agents that work here learn of it. */
const HAND_OVER = `Tell the agents that work here, in the checkout's agreement (AGENTS.md, or CLAUDE.md where that is the file agents read), in one sentence:

  ${AGREEMENT_SENTENCE}
`;

const isCommand = (name: string): name is Command => (COMMANDS as readonly string[]).includes(name);

/** The list of the commands under their headings, each on a line with what it takes. */
const COMMAND_LIST = GROUPS.map(({ key, title }) => {
  const rows = COMMANDS.filter((name) => TABLE[name].group === key).map((name) => {
    const row: CommandRow = TABLE[name];
    return `  ${`${name} ${row.takes}`.trimEnd().padEnd(26)} ${row.summary}`;
  });
  return `${title}:\n${rows.join("\n")}`;
}).join("\n\n");

/**
 * What `skillcdn help` prints, before the line that says where the documentation of this
 * version is ({@link usage}): the list, and what holds for every command. What one command
 * needs alone is on its own page, so that this one stays short for whoever reads it first.
 */
export const USAGE = `usage: skillcdn <command> [arguments]
       skillcdn help <command>|pack   One command in full, or what a pack is made of.

Reads a pack as SkillCDN serves one, at a deployment or in a directory on this machine.
Nothing in a directory is executed.

${COMMAND_LIST}

A <pack> is an address, gh/<owner>/<repo>[@<ref>][/<path>] or local/<owner>/<name>, the URL
of a pack at a deployment, a skill:// URI, or a directory. Left out, it is the pack this
directory is bound to (${DIRECTORY_FILE}), and a directory is then written ./<name>, since a bare
word there is a folder of the pack. Paths start at the pack's root, as marketing/ads/SKILL.md.
A read prints what an MCP client's model is given, at most ${COMMAND_OUTPUT_MAX_BYTES} bytes, with how to read on
where it ends early; --json prints the REST API's JSON.

Exit codes: 0 done; 1 the pack does not have it, or refuses it; 2 the pack cannot be read;
64 a usage error; 78 a variable that cannot be read; 70 a failure. -v prints the version.
`;

// Which origins are read over plain HTTP is said where a token is kept for one (skillcdn help
// login) and by the misuse an origin that is not read so ends with, not on every read's page.
const READ_OPTIONS = `  --url <origin>  The deployment an address is read at; else SKILLCDN_URL, else the one this
                  directory is bound to, else ${DEFAULT_ORIGIN}. The token kept for it and for the
                  repository is sent, or SKILLCDN_TOKEN beside SKILLCDN_URL.
  --as <address>  Address a directory as local/<owner>/<name> instead of its parent's and its own name.
  --json          Print the JSON the REST API answers instead of the words a model is given.`;

/** How a directory is searched by meaning, as the help of the commands that serve one says it. */
const MEANING_NOTE = `With EMBEDDINGS_URL and EMBEDDINGS_MODEL, the sections of the directory's documents are embedded
by that server, as a deployment embeds them (skillcdn embed does it ahead of the first search),
and a search ranks by words and meaning; with
RERANKER_URL and RERANKER_MODEL beside them, the first results are reranked. The variables are
the ones a deployment takes, with the same defaults. The vectors are kept in the cache directory
(~/.cache/skillcdn, or under XDG_CACHE_HOME) by the hash of each file, under the model's name,
so that a directory is embedded once on a machine and a changed file again; a manifest's
search: { meaning: false } keeps its documents to the words. The text of the documents goes to
that server and nowhere else; a server that does not answer leaves the words to answer.`;

const HELP: Readonly<Record<Command, string>> = {
  check: `usage: skillcdn check [<directory>] [--references [--url <origin>]] [--offline]

Reads a directory as SkillCDN would index it and prints what an agent would get: the manifest,
the license, every skill with its files, its warnings and the pages it is read in, the
documents, with a note for one found badly, what is not served and why, the index
diagnostics, and what a client is told on connect. Nothing in the directory is executed.
skillcdn help pack says what a pack is made of.

The first line names this command's version and the version of the reading rules it applied.
A command run from a cache or installed long ago applies the rules it was built with: when the
npm registry has a later version, a line on standard error says so. That one request is all
the network check uses, it never fails the check, and --offline (or SKILLCDN_OFFLINE=1) leaves
it out. npx @skillcdn/cli@latest check always runs the latest.

A link whose destination is a skill URI, skill://gh/<owner>/<repo>/<path>, names a file of
another pack. The report lists such links. With --references, each is read once at --url, else
SKILLCDN_URL, else ${DEFAULT_ORIGIN}, as skillcdn file reads it: a file that pack does not have
fails the check, and one that could not be asked about is said to be not known.

Exit codes: 0 for a pack without index diagnostics; 1 when there are some, when a file
--references asked about is not there, or when the directory holds no pack, which skillcdn
publish refuses as well; 2 when the directory cannot be read. A note fails nothing. The
INDEX_* and READ_MAX_FILE_BYTES variables set the limits a deployment would apply.
`,
  skills: `usage: skillcdn skills [<pack>] [--cursor <cursor>] [--url <origin>] [--as <address>] [--json]
       skillcdn skills [<pack>] --kinds [--url <origin>] [--as <address>] [--json]

What a client is told when it connects to the pack, within its 2,000 characters, then every
skill with its description and its SKILL.md path, which skillcdn skill takes. The documents
outside the skills are counted and not listed: skillcdn browse lists a folder with what it
holds, and skillcdn find finds them by what they say. A listing longer than one read prints,
${COMMAND_OUTPUT_MAX_BYTES} bytes, ends with the command that lists the rest, with its --cursor. --json prints the
mount as the REST API answers it.

With --kinds, the kinds of work the pack has skills for instead, read once in a conversation:
a line a folder that holds skills, the first sentence of its description, and a line a skill
no such folder holds, within ${KINDS_MAX_LENGTH} characters, each line cut to one length where they do not
fit. It ends with the lines a job of one of the kinds goes on with: skillcdn find kept to the
kind's folder with --path, then skillcdn skill. A job of none of the kinds has no skill in the
pack. --json prints the kinds as data.

${READ_OPTIONS}
`,
  browse: `usage: skillcdn browse [<pack>] [<folder>] [--cursor <cursor>] [--limit <n>] [--url <origin>] [--as <address>] [--json]

What a folder holds, as browse_repo lists it: its skills, its folders with what each holds and
the README that introduces it, and its files, with the canonical path of each. The pack's root
when no folder is given; a folder is named with or without its closing slash. A page of ${BROWSE_DEFAULT_LIMIT}
entries unless --limit says otherwise (up to ${BROWSE_MAX_LIMIT}), and of fewer where they would not print
within ${COMMAND_OUTPUT_MAX_BYTES} bytes; a page that ends before the folder does ends with the command that reads
the next, with its --cursor.

${READ_OPTIONS}
`,
  find: `usage: skillcdn find [<pack>] <words...> [--path <folder>] [--full] [--cursor <cursor>] [--limit <n>] [--url <origin>] [--as <address>] [--json]

What the words find, as search_repo does: words are matched in the language the pack is written
in, usually English, and meaning as well where a deployment offers it, or where EMBEDDINGS_URL
and EMBEDDINGS_MODEL name an embeddings server for a directory (skillcdn help serve says how);
a skill comes with the files of it that matched, in order of relevance, and skills outrank
documents. A result says what choosing needs: the start of its description, and the next step
once after them; --full prints each description as far as the search keeps it and a matching
file a line. --path keeps the search to a folder, named with or without its closing slash. A
page of ${FIND_DEFAULT_LIMIT} results unless --limit says otherwise (up to ${FIND_MAX_LIMIT}), and of fewer where they would
not print within ${COMMAND_OUTPUT_MAX_BYTES} bytes; a page that ends before the results do ends with the command
that reads the next, with its --cursor.

${READ_OPTIONS}
`,
  search: `usage: skillcdn search <words...> [--full] [--limit <n>] [--url <origin>] [--json]

What the words find across every public pack a deployment serves, as the search_packs tool at
the root of the deployment answers: skills and documents, each under the address of its pack,
matched by words, and by meaning where the deployment searches by it. For finding the pack to
read when none is known; skillcdn find searches inside one. A result says what choosing needs and
how it matches, as in skillcdn find; --full prints everything the search keeps of it. At most
${HUB_DEFAULT_LIMIT} results unless --limit says otherwise (up to ${HUB_MAX_LIMIT}). What is found is read by its
address, which the reads take first: skillcdn skill <address> <path>, skillcdn file <address> <path>.

The deployment is --url, else SKILLCDN_URL, else the one this directory is bound to, else
${DEFAULT_ORIGIN}. The search covers public packs alone, so no token is sent.

  --url <origin>  The deployment searched.
  --json          Print the JSON the REST API answers instead of the words a model is given.
`,
  skill: `usage: skillcdn skill [<pack>] <path> [--cursor <cursor>] [--url <origin>] [--as <address>] [--json]

One skill whole, as load_skill assembles it: the rules of every SKILLCDN.md from the pack's root
to the skill's own folder, then its instructions, then the files it includes on every run, each
under a line that names its path; then the files it has and what it refers to. <path> is the
path of its SKILL.md from the pack's root, as skills and browse print it, or the skill://
URI the pack names it by, which then names the pack as well. The pages the skill is read in are
joined, up to ${COMMAND_OUTPUT_MAX_BYTES} bytes: a skill longer than that is printed in parts. A part that is
not the last says how many pages of the skill follow it, at its head and at its end, and its
last line is the command that prints the next, with its --cursor; the last part says that the
skill is complete. A part ends after a line, and a part after the first names the skill without
its description, files and references. Read every part before using the skill. --json prints
the skill whole, from --cursor where it is given.

${READ_OPTIONS}
`,
  file: `usage: skillcdn file [<pack>] <path> [--offset <n>] [--limit <n>] [--url <origin>] [--as <address>] [--json]

A page of a file, as read_repo_file reads it: the text as written, from character --offset,
${FILE_PAGE_CHARS} characters unless --limit says otherwise (up to ${READ_FILE_MAX_LIMIT}), and no more than print
within ${COMMAND_OUTPUT_MAX_BYTES} bytes with the header and the links; a page that ends before the file does ends
after a line and says where the next begins. A path that names a folder answers what the folder
holds. A file over the read limit, one that is not text, and one a license keeps at its source
are named with where to read them instead. --json prints the page the REST API answers,
${READ_FILE_DEFAULT_LIMIT} characters unless --limit says otherwise.

${READ_OPTIONS}
`,
  rows: `usage: skillcdn rows [<pack>] [<path>] [--heading <words>] [--format csv|json] [--out <file>] [--url <origin>] [--as <address>] [--json]

The tables of a document, or of every document under a folder, as data: every row in reading
order, with the file and the section it stands in and its cells under the names of its table's
columns. A table that stands in several sections and files under the same header comes out as
one. For a table too long to copy out by hand: take it from here into a file, and read the file
with a program. The pack's root when no path is given.

--heading keeps the tables whose heading path holds every word given, whatever the case.
--format csv (the default) prints one CSV, with a header of path, heading and every column
name; --format json prints an array of rows, each with path, heading and cells by column name.
--out writes to a file instead, and prints how much was written. --json prints the tables as
the REST API answers them, every page joined.

${READ_OPTIONS}
`,
  code: `usage: skillcdn code [<pack>] [<path>] [--heading <words>] [--grep <pattern>] [--out <file>] [--url <origin>] [--as <address>] [--json]

The fenced code blocks of a document, or of every document under a folder, as they are written:
each under a line that names its file, its section and what the block says it is written in.
For definitions and listings a program reads: take them from here instead of copying them out.
The pack's root when no path is given.

--heading keeps the blocks whose heading path holds every word given. --grep keeps the blocks
whose text matches the pattern, a regular expression as JavaScript reads one, run on this
machine. --out writes to a file instead, and prints how much was written. --json prints the
blocks as the REST API answers them, every page joined.

${READ_OPTIONS}
`,
  mcp: `usage: skillcdn mcp <directory> [--as <address>]

Serves the directory to the MCP client at the other end of standard input and output: the
client that started the command, configured with a stdio server whose command is
skillcdn mcp <directory>. The client gets what it would get from a deployment that served the
directory as a pack: the four tools, the use_skill prompt and the skills extension, with the
directory addressed as local/<owner>/<name> after its parent's name and its own, or as --as
says. The directory is read again when its files change, so the next read serves what they
hold now. The directory is verified: its content is served in full under its license. Nothing
in it is executed. Standard output carries the protocol alone; what the command has to say
goes to standard error.

${MEANING_NOTE}

The INDEX_* and READ_MAX_FILE_BYTES variables set the limits a deployment would apply.
`,
  serve: `usage: skillcdn serve <directory>... [--port <port>] [--host <host>] [--allow-host <name>]... [--as <address>]

Serves directories over HTTP, each as a deployment serves a pack: an MCP server at
http://<host>:<port>/local/<owner>/<name> and the REST API of the address under /api/v1/. A
directory is addressed after its parent's name and its own, or as --as says when one is served,
and read again when its files change. Nothing in it is executed. Listens on ${DEFAULT_HOST} at port
${DEFAULT_PORT} unless --host and --port say otherwise; --port 0 takes any free port. Whoever reaches
the port reads everything served, since nothing signs anyone in: keep it on this machine, or on
a network of your own. It answers requests addressed to localhost, an IP address, the --host
name and each --allow-host name (a proxy's, an alias), and where it listens beyond this
machine, as with --host 0.0.0.0, to the machine's own name; none that a web page of another
origin sends. Runs until stopped (Ctrl+C).

${MEANING_NOTE}

The INDEX_* and READ_MAX_FILE_BYTES variables set the limits a deployment would apply.
`,
  embed: `usage: skillcdn embed <directory> [--as <address>]

Embeds the sections of the directory's documents with the embeddings server that EMBEDDINGS_URL
and EMBEDDINGS_MODEL name, ahead of the first search, and keeps the vectors in the cache
directory: a find, an mcp or a serve over the directory afterwards ranks by words and meaning
at once, where it would otherwise embed first, or answer by words alone meanwhile. On standard
error it says how many documents there are to embed and, every little while, how many are done
and about how long is left; on standard output, when it is done, what it embedded. A run that
is stopped keeps what it embedded, and the next goes on from there; a document that has not
changed is never embedded twice.

Exit codes: 0 when every document has its vectors, 2 when the server failed before that, 78
when the variables cannot be read or name no server.

${MEANING_NOTE}
`,
  login: `usage: skillcdn login --url <origin> [<address>] [--agent <name>] [--publish]
       skillcdn login --url <origin> [<address>] --token-stdin

Connects this command to a deployment with a code a person approves, for a repository or for
packs of the deployment's own directory (local/<owner>/<name>, local/<owner> for an owner's,
local for all): the address given, else the pack this directory is bound to. The command
prints a page and a code; a person opens the page signed in, checks the code and approves;
the command then keeps the token it receives, never showing it. An agent running the command
relays the page and the code to its person and waits. The code is good for fifteen minutes.
--agent says what the command calls itself on that page; left out, the agent it runs under
where its environment says so (Claude Code, Codex, Gemini CLI), else An agent, and the
machine's name. --publish asks for a token that publishes to the directory too, which a
person approves where a grant lets them publish.

--token-stdin keeps a token made by hand instead, read from standard input and never from an
argument: one from an account page, for the address given, or an access token an app
received, for every repository there when none is given. At a terminal it is asked for and
not echoed. For one run, SKILLCDN_URL and SKILLCDN_TOKEN together do the same.

A token is kept in the person's configuration directory, readable by them alone where the
system can say so, one per deployment and address; a second login for the same replaces the
first. It goes to the deployment it was kept for and nowhere else.

An origin is https://<host>[:<port>]; or http://<host>[:<port>] for a deployment on this
machine or a private network, by an address of one or a name that resolves to one, or a host
SKILLCDN_PLAIN_HTTP lists (between commas). Plain HTTP is spoken to no other, and no token
is kept for one.
`,
  logout: `usage: skillcdn logout --url <origin> [<address>]

Forgets the tokens kept for a deployment, or the one kept there for the repository given. The
token itself is disconnected on the person's account page.
`,
  logins: `usage: skillcdn logins

The deployments and repositories a token is kept for, and since when; never the tokens.
`,
  catalog: `usage: skillcdn catalog [<directory>] [--folder <path>] [--write <file>]... [--check <file>]...

The skills of a directory as a Markdown table for the people who read its README: each skill's
name, linked to its SKILL.md, and the first sentence of its description, in path order, then how
many there are. Without --write or --check the table is printed, for the whole pack or for the
skills under --folder.

--write <file> writes the table into a file of the directory, between two comments the file
holds, and leaves the rest of the file as it is:

  <!-- skillcdn:catalog -->
  <!-- /skillcdn:catalog -->

The region lists the skills under the folder the file stands in, or under the folder the opening
comment names from the root of the pack: <!-- skillcdn:catalog folder=marketing -->. A file may
hold several regions. --check <file> writes nothing and says whether each region is what
--write would make it. Both may be given more than once.

Exit codes: 0 done, or every region checked is up to date; 1 a region is out of date, or a file
has no region; 2 the directory or a file cannot be read.
`,
  use: `usage: skillcdn use <address> [--url <origin>]
       skillcdn use <directory> [--as local/<owner>/<name>]

Binds the working directory to a pack: writes ${DIRECTORY_FILE} with the pack's address and, with
--url, the deployment it is read at; or, for a directory on this machine, the directory as a
path relative to the file, read with no deployment and no token. A read here or in a directory
below then needs no <pack>. It names no token and nothing secret, and is meant to be committed,
so that everyone who works in the checkout, and every agent they run in it, reads the same pack;
a public repository whose file names a deployment of its own or a private pack lists it in
.gitignore instead, and each clone runs skillcdn use once. Afterwards the command says so, and
prints the sentence to put in the checkout's agreement (AGENTS.md, or CLAUDE.md where
that is the file agents read), so that the agents working here run skillcdn status before their
first step and read the pack.

A directory outside the working directory is bound, and read through the file, only where it is
a pack, with a SKILLCDN.md at its root: the file is committed, and a read that names no pack
follows it. Any other directory is read by naming it to the command.
`,
  publish: `usage: skillcdn publish <directory> <address> [--wait] [--url <origin>] [--token-stdin] [--json]

Publishes a directory in the SkillCDN Format to a deployment that takes packs into its own
directory, at local/<owner>/<name>: what a push is where there is no git host. The directory
is read as skillcdn check reads it, and what fails the check stops the publish: an index
diagnostic, or a directory that holds no pack (skillcdn help pack). Then every file a reader
of it reads is sent as one archive (.git and node_modules are left out); the deployment
checks it again and puts it in place whole, or refuses it and changes nothing.

Prints the commit, what changes for the agents that read the pack (rule files, skills,
scripts, then the other files, twenty by name), the notes, and the line that reads it. It is
served once indexed, usually within seconds: --wait waits for that. Publishing what is in
place changes nothing.

To change a published pack: skillcdn pull <address> <directory> fetches it into a new
directory; change the files there; publish that directory to the same address. The trees
before stay kept (skillcdn versions <address>), and the operator or an administrator can
put one back.

The deployment is --url, else SKILLCDN_URL, else the one this directory is bound to, else
${DEFAULT_ORIGIN}. The token is one that may publish at the address: SKILLCDN_TOKEN beside
SKILLCDN_URL; or the one skillcdn login --url <origin> <address> --publish keeps once a
person a grant lets publish there approves it; or one kept by login --token-stdin; or, with
--token-stdin and --url here, one read from standard input. It is never an argument.
--json prints the REST API's answer.

Exit codes: 0 published, or unchanged; 1 the directory has diagnostics or holds no pack, or
the deployment refuses it; 2 the directory or the deployment cannot be read, or --wait ran
out; 64 a usage error.
`,
  pull: `usage: skillcdn pull <address> <directory> [--url <origin>] [--token-stdin]

Fetches the pack published at local/<owner>/<name> into a directory that is empty or not
there yet: every file of the tree in place, the originals among them, which the reads do not
carry. For changing a pack someone else made, or one made on another machine: pull it, change
the files, and skillcdn publish the directory to the same address.

The archive is checked as a deployment checks an upload before anything is put in the
directory: paths that stay inside it, no links, the sizes and the number of files a
deployment takes by default, or what PACKS_PUBLISH_MAX_BYTES, PACKS_PUBLISH_MAX_FILE_BYTES
and PACKS_PUBLISH_MAX_FILES say. An archive that fails leaves nothing behind. The files keep
the times they have at the deployment.

The deployment and the token are found as skillcdn publish finds them: the token is one that
may publish at the address, since a tree holds files the reads do not serve.

Exit codes: 0 fetched; 1 the deployment has no such pack, or refuses the token; 2 the archive
or the deployment cannot be read; 64 a usage error, a directory that is not empty among them.
`,
  versions: `usage: skillcdn versions <address> [--url <origin>] [--token-stdin] [--json]

The pack published at local/<owner>/<name> as its publisher sees it: the commit it is served
as; the tree in place, with its version, when it was published and by whom, its files and its
size; and the trees kept from before, newest first, as many as the deployment keeps. A kept
tree is put back by the operator, with skillcdn admin restore <address> <version>, or by an
administrator of the installation: it then becomes the tree in place, and the one it
replaces is kept in its turn.

The deployment and the token are found as skillcdn publish finds them. --json prints the
REST API's answer.
`,
  admin: `usage: skillcdn admin tokens [--limit <n>] [--cursor <c>]
       skillcdn admin tokens new <reach> --label <label> [--may read|publish] [--days <n>|never]
       skillcdn admin tokens end <id>
       skillcdn admin packs [--limit <n>] [--cursor <c>]
       skillcdn admin visibility <address> public|private|inherit
       skillcdn admin publications [<address>] [--limit <n>] [--before <cursor>]
       skillcdn admin index <address>
       skillcdn admin versions <address>
       skillcdn admin restore <address> <version>
       skillcdn admin withdraw <address>
       Each with --url <origin>; --json or --token-stdin where wanted.

For the operator. --url is where the admin API answers, always given: with the bundle
http://127.0.0.1:11187 (SKILLCDN_ADMIN_PORT); the server's own address where no ADMIN_PORT
is set. The operator's token goes there alone:
SKILLCDN_ADMIN_TOKEN, or --token-stdin reads it; never an argument, never kept.

tokens lists the pack tokens, never a token. tokens new makes one and prints it once:
<reach> is local/<owner>/<name> for one pack, local/<owner> for an owner's, local for
all; --may publish lets it publish too; it lasts --days n, 90 unless said, or never. Give
each agent its own, of the narrowest reach; to publish, the operator makes one too. tokens
end removes one.

packs lists the directory's packs: who reads each, commit, index, who published it when,
versions kept. visibility makes a pack or an owner's packs public or private; inherit
leaves them to the level above. publications is the record, newest first, of one pack when
given: who published what, from where, what it changed for agents. index has the worker
index an address now. Lists end with the line for the next page.

versions shows a pack's trees, in place and kept. restore puts a kept one back. withdraw
takes a pack out: its address is nothing, its index gone; its trees stay.
`,
  status: `usage: skillcdn status

What this directory reads, without reading the pack: the pack it is bound to and where it is
read, a directory on this machine or a deployment; whether a token is kept for that; and this
command's version. A bound directory that a read refuses is said to be not read, with the
reason (skillcdn help use). For an agent that meets a checkout: run this first, then
skillcdn skills.
`,
};

/**
 * What `skillcdn help pack` prints (ADR-0174): what a pack is made of, for whoever writes one
 * with no other page at hand, read whole. Every rule it says is one the reading rules apply,
 * and it begins with the lines a directory that holds no pack is told.
 */
const PACK_TOPIC = `What a pack is made of, for whoever writes one: a directory in the SkillCDN Format, read by
the rules skillcdn check applies, holding a SKILLCDN.md at its root, a skill or a document.
${WHAT_MAKES_A_PACK.join("\n")}

SKILLCDN.md, the manifest, is optional. One begins with YAML front matter between two ---
lines, in which description is required (who the pack is for, and for which tasks); name,
documents (the directories documents are read from: docs unless it names others), language
(the tag of the language it is written in) and exclude (files and folders left out) are the
keys to know first. A value that holds ": " or begins with a quote, #, [ or { goes in double
quotes. Its Markdown body is the pack's rules: an agent is given them with every skill it
loads. A first one, of invented names:

  ---
  name: Harbour office
  description: The harbour office's notes on berths and tides. Use before a ship comes in.
  documents:
    - docs
  language: en
  ---
  # Rules for every skill here

  Quote the note you answer from, and never guess a depth or a time.

Documents: Markdown (.md, .markdown, .mdx) and small JSON, at any depth under the document
directories of the SKILLCDN.md nearest above them, or under docs/ at the root where none is.
Its title is title in its front matter, else its first # heading; its description is
description there, else its first paragraph. Headings make its sections, which a search
answers with and a read takes one at a time: a document without a heading is one section,
found and read as a whole. Any other file there, a .txt note too, is listed and read, never
searched: give a note .md to have it searched. A name may hold spaces; skillcdn publish
refuses only one that not every file system holds, such as a name with < > : " | ? *.

Skills: a folder with a SKILL.md, at any depth. Its front matter gives name (lowercase
letters, digits and hyphens, the folder's name) and description (what it does and when to use
it, in the words a user asks with); the instructions follow, from a # heading. Every file in
the folder is served with it; skillcdn.include in its front matter names those every run
needs.

Never served: anything outside the skills and the document directories, but for a README that
introduces a served folder and a Markdown file a served document links to; a name that begins
with a dot, unless declared; what exclude names; .git, node_modules and symbolic links.

skillcdn check <directory> says what an agent would get, and why a file is not served; a
directory that holds no pack fails it. Then push it to a git host, or skillcdn publish
<directory> local/<owner>/<name> to an installation that takes packs. skillcdn pull <address>
<directory> fetches what is served there, to change it and publish it again.

The full pages, at an installation or at ${DEFAULT_ORIGIN}, each also as Markdown with .md
at its end: /docs/write-a-repository, /docs/write-documents, /docs/write-skills,
/docs/publish-a-pack and /docs/format, the SkillCDN Format; and the README.md of the
installed package @skillcdn/cli.
`;

/**
 * The topics of the help: what is not one command's. A topic is asked for as a command's page
 * is, `skillcdn help <topic>`, and never takes a command's name, which a test holds.
 */
export const TOPICS: Readonly<Record<string, { readonly text: string; readonly says: string }>> = {
  pack: { text: PACK_TOPIC, says: "what a pack is made of" },
};

/** The line that sends a directory that holds no pack to what says what one is made of. */
const PACK_HELP_LINE = "skillcdn help pack says what a pack is made of.";

/** The version from the package's own manifest, which ships next to `dist/`. */
function version(): string {
  const manifest: unknown = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  const value =
    typeof manifest === "object" && manifest !== null && "version" in manifest
      ? manifest.version
      : undefined;
  return typeof value === "string" ? value : "unknown";
}

/**
 * What `skillcdn help` prints: the list, then where the documentation of this version is, which
 * the command reads as it reads any pack (ADR-0190).
 */
function usage(): string {
  return `${USAGE}\n${documentationLine(version())}`;
}

/** A usage error: what was wrong, and the command's help after it, as for a read not asked right. */
class Misuse extends ReadMisuse {}

/** Every option a command can take, as the parser reads it. Recorded with the table. */
export const OPTIONS = {
  help: { type: "boolean", short: "h" },
  as: { type: "string" },
  url: { type: "string" },
  json: { type: "boolean" },
  cursor: { type: "string" },
  kinds: { type: "boolean" },
  limit: { type: "string" },
  offset: { type: "string" },
  path: { type: "string" },
  port: { type: "string" },
  host: { type: "string" },
  "allow-host": { type: "string", multiple: true },
  "token-stdin": { type: "boolean" },
  agent: { type: "string" },
  publish: { type: "boolean" },
  heading: { type: "string" },
  format: { type: "string" },
  out: { type: "string" },
  grep: { type: "string" },
  references: { type: "boolean" },
  full: { type: "boolean" },
  offline: { type: "boolean" },
  folder: { type: "string" },
  write: { type: "string", multiple: true },
  check: { type: "string", multiple: true },
  wait: { type: "boolean" },
  label: { type: "string" },
  may: { type: "string" },
  days: { type: "string" },
  before: { type: "string" },
} as const;

type Values = ReturnType<typeof parseArgs<{ options: typeof OPTIONS }>>["values"];

/**
 * The arguments of a command, read. An option nobody takes is refused by the parser; one that
 * another command takes is refused here, by the command's row of the table, where it would
 * otherwise be read and dropped: a search kept to a folder with --path is not what browse does
 * with it.
 */
function argumentsOf(command: Command, args: readonly string[], positionals: boolean) {
  const parsed = parseArgs({
    args: [...args],
    options: OPTIONS,
    allowPositionals: positionals,
    strict: true,
  });
  const taken: readonly string[] = TABLE[command].options;
  const stray = Object.keys(parsed.values).find((name) => name !== "help" && !taken.includes(name));
  if (stray !== undefined) {
    throw new Misuse(`skillcdn ${command} takes no --${stray}.`);
  }
  return parsed;
}

/** The usage lines of a command's page of help: what a misuse is answered with, and not the page. */
const usageOf = (name: Command): string => HELP[name].split("\n\n", 1)[0] ?? "";

/** What a misuse prints: what was wrong, how the command is written, and where the rest is. */
const misused = (name: Command, message: string): string =>
  `${message}\n\n${usageOf(name)}\n\nskillcdn help ${name} says the rest.\n`;

/**
 * What a word that is no command is answered with: the names, and not the list with its lines;
 * after help, a word that is no topic either.
 */
const notACommand = (name: string, after: "run" | "help"): string =>
  `Not a command${after === "help" ? " or a topic" : ""}: ${name}. The commands are ${COMMANDS.join(", ")}; skillcdn help says what each is for, and ${Object.entries(
    TOPICS,
  )
    .map(([topic, { says }]) => `skillcdn help ${topic} ${says}`)
    .join(", ")}.\n`;

const count = (value: string | undefined, name: string, max: number): number | undefined =>
  readNumber(value, name, max);

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolved) => setTimeout(resolved, ms));

/** The limits a deployment would apply, from the environment. */
function limitsOf(io: CliIo): IndexLimits {
  const limits = readIndexLimits(io.environment);
  if (!limits.ok) {
    throw new ConfigurationError(limits.error);
  }
  return limits.value;
}

interface ConfigurationProblem {
  readonly variable: string;
  readonly rule: string;
}

/** A text from the environment, or nothing when the variable is not set or is blank. */
function textOf(env: CliIo["environment"], name: string): string | undefined {
  const value = env[name]?.trim();
  return value === undefined || value === "" ? undefined : value;
}

/** A whole number from the environment within its bounds, or the default when it is not set. */
function wholeNumberOf(
  env: CliIo["environment"],
  name: string,
  fallback: number,
  min: number,
  max: number,
  problems: ConfigurationProblem[],
): number {
  const value = textOf(env, name);
  if (value === undefined) {
    return fallback;
  }
  const number = /^\d{1,15}$/.test(value) ? Number(value) : Number.NaN;
  if (Number.isNaN(number) || number < min || number > max) {
    problems.push({ variable: name, rule: `must be an integer between ${min} and ${max}` });
    return fallback;
  }
  return number;
}

/** A number from the environment that has no default, written with digits, or nothing when it is not set. */
function decimalOf(
  env: CliIo["environment"],
  name: string,
  min: number,
  max: number,
  problems: ConfigurationProblem[],
): number | undefined {
  const value = textOf(env, name);
  if (value === undefined) {
    return undefined;
  }
  const number = /^-?\d{1,9}(?:\.\d{1,9})?$/.test(value) ? Number(value) : Number.NaN;
  if (Number.isNaN(number) || number < min || number > max) {
    problems.push({ variable: name, rule: `must be a number between ${min} and ${max}` });
    return undefined;
  }
  return number;
}

/** A server's endpoint from the environment, an http or https URL, or nothing when it is not set. */
function serverUrlOf(
  env: CliIo["environment"],
  name: string,
  problems: ConfigurationProblem[],
): string | undefined {
  const value = textOf(env, name);
  if (value === undefined) {
    return undefined;
  }
  try {
    const url = new URL(value);
    if (url.protocol === "http:" || url.protocol === "https:") {
      return value;
    }
  } catch {
    // Not a URL at all: the one problem below.
  }
  problems.push({ variable: name, rule: "must be an http or https URL" });
  return undefined;
}

/**
 * The search by meaning over a directory (ADR-0064), from the variables a deployment takes, with
 * its defaults: nothing without EMBEDDINGS_URL, and the words answer alone; with it, the
 * embeddings server, the reranking server beside it where RERANKER_URL names one, and where the
 * vectors are kept. What cannot be read is refused, as a deployment would refuse it.
 */
function meaningOf(io: CliIo): LocalMeaning | undefined {
  const env = io.environment;
  const problems: ConfigurationProblem[] = [];
  const url = serverUrlOf(env, "EMBEDDINGS_URL", problems);
  const model = textOf(env, "EMBEDDINGS_MODEL");
  if (url === undefined && problems.length === 0) {
    for (const name of [
      "EMBEDDINGS_MODEL",
      "EMBEDDINGS_QUERY_INSTRUCTION",
      "EMBEDDINGS_KEY",
      "EMBEDDINGS_NEAR",
      "EMBEDDINGS_FAR",
    ]) {
      if (textOf(env, name) !== undefined) {
        problems.push({ variable: name, rule: "read only with EMBEDDINGS_URL" });
      }
    }
  } else if (url !== undefined && model === undefined) {
    problems.push({ variable: "EMBEDDINGS_MODEL", rule: "required with EMBEDDINGS_URL" });
  } else if (model !== undefined && model.length > 200) {
    problems.push({ variable: "EMBEDDINGS_MODEL", rule: "must be at most 200 characters" });
  }
  const dimensions = wholeNumberOf(env, "EMBEDDINGS_DIMENSIONS", 1024, 32, 4096, problems);
  const timeoutMs = wholeNumberOf(env, "EMBEDDINGS_TIMEOUT_MS", 60_000, 1000, 600_000, problems);
  const queryTimeoutMs = wholeNumberOf(
    env,
    "EMBEDDINGS_QUERY_TIMEOUT_MS",
    5000,
    100,
    60_000,
    problems,
  );
  const concurrency = wholeNumberOf(env, "EMBEDDINGS_CONCURRENCY", 2, 1, 64, problems);
  const maxTexts = wholeNumberOf(env, "EMBEDDINGS_BATCH_TEXTS", 16, 1, 256, problems);
  const maxBatchChars = wholeNumberOf(
    env,
    "EMBEDDINGS_BATCH_CHARS",
    32_000,
    1000,
    1_000_000,
    problems,
  );
  const maxTextChars = wholeNumberOf(env, "EMBEDDINGS_TEXT_CHARS", 8000, 100, 100_000, problems);
  const maxTextTokens = wholeNumberOf(env, "EMBEDDINGS_TEXT_TOKENS", 4096, 64, 100_000, problems);
  const maxQueryTokens = wholeNumberOf(env, "EMBEDDINGS_QUERY_TOKENS", 128, 16, 100_000, problems);
  // What the numbers of the models mean (ADR-0138): no default, since the scale is the model's.
  const near = decimalOf(env, "EMBEDDINGS_NEAR", -1, 1, problems);
  const far = decimalOf(env, "EMBEDDINGS_FAR", -1, 1, problems);
  if (near !== undefined && far !== undefined && far > near) {
    problems.push({ variable: "EMBEDDINGS_FAR", rule: "must not be over EMBEDDINGS_NEAR" });
  }
  const relevant = decimalOf(env, "RERANKER_RELEVANT", -1000, 1000, problems);
  const irrelevant = decimalOf(env, "RERANKER_IRRELEVANT", -1000, 1000, problems);
  if (relevant !== undefined && irrelevant !== undefined && irrelevant > relevant) {
    problems.push({ variable: "RERANKER_IRRELEVANT", rule: "must not be over RERANKER_RELEVANT" });
  }
  const rerankerUrl = serverUrlOf(env, "RERANKER_URL", problems);
  const rerankerModel = textOf(env, "RERANKER_MODEL");
  if (textOf(env, "RERANKER_URL") === undefined) {
    for (const name of [
      "RERANKER_MODEL",
      "RERANKER_KEY",
      "RERANKER_RELEVANT",
      "RERANKER_IRRELEVANT",
    ]) {
      if (textOf(env, name) !== undefined) {
        problems.push({ variable: name, rule: "read only with RERANKER_URL" });
      }
    }
  } else if (rerankerUrl !== undefined && rerankerModel === undefined) {
    problems.push({ variable: "RERANKER_MODEL", rule: "required with RERANKER_URL" });
  }
  const rerankTimeoutMs = wholeNumberOf(env, "RERANKER_TIMEOUT_MS", 5000, 100, 60_000, problems);
  const rerankConcurrency = wholeNumberOf(env, "RERANKER_CONCURRENCY", 2, 1, 64, problems);
  const rerankCandidates = wholeNumberOf(env, "RERANKER_CANDIDATES", 10, 1, 32, problems);
  if (problems.length > 0) {
    throw new ConfigurationError(problems);
  }
  if (url === undefined || model === undefined) {
    return undefined;
  }
  // The package's own transport, where the caller hands in none: the platform's `fetch` ends a
  // call after five minutes whatever `EMBEDDINGS_TIMEOUT_MS` says.
  const fetchLike: FetchLike = handedIn(io.fetch) ?? inferenceFetch;
  const userAgent = io.userAgent ?? "skillcdn";
  const embedder = withQueryCache(
    createEmbeddingsApi({
      url,
      model,
      dimensions,
      queryInstruction: textOf(env, "EMBEDDINGS_QUERY_INSTRUCTION"),
      key: textOf(env, "EMBEDDINGS_KEY"),
      userAgent,
      fetch: fetchLike,
      timeoutMs,
      queryTimeoutMs,
      concurrency,
      maxTexts,
      maxBatchChars,
      maxTextChars,
      maxTextTokens,
      maxQueryTokens,
    }),
  );
  const reranker =
    rerankerUrl === undefined || rerankerModel === undefined
      ? undefined
      : createRerankApi({
          url: rerankerUrl,
          model: rerankerModel,
          key: textOf(env, "RERANKER_KEY"),
          userAgent,
          fetch: fetchLike,
          timeoutMs: rerankTimeoutMs,
          concurrency: rerankConcurrency,
        });
  return {
    embedder,
    reranker,
    rerankCandidates,
    scales: { near, far, relevant, irrelevant },
    cache: io.vectors ?? createMemoryVectorCache(),
    report: (line) => io.stderr(`${line}\n`),
    now: () => (io.now?.() ?? new Date()).getTime(),
  };
}

/** What the command was given to find the pack by, read into where the pack is. */
interface PackSpec {
  readonly kind: "directory" | "address";
  readonly directory?: string;
  /** The address a bound directory is read as, which the binding wrote. */
  readonly as?: string;
  readonly address?: Address;
  /** A deployment the spec names itself: the origin of a URL. */
  readonly url?: string;
  /** A skill the spec names itself: the path a `skill://` URI carries. */
  readonly skillPath?: string;
}

/**
 * Reads what was given for the pack: a directory that exists, else a `skill://` URI, a URL at a
 * deployment, or an address.
 */
/** Whether what was given is written as a place on this machine rather than an address. */
const looksLikePath = (given: string): boolean =>
  given.startsWith(".") ||
  given.startsWith("~") ||
  given.includes("\\") ||
  /^[a-z]:[\\/]/i.test(given) ||
  (given.startsWith("/") && !parseAddress(given).ok);

async function packSpecOf(given: string, io: CliIo): Promise<PackSpec> {
  const directory = resolve(io.cwd ?? ".", given);
  const info = await stat(directory).catch(() => undefined);
  if (info?.isDirectory()) {
    return { kind: "directory", directory };
  }
  if (looksLikePath(given)) {
    throw new Unreadable(`${given}: not a directory that can be read`, EXIT_UNREADABLE);
  }
  if (given.startsWith("skill://")) {
    const uri = parseSkillUri(given);
    if (uri === undefined) {
      throw new Misuse(`Not a skill URI: ${given}.`);
    }
    return {
      kind: "address",
      address: { ...uri.address, ref: undefined, path: "" as Address["path"] },
      skillPath: uri.path,
    };
  }
  if (/^https?:\/\//i.test(given)) {
    const url = originOf(given);
    let pathname: string;
    try {
      pathname = new URL(given).pathname;
    } catch {
      pathname = "";
    }
    const parsed = parseAddress(pathname);
    if (url === undefined || !parsed.ok) {
      throw new Misuse(
        `Not the URL of a pack at a deployment: ${given}${parsed.ok ? "" : ` (${parsed.error.message})`}.`,
      );
    }
    return { kind: "address", address: parsed.value, url };
  }
  const parsed = parseAddress(given.startsWith("/") ? given : `/${given}`);
  if (!parsed.ok) {
    if (/^[a-z0-9]/i.test(given) && !given.includes("/")) {
      throw new Misuse(
        `${given} is neither a directory here nor an address: an address is written gh/<owner>/<repo>.`,
      );
    }
    throw new Misuse(`Not a directory here, and not an address: ${parsed.error.message}.`);
  }
  return { kind: "address", address: parsed.value };
}

/**
 * The deployment a command speaks to: the one the flag names, else the one what was given names
 * itself, else the environment's, else the one the directory is bound to, else the default.
 */
function originFor(
  io: CliIo,
  flagUrl: string | undefined,
  specUrl: string | undefined,
  boundUrl: string | undefined,
): string {
  const written = flagUrl ?? specUrl ?? io.environment.SKILLCDN_URL ?? boundUrl ?? DEFAULT_ORIGIN;
  const url = originOf(written);
  if (url === undefined) {
    throw new Misuse(
      `Not the origin of a deployment: ${written}. An origin is https://<host>, or http://<host> on this machine or a private network.`,
    );
  }
  return url;
}

/**
 * Where an address is read, and with what: the origin first, then the token kept for that origin
 * and the repository read, else for that origin alone, never anything kept for another.
 */
async function deploymentOf(
  io: CliIo,
  flagUrl: string | undefined,
  specUrl: string | undefined,
  boundUrl: string | undefined,
  address: Address,
  purpose: "read" | "publish" = "read",
): Promise<{ readonly url: string; readonly token: string | undefined }> {
  const envUrl = io.environment.SKILLCDN_URL;
  const envToken = io.environment.SKILLCDN_TOKEN;
  // A read may send a token, and the environment's goes to the environment's deployment alone:
  // one without the other would be a token for nowhere, or a deployment read as nobody by
  // mistake. A command that sends no token, the search across packs, takes the address alone.
  if ((envUrl === undefined) !== (envToken === undefined)) {
    throw new Misuse(
      "SKILLCDN_URL and SKILLCDN_TOKEN are taken together or not at all: set both, or neither.",
    );
  }
  const url = originFor(io, flagUrl, specUrl, boundUrl);
  // Before a token is looked for: plain HTTP is spoken to this machine and a private network
  // alone (ADR-0176).
  await beforeSending(io.fetch, url);
  if (envUrl !== undefined && envToken !== undefined && originOf(envUrl) === url) {
    return { url, token: envToken.trim() };
  }
  const credentials = (await io.store?.load()) ?? EMPTY_CREDENTIALS;
  // The repository read, or the pack of the directory, whose own login goes before a wider one.
  return { url, token: loginAt(credentials, url, repositoryOf(address), purpose)?.token };
}

/**
 * Why the directory a binding names is not read, or nothing where it is (ADR-0163): held against
 * the directory the file is in, which is the working directory where no file was read.
 */
function bindingRefusal(
  bound: DirectorySettings,
  directory: string,
  io: CliIo,
): Promise<BindingRefusal | undefined> {
  const cwd = resolve(io.cwd ?? ".");
  return boundDirectoryRefusal(
    bound.file === undefined ? cwd : dirname(bound.file),
    resolve(cwd, directory),
  );
}

/** The pack a read command was given, opened. */
async function openPack(
  given: string | undefined,
  values: Values,
  io: CliIo,
): Promise<{ readonly pack: Pack; readonly skillPath: string | undefined }> {
  const limits = limitsOf(io);
  const bound = given === undefined ? await io.directory?.load() : undefined;
  let spec: PackSpec;
  if (given !== undefined) {
    spec = await packSpecOf(given, io);
  } else if (bound?.directory !== undefined) {
    // The file is the checkout's, and nobody typed the directory it names: one outside the
    // file's own is read only where it is a pack (ADR-0163).
    const refusal = await bindingRefusal(bound, bound.directory, io);
    if (refusal !== undefined) {
      throw new Unreadable(
        `${bound.file ?? DIRECTORY_FILE} binds this directory to ${refusal.directory}, which is not read: ${refusal.reason}`,
        EXIT_UNREADABLE,
      );
    }
    // Bound to a directory on this machine: read as the binding named it, with no deployment.
    spec = {
      kind: "directory",
      directory: resolve(io.cwd ?? ".", bound.directory),
      as: bound.pack,
    };
  } else if (bound !== undefined) {
    const parsed = parseAddress(bound.pack);
    if (!parsed.ok) {
      throw new Misuse(`${DIRECTORY_FILE} names a pack that is not an address.`);
    }
    spec = { kind: "address", address: parsed.value };
  } else {
    throw new Misuse(
      `Say which pack: a directory, or an address such as gh/<owner>/<repo>; or bind this directory to one with skillcdn use <address>.`,
    );
  }
  if (spec.kind === "directory" && spec.directory !== undefined) {
    const opened = await openDirectory({
      directory: spec.directory,
      as: values.as ?? spec.as,
      limits,
      meaning: meaningOf(io),
    });
    if ("error" in opened) {
      throw new Unreadable(opened.error, opened.exit);
    }
    return { pack: opened, skillPath: undefined };
  }
  if (spec.address === undefined) {
    throw new Error("an address spec has an address");
  }
  if (values.as !== undefined) {
    throw new Misuse("--as names a directory; a pack at a deployment has its address.");
  }
  const deployment = await deploymentOf(io, values.url, spec.url, bound?.url, spec.address);
  const pack = openDeployment({
    url: deployment.url,
    address: spec.address,
    token: deployment.token,
    fetch: io.fetch ?? ((input, init) => fetch(input, init)),
    userAgent: io.userAgent,
    sleep: io.sleep ?? defaultSleep,
  });
  return { pack, skillPath: spec.skillPath };
}

class ConfigurationError extends Error {
  readonly problems: readonly { readonly variable: string; readonly rule: string }[];
  constructor(problems: readonly { readonly variable: string; readonly rule: string }[]) {
    super("invalid configuration");
    this.problems = problems;
  }
}

class Unreadable extends Error {
  readonly exit: number;
  constructor(message: string, exit: number) {
    super(message);
    this.exit = exit;
  }
}

/** The path a skill is asked for by: its SKILL.md path, or the URI the pack names it by. */
function skillPathOf(pack: Pack, given: string): string {
  const uri = parseSkillUri(given);
  if (uri === undefined) {
    if (given.startsWith("skill://")) {
      throw new Misuse(
        `Not a skill URI: ${given}. Say the path of its SKILL.md from the pack's root.`,
      );
    }
    return given;
  }
  const { address } = pack;
  if (
    uri.address.host !== address.host ||
    uri.address.owner !== address.owner ||
    uri.address.repo !== address.repo
  ) {
    throw new PackError(
      404,
      "skill.not_found",
      `That URI names another pack, ${uri.address.host}/${uri.address.owner}/${uri.address.repo}; this one is ${address.host}/${address.owner}/${address.repo}.`,
    );
  }
  return uri.path;
}

type ReadCommand = "skills" | "browse" | "find" | "skill" | "file" | "rows" | "code";

/** Prints what a data read made, or writes it to the file `--out` names and says how much. */
async function deliver(
  io: CliIo,
  out: string | undefined,
  text: string,
  written: string,
): Promise<void> {
  if (out === undefined) {
    io.stdout(text.endsWith("\n") || text.length === 0 ? text : `${text}\n`);
    return;
  }
  const file = resolve(io.cwd ?? ".", out);
  await writeFile(file, text).catch((error: unknown) => {
    throw new Unreadable(
      `${out}: cannot be written (${error instanceof Error ? error.message : String(error)})`,
      EXIT_FAILURE,
    );
  });
  io.stdout(`${wroteLine(written, file)}\n`);
}

const counted = (count: number, one: string, many = `${one}s`): string =>
  `${count} ${count === 1 ? one : many}`;

/** A word of the command line, quoted for a shell where it needs it. */
async function readCommand(
  command: ReadCommand,
  args: readonly string[],
  io: CliIo,
): Promise<number> {
  const parsed = argumentsOf(command, args, true);
  if (parsed.values.help === true) {
    io.stdout(HELP[command]);
    return 0;
  }
  const positionals = [...parsed.positionals];
  // The pack comes first when one is given: a directory, a URI, a URL or an address, or
  // anything at all for skills, which takes nothing else. What else is given is the command's
  // own argument; without a pack, the directory's binding is the pack.
  const first = positionals[0];
  // A bare word that is a directory here is a pack, unless this directory is bound to one: a
  // read there names no pack, and in a checkout bound to its own pack every folder of the pack
  // is a directory here, so the word is the folder asked for. A pack on this machine is then
  // written as a path, ./<name>.
  const directoryHere = async (word: string): Promise<boolean> =>
    ((await stat(resolve(io.cwd ?? ".", word)).catch(() => undefined))?.isDirectory() ?? false) &&
    (await io.directory?.load()) === undefined;
  const firstIsPack =
    first !== undefined &&
    (command === "skills" ||
      first.startsWith("skill://") ||
      /^https?:\/\//i.test(first) ||
      looksLikePath(first) ||
      parseAddress(first.startsWith("/") ? first : `/${first}`).ok ||
      (await directoryHere(first)));
  const given = firstIsPack ? positionals.shift() : undefined;
  const { pack, skillPath } = await openPack(given, parsed.values, io);
  const json = parsed.values.json === true;
  const { values } = parsed;
  // A read that goes on is asked for again as it was: the pack, and where it is read (ADR-0108).
  const named = given === undefined ? [] : [given];
  const origin = [
    ...(values.url === undefined ? [] : ["--url", values.url]),
    ...(values.as === undefined ? [] : ["--as", values.as]),
  ];
  // A folder or a file of the pack is read in the pack as it was given; a URI that named a skill
  // with its pack names one file, so the pack is said by its address.
  const inPack = skillPath === undefined ? named : [formatAddress(pack.address).replace(/^\//, "")];
  /** The page size that was asked for, which the next page is asked for with. */
  const sized = values.limit === undefined ? [] : ["--limit", values.limit];
  // The line that reads on: the read as it was asked for, from the cursor. Where a word of it
  // has no spelling every shell takes, a sentence stands in its place, with the cursor (ADR-0135).
  const readOn = (asked: readonly string[], cursor: string): string =>
    shellLine([...asked, "--cursor", cursor]) ?? readOnWithoutLine(cursor);
  // A line that names the pack as it was given and where it is read, around what its reader
  // puts in, which stands in it as `placed`. Where a word of the pack has no spelling every
  // shell takes, a sentence says what to give the command (ADR-0135).
  const lineAround = (read: string, placed: readonly string[], given: string): string => {
    const before = shellLine(["skillcdn", read, ...named]);
    const after = shellLine(origin);
    return before === undefined || after === undefined
      ? lineWithout(`skillcdn ${read}`, given)
      : [before, ...placed, ...(after.length === 0 ? [] : [after])].join(" ");
  };
  // A skill the search found is loaded from the pack as it was given and where it is read; its
  // path is the one the result names.
  const loadFound = lineAround(
    "skill",
    ["<its path>"],
    "the pack and the path of its SKILL.md, each",
  );
  /** The read the arguments ask for, checked for what the command takes of them. */
  const asked = ((): {
    read: PackRead;
    nextPart?: (cursor: string) => string;
    browseFolder?: (path: string) => string;
    loadFound?: string;
    searchKind?: string;
  } => {
    const [argument, ...more] = positionals;
    switch (command) {
      case "skills": {
        if (positionals.length > 0) {
          throw new Misuse("skills takes the pack and nothing else.");
        }
        // How a job of a kind goes on is the search of the kind's folder as the line to
        // type, with the flag that keeps it there, and the load: in the pack as it was
        // given, since the commands alone name none and say no flag. The line names no
        // --limit: a page of a search is as long as a search prints it (ADR-0136). The read
        // of the kinds says it, and what a client is told on connect, above the listing.
        const searchKind = lineAround(
          "find",
          ["<words>", "--path", "<the kind's folder>"],
          "the pack, the words and the kind's folder after --path, each",
        );
        if (values.kinds === true) {
          if (values.cursor !== undefined) {
            throw new Misuse("--kinds is one read: it takes no --cursor.");
          }
          return { read: { read: "kinds" }, searchKind, loadFound };
        }
        return {
          read: { read: "skills", cursor: values.cursor },
          nextPart: (cursor) => readOn(["skillcdn", "skills", ...named, ...origin], cursor),
          searchKind,
          loadFound,
        };
      }
      case "browse":
        if (more.length > 0) {
          throw new Misuse("browse takes the pack and at most one folder.");
        }
        return {
          read: { read: "browse", path: argument, cursor: values.cursor, limit: values.limit },
          nextPart: (cursor) =>
            readOn(
              [
                "skillcdn",
                "browse",
                ...named,
                ...(argument === undefined ? [] : [argument]),
                ...origin,
                ...sized,
              ],
              cursor,
            ),
        };
      case "find":
        return {
          read: {
            read: "find",
            words: positionals.join(" "),
            path: values.path,
            cursor: values.cursor,
            limit: values.limit,
            full: values.full,
          },
          nextPart: (cursor) =>
            readOn(
              [
                "skillcdn",
                "find",
                ...named,
                ...positionals,
                ...(values.path === undefined ? [] : ["--path", values.path]),
                ...origin,
                ...sized,
                ...(values.full === true ? ["--full"] : []),
              ],
              cursor,
            ),
          loadFound,
        };
      case "skill": {
        if (more.length > 0 || (argument === undefined && skillPath === undefined)) {
          throw new Misuse("Say which skill: the path of its SKILL.md from the pack's root.");
        }
        if (argument !== undefined && skillPath !== undefined) {
          throw new Misuse("The URI names the skill already; say one or the other.");
        }
        // The next part is asked for as this one was: the pack, the path or URI, and where it
        // is read (ADR-0108).
        const asGiven = [...named, ...(argument === undefined ? [] : [argument]), ...origin];
        return {
          read: {
            read: "skill",
            path: skillPath ?? skillPathOf(pack, argument ?? ""),
            cursor: values.cursor,
          },
          nextPart: (cursor) => readOn(["skillcdn", "skill", ...asGiven], cursor),
          browseFolder: (path) =>
            shellLine([
              "skillcdn",
              "browse",
              ...inPack,
              ...(path.length === 0 ? [] : [path]),
              ...origin,
            ]) ??
            lineWithout(
              "skillcdn browse",
              inPack.length + origin.length === 0
                ? "this skill's folder,"
                : "the pack and this skill's folder, each",
            ),
        };
      }
      case "file":
        if (argument === undefined || more.length > 0) {
          throw new Misuse("Say which file: its path from the pack's root.");
        }
        return {
          read: { read: "file", path: argument, offset: values.offset, limit: values.limit },
        };
      case "rows":
        if (more.length > 0) {
          throw new Misuse("rows takes the pack and at most one path.");
        }
        return {
          read: { read: "rows", path: argument, heading: values.heading, format: values.format },
        };
      case "code":
        if (more.length > 0) {
          throw new Misuse("code takes the pack and at most one path.");
        }
        return {
          read: { read: "code", path: argument, heading: values.heading, grep: values.grep },
        };
    }
  })();
  const output = await readPack(pack, asked.read, {
    words: COMMAND_WORDS,
    json,
    nextPart: asked.nextPart,
    browseFolder: asked.browseFolder,
    // What reads a file is a line as well: the page a pack says to start from, an overview, the
    // manifest and the source of a skill are named by it, and not by a command without its pack.
    // Where a word of it has no spelling every shell takes, the path is named in a sentence (ADR-0135).
    readFile: (path) =>
      shellLine(["skillcdn", "file", ...inPack, path, ...origin]) ??
      lineWithout(
        "skillcdn file",
        inPack.length + origin.length === 0
          ? `${JSON.stringify(path)},`
          : `the pack and ${JSON.stringify(path)}, each`,
      ),
    loadFound: asked.loadFound,
    searchKind: asked.searchKind,
  });
  if (output.holds !== undefined) {
    // What a data read made goes to the output, or to the file `--out` names.
    await deliver(io, values.out, output.text, output.holds);
  } else {
    io.stdout(`${output.text}\n`);
  }
  return 0;
}

/** How many claims a login makes before it gives up, whatever the clock says: a code's lifetime and some. */
const MAX_CLAIMS = 240;

/**
 * The repository a `login` is about, or the packs of a deployment's own directory (ADR-0179):
 * the address given, else the pack this directory is bound to at a deployment; nothing for a
 * directory bound to a pack on this machine, or to none.
 */
async function repositoryFor(given: string | undefined, io: CliIo): Promise<string | undefined> {
  if (given !== undefined) {
    const written = given.startsWith("/") ? given : `/${given}`;
    const reach = localReachIn(written);
    if (reach !== undefined) {
      return reach;
    }
    const address = parseAddress(written);
    if (!address.ok || !isGitHostAddress(address.value)) {
      throw new Misuse(
        `Not the address of a repository or of packs at a deployment: ${given}. Say gh/<owner>/<repo>, or local/<owner>/<name>, local/<owner> or local.`,
      );
    }
    return repositoryOf(address.value);
  }
  const bound = await io.directory?.load();
  if (bound === undefined || bound.directory !== undefined) {
    return undefined;
  }
  const address = parseAddress(bound.pack);
  return address.ok ? repositoryOf(address.value) : undefined;
}

/** What the deployment refused, in the words the command says such things in. */
const refused = (error: unknown): never => {
  if (error instanceof ApiError) {
    throw new PackError(error.status, error.code, error.message);
  }
  throw error;
};

async function loginCommand(args: readonly string[], io: CliIo): Promise<number> {
  const parsed = argumentsOf("login", args, true);
  if (parsed.values.help === true) {
    io.stdout(HELP.login);
    return 0;
  }
  const url = parsed.values.url === undefined ? undefined : originOf(parsed.values.url);
  if (url === undefined) {
    throw new Misuse("Say which deployment: --url https://<host>.");
  }
  const [given, ...more] = parsed.positionals;
  if (more.length > 0) {
    throw new Misuse("login takes one repository at most.");
  }
  const publish = parsed.values.publish === true;
  if (publish && parsed.values["token-stdin"] === true) {
    throw new Misuse(
      "--publish asks a person for a token that publishes; a token made by hand is kept as it is, with --token-stdin alone.",
    );
  }
  // A token is kept only for a deployment a read would send it to (ADR-0176).
  await beforeSending(io.fetch, url);
  const repository = await repositoryFor(given, io);
  if (publish && (repository === undefined || localReachIn(repository) === undefined)) {
    throw new Misuse(
      "--publish is for the packs of a deployment's own directory: say local/<owner>/<name>, local/<owner> or local. A repository of a git host is changed by a push.",
    );
  }
  const store = io.store ?? createMemoryStore();
  // A file that cannot be read is said now, before a person is asked for a token to put in it.
  await store.load();
  const now = (): Date => io.now?.() ?? new Date();
  /** Keeps the token, and says where, and which token kept for the same place it replaces. */
  const keep = async (
    token: string,
  ): Promise<{ readonly path: string; readonly replaced: Login | undefined }> => {
    const credentials = (await store.load()) ?? EMPTY_CREDENTIALS;
    const replaced = keptAt(credentials, url, repository);
    const path = await store.save(
      withLogin(credentials, {
        url,
        repository,
        ...(publish ? { may: "publish" as const } : {}),
        token,
        since: now().toISOString(),
      }),
    );
    return { path, replaced };
  };
  // The token replaced here stays alive at the deployment, where no token ends itself: as
  // `logout` does, the command says where it is ended.
  const replacedLine = (replaced: Login | undefined): string =>
    replaced === undefined
      ? ""
      : ` The token kept before${replaced.since === undefined ? "" : `, since ${replaced.since.slice(0, 10)},`} is replaced here; disconnect it on the account page.`;

  if (parsed.values["token-stdin"] === true) {
    if (io.readStdin === undefined) {
      throw new Misuse("Standard input is not available here.");
    }
    const token = (await io.readStdin()).trim();
    if (token.length === 0 || token.length > 1024 || /\s/.test(token)) {
      throw new Misuse("A token is one line of up to 1024 characters, with no whitespace.");
    }
    const { path, replaced } = await keep(token);
    io.stdout(
      `A token is kept for ${repository ?? "every repository"} at ${url}, in ${path}. Reads there present it.${replacedLine(replaced)}\n`,
    );
    return 0;
  }

  if (repository === undefined) {
    throw new Misuse(
      "Say which repository or packs to connect to: skillcdn login --url <origin> gh/<owner>/<repo>, or local/<owner>/<name>, or bind this directory to a pack with skillcdn use first. A token made by hand is read with --token-stdin.",
    );
  }
  const client = createClient({
    baseUrl: url,
    fetch: io.fetch ?? ((input, init) => fetch(input, init)),
    userAgent: io.userAgent,
  });
  let started: RestConnectStarted;
  try {
    started = await client.connect({
      address: repository,
      agent: parsed.values.agent ?? io.agentName ?? "An agent",
      ...(publish ? { may: "publish" as const } : {}),
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      throw new PackError(
        404,
        "connect.unavailable",
        `${url} connects no command: nobody signs in there, so every pack it serves is public and needs no token; or it runs a version without this. A token made on an account page is read with --token-stdin.`,
      );
    }
    return refused(error);
  }
  io.stdout(
    `To connect, open ${started.url} signed in, check that the page shows the code ${started.code}, and approve. An agent running this command relays the page and the code to its person.\nWaiting for the approval, until ${started.expiresAt}.\n`,
  );
  const sleep = io.sleep ?? defaultSleep;
  const notApproved = (): PackError =>
    new PackError(
      404,
      "connect.not_found",
      "The connection was not approved in time, or the person said it was not theirs. Run skillcdn login again for a new code.",
    );
  for (let claims = 0; claims < MAX_CLAIMS; claims += 1) {
    await sleep(started.intervalSeconds * 1000);
    let claimed: RestConnectClaimed;
    try {
      claimed = await client.claimConnection(started.secret);
    } catch (error) {
      if (
        error instanceof ApiError &&
        (error.status === 0 || error.status >= 500) &&
        now().getTime() < Date.parse(started.expiresAt)
      ) {
        // The deployment, or the git host behind it, will answer later; the approval waits.
        continue;
      }
      if (error instanceof ApiError && error.code === "connect.not_found") {
        throw notApproved();
      }
      return refused(error);
    }
    if (claimed.status === "pending") {
      continue;
    }
    const { path, replaced } = await keep(claimed.token);
    io.stdout(
      `Connected: a token for ${repository} at ${url} is kept in ${path}, listed on the account page as ${JSON.stringify(claimed.item.label)} ${claimed.item.expiresAt === null ? "with no end" : `until ${claimed.item.expiresAt.slice(0, 10)}`}. ${publish ? "Publishing and reads" : "Reads"} of ${repository} there present it; the person ends it on their account page.${replacedLine(replaced)}\n`,
    );
    return 0;
  }
  throw notApproved();
}

async function logoutCommand(args: readonly string[], io: CliIo): Promise<number> {
  const parsed = argumentsOf("logout", args, true);
  if (parsed.values.help === true) {
    io.stdout(HELP.logout);
    return 0;
  }
  const url = parsed.values.url === undefined ? undefined : originOf(parsed.values.url);
  if (url === undefined) {
    throw new Misuse("Say which deployment: --url https://<host>.");
  }
  const [given, ...more] = parsed.positionals;
  if (more.length > 0) {
    throw new Misuse("logout takes one repository at most.");
  }
  const repository = given === undefined ? undefined : await repositoryFor(given, io);
  const store = io.store ?? createMemoryStore();
  const credentials = (await store.load()) ?? EMPTY_CREDENTIALS;
  const where = repository === undefined ? url : `${repository} at ${url}`;
  const kept = credentials.logins.filter(
    (login) => login.url === url && (repository === undefined || login.repository === repository),
  );
  if (kept.length === 0) {
    io.stdout(`No token is kept for ${where}.\n`);
    return 0;
  }
  await store.save(withoutLogin(credentials, url, repository));
  io.stdout(
    `${kept.length === 1 ? "The token" : `The ${kept.length} tokens`} kept for ${where} ${kept.length === 1 ? "is" : "are"} forgotten here; disconnect ${kept.length === 1 ? "it" : "them"} on the account page as well.\n`,
  );
  return 0;
}

async function loginsCommand(args: readonly string[], io: CliIo): Promise<number> {
  const parsed = argumentsOf("logins", args, false);
  if (parsed.values.help === true) {
    io.stdout(HELP.logins);
    return 0;
  }
  const credentials = (await (io.store ?? createMemoryStore()).load()) ?? EMPTY_CREDENTIALS;
  if (credentials.logins.length === 0) {
    io.stdout("No token is kept for any deployment.\n");
    return 0;
  }
  for (const login of credentials.logins) {
    io.stdout(
      `${login.url}  ${login.repository ?? "every repository"}${login.may === "publish" ? "  to publish" : ""}${login.since === undefined ? "" : `  since ${login.since}`}\n`,
    );
  }
  return 0;
}

async function useCommand(args: readonly string[], io: CliIo): Promise<number> {
  const parsed = argumentsOf("use", args, true);
  if (parsed.values.help === true) {
    io.stdout(HELP.use);
    return 0;
  }
  const [given, ...more] = parsed.positionals;
  if (given === undefined || more.length > 0) {
    throw new Misuse(
      "Say which pack: its address, as gh/<owner>/<repo>, or a directory on this machine.",
    );
  }
  const store = io.directory ?? createMemoryDirectoryStore();
  const cwd = resolve(io.cwd ?? ".");
  const root = resolve(cwd, given);
  const info = await stat(root).catch(() => undefined);
  if (info?.isDirectory() === true || looksLikePath(given)) {
    if (info?.isDirectory() !== true) {
      throw new Unreadable(`${given}: not a directory that can be read`, EXIT_UNREADABLE);
    }
    if (parsed.values.url !== undefined) {
      throw new Misuse(
        "A directory on this machine is read with no deployment; --url names where an address is read.",
      );
    }
    const local = localAddress(root, parsed.values.as);
    if ("error" in local) {
      throw new Misuse(local.error);
    }
    // No binding is written that a read would refuse, and for the reason the read gives.
    const refusal = await boundDirectoryRefusal(cwd, root);
    if (refusal !== undefined) {
      throw new Unreadable(`${given} is not bound: ${refusal.reason}`, EXIT_UNREADABLE);
    }
    // Relative to the file and with forward slashes, so that the checkout carries it anywhere.
    const written = relative(cwd, root).split("\\").join("/") || ".";
    const path = await store.save({ pack: formatAddress(local.address), directory: written });
    io.stdout(
      `This directory reads ${formatAddress(local.address)} from ${written === "." ? "itself" : written}, on this machine: ${path}.\n${COMMIT_LINE}\n\n${HAND_OVER}`,
    );
    return 0;
  }
  if (parsed.values.as !== undefined) {
    throw new Misuse("--as names a directory; a pack at a deployment has its address.");
  }
  const address = parseAddress(given.startsWith("/") ? given : `/${given}`);
  if (!address.ok) {
    throw new Misuse(`Not an address: ${address.error.message}.`);
  }
  if (!isGitHostAddress(address.value)) {
    throw new Misuse(
      "A directory is bound to a pack at a deployment by an address such as gh/<owner>/<repo>, or to a directory on this machine by its path.",
    );
  }
  const url = parsed.values.url === undefined ? undefined : originOf(parsed.values.url);
  if (parsed.values.url !== undefined && url === undefined) {
    throw new Misuse(`Not the origin of a deployment: ${parsed.values.url}.`);
  }
  const path = await store.save({ pack: formatAddress(address.value), url });
  io.stdout(
    `This directory reads ${formatAddress(address.value)}${url === undefined ? "" : ` at ${url}`}: ${path}.\n${COMMIT_LINE}\n\n${HAND_OVER}`,
  );
  return 0;
}

async function statusCommand(args: readonly string[], io: CliIo): Promise<number> {
  const parsed = argumentsOf("status", args, false);
  if (parsed.values.help === true) {
    io.stdout(HELP.status);
    return 0;
  }
  const bound = await io.directory?.load();
  const credentials = (await (io.store ?? createMemoryStore()).load()) ?? EMPTY_CREDENTIALS;
  const lines: string[] = [];
  // What a read here would find of a bound directory, so that this says what is read (ADR-0163).
  const refusal =
    bound?.directory === undefined ? undefined : await bindingRefusal(bound, bound.directory, io);
  if (bound === undefined) {
    lines.push(
      `This directory is bound to no pack: no ${DIRECTORY_FILE} here or above. skillcdn use gh/<owner>/<repo> binds it to a pack at a deployment, skillcdn use <directory> to a directory on this machine; a read here then needs no pack argument.`,
    );
  } else if (refusal !== undefined) {
    lines.push(
      `This directory is bound to ${bound.pack} in ${refusal.directory}, a directory on this machine (${DIRECTORY_FILE}), which is not read: ${refusal.reason}`,
    );
  } else if (bound.directory !== undefined) {
    lines.push(
      `This directory reads ${bound.pack} from ${bound.directory}, a directory on this machine: no deployment and no token (${DIRECTORY_FILE}).`,
    );
  } else {
    const envUrl = io.environment.SKILLCDN_URL;
    const url = originOf(envUrl ?? bound.url ?? DEFAULT_ORIGIN) ?? DEFAULT_ORIGIN;
    const address = parseAddress(bound.pack);
    const repository = address.ok ? repositoryOf(address.value) : undefined;
    const fromEnvironment =
      envUrl !== undefined &&
      originOf(envUrl) === url &&
      io.environment.SKILLCDN_TOKEN !== undefined;
    const login = loginAt(credentials, url, repository);
    lines.push(`This directory reads ${bound.pack} at ${url} (${DIRECTORY_FILE}).`);
    lines.push(
      fromEnvironment
        ? "SKILLCDN_TOKEN is set for it, with SKILLCDN_URL."
        : login === undefined
          ? `No token is kept for it. A public pack needs none; for a private one, ${shellLine(["skillcdn", "login", "--url", url]) ?? lineWithout("skillcdn login --url", "this deployment's origin,")} connects with a code a person approves.`
          : `A token is kept for it${login.repository === undefined ? ", for every repository there" : ""}${login.since === undefined ? "" : `, since ${login.since}`}.`,
    );
  }
  lines.push(
    credentials.logins.length === 0
      ? "No token is kept for any deployment."
      : `Tokens are kept for ${credentials.logins.length === 1 ? "one place" : `${credentials.logins.length} places`}; skillcdn logins names them.`,
  );
  lines.push(
    `This is skillcdn ${version()}. Next: skillcdn skills${bound === undefined || refusal !== undefined ? " <pack>" : ""}.`,
  );
  io.stdout(`${lines.join("\n")}\n`);
  return 0;
}

/**
 * The search across every pack of a deployment (ADR-0070), for whoever has a shell and no pack
 * yet: what the root's one tool answers, with the reads named as the commands that take the
 * address of a result. Anyone's request: the search covers public packs, so the token kept for a
 * repository there stays where it is.
 */
async function searchCommand(args: readonly string[], io: CliIo): Promise<number> {
  const parsed = argumentsOf("search", args, true);
  if (parsed.values.help === true) {
    io.stdout(HELP.search);
    return 0;
  }
  const query = parsed.positionals.join(" ").trim();
  if (query.length === 0) {
    throw new Misuse("Say the words to search for.");
  }
  const limit = count(parsed.values.limit, "limit", HUB_MAX_LIMIT);
  const bound = await io.directory?.load();
  const url = originFor(io, parsed.values.url, undefined, bound?.url);
  const client = createClient({
    baseUrl: url,
    fetch: io.fetch ?? ((input, init) => fetch(input, init)),
    userAgent: io.userAgent,
  });
  const body = await client.search(query, limit).catch((error: unknown) => {
    if (error instanceof ApiError && error.status === 404) {
      throw new PackError(404, error.code, `${url} has no search across its packs.`);
    }
    return asPackError(error);
  });
  if (parsed.values.json === true) {
    io.stdout(`${JSON.stringify(body, null, 2)}\n`);
    return 0;
  }
  io.stdout(
    `${renderHubResult(hubResultOf(body), url, COMMAND_WORDS, { full: parsed.values.full === true })}\n`,
  );
  return 0;
}

// Publishing to a deployment's own directory (ADR-0173): the commands of an author, publish,
// pull and versions, and the operator's word. The archive and its checks are the indexer's, the
// routes the client's, the words publish.ts's; what is here is the arguments, the token and the
// exit codes.

/** The address a pack is published at: a pack of a deployment's directory, and nothing more of it. */
function publishedAddressOf(given: string): Address {
  const parsed = parseAddress(given.startsWith("/") ? given : `/${given}`);
  if (
    !parsed.ok ||
    isGitHostAddress(parsed.value) ||
    parsed.value.ref !== undefined ||
    parsed.value.path !== ROOT_PATH
  ) {
    throw new Misuse(
      `Not the address of a pack of a deployment's directory: ${given}. Say local/<owner>/<name>.`,
    );
  }
  return parsed.value;
}

/** A token read from standard input: one line, as `login --token-stdin` takes one. */
async function tokenFromStdin(io: CliIo): Promise<string> {
  if (io.readStdin === undefined) {
    throw new Misuse("Standard input is not available here.");
  }
  const token = (await io.readStdin()).trim();
  if (token.length === 0 || token.length > 1024 || /\s/.test(token)) {
    throw new Misuse("A token is one line of up to 1024 characters, with no whitespace.");
  }
  return token;
}

/**
 * The deployment a pack is published at, and the token that may: as a read finds them, the
 * environment's pair or the login kept for the deployment; or, when asked, a token from standard
 * input, which goes to the deployment `--url` names and to no other.
 */
async function publisherAt(
  io: CliIo,
  values: Values,
  address: Address,
): Promise<{ readonly url: string; readonly client: SkillCdnClient }> {
  let url: string;
  let token: string | undefined;
  if (values["token-stdin"] === true) {
    if (values.url === undefined) {
      throw new Misuse("--token-stdin goes with --url: say which deployment the token is for.");
    }
    url = originFor(io, values.url, undefined, undefined);
    token = await tokenFromStdin(io);
  } else {
    const bound = await io.directory?.load();
    ({ url, token } = await deploymentOf(
      io,
      values.url,
      undefined,
      bound?.url,
      address,
      "publish",
    ));
  }
  if (token === undefined) {
    const connecting = shellLine([
      "skillcdn",
      "login",
      "--url",
      url,
      repositoryOf(address).slice(1),
      "--publish",
    ]);
    throw new PackError(
      401,
      "auth.required",
      `No token kept for ${url} may publish at ${repositoryOf(address).slice(1)}: ${connecting ?? lineWithout("skillcdn login --publish --url", "this deployment's origin and the address")} connects with a code a person approves where a grant lets them publish; or keep one made by hand with ${shellLine(["skillcdn", "login", "--url", url, "--token-stdin"]) ?? "skillcdn login --token-stdin"}, or set SKILLCDN_URL and SKILLCDN_TOKEN.`,
    );
  }
  return {
    url,
    client: createClient({
      baseUrl: url,
      fetch: io.fetch ?? ((input, init) => fetch(input, init)),
      token,
      userAgent: io.userAgent,
    }),
  };
}

/** What a deployment refused of a publish, a pull or a look at the versions, in the command's words. */
function publishRefused(error: unknown, url: string): never {
  if (!(error instanceof ApiError)) {
    throw error;
  }
  if (error.status === 404 && error.code !== "publish.not_found") {
    throw new PackError(
      404,
      error.code,
      `${url} takes no published packs: publishing is not turned on there, or it runs a version without it.`,
    );
  }
  if (error.status === 401) {
    throw new PackError(
      401,
      error.code,
      `${error.message} The token has to be one that may publish at this address, made by the operator of ${url} or by an account a grant still lets publish there.`,
    );
  }
  throw new PackError(error.status, error.code, error.message);
}

/** How long `publish --wait` asks for the new commit, a look a second: indexing takes seconds, a large pack minutes. */
const PUBLISH_WAIT_LOOKS = 600;

/** Waits until the deployment serves `commit` at the address: served, failed with its code, or not yet. */
async function servedAt(
  client: SkillCdnClient,
  address: Address,
  commit: string,
  sleep: (ms: number) => Promise<void>,
): Promise<"served" | "not_yet" | { readonly failed: string }> {
  for (let looks = 0; looks < PUBLISH_WAIT_LOOKS; looks += 1) {
    let mount: RestMount | undefined;
    try {
      mount = await client.mount(address);
    } catch (error) {
      // A deployment that does not answer just now will; anything else it says is the answer.
      if (!(error instanceof ApiError && (error.status === 0 || error.status >= 500))) {
        throw error;
      }
    }
    if (mount !== undefined) {
      if (mount.commit === commit && mount.index.status === "ready") {
        return "served";
      }
      if (mount.commit === commit && mount.index.status === "failed") {
        return { failed: mount.index.errorCode };
      }
      if (mount.newest?.commit === commit && mount.newest.status === "failed") {
        return { failed: mount.newest.errorCode ?? "unknown" };
      }
    }
    await sleep(1000);
  }
  return "not_yet";
}

async function publishCommand(args: readonly string[], io: CliIo): Promise<number> {
  const parsed = argumentsOf("publish", args, true);
  if (parsed.values.help === true) {
    io.stdout(HELP.publish);
    return 0;
  }
  const [directory, given, ...more] = parsed.positionals;
  if (directory === undefined || given === undefined || more.length > 0) {
    throw new Misuse(
      "Say the directory to publish, then the address to publish it at: local/<owner>/<name>.",
    );
  }
  const address = publishedAddressOf(given);
  const root = resolve(io.cwd ?? ".", directory);
  const review = await reviewDirectory({ directory: root, limits: limitsOf(io) });
  if (review === undefined) {
    throw new Unreadable(`${directory}: not a directory that can be read`, EXIT_UNREADABLE);
  }
  // What the deployment would refuse is said here, before anything is sent.
  if (review.diagnostics.length > 0) {
    io.stderr(
      `Not published: ${counted(review.diagnostics.length, "index diagnostic")} in ${directory}. skillcdn check says what an agent would get from it.\n${failureLines(review.diagnostics.slice(0, 50), review.diagnostics.length).join("\n")}\n`,
    );
    return EXIT_MISSING;
  }
  if (!review.pack) {
    io.stderr(
      `Not published: ${directory} ${NO_PACK}\n${WHAT_MAKES_A_PACK.join("\n")}\n${PACK_HELP_LINE}\n`,
    );
    return EXIT_MISSING;
  }
  const { url, client } = await publisherAt(io, parsed.values, address);
  const { files } = await listPackedFiles(root);
  // Read from disk as it is sent: the archive is never whole in memory. What fails on this
  // side, a file that changed or went away while it was read, is told from what the
  // deployment or the network refused.
  let unread: unknown;
  const archive = Readable.toWeb(
    Readable.from(
      (async function* () {
        try {
          yield* packFiles(files);
        } catch (error) {
          unread = error;
          throw error;
        }
      })(),
    ),
  ) as ReadableStream<Uint8Array>;
  let published: RestPublished;
  try {
    published = await client.publishPack(address, archive);
  } catch (error) {
    if (unread !== undefined) {
      throw new Unreadable(
        `${directory}: ${unread instanceof Error ? unread.message : String(unread)}`,
        EXIT_UNREADABLE,
      );
    }
    if (error instanceof ApiError && error.status === 422) {
      io.stderr(
        `${error.code}: ${error.message}\n${failureLines(error.failures, error.failuresTotal)
          .map((line) => `${line}\n`)
          .join("")}Nothing changed at ${url}.\n`,
      );
      return EXIT_MISSING;
    }
    return publishRefused(error, url);
  }
  const named = formatAddress(address).replace(/^\//, "");
  const where = parsed.values.url === undefined ? [] : ["--url", parsed.values.url];
  const reads =
    shellLine(["skillcdn", "skills", named, ...where]) ??
    lineWithout("skillcdn skills", "the address,");
  // What was done is said at once: the pack is in place whatever the wait for its index finds.
  const json = parsed.values.json === true;
  const say = (line: string): void => {
    if (!json) {
      io.stdout(`${line}\n`);
    }
  };
  io.stdout(
    json ? `${JSON.stringify(published, null, 2)}\n` : `${publishedText(published, url)}\n`,
  );
  if (published.commit === null) {
    say(`${reads} says what the deployment makes of it.`);
    return 0;
  }
  if (parsed.values.wait !== true) {
    // A publish of what is in place made no new commit to wait for.
    say(
      published.outcome === "unchanged"
        ? `Read it: ${reads}`
        : `It is served once indexed, usually within seconds (--wait waits for it). Read it: ${reads}`,
    );
    return 0;
  }
  const waited = await servedAt(client, address, published.commit, io.sleep ?? defaultSleep).catch(
    asPackError,
  );
  if (waited === "served") {
    say(`It is served. Read it: ${reads}`);
    return 0;
  }
  io.stderr(
    waited === "not_yet"
      ? `The new commit is not served yet: its index is still being built. ${reads} reads it once it is.\n`
      : `The new commit could not be indexed (${waited.failed}); the commit before answers. ${reads} says what is served.\n`,
  );
  return EXIT_UNREADABLE;
}

/** The bytes of a response as they come, for whatever reads them a piece at a time. */
async function* chunksOf(stream: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        return;
      }
      yield value;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/** What an archive may hold when it is pulled: what a deployment takes by default, or what the variables say. */
function pullLimitsOf(io: CliIo): TarLimits {
  const problems: ConfigurationProblem[] = [];
  const env = io.environment;
  const limits = {
    maxBytes: wholeNumberOf(
      env,
      "PACKS_PUBLISH_MAX_BYTES",
      1024 ** 3,
      1024 ** 2,
      64 * 1024 ** 3,
      problems,
    ),
    maxFileBytes: wholeNumberOf(
      env,
      "PACKS_PUBLISH_MAX_FILE_BYTES",
      256 * 1024 ** 2,
      1024,
      64 * 1024 ** 3,
      problems,
    ),
    maxFiles: wholeNumberOf(env, "PACKS_PUBLISH_MAX_FILES", 20_000, 1, 1_000_000, problems),
  };
  if (problems.length > 0) {
    throw new ConfigurationError(problems);
  }
  return limits;
}

async function pullCommand(args: readonly string[], io: CliIo): Promise<number> {
  const parsed = argumentsOf("pull", args, true);
  if (parsed.values.help === true) {
    io.stdout(HELP.pull);
    return 0;
  }
  const [given, directory, ...more] = parsed.positionals;
  if (given === undefined || directory === undefined || more.length > 0) {
    throw new Misuse("Say the address of the pack, then the directory to fetch it into.");
  }
  const address = publishedAddressOf(given);
  const limits = pullLimitsOf(io);
  const target = resolve(io.cwd ?? ".", directory);
  const there = await stat(target).catch(() => undefined);
  if (there !== undefined && (!there.isDirectory() || (await readdir(target)).length > 0)) {
    throw new Misuse(
      `${directory} is there and not empty: a pack is pulled into a directory that is empty or not there yet.`,
    );
  }
  const { url, client } = await publisherAt(io, parsed.values, address);
  const archive = await client
    .packArchive(address)
    .catch((error: unknown) => publishRefused(error, url));
  // Unpacked beside the directory and moved into its place whole: an archive that fails, or
  // stops arriving, leaves nothing behind.
  await mkdir(dirname(target), { recursive: true });
  const staging = await mkdtemp(join(dirname(target), ".skillcdn-pull-"));
  try {
    let unpacked: Awaited<ReturnType<typeof unpackTar>>;
    try {
      unpacked = await unpackTar({ source: chunksOf(archive), directory: staging, limits });
    } catch {
      throw new Unreadable(
        `The archive of ${formatAddress(address)} stopped arriving from ${url}. Nothing was written; run the command again.`,
        EXIT_UNREADABLE,
      );
    }
    if (!unpacked.ok) {
      io.stderr(
        `The archive of ${formatAddress(address)} from ${url} is not unpacked:\n${failureLines(unpacked.error.failures, unpacked.error.total).join("\n")}\nNothing was written.\n`,
      );
      return EXIT_UNREADABLE;
    }
    if (there !== undefined) {
      await rmdir(target);
    }
    await rename(staging, target);
    const named = formatAddress(address).replace(/^\//, "");
    const where = parsed.values.url === undefined ? [] : ["--url", parsed.values.url];
    const again =
      shellLine(["skillcdn", "publish", directory, named, ...where]) ??
      lineWithout("skillcdn publish", "the directory and the address, each");
    io.stdout(
      `Pulled ${named} from ${url} into ${target}: ${counted(unpacked.value.files.length, "file")}, ${sizeOf(unpacked.value.bytes)}.\nChange the files there, then publish them: ${again}\n`,
    );
    return 0;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function versionsCommand(args: readonly string[], io: CliIo): Promise<number> {
  const parsed = argumentsOf("versions", args, true);
  if (parsed.values.help === true) {
    io.stdout(HELP.versions);
    return 0;
  }
  const [given, ...more] = parsed.positionals;
  if (given === undefined || more.length > 0) {
    throw new Misuse("Say the address of the pack: local/<owner>/<name>.");
  }
  const address = publishedAddressOf(given);
  const { url, client } = await publisherAt(io, parsed.values, address);
  const pack = await client.pack(address).catch((error: unknown) => publishRefused(error, url));
  io.stdout(
    parsed.values.json === true
      ? `${JSON.stringify(pack, null, 2)}\n`
      : `${versionsText(pack, url)}\n`,
  );
  return 0;
}

/** The options a verb of `admin` takes beside the three every verb takes. */
const ADMIN_VERB_OPTIONS = ["limit", "cursor", "label", "may", "days", "before"] as const;

/**
 * The verbs of `admin`, and what `tokens` does beside listing: the options each takes of the
 * ones above, and how many words may follow the verb. Recorded with the table of the commands.
 */
export const ADMIN_VERBS = {
  tokens: { options: ["limit", "cursor"], words: 1 },
  "tokens new": { options: ["label", "may", "days"], words: 2 },
  "tokens end": { options: [], words: 2 },
  packs: { options: ["limit", "cursor"], words: 0 },
  visibility: { options: [], words: 2 },
  publications: { options: ["limit", "before"], words: 1 },
  index: { options: [], words: 1 },
  versions: { options: [], words: 1 },
  restore: { options: [], words: 2 },
  withdraw: { options: [], words: 1 },
} as const satisfies Record<
  string,
  { readonly options: readonly (typeof ADMIN_VERB_OPTIONS)[number][]; readonly words: number }
>;

/**
 * The operator's commands, under one word (ADR-0131): the tokens of the directory's packs, its
 * packs, the record of publications, an address indexed now, one pack with its kept versions, a
 * version put back and a pack withdrawn. All of it is asked of the admin API, which `--url`
 * names and which answers on a port of its own where the deployment gives it one (ADR-0173): the
 * operator's token goes there and nowhere else. It comes from its own variable or from standard
 * input: it is never an argument and never kept.
 */
async function adminCommand(args: readonly string[], io: CliIo): Promise<number> {
  const parsed = argumentsOf("admin", args, true);
  const { values } = parsed;
  if (values.help === true) {
    io.stdout(HELP.admin);
    return 0;
  }
  const [verb, ...words] = parsed.positionals;
  const VERBS = Object.keys(ADMIN_VERBS).filter((name) => !name.includes(" "));
  if (verb === undefined || !VERBS.includes(verb)) {
    throw new Misuse(
      `${verb === undefined ? "Say what to do" : `Not a verb of skillcdn admin: ${verb}`}. The verbs are ${VERBS.join(", ")}.`,
    );
  }
  /** Refuses an option the verb does not take, and a word past what it takes. */
  const taking = (name: keyof typeof ADMIN_VERBS): void => {
    const options: readonly string[] = ADMIN_VERBS[name].options;
    const wordsAtMost = ADMIN_VERBS[name].words;
    const stray = ADMIN_VERB_OPTIONS.find(
      (option) => values[option] !== undefined && !options.includes(option),
    );
    if (stray !== undefined) {
      throw new Misuse(`skillcdn admin ${name} takes no --${stray}.`);
    }
    if (words.length > wordsAtMost) {
      throw new Misuse(`skillcdn admin ${name} takes no ${JSON.stringify(words[wordsAtMost])}.`);
    }
  };
  const addressOf = (given: string | undefined, what: string): Address => {
    const parsedAddress =
      given === undefined ? undefined : parseAddress(given.startsWith("/") ? given : `/${given}`);
    if (parsedAddress === undefined || !parsedAddress.ok) {
      throw new Misuse(`Say ${what}.`);
    }
    return parsedAddress.value;
  };
  const url = values.url === undefined ? undefined : originOf(values.url);
  if (url === undefined) {
    throw new Misuse("Say where the deployment's admin API answers: --url <origin>.");
  }
  // Everything the verb takes is read before the token is: a misuse costs no secret a look.
  type Work = (
    client: SkillCdnClient,
  ) => Promise<{ readonly json: unknown; readonly text: string }>;
  let work: Work;
  const line = (rest: readonly string[]): string =>
    shellLine(["skillcdn", "admin", ...rest, "--url", url]) ??
    lineWithout("skillcdn admin", "its words, each");
  // The line that lists the next page of a list, as it was asked for, from where this one ends.
  const nextPage = (asked: readonly string[], cursor: string | null, all: string): string =>
    cursor === null
      ? ""
      : `\n${all} in all; the next: ${line([...asked, ...(values.limit === undefined ? [] : ["--limit", values.limit]), "--cursor", cursor])}`;
  switch (verb) {
    case "tokens": {
      const [sub, subject] = words;
      if (sub === undefined || sub === "list") {
        taking("tokens");
        const limit = count(values.limit, "limit", MANAGE_PAGE_MAX);
        work = async (client) => {
          const tokens = await client.packTokens({ limit, cursor: values.cursor });
          const next = nextPage(["tokens"], tokens.nextCursor, counted(tokens.total, "token"));
          return { json: tokens, text: `${tokensText(tokens)}${next}` };
        };
      } else if (sub === "new") {
        taking("tokens new");
        const reach = subject === undefined ? undefined : `/${subject.replace(/^\/+/, "")}`;
        if (reach === undefined || !/^\/local(?:\/[^/]+){0,2}$/.test(reach)) {
          throw new Misuse(
            "Say what the token reaches: local/<owner>/<name>, local/<owner>, or local.",
          );
        }
        const { label, may } = values;
        if (label === undefined || label.trim().length === 0) {
          throw new Misuse("Say whose the token is: --label <label>.");
        }
        if (may !== undefined && may !== "read" && may !== "publish") {
          throw new Misuse("--may takes read or publish.");
        }
        // As the pages offer it: a lifetime unless one is said, and none where never says so.
        const days = values.days === "never" ? null : count(values.days, "days", 366);
        work = async (client) => {
          const made = await client.makePackToken({
            address: reach,
            label,
            ...(may === undefined ? {} : { may }),
            ...(days === undefined ? {} : { expiresInDays: days }),
          });
          return {
            json: made,
            text: `${newTokenText(made)}\nIts holder keeps it with skillcdn login --url <this deployment, as they reach it> --token-stdin.`,
          };
        };
      } else if (sub === "end") {
        taking("tokens end");
        if (subject === undefined) {
          throw new Misuse("Say which token: its id, as skillcdn admin tokens lists it.");
        }
        work = async (client) => {
          await client.endPackToken(subject);
          return { json: { ended: subject }, text: `The token ${subject} is ended.` };
        };
      } else {
        throw new Misuse(`skillcdn admin tokens takes new or end, not ${JSON.stringify(sub)}.`);
      }
      break;
    }
    case "packs": {
      taking("packs");
      const limit = count(values.limit, "limit", MANAGE_PAGE_MAX);
      work = async (client) => {
        const packs = await client.directoryPacks({ limit, cursor: values.cursor });
        const next = nextPage(["packs"], packs.nextCursor, counted(packs.total, "pack"));
        return { json: packs, text: `${packsText(packs)}${next}` };
      };
      break;
    }
    case "visibility": {
      taking("visibility");
      const [given, value] = words;
      const named =
        given === undefined
          ? undefined
          : /^\/local\/([^/]+)(?:\/([^/]+))?$/.exec(`/${given.replace(/^\/+/, "")}`);
      const owner = named?.[1];
      if (owner === undefined) {
        throw new Misuse(
          "Say which packs: local/<owner>/<name> for one pack, or local/<owner> for an owner's.",
        );
      }
      if (value !== "public" && value !== "private" && value !== "inherit") {
        throw new Misuse(
          "Say who reads them: public, private, or inherit to take it from the level above.",
        );
      }
      const name = named?.[2];
      work = async (client) => {
        const set = await client.setPackVisibility(
          { owner, ...(name === undefined ? {} : { name }) },
          value === "inherit" ? null : value,
        );
        return { json: set, text: visibilitySetText(set) };
      };
      break;
    }
    case "publications": {
      taking("publications");
      const address = words[0] === undefined ? undefined : publishedAddressOf(words[0]);
      const limit = count(values.limit, "limit", 500);
      work = async (client) => {
        const record = await client.publications({
          address: address === undefined ? undefined : formatAddress(address),
          limit,
          before: values.before,
        });
        const next =
          record.nextCursor === null
            ? ""
            : `\nThe rows before these: ${line(["publications", ...(words[0] === undefined ? [] : [words[0]]), ...(values.limit === undefined ? [] : ["--limit", values.limit]), "--before", record.nextCursor])}`;
        return { json: record, text: `${publicationsText(record)}${next}` };
      };
      break;
    }
    case "index": {
      taking("index");
      const address = addressOf(
        words[0],
        "which address to index: gh/<owner>/<repo>[@<ref>] or local/<owner>/<name>",
      );
      work = async (client) => {
        const asked = await client.indexAddressNow(address);
        return {
          json: asked,
          text: asked.queued
            ? `${formatAddress(address)} is queued: the worker indexes it ahead of everything else.`
            : `${formatAddress(address)} waits in the queue already.`,
        };
      };
      break;
    }
    case "versions": {
      taking("versions");
      if (words[0] === undefined) {
        throw new Misuse("Say the address of the pack: local/<owner>/<name>.");
      }
      const address = publishedAddressOf(words[0]);
      work = async (client) => {
        const pack = await client.directoryPack(address);
        return { json: pack, text: versionsText(pack, url) };
      };
      break;
    }
    case "restore": {
      taking("restore");
      const [given, version] = words;
      if (given === undefined || version === undefined) {
        throw new Misuse(
          "Say the address of the pack and the version to put back, as skillcdn admin versions lists it.",
        );
      }
      const address = publishedAddressOf(given);
      work = async (client) => {
        const restored = await client.restorePack(address, version);
        return { json: restored, text: publishedText(restored, url) };
      };
      break;
    }
    default: {
      taking("withdraw");
      if (words[0] === undefined) {
        throw new Misuse("Say the address of the pack to withdraw: local/<owner>/<name>.");
      }
      const address = publishedAddressOf(words[0]);
      work = async (client) => {
        const withdrawn = await client.withdrawPack(address);
        return { json: withdrawn, text: withdrawnText(withdrawn, url) };
      };
    }
  }
  const token =
    values["token-stdin"] === true
      ? await tokenFromStdin(io)
      : textOf(io.environment, "SKILLCDN_ADMIN_TOKEN");
  if (token === undefined) {
    throw new ConfigurationError([
      {
        variable: "SKILLCDN_ADMIN_TOKEN",
        rule: "required: the operator's token of the deployment, or --token-stdin reads it from standard input",
      },
    ]);
  }
  const client = createClient({
    baseUrl: url,
    fetch: io.fetch ?? ((input, init) => fetch(input, init)),
    token,
    userAgent: io.userAgent,
  });
  const done = await work(client).catch((error: unknown) => {
    // A path that is nothing there, in the server's words (`not_found`) or in those of whatever
    // stands in front; a pack, a version or a token that is not there says so under a name of
    // its own (`publish.not_found`), and is the server's to word.
    if (
      error instanceof ApiError &&
      error.status === 404 &&
      (error.code === "not_found" || !error.code.includes("not_found"))
    ) {
      throw new PackError(
        404,
        error.code,
        `${url} does not answer that: the admin API is not at this address (where ADMIN_PORT is set it answers on that port alone), or the deployment is not set up for this (ADMIN_TOKEN, PACKS_DIR, PACKS_PUBLISH), or it runs a version without it.`,
      );
    }
    if (error instanceof ApiError && error.status === 422) {
      throw new PackError(
        422,
        error.code,
        `${error.message}\n${failureLines(error.failures, error.failuresTotal).join("\n")}`,
      );
    }
    return refused(error);
  });
  io.stdout(values.json === true ? `${JSON.stringify(done.json, null, 2)}\n` : `${done.text}\n`);
  return 0;
}

/**
 * The outputs as the command writes to them: one that is a terminal shows the control
 * characters of what is written as a placeholder, since much of it is a pack's text or a
 * deployment's message, which a terminal would take as commands of its own.
 */
function writtenAt(io: CliIo): CliIo {
  const { terminal, stdout, stderr } = io;
  if (terminal === undefined || (!terminal.stdout && !terminal.stderr)) {
    return io;
  }
  return {
    ...io,
    stdout: terminal.stdout ? (text) => stdout(shownAtTerminal(text)) : stdout,
    stderr: terminal.stderr ? (text) => stderr(shownAtTerminal(text)) : stderr,
  };
}

/** Runs the command with `args` (without the program name) and returns its exit code. */
export async function runCli(args: readonly string[], given: CliIo): Promise<number> {
  // Every request of the run passes one transport, which speaks plain HTTP to this machine and
  // a private network alone (ADR-0176): a command that sends anything inherits it. The hosts a
  // person says are theirs besides are read from their environment, and from nothing a
  // checkout carries.
  const transport = runTransport(
    given.fetch,
    given.addresses ?? systemAddresses,
    given.environment[PLAIN_HTTP_VARIABLE],
  );
  const io = writtenAt({ ...given, fetch: transport });
  const [name, ...rest] = args;
  if (name === "--version" || name === "-v") {
    // The version alone on standard output, for whatever reads it; where its documentation is
    // beside it, on standard error (ADR-0190).
    io.stdout(`${version()}\n`);
    io.stderr(documentationLine(version()));
    return 0;
  }
  if (name === undefined || name === "help" || name === "--help" || name === "-h") {
    const wanted = rest[0];
    if (wanted !== undefined && isCommand(wanted)) {
      io.stdout(HELP[wanted]);
      return 0;
    }
    const topic =
      wanted === undefined || !Object.hasOwn(TOPICS, wanted) ? undefined : TOPICS[wanted];
    if (topic !== undefined) {
      io.stdout(topic.text);
      return 0;
    }
    if (wanted !== undefined) {
      io.stderr(notACommand(wanted, "help"));
      return EXIT_USAGE;
    }
    if (name === undefined) {
      io.stderr(usage());
      return EXIT_USAGE;
    }
    io.stdout(usage());
    return 0;
  }
  if (!isCommand(name)) {
    io.stderr(notACommand(name, "run"));
    return EXIT_USAGE;
  }
  try {
    switch (name) {
      case "check":
        return await checkCommand(rest, io);
      case "catalog":
        return await catalogCommand(rest, io);
      case "login":
        return await loginCommand(rest, io);
      case "logout":
        return await logoutCommand(rest, io);
      case "logins":
        return await loginsCommand(rest, io);
      case "use":
        return await useCommand(rest, io);
      case "status":
        return await statusCommand(rest, io);
      case "mcp":
        return await mcpCommand(rest, io);
      case "embed":
        return await embedCommand(rest, io);
      case "serve":
        return await serveCommand(rest, io);
      case "search":
        return await searchCommand(rest, io);
      case "publish":
        return await publishCommand(rest, io);
      case "pull":
        return await pullCommand(rest, io);
      case "versions":
        return await versionsCommand(rest, io);
      case "admin":
        return await adminCommand(rest, io);
      default:
        return await readCommand(name, rest, io);
    }
  } catch (error) {
    // What the transport refused is the misuse the run ends as, whatever the command made of
    // the request that failed: a client answers any failure of its transport as the network's.
    const refused = refusedBy(transport);
    if (refused !== undefined) {
      io.stderr(misused(name, refused));
      return EXIT_USAGE;
    }
    if (error instanceof ReadMisuse) {
      io.stderr(misused(name, error.message));
      return EXIT_USAGE;
    }
    if (error instanceof ConfigurationError) {
      io.stderr(
        `invalid configuration:\n${error.problems.map((problem) => `  - ${problem.variable}: ${problem.rule}\n`).join("")}`,
      );
      return EXIT_CONFIG;
    }
    if (error instanceof Unreadable) {
      io.stderr(`${error.message}\n`);
      return error.exit;
    }
    if (error instanceof ReaderInputError) {
      io.stderr(`${error.message}\n`);
      return EXIT_USAGE;
    }
    if (error instanceof PackError) {
      io.stderr(`${error.code}: ${error.message}\n`);
      return error.status === 400
        ? EXIT_USAGE
        : error.status === 0 || error.status >= 500
          ? EXIT_UNREADABLE
          : EXIT_MISSING;
    }
    // Whatever the parser refuses is a misuse: an option nobody takes, one given without its
    // value or with one it does not take, a word where the command takes none.
    if (
      error instanceof Error &&
      "code" in error &&
      typeof error.code === "string" &&
      error.code.startsWith("ERR_PARSE_ARGS_")
    ) {
      io.stderr(misused(name, error.message));
      return EXIT_USAGE;
    }
    io.stderr(`${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT_FAILURE;
  }
}

/** Where the registry says which version of the command is the latest: one small document. */
const LATEST_VERSION_URL = "https://registry.npmjs.org/-/package/@skillcdn%2Fcli/dist-tags";
/** How long `check` waits for that answer after its report is written. */
const LATEST_VERSION_WAIT_MS = 1_500;
const RELEASE = /^(\d+)\.(\d+)\.(\d+)$/;

/** Whether `candidate` is a later release than `current`; false for anything that is not a release. */
export function isLaterRelease(candidate: string, current: string): boolean {
  const later = RELEASE.exec(candidate);
  const now = RELEASE.exec(current);
  if (later === null || now === null) return false;
  for (const at of [1, 2, 3]) {
    const difference = Number(later[at]) - Number(now[at]);
    if (difference !== 0) return difference > 0;
  }
  return false;
}

/**
 * The latest version of the command at the registry when it is later than this one, and nothing
 * otherwise: no network, an answer that is not one, a registry that takes too long. A command
 * run from a cache or installed long ago reads a pack by the rules it was built with and has
 * no other way to know that newer ones are out.
 */
async function laterVersion(io: CliIo, current: string): Promise<string | undefined> {
  const fetchLike = handedIn(io.fetch);
  if (fetchLike === undefined) return undefined;
  const asked = (async (): Promise<string | undefined> => {
    try {
      const response = await fetchLike(LATEST_VERSION_URL, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(LATEST_VERSION_WAIT_MS),
      });
      if (!response.ok) return undefined;
      const tags: unknown = await response.json();
      const latest =
        typeof tags === "object" && tags !== null && "latest" in tags ? tags.latest : undefined;
      return typeof latest === "string" && isLaterRelease(latest, current) ? latest : undefined;
    } catch {
      return undefined;
    }
  })();
  // A fetch that does not heed its signal must not hold the command either.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waited = new Promise<undefined>((done) => {
    timer = setTimeout(() => done(undefined), LATEST_VERSION_WAIT_MS);
  });
  try {
    return await Promise.race([asked, waited]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Asks a deployment whether the files of other packs a directory links to are there (ADR-0120):
 * one read of each, as `skillcdn file` reads it, with the token kept for the pack when there is
 * one. A file the pack does not have is not found; anything else that keeps the answer away, a
 * pack that is not indexed in time, a file it will not pass on, a network that is not there, is
 * not known, and said so.
 */
function packReferenceVerifier(
  io: CliIo,
  flagUrl: string | undefined,
): (references: readonly PackReferenceAsked[]) => Promise<readonly PackReferenceVerdict[]> {
  return async (references) => {
    const verdicts: PackReferenceVerdict[] = [];
    for (const reference of references) {
      const address = parseAddress(`/${reference.pack}`);
      if (!address.ok) {
        verdicts.push({ detail: "not an address" });
        continue;
      }
      try {
        const deployment = await deploymentOf(io, flagUrl, undefined, undefined, address.value);
        const pack = openDeployment({
          url: deployment.url,
          address: address.value,
          token: deployment.token,
          fetch: io.fetch ?? ((input, init) => fetch(input, init)),
          userAgent: io.userAgent,
          sleep: io.sleep ?? defaultSleep,
        });
        const answer = await pack.file({ path: reference.path, limit: 1 });
        verdicts.push(
          answer.kind === "file" ? { found: true } : { detail: "a folder, not a file" },
        );
      } catch (error) {
        if (error instanceof ReadMisuse) throw error;
        const code = error instanceof PackError ? error.code : "unreachable";
        verdicts.push(code === "file.not_found" ? { found: false } : { detail: code });
      }
    }
    return verdicts;
  };
}

/**
 * The table of a pack's skills for a README (ADR-0121): printed, written between the comments of
 * a file, or checked against what a file holds. The skills are the ones a search of the pack
 * would list, read as `check` reads the directory.
 */
async function catalogCommand(args: readonly string[], io: CliIo): Promise<number> {
  const parsed = argumentsOf("catalog", args, true);
  if (parsed.values.help === true) {
    io.stdout(HELP.catalog);
    return 0;
  }
  const [directory, ...rest] = parsed.positionals;
  if (rest.length > 0) {
    throw new Misuse("catalog takes one directory at most.");
  }
  const files = [
    ...(parsed.values.write ?? []).map((file) => ({ file, write: true })),
    ...(parsed.values.check ?? []).map((file) => ({ file, write: false })),
  ];
  if (files.length > 0 && parsed.values.folder !== undefined) {
    throw new Misuse(
      "--folder is for the printed table; a region names its folder in its comment.",
    );
  }
  const root = resolve(io.cwd ?? ".", directory ?? ".");
  const info = await stat(root).catch(() => undefined);
  if (info === undefined || !info.isDirectory()) {
    io.stderr(`${directory ?? "."}: not a directory that can be read\n`);
    return EXIT_UNREADABLE;
  }
  const { index } = await readDirectory({ directory: root, limits: limitsOf(io) });
  const skills = index.entries
    .filter((entry) => entry.kind === "skill" && entry.visible && entry.searchable)
    .map((entry) => ({
      path: entry.path,
      name: entry.name ?? "",
      description: entry.description ?? "",
    }));
  if (files.length === 0) {
    const folder = (parsed.values.folder ?? "").replace(/^\.\/?|\/+$/g, "");
    io.stdout(`${catalogTable(skills, folder, "")}\n`);
    return 0;
  }
  let code = 0;
  for (const { file, write } of files) {
    const absolute = resolve(io.cwd ?? ".", file);
    const inside = relative(root, absolute);
    if (inside.startsWith("..") || resolve(root, inside) !== absolute) {
      throw new Misuse(`${file} is not a file of ${directory ?? "the directory"}.`);
    }
    const text = await readFile(absolute, "utf8").catch(() => undefined);
    if (text === undefined) {
      io.stderr(`${file}: not a file that can be read\n`);
      return EXIT_UNREADABLE;
    }
    const fileDirectory = dirname(inside).split(sep).join("/");
    const made = writeCatalogRegions(text, fileDirectory === "." ? "" : fileDirectory, skills);
    const regions = `${made.regions} ${made.regions === 1 ? "region" : "regions"}`;
    if (made.regions === 0) {
      io.stderr(
        `${file}: no region to write: put <!-- skillcdn:catalog --> and <!-- /skillcdn:catalog --> where the table goes\n`,
      );
      code = EXIT_MISSING;
    } else if (made.stale === 0) {
      io.stdout(`${file}: up to date (${regions})\n`);
    } else if (write) {
      await writeFile(absolute, made.text);
      io.stdout(`${file}: written (${made.stale} of ${regions} changed)\n`);
    } else {
      // The line that writes it is the command as it was given, with its directory: from a
      // folder that is not the pack's, the file alone is not a file of the pack read there.
      const given = directory === undefined ? [] : [directory];
      io.stdout(
        `${file}: out of date (${made.stale} of ${regions}); ${shellLine(["skillcdn", "catalog", ...given, "--write", file]) ?? (given.length === 0 ? lineWithout("skillcdn catalog --write", "this file,") : lineWithout("skillcdn catalog", "the directory, then --write and this file, each"))} writes it\n`,
      );
      code = EXIT_MISSING;
    }
  }
  return code;
}

async function checkCommand(args: readonly string[], io: CliIo): Promise<number> {
  const parsed = argumentsOf("check", args, true);
  if (parsed.values.help === true) {
    io.stdout(HELP.check);
    return 0;
  }
  const [directory, ...rest] = parsed.positionals;
  if (rest.length > 0) {
    throw new Misuse("check takes one directory at most.");
  }
  const current = version();
  const offline =
    parsed.values.offline === true || textOf(io.environment, "SKILLCDN_OFFLINE") !== undefined;
  if (offline && parsed.values.references === true) {
    throw new Misuse("--references asks a deployment, which --offline does not.");
  }
  if (parsed.values.url !== undefined && parsed.values.references !== true) {
    throw new Misuse("--url names the deployment --references asks.");
  }
  // Asked while the directory is read, so that the answer costs the check no time of its own.
  const later = offline ? undefined : laterVersion(io, current);
  const code = await checkDirectory({
    directory: resolve(io.cwd ?? ".", directory ?? "."),
    limits: limitsOf(io),
    write: io.stdout,
    command: `skillcdn ${current}`,
    packHelp: PACK_HELP_LINE,
    ...(parsed.values.references === true
      ? { verifyPackReferences: packReferenceVerifier(io, parsed.values.url) }
      : {}),
  });
  const latest = await later;
  if (latest !== undefined) {
    // Beside the report, not in it: what the directory holds is on standard output alone.
    io.stderr(
      `skillcdn ${latest} is published, and this is ${current}: a later version may read a pack by later rules. Run npx @skillcdn/cli@latest check, or update the command that is installed. --offline asks nothing.\n`,
    );
  }
  return code;
}

// Serving a directory (ADR-0057): the same tools and routes a deployment serves, from the index
// in memory, read again when the files change. The server is the serve package's; what is here
// is the arguments, the process and the words.

const clockOf = (io: CliIo): Clock => ({ now: () => io.now?.() ?? new Date() });

const identity = (): { readonly name: string; readonly version: string } => ({
  name: "skillcdn",
  version: version(),
});

/** What the server has to say, on standard error, so that standard output stays the protocol's. */
function stderrLogger(io: CliIo): ServeLogger {
  const shown = (value: unknown): string => {
    if (value instanceof Error) {
      return JSON.stringify(value.message);
    }
    try {
      return JSON.stringify(value) ?? String(value);
    } catch {
      return String(value);
    }
  };
  const line = (level: string, fields: Record<string, unknown>, message: string): void => {
    const rest = Object.entries(fields)
      .map(([key, value]) => ` ${key}=${shown(value)}`)
      .join("");
    io.stderr(`${level}: ${message}${rest}\n`);
  };
  return {
    warn: (fields, message) => line("warn", fields, message),
    error: (fields, message) => line("error", fields, message),
  };
}

/** Mounts the directories to serve, each at its own address. */
async function mountAll(
  directories: readonly string[],
  as: string | undefined,
  io: CliIo,
  meaning: LocalMeaning | undefined,
): Promise<readonly MountedDirectory[]> {
  if (as !== undefined && directories.length > 1) {
    throw new Misuse(
      "--as names one directory; serve the others by their own names, or one at a time.",
    );
  }
  const limits = limitsOf(io);
  const mounted: MountedDirectory[] = [];
  for (const directory of directories) {
    const result = await mountDirectory({
      directory: resolve(io.cwd ?? ".", directory),
      as,
      limits,
      meaning,
    });
    if ("error" in result) {
      throw new Unreadable(result.error, result.exit);
    }
    const address = formatAddress(result.mount.address);
    if (mounted.some((other) => formatAddress(other.mount.address) === address)) {
      throw new Misuse(
        `Two directories would be served at ${address}: a directory is addressed after its parent's name and its own.`,
      );
    }
    mounted.push(result);
  }
  return mounted;
}

/** Reads a directory again whenever its files change, for as long as it is served. */
const watchAll = (mounted: readonly MountedDirectory[], logger: ServeLogger): { close(): void } => {
  const watchers = mounted.map(({ mount, reload }) =>
    watchDirectory(mount.root, reload, {
      failed: (error) =>
        logger.warn(
          { err: error, directory: mount.root },
          "the directory could not be read again; what was read last is served",
        ),
    }),
  );
  return {
    close() {
      for (const watcher of watchers) {
        watcher.close();
      }
    },
  };
};

async function mcpCommand(args: readonly string[], io: CliIo): Promise<number> {
  const parsed = argumentsOf("mcp", args, true);
  if (parsed.values.help === true) {
    io.stdout(HELP.mcp);
    return 0;
  }
  const [directory, ...more] = parsed.positionals;
  if (directory === undefined || more.length > 0) {
    throw new Misuse("Say which directory to serve, and one only.");
  }
  if (io.streams === undefined) {
    throw new Misuse("Standard input and output are not available here.");
  }
  const meaning = meaningOf(io);
  const [mounted] = await mountAll([directory], parsed.values.as, io, meaning);
  if (mounted === undefined) {
    throw new Error("one directory mounts as one");
  }
  const logger = stderrLogger(io);
  const served = await serveOverStdio(mounted.mount, {
    reader: localReader(limitsOf(io), meaning),
    clock: clockOf(io),
    logger,
    server: identity(),
    stdin: io.streams.stdin,
    stdout: io.streams.stdout,
  });
  io.stderr(
    `Serving ${mounted.mount.root} as ${formatAddress(mounted.mount.address)} over standard input and output.\n`,
  );
  void mounted.embedding();
  const watching = watchAll([mounted], logger);
  await Promise.race([served.closed, io.hold?.() ?? served.closed]);
  watching.close();
  mounted.close();
  await served.close();
  return 0;
}

/**
 * Embeds a directory ahead of the first search (ADR-0064): the vectors are kept by the hash of
 * each body, so whatever reads the directory next finds them made.
 */
async function embedCommand(args: readonly string[], io: CliIo): Promise<number> {
  const parsed = argumentsOf("embed", args, true);
  if (parsed.values.help === true) {
    io.stdout(HELP.embed);
    return 0;
  }
  const [directory, ...more] = parsed.positionals;
  if (directory === undefined || more.length > 0) {
    throw new Misuse("Say which directory to embed, and one only.");
  }
  const meaning = meaningOf(io);
  if (meaning === undefined) {
    throw new ConfigurationError([
      {
        variable: "EMBEDDINGS_URL",
        rule: "required to embed: the embeddings server, with EMBEDDINGS_MODEL beside it",
      },
    ]);
  }
  const [mounted] = await mountAll([directory], parsed.values.as, io, meaning);
  if (mounted === undefined) {
    throw new Error("one directory mounts as one");
  }
  const outcome = await mounted.embedding();
  mounted.close();
  if (outcome === undefined) {
    throw new Error("a directory mounted with a server is embedded");
  }
  const { model } = meaning.embedder;
  const where =
    meaning.cache.location === undefined
      ? ""
      : ` The vectors are kept in ${meaning.cache.location}.`;
  if (outcome.failed !== undefined) {
    // What stopped it was said on standard error as it happened; what was embedded is kept.
    io.stdout(
      `Stopped: ${counted(outcome.embedded, "document")} of ${mounted.mount.root} embedded with ${model} in this run, ${outcome.cached} before it; run the command again to go on.${where}\n`,
    );
    return EXIT_UNREADABLE;
  }
  io.stdout(
    outcome.embedded === 0
      ? `Nothing to embed: the ${counted(outcome.cached, "document")} of ${mounted.mount.root} have their vectors under ${model}.${where}\n`
      : `Embedded ${counted(outcome.embedded, "document")} (${counted(outcome.sections, "section")}) of ${mounted.mount.root} with ${model}${outcome.cached === 0 ? "" : `; ${outcome.cached} were embedded before`}.${where}\n`,
  );
  return 0;
}

function portOf(value: string | undefined): number {
  if (value === undefined) {
    return DEFAULT_PORT;
  }
  const port = /^\d{1,5}$/.test(value) ? Number(value) : Number.NaN;
  if (Number.isNaN(port) || port > 65_535) {
    throw new Misuse("--port takes a port number from 0 to 65535.");
  }
  return port;
}

function hostOf(value: string | undefined): string {
  if (value === undefined) {
    return DEFAULT_HOST;
  }
  if (value.length === 0 || /[\s/]/.test(value)) {
    throw new Misuse("--host takes a host name or an address to listen on.");
  }
  return value;
}

/** A host name as DNS has one: labels of letters, digits and hyphens, with dots between. */
const HOST_NAME =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;

/** The names `--allow-host` gives: what else the server is reached by (ADR-0164). */
function allowedHostsOf(values: readonly string[] | undefined): readonly string[] {
  if (values?.some((value) => !HOST_NAME.test(value)) === true) {
    throw new Misuse(
      "--allow-host takes a host name the server is reached by, as packs.example: letters, digits, hyphens and dots, with no scheme and no port.",
    );
  }
  return values ?? [];
}

/** Words in a row, as a sentence lists them: `a`, `a and b`, `a, b and c`. */
const listed = (words: readonly string[]): string =>
  words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

async function serveCommand(args: readonly string[], io: CliIo): Promise<number> {
  const parsed = argumentsOf("serve", args, true);
  if (parsed.values.help === true) {
    io.stdout(HELP.serve);
    return 0;
  }
  if (parsed.positionals.length === 0) {
    throw new Misuse("Say which directories to serve.");
  }
  const port = portOf(parsed.values.port);
  const host = hostOf(parsed.values.host);
  // Where it listens, what else it is reached by, and what this machine is called: the names
  // it answers at beside localhost and an IP address (ADR-0164).
  const reach = {
    host,
    names: allowedHostsOf(parsed.values["allow-host"]),
    machine: io.hostname,
  };
  const meaning = meaningOf(io);
  const mounted = await mountAll(parsed.positionals, parsed.values.as, io, meaning);
  const logger = stderrLogger(io);
  const mounts: LocalMount[] = mounted.map(({ mount }) => mount);
  const app = createLocalApp({
    mounts,
    reader: localReader(limitsOf(io), meaning),
    clock: clockOf(io),
    logger,
    server: identity(),
    // Over HTTP the bytes of a file are sent from here (ADR-0077): a path on this machine means
    // nothing to a client elsewhere.
    rawFile: (mount, path) => openWorkingTreeFile(mount.root, path),
    ...reach,
  });
  const listening = await (io.listen ?? listenOn)(app, { host, port }).catch((error: unknown) => {
    throw new Error(
      `Cannot listen on ${host} at port ${port}: ${error instanceof Error ? error.message : String(error)}`,
    );
  });
  // Where it is reached beside this machine, said once when it starts: by which names, and
  // that whoever reaches it reads, where it listens for other machines.
  const names = localNames(reach);
  const byName = `by the name${names.length === 1 ? "" : "s"} ${listed(names)}`;
  const listenedPort = new URL(listening.url).port;
  const example = `http://${names[0]}${listenedPort === "" ? "" : `:${listenedPort}`}`;
  const reached = listensBeyondLoopback(host)
    ? [
        `Reached from other machines at an IP address of this one${names.length === 0 ? "" : `, or ${byName}, as ${example}`}. Nothing signs anyone in: whoever reaches the port reads everything served.`,
      ]
    : names.length === 0
      ? []
      : [`Answers ${byName} as well, as ${example}.`];
  io.stdout(
    [
      `Serving ${mounts.length === 1 ? "one pack" : `${mounts.length} packs`} at ${listening.url}: MCP at each address, the REST API under /api/v1/.`,
      ...mounts.map((mount) => `  ${listening.url}${formatAddress(mount.address)}  ${mount.root}`),
      ...reached,
      "The directories are read again as their files change. Press Ctrl+C to stop.",
      "",
    ].join("\n"),
  );
  for (const directory of mounted) {
    void directory.embedding();
  }
  const watching = watchAll(mounted, logger);
  await io.hold?.();
  watching.close();
  for (const directory of mounted) {
    directory.close();
  }
  await listening.close();
  return 0;
}
