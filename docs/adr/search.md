# Decisions: search

The search inside one mount: the layers a pack is found by, how its words are read and weighed, what is embedded, how the results are put in one order, which sections a result names, and what a search says of how well a result matches.
The search across the packs of a deployment, and what a result says once it is found, are pages of their own.
How these pages are kept is in [README.md](README.md).

## ADR-0063: Documents are served through structure, words and meaning, and no model inside answers

SkillCDN retrieves and never answers: no model inside it answers a question or rewrites what it serves.
A pack is found in three layers, in order of importance.
Structure is the pack's own: the README of a document set is its map, the headings of a file are its outline, and a result names the sections that matched.
Words are always there, read by rules of `core` that the pack's `language` chooses, the same in a deployment and in the command.
Meaning is optional, fused with the words by reciprocal rank and never the only way a thing is found.
Conversion to a pack is the agent's, outside the server, and so are the words a picture is read by; a document pack is a use of a pack, not a kind; the fixtures keep questions with the sections that answer them, to measure a rule or a model by.
Why: the agent that connects is the model and reasons best down a document's own structure; meaning earns its place for the question in other words or another language than the document's.
Rejected: a tool that answers from retrieved passages, a second model whose reading the agent cannot see; fragments without the pack's structure, which lose their place; a morphological analyzer, a native dependency for one language where pairs of characters serve every script without stems.
Spec: [tools.md](../specs/tools.md), "Browse and search"; [skill-repo.md](../specs/skill-repo.md), "Document packs".

## ADR-0069, ADR-0078, ADR-0100, ADR-0114: A word weighs by its rarity among what is ranked, and a joined name is a word beside its parts

Each word of a query weighs by its rarity among the entries searched, counted when the query is asked: the index store counts (`frequencies`) and `core` weighs (`queryWeights`), so every index ranks alike and nothing stored changes.
The sections of one document are ranked by a word's rarity among those sections, and a match in a name counts little more than one in the body (`SEARCH_WEIGHTS`).
The word rules are `core`'s own, PostgreSQL's parser's with additions: a code joined by hyphens, a token joined by slashes or dots and a name joined by underscores are each a word beside their parts.
A name joined by capitals is read by its words as well only where it names something, a name, a title, a path or a heading, never in the body or in a query.
Why: without rarity a prefix every document repeats outweighs the one code a question quotes, and a word every section of a table holds says nothing of which section is meant; a joined token kept only whole, or only as its parts, is missed by a query for the other.
Rejected: a ranking extension in the database, a dependency beyond PostgreSQL alone for what `ts_rank` per word gives; a stop list per language, kept for less than the weight does; the words of a name joined by capitals in the body or in a query, which loses what a question in words gains.
Spec: [tools.md](../specs/tools.md), "The words that match".

## ADR-0064: Meaning search keeps vectors in PostgreSQL and jobs on pg-boss, behind an `Embedder` port

The model is behind the `Embedder` port of `core`: one adapter for the embeddings HTTP API that inference servers share, no provider's SDK.
Vectors live in PostgreSQL under pgvector, keyed by the content, the model and the sectioning rules they were made from, removed with that content and compared exactly inside a mount; without the extension meaning stays off and the rest runs.
Documents are embedded by jobs on pg-boss in the `worker` role, never while a request waits, in the order ADR-0072 gives.
What is embedded is bounded by `EMBEDDINGS_SCOPE`, which alone lets private text reach the model, by the `Entitlements` port and by a manifest that keeps its documents to the words, and is counted to the `UsageSink`.
The admin API reads the queue and the embeddings and takes vectors made elsewhere; the operator, or whoever administers a repository, has it indexed ahead of the rest; the command embeds a directory the same way.
Why: PostgreSQL stays the only stateful dependency (ADR-0004); embedding costs per token and sends a repository's text to whoever runs the model.
Rejected: a vector database, a second stateful dependency; an approximate index, which one mount's sections are too few to need.
Spec: [deploy/README.md](../../deploy/README.md), "Environment contract", "The worker" and "The admin API"; [packages/cli/README.md](../../packages/cli/README.md), "Searching by meaning".

