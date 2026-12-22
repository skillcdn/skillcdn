# Decisions: search-across

The search across every pack of a deployment: what it covers and where it is asked, what it answers when a part of it runs out of time, what is kept of an answer, and what its statements read by meaning and by words.
The search inside one mount is on the page `search`, and what a result says on the page `results`.
How these pages are kept is in [README.md](README.md).

## ADR-0070: A deployment is searched across every public pack it serves, at its root and over REST

A deployment answers one search over every public repository it has an index of, at the commit its default branch is served from, and of its own directory the private packs a request may read (ADR-0180); the operator's block list and `search: { hub: false }` in a root manifest keep a repository out.
It lists nothing: a pack is named because something in it matched, under the address to connect to.
The root of the deployment is an MCP server with the one tool `search_packs`, `GET /api/v1/search` answers the same as data and `skillcdn search` prints it; `HUB_SEARCH=false` leaves them out.
It ranks as a search inside a mount does, the words weighed by their rarity across all the packs (ADR-0069), each statement under a time limit the deployment configures.
Why: an agent that does not know which pack holds a thing has nobody to ask, though the deployment knows.
Rejected: the operator's featured list alone, which finds little of what is served; reading a pack through the root, since the pack at its own address, with its own instructions, is what an agent connects to; a catalog route, since asking for an address opts no author into a listing.
Spec: [tools.md](../specs/tools.md), "Across every pack of a deployment"; [rest.md](../specs/rest.md), "`GET /api/v1/search?query=&limit=`"; [deploy/README.md](../../deploy/README.md), "Environment contract".

## ADR-0091: A search across the packs answers with what answered in time, and asks the meaning after the words

The comparison by meaning is asked once the words have answered, never beside them, and the query is embedded meanwhile.
Each stands in for the other: where the meaning does not answer the words answer alone, where the words ran out of their time the meaning answers alone, the ranking says which, and the search fails with `search.timeout` only where neither answered.
A comparison that ran out of its time rests for a while (`MEANING_REST_MS`, kept in the process), and the words answer at once meanwhile.
The time limit is one statement's and not the search's: the log names a statement that ran out, and says of a slow answer how long each part took.
Why: asked beside the words, the comparison takes from them what the database has to read with, and a search whose words then run out fails whatever the meaning found; asked again by every search after it ran out, it makes each wait the whole limit for nothing.
Rejected: one deadline for the whole search, since the parts after the statements are not ones a database cancels; a configurable rest, with nothing to measure it against.
Spec: [tools.md](../specs/tools.md), "Across every pack of a deployment"; [rest.md](../specs/rest.md), "`GET /api/v1/search?query=&limit=`"; [deploy/README.md](../../deploy/README.md), "Environment contract".

## ADR-0096: An answer in part is kept by no cache, across the packs and of `find` at a pinned address

One rule in `core`, `answeredInPart`, says from an answer's ranking whether a search gave less than it has to give: its words or its meaning did not answer this time, or the index is still being embedded.
Such an answer is for whoever asked: the search across the packs keeps nothing of it and answers `no-store`, on the route and on the page of the term, and `find` at a public address pinned to a commit is told to caches only where it is in full.
A query of identifiers alone, ranked by its words on purpose (ADR-0079), and a search with no model to ask are answered in full.
The page of a term answered by words alone stays one a search engine may list; only an answer without its words is not (ADR-0075).
Why: an answer kept from a moment when the meaning was away goes on being given after it is back, for exactly the questions just asked, and it differs by much from the full one.
Rejected: keeping an answer by words alone for as long as the comparison rests, since one from the rest's last moments outlives it; marking its page as not to be listed, which takes a term's page out of a search engine's list for one slow comparison.
Spec: [rest.md](../specs/rest.md), "Conventions" and "`GET /api/v1/search?query=&limit=`".

## ADR-0161: A search's answer is kept no longer than configured; a repository made private leaves it at once

`SEARCH_CACHE_SECONDS` bounds how long an answer of the search across the packs lives anywhere: in each `api` process, and in a cache in front, which is told that time and never to serve the answer stale.
A repository the git host announces as made private or removed, and a pack withdrawn from the deployment's own directory, leave the search of the process that learned of it at once: it lets go of every answer it kept and of the packs it read for the next search, and keeps an answer under way for nobody.
No process tells another; the others keep what they kept until the time is up.
Why: a cache allowed to serve stale while it asks again gives an answer for twice the time configured and longer, and a process that keeps its answers goes on showing a repository its owner just took back.
Rejected: a message between processes, a channel for a bound the configured time already gives; forgetting only the answers that show the repository, since an answer under way and the packs read for the next search would bring it back.
Spec: [rest.md](../specs/rest.md), "`GET /api/v1/search?query=&limit=`"; [deploy/README.md](../../deploy/README.md), "Environment contract".

## ADR-0097: A result across the packs is shown only where the git host lately showed its repository public

