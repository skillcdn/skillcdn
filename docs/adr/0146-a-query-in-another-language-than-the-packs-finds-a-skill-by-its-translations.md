# ADR-0146: A query in another language than the pack's finds a skill by its translations

- Status: Accepted; where it says that the pages say the same of how their results match, fewer of them said that no skill matches, which [ADR-0147](0147-a-skill-of-a-page-that-the-nearest-sections-leave-out-is-asked-for-under-its-own-folder.md) measured and mended
- Date: 2026-12-04
- Builds on [ADR-0063](0063-packs-of-documents-are-served-to-agents-through-structure-words-and-meaning.md) (words and meaning, fused by rank), [ADR-0069](0069-a-word-of-a-query-weighs-by-its-rarity-among-the-entries-searched.md) (a word weighs by its rarity), [ADR-0095](0095-a-skill-is-boosted-over-a-document-once-where-the-results-are-put-in-one-order.md) (a skill is boosted once) and [ADR-0138](0138-a-search-says-which-of-its-results-match-closely-and-says-so-when-none-does.md) (a skill is judged by its name and description, a translation among them, and what a query could have been written in). Changes [ADR-0018](0018-skillcdn-fields-in-skill-md-under-one-key.md), point 3, and ADR-0138 where they say that a translation finds nothing: inside a pack it finds a skill for a query in its language.

## Context

The words of an index are those of the language its pack is written in: the name, the description and the body as the author wrote them, read with that language's word rules (ADR-0063). A query in another script shares none of them. What the words find for it is whatever happens to hold a pair of its characters: a sentence a skill's description quotes a user saying, an example in a document. In the fusion a place in a list counts by its rank alone, so the one skill that holds a fragment is first among the words, and with any place among the meaning's it stood before the skill that is nearest in meaning and says nothing of the query in the pack's language. Without an embedding model the fragments were all a search found.

A skill may carry its title and description in other languages (`skillcdn.translations`, ADR-0018), and a search already reads them to judge a skill it found: the share of a Korean query that the Korean translations hold orders 0.92 of the pairs of a fitting and an unfitting skill (ADR-0138). They were not what a skill is found by.

Measured on the reference pack of skills as it was on 2026-12-04 (36 skills and 89 documents, written in English, every skill with a Korean title and description), with the queries an agent types before a job, each with the skills that do it, 38 in Korean and 22 in English, a page of five, the embedder of the compose file and no reranker:

| | Korean: first of 38 | in the first three | on the page | English: first of 22 | on the page |
|---|---|---|---|---|---|
| Words and meaning, as it was | 20 | 34 | 37 | 22 | 22 |
| Words and meaning, with the translations | 31 | 38 | 38 | 22 | 22 |
| Words alone, as it was | 9 | 11 | 11 | 21 | 22 |
| Words alone, with the translations | 20 | 35 | 37 | 21 | 22 |

Of the 18 Korean queries whose skill was not first, a document stood first for 7 and another skill for 11, six times the one skill whose description quotes a user in Korean. With the translations, 13 of them have their skill first and two others lost the first place to another skill that fits, the answer second and third. How the pages say their results match (ADR-0138) is the same with the meaning searched, for the queries a skill answers and for the 52 none does. The two sets of documents, which carry no translations, answer as before (57 of 60 and 121 of 180 first).

What was tried beside it, on the same queries by words and meaning: the translations compared with every query, whatever its language, took the first place from 4 of the 22 English queries, since a Korean description names products in Latin letters and those were counted a second time; a bound of a half, of two thirds and of nothing in place of a quarter put 29, 28 and 29 Korean answers first.

## Decision

1. **A query that could not have been written in the language of the searched folder also finds a skill by its translations.** Such a query is one less than half of whose weight is in words of a script that language is written in (ADR-0138). For it, each findable skill under the searched path is given the share of the query's weight that a translation of it holds, title and description: the largest among its translations in a language the query could have been written in, each word weighed as the mount weighs it (ADR-0069).
2. **The skills whose share is more than a quarter are a list of their own**, the largest share first and path order among equals, fused by reciprocal rank with the words' list and, where the meaning is searched, the meaning's (ADR-0063), a skill boosted once as before (ADR-0095). A quarter or less is what counts against a skill (ADR-0138), and finds none.
3. **Every other query is left to the words of the index.** A query that could have been written in the folder's language is not compared with the translations, whatever they hold. Two languages of one script are not told apart, so a German query of a pack in English is such a query. A query of identifiers alone stays the words' ([ADR-0079](0079-a-query-of-identifiers-alone-is-ranked-by-its-words.md)).
4. **Nothing is indexed for it.** The translations stand in the entries of an index as they always did. The reader compares them when the query is asked and keeps the words it read of them, by index, so that a later query costs a pack a lookup a skill. A deployment and the command find the same, and no index is built again.
5. **A translation is otherwise what it was.** It is what a person reads on the page; an agent is told the original name and description; the words of an index are the original's; and the search across the packs reads a translation to judge a result and not to find one.

## Consequences

- A query in Korean of a pack written in English finds the skill whose translation says the job, first for four in five of the queries measured and on the page for all of them, and a deployment without an embedding model, or the command over a directory, finds it at all.
- A translation is the author's way to be found in a language: a title and a description that say the job in the words a user asks in. The guide says so.
- The description of `search_repo` no longer says that translations are excluded. It still asks for words in the original content's language, which is where a search is surest.
- A translation finds inside its own pack, where it stands beside the author's other skills. Across the packs, where a title and a description in thirty-two languages would be a place to put words for every query against other authors' packs, it finds nothing.
- The limits of the measurement: one pack, one embedding model, queries written by an agent, and Korean alone. A language written in the pack's script gains nothing.
- Rejected: the translations among the words of the index (a new version of every index for what a comparison at the query does, and a word of a translation would then count for a query in any language); comparing the translations with every query (measured above); only reordering what the words and the meaning found (the words alone would still find fragments); leaving out of the fusion what holds little of a query (the reader knows the order of the words' list and not what each entry holds, and it would change the search in the pack's own language); translating the query (a model call for every search).
- Not decided here: whether the search across the packs should find by translations, and translations of a document, which the format does not have.
