# Decisions: addresses

The address of a pack: what its segments name, which hosts it can name, and what a ref may resolve to.
How these pages are kept is in [README.md](README.md).

## ADR-0053: `local` is a host of the address grammar: a pack read from a directory, with no git host

`/local/<owner>/<name>[/<path>]` names a pack read from a directory as a working tree: by the `skillcdn` command on a machine, or from a deployment's own directory (ADR-0071).
It keeps the three segments of every address, so that every parser, path and skill URI treats it as one; the key is reserved, what needs a git host narrows with `isGitHostAddress`, and a ref is not served.
A local mount is verified, served in full with no provenance notice, and answered as a deployment would answer the same files in a repository, by the same reading rules and in the same words.
Why: a pack is a directory on a disk and the reading rules run anywhere, yet every result, cursor and skill URI names an address.
Rejected: a one-segment `local/<name>`, a second shape for every parser, path and URI; an unverified local mount, since the notice is for what someone else wrote and the person chose the directory.
Spec: [address.md](../specs/address.md), "Served from a machine".

## ADR-0039: An address serves only what is the repository's own

A ref name is a branch of the repository or, where it has no branch of that name, a tag of it, and nothing else the host keeps refs for; a commit hash is served only from the history of the default branch.
A commit that is nowhere and one that is somebody else's get one answer, not found.
A full hash is confirmed once and remembered; the first digits of one are resolved every time, as a moving ref is.
The rule is the port's (`GitHost.resolveRef`), so every host adapter owes the same.
Why: an address says whose words an agent is about to follow, and a git host answers under a repository's name for the commits of its forks and the heads of pull requests, which anyone can make.
Rejected: serving such a commit with a notice, since an agent follows what it reads; accepting a commit that heads some branch, true today and false after the next push; comparing with every branch and tag, a number of requests the repository's owner decides.
Spec: [address.md](../specs/address.md), "Semantics".

## ADR-0206: A host whose namespaces nest writes its repository up to the `@`, and no address that exists changes

The addresses of `gh` and `local` keep their two segments of coordinates.
A host on which a repository lies under any number of groups gets a first segment of its own, under which the repository is every segment up to the first `@` and a path stands behind a ref, which may be empty there for the default branch.
No such host is served yet.
Why: addresses are kept from 0.9.0 (ADR-0205), so the rule for the next kind of host had to be one that changes none of them; the `@` ends the repository already, and parsing still never consults the host.
Rejected: the separator such a host writes in its own web addresses between a project and what is in it, a second mark for what the `@` does, which would mean something on one host alone;
an encoded slash inside one owner segment, which intermediaries decode differently and the grammar rejects everywhere; asking the host where the repository ends, so that an address would mean another thing as groups come and go.
Open: which of a group's page and a repository's address a browser is shown where both are written alike.
Spec: [address.md](../specs/address.md), "Hosts whose namespaces nest".
