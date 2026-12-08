# ADR-0156: A credential the git host limited is left alone until the time it named

- Status: Accepted
- Date: 2026-12-08
- Builds on [ADR-0085](0085-the-worker-indexes-a-pack-ahead-of-the-requests-for-it.md) (the worker indexing ahead leaves a host alone for a while).

## Context

When the git host answered that a credential's quota is spent, the request that met it failed with `503 mount.rate_limited` and the time the host named, and the next request asked the host again. Every request for a name nothing fresh was known of spent one more question on a quota that was already spent, and some hosts lengthen the wait of a credential that keeps asking. Only the worker's indexing ahead stopped asking, in a book of its own.

## Decision

1. **A credential the host said is rate limited is asked nothing more by the process** until the time the host named, or for one minute when it named none, and never longer than an hour, the window of a host's quota. Every question with that credential meanwhile is answered at once as the host would answer it: rate limited, with the time left. So whatever stands in when the host cannot be asked stands in (the stale grace of what is known), and a request with nothing to stand in fails with `503 mount.rate_limited` and a `retry-after`.
2. **Per credential**: the deployment's own at a host, or the app's installation on one account there. A spent one says nothing of another. The directory of a host's accounts is asked with the deployment's own credential and shares its pause.
3. **In the process**, wrapped around the git host port where the `api` and `worker` roles are made (`adapters/host-pause.ts`); the book is bounded and the one left alone longest ago is forgotten first. A process that starts asks once and learns it again. The worker's indexing ahead keeps its own book of hosts and repositories it leaves alone in the same kind of book.
4. The two times are constants of the code, not settings: they follow from what a host says, not from how a deployment is run.

## Consequences

- A spent quota costs the host one refused question per credential and process, not one per request.
- A request the host could have answered with another credential is not held back: an installation's quota is apart from the deployment's.
- A person's own credential, used to sign in and to see what they may read, is not paused here: its quota is the person's.
- Rejected: keeping the pause in the database (a refused question is cheap, and every process learns it from its first one); answering `mount.unavailable` while paused (the client would not learn when to come back, and the answer would differ from the host's own).
