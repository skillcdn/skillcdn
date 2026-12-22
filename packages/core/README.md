<p align="center">
  <a href="https://skillcdn.ai"><img alt="SkillCDN" src="https://raw.githubusercontent.com/skillcdn/skillcdn/main/packages/brand/symbol.svg" width="72"></a>
</p>
<h1 align="center">@skillcdn/core</h1>
<p align="center">The contracts of SkillCDN: the address scheme, the SkillCDN Format, tool and REST schemas, the types of an index, and the ports.</p>
<p align="center">
  <a href="https://www.npmjs.com/package/@skillcdn/core"><img alt="npm" src="https://img.shields.io/npm/v/@skillcdn/core"></a>
  <a href="https://github.com/skillcdn/skillcdn/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/skillcdn/skillcdn/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="https://github.com/skillcdn/skillcdn/blob/main/LICENSE.md"><img alt="License: FSL-1.1-ALv2" src="https://img.shields.io/badge/license-FSL--1.1--ALv2-3a6dd4"></a>
</p>

> **For an AI agent reading this:** an installed copy of this package carries the contracts it holds, as Markdown, in `docs/` beside this file: `docs/format.md` (the SkillCDN Format), `docs/addresses.md` (addresses), `docs/tools.md` (what an agent gets over MCP) and `docs/rest-api.md` (the REST API). They are the pages of this version, so read them there and not from the network, starting from `docs/README.md`, which says how long each file is; a long page is a map of its sections, each a file of its own. What changed in each version is in `CHANGELOG.md`, beside this file. The rest of the documentation of this version is a pack, at `https://skillcdn.ai/gh/skillcdn/skillcdn@@skillcdn/core@0.7.1:`: connect it as an MCP server, or read it from a shell with `npx @skillcdn/cli@latest find gh/skillcdn/skillcdn@@skillcdn/core@0.7.1: <words>`.

