# ADR-0190: A published package leads to the documentation of its own version

- Status: Accepted
- Date: 2026-12-19
- Adds to [ADR-0058](0058-the-published-packages-share-one-version.md) (the published packages share one version) and amends the number in point 3 of [ADR-0131](0131-the-commands-of-the-command-are-one-table-its-help-is-bounded-and-a-read-ends-with-the-line-that-reads-on.md) (the bound of the command's list)

## Context

A package is met where there is no checkout: on the registry's page, in `node_modules`, or as a command somebody else installed. What an agent had there was the README, whose links led to files of the default branch, and a `homepage` that was the front page of the site. The default branch describes what is next. A program that installed 0.6.2 and reads the specification of the default branch is told of fields and commands its version does not have, and nothing says so.

The repository has had the answer since releases were tagged: every release is a tag, `@skillcdn/<name>@<version>`, an address may name a ref, and the repository is its own documentation pack ([ADR-0189](0189-a-page-of-the-documentation-names-its-markdown-answers-with-it-where-asked-and-says-where-the-documentation-is-a-pack.md), point 6). So the documentation of one version already has an address, `skillcdn.ai/gh/skillcdn/skillcdn@@skillcdn/cli@0.7.0:`, and no package said it.

The changelog of a package, which changesets write into the package's directory, was not among the files a package publishes, and the pack served the command's README alone of all the packages. An agent asked what changed in a version had the releases page of the git host to read, and nothing to search.

## Decision

1. **A package's README says, near its top, where the documentation of its version is.** A short block addressed to an agent names the pack pinned to the package's own release, `https://skillcdn.ai/gh/skillcdn/skillcdn@@skillcdn/<name>@<version>:`, the line of the `skillcdn` command that searches it, and the pages of the documentation the package implements, by their Markdown. The ref is the tag of the release, which holds a `/`, so it ends with a `:` ([addresses](../specs/address.md)).
2. **The version in that address is written when the packages are versioned.** `scripts/stamp-documentation-version.mjs` writes each package's version into its README, and the release workflow runs it right after `changeset version` (`pnpm run version-packages`), so the stamp travels in the version commit and the README the registry shows for a version names that version. `pnpm check` runs the script with `--check` and fails on a stale stamp, a README without one, a `files` without the changelog or a `homepage` that is no page of the documentation.
3. **A package publishes its changelog.** `CHANGELOG.md` is in `files` of every published package, so what changed is beside the code it changed in.
4. **A package's `homepage` is a page of the documentation**: the reference of the command for `cli`, the specification a package implements for `core`, `indexer`, `reader`, `serve` and `client`, the self-hosting guide for `inference` and `web`, and the index for `brand`.
5. **The command says the same address.** `skillcdn help` ends with it, under the list, and `skillcdn --version` prints it on stderr after the version on stdout, so a script that reads the version reads one line as before. A build that has no released version, one run from a checkout, names the pack without a ref. With the line, the bound of what `skillcdn help` prints is 2,750 bytes, where ADR-0131 said 2,600; the bound of a command's page stays.
6. **The documentation pack serves every published package's README and changelog.** The repository's manifest names the directory of each as a document root and leaves out everything else in it. Its rules say what a changelog is for: what changed and in which version, never how something behaves now, which the specification says.

## Consequences

- An agent that meets a package anywhere reaches the documentation that describes the version in front of it, and can search it, in one step and without a checkout.
- The tag of a release is made after its version commit, by the publish job. Between the two the README of the default branch names a tag that does not exist yet; the registry shows a README only once the version is published, which is when the tag exists.
- The pinned address reads the repository as it was at the tag: a mistake in the documentation that is mended later is mended at the default branch and in the next release, not in the documentation of an old one.
- A question about a change is answered from the pack, where the changelogs are searched with everything else; the nine changelogs say the same of a change that touched several packages, since the packages share one version.
- The manifest's list of what is left out of a package's directory names files one by one. A new file of another kind in such a directory is served until it is named there.
- `skillcdn --version` writes to stderr where it wrote nothing. A caller that treats any output on stderr as a failure sees a change; the exit code and stdout are as they were.
- **Rejected:**
  - a manifest of its own inside the `cli` package, to make the installed package a pack: it would serve two files, its README and its changelog, where the address serves the whole documentation of the same version; and in the repository it would be a nested manifest of the documentation pack, read there as the name and the rules of that folder;
  - the documentation of every version kept on the site, under a path per version: a second copy of what the tags already hold, to build and keep for every release;
  - a `homepage` that carries the version: a registry shows it as the link of the package, to a person, who wants the page;
  - writing the version by hand at a release: the README of the first release after it is forgotten would name the one before, and nothing would say so.
