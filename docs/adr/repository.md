# Decisions: repository

The repository: the license and the trademarks, what lives here and what does not, the toolchain, and how the working agreement and the decisions are kept.
What each package is for and how the published packages are released is in [packages.md](packages.md).
How these pages are kept is in [README.md](README.md).

## ADR-0001, ADR-0193: The code is under the Apache License 2.0, earlier releases too; the marks have their own policy

This repository, the packages published from it and the image of a release are under the Apache License 2.0, unmodified, and every version released under the earlier license may be used under it as well.
We call it open source.
Names and logos are not licensed with the code: `TRADEMARKS.md` governs them, independently.
A directory may carry a license of its own, contributions come under terms that let KDX Labs license the project as a whole, and dependencies are permissively licensed.
Why: a standard is adopted without asking a lawyer whether a use competes, and what is built on the packages must inherit no restriction; Apache 2.0 grants patents in words and is what every earlier version was to become.
Rejected: a license that reserves competing use, with exceptions on request, since every adopter would have to ask; a shorter permissive license, which says nothing of patents; the new license for new versions alone, since an installation would have to upgrade for the terms.
Spec: [README.md](../../README.md), "License"; [TRADEMARKS.md](../../TRADEMARKS.md), "Notes"; [CONTRIBUTING.md](../../CONTRIBUTING.md), "License of contributions".

## ADR-0008: This repository ends at what a release gives everyone; running a deployment stays outside

This repository holds what anyone needs to build, run and change the product: code, tests, the image definition, the assets for local development and self-hosting, CI that verifies every change and that the image builds, and the documentation.
What belongs to one deployment stays outside: its registries, pipelines, infrastructure, DNS and CDN configuration, environment and tuning values, runbooks, anything about pricing or billing, and commercial modules.
One workflow publishes, with no stored secret, and only what is the same for everyone: the npm packages (ADR-0046) and the image of a release (ADR-0087).
Code ships generic defaults and reads real values from configuration.
Why: the registry, accounts and release gate of one deployment help nobody who builds or runs the product, and tie a public repository to one operator.
Rejected: a workflow here that publishes to a deployment's registry, gated on CI.
Spec: [AGENTS.md](../../AGENTS.md), "Non-negotiables"; [deploy/AGENTS.md](../../deploy/AGENTS.md), "Rules"; [deploy/README.md](../../deploy/README.md), "Building a release".

## ADR-0002: A Node.js LTS runtime, a toolchain pinned through pnpm, and packages compiled to `dist/`

The runtime is the current Node.js LTS line, ESM only, moved to the next line once that has been LTS for some months.
pnpm is the package manager, and the lockfile pins pnpm itself and the Node.js build that scripts run on.
A new dependency version waits out `minimumReleaseAge`, install scripts run only for packages allowed by name, and a shared tool has one version in the workspace catalog.
Every package compiles with `tsc -b` to `dist/` and is consumed through its `exports`, in strict TypeScript with erasable syntax only; the server has no bundler, and Turborepo orders the tasks.
Biome lints and formats, and Vitest tests.
Why: most work here is done by agents across many machines and sessions, where a drifting runtime or a stale build wastes more than any tool saves; compiled packages give development and production one module layout.
Rejected: source-level internal packages with a server bundle, since the two layouts then differ; running TypeScript directly in production.
Spec: [stack.md](../architecture/stack.md), "Stack"; [CONTRIBUTING.md](../../CONTRIBUTING.md), "Setup"; [code.md](../agreement/code.md), "Dependencies".

## ADR-0111, ADR-0149: `AGENTS.md` is the working agreement, and every file an agent is handed stays short

`AGENTS.md` at the root is the working agreement, the one file a rule of the whole repository is written in; `CLAUDE.md` imports it and holds nothing else.
A workspace's rules and gotchas are the `AGENTS.md` of its folder, with no `CLAUDE.md` beside it.
A file an agent is handed without asking holds what every session there needs and no more, and `pnpm check` holds each to a size.
The rest are pages of `docs/agreement/`, each read when its work begins: a rule has one home, reached by a link that says when to follow it, and `docs/architecture.md` is an index held to the same size.
Why: `AGENTS.md` is the one name every maker's agent reads; a long file takes more of a session's context and is followed less, and a section of a README can be neither measured nor read apart from it.
Rejected: a workspace's rules as a section of its README; importing the pages into the root file or summarising them there, since every session pays for an import and a summary gives a rule two homes; a check that only warns.
Spec: [AGENTS.md](../../AGENTS.md), "Read when the work calls for it"; [docs.md](../agreement/docs.md), "What an agent is handed stays short".

## ADR-0047: The console is a separate repository, built only on what this one publishes

The reference console lives in its own repository, `skillcdn/console`, with its own versions and releases: an example that follows the standard and is meant for real use, not a second standard and no part of the specification.
It depends on this repository only through what is published, the npm packages and the REST API of a deployment.
Nothing here imports it or branches for it: this repository knows the console only through links, among them the one a deployment may set to a console of its own, and `apps/web` stays the UI of a deployment.
What the console needs of a package is proposed, released and adopted as any consumer's need is.
Why: a repository that holds a specification and its reference implementation is best complete on its own, and a consumer outside it is the first real test of the packages' published surface.
Rejected: `apps/console` in this monorepo, which ties the standard, the image and CI to a product that is no part of it; a module of `apps/web`, since a deployment's UI shows what it serves to everyone and a console shows an organization's own work to its members; copying code into the console.
Spec: [workspaces.md](../architecture/workspaces.md), "Related repositories".

## ADR-0195: Decisions are kept a page an area, say what holds today, and are edited in place

A decision is an entry of the page of its area in `docs/adr/`, under a heading that carries its number: it says what is decided, why and what was turned down, and it is edited when the decision changes.
Only a decision that is expensive to undo gets an entry; behaviour is written once, in the specification, and the reason for a change of behaviour in the commit that makes it.
There is no index and no status: the headings are the index, and `pnpm check` holds every number that is cited to one heading.
Why: a record that is never edited spreads a decision that moves over a chain of records whose notes of what still holds drift apart, and makes a change write a record, an index row and the status of older records beside the specification.
Rejected: a file for each decision with its changes folded in, since behaviour stays written twice and the folder stays several times the size; an index made by a script, since the headings already are one; dropping the numbers, since code cites them.
Spec: [README.md](README.md); [docs/agreement/docs.md](../agreement/docs.md).

## ADR-0197: What only a browser shows is tested in a real one, by Vitest and as part of `pnpm check`

`tests/browser` is a private workspace that starts the server and the pages as they are built, the way a deployment does, and uses them as a person would.
`playwright-core` drives the browser from Vitest, which stays the one test runner, and the browser is one the machine has; without one the tests fail.
It holds a handful of flows, and whatever its pages leave on the browser's console fails them.
Why: the other tests stop at the server's answer and at the markup of a page, so nothing held what a browser makes of both, such as what it keeps of a session that ended; and what is not part of the one gate is not run.
Rejected: the test runner that comes with the tool, a second one to learn; a browser downloaded with the packages, by an install script; Vitest's browser mode, whose test lives in one page and can neither leave it nor open another; a simulated DOM, which has no history, focus order or content policy; a job of its own in CI, or a skip where no browser is, since both let a failure go by unseen.
Spec: [code.md](../agreement/code.md), "Testing"; [workspaces.md](../architecture/workspaces.md), "Workspaces and boundaries".
