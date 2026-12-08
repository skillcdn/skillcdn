# ADR-0155: A ref or a commit that is nothing is remembered for the time of a ref

- Status: Accepted
- Date: 2026-12-08
- Builds on [ADR-0038](0038-the-git-hosts-events-end-what-is-remembered.md) (an event ends what is remembered) and [ADR-0039](0039-an-address-serves-only-what-is-the-repositorys-own.md) (only what is the repository's own is served).

## Context

Where a ref points is remembered for `REF_TTL_SECONDS`, and that a name is no repository is remembered for `REPO_TTL_SECONDS` (`missing_repos`). That a name is no ref of a repository was remembered nowhere. An address `@<name>` whose ref does not exist asks the git host for a branch and then a tag by that name, and for a commit by its first digits where the name could be some, each time it is asked; an address pinned to a commit that is not in the history of the default branch asks for a comparison each time. Anyone can ask for any name, and every question is spent from the quota of the credential the repository is read with.

## Decision

1. **A ref name, or a pinned commit, the host says is nothing of the repository's own is remembered as nothing** for the repository, in the database (`missing_refs`), under the key a found one is kept under in `repo_refs`, so that every process answers the same.
2. **For as long as a ref is believed** (`REF_TTL_SECONDS`), counted from when the host was asked: the same `ref_not_found` is answered without asking the host. A note written by a process whose clock runs ahead is not believed.
3. **An event of the host ends it.** A push, or a change of the repository, forgets every such note of the repository, as it makes its refs due (ADR-0038), so that a branch just pushed is found by the next request where the deployment receives the host's events. An answer of the host for the name after all forgets the note too.
4. A repository's refs are what its readers can see: only someone the repository was resolved for reaches its refs, so a note is read by nobody else, and it is kept per repository like the refs themselves.

## Consequences

- An address with a ref that does not exist costs the host one round of questions per `REF_TTL_SECONDS` and repository, whoever asks and however often.
- Without the host's events, a branch or tag made right after a request for it found nothing is served once that time is up, as a branch that moved is.
- The janitor removes the notes nothing believes any more, with the other answers of the host it removes.
- Rejected: remembering it in the process alone (every replica would ask, and a new one again); a time of its own to configure (a ref that is nothing is a fact about refs, believed as long as one that is something).
