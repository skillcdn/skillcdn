# Sharing `main`: other agents, Dependabot's pull requests and releases

Part of the working agreement ([`AGENTS.md`](../../AGENTS.md)), whose "Commits and pushes" says how a commit of your own reaches `main`. Read this page before you work beside another agent, land a pull request of Dependabot's or release.

## Working alongside other agents

- Concurrent tasks on one machine each get their own git worktree (a worktree needs its own short-lived local branch; rebase it onto `main` and push when done).
- Hot files (`pnpm-lock.yaml`, the catalog, `docs/roadmap.md`, the root `AGENTS.md`) conflict easily: keep edits minimal and rebase before pushing.
- When two people both add migrations, whoever pushes second rebases and regenerates their migration.
- Do not "fix" another task's work in passing. Open an issue or leave a `TODO(#issue)`.

## Dependabot's pull requests

Dependabot's pull requests are landed one at a time, by a rebase merge or by cherry-picking the commit onto `main` (`git cherry-pick -x`), checked and pushed like any other commit; a cherry-picked one is closed with a comment naming the commit. Two that touch the lockfile conflict; see [Dependencies](code.md#dependencies).

## Releases

The published packages share one version ([ADR-0058](../adr/0058-the-published-packages-share-one-version.md)). The release workflow opens one pull request that bumps every published package to the next version, with the changelogs of the ones that changed; merging it publishes them all to npm, with provenance. Nobody publishes by hand, except a maintainer who holds a new package's name with a placeholder `0.0.0` before its first release ([ADR-0102](../adr/0102-a-new-package-is-held-by-a-placeholder-and-every-version-of-it-comes-from-the-release-workflow.md)).
