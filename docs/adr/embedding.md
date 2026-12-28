# Decisions: embedding

How the texts of an index get their vectors: the order the worker embeds in, what is given a vector it already had, how a text is cut for the model, and how much a deployment embeds.
How a commit is indexed and kept is in [indexing.md](indexing.md), and the search that reads the vectors in [search.md](search.md).
How these pages are kept is in [README.md](README.md).

## ADR-0072, ADR-0160: The worker embeds by the repository's rank, and what is no pack only when asked

A repository has a rank among what the worker embeds unasked: `listed`, the operator lists it or it is a pack of the deployment's own directory; `declared`, its index holds a manifest, or it is private and the deployment embeds those; `skills`, its index holds a skill; `other`, which is no pack.
The queue takes what somebody asked for by hand first, then every job of a higher rank before any of a lower one.
Within the `listed` rank what a search asked for comes before what was just indexed, within the others what was just indexed comes first, and the backfill is last in each.
What is `other` is embedded only when a search by meaning reaches it or on request.
None of this is configuration.
Why: a public deployment indexes whatever anyone points an agent at, so an order by reason alone has its packs wait behind repositories nobody made into one; and in a rank anyone can declare into, searches first means the order follows which repositories are searched most, not which changed.
Rejected: the rank as a tie-break under the reason, since a fresh commit of a repository nobody wants would come before the operator's own packs; keeping `other` out of the search by meaning for good, since a search that asks is a want; a setting that embeds everything unasked, which no deployment is known to want.
Spec: [deploy/README.md](../../deploy/README.md), "The worker".

## ADR-0073: A sweep puts the waiting embedding in order, and a worker sweeps first in its own process

Before it queues anything, a sweep gives every embedding job that waits the priority its build gives it, by the rank its repository has now, through the queue library's own edit of a waiting job.
A worker runs its first sweep in its own process when it starts, before it takes a slice, and lets nothing in the queue go; a slice hands the rank the worker found to the slice after it.
Why: a job that waits keeps a job of the same slice out, so the order of a new build never reaches what an older build queued, and during a rollout a worker of the build before may take a sweep sent through the queue and queue everything in its own order.
Rejected: letting go of every waiting job at start, since it drops a request by hand and a search's request as well; a version of the rules on every job, since the build before knows no version; the priority in the singleton key, since two jobs of one slice would embed it twice.
Spec: [deploy/README.md](../../deploy/README.md), "The worker"; [runtime.md](../architecture/runtime.md), "Runtime: one image, several roles".

## ADR-0093: A section whose text has a vector is given it and not embedded again

A section's vector is kept with the hash of the text the model was given, and before a body's sections are embedded their texts are looked up: a text that has a vector under the same model and dimensions is given it, written for the new body, and costs no call.
The lookup leaves the version of the sectioning rules out, and reaches across repositories whoever may see either: a vector says nothing its text does not, and is reached only through an index entry the caller may see.
Why: vectors are kept by body and a file edited in one place is another body, so otherwise every push embeds again the sections that say what they said, and embedding is the slow part of serving a pack by meaning.
Rejected: a backfill of the hashes of the vectors stored before, since every body would be read and cut again for what the next change of each file does anyway; one vector for every text, not for every body and section, since what repeats is mostly older versions of a file, which nothing searches.
Spec: [data.md](../architecture/data.md), "Data and storage"; [deploy/README.md](../../deploy/README.md), "The worker" and "Operating a public deployment".

## ADR-0107, ADR-0132: A commit just indexed is given the vectors its texts had already

When a commit is indexed, the process that indexed it gives the bodies that have nothing embedded the vectors their texts have already, by hash and without a call to the embedder, before the commit's embedding is queued.
A body given only some of its vectors is recorded as unfinished and counts as not embedded, so the worker still embeds the rest.
It is done only where the worker would embed the commit unasked, and for a bounded number of bodies (`REUSE_BODIES`): where more are left because the pack's embedding is behind, only the bodies the commit changed are looked at, told by the commit the ref was at before.
Why: a commit is served as soon as it is indexed and an edited file is a new body, so otherwise a file edited in one place is found by its words alone until the worker reaches it, and longest in the packs that are edited or embedded the longest.
Rejected: searching the commit before until the new one is embedded, since every search by meaning would read two snapshots and answer with the old file's passages; putting the job of a changed commit ahead in the queue, which shortens the gap and leaves it; a higher bound, since a large pack would be read whole by the process that indexed it.
Spec: [data.md](../architecture/data.md), "Data and storage"; [packages/db/README.md](../../packages/db/README.md), "Data model".

## ADR-0105: A text is cut to its estimated tokens, and a call out of time is made again in shorter texts

A text cut to its characters is cut again to the tokens it is estimated to be (`EMBEDDINGS_TEXT_TOKENS`), by an estimate in `core` that follows how the tokenizers of the common models split a text and errs above their count; a vector is found again by the hash of the text as it was cut.
A call whose time runs out is made again one text at a time, each cut to a fraction of that bound, and the body then counts as done; the inference adapters' error says when a call ran out of its time, apart from a server that could not be reached.
Why: what a server takes to embed a text grows with its tokens, and the same characters are several times as many tokens in one script as in another, so under a bound in characters any repository can hold a section no call embeds in its time, which the queue tries again without end.
Rejected: asking the server for the count, since the common API has no such call; leaving out a text that cannot be embedded, since its body would never count as done; fewer characters for every text, which cuts sections that embed quickly.
Spec: [deploy/README.md](../../deploy/README.md), "Environment contract"; [packages/inference/README.md](../../packages/inference/README.md), "What it exports".

## ADR-0203: A deployment bounds what it embeds by configuration, beside the `Entitlements` port

A deployment has bounds of its own on the text embedded of one repository and of one account's repositories in a day, read from configuration with defaults (`EMBED_BOUND_DEFAULTS`), and the worker holds an embedding to them and to those the `Entitlements` port names (ADR-0064), the smaller where both name one.
A repository of the `listed` rank (ADR-0072) is held to the port's alone.
Why: a search by meaning has a deployment embed a repository nobody chose, so an installation needs a bound with nothing set; a bound an operator sets for the safety of their own installation is configuration, not an entitlement, and what they list they chose.
Rejected: the bounds as the answer of the default `Entitlements`, which would no longer allow everything, and a build that brings its own port would lose them; the port's bound in place of the configured one, as an index limit is replaced, since a setting named a maximum would not be one; the bounds for listed repositories too, whose embedding the operator asked for.
Spec: [deploy/README.md](../../deploy/README.md), "Environment contract".
