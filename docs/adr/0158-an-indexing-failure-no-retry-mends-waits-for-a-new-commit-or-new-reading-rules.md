# ADR-0158: An indexing failure no retry mends waits for a new commit or new reading rules

- Status: Accepted
- Date: 2026-12-08
- Amends [ADR-0007](0007-snapshot-rows-coordinate-indexing.md) (snapshot rows coordinate indexing); builds on [ADR-0085](0085-the-worker-indexes-a-pack-ahead-of-the-requests-for-it.md) (the worker indexes ahead of requests).

## Context

A snapshot whose indexing failed was claimed again once its backoff was up, thirty seconds doubling to an hour at most, by the next request or the next look of the worker, for as long as anyone asked. Some failures pass with time: a host that could not be reached, a rate limit, a timeout. Others are the commit itself as the reading rules see it: a tree listing the host could not give whole, more manifests than the tree limit admits, a reply larger than any reply may be. Those failed the same way every hour, each time listing the tree again at the git host and holding an indexing slot, and the worker found the commit due on every pass.

## Decision

1. **The codes of the failures no retry mends are named in one place**, `PERMANENT_INDEX_FAILURES` of the server's snapshot service: `indexer.tree_truncated`, and `git_host.invalid`, which the git host port defines as a request the host understood and will never serve. Every other failure keeps its backoff.
2. **Such a failure has no time to retry.** The snapshot is failed with the version of the reading rules it failed under (`failed_index_version`) in place of `retry_at`, and no claim takes it again.
3. **It is tried again only by something that could change the outcome:** a new commit, which is a snapshot of its own, or newer reading rules, under which `ensureSnapshot` sends it back to `pending` as it does a ready index written under older ones.
4. **The worker counts it settled.** A ref whose commit failed this way under the rules in force is not due ahead of requests, and is not among what is left to index.

## Consequences

- A commit that cannot be indexed under the rules in force costs one indexing, not one an hour, and its pages and tools answer `failed` with the code at once.
- An operator who raises a limit a commit failed on does not get that commit read again until a push or a release of new reading rules: the admin API's request to index an address asks for the same snapshot. A way to send one failure back by hand is a small addition once it is wanted.
- A failure an adapter reports as `git_host.invalid` that would in fact pass with time, a reply of an unexpected shape say, stays failed for that commit; the list is the place to take a code out, and the adapter the place to report such a failure as `transient`.
- Rejected: a cap on attempts for every failure (a host that is away for a day would leave commits failed for good); retrying permanent failures on a long backoff (the outcome cannot change without a new commit or new rules, so every attempt is waste); keeping the version in `index_version` (that column says which index the row's entries are, which a failed rebuild still serves).
