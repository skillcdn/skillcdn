# ADR-0145: A ref keeps the index of its commit for a pack alone

- Status: Accepted
- Date: 2026-12-04
- Changes points 1 and 5 of [ADR-0086](0086-an-index-is-kept-while-a-ref-points-at-its-commit-or-it-was-read-lately.md) for a repository that is no pack. Builds on [ADR-0072](0072-the-worker-embeds-the-packs-first-and-the-rest-when-asked.md) (the ranks of repositories), [ADR-0085](0085-the-worker-indexes-a-pack-ahead-of-the-requests-for-it.md) (a repository that is no pack is never indexed ahead) and [ADR-0139](0139-an-index-nothing-keeps-is-removed-in-a-transaction-of-its-own-a-batch-of-entries-at-a-time.md) (how an index is removed).

## Context

ADR-0086 keeps, for every ref somebody asked for, the index of its commit and of the one before, whatever their age, and its point 5 would not forget an idle repository: forgetting it would take the pack out of the search across packs and off the pages that list it, for a saving of one index. That reasoning is a pack's. A deployment that serves anyone reads any public repository that anyone, or anything, asks about once. A repository of thousands of files that holds no skill leaves an index of one entry per file for each ref asked about, two indexes each, and nothing ever removed them, whether or not anyone came back. On a public deployment most of the index entries kept were of such repositories, opened once by a visitor nobody could tell from a person. The saving is not one index: it is most of the largest table.

## Decision

1. **A remembered ref keeps the index of its commit, and of the one before, where the repository is a pack.** A pack is what the worker ranks as one (ADR-0072, ADR-0085): a pack of the deployment's directory, a repository the operator lists, a repository that is not public, and one any index of which holds a manifest or a skill. For these, points 1 and 5 of ADR-0086 stand as they were.
2. **Every index of a repository that is no pack is kept by being read**, for `INDEX_RETENTION_DAYS` after its last read, as the index of a pinned commit is (ADR-0086, point 2), the commit its default branch points at included. `0` keeps every index, as before.
3. **The ref stays remembered.** Only the index goes. The next request for the address asks the host where the ref points, as any request past the ref's time does, and indexes the commit as a first request would, with no commit before it to answer from meanwhile.
4. **The operator reads which is which** in `GET /admin/v1/indexes/repositories`: `tier` is `other` for a repository that is no pack, and `held` counts the indexes a ref points at.

## Consequences

- What a deployment stores for good is bounded by the refs of its packs, not by every repository anyone ever named. The rest is bounded by what was read within the time.
- An idle repository that is no pack leaves the search across packs, and what a crawler is shown of it, once nobody has read it for the time; both return with the next person or agent who opens it. A repository that gains a manifest or a skill is a pack from the index that reads it.
- A repository of documents without a manifest is no pack by this rule. Where it should stay searched across packs however rarely it is read, its `SKILLCDN.md` makes it one, or the operator's list does.
- The first passes after the upgrade remove the indexes of such repositories that went unread for the time, a bounded number each hour (ADR-0139).
- Rejected: forgetting the ref with the index (a request for the address asks the host either way, and a ref's row is no saving beside an index's entries); a longer time between questions to the host for a repository that is no pack (an author who opens an address before adding its first skill would not see the skill until that time was up, and a repository of documents would be served as it was); leaving the files that are never served out of an index (a change of the reading rules that rebuilds every index, kept for when the listing's numbers ask for it); a shorter default for `INDEX_RETENTION_DAYS` (a deployment's own to set).