## ADR-0094: A skill is embedded as its name and description as well as its sections

A skill has a head, its name and description as one text, embedded as a text of its own and kept among the vectors of the skill's body under `HEAD_SECTION`; nothing but a skill has one.
A skill's rank by meaning is that of the nearest of its head and its sections, inside a mount and across the packs, where the head is a part of its own.
One rule of `core`, `embeddedTextsOf`, says what a body is embedded as, for the worker and the command alike.
A head is no part of the sectioning rules' version: a skill embedded without one is given it where it is, by the worker's sweep or the command's next run.
Why: a skill is chosen by its name and description, which stand in front-matter that belongs to no section, so a question about what a skill is for is far from how its steps are worded.
Rejected: the description written into every section of a skill, which says the same thing first in each and embeds every skill again; the head in the mean of a skill's first part, which is nearer to the steps.
Spec: [tools.md](../specs/tools.md), "Words and meaning"; [deploy/README.md](../../deploy/README.md), "The worker" and "The admin API".

## ADR-0109: A query is embedded from its first tokens, and its words are searched whole

A query is cut to its first tokens, as they are estimated, before it is embedded (`EMBEDDINGS_QUERY_TOKENS`); the words of the search take the query whole, and the command reads the same variable.
Why: a search waits for its query to be embedded, a server embeds a long query slowly, and a few long questions that run out of their time trip the adapter's breaker, which leaves every search to the words for a while.
Rejected: not counting a query out of time toward the breaker, since a server that is away would make every search wait its whole time; a longer time for a query, which every search would wait.
Spec: [deploy/README.md](../../deploy/README.md), "Environment contract".

## ADR-0095: A skill is boosted over a document once, where the results are put in one order

A skill is boosted in one place, the fusion by reciprocal rank (`fuseRanks`), by one factor (`SKILL_RANK_BOOST`), inside a mount and across the packs alike.
The words rank a skill as they rank a document, so an `IndexStore` answers in the words' order with no boost of its own, and the words answering alone are put in order by the same fusion, as the one list there is.
The order by meaning is the order of the nearest sections.
Why: a factor on a score and a factor on a sum of reciprocal ranks do not weigh the same, so a skill boosted in both places stands before a document that both lists put far ahead of it; with no boost the skill asked for loses to a document with the same sum of places.
Rejected: a boost of its own for the search across the packs, since one rule is what a result can be explained by; keeping the words' boost and lowering the fusion's, which answers a question about a document with a skill more often at any factor.
Spec: [tools.md](../specs/tools.md), "Browse and search" and "Words and meaning".

## ADR-0126: An entry still to be embedded keeps the place its words give it

While the embedding of an index is under way, an entry it has not reached counts at its place among the words for the list by meaning as well (`unplaced` of `fuseRanks`), inside a mount and across the packs; the store says which bodies those are (`unembedded` of `IndexStore`).
Nothing else changes its place: an entry that is never embedded, a file that is not Markdown or a document its manifest keeps to the words, counts in the one list that finds it.
The embedding of a commit is under way from the moment its job is queued, so a search says how far it is while the job waits its turn.
Why: an entry without a vector cannot be in the list by meaning, and a fusion that counts it in one list alone puts it behind everything both lists hold, so a skill pushed under a new name is not found by that name.
Rejected: counting a waiting entry at the last place by meaning, which still leaves it behind what both lists hold near their top; leaving the meaning out of the fusion meanwhile, which takes it from the entries already embedded; the same for every entry without a vector, which lifts an entry of a repository nothing embeds for good.
Spec: [tools.md](../specs/tools.md), "Words and meaning".

## ADR-0079: A query of identifiers alone is ranked by its words, and a heading that names them stands first

