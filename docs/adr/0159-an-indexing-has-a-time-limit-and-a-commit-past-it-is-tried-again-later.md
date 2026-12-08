# ADR-0159: An indexing has a time limit, and a commit past it is tried again later

- Status: Accepted
- Date: 2026-12-08
- Amends [ADR-0007](0007-snapshot-rows-coordinate-indexing.md) (snapshot rows coordinate indexing); builds on [ADR-0158](0158-an-indexing-failure-no-retry-mends-waits-for-a-new-commit-or-new-reading-rules.md) (which failures are tried again).

## Context

An indexing holds one of the slots of its process (`INDEX_CONCURRENCY`) and renews its claim on the snapshot for as long as it runs. Nothing bounded how long that was: a host that stopped answering in the middle of a reply, or a commit that took far longer to read than any other, kept the slot and the claim, and every request for the commit waited on an indexing that was not going to end. The calls to the git host have bounds of their own, but an indexing is many calls and the work between them.

## Decision

1. **One indexing may take `INDEX_TIMEOUT_SECONDS`**, ten minutes unless the operator says otherwise, from its claim until its index is written, in the `api` and the `worker` alike.
2. **Past it, the indexing fails as `indexer.timeout`** at once: the failure is recorded, the slot is given back and the claim ends, without waiting for the work to notice. The work is told through its signal and stops at its next step; whatever it would still write is refused, since the claim is no longer its.
3. **A timeout is a failure that may pass with time** (ADR-0158): the commit is tried again after the backoff, as one whose host could not be reached.

## Consequences

- No request waits on an indexing that cannot end, and a process never has all its slots held by such indexings for longer than the limit.
- A commit that always takes longer than the limit is tried again at most once an hour, each time for the length of the limit; an operator whose packs are that large raises the limit.
- What follows an index once it is written, queueing its embedding, is outside the limit: the index stands whatever happens to it.
- Rejected: counting a timeout as a failure no retry mends (a host that is slow for an hour would leave commits failed until their next push); a bound on each call to the host alone (the calls have one, and what was unbounded was their sum and the work between them).
