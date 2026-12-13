# ADR-0170: What is done through the admin API, and who is refused at it, is kept in a record no route changes

- Status: Accepted
- Date: 2026-12-13
- Builds on [ADR-0169](0169-the-admin-api-answers-on-a-port-of-its-own-and-the-bundle-publishes-the-server-to-the-network-and-that-port-to-the-host-alone.md) (the operator's door, and the operations registered apart from it), [ADR-0165](0165-the-server-limits-what-one-client-may-make-it-work-for-in-each-process-as-a-floor-under-whatever-is-in-front.md) (the count the door keeps) and [ADR-0004](0004-postgresql-only-state.md) (what a deployment keeps is in PostgreSQL).

## Context

The operator's token writes the lists, removes what was indexed for a repository and makes the tokens the packs are read with. What it did was in the log, in whatever line each route chose to write, for as long as a deployment keeps its log, and nothing but a `401` in the access log said that someone was refused. A deployment could not answer from itself who made a token and when, what was removed, or whether somebody had been trying tokens.

More than the operator will act: the people of an installation are to be given some of the same operations behind their own sign-in (ADR-0169, point 3), and signing in is itself something to keep a record of.

## Decision

1. **A table of events.** `audit_events` holds, for each event: when; who acted, as a kind (`operator`, the operator's token; `account`, someone signed in; `token`, a token somebody made; `nobody`) with an id and a label where there is one; from where, the client address and the place a trusted proxy named; what, an action; on what, an address, an id or a name; how it ended, `done`, `refused` or `failed`; and a few details, a small flat JSON object.
2. **The actions are a small vocabulary**, `<what it was done to>.<what was done>`, listed in one place in the server (`AUDIT_ACTIONS`) and in [the deploy guide](../../deploy/README.md#the-audit-record). The action says what was asked and the outcome says how it ended: `pack_token.made` with `refused` is a token that was asked for and not made.
3. **One helper writes an event, and it is told who acted.** `Audit.record` takes the actor with the event and assumes none. The operations of the admin API are recorded as a group, under whatever prefix and authorization they are registered: every request that reached one of their routes, of another method than a read's, leaves one event when it is answered. The route names its action before anything of it can refuse the request, and adds what it was done on and what it found out; the outcome follows the answer, `done` below 400, `refused` from 400, `failed` from 500 or on an error, with the status among the details where it was not done. The actor is whoever the authorization in front named: the operator's door names the operator. A route that names no action leaves `operation.unnamed` with its method and its pattern, so that a forgotten line shows in the record and is not a gap in it.
4. **A read leaves no event**, the read of the record included.
5. **A request refused at the operator's door is an event**: `operator.refused`, by nobody, with the client address, the path without its query, the method, and whether a credential was presented at all. The door records the requests it counts and no other: one refused for the count is neither a line of the log nor an event, so the record grows no faster than the bucket `operator` lets one address ask.
6. **An event holds no secret**: not a token, a password or a header, nor a part of one. A token is named by its id and the label its maker gave it. As a net under that rule, the helper leaves out a detail whose name reads like a secret's and says so in the log at `error`; it cuts a text at 300 characters and the details at 16.
7. **The event is written after the fact and stands in nobody's way.** It is written once the request has its answer, before the answer is sent, and not in a transaction with the change. An event the database does not take is written to the log at `error`, whole, and the request is answered as it was.
8. **The record is read at `GET /admin/v1/audit`**, newest first, a page after another (`limit`, 50 unless said and 200 at most; `cursor`, the `nextCursor` of the page before), by the start of an action's name (`action=pack_token.`) and by time (`from`, `to`: days in UTC, both included, or instants, the later excluded). No route changes an event or removes one.
9. **An event is kept `AUDIT_RETENTION_DAYS`**, 365 unless set, and removed after that by the pass of the `api` role that removes what time has ended. `0` removes nothing: every event is kept until someone removes it from the database by hand.
10. **The shape of an event is the server's own**, as the tokens of packs and the usage statistics are in the admin API: nothing but the admin API reads it, so `@skillcdn/core` holds no schema of it.

## Consequences

- The record holds client addresses, the operator's and those of whoever was refused, for as long as it is kept. The usage statistics still hold none ([ADR-0010](0010-distinct-clients-by-daily-keyed-hash.md)). A deployment that may keep such addresses for less sets fewer days.
- `audit_events` is not tenant-scoped: it is the operator's, read through the admin API alone.
- Whoever can write to the database can change the record. It tells an operator what was done through the doors of the deployment; it proves nothing against whoever holds the database, which is the operator.
- An event is missing from the table where the process ended between a change and the write of its event, or the database refused the row; the log has the line of the route, and in the second case the event.
- Where `RATE_LIMITS` turns the bucket `operator` off, nothing bounds the events of refused requests either.
- A route added to the operations that changes something names its action with one argument and gets a row in the guide's table; until then its requests are recorded as `operation.unnamed`.
- What signs a person in, changes a password or publishes a pack records through the same helper when it is built, with an action of its own and the actor it knows.
- Rejected: writing the event in the transaction of the change (every operation would have to hand a transaction through, and a request that was refused or failed has none to be in); recording reads (the record would be reads, which the access log holds already); a chain of hashes over the events (it shows nothing to whoever holds the database); the log alone (kept as long as a log is, outside the deployment, and in no shape a route can page or filter); recording the requests refused for the count (anyone could then write to the record as fast as they can ask); free text in place of a vocabulary (nothing could be filtered by what happened); naming an event after the path of its route (the same operation is to answer under another prefix).
