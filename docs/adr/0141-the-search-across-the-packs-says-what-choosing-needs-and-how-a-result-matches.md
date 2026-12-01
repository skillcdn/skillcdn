# ADR-0141: The search across the packs says what choosing needs, and how a result matches

- Status: Accepted
- Date: 2026-12-01
- Builds on [ADR-0070](0070-a-deployment-is-searched-across-every-pack-it-serves.md) (the search across every pack), [ADR-0136](0136-a-search-says-of-a-result-what-choosing-needs-and-the-next-step-once.md) (what a search inside a mount says of a result) and [ADR-0138](0138-a-search-says-which-of-its-results-match-closely-and-says-so-when-none-does.md) (how a result matches). It supersedes point 7 of ADR-0136 for the search across the packs.

## Context

A search inside a pack now says of a result what choosing needs and how it matches the query, and says so when nothing matches closely. The search across every pack (`search_packs`, `skillcdn search`, `GET /api/v1/search`) answers the question before it, which pack to read, with the same lines per result: it printed every description as far as 360 characters and judged nothing. ADR-0136 left it as it was because a result there is chosen with its pack; the pack is the address line above each result, which stays, so what is chosen by is the same as inside a mount. An agent that searched across the packs for a job no pack has a skill for read the nearest skills of other packs, with no word that none fits.

## Decision

1. **A result says what choosing needs**, as inside a mount: under the address of its pack, what it is, its name, its path and the start of its description or summary, at most 160 characters; a document's sections as they are. `skillcdn search --full` prints everything the search keeps of a result, and so does `full` of `renderHubResult`. The tool takes no such argument, as `search_repo` takes none.
2. **A result is judged as inside a mount**, by the same rule (`matchOf`) and the same bounds of the deployment's models (`EMBEDDINGS_NEAR`, `EMBEDDINGS_FAR`, `RERANKER_RELEVANT`, `RERANKER_IRRELEVANT`): a layer that vouches makes a close match, and grounds against with none vouching a loose one.
   - The words judge a skill by the share of the query its name and description hold, in the original or a translation, and a document by its best section, where the license lets the deployment read its body; they never count against a document.
   - Few of the words count against a skill where the query could have been written in a language the skill is described in, the language its pack's root manifest names and those of its translations, and not for a query of identifiers alone; where the words alone searched, only a query that could have been written in the pack's language.
   - The meaning judges by the similarity of the nearest of the sections the comparison returned for the result; the reranker by its score, for the results it scored.
3. **The text says it as inside a mount:** a close match after its name, the loose ones after the others under their addresses on one line each with what counts against them, `No close match for "…" across 7 packs.` where every result is loose, and `; no skill among them matches closely` where every skill is and a document is not. Over REST each item carries `match`.

## Consequences

- Ten results across the packs of the hosted service (2026-12-01, the command against its REST answers): 5,617 bytes where they were 6,847 for `card news`, 6,856 for 7,597 for `quarterly market report`, 4,237 for 4,424 for `release notes`, the same lines. Their weight is the sections of documents, which stay; what goes is the descriptions beyond their start.
- A search for a job no pack has a skill for says so where the bounds or the words can tell.
- A skill in a folder that declares a language of its own is judged by the language of its pack's root: a query in the pack's language may then count its few words against it, where the meaning does not vouch. Reading every folder's manifest for each result was left for when it is seen to matter.
- **Rejected:**
  - keeping the long form across the packs: the address line already names the pack, and the description beyond its start is what a load says;
  - bounds of its own for the search across the packs: the models and their scales are the same ones.
