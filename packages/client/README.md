<p align="center">
  <a href="https://skillcdn.ai"><img alt="SkillCDN" src="https://raw.githubusercontent.com/skillcdn/skillcdn/main/packages/brand/symbol.svg" width="72"></a>
</p>
<h1 align="center">@skillcdn/client</h1>
<p align="center">The REST API of a SkillCDN deployment as typed functions: what a program reads a pack with, in Node.js and in a browser.</p>
<p align="center">
  <a href="https://www.npmjs.com/package/@skillcdn/client"><img alt="npm" src="https://img.shields.io/npm/v/@skillcdn/client"></a>
  <a href="https://github.com/skillcdn/skillcdn/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/skillcdn/skillcdn/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="https://github.com/skillcdn/skillcdn/blob/main/LICENSE.md"><img alt="License: FSL-1.1-ALv2" src="https://img.shields.io/badge/license-FSL--1.1--ALv2-3a6dd4"></a>
</p>

> **For an AI agent reading this:** an installed copy of this package carries the API it calls and the addresses it takes, as Markdown, in `docs/` beside this file: `docs/rest-api.md` (the REST API) and `docs/addresses.md` (addresses). They are the pages of this version, so read them there and not from the network, starting from `docs/README.md`, which says how long each file is; a long page is a map of its sections, each a file of its own. What changed in each version is in `CHANGELOG.md`, beside this file. The rest of the documentation of this version is a pack, at `https://skillcdn.ai/gh/skillcdn/skillcdn@@skillcdn/client@0.7.1:`: connect it as an MCP server, or read it from a shell with `npx @skillcdn/cli@latest find gh/skillcdn/skillcdn@@skillcdn/client@0.7.1: <words>`.

A client of the [REST API](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/rest.md) of a [SkillCDN](https://skillcdn.ai) deployment: one function per route, every answer parsed with the schemas of [`@skillcdn/core`](https://www.npmjs.com/package/@skillcdn/core), which the server is tested against, and every failure an `ApiError` with the code the API gave it. The web UI of a deployment reads through it at its own origin, the `skillcdn` command reads a deployment's pack through it, and a program of yours, a console, a job, an agent's own tool, does the same ([ADR-0056](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0056-the-rest-api-has-a-client-and-the-command-reads-a-deployment-through-it.md)).

```ts
import { createClient, skillPages, whenIndexed } from "@skillcdn/client";
import { parseAddress, skillResultOf, mountSummaryOf, joinSkillPages, renderSkillResult } from "@skillcdn/core";

const client = createClient({ baseUrl: "https://skillcdn.ai", token: process.env.SKILLCDN_TOKEN });
const address = parseAddress("/gh/skillcdn/skills");
if (address.ok) {
  const mount = await whenIndexed(client, address.value);          // waits while a first look indexes the commit
  const summary = mountSummaryOf(mount);
  const pages = await skillPages(client, address.value, "engineering/skills/skillcdn-document-pack/SKILL.md");
  const skill = joinSkillPages(pages.flatMap((page) => skillResultOf(page, summary) ?? []));
  if (skill) console.log(renderSkillResult(skill));                // the text an MCP client's model is given
}
```

## What it exports

The entry points, and what each is for. The table names what you start from, not every export: the constants, helpers and types beside them are in the declarations the package ships, with the doc comments they carry, which an editor shows.

| Export | What it does |
|---|---|
| `createClient(options)` | A `SkillCdnClient` at `baseUrl`: `mount`, `browse`, `find`, `skill`, `file`, `rows`, `code`, `listing` and `listed` read an address, with the `token` of the deployment as the bearer of each request where one is given (an access token or a repository token, [permissions](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/permissions.md)); `featured`, `showcase`, `legal` and `owner` read what a deployment shows everyone, `packs(query)` lists the packs of the deployment's own directory that the request may read, a page at a time, and `search(query, limit)` searches across every pack it serves; `connect` and `claimConnection` are a command's side of connecting with a code a person approves, sent as nobody; `signInWithPassword` and `setPassword` are the sign-in of an account of the installation, from its own pages; `me` and the rest under it belong to whoever is signed in on the deployment's own pages, by their session, which a browser sends, `myPackTokens`, `makeMyPackToken` and `endMyPackToken` among them, the tokens an account of the installation makes for its agents ([ADR-0178](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0178-an-account-makes-tokens-for-its-agents-within-its-grants-and-a-token-is-never-more-than-its-maker-is-now.md)); `publishPack`, `pack` and `packArchive` publish to a deployment's own directory and read back what is there ([ADR-0173](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0173-a-pack-of-the-directory-is-published-to-the-deployment.md)), the archive sent and fetched as a stream of bytes, with a pack token that may publish as the bearer; `packTokens`, `makePackToken`, `endPackToken`, `directoryPacks`, `directoryPack`, `restorePack`, `withdrawPack`, `publications`, `indexAddressNow`, `accounts`, `makeAccount`, `changeAccount`, `resetAccountPassword`, `disableAccount`, `enableAccount`, `addAccountGrant`, `removeAccountGrant` and `auditEvents` are the operator's, at the admin API, with the operator's token as the bearer and the address the admin API answers at as `baseUrl`, which is a port of its own where the deployment gives it one; `manage` holds the same functions at the deployment's own origin, for what an administrator of an installation with accounts of its own does from its pages, by their session ([ADR-0175](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0175-the-pages-of-an-installations-administrators-manage-its-people-tokens-and-packs-and-nothing-of-the-operators.md)). `fetch`, `userAgent`, `timeoutMs`, `maxBodyBytes` and `transferTimeoutMs`, the time an archive may take, are optional. A redirect is never followed. |
| `ApiError` | What went wrong: the HTTP `status` (`0` for no answer), the `code` the API gave (`mount.repo_not_found`, `auth.invalid_token`, `skill.not_found`, `file.too_large`, ...; `network` and `invalid_response` are the client's own), and what came with it: `directories`, `sourceUrl`, `retryAfterSeconds`, and for a publish refused for what it held, `failures` and `failuresTotal`. |
| `whenIndexed(client, address, options)` | The `mounts` answer once the index is ready, asking again while a first look at a commit indexes it; `index.failed` and `index.indexing` are `ApiError`s. |
| `skillPages(client, address, path, options)` | Every page of a skill's context, read with the cursor each gives, until the skill is complete. `joinSkillPages` of `@skillcdn/core` makes one skill of them. |

The bodies are the shapes of `@skillcdn/core` (`RestMount`, `RestBrowse`, `RestFind`, `RestSkill`, `RestFile`, ...), which its `mountSummaryOf`, `catalogStateOf`, `browseResultOf`, `findResultOf`, `skillResultOf` and `fileResultOf` read back as the results the renderers write the text a model is given from.

Node.js 24 or a browser with `fetch`, `AbortSignal.any` and `AbortSignal.timeout`.

## Rules

The rules for changing this package, and the gotchas learned in it, are in [`AGENTS.md`](https://github.com/skillcdn/skillcdn/blob/main/packages/client/AGENTS.md).
