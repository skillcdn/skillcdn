# ADR-0147: A skill of a page that the nearest sections leave out is asked for under its own folder

- Status: Accepted
- Date: 2026-12-04
- Changes point 3 of [ADR-0138](0138-a-search-says-which-of-its-results-match-closely-and-says-so-when-none-does.md), where the meaning judges a result by its nearest section among those the index answered, and corrects [ADR-0146](0146-a-query-in-another-language-than-the-packs-finds-a-skill-by-its-translations.md) where it says that the pages say the same of how their results match. Builds on [ADR-0064](0064-meaning-search-runs-on-pgvector-and-pg-boss-behind-an-embedder-port.md) (the sections of a mount are compared exactly) and [ADR-0094](0094-a-skill-is-embedded-as-its-name-and-description-as-well-as-its-sections.md) (a skill's name and description are a section of it).

## Context

A search by meaning asks the index for the forty sections of the mount nearest the query, and a result is judged by the similarity of its nearest section among those (ADR-0138). A skill that the words or a translation found, and that has no section among the forty, stood on the page without a similarity. Where its words said nothing either, holding between a quarter and two thirds of the query, nothing was said of it at all: it was neither a close match nor a loose one, and a page says that no skill matches closely only where every skill of it is loose.

Few such skills reached a first page until a query in another language found a skill by its translations (ADR-0146). That list holds every skill whose translation holds more than a quarter of the query, which is exactly where the words stop counting against a skill, so what it adds to a page is what the words say nothing of.

Measured on the reference pack of skills as it was on 2026-12-04 (36 skills and 89 documents, written in English, every skill with a Korean title and description), first pages of five, with the embedder and the bounds of the compose bundle (0.60 and 0.45) and no reranker, on the queries of ADR-0138: 38 in Korean and 22 in English that a skill of the pack answers, 27 in Korean and 25 in English that none does. A page is told that no skill matches where every skill of it is loose, whichever of the two sentences says it:

| | Korean, answered: skill first, of 38 | told that no skill matches | Korean, unanswered: told so, of 27 | skills of the 65 Korean pages nothing is said of | English, unanswered: told so, of 25 |
|---|---|---|---|---|---|
| Before ADR-0146 | 20 | 2 | 18 | 42 | 16 |
| With ADR-0146 | 31 | 0 | 13 | 103 | 16 |
| With this decision | 31 | 1 | 16 | 77 | 16 |

ADR-0146 says that how the pages say their results match stayed the same where the meaning is searched. The pages on which every result is loose did, 7 of the 27 before and after. The pages that say that no skill among them matches closely fell from 11 to 6: 56 skills stood on the 65 Korean pages without a similarity where 31 had, and none of those the words left unjudged was the skill of its query.

## Decision

1. **A skill of the page that is answered, and that has no section among those the index answered for the mount, is asked for under its own folder**: the index is asked the sections nearest the same query under the skill's directory, as it is asked those of the mount, and the similarity of the nearest is the skill's, a file of the skill counting for it as before. The query is not embedded again.
2. **It is then judged as every result is** (ADR-0138): the meaning vouches from `EMBEDDINGS_NEAR` up, counts against under `EMBEDDINGS_FAR` and says nothing between them, and the item carries the `similarity`. Nothing else of the judging changes, the words' part least of all.
3. **It is asked for only where the answer can be judged and trusted**: where the meaning answered for the mount; where a bound of the model's scale is said; and not while the index is still being embedded, when a skill may have only some of its vectors and one that is far by those may not be. A store that does not answer for a folder leaves the skill judged as it was.
4. **Which results a page holds and their order do not change.** Only the skills of the page that is answered are asked for, not those the search read to rerank or to fill a later page.

## Consequences

- **Measured as above:** the 112 first pages hold the same results in the same order. Of the 56 skills without a similarity on the Korean pages, the words had judged 17, which stand as they stood; 26 are far from their query and are loose now; 13 lie between the bounds, at 0.45 to 0.56, and stay unjudged with their similarity said. No skill that does the job of a query became loose. The English pages are the same, none of their skills having been left out by the forty.
- **Two of the five pages are not told again that no skill matches.** On each a skill whose translation holds a third to a half of the query lies between the bounds, where ADR-0138 found queries of both kinds, a Korean query of an English pack above all. The search does not know, and says so by saying nothing.
- **One Korean query a skill answers is told again that nothing matches**, as it was before ADR-0146: its skill is itself far from the query by the bound, and the page said otherwise only while an unjudged skill stood beside it. That is the skill's description and the model's bounds to mend, not this rule.
- **A page costs a lookup for each such skill**, an exact comparison with the sections of one folder: 56 on the 65 Korean first pages of five, none on the 47 English ones, and more on a longer page, which holds more of what the words found alone.
- **Where `EMBEDDINGS_FAR` alone is said**, a skill that holds a quarter of the query or less and is not far is no longer loose: it has a similarity now, and a skill with one is held against its words only where `EMBEDDINGS_NEAR` is said (ADR-0138, point 2).
- **Rejected:**
  - counting against a skill that the meaning was asked and did not list: the forty nearest sections of a large pack leave out skills that fit, and a ground relative to the pack is what ADR-0138 measured and rejected; on the same pages it tells 17 of the 27;
  - leaving such a skill off the page: the same ground, and the order would change;
  - asking the index for more sections of the mount: the list is also what the fusion ranks by, and no length is enough for every pack;
  - a method of the store's port that answers several folders at once: the one there is answers it, and every store would have to write the other;
  - asking for a document as well: its words never count against it, and no sentence of a page waits for it.
- **Not decided here:** whether the share a translation is found by should weigh a word by its rarity among the translations. The skills left between the bounds on those two pages were found by one common word of the query, making in one and email in the other, and a word weighs by its rarity among the words of the index (ADR-0069), which are another language's.
