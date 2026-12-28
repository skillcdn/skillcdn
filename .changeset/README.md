# Changesets

A changeset says what a change means to whoever installs a published package: which packages, which bump, and a line or two written for them.
`pnpm changeset` writes one into this directory; a file by hand does the same:

```md
---
"@skillcdn/cli": minor
---

`skillcdn check` prints the license of each skill.
```

Bumps, while the major is 0 ([ADR-0058](../docs/adr/packages.md), [ADR-0205](../docs/adr/packages.md)): `patch` for a fix or an addition that changes nothing that exists, so that whoever installs it takes it without reading; `minor` for a change that can break a program written against the previous version or an installation that ran it, and its entry begins with `Breaking:`.
The test is compatibility, not novelty: a name removed or renamed, an input that accepts less, an output that may now hold more (a field that becomes nullable, for one) or a meaning that changed is breaking; a new export, a new optional field or an input that accepts more is not.
Never `major`: it would make the version `1.0.0`.

What [a release keeps](../docs/specs/stability.md), an address, the name or an input of a tool, a route or a field of the REST API, a key of the format, an option or an exit code of the command, a variable or a role of an installation, is not broken by a `minor` either unless a release of the minor before announced it.
The announcement is an entry that begins with `Deprecated:` and says what goes, what takes its place and in which release it goes; it is a `patch`, since both ways work from it on.
A mend of a fault through which someone could read or do what was not theirs is a `patch` even where it changes something covered, and its entry says what is different for whoever relied on how it was.

Every published package is released at the same version, and a change to any of them without a changeset is not released until one is added.
`@skillcdn/server` is versioned with them and never published ([ADR-0208](../docs/adr/packages.md)): a change that the operator of an installation sees, a variable, a default, a role, the admin API, a migration that takes time, carries a changeset that names it, and its entries are the changelog of the image.

The release workflow turns the pending changesets into one pull request that bumps versions and changelogs, and gathers the entries of the version into [`CHANGELOG.md`](../CHANGELOG.md) at the root, each once with what it is of, and one that names every package first, as the words the release opens with (`scripts/release-notes.mjs`); merging it publishes ([ADR-0046](../docs/adr/packages.md)).
