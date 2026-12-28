<p align="center">
  <a href="https://skillcdn.ai"><img alt="SkillCDN" src="https://raw.githubusercontent.com/skillcdn/skillcdn/main/packages/brand/symbol.svg" width="72"></a>
</p>
<h1 align="center">@skillcdn/indexer</h1>
<p align="center">The reading rules of SkillCDN: a commit or a working tree read into an index, and what an agent would get from it.</p>
<p align="center">
  <a href="https://www.npmjs.com/package/@skillcdn/indexer"><img alt="npm" src="https://img.shields.io/npm/v/@skillcdn/indexer"></a>
  <a href="https://github.com/skillcdn/skillcdn/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/skillcdn/skillcdn/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="https://github.com/skillcdn/skillcdn/blob/main/LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-3a6dd4"></a>
</p>

> **For an AI agent reading this:** an installed copy of this package carries the reading rules it implements, as Markdown, in `docs/` beside this file: `docs/format.md` (the SkillCDN Format).
> It is the page of this version, so read it there and not from the network, starting from `docs/README.md`, which says how long each file is; a long page is a map of its sections, each a file of its own.
> What changed in each version is in `CHANGELOG.md`, beside this file.
> The rest of the documentation of this version is a pack, at `https://skillcdn.ai/gh/skillcdn/skillcdn@@skillcdn/indexer@0.8.0:`: connect it as an MCP server, or read it from a shell with `npx @skillcdn/cli@latest find gh/skillcdn/skillcdn@@skillcdn/indexer@0.8.0: <words>`.

