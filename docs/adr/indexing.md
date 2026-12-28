# Decisions: indexing

How a commit of a repository becomes an index and stays one: who builds it and what answers meanwhile, what starts an indexing unasked and what may start none, and which indexes are kept.
How the texts of an index get their vectors is in [embedding.md](embedding.md).
How these pages are kept is in [README.md](README.md).

## ADR-0007: The snapshot row of a commit decides who indexes it, and `api` indexes on request

The `snapshots` row of a `(repository, commit)` is the one source of truth for its indexing.
Whoever indexes claims the row in one atomic update, holds it under a lease it renews, writes the index and the `ready` state in one transaction, records a failure, and hands the row back when it stops.
The `api` role claims for the commits its requests ask for, in the background and bounded per process, and the worker claims the same way, so a deployment needs no worker to serve.
Why: several replicas may get the first request for a commit at once and any process may stop at any time, so the coordination has to be where all of them read it.
Rejected: indexing inside the request, whose latency is unbounded; coordination in memory, which is wrong with more than one replica.
Spec: [data.md](../architecture/data.md), "Data and storage"; [packages/db/README.md](../../packages/db/README.md), "Data model".

## ADR-0106: The build of an index gives the process back as it reads

The build of an index pauses every `TEXT_PER_TURN` of text it reads and checks its signal after each pause; the pause is the next turn of the event loop unless the caller passes its own.
The index comes out the same.
Why: once the bodies are in hand nothing in the build waits, so reading every document of a large commit is one turn of the event loop, and an `api` that indexes on request answers nothing else until it ends; anyone can start that with one request.
Rejected: a thread of its own for the build, since the git host, the blob store and every body would have to cross into it; indexing only in the worker, since the first request for a pack would wait on the queue; a pause after every document, a turn for each small file.
Spec: [packages/indexer/README.md](../../packages/indexer/README.md), "What it exports".

## ADR-0158: An indexing failure no retry mends waits for a new commit or new reading rules

The failures no retry can mend are named in one place, `PERMANENT_INDEX_FAILURES` of the server's snapshot service, and a code joins it only where every way to it is the commit's own.
Such a failure has no time to retry and records the version of the reading rules it failed under: it is tried again only by a new commit, a snapshot of its own, or under newer rules, and the worker counts it settled meanwhile.
Why: a commit the reading rules cannot read fails the same way however often it is tried, and each attempt lists its tree again at the git host and holds an indexing slot.
Rejected: a cap on attempts for every failure, since a host that is away for a day would leave commits failed for good; a long backoff for these, since no attempt can come out differently.
Open: an operator who raises a limit cannot send one such failure back by hand.
Spec: [rest.md](../specs/rest.md), "Index state and paging"; [skill-repo.md](../specs/skill-repo.md), "Reading rules".

## ADR-0159: An indexing has a time limit, and a commit past it is tried again later

One indexing may take `INDEX_TIMEOUT_SECONDS`, from its claim until its index is written, in `api` and the worker alike.
Past it the indexing fails as `indexer.timeout` at once: the failure is recorded, the slot given back and the claim ended without waiting for the work to notice, which is told through its signal and can write nothing more.
A timeout is a failure that may pass with time, and is retried after the backoff (ADR-0158).
Why: an indexing is many calls to the git host and the work between them, so a bound on each call leaves their sum unbounded, and an indexing that cannot end holds a slot and every request that waits for its commit.
Rejected: counting a timeout as a failure no retry mends, since a host that is slow for an hour would leave commits failed until their next push.
Spec: [deploy/README.md](../../deploy/README.md), "Environment contract".

## ADR-0068: A mount serves the last indexed commit while the newest is not ready

While the index of a moving ref's newest commit is being built, or could not be, the mount is answered from the last commit of the same ref that has an index, for as long as that lasts.
A commit sent back for a rebuild is answered from its index under the previous reading rules, down to the floor the indexer exports (`MIN_SERVABLE_INDEX_VERSION`).
Never from a commit of another ref, and an address pinned to a commit is answered from that commit alone.
What is read names the commit it was read from, and the newest commit is named in one clause of a result's source line and one sentence on connect; nothing else is added to a result.
Why: otherwise new reading rules take every pack down until its rebuild has run, and one commit the indexer cannot read takes its ref down; nothing served is the worst state a pack can be in.
Rejected: a notice in every result, since context is dearer than the edge case and a workflow that must stay on one commit pins it; a bound on that time; an index below the floor, whose entries the code cannot read.
Spec: [tools.md](../specs/tools.md), "Indexing and trust"; [rest.md](../specs/rest.md), "Index state and paging".