A result of the search across the packs is shown only where the git host showed its repository to be public within the time a cache may keep the answer of a pinned address (`PUBLIC_BELIEF_MS`, a constant).
Where the host's last word is older it is asked before the result is shown, about the packs of the results to be shown and no others, and about the repository, not its name.
No answer in time is no: the result is left out, the next in order takes its place, the question goes on for the next search, and the answer that lacks it is kept by no cache.
Why: the index records a repository as public as of the last time its address was asked for, so one made private or deleted whose address nobody asks for would be shown to everyone without end.
Rejected: a job of the worker that asks on a schedule, since the search would depend on a role a deployment may not run; the bound of a mount, `REPO_TTL_SECONDS`, since a search would ask about nearly every result every time.
Spec: [rest.md](../specs/rest.md), "`GET /api/v1/search?query=&limit=`"; [permissions.md](../specs/permissions.md), "Events of the git host".

## ADR-0092: By meaning, a search across the packs picks the nearest parts and compares their sections

Across the packs the search finds the pack and the document or skill that speaks of a thing; finding the passage is left to the search inside a pack.
By meaning it compares the query with the vectors of parts, a part being a run of `PART_SECTIONS` consecutive sections of a body and its vector the mean of theirs, keeps the nearest `HUB_SEARCH_PARTS`, and compares sections only inside those, both steps exact and under the one time limit.
Part vectors are kept at half precision inside their rows and made in the database from the stored section vectors, by whatever writes those and by the worker's sweep, never by a model; so is anything else derived from stored vectors.
Why: a comparison with every section of every pack is a read of every vector from disk once they outgrow memory, while the mean of a few sections picks nearly the same files; what the database derives comes back by itself when a model is replaced.
Rejected: one vector for a whole file, since a long document is then found by the mean of everything it says.
Open: an approximate index over the part vectors, once the exact pick grows too slow; to be measured then.
Spec: [tools.md](../specs/tools.md), "Across every pack of a deployment"; [deploy/README.md](../../deploy/README.md), "Environment contract" and "The worker".

## ADR-0103: The comparison across the packs reads in stored order, its sections from half-precision copies

The two statements of the comparison by meaning read their tables in the order they are stored, by running without a plain index scan for their transaction; nothing else in the search is told how to read.
The sections of the parts picked are compared at half precision, from copies kept inside their rows (`section_halves`) and derived from the stored vectors as the parts are (ADR-0092).
A part whose sections are not all copied yet is compared with their own vectors, so that an answer that says it is by meaning has compared every part it picked.
Why: with nothing in memory, pages read through an index come one at a time from wherever each lies and a vector kept beside its row is waited for alone, so a comparison that reads little still runs out of its time; results are fused by their order, which half precision hardly moves.
Rejected: an approximate index over the parts, since what is slow is how the pages are read and not how many; the sections' own vectors kept in their rows, which doubles the table the search inside a pack reads.
Spec: [deploy/README.md](../../deploy/README.md), "Environment contract" and "The worker"; [packages/db/README.md](../../packages/db/README.md), "Data model".

## ADR-0090: A search across packs costs what is searchable; an index of a table in use is built concurrently

The findable entries, those visible and with a search vector, have an index of their own (`index_entries_findable_idx`), and every count and listing of them, across the packs and inside a mount, states its condition as that index does.
A word of a query is looked up through the index of the search vectors, with the planner kept from choosing another order, and the counts that weigh the words stay exact.
An index of a table that is large on a deployment is built `CONCURRENTLY` ahead of its migration, which is marked `-- built: concurrently` and holds `CREATE INDEX IF NOT EXISTS` statements alone.
What a statement of the search reads is measured by `eval:hub` on a database filled to a deployment's shape, in rows and pages.
Why: most of what a deployment holds is files with nothing to search, and a statement that reads every entry slows with every repository opened; a plain index build holds off every write to its table until it is done; a fast disk hides in milliseconds what a deployment's storage shows.
Rejected: counts kept on each snapshot or estimated, since the ranking would change with them.
Spec: [packages/db/README.md](../../packages/db/README.md), "Working on the schema" and "Data model"; [deploy/README.md](../../deploy/README.md), "Rollout contract".

## ADR-0098, ADR-0104: The words of a search across the packs are counted and matched in a copy of what it searches

The findable entries of the snapshots the search covers are copied with their search vectors (`hub_entries`; `hub_snapshots` says which snapshot is copied as of which index), and the count and the match of a query's words read the copy.
A snapshot is copied in the transaction that writes its index where the search covers it then, and by a pass of the worker otherwise, which also drops what is searched no longer; one not copied as its index is now is read from the entries, with the same answer.
In both, the read of the index of the vectors stands alone and what it hands on is narrowed at once, a vector is unpacked once a row, and the count and the match stay two statements.
A deployment that does not search across its packs keeps no copy.
Why: the index of the entries' vectors holds every commit a deployment keeps, so a word looked up there reads the row of every entry that holds it, most of them of commits no search covers.
Rejected: an index that knows the snapshot, which the planner does not use for it or which costs more to test than it saves; a flag on the entries, since an entry is immutable and whether its snapshot is searched changes without it.
Spec: [deploy/README.md](../../deploy/README.md), "The worker"; [packages/db/README.md](../../packages/db/README.md), "Data model".
