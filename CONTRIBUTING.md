# Contributing to SkillCDN

Thanks for your interest.
SkillCDN is in beta: what a release keeps is written down ([stability](docs/specs/stability.md)), so a change to an address, a tool, the REST API, the format or the command begins with an issue, and so does anything larger than a small fix.
A question about using SkillCDN is asked where [SUPPORT.md](SUPPORT.md) says.

The rules for working in this codebase are in [`AGENTS.md`](AGENTS.md), which names the pages that say the rest ([conventions, testing and dependencies](docs/agreement/code.md), [documentation](docs/agreement/docs.md)), and those of a workspace in the `AGENTS.md` of its folder.
They apply to people and AI agents alike.
This file covers setup, the commands and the contribution process.

## Setup

You need:

- **pnpm 12.4 or newer** (`npm install -g pnpm@latest`, or a Corepack recent enough to start pnpm 12; the one bundled with Node.js 22 is not, see [the gotchas](docs/agreement/gotchas.md)). pnpm then pins its own exact version and downloads the pinned Node.js 24 runtime for project scripts; both are verified against the lockfile.
- **Docker**, for the local PostgreSQL and for building the image.
- **Chrome or Edge**, for the browser tests (`tests/browser`), which open the one that is installed and download none.
  Another Chromium browser does as well: `TEST_BROWSER` names its executable.
- Node.js 24 as your system Node.js is recommended so editors and ad-hoc commands match.
  It is not required for pnpm scripts.

```sh
pnpm install
docker compose -f deploy/compose.dev.yaml up -d     # PostgreSQL 18 on 127.0.0.1:5432; the integration tests need it
pnpm check                                          # lint, build, typecheck, test: must pass before every commit
cp .env.example .env
pnpm --filter @skillcdn/server run start migrate    # the schema: once, and after every new migration
pnpm dev
```

## Commands

Run everything from the repository root through pnpm.
The everyday ones, `pnpm check` and the tests of one package or one file, are in [`AGENTS.md`](AGENTS.md#commands); the rest:

| Task | Command |
|---|---|
| Install | `pnpm install` |
| Build / typecheck / test | `pnpm build` · `pnpm typecheck` · `pnpm test` |
| Lint and format | `pnpm lint` · `pnpm lint:fix` |
| Record what a change means to a published package | `pnpm changeset` (writes `.changeset/<name>.md`; a file written by hand does the same) |
| Write the records of the public surface again, with a change that is meant to change it (`surface/` of a workspace; needs PostgreSQL) | `pnpm surface:write` |
| No control or invisible characters in tracked files (part of `pnpm check`) | `pnpm check:text` |
| The files an agent is handed stay within their size (part of `pnpm check`) | `pnpm check:agents` |
| Every decision that is cited is found, and the pages of decisions stay within their size (part of `pnpm check`) | `pnpm check:decisions` · the number a new decision takes: `node scripts/check-decisions.mjs --next` |
| No line of prose in the documentation is longer than it may be, and no row of a table (part of `pnpm check`) | `pnpm check:lines` · break the paragraphs after their sentences: `pnpm check:lines --write` |
| Every published package names the documentation of its own version (part of `pnpm check`) | `pnpm check:documentation` |
| The examples in the libraries' READMEs compile against the packages as built (part of `pnpm check`, after the build) | `pnpm check:examples` |
| Every dependency has a license the image may carry (part of `pnpm check`) | `pnpm check:licenses` |
| The root `CHANGELOG.md` has the current version's section as the packages' changelogs give it (part of `pnpm check`) | `pnpm check:changelog` |
| The tests of the scripts in `scripts/` (part of `pnpm check`) | `pnpm check:scripts` |
| Watch mode (server) | `pnpm dev` |
| The web UI on its own, against fixtures (no database, no server) | `pnpm dev:web` · against a running server: `pnpm dev:web:api` · against the hosted service: `pnpm dev:web:live` |
| New migration | `pnpm --filter @skillcdn/db run generate --name <what-changed>` |
| Run the server | `pnpm --filter @skillcdn/server run start migrate`, then `pnpm dev` (reads `.env`) |
| An installation moved up from the release before and back, and installed with the script, on an image built here (docker; not part of `pnpm check`, the image job of CI runs it) | `node deploy/test-installation.mjs upgrade --image <image>` · `node deploy/test-installation.mjs install --image <image>` ([what they do](deploy/README.md#testing-an-installation)) |

## Process

1. Make one logical change.
   Add tests.
   Update the docs the table in [`docs/agreement/docs.md`](docs/agreement/docs.md) lists.
   A change to a published package (`core`, `indexer`, `inference`, `reader`, `client`, `serve`, `cli` and `brand` under `packages/`, and `apps/web`), or to what the operator of an installation sees (`apps/server`), also adds a changeset: `pnpm changeset`, by the rules of [`.changeset/README.md`](.changeset/README.md).
2. Commit with [Conventional Commits](https://www.conventionalcommits.org/): `type(scope): summary`.
3. Run `pnpm check`.
4. **Maintainers** currently push directly to `main` (`git pull --rebase` first); a pull-request flow will replace this later.
   **Everyone else:** fork, open a pull request against `main` and fill in the checklist.

A maintainer's clone may be bound to a project of their SkillCDN console (`console use <key>`), which writes a `.skillcdn-console.json` that this repository ignores; a contributor's clone is bound to none and is worked without a console.

Found a security problem?
Do not open an issue.
Follow [`SECURITY.md`](SECURITY.md).

## License of contributions

SkillCDN is licensed under the [Apache License 2.0](LICENSE); names and logos are covered by [`TRADEMARKS.md`](TRADEMARKS.md).

KDX Labs licenses the project as a whole: under Apache 2.0, and under other terms where it chooses to, as it did when the license changed ([README](README.md#license)).
To keep that possible, contributions are accepted under these terms:

- You keep the copyright in your contribution.
- You grant KDX Labs Corp. a perpetual, worldwide, non-exclusive, royalty-free, irrevocable license to use, reproduce, modify, distribute and sublicense your contribution, and to license it to others under any terms, together with a patent license covering your contribution as submitted.
- You confirm that you wrote the contribution or otherwise have the right to submit it under these terms, and that it is provided as is.

Before a first external pull request can be merged we will ask you to accept these terms through a contributor license agreement check on the pull request.
If your employer owns your work, make sure they agree too.

Please do not submit code copied from projects under copyleft or source-available licenses, and do not add dependencies under such licenses.
