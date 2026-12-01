# ADR-0139: An index nothing keeps is removed in a transaction of its own, a batch of entries at a time

- Status: Accepted
- Date: 2026-12-01
- Replaces, in point 3 of [ADR-0086](0086-an-index-is-kept-while-a-ref-points-at-its-commit-or-it-was-read-lately.md), how the worker removes what nothing keeps; which indexes are kept stays as ADR-0086 says. Builds on [ADR-0090](0090-a-search-across-the-packs-reads-what-is-searchable-and-an-index-of-a-table-in-use-is-built-without-holding-its-writes.md) (an index of a table that is large on a deployment is built concurrently).

## Context

The hourly pass of ADR-0086 took up to 500 indexes nothing keeps, the longest unread first, and removed them in one transaction: it read the bodies their entries named in one statement over all of them, deleted the snapshots, which took their entries with them in a second, and then deleted the bodies no entry named any more. Each statement grew with the number and the size of the indexes in the pass. An index of a large repository that is not a pack holds an entry for every file of its tree, up to `INDEX_MAX_TREE_ENTRIES`, and a pass of 500 such indexes asked one statement for millions of entries. Whether a body was still named was a read of every entry of every repository, since nothing indexed the entries by their body; and the bodies of a pass went to the database as one parameter each, of which a statement may have 65,535.

Where a statement ran out of the time every statement has, the whole pass was rolled back, and the next pass took the same 500 first: retention stopped for good, while the entries it was meant to bound went on growing. Every index present at the update that brought retention was counted as read at that moment, so on a deployment that had grown large all of them fell due the same day.

## Decision

1. **Each index goes in a transaction of its own, and its entries a batch of a thousand at a time within it.** The transaction locks the snapshot's row, skipping it when another holds it, and asks again whether anything keeps it. A batch is the next entries by path, read from the index of the snapshot's paths past where the batch before ended, and deleted by where their rows lie, so that no batch reads what the batches before removed. After each batch, the bodies of its entries that no entry of any repository names any more go, with their vectors; a body the index names again in a later batch is still named then, and is looked at again after that batch. Then the snapshot's row goes, with its embedding progress and the note that its commit was confirmed as a pinned one. No statement grows with the number of indexes in a pass or the size of one, and a reader sees an index whole until its transaction ends, as before.
2. **The entries are indexed by their body** (`index_entries(blob_sha)`, built concurrently ahead of its migration, ADR-0090): whether a body is still named is a lookup. The purge of a repository asks the same and gains as much.
3. **A pass removes indexes for at most five minutes and at most 500 of them**, the longest unread first, and stops between two indexes when its time is up or the worker stops. What it removed stays removed whatever happens after it, and the next pass goes on with what is left.
4. **An index whose removal fails is kept whole and counted as read at that moment.** Its transaction is rolled back, the worker logs which index it was and why, and the pass goes on with the next. Counted as read, it is not first in line at the next pass; it is tried again once it has gone unread for the time again.
5. **Nothing here is configured.** The bound of a transaction follows from the batch, and the bound of a pass from its time, whatever the deployment holds.

## Consequences

- Retention makes progress on any deployment: a pass removes what it can in its time, and a backlog drains over the hourly passes that follow. On a development machine, an index of 20,000 entries went in about a second and a half, with its bodies, and a million entries in about a minute.
- The index by body costs a few bytes per entry and a key per distinct body, since a body named by many entries is one key in it, and one entry more to write per file indexed. `migrate` builds it while the old version keeps writing, as long as reading the entries takes.
- A failure is named in a warning, `an index nothing keeps could not be removed, and is kept as if it was read now`, once per retention time for an index that keeps failing; the line of a pass, `indexes nothing points at and nobody read were removed`, says how many indexes, entries and bodies went.
- A transaction lasts as long as one index takes, where it lasted a whole pass. An index of an extreme tree is still one transaction: its statements are bounded, its length is not.
- Rejected: removing a large index over several transactions (a reader would see part of an index, or the snapshot would need a state of its own that every read and claim honors); a setting for the size of a pass or of a batch (the bound now follows from the work, and an operator would only be asked to guess); collecting the bodies of a whole pass and looking at them at its end (the list grows with the pass, which is what failed); counting references to each body (a write on a shared row for every entry of every index).
