# ADR-0154: A repository the host stopped showing to everyone is withdrawn, and no pack

- Status: Accepted
- Date: 2026-12-08
- Changes, for such a repository, what [ADR-0072](0072-the-worker-embeds-the-packs-first-and-the-rest-when-asked.md) ranks as a pack and point 1 of [ADR-0145](0145-a-ref-keeps-the-index-of-its-commit-for-a-pack-alone.md). Builds on [ADR-0038](0038-the-git-hosts-events-end-what-is-remembered.md) (closing is believed at once) and [ADR-0085](0085-the-worker-indexes-a-pack-ahead-of-the-requests-for-it.md).

## Context

A public repository that the git host stops showing to everyone has been deleted or made private, and a look without the right to see it cannot tell which. A request from nobody in particular learns it from the host's `not found`, and an event of the host says it went private or is gone. Either way it was written down as `private`, the value of a repository the app's installation reads for the people who can see it.

The worker ranks a private repository as a pack (ADR-0072), and a ref of a pack keeps the index of its commit and of the one before whatever their age (ADR-0145). So a repository that was deleted, or made private where nobody who can see it ever opens it here, kept its refs and their indexes for good, and ranked above ordinary repositories for the indexing ahead of requests and for the embedding.

## Decision

1. **A repository the host stopped showing to everyone is written down as `withdrawn`**: neither public nor known to be private. The look that finds it out and the event that says it write it alike (`markRepositoryNotPublic`). A later answer of the host about it, asked by someone who can see it through the app, writes down what it is, `private` or `public` again.
2. **A withdrawn repository is no pack**, whatever its index holds and whoever lists it: the worker ranks it with the rest, so nothing indexes it ahead of requests or embeds it unasked, and a ref of it keeps no index. Its indexes are kept by being read, as those of any repository that is no pack are (ADR-0145, point 2).
3. **It is served to nobody as public.** To the mount service it is what any repository that is not public is, answered only to someone the host lets see it, through the app; everything that names repositories to everyone reads `public` alone.
4. **The packs of the deployment's own directory read with a token only stay `private`** ([ADR-0088](0088-the-packs-of-a-directory-may-be-read-with-a-token-only-and-a-password-is-used-once.md)): the deployment reads them itself, and they stay packs.

## Consequences

- What a deployment keeps for good no longer grows with repositories that were deleted, or closed to everyone here.
- A repository with the app installed that went private is no pack until one of its people opens it here: the worker does not look at it ahead of requests meanwhile, and its indexes are kept by being read.
- A repository written down as `private` by a close before this change stays so: nothing in the row tells it from one read through an installation. It is written again when the host is next asked about it.
- `repos.visibility` takes a third value (migration 0036). A release before this one reads a withdrawn row as not public, which is what it is.
- Rejected: a flag beside `private` (two columns for one fact, and every reader of `private` would have to read both); forgetting the repository's row (its refs, its indexes and the answers about its people hang off it, and a repository made private keeps them for its people).
