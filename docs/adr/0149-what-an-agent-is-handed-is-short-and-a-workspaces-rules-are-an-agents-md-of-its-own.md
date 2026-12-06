# ADR-0149: What an agent is handed is short, and a workspace's rules are an AGENTS.md of its own

- Status: Accepted
- Date: 2026-12-06
- Supersedes points 3 and 4 of [ADR-0111](0111-the-working-agreement-is-agents-md-and-a-workspaces-rules-are-in-its-readme.md): a workspace's rules as a section of its README, and the rule that points Claude Code at those sections. Its points 1, 2 and 5 stand.

## Context

The root `AGENTS.md` had grown to 21 KB and `docs/architecture.md` to 48 KB, and a workspace's rules were a section at the end of a README of up to 119 KB. An agent is handed the root file in every session, and to read a workspace's rules it read the README around them.

What the agents' own documentation says of such files, read on the day of this decision:

- Claude Code's asks for under 200 lines a file, since a longer one takes more of the context and is followed less. An import (`@file`) costs what the imported file costs. A rule file with `paths` is given when a matching file is opened.
- Codex's joins the `AGENTS.md` of every folder from the root down to the one it was started in, root first, and adds no further file once the total reaches 32 KiB. A folder below that one is not read by itself.
- The `AGENTS.md` convention lets a package hold a file of its own, and the nearest one applies.

ADR-0111 rejected an `AGENTS.md` in every workspace because it came with a `CLAUDE.md` beside it, two files for what one section held. A section cannot be measured, or read apart from its file, and that is what counts now.

## Decision

1. **A file an agent is handed without asking holds what every session there needs, and no more**: `AGENTS.md` at the root and in a workspace, `CLAUDE.md`, and the rules under `.claude/rules/`. Each stays under 200 lines and 8 KiB.
2. **The root `AGENTS.md` keeps** the project in a few lines, the non-negotiables, the map, the everyday commands, the workflow, and a table of what to read before which work. **The rest are pages of `docs/agreement/`**, each read when its work begins: conventions, testing and dependencies; which document changes with what; sharing `main` with other agents, Dependabot and releases; the gotchas.
3. **A workspace's rules and gotchas are the `AGENTS.md` of its folder**, moved from its README as they were written. `deploy/AGENTS.md` holds those of `deploy/` and `.github/`. A part that would take the file past its size is a page beside it, which the file names with when to read it: the gotchas first, then the rules of one part of the work.
4. **No `CLAUDE.md` in a workspace.** `.claude/rules/workspaces.md` points Claude Code at the workspace's `AGENTS.md` when it opens a file there, as it pointed at the README's sections.
5. **A rule has one home, and the way to it is a link that says when to follow it.** No summary of a moved page is left behind, and nothing but `AGENTS.md` is imported into `CLAUDE.md`.
6. **`docs/architecture.md` is an index**: the overview, then a few lines for each area and its page under `docs/architecture/`, whose text is the section as it was. The index keeps the headings it had, so that a link to one of them still arrives, and is held to the same size.
7. **`pnpm check` holds the sizes** (`scripts/check-agent-files.mjs`): it warns above 8 KiB, and fails above 12 KiB, above 200 lines, and where the `AGENTS.md` of a folder and of the folders above it pass 32 KiB together.

## Consequences

- The root file is 8 KB where it was 21 KB, and what a session is told to read before it edits a workspace is a file of at most 8 KB where it was a README of up to 119 KB.
- An agent that writes code reads one more page first, and the agreement is no longer whole in one file: the table at its end is what leads to the rest, and has to stay true.
- Codex started inside a workspace is handed the root file and that workspace's. Started at the root, it reads the workspace's file because the agreement says to, as it read the README's section.
- A README says what a workspace is and how it is used, and names its `AGENTS.md`. The two pages published from a README, `deploy/README.md` and `packages/cli/README.md`, carry no contributor rules any more, and the documentation pack leaves the `AGENTS.md` beside them out.
- **A pushed migration is never edited, and neither is an accepted ADR.** Where one names `packages/db/CLAUDE.md` or the "Rules" of a README, it means the workspace's `AGENTS.md` now.
- The reference console and the skill of the reference pack that sets a repository up keep a workspace's rules in its README, as ADR-0111 recorded. They take this layout in changes of their own; until then this repository is laid out ahead of them.
- **Rejected:**
  - trimming the root alone and leaving a workspace's rules in its README: they stay unmeasured, and are read with a README many times their size;
  - a `CLAUDE.md` beside every workspace's `AGENTS.md`: twelve files to keep alike for what one rule with `paths` does;
  - importing the pages into the root file: an import is read by every session, which is what moving them was to end;
  - a summary of each moved page in the root: two homes for a rule, and the shorter one is the one that is read;
  - a check that only warns: a file that may grow without bound does.
