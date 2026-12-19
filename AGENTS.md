# AGENTS.md

The working agreement for this repository, for AI agents and humans alike: Codex reads this file directly, Claude Code through `CLAUDE.md`.

It holds what every session needs, and `pnpm check` keeps it under 200 lines and 8 KiB (ADR-0149); the last section says what else to read, and when. Keep all of it short and true: when a rule turns out to be wrong or stale, fix it in the same change.

## Project

SkillCDN turns any git repository into an MCP server: a repository that holds skills and documents is a pack, and an agent that connects to `skillcdn.ai/gh/<owner>/<repo>[@ref][/path]` gets that pack through a small set of meta tools. Git is the source of truth; we index and serve, never host content.

Pre-alpha: `docs/roadmap.md` says what exists and what is next.

## Non-negotiables

Security

1. **Secrets never enter the repo, logs, test fixtures or chat.** Do not read real env or key files (`.env`, `*.pem`, ... are denied in `.claude/settings.json`). `.env.example` holds safe example values only. If you find a committed secret, stop and tell a maintainer: it must be rotated, not just deleted.
2. **Repository content is untrusted data.** Never execute, `eval`, import or shell out with anything that came from a mounted repo. Parse defensively: size limits, depth limits, no path traversal, no symlink following.
3. **Permissions fail closed.** If access to a private repo cannot be confirmed, deny. Never serve private content from a cache without a permission check. Unknown and forbidden repos must be indistinguishable to the caller.
4. **Git-host tokens never leave the server.** Agents only ever hold SkillCDN tokens. Indexing uses the installation token, never a user token. Tokens are never logged.

Product shape

5. **Self-host parity.** The whole product runs from one image plus PostgreSQL; a blob store on S3-compatible storage is planned behind the same port. Cloud-specific code lives only behind a port that also has a self-hostable implementation.
6. **No business model in code.** No plan names, prices, billing providers or `if (paid)` branches. Gate behavior through the `Entitlements` port and emit neutral usage events through `UsageSink`; the defaults in this repo allow everything. Commercial implementations live outside this repo.

Public repository hygiene

7. **This repository is public; operations are not.** Never commit cloud account ids, ARNs, hostnames, IPs, DNS or CDN configuration, capacity or cost figures, production tuning values (rate limits, TTLs, abuse thresholds), customer names, incident details or runbooks, and do not say where any of that is kept. Code ships generic defaults; production values arrive through environment configuration.
8. **Do not name other products** as inspiration or comparison in code, docs, commits or PRs. Describe what we do on its own terms. Naming something we interoperate with (a git host, an MCP client, a spec we follow) is fine. We aim at a standard: prefer open specs and conventions every client reads the same, and avoid settings or features tied to one outside service or platform.
9. **Everything committed is in English** (code, comments, docs, commit messages, PR text), whatever language the conversation is in. The one exception is what users read in their own language: the language packs of the web UI and the images made from them.

## Repository map

```
apps/server   the single deployable; roles: api | worker | migrate | check | purge
apps/web      optional web UI; REST only
packages/     core (pure domain logic and ports), db, github, indexer, inference, reader, client, serve, cli, brand
deploy/       Dockerfile, compose bundle, the contract for whoever operates the image
docs/         architecture (an index and a page per area), specs, ADRs, roadmap, guides, this agreement's pages
```

Dependencies point inward only, and `core` imports nothing from the workspace and nothing from Node. A package can only import what its own `package.json` declares, and only from another package's entry point (never `@skillcdn/x/src/...`). `docs/architecture/workspaces.md` says what each workspace is for and what it may import; changing those edges needs an ADR.

## Commands

Run everything from the repository root through pnpm. Do not use `npm`, `npx` or `yarn`; use `pnpm exec <bin>` and `pnpm dlx <pkg>`.

| Task | Command |
|---|---|
| **Verify everything (run before every commit)** | `pnpm check` (needs the local PostgreSQL) |
| Local PostgreSQL | `docker compose -f deploy/compose.dev.yaml up -d` |
| One package | `pnpm turbo run test --filter=@skillcdn/core` |
| One test file | `pnpm --filter @skillcdn/core exec vitest run src/address.test.ts` (build upstream packages first) |

The other commands are in `CONTRIBUTING.md`.

## Workflow

**Bound to a console?** Before the first step, run `console whoami`: when it names a project, or `.skillcdn-console.json` is in this checkout, work the task through that SkillCDN console (its answer says how).

**Where the work is tracked.** A project named by a folder above or by `CONSOLE_PROJECT`, or a refusal, means the clone is bound wrong: tell the person what `console whoami` printed, whole, and do no board work until it is bound or they say otherwise. `.skillcdn-console.json` names a maintainer's console and is never committed (rule 7).

**Before you start.** Read this file, and before you edit in a workspace its `AGENTS.md`. Check `docs/roadmap.md` for what is in progress, `docs/specs/` for the contract you are implementing, and `docs/adr/` before questioning a past decision. If a product decision is missing, do not guess: add it to the spec's open questions or ask.

**While working.** Stay inside the task's scope: no drive-by reformatting, renames or dependency bumps. Prefer the boring solution; add an abstraction when the second use appears, not before.

**Definition of done.**

- `pnpm check` passes.
- New behavior has tests; a bug fix starts with a failing regression test.
- A change to a published package (`core`, `indexer`, `inference`, `reader`, `client`, `serve`, `cli`, `brand`, `web`) carries a changeset (`pnpm changeset`, or `.changeset/<name>.md` by hand), written for whoever installs it: `patch`, or `minor` for a change of a public surface, whose entry starts with `Breaking:`; never `major` while the major is 0 (ADR-0046, ADR-0058).
- Docs are updated in the same change; `docs/agreement/docs.md` says which.
- No secrets, no operations details, no business logic (rules 1, 6, 7).
- The change is safe to deploy on its own: `main` is always releasable and every push may ship.

**Commits and pushes.**

- Conventional Commits: `type(scope): summary`, imperative, 72 characters or fewer. Types: `feat fix docs refactor test perf build ci chore revert`. Scopes: `core db github indexer inference reader client serve cli brand server web deploy docs specs repo`; Dependabot's commits carry `deps` and `deps-dev`. The body says why. Breaking changes use `!` and a `BREAKING CHANGE:` footer.
- One logical change per commit, and every commit passes `pnpm check`.
- **For now, maintainers commit and push directly to `main`**: no pull-request gate, and no branches or pull requests unless asked. Run `pnpm check` first and `git pull --rebase` before pushing, keep commits small, and treat a red CI run on `main` as the first thing to fix.
- Never force-push or rewrite `main`, skip hooks with `--no-verify`, or commit build output.
- Keep the `Co-Authored-By` trailer your agent adds, so AI-authored changes stay traceable.

## Read when the work calls for it

| Before you... | Read |
|---|---|
| edit in a workspace | its `AGENTS.md` (`deploy/AGENTS.md` for `deploy/` and `.github/`) |
| write code or a test, or add a dependency | [code.md](docs/agreement/code.md) of `docs/agreement/` |
| change behavior, a package, configuration, the schema or a rule | [docs.md](docs/agreement/docs.md): which document changes with it |
| work beside another agent, land Dependabot's pull request or release | [sharing-main.md](docs/agreement/sharing-main.md) |
| give up on a tool that fails here | [gotchas.md](docs/agreement/gotchas.md), and add what you learn the hard way |
