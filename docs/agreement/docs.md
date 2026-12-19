# Documentation: what changes with what

Part of the working agreement ([`AGENTS.md`](../../AGENTS.md)): read it before you change behavior, a package, configuration, the schema or a rule. What each document is for is in [`docs/README.md`](../README.md).

Documentation is part of the change, not a follow-up. A future session starts with no memory of this one; the repository must be enough to continue.

| When you change... | Update in the same change |
|---|---|
| Public behavior: address grammar, tool names or schemas, the SkillCDN Format, REST API | `docs/specs/*`; root `README.md` if the overview changes |
| What a repository author or a user of one has to do differently | the guide in `docs/guide/`; a new guide is listed in `docs/nav.json` to be published ([ADR-0049](../adr/0049-the-documentation-is-rendered-into-the-pages-from-the-repositorys-own-files.md)) |
| What a published package does or exports | a changeset in `.changeset/`, which becomes the package's changelog; the package's `README.md` when its usage changes |
| Packages, boundaries, runtime components, data flow, security model | the page of [`docs/architecture/`](../architecture/) it belongs to, and the lines of the index [`docs/architecture.md`](../architecture.md) when they no longer say it; the repository map in `AGENTS.md`; an ADR |
| A decision future contributors might reasonably undo | new ADR in `docs/adr/` (never edit an accepted ADR; supersede it) |
| Environment variables or configuration | config module, `.env.example`, the table in `deploy/README.md` |
| Database schema | migration, `packages/db/README.md` data model |
| Build, image or CI | `deploy/README.md` |
| A package's entry points or how it is used | that package's `README.md`, which names the entry points and what each is for, never every export: a constant, a helper or a type beside them is described where it is declared, in its doc comment; the example under "Usage" is a whole module, which `pnpm check` compiles against the packages as built, and is run by whoever changes it |
| Which pages of the documentation a package implements | the sentence of its README's block for an agent that names them as `docs/<slug>.md`: that is what the package is packed with ([ADR-0192](../adr/0192-a-published-package-carries-the-pages-of-the-documentation-it-implements.md)) |
| A roadmap item is started, finished or dropped | `docs/roadmap.md`, as its first section says an entry is written |
| A rule of the whole repository | `AGENTS.md` when every session needs it, else the page of this folder it belongs to, named in the last section of `AGENTS.md` with when it is read |
| A rule or a gotcha of one workspace | "Rules" or "Gotchas" in that workspace's `AGENTS.md`, or the page beside it that holds them |
| You learned a durable gotcha the hard way | [`gotchas.md`](gotchas.md), or the workspace's gotchas when it is that workspace's alone |

One topic, one file. Link to where something is documented instead of restating it; the overview in the root `README.md` is the one deliberate summary. User documentation will be rendered from these same files, so a second copy of anything is a copy that goes stale.

Keep docs lean: current facts and decisions, not history or essays. Git history is the changelog. Anything the team needs must live in the repo, not in chat or an agent's private memory. The reverse also holds: business reasoning, comparisons with other products and operations details belong in private notes, never here (rules 7 and 8).

## What an agent is handed stays short

A file an agent is given without asking, `AGENTS.md` at the root and in a workspace, `CLAUDE.md` and the rules under `.claude/rules/`, holds what every session there needs and no more ([ADR-0149](../adr/0149-what-an-agent-is-handed-is-short-and-a-workspaces-rules-are-an-agents-md-of-its-own.md)). `pnpm check` warns above 8 KiB and fails above 12 KiB or 200 lines (`scripts/check-agent-files.mjs`), and holds the index `docs/architecture.md` to the same.

- When a file passes the warning, move a part to a page beside it and say in the file when that page is read: gotchas first, then the rules of one part of the work. Do not leave a summary behind; a rule has one home.
- Link, never import. `CLAUDE.md` imports `AGENTS.md` and nothing else: an imported file costs every session what it would cost in the file itself.
- A link says when to follow it ("before you edit in a workspace", "before you write code"), so that a page is read when its work begins and not otherwise.
