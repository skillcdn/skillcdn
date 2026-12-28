# Documentation: what changes with what

Part of the working agreement ([`AGENTS.md`](../../AGENTS.md)): read it before you change behavior, a package, configuration, the schema or a rule.
What each document is for is in [`docs/README.md`](../README.md).

Documentation is part of the change, not a follow-up.
A future session starts with no memory of this one; the repository must be enough to continue.

| When you change... | Update in the same change |
|---|---|
| Public behavior: address grammar, tool names or schemas, the SkillCDN Format, REST API | `docs/specs/*`; root `README.md` if the overview changes; the records of the surface, with `pnpm surface:write` ([code.md](code.md#testing)) |
| What a repository author or a user of one has to do differently | the guide in `docs/guide/`; a new guide is listed in `docs/nav.json` to be published ([ADR-0049](../adr/docs-site.md)) |
| What a published package does or exports | a changeset in `.changeset/`, which becomes the package's changelog; the package's `README.md` when its usage changes |
| What the operator of an installation sees: a variable, a default, a role, the admin API | a changeset that names `@skillcdn/server`, which becomes the changelog of the image; what [a release keeps](../specs/stability.md) says whether it may change at all |
| Packages, boundaries, runtime components, data flow, security model | the page of [`docs/architecture/`](../architecture/) it belongs to; the index [`docs/architecture.md`](../architecture.md) and the repository map in `AGENTS.md` only when they no longer say it |
| A decision that is expensive to undo | its entry on the page of its area in [`docs/adr/`](../adr/README.md): the entry it changes, edited where it stands, or a new one under the next number |
| Why a behavior is as it is | the commit that changes it, and a comment at the code where the next editor would otherwise undo it; no document |
| Environment variables or configuration | config module, `.env.example`, the table in `deploy/README.md`; the record of the settings, with `pnpm surface:write` |
| Database schema | migration, `packages/db/README.md` data model |
| Build, image or CI | `deploy/README.md` |
| A package's entry points or how it is used | that package's `README.md`, which names the entry points and what each is for, never every export; the example under "Usage" is a whole module, which `pnpm check` compiles, and is run by whoever changes it; a link from it into the repository is written to `blob/main`, and the package is packed with it at the tag of its release ([ADR-0190](../adr/docs-site.md)) |
| Which pages of the documentation a package implements | the sentence of its README's block for an agent that names them as `docs/<slug>.md`: the package is packed with every page its README names so ([ADR-0192](../adr/docs-site.md)) |
| A roadmap item is started, finished or dropped | `docs/roadmap.md`, as its first section says an entry is written |
| A rule of the whole repository | `AGENTS.md` when every session needs it, else the page of this folder it belongs to, named in the last section of `AGENTS.md` with when it is read |
| A rule or a gotcha of one workspace | "Rules" or "Gotchas" in that workspace's `AGENTS.md`, or the page beside it that holds them |
| You learned a durable gotcha the hard way | [`gotchas.md`](gotchas.md), or the workspace's gotchas when it is that workspace's alone |

## One fact, one place

A fact is written once, in the document of its row above, and every other place links it.
A change of behavior edits one document: its specification.
A README says how a package is used, an architecture page how the parts fit, a decision why something expensive to undo was chosen; none of them says again what a tool answers or what a limit is.
A constant, a helper or a type is described where it is declared, in its doc comment.
When you find a fact written twice, delete the copy in the change at hand and leave a link.
The overview in the root `README.md` is the one deliberate summary.

Before you add a document to a change, ask who would be wrong without it.
A change of behavior needs its specification and, for a published package, a changeset.
It needs a decision only when it is one ([`docs/adr/README.md`](../adr/README.md) says what is), an architecture page only when a part or a boundary moved, and a README only when the way the package is used changed.

Keep docs lean: current facts and decisions, not history or essays.
Git history is the changelog.
Anything the team needs must live in the repo, not in chat or an agent's private memory.
The reverse also holds: business reasoning, comparisons with other products and operations details belong in private notes, never here (rules 7 and 8).

## Lines and tables

Prose is written one sentence per line.
A line break inside a paragraph is a space to every reader of Markdown, so the page looks the same; a search then returns the sentence and not its paragraph, an edit quotes one sentence, and a diff shows the sentence that changed.

- `pnpm check` holds a line of prose to 400 characters and a row of a table, which cannot be broken, to 800 (`scripts/check-doc-lines.mjs`).
  `pnpm check:lines --write` breaks the paragraphs of what you wrote; write as you like and run it.
- A table is for what a reader looks up by a key and compares across rows: a name, a default, a type, a clause that says what the thing is.
  A cell that needs a paragraph keeps that clause, and the rest stands right under the table, in a list keyed by the row's key (`` - `NAME`: ... ``), in the table's order.
  Where most cells would be paragraphs, write a list or a subsection a row in place of the table.
- Agent files, changelogs, changesets and fixtures are left out: their lines are counted or their bytes are data.

## What an agent is handed stays short

A file an agent is given without asking, `AGENTS.md` at the root and in a workspace, `CLAUDE.md` and the rules under `.claude/rules/`, holds what every session there needs and no more ([ADR-0149](../adr/repository.md)).
`pnpm check` warns above 8 KiB and fails above 12 KiB or 200 lines (`scripts/check-agent-files.mjs`), and holds the index `docs/architecture.md` to the same.

- When a file passes the warning, move a part to a page beside it and say in the file when that page is read: gotchas first, then the rules of one part of the work.
  Do not leave a summary behind; a rule has one home.
- Link, never import.
  `CLAUDE.md` imports `AGENTS.md` and nothing else: an imported file costs every session what it would cost in the file itself.
- A link says when to follow it ("before you edit in a workspace", "before you write code"), so that a page is read when its work begins and not otherwise.
