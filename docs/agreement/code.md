# Code: conventions, testing and dependencies

Part of the working agreement ([`AGENTS.md`](../../AGENTS.md)): read it before you write code or a test, or add a dependency.

## Conventions

- **TypeScript:** strict, ESM, `.js` extensions in relative imports, erasable syntax only (no `enum`, `namespace` or parameter properties).
  Named exports only.
  No `any`; take `unknown` and narrow.
- **Boundaries validate, interiors trust.**
  Parse every external input once at the edge (HTTP, MCP arguments, env, repo files, webhook payloads, JSON columns) with a schema; pass typed values inward.
- **Configuration:** `process.env` is read only in `apps/server/src/config/` and in `packages/cli/src/bin.ts` (lint enforces it; integration tests and build scripts are exempt).
  Everything else receives typed config as an argument.
  Every tunable has a safe default.
  A setting named after an outside service is there for the main integration of a major one, where no open convention does the same: today `OPENAI_APPS_CHALLENGE`, `GOOGLE_ANALYTICS_ID` and `GOOGLE_SITE_VERIFICATION`, whose names [a release keeps](../specs/stability.md).
  Anything else an outside service needs is set at that service.
- **Ports and adapters:** `core` defines interfaces (git host, blob store, index store, entitlements, usage sink, embedder, reranker, clock); adapters implement them; `apps/server` wires them together.
  Do not import an SDK outside its adapter.
- **Errors:** throw `Error` subclasses with a stable `code`.
  Translate to HTTP or MCP errors only at the edge, and never leak internals or the existence of private resources.
- **Logging:** structured logger only, no `console` (lint enforces it).
  Never log tokens, authorization headers or private file content.
- **Determinism:** inject time, randomness and ids so `core` stays pure and tests stay stable.
- **Naming:** kebab-case file names; tests next to the code as `*.test.ts`; integration tests as `*.int.test.ts`.
- **Comments** explain why, not what.

## Testing

- Vitest.
  Unit tests use no network and no database, and must be fast.
  A script of the root `scripts/` that decides something has its test beside it, `<name>.test.mjs`, run by Node's own test runner: no workspace owns those scripts.
- Integration tests run against real PostgreSQL (`deploy/compose.dev.yaml`, or wherever `TEST_DATABASE_URL` points).
  Each test file gets its own migrated database from `@skillcdn/db/testing`.
  Never mock the database and never swap in another engine.
  Without a server these tests fail; they do not skip.
- A rule is tested in full once, at the lowest layer that decides it; each layer above holds one case that it is wired in.
  Who may read, what is refused, hostile input and deletion are the exception: every layer that guards them holds them.
- One rule under several values is one `it.each`.
  A sentence is pinned where it is made; elsewhere a test looks for the part that tells it from the others.
- What a release may not break without saying so ([the stability page](../specs/stability.md)) is recorded.
  `surface/` of `packages/core`, `packages/serve`, `packages/cli` and `apps/server` holds one text file a part, one entry a line, and `src/surface*.test.ts` of the workspace prints the part from what the code declares and compares the two.
  A change that is meant to change the surface writes the records again with `pnpm surface:write` and commits them with it; nothing else writes them, a run in CI least of all.
  A line taken away, renamed or narrowed is a breaking change, which the stability page says how to make.
  What a record holds, a name, a field or an option, no other test lists by hand.
- A change that replaces a behavior takes the old behavior's tests out with it.
- What several test files set up lives in the workspace's `src/testing/`, which its build leaves out (`apps/web/testing/` for the web UI, whose `src/` is published).
- A new case is seen failing once, on the code without the change or on a deliberate break.
- A browser test (`tests/browser`, [ADR-0197](../adr/repository.md)) is for what exists in a browser alone: what Back or another tab brings back, where the focus is, what a second press sends, what the console says, whether what is laid out fits a narrow screen.
  That is rare: a rule, a sentence or the markup of a page is held by a faster test of its workspace.
  It does what a person does and waits for what the page then shows, never for time, and no failure is tried again.
  It opens the Chrome or Edge of the machine, or the executable `TEST_BROWSER` names.
  Without a browser these tests fail; they do not skip.
- Git-host calls are tested against recorded fixtures.
  CI makes no live calls to third parties.
- Every parser needs hostile-input cases: traversal, oversized input, deep nesting, malformed encodings.
- Packages compile to `dist/` and consume each other's compiled output.
  Going through `turbo` builds upstream packages first; calling a package script directly can test against a stale `dist/`.

## Dependencies

- Add with `pnpm add --filter <package> <dep>`.
  Versions shared across packages go in the `catalog` in `pnpm-workspace.yaml`.
- Justify every new runtime dependency in the commit message: why it is needed, maintenance health, install scripts, license.
  Permissive licenses only (MIT, Apache-2.0, BSD, ISC); we ship images, so no copyleft or source-available dependencies.
- Fonts and other assets that end up in the image are dependencies too, and they must ship inside it: an installation may have no internet, and the pages allow no foreign source.
  Their license must permit bundling and redistribution.
  The SIL Open Font License 1.1 is accepted for font files that are not modified, with the copyright and license notice shipped next to them.
  List every such asset in `THIRD-PARTY-NOTICES.md`.
- Releases younger than three days are not installable (`minimumReleaseAge`).
  Bypass only for a security fix, and say so in the commit message.
- Never hand-edit `pnpm-lock.yaml`.
  A conflict in it is resolved by taking the lockfile of the branch being rebased onto (`git checkout HEAD -- pnpm-lock.yaml` during a rebase) and running `pnpm install`, which re-resolves only what the manifests changed.
  `pnpm install` on the conflicted file re-resolves far more than the conflict.