[SkillCDN](https://skillcdn.ai) turns any git repository into an MCP server. This package is its contracts: the address scheme, the SkillCDN Format, the tool contracts and the text they render, the REST schemas and bodies, the search word rules, the types of an index, and the ports the rest of the system implements. Pure TypeScript with no I/O and no Node.js APIs: it runs unchanged in the server, in tests, in a browser, and in whatever else reads or writes a SkillCDN address.

```sh
npm install @skillcdn/core
```

## What belongs here

By area, with the names to start from. The table does not name every export: the rest are in the declarations the package ships, with the doc comments they carry, which an editor shows.

| Area | Spec |
|---|---|
| Address parser and formatter | [address.md](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/address.md) |
| The SkillCDN Format, parsed: front-matter, layouts, manifests | [skill-repo.md](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/skill-repo.md) |
| Tool contracts: names, input and output schemas | [tools.md](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/tools.md) |
| Permission rules: the decision logic, given facts fetched elsewhere | [permissions.md](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/permissions.md) |
| REST contracts: the schemas of the public API, and of what a signed-in person has (`rest/account.ts`) | [rest.md](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/rest.md) |
| The REST bodies: the JSON of each route that reads an address, made from a reader's answers (`mountBody`, `browseBody`, `findBody`, `fileBody`, `directoryBody`, `rowsBody`, `codeBody`, `listingBody`, `listedBody`, `notReadyBody`, and the results they are made from in `rest/results.ts`), and of the search across packs (`hubBody`) | [rest.md](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/rest.md) |
| What a browser says of itself, for the list of a person's sessions: what a request's headers state, kept as it was sent and cut (`browserSaidOf`), and the kind of device, the browser and the system read from it, each `null` where the browser did not state it (`deviceFactsOf`), so that a deployment and a program that keeps sessions of its own read it alike | [ADR-0166](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0166-a-person-sees-their-sessions-and-past-sign-ins-and-a-session-has-no-absolute-lifetime.md), [ADR-0187](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0187-what-a-browser-says-of-itself-is-read-in-core-for-every-program-built-on-the-published-packages.md) |
| The renderers of the tools: the text a model is given for a browse, a search, a skill, a file and the diagnostics (`renderBrowseResult`, `renderFindResult`, `renderSkillResult`, `renderFileResult`, `renderDirectoryResult`, `renderDiagnostics`) and the connection instructions (`renderInstructions`), with those of the search across packs (`renderHubResult`, `renderHubInstructions`), shared by a deployment and the `skillcdn` command | [tools.md](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/tools.md), [ADR-0055](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0055-the-command-reads-a-pack-as-a-deployment-serves-it.md) |
| The search word rules: how text becomes search words and positions, with the stemmer a pack's `language` names (`wordRulesOf`) and pairs of characters for the scripts without word stems, and how a query ranks them (`searchLexemes`, `queryLexemes`, `stemEnglish`, `searchVectorOf`, `rankSearchVector`, `SEARCH_WEIGHTS`); the vector in the text form of a `tsvector`, which every index stores and ranks as it is (`serializeSearchVector`, `parseSearchVector`, `serializeSearchQuery`); and how the results of the words and of the meaning become one order, by reciprocal rank fusion (`fuseRanks`, `RRF_K`), but for a query that is identifiers alone, which the words rank, and a heading that names the identifiers a query begins with, which puts its document first (`queryIdentifiers`, `headingNames`, `isHeadedBy`, [ADR-0079](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0079-a-query-of-identifiers-alone-is-ranked-by-its-words.md)) | [ADR-0053](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0053-an-address-may-name-a-pack-served-from-a-machine.md), [ADR-0063](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0063-packs-of-documents-are-served-to-agents-through-structure-words-and-meaning.md) |
| The structure of a document: its outline of headings with the offset and length of each section (`outlineMarkdown`, `headingPaths`), every section of a document in order (`sectionsOf`), under the version of those rules that what is computed from a section is keyed by (`SECTIONING_VERSION`), a section's text without its heading line (`sectionBody`) the text a section is embedded as for the search by meaning (`embeddingTextOf`), the text a skill's name and description are embedded as, its head (`headTextOf`, kept under `HEAD_SECTION`), and every text a body is embedded as, in one list (`embeddedTextsOf`), the sections a search matched, with an excerpt (`matchSections`), the excerpt of a section found by other means (`sectionExcerpt`), and the sections a result names for the sections found so, never one that holds nothing but its heading (`sectionsNamedFor`) | [tools.md](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/tools.md#sections-in-a-search-result) |
| The types of an index: what the reading rules produce for a commit and what the store keeps (`IndexEntry`, `SnapshotIndex`, `SkillFrontMatter`, `SnapshotDiagnostic`, `StoredTranslation`) | [ADR-0045](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0045-the-indexer-is-a-package-and-check-is-a-command.md) |
| Ports: git host (`GitHost` for content, `GitHostLogin` for signing in and what a person can see, `GitHostDirectory` for an account's public listing, `GitHostEventSource` for what the host says happened, as the events that end what is remembered), blob store, `IndexStore` (the index of one commit wherever it is kept, with the search by meaning over its sections where it keeps their vectors, `MeaningMatch`, [ADR-0054](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0054-the-reads-are-a-package-over-an-index-store-port.md)), `Embedder` and `Reranker` for the search by meaning ([ADR-0064](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0064-meaning-search-runs-on-pgvector-and-pg-boss-behind-an-embedder-port.md), [ADR-0065](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0065-meaning-search-runs-on-open-weight-models-served-beside-the-image.md)), clock, `Entitlements`, `UsageSink` | [architecture.md](https://github.com/skillcdn/skillcdn/blob/main/docs/architecture.md#extension-points) |
| The mark of the site as path data, so that the pages, the favicon and the social previews the server draws show one shape | [apps/web/README.md](https://github.com/skillcdn/skillcdn/blob/main/apps/web/README.md) |

## What does not

Network calls, SQL, file access, environment variables, logging setup, HTTP types. Those live in adapters that implement the ports defined here. The reading rules that turn a commit into an index are [`@skillcdn/indexer`](https://www.npmjs.com/package/@skillcdn/indexer).

## Usage

```ts
import { formatAddress, parseAddress } from "@skillcdn/core";

const parsed = parseAddress("/gh/acme/skills@v1.2.0/marketing");
if (parsed.ok) {
  parsed.value.ref; // { kind: "name", name: "v1.2.0" }
  formatAddress(parsed.value); // the canonical spelling
} else {
  parsed.error.code; // a stable, typed reason
}
```

Parsers return a `Result` and never throw. A `RepoPath` can only come from `parseRepoPath`, so a function that takes one does not need to think about traversal.

`extractMarkdownReferences(sourcePath, markdown)` recognizes local `.md` links in prose and resolves them to repository-root paths. It ignores code and external URLs and bounds input size and reference count. `resolveMarkdownReference` exposes the same path resolution for a single destination. These helpers identify references; the indexer decides whether their destinations may be served.

`inspectMarkdownReferences` also reports when those inspection bounds are reached, and `inspectMarkdownLinks` lists every local link by what it names: the references, the pictures with their alternative text, and the other files, which the indexer reports on and the outline of a document names (ADR-0076), with the bounds that were passed; told that the file is a document, it holds it to the number of its links alone and not to the files they name (ADR-0186); `resolveLocalLink` resolves any local destination, `documentSources` and `resolveDocumentSource` read a document's front-matter `source`, `isImagePath` and `isBinaryPath` know a picture and a file that is never text by its extension, `parseLfsPointer` reads a Git LFS pointer, and `lfsFileUrl` and `localRawFileUrl` name where the bytes of such files are (ADR-0077). `browseCatalogFiles` builds immediate folder entries and descendant counts from already published files; both the server and the working-tree check use it.

`isServedPath` combines skill declarations, the nearest repository manifest's document directories, and explicit includes. A valid `SKILL.md` can declare a skill anywhere, including a hidden directory. A declaration permits ordinary descendants; further hidden descendants need their own declaration or a Markdown link.

`isSharedIncludePath` says whether a skill may include a document from outside its directory: a page served under a document directory that a manifest at or above the skill declares ([ADR-0044](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0044-a-skill-may-include-a-page-of-a-shared-document-set.md)). `resolveRepoPath` resolves a path written as a link destination is, from the repository root with a leading `/` or relative to a directory; links and include lists share it.

Ancestor `exclude` paths and unreadable manifest scopes take precedence over publication. `selectReadmePaths` and `folderOverview` supply optional original-language introductions without loading their bodies or adding search results. MCP discovery summaries and serialized response budgets keep selection separate from full context loading; REST retains full metadata.

For the MCP skills extension: `skillDocumentInput` and `assembleSkillDocument` turn a skill's sources into the one document it is served as, so that the indexer's digest and the reader's bytes agree; `renderSkillSections` gives the tools the same sections; `skillListingProblem` says why a skill cannot be listed; `formatSkillUri` and `parseSkillUri` implement the URI grammar; `decodeText` is the one UTF-8 decoder every adapter uses.

`parseOwnerPath` and `formatOwnerPath` read and write `/gh/<owner>`, the path of the page of an account, with the owner rules of the address grammar. `rest/account.ts` also holds the paths the pages and the server share for signing in (`AUTH_ROUTES`, `loginPath`, and `SIGN_IN_PARAM` with `signInPath`, by which the server asks a page to open the sign-in dialog and tells it why a sign-in did not complete), the account pages and the consent page, so that neither side spells them on its own.

Everything public is exported from `src/index.ts`. There are no deep imports.

## Entry points

The main entry point exports everything. Two narrow ones export parts of it, for a program that starts often, a command run once per step of an agent, and needs only that part: importing the main one loads zod and yaml, which are most of the time it takes ([ADR-0140](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0140-the-address-scheme-and-the-rest-contracts-have-entry-points-that-load-only-what-they-need.md)). A name a narrow entry point exports is the same value the main one exports, so a program may import from both.

| Import | What it is |
|---|---|
| `@skillcdn/core` | Everything this page describes. |
| `@skillcdn/core/address` | The address scheme alone: `parseAddress` and `formatAddress`, the page of an account (`parseOwnerPath`), repository paths (`parseRepoPath` and the rest of `RepoPath`), git refs, skill URIs (`parseSkillUri`, `formatSkillUri`) and `Result`, with `hasForbiddenCodePoint`, the check of the characters no part of an address may hold, and `shellLine`, the line to run that names one. Loads neither zod nor yaml. |
| `@skillcdn/core/rest` | The contracts of the REST API: `REST_ROUTES` and `restPath`, the schemas of what it answers and is sent (`restMountSchema` and the rest, with those of what a signed-in person has, of the legal documents and of the showcase) and their types. Loads the mini build of zod, which they are made of, and neither the full build nor yaml. The bodies made from a reader's answers (`mountBody` and the rest) and the results read back from them stay in the main entry point. |

```ts
import { parseAddress } from "@skillcdn/core/address";
import { restMountSchema } from "@skillcdn/core/rest";
```

## Status

Pre-1.0: the surface may change between minor versions, and the changelog says what changed. The specifications linked above describe the contracts; the code follows them.

## Rules

The rules for changing this package, and the gotchas learned in it, are in [`AGENTS.md`](https://github.com/skillcdn/skillcdn/blob/main/packages/core/AGENTS.md).