## ADR-0155: A ref or a commit that is nothing is remembered for the time of a ref

A ref name or a pinned commit the git host says is nothing of the repository's own is remembered as nothing, in the database and per repository, for as long as a found ref is believed (`REF_TTL_SECONDS`), and answered so without asking the host.
An event of the host about the repository ends the note, and so does an answer of the host for the name after all.
Why: anyone can ask for any name, and such an address otherwise costs the host a round of questions each time it is asked, out of the quota of the credential the repository is read with.
Rejected: remembering it in the process alone, since every replica would ask; a time of its own to configure, since a ref that is nothing is a fact about refs, believed as long as one that is something.
Spec: [requests.md](../architecture/requests.md), "Caching and cost posture"; [permissions.md](../specs/permissions.md), "Events of the git host".

## ADR-0156: A credential the git host limited is left alone until the time it named

Once the git host says a credential is rate limited, the process asks nothing more with it until the time the host named, and answers every question with that credential meanwhile as the host would: rate limited, with the time left.
The pause is per credential, the deployment's own at a host or one installation's, and kept in the process, around the git-host port of the `api` and `worker` roles; its default and its ceiling are constants of the code.
Why: a request that asks again spends one more question on a quota already spent, and some hosts lengthen the wait of a credential that keeps asking.
Rejected: the pause in the database, since a refused question is cheap and every process learns it from its first; answering as unavailable while paused, since the client would not learn when to come back.
Spec: [permissions.md](../specs/permissions.md), "The permission check"; [requests.md](../architecture/requests.md), "Caching and cost posture".

## ADR-0074, ADR-0144: A request that names itself a crawler starts nothing, on the pages and the REST API

A request is a crawler's when its User-Agent says so, and on the REST API only when it presents neither a token nor a session.
Such a request starts nothing: the page, the social preview, the badge and the REST answer come from what the deployment holds, the commit's index or the one before (ADR-0068), and nothing is indexed, noted as a read, asked of a model or queued for embedding.
For a name the deployment has not read, and for a repository that is not public, the git host is not asked: the page comes without the repository, and the REST API refuses with `mount.not_read` and says why.
The MCP endpoint is unchanged, and a crawler that passes for a browser is taken for a person.
Why: crawlers reach the page of every repository an account lists, and one that runs a page's script asks the REST API without asking robots.txt, so most of what a public deployment would index, embed and keep is asked for by no person or agent.
Rejected: robots.txt keeping crawlers off the pages of accounts, since those pages leave search; `404` or `indexing` for a name not read, since a tool takes the repository for missing or waits for an index nobody builds; telling a crawler by a fingerprint or a challenge, since the deployment serves anyone without an account.
Spec: [rest.md](../specs/rest.md), "Index state and paging"; [deploy/README.md](../../deploy/README.md), "Operating a public deployment".

## ADR-0085: The worker indexes a pack ahead of the requests for it

A pass of the worker queues a job for each repository with a ref that is due; the job asks the git host where the repository's remembered moving refs point, as a request would, and indexes a commit that has no index under the reading rules in force.
A ref is due when the host announced a push, when its time is up (`INDEX_AHEAD_MINUTES`), or when its commit has no index; an event still establishes nothing and only says where to look.
A worker runs `INDEX_CONCURRENCY` of these jobs at once.
`INDEX_AHEAD` says which repositories are looked at when their time is up; a repository that is no pack (ADR-0072) is always left to its requests, and the packs of the deployment's directory are found on disk.
A host that limits its answers is left alone, a ref the host says is gone is forgotten, and `api` indexes on request as before, so nothing depends on the worker.
Why: otherwise everyone reads the commit before until a request has paid for the new one, and new reading rules are rebuilt only by the next request for each index.
Rejected: indexing the commit an event names, which writes down what a delivery says; `api` queueing a job on an event, since a deployment without a worker would only collect jobs; indexing every repository the deployment knows, which anyone adds to by asking once.
Spec: [deploy/README.md](../../deploy/README.md), "The worker" and "Environment contract".

## ADR-0086, ADR-0145: A pack's ref keeps the index of its commit and the one before; any other index lives by being read

