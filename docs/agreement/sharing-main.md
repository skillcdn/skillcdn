# Sharing `main`: other agents, Dependabot's pull requests and releases

Part of the working agreement ([`AGENTS.md`](../../AGENTS.md)), whose "Commits and pushes" says how a commit of your own reaches `main`.
Read this page before you work beside another agent, land a pull request of Dependabot's or release.

## Working alongside other agents

- Concurrent tasks on one machine each get their own git worktree (a worktree needs its own short-lived local branch; rebase it onto `main` and push when done).
- Hot files (`pnpm-lock.yaml`, the catalog, `docs/roadmap.md`, the root `AGENTS.md`) conflict easily: keep edits minimal and rebase before pushing.
- When two people both add migrations, whoever pushes second rebases and regenerates their migration.
- Do not "fix" another task's work in passing.
  Open an issue or leave a `TODO(#issue)`.

## Dependabot's pull requests

Dependabot's pull requests are landed one at a time, by a rebase merge or by cherry-picking the commit onto `main` (`git cherry-pick -x`), checked and pushed like any other commit; a cherry-picked one is closed with a comment naming the commit.
Two that touch the lockfile conflict; see [Dependencies](code.md#dependencies).

## Releases

The published packages and the server share one version ([ADR-0058](../adr/packages.md), [ADR-0208](../adr/packages.md)).
The release workflow opens one pull request that bumps every one of them to the next version, with the changelogs of the ones that changed and the section of the version in the root `CHANGELOG.md`; merging it publishes the packages to npm, with provenance, once the checks of the merged commit have passed ([ADR-0207](../adr/deploy.md)), and makes the one release of the version on the git host.
What a release may change is [what a release keeps](../specs/stability.md): read it before a changeset says `minor`.
From the merge of that pull request until the release is on the git host, push nothing.
A job of that run that fails is mended by `Re-run failed jobs` of the same run: a push that carries a changeset would propose the next version, and this one would never be published.
Nobody publishes by hand, except a maintainer who holds a new package's name with a placeholder `0.0.0` before its first release ([ADR-0102](../adr/packages.md)).
What the registry and the git host have to be told once for all of this is in [what is set there](repository-settings.md).
