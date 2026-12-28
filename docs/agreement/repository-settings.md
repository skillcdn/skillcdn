# What is set at the git host and the registry

Part of the working agreement ([`AGENTS.md`](../../AGENTS.md)).
Read this page before you change a setting of the repository, add a package to publish or look into a publish the registry refused.
Each is set once, by a maintainer, and none of it can be expressed in files here.

- Branch protection on `main` is intentionally off for now: maintainers push directly.
  When the team moves to pull requests, require them together with the `CI` checks and a linear history.
- Enable secret scanning with push protection, Dependabot alerts and private vulnerability reporting.
- Actions: default `GITHUB_TOKEN` permission read-only; require approval before running workflows from first-time contributors.
  Allow GitHub Actions to create and approve pull requests (`Actions > General`): the release workflow opens its version pull request with that.
- On npm, each package under the `@skillcdn` scope has this repository registered as its trusted publisher, and then requires two-factor authentication with tokens disallowed.
  The publisher is GitHub Actions with organization `skillcdn`, repository `skillcdn`, workflow filename `release.yml` (the file name alone, not its path) and no environment name, and its allowed actions include `publish`.
  The four fields must match the run exactly: otherwise the registry answers the publish with `404 Not Found`.
  Without the `publish` action it answers `403 OIDC permission denied for this action`, since only staged publishes are allowed by default.
  Either way the Publish job fails within a second and nothing is published, so the run can be repeated once the publisher is right.
  A registration is pending until the workflow publishes through it once, and expires after two days unused: a package that saw no release in that time needs it registered again before its next one.
  The publisher can be registered only for a package the registry has, so a maintainer first publishes a new package by hand as a placeholder `0.0.0` that holds the name and nothing else:
  a `package.json` with the name, the license and the repository, a `README.md` that says to install a later version, and `LICENSE`, published with `npm publish --access public` from a directory outside the checkout.
  Every version with content is the workflow's ([ADR-0102](../adr/packages.md)).
- The container package `skillcdn` of this repository, which the release workflow pushes the image to with the token of its own job: after the first release that publishes it, set its visibility to public and leave this repository as the one with write access to it (`Package settings > Manage Actions access`).
  Until it is public, `docker pull` asks for a sign-in and `install.sh` without `--build` fails at the pull.
- No cloud credentials, environments or deployment secrets belong to this repository.
  If a workflow here ever asks for one, that is a mistake.