For a repository that is a pack, as the worker ranks one (ADR-0072), a remembered ref keeps the index of the commit it points at and of the one it pointed at last, whatever their age, so an idle pack is not forgotten while there is room (ADR-0199).
Every other index is kept for `INDEX_RETENTION_DAYS` after it was last read, within the number ADR-0199 keeps: that of a pinned commit, of a commit a ref moved on from, and every index of a repository that is no pack; a look that starts nothing (ADR-0074) is no read.
The worker removes what nothing keeps; a ref whose index went stays remembered, and the next request indexes its commit as a first one would.
Why: indexes otherwise pile up with every push, while a pinned commit and the commit a ref just left are in use with no ref pointing at them; and a deployment that serves anyone reads any repository asked about once, so a ref that keeps an index for every repository keeps most of the largest table for visitors who never came back.
Rejected: keeping by ref alone, since every pinned address would be indexed again and again; removing an index the moment no ref points at it, since a ref moved back would wait for an index it had a minute ago; leaving the files never served out of an index, since that rebuilds every index.
Spec: [deploy/README.md](../../deploy/README.md), "The worker", "Environment contract" and "The admin API".

## ADR-0139: An index nothing keeps is removed in a transaction of its own, a batch of entries at a time

Each index nothing keeps goes in a transaction of its own, its entries a batch at a time, and last the bodies and vectors that no entry of any repository names any more; whether a body is still named is a lookup in an index of the entries by their body.
The bodies are looked at under one lock, held for them alone and waiting for no row, so that of two that took the last two names of a body the second removes it.
An index is written only where every body it was read from is stored, which its transaction looks at last, under a share of that lock; otherwise the commit is indexed again, at once the first time.
It waits for that share longer than for any other lock, since giving up on it throws away an index that was all but written.
A pass is bounded by its time and by a number of indexes, and what it removed stays removed; an index whose removal fails is kept whole and counted as read then, so the next pass does not start with it.
Why: in one transaction for a whole pass every statement grows with the number and the size of its indexes, and where one runs out of its time the pass is rolled back and the next takes the same indexes first, so retention stops for good.
Rejected: a large index removed over several transactions, since a reader would see part of an index; a setting for the size of a pass or a batch, which asks an operator to guess; counting the references to each body, a write on a shared row for every entry of every index.
Spec: [deploy/README.md](../../deploy/README.md), "The worker".

## ADR-0199: A deployment holds only so much index, and what nobody reads makes room for what is asked for

Of the indexes no moving ref points at, or pointed at last, a repository keeps `INDEX_KEEP_PER_REPOSITORY` and an account's repositories together `INDEX_KEEP_PER_ACCOUNT`, the last read.
The installation holds `INDEX_CAPACITY_BYTES`, counted as each index counts itself.
Once it does, a commit that has no index has room made for it, behind the request, one process at a time: first go the indexes nobody read again after their first hour, then the rest, and last what was read or written within the hour, the longest unread of each first, whatever ref points at them.
None goes that is being built, answers for a ref on the operator's lists or is of the deployment's own directory, or that was read since it was found; where that leaves no room the commit answers `index.full`.
The refs at a removed commit are forgotten with it, so that no worker indexes it again unasked.
Why: neither the rate of a client (ADR-0165) nor the life of an unread index (ADR-0086) bounds what is kept at once; and a bound that only refuses keeps what nobody reads and turns away what somebody wants.
Rejected: the last read alone as the order, which prefers an index read once and lately to one people come back to; never removing what was read within the hour, since an installation whose indexes are all in use would give no new commit one; keeping every ref of a listed repository; the size on disk, which never shrinks as indexes go; a worker's pass, which not every deployment runs.
Spec: [deploy/README.md](../../deploy/README.md), "How much index is kept"; [rest.md](../specs/rest.md), "Index state and paging".

## ADR-0154: A repository the host stopped showing to everyone is withdrawn, and no pack

A public repository the git host stops showing to everyone is written down as `withdrawn`, neither public nor known to be private, by the look that finds it out and by the event that says it alike; a later answer of the host to someone who can see it writes down what it is.
A withdrawn repository is no pack, whatever its index holds and whoever lists it: nothing indexes it ahead of requests or embeds it unasked, and its indexes are kept by being read.
It is served only to someone the host lets see it.
Why: from outside, deleted and made private look the same, and written down as private such a repository ranks as a pack and keeps its refs and their indexes for good, although nobody who can see it may ever open it here.
Rejected: a flag beside `private`, two columns for one fact; forgetting the repository's row, since its refs, its indexes and the answers about its people hang off it.
Spec: [permissions.md](../specs/permissions.md), "Events of the git host"; [packages/db/README.md](../../packages/db/README.md), "Data model".
