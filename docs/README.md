# Documentation

How the docs are organized, and what each one is for.
The rules for *when* to update them are in [`agreement/docs.md`](agreement/docs.md).

| Document | Purpose | Lifecycle |
|---|---|---|
| [`../README.md`](../README.md) | What SkillCDN is and why to use it, for someone who has never seen it, with where the reference pack and the reference console fit. | Overview only. Details live below. |
| [`../SKILLCDN.md`](../SKILLCDN.md) | This repository as a pack, served at `skillcdn.ai/gh/skillcdn/skillcdn` ([the manifest](specs/skill-repo.md#the-repository-manifest-skillcdnmd)): the name and description an agent is told on connect, the page it is told to read first, which is this one, the folders it serves (`docs/`, `deploy/` and the directories of every published package and of the server, with the code, the configuration and the rules beside them kept out), and the rule for reading it. | Living. |
| [`architecture.md`](architecture.md), [`architecture/`](architecture/) | How the system is built. The first is the index: the overview, and for each area a few lines and its page; the pages say the rest, one per area: workspaces and boundaries, the runtime, request paths, data, the security model, extension points, stack and delivery. | Living. Always describes the intended current design. The index stays an index: `pnpm check` holds its size. |
| [`roadmap.md`](roadmap.md) | What exists, what is being built now, what comes next: an entry of one to three sentences each, linking the document that says the rest. | Living. Updated when an item starts, finishes or is dropped; its first section says how an entry is written, and nothing of history is kept there. |
| [`specs/`](specs/) | The public contract: [address scheme](specs/address.md), [the SkillCDN Format](specs/skill-repo.md) (what a pack is, how it is read and written), [tools](specs/tools.md), [REST API](specs/rest.md), [people and private repositories](specs/permissions.md), and [what a release keeps](specs/stability.md) of all of it. | Living and normative. If the README and a spec disagree, the spec wins and the README gets fixed. |
| [`guide/`](guide/) | User documentation: how to [use a pack from an AI app](guide/use-skills.md), how to write one: [the pack](guide/write-a-repository.md), [its skills](guide/write-skills.md) and [its documents](guide/write-documents.md), how to [publish one to an installation without a git host](guide/publish-a-pack.md), how an administrator connects an organization's members to a private repository with [auto-connect](guide/auto-connect.md), and what [the console](guide/console.md) is and where its own documentation starts. For the authors of packs, the people who use them, the administrators who connect them and the operators who take them published; links to the specs for the rules instead of restating them. | Living. |
| [`nav.json`](nav.json) | Which files the pages of a deployment publish under `/docs`, in which sections and order, with an optional slug, title and description each ([ADR-0049](adr/docs-site.md)). A file that is not listed is not published. The build fails on a link that leads nowhere. | Living. |
| [`adr/`](adr/) | What is decided and why, a page for each area. | A page says what holds today: an entry is edited when its decision changes. Only a decision that is expensive to undo gets one. |
| [`../deploy/README.md`](../deploy/README.md) | Building, configuring and releasing the image; the contract with the infrastructure that runs it. | Living. |
| [`../deploy/upgrading.md`](../deploy/upgrading.md) | For whoever runs an installation: the backup, moving to a newer release and back, restoring. | Living. |
| [`../packages/cli/README.md`](../packages/cli/README.md) | The reference of the `skillcdn` command: checking a pack before pushing, reading one as an agent gets it over MCP, serving a directory to MCP clients. | Living. |
| `<workspace>/README.md` | What a package is for, its entry points and what each is for, and how to work on it. Not a list of every export: those are described where they are declared. | Living. |
| [`../AGENTS.md`](../AGENTS.md) | The working agreement, for agents and humans: what every session needs, and what to read when the work calls for it. | Living. Under 200 lines and 8 KiB, which `pnpm check` holds it to ([ADR-0149](adr/repository.md)). |
| [`agreement/`](agreement/) | The pages of the agreement that are read when their work begins: [conventions, testing and dependencies](agreement/code.md), [which document changes with what](agreement/docs.md), [sharing `main`](agreement/sharing-main.md) with other agents, Dependabot and releases, [what is set at the git host and the registry](agreement/repository-settings.md), and [the gotchas](agreement/gotchas.md) of the repository. | Living. |
| `<workspace>/AGENTS.md` | The rules for changing a workspace and the gotchas learned in it, read before editing there; `deploy/AGENTS.md` holds those of `deploy/` and `.github/`. A part that would take the file past its size is a page beside it (`gotchas.md`, `apps/web/direction.md`), which the file names with when to read it. | Living. Held to the same size. |
| [`../apps/web/connect-guide.md`](../apps/web/connect-guide.md) | What the connection guide on the page of a repository shows for each client, and the sources it was checked against. | Living. The clients' menus change on their own; recheck the sources when the steps change. |
| [`../SUPPORT.md`](../SUPPORT.md), [`../CONTRIBUTING.md`](../CONTRIBUTING.md), [`../SECURITY.md`](../SECURITY.md) | Where to ask and what to bring, how to contribute, and how to report a vulnerability. | Living. |
| [`../CLAUDE.md`](../CLAUDE.md) | Imports `AGENTS.md` for Claude Code, and holds nothing else; `.claude/rules/` points it at a workspace's `AGENTS.md` when it opens a file there. | Fixed. |
| [`../TRADEMARKS.md`](../TRADEMARKS.md), [`../THIRD-PARTY-NOTICES.md`](../THIRD-PARTY-NOTICES.md) | What the name and the marks may be used for, and the fonts, icons and other assets of others that ship in the image, each with its license. | Living. A bundled asset is listed in the notices in the change that adds it. |
| [`../CHANGELOG.md`](../CHANGELOG.md) | What each release changed, for the packages and the image together, each entry once ([ADR-0208](adr/packages.md)). | Written when the packages are versioned (`scripts/release-notes.mjs`), never by hand. |
| `packages/<name>/CHANGELOG.md`, `apps/web/CHANGELOG.md`, `apps/server/CHANGELOG.md` | What each release of a published package, and of the image, changed, from the changesets, for whoever installs it. | Written by the release workflow, never by hand. |

**`SKILLCDN.md`.**
The manifest names the directory of a published package as a document root for its README and its changelog, and leaves out everything else there by name: a new file of another kind in such a directory is served until `exclude` names it ([ADR-0190](adr/docs-site.md)).

**`nav.json`.**
A second-level heading of a file it marks `split` is part of an address: renaming it moves its section's page, and the build fails on the repository's own links that named it, so such a heading is written short and not reworded without a reason ([ADR-0188](adr/docs-site.md)).

## Principles

- **Write for a reader with no context.**
  The next contributor, human or agent, starts from the repository alone.
- **Facts and decisions, not history or essays.**
  Git history is the changelog.
- **One home per fact.**
  Link instead of repeating.
- **This repository is public.**
  Operations details, business reasoning and comparisons with other products do not belong here.