The reading rules of [SkillCDN](https://skillcdn.ai) as code: how a commit becomes an index, and what an agent gets from it.
The server indexes every commit with this package, and the `skillcdn check` command ([`@skillcdn/cli`](https://www.npmjs.com/package/@skillcdn/cli)) reads a working tree with the same code, so a repository that passes `check` is served as `check` showed it ([ADR-0045](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/packages.md)).

Node.js only: it hashes bytes, for `checkDirectory` reads a directory, and for a pack's archive reads and writes one.
No network, no database, no environment of its own: the git host, the blob store and the limits are passed in.
Nothing from a repository is executed, and symbolic links are never followed.

## Usage

```ts
import { checkDirectory, INDEX_LIMIT_DEFAULTS, reviewDirectory } from "@skillcdn/indexer";

// A checkout of a pack: here the reference pack, `git clone https://github.com/skillcdn/skills`.
const directory = "./skills";

// The report `skillcdn check` prints, and its exit code: 0 for a pack without index
// diagnostics, 1 with some or for a directory that holds no pack, 2 when it cannot be read.
const exit = await checkDirectory({
  directory,
  limits: INDEX_LIMIT_DEFAULTS,
  write: (text) => process.stdout.write(text),
});

// The same read as data, for a program that answers with it.
const review = await reviewDirectory({ directory, limits: INDEX_LIMIT_DEFAULTS });
if (review !== undefined) {
  console.log(`${review.skills} skills and ${review.documents} documents; a pack: ${review.pack}`);
  for (const { path, code, message } of review.diagnostics) {
    console.log(`${path} (${code}): ${message}`);
  }
}
process.exitCode = exit;
```

`readDirectory` gives the index itself with its bodies, for [`@skillcdn/reader`](https://www.npmjs.com/package/@skillcdn/reader) to answer reads from; its README has that example.

## What it exports

The entry points, and what each is for.
The table names what you start from, not every export: the constants, helpers and types beside them are in the declarations the package ships, with the doc comments they carry, which an editor shows.

| Export | What it does |
|---|---|
| `buildSnapshotIndex(options)` | Reads one commit through the reading side of the git-host port into a `SnapshotIndex`. |
| `INDEX_VERSION`, `MIN_SERVABLE_INDEX_VERSION` | The version of the reading rules. A commit indexed under an older one is rebuilt when it is next asked for. It is bumped whenever a change would make the index of a commit come out differently. The second is the oldest version whose index a deployment still serves while the commit is rebuilt. |
| `checkDirectory(options)` | Reads a working tree as `buildSnapshotIndex` reads a commit, through an in-memory git host, and writes the report of what an agent would get, headed by `INDEX_VERSION`, the documents with how many sections each has among it. Returns the exit code: `0` for a pack without index diagnostics, `1` with some, or for a directory that holds no pack, `2` when the directory cannot be read ([ADR-0020](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/format.md)). |
| `reviewDirectory(options)` | The same read as `checkDirectory`, as data and without a report: the diagnostics that fail a check, the notes and the front-matter warnings, each in the words the report prints, and whether the directory holds a manifest, skills or documents, and so a pack (`pack`, the one judgement a check and a publish make, [ADR-0174](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/format.md)). `undefined` when the directory cannot be read. What a deployment answers a published pack with ([ADR-0173](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/installation.md)). |
| `readDirectory(options)`, `readWorkingTree(root, limits)` | A directory read as a commit: the index, its bodies as a blob store in memory, and `readBlob` for the bytes of a file by its hash; and the files of a working tree as tree entries. The files the reading rules read as text are read with the tree and hashed as git hashes them; every other file, a picture or an original, is listed with a stand-in hash from its path, size and modification time, with `bytes` left out, and read from disk through `read` when something asks for its bytes ([ADR-0077](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/serving.md)); `bytesOf(file)` reads either. `WORKING_TREE_COMMIT` is the commit a working tree stands in for. |
| `openWorkingTreeFile(root, path)` | A file of a working tree opened for its bytes to be streamed as they are: a regular file under the root, reached through no symbolic link, with its size and a `body` stream; `undefined` for anything else. What the `raw` route of a server of a directory sends. |
| `listPackedFiles(directory)`, `packFiles(files)`, `packTar(files)` | A pack as one tar archive, written as it is read: the files of a directory that a reader of it reads, so without `.git`, `node_modules`, symbolic links and anything that is not a regular file, as plain ustar with a pax extended header where a path or a size needs one. `packTar` writes any files that give their bytes, and rejects with `TarFileChangedError` when one gives other bytes than it was announced with. |
| `unpackTar(options)` | Reads a tar archive, plain or compressed with gzip, into a directory of the caller's: ustar, pax extended headers and the GNU long name, regular files and directories only, written as plain ones with the file times the archive gives. An archive is untrusted: a link, a device, a FIFO or a sparse file, a path that leaves the directory or is none of a repository, two paths that differ only in case, a name not every file system holds, and a size over the `TarLimits` refuse the whole archive, and the refusal names what failed entry by entry; `.git` and `node_modules` entries are left out and named. The answer lists every file with its size and SHA-256, computed while it is received. Nothing is held in memory beyond a buffer and the names. |
| `INDEX_LIMIT_DEFAULTS`, `INDEX_LIMIT_VARIABLES`, `readIndexLimits(environment)` | The limits on the work one repository may cause, their defaults, and the `INDEX_*` variables they are read from, each with the range it allows. `readIndexLimits` takes any record of strings and names the variable and the rule when one cannot be read, never the value. |
| `gitBlobHash(bytes)`, `sha256Hex(bytes)` | The hash git gives a file with this content, and the digest the MCP skills extension declares for served bytes. |

One export needs more than its row:

- `buildSnapshotIndex(options)`: Reads one commit through the reading side of the git-host port into a `SnapshotIndex`:
  the served set, the search vector of every searchable entry, built with the word rules of the language the nearest manifest declares and kept as it is by every store (ADR-0063), with the headings of a document weighed above its body,
  every skill with its digest, the license, and the diagnostics for the author, a dead local link, a picture without words, a picture or an original that is not there and a skill's reference to a file that is not text among them (ADR-0076).
  The bodies the store lacks are fetched in one archive before the rounds only when the archive is not much larger than what is needed, so that a pack full of originals is read file by file (ADR-0077).
  Partial under the limits, never failing because of them.
  It gives the process back every `TEXT_PER_TURN` characters of text it reads, at the next turn of the event loop unless `pause` is passed, and checks its `signal` after each pause, so that a server that indexes in the process that answers its requests goes on answering them ([ADR-0106](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/indexing.md)).

The types of an index (`IndexEntry`, `SnapshotIndex`, `SkillFrontMatter`, `SnapshotDiagnostic`, `StoredTranslation`) are defined in [`@skillcdn/core`](https://www.npmjs.com/package/@skillcdn/core), which the database package shares with this one.

## Tests

`build-index.test.ts` verifies publication through skill declarations, document directories and bounded local Markdown links, including hidden paths and manifest boundaries kept when reads or limits fail; linked reference files are readable without becoming search results.
`check.test.ts` covers what a working tree has and a git tree does not: hidden skill roots, `.git`, `node_modules` and symbolic links.
`limits.test.ts` covers the variables.
`tar.test.ts` covers the archive: what the writer writes and the tar of the machine writes read back, and every archive that is no pack's refused by name, cut short and damaged ones included.

## Status

Beta: what this package exports may change in a minor, and the changelog entry that says so begins with `Breaking:`.
What SkillCDN keeps from one release to the next is the contracts, not the exports ([what a release keeps](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/stability.md)).
The SkillCDN Format, which it implements, is specified in [skill-repo.md](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/skill-repo.md).

## Rules

The rules for changing this package, and the gotchas learned in it, are in [`AGENTS.md`](https://github.com/skillcdn/skillcdn/blob/main/packages/indexer/AGENTS.md).
