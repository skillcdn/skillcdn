# ADR-0160: Within a rank the operator does not list, a commit just indexed is embedded before what a search asked for

- Status: Accepted
- Date: 2026-12-08
- Amends point 2 of [ADR-0072](0072-the-worker-embeds-the-packs-first-and-the-rest-when-asked.md) (the order within a rank); builds on [ADR-0073](0073-a-sweep-puts-the-waiting-embedding-in-order-and-a-worker-sweeps-first-in-its-own-process.md) (the sweep gives what waits the priority of this build).

## Context

ADR-0072 orders the embedding by the repository's rank, and within a rank by the reason: what a search by meaning just asked for, then what was just indexed, then the backfill. A search queues the embedding of whatever repository it reaches that is not yet embedded, and any repository with a `SKILLCDN.md` is `declared`, any with a `SKILL.md` is `skills`. So within those ranks the order followed which repositories were searched most, not which had changed: the jobs searches queued went ahead of every commit just indexed of the rank, and a pack whose new commit was indexed kept serving its old vectors, or none, for as long as searches of other repositories of its rank kept coming. In the `listed` rank this is what the operator wants: what they list is theirs to vouch for, and a search of it is the want ADR-0072 put first.

## Decision

1. **In the `listed` rank the order stays**: what a search asked for, then what was just indexed, then the backfill.
2. **In every other rank what was just indexed comes first**, then what a search asked for, then the backfill. A commit is indexed once, its embedding is queued once, and the indexing has bounds of its own; what searches ask for follows the searches. A search still queues its job, ahead of the backfill of its rank, and the ranks still come first: a search of a declared pack goes before anything a lower rank was indexed for.
3. **Nothing is migrated.** A job that waits is given the priority this build gives it by the next sweep (ADR-0073), which every worker runs when it starts.

## Consequences

- A pack's new commit is embedded at its rank's turn, whatever is searched meanwhile; what a search asked for waits behind the commits just indexed of its rank, and answers by words until then, as ADR-0072 says of what is not yet embedded.
- The `other` rank changes nothing in practice: the worker embeds it only for a search or on request (ADR-0072, point 3).
- The order within a rank now depends on the rank; `embedPriority` in `apps/server/src/jobs/queues.ts` is the one place that says so.
- Rejected: a search and an indexing at the same priority (the oldest first would still put a run of searches ahead of a commit indexed after them); a search behind the backfill (a search is a want, and the backfill can wait longest); the same order in the `listed` rank (what the operator lists is theirs to vouch for, and a search there is what ADR-0072 put first).