A short query whose tokens are all written as identifiers, numbers, names with capitals inside and words of kind such as `table`, is ranked by its words: neither the embedder nor the reranker is asked unless the words find nothing.
Whatever else a query says, a document one of whose headings names the identifiers the query begins with stands first among what the words found, and a reranker orders only what follows.
The result says that the words ranked alone, and the rules are `core`'s (`queryIdentifiers`, `headingNames`), applied inside a mount and across the packs.
Why: an embedding model places a number near every other number and a name near every name like it, so its list is close to arbitrary for such a query and, fused in, lifts other documents over the one the words name first.
Rejected: a weight in the fusion by which meaning counts less, which changes every query to help one kind and is tuned per model; deciding by the language of the query, since a clause number has none.
Open: the words of kind are English, and a list for another language waits for a pack that needs it.
Spec: [tools.md](../specs/tools.md), "Words and meaning".

## ADR-0146: A query in another language than the pack's finds a skill by its translations

A query that could not have been written in the language of the searched folder, told by the script of its words, also finds a skill by its translations: the skills whose translated title and description hold enough of the query are a list of their own, fused by reciprocal rank with the words' list and the meaning's.
Every other query is left to the words of the index, and the search across the packs finds by no translation.
Nothing is indexed for it: the reader compares the translations when the query is asked.
Why: the words of an index are those of the pack's language, so a query in another script finds by them only what happens to hold a fragment of it, and without an embedding model nothing else.
Rejected: the translations among the words of the index, a new version of every index and a word that counts for a query in any language; comparing the translations with every query, since a translation names products in the original's letters and counts them twice; translating the query, a model call for every search.
Open: whether the search across the packs should find by translations; whether a word should weigh by its rarity among the translations instead of among the words of the index.
Spec: [tools.md](../specs/tools.md), "A query in another language"; [skill-repo.md](../specs/skill-repo.md), "Front-matter".

## ADR-0194: A search result names no section that holds nothing but its heading

A section that holds nothing but its heading is never named by a search result, inside a mount or across the packs.
By the words it leaves the candidates, and the sections under it, which carry its heading in their path, stand in its place; by the meaning the first section under it that holds text is named for it.
The rule touches nothing of what a section is, the outline, the sectioning version or what is embedded: it is one place in `core` (`sectionsMatching`, `sectionsNamedFor`), applied when a result is made.
Why: reading such a section returns the heading line the result has already printed, and it is the first one named for the words of its heading, so one place of the result is a read that says nothing.
Rejected: naming it with the length of everything under it, which gives a heading another length than the outline does and names the whole that a section is there to spare; a heading without text as one section with the first under it, which moves the sectioning version and embeds every index again.
Spec: [tools.md](../specs/tools.md), "Sections in a search result".

## ADR-0138, ADR-0147: A search says which of its results match closely, and says so when none does

Each layer of a search vouches for a result, has grounds against it or says nothing: a result one layer vouches for is a close match whatever another holds against it, and one that none vouches for and one has grounds against is loose.
The words judge a skill by its name and description, a translation among them, and a document by its best section, and count against a skill only.
The meaning and the reranker judge by bounds that whoever runs the model says (`EMBEDDINGS_NEAR`, `EMBEDDINGS_FAR`, `RERANKER_RELEVANT`, `RERANKER_IRRELEVANT`), with no default.
A skill of a page that the mount's nearest sections leave out is asked for under its own folder, so that the meaning says of every skill of the page how near it is.
The results of a page and their order do not change.
Why: a search answers with the nearest it has whether or not one fits; a wrong `loose` hides a result that fits, so every bound stands where the fitting queries are not; the scale of a model's numbers is its own.
Rejected: a bound relative to the pack, which moves with the pack's size and tells no better; leaving loose results out, since one that fits could no longer be read; the reranker deciding alone, which fails a fitting query in another language than the pack's.
Spec: [tools.md](../specs/tools.md), "How a result matches"; [deploy/README.md](../../deploy/README.md), "What the numbers of a model mean".
