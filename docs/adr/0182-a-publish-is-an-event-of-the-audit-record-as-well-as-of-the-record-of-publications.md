# ADR-0182: A publish is an event of the audit record, as well as of the record of publications

- Status: Accepted
- Date: 2026-12-14
- Builds on [ADR-0170](0170-what-is-done-through-the-admin-api-and-who-is-refused-at-it-is-kept-in-a-record-no-route-changes.md) (the audit record), [ADR-0173](0173-a-pack-of-the-directory-is-published-to-the-deployment.md) (publishing, and its record of publications) and [ADR-0175](0175-the-pages-of-an-installations-administrators-manage-its-people-tokens-and-packs-and-nothing-of-the-operators.md) (the administrators' pages, whose record is the audit record)

## Context

The administrators' record page reads the audit record: who signed in, who made a token, who gave a grant, who put a version back or withdrew a pack. A publish was not there. It is written to the record of publications alone, which the pages show per pack under the packs, so an administrator who read the record to learn what had happened on the installation saw a version put back but never the publish it replaced, and a member's publish not at all.

## Decision

1. **A publish is an event of the audit record.** `PUT /api/v1/packs/local/<owner>/<name>` that put a tree in place, or found it the same as the one there, writes `pack.published`, done, as whoever published: the token by its id and label, the account by its id and email, or the operator. Its target is the pack's address and its details the `version` and whether it was `unchanged`.
2. **So is an upload refused for what it held**, as the record of publications has it: `pack.published`, refused, with the `code` of the refusal. A request refused for its credential leaves no event, as at every door anyone can knock on; one that could not begin, busy or under way, is said to its client alone.
3. **The record of publications stays what it is.** It holds what a publish changed for agents, the commits before and after, the files and bytes, which the audit record does not repeat; the record page names the publish, and the pack's page says the rest.

## Consequences

- The record page says "<who> published <pack>" among the other events, and its action filter has publishing.
- A publish is written twice, once in each record, as a restore and a withdrawal by an administrator already were (ADR-0175, point 5).
- Rejected: **merging the two records on the page** (two lists paged together for one view, for one kind of event); **a link from the record to each pack's publications instead** (the record would still not say that anything was published).
