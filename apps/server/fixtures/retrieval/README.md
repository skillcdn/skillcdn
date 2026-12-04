# The retrieval evaluation sets

Questions with the sections that answer them, asked of the fixture packs beside this directory, so that a change to the word rules, to the ranking or to a model is measured against numbers rather than judged by eye (ADR-0063). There are two sets: `questions.json`, asked of the `document-pack` fixture in [`../.repositories/document-pack/`](../.repositories/document-pack/), the handbook of a fictional product in English and of a fictional office in Korean; and `multilingual-questions.json`, asked of the `multilingual-pack` fixture in [`../.repositories/multilingual-pack/`](../.repositories/multilingual-pack/), the library of an invented federation in six languages, in the vocabulary of research and defense documents ([the second set](#the-second-set-six-languages-two-domains)).

A set holds one entry per question: its `id`, the `language` it is written in, the `query` as a person would type it, and `answers`, the sections that answer it, each as the repository-root `path` of the document and the `heading` path of the section as a search result names it. A question may have several acceptable answers when the pack says the same thing in two places. The second set adds to each question its `kind` and its `domain`, and to each answer the `language` of the document, so that the report can group by them. Some questions deliberately use other words than the documents (a synonym, an abbreviation), so that search by words alone does not score perfectly: that gap is what search by meaning is measured on.

What is measured, by `src/retrieval/evaluate.ts`, over the first page of five results:

| Number | Meaning |
|---|---|
| file@1 | The first result is a document that answers the question. |
| file@5 | A document that answers the question is on the page. |
| section@1 | For the answering document, the first section it names is the answering section. |
| section@2 | The answering section is among the first two it names. |

`src/retrieval.test.ts` runs both sets over their fixtures with the command's index in memory and holds the numbers at floors a little under what the lexical search reached when each set was written; `src/retrieval.int.test.ts` runs the first set against a deployment's index in PostgreSQL and checks that both answer the same. To see the numbers:

```sh
pnpm --filter @skillcdn/server run eval:search
pnpm --filter @skillcdn/server run eval:search fixtures/.repositories/multilingual-pack fixtures/retrieval/multilingual-questions.json
```

The lexical baseline of the first set (2026-10-30, reading rules version 13, each word weighed by its rarity among the entries searched, [ADR-0069](../../../../docs/adr/0069-a-word-of-a-query-weighs-by-its-rarity-among-the-entries-searched.md), and the headings of a document weighed above its body):

| | n | file@1 | file@5 | section@1 | section@2 |
|---|---|---|---|---|---|
| en | 35 | 91% | 100% | 97% | 100% |
| ko | 25 | 100% | 100% | 88% | 100% |
| all | 60 | 95% | 100% | 93% | 100% |

When the set was written, under version 11 of the rules with every word equal and the server's steep field weights, the words reached the first document for 76% of the English and 88% of the Korean questions; the weighing by rarity and the flatter field weights account for the rest. Version 13 (2026-10-30) weighs the words of a heading between the description and the body, so that a code quoted verbatim finds the section headed by it before a shorter document that lists the code in a table; `en-35` asks for such a code, which a shorter document's release notes also mention once, and the version before answered the release notes first. The numbers of version 12 on the 59 questions before it were the same percentages, and so are those of version 14 (2026-11-11), under which a token joined by slashes or dots is a word beside the words it joins ([ADR-0078](../../../../docs/adr/0078-a-word-joined-by-slashes-or-dots-is-a-word-beside-its-parts.md)). The first set is small and its questions are written by the same hands as its documents, so the numbers say what search by words alone does on a pack that is written for it; they are the baseline the models of phase B are compared against, not a claim about search in general.

### The second set: six languages, two domains

The installations this project is also made for run on closed networks, and what they index is the documents of research institutes and of defense and public bodies: terms a layperson does not know, abbreviations, specification and stock numbers, material and chemical names, several languages, and English codes inside every one of them. The first set reaches none of that. The `multilingual-pack` fixture is such a library, invented from end to end: the Vendrel Federation, a fictional federation with six official languages, keeps the documents of one research institute and one formation of its fictional defense force per language, each written in that language about its own subjects, so that no document is a translation of another and every fact lives in one place. Forty-eight documents of eight to ten sections each, 478 sections in all, under `en/`, `ko/`, `ja/`, `zh/`, `de/` and `ru/`, every folder with a manifest declaring its language and a map.

Two domains, four documents of each per language. Research: laboratory access, samples and reagents, calibration and inspection cycles, reference materials, data handling tiers and the transfer across an air gap, procurement codes, publication clearance, safety, test methods, quality systems, cleanrooms, hazardous chemicals, gas cylinders and cryogenics, vacuum equipment, radiation and laser safety. Defense: maintenance levels, stock numbers and requisitions, test and evaluation, radio voice procedure, ammunition storage, range safety, requirements and acquisition, supply classes, vehicle inspection and fuel, field sanitation and water, map reading, communications equipment care, the vocabulary of C4I, ISR and electronic warfare, IFF and TACAN, training and evaluation, CBRN protection, standards and specifications, medical service and MEDEVAC, field camp power and water, quality inspection and acceptance, equipment storage and preservation, field fortification and camouflage, military transport and the fuel service. The rule for the defense documents is that they stay at the level that is public: the same kind of content is found in published field manuals and doctrine, on official sites and in press releases, in public standards, acquisition glossaries and ordinary books. The dispositions, strength or vulnerabilities of any real unit, non-public figures of any real system, real security, authentication or cryptographic procedures, real operations and real people are not in them, and every system carries an invented designation. Codes follow invented schemes (defense standards `VDS nnnn`, stock numbers with the bureau code 81, forms, sample and certificate numbers), each code in one document of the whole pack, and the ranges differ per language.

The 180 questions, 30 per language, are of three kinds. A `paraphrase` question (108) is in the language of its document and in other words than the section: an everyday word for the technical term, an abbreviation spelled out or the term abbreviated, the consequence of a rule instead of its words; these are what search by meaning is measured on in each language. An `exact-term` question (36) carries a code, a number, a form or a designation exactly as the document writes it; the words should win these, and the fusion with meaning must not lose them. A `cross` question (36) is written in another language than its document, with no code in it, six per document language and every ordered pair of languages used once; words alone cannot answer them, so what they measure is meaning alone. The documents were written by six runs from one brief, one language each; the questions by other runs that read only the documents, one run per language for the paraphrase and exact-term questions and one per domain for the cross questions; and two further runs checked every question against all 24 documents of its domain for a wrong or a shared answer. No hand that wrote a document wrote a question about it.

The lexical baseline (2026-10-30, reading rules version 13, each word weighed by its rarity among the entries searched and a hyphenated code a word of its own, [ADR-0069](../../../../docs/adr/0069-a-word-of-a-query-weighs-by-its-rarity-among-the-entries-searched.md), and the headings of a document weighed above its body), by the language of the question, by kind and by domain. When the set was written, under version 11 with every word equal, the words reached the first document for 40% of the questions, the page for 67%, and the first document for 42% of the codes asked verbatim; version 12, with the rarity weighing and before the headings weighed, reached the first document for 58% and the page for 77%, and version 13 moves one question in each direction (Chinese up one, German and Russian down one), the page unchanged. Version 14 (2026-11-11, a token joined by slashes or dots a word beside the words it joins, [ADR-0078](../../../../docs/adr/0078-a-word-joined-by-slashes-or-dots-is-a-word-beside-its-parts.md)) moves one Chinese question from first to the page: its document writes dotted names, whose parts make it a few words longer, and it loses a near tie; the table is version 14's. The set holds no question that asks for one word of a joined term, which is what that version is for.

| | n | file@1 | file@5 | section@1 | section@2 |
|---|---|---|---|---|---|
| en | 30 | 57% | 77% | 47% | 57% |
| ko | 30 | 53% | 80% | 60% | 60% |
| ja | 30 | 63% | 77% | 50% | 60% |
| zh | 30 | 63% | 77% | 60% | 67% |
| de | 30 | 40% | 73% | 40% | 43% |
| ru | 30 | 63% | 77% | 50% | 57% |
| paraphrase | 108 | 66% | 95% | 53% | 63% |
| exact-term | 36 | 86% | 97% | 97% | 97% |
| cross | 36 | 0% | 0% | 0% | 0% |
| research | 90 | 57% | 77% | 46% | 52% |
| defense | 90 | 57% | 77% | 57% | 62% |
| all | 180 | 57% | 77% | 51% | 57% |

What the words alone say here. Across languages they answer nothing, as expected: a cross question shares no word with its document, and the whole of that row is what meaning has to add. The codes asked verbatim are first for 86% of the questions and on the page for 97%: a code is one word that one document holds, and it decides; under version 11 the parser cut `OIW-PV-120` into `oiw`, `pv` and `-120`, which are common where the code is unique, and the ranking counted occurrences and knew nothing of rarity, so the prefix every defense document repeats outweighed the number next to it. German reaches two questions in five first and three in four on the page, Russian two in three and three in four: these languages are read without a stemmer, so a compound does not match its parts and an inflected form does not match another; their function words no longer lift the maps above the answer, since a word every document repeats weighs next to nothing. Japanese and Chinese are matched by pairs of characters, reach three questions in four on the page and name the answering section first for half to six in ten of them: the common pairs weigh little now, and what remains is the pairs a question shares with several sections of its document. The English questions, written in other words on purpose, are first for six in ten and on the page for three in four. What the words still miss is the paraphrase, by design: the everyday word for the technical term, the abbreviation spelled out, which is what meaning is measured on. The floors in `src/retrieval.test.ts` are a little under these numbers; what the models reached on the same questions, over the words of version 11, is below.

### The specification pack: questions made from the pack

A third pack, `specification-pack`, is an invented specification laid out as the format asks of a long original ([document packs](../../../../docs/specs/skill-repo.md#document-packs)): clauses under their numbers in chapter folders with maps, a table of 120 codes in three files, twelve definitions in a notation of its own, and an index. It has no list of questions: `src/specification.test.ts` makes them from the pack, as they can be made from any pack, the number of every numbered heading, the heading whole, the name of every table, the identifier of every definition, and every word that stands only inside a term a table joins with slashes or dots. It holds, with the search by meaning on and an embedder that knows nothing of numbers and names, that each number, table and definition is answered first by a file one of whose headings names it, as by the words alone ([ADR-0079](../../../../docs/adr/0079-a-query-of-identifiers-alone-is-ranked-by-its-words.md)), that a joined term is found by one of its words ([ADR-0078](../../../../docs/adr/0078-a-word-joined-by-slashes-or-dots-is-a-word-beside-its-parts.md)), and that a question in other words is still answered by its meaning.

### What the models measured

The two profiles of [ADR-0065](../../../../docs/adr/0065-meaning-search-runs-on-open-weight-models-served-beside-the-image.md), its two alternatives and the candidates of the re-measurement were run over both sets with llama.cpp's server from GGUF files on one machine, an eight-core desktop CPU and a consumer GPU with 8 GB of memory, 2 GB of which the desktop holds ([the inference server](../../../../deploy/README.md#the-inference-server-and-the-model-profiles)), by `pnpm --filter @skillcdn/server run eval:search` given the servers (`--embeddings-url`, `--embeddings-model`, `--reranker-url`, `--reranker-model`, `--instruction`, `--dimensions`): the first set on 2026-10-21 and both sets on 2026-10-23, and a configuration measured on both days agrees to a question. The Qwen3 embedders and the harrier models took the query instruction of `.env.example`, KURE-v1 none; a reranker scored ten candidates, or five where the table says so, with a timeout long enough to always answer. The candidates: harrier-oss-v1-0.6b and harrier-oss-v1-270m (MIT, last-token pooling, 1024 and 640 dimensions), which have no official GGUF and were converted here with the current llama.cpp, the 270M one with the tokenizer model file of its Gemma 3 base, which its own repository does not ship; the 4B embedder in 8 bits; and Qwen3-Reranker-4B from a GGUF whose header carries the reranking metadata (`qwen3.pooling_type`, `tokenizer.chat_template.rerank`), which a probe confirmed scores an answering passage near 1 and an unrelated one near 0. The embedding times are for the sections of a set on a server that holds only that model; the 4B embedder in 8 bits had 6 GB of GPU memory and ran several times slower than its size predicts, which the times show.

On the first set (59 questions, 105 sections): percentages over all questions, then the 25 Korean ones; the mean time of a search per question. One question is about two points. The model rows were measured over the words of version 11 of the reading rules, with every word equal; the words of version 12, weighed by rarity ([ADR-0069](../../../../docs/adr/0069-a-word-of-a-query-weighs-by-its-rarity-among-the-entries-searched.md)), are the second row, and the fusion with meaning inherits them without being measured again here.

| Configuration | file@1 | file@5 | section@1 | section@2 | ko file@1 | ko section@1 | embedding | search |
|---|---|---|---|---|---|---|---|---|
| words alone, as the model rows had them (version 11, every word equal) | 81% | 100% | 85% | 100% | 88% | 76% | | 5 ms |
| words alone, version 12, weighed by rarity (2026-10-23) | 95% | 100% | 93% | 100% | 100% | 88% | | 4 ms |
| base embedder, Qwen3-Embedding-0.6B (Q8_0), CPU | 93% | 100% | 90% | 100% | 100% | 84% | 27 s | 100 ms |
| base embedder with its reranker, Qwen3-Reranker-0.6B (Q8_0), CPU | 93% | 98% | 90% | 98% | 96% | 84% | | 5.3 s |
| base embedder with bge-reranker-v2-m3 (Q8_0), CPU | 93% | 98% | 90% | 98% | 100% | 84% | | 2.5 s |
| KURE-v1 with bge-reranker-v2-m3, five candidates, CPU | 95% | 100% | 95% | 98% | 100% | 96% | | 1.2 s |
| base embedder, GPU | 93% | 100% | 93% | 100% | 100% | 92% | 1 s | 20 ms |
| base embedder with its reranker, GPU | 93% | 98% | 93% | 98% | 96% | 92% | | 0.4 s |
| base embedder with bge-reranker-v2-m3, GPU | 93% | 98% | 93% | 98% | 100% | 92% | | 0.35 s |
| base embedder (CPU) with Qwen3-Reranker-4B (Q8_0), GPU | 95% | 100% | 90% | 100% | 100% | 84% | | 1.0 s |
| quality embedder, Qwen3-Embedding-4B (Q8_0), GPU | 93% | 100% | 92% | 100% | 96% | 92% | 30 s | 34 ms |
| quality embedder in four bits, Qwen3-Embedding-4B (Q4_K_M), GPU | 93% | 100% | 90% | 98% | 96% | 92% | 4 s | 29 ms |
| quality profile in four bits, both 4B models (Q4_K_M), GPU | 93% | 100% | 90% | 98% | 96% | 92% | | 1.1 s |
| KURE-v1 (Q8_0), CPU | 95% | 100% | 95% | 98% | 100% | 96% | 19 s | 41 ms |
| KURE-v1 with Qwen3-Reranker-0.6B, CPU | 95% | 100% | 95% | 98% | 100% | 96% | | 5.4 s |
| KURE-v1 with bge-reranker-v2-m3, GPU | 95% | 100% | 95% | 98% | 100% | 96% | | 0.37 s |
| KURE-v1 (CPU) with Qwen3-Reranker-4B (Q8_0), GPU | 97% | 100% | 95% | 98% | 100% | 96% | | 0.7 s |
| harrier-oss-v1-0.6b (Q8_0), CPU | 95% | 100% | 97% | 100% | 100% | 100% | 27 s | 102 ms |
| harrier-oss-v1-0.6b, GPU | 95% | 100% | 97% | 100% | 100% | 100% | 1 s | 18 ms |
| harrier-oss-v1-0.6b with Qwen3-Reranker-0.6B, GPU | 95% | 100% | 97% | 100% | 100% | 100% | | 0.4 s |
| harrier-oss-v1-0.6b with bge-reranker-v2-m3, GPU | 93% | 100% | 97% | 100% | 100% | 100% | | 0.1 s |
| harrier-oss-v1-0.6b (CPU) with Qwen3-Reranker-4B (Q8_0), GPU | 97% | 100% | 97% | 100% | 100% | 100% | | 0.75 s |
| harrier-oss-v1-270m (Q8_0), CPU | 63% | 98% | 71% | 86% | 64% | 64% | 7 s | 34 ms |
| harrier-oss-v1-270m with Qwen3-Reranker-0.6B (GPU) | 83% | 100% | 76% | 90% | 84% | 64% | | 0.15 s |

On the second set (180 questions, 508 sections with the maps): percentages over all questions, then the first result over the paraphrase, the exact-term and the cross questions, and the page over the German ones; the time of embedding the sections on a server that holds only that model, and the mean time of a search.

| Configuration | file@1 | file@5 | section@1 | section@2 | paraphrase file@1 | exact-term file@1 | cross file@1 | de file@5 | embedding | search |
|---|---|---|---|---|---|---|---|---|---|---|
| words alone, as the model rows had them (version 11, every word equal) | 40% | 67% | 34% | 47% | 53% | 42% | 0% | 40% | | 17 ms |
| words alone, version 12, weighed by rarity (2026-10-23) | 58% | 77% | 51% | 57% | 68% | 86% | 0% | 73% | | 19 ms |
| base embedder, Qwen3-Embedding-0.6B (Q8_0), CPU | 56% | 84% | 59% | 67% | 80% | 33% | 6% | 83% | 350 s | 142 ms |
| base embedder with its reranker, Qwen3-Reranker-0.6B (Q8_0), CPU | 75% | 91% | 68% | 76% | 73% | 72% | 83% | 87% |  | 9.8 s |
| base embedder with bge-reranker-v2-m3 (Q8_0), CPU | 77% | 91% | 68% | 76% | 80% | 69% | 75% | 83% |  | 4.6 s |
| base embedder with bge-reranker-v2-m3, five candidates, CPU | 73% | 84% | 59% | 67% | 87% | 61% | 44% | 83% | | 2.5 s |
| KURE-v1 with bge-reranker-v2-m3, five candidates, CPU | 79% | 92% | 68% | 78% | 84% | 81% | 61% | 93% | | 2.3 s |
| base embedder, GPU | 56% | 86% | 59% | 68% | 80% | 33% | 6% | 83% | 8 s | 38 ms |
| base embedder with its reranker, GPU | 75% | 91% | 68% | 76% | 74% | 69% | 83% | 83% | | 0.24 s |
| base embedder with bge-reranker-v2-m3, GPU | 76% | 91% | 68% | 76% | 80% | 67% | 75% | 83% | | 0.17 s |
| base embedder (CPU) with Qwen3-Reranker-4B (Q8_0), GPU | 78% | 93% | 68% | 76% | 77% | 72% | 86% | 87% | | 1.2 s |
| quality embedder, Qwen3-Embedding-4B (Q8_0), GPU | 54% | 86% | 61% | 71% | 77% | 33% | 6% | 90% | 132 s | 50 ms |
| quality embedder (Q8_0) with bge-reranker-v2-m3, GPU | 77% | 96% | 72% | 81% | 79% | 67% | 83% | 97% | | 0.2 s |
| quality embedder in four bits, Qwen3-Embedding-4B (Q4_K_M), GPU | 55% | 87% | 64% | 72% | 78% | 33% | 8% | 90% | 40 s | 47 ms |
| quality profile in four bits, both 4B models (Q4_K_M), GPU | 79% | 94% | 75% | 82% | 75% | 78% | 94% | 90% | | 1.2 s |
| KURE-v1 (Q8_0), CPU | 59% | 92% | 68% | 78% | 80% | 50% | 8% | 93% | 207 s | 67 ms |
| KURE-v1 with bge-reranker-v2-m3, GPU | 82% | 98% | 76% | 84% | 81% | 89% | 81% | 93% |  | 291 ms |
| KURE-v1 (CPU) with Qwen3-Reranker-4B (Q8_0), GPU | 82% | 97% | 76% | 83% | 79% | 81% | 94% | 93% | 207 s | 1.1 s |
| harrier-oss-v1-0.6b (Q8_0), CPU | 54% | 82% | 60% | 67% | 75% | 47% | 0% | 80% | 352 s | 143 ms |
| harrier-oss-v1-0.6b, GPU | 54% | 81% | 59% | 66% | 75% | 47% | 0% | 80% | 8 s | 37 ms |
| harrier-oss-v1-0.6b with Qwen3-Reranker-0.6B, GPU | 80% | 92% | 71% | 78% | 81% | 89% | 67% | 73% | | 0.25 s |
| harrier-oss-v1-0.6b with bge-reranker-v2-m3, GPU | 79% | 91% | 71% | 78% | 80% | 89% | 67% | 70% | | 0.18 s |
| harrier-oss-v1-0.6b (CPU) with Qwen3-Reranker-4B (Q8_0), GPU | 81% | 91% | 70% | 77% | 85% | 86% | 64% | 77% |  | 1.3 s |
| harrier-oss-v1-270m (Q8_0), CPU | 37% | 74% | 27% | 44% | 51% | 31% | 0% | 70% | 82 s | 55 ms |
| harrier-oss-v1-270m with Qwen3-Reranker-0.6B (GPU) | 46% | 73% | 28% | 43% | 59% | 44% | 8% | 67% | | 0.26 s |

What it says. On the handbook of the first set, written in the language of its questions, meaning lifts the first result from 81% to 93% or more and a reranker changes a question or two. On the second set the reranker is the lever: every embedder reaches the first answering document for 54% to 56% of the questions on its own and for 75% to 82% with a reranker, the questions in another language than their document go from 6% to between 67% and 94%, and the codes asked verbatim, which the fusion of words and meaning had pushed from 42% down to 33%, come back to between 67% and 89%. The embedders differ in character more than in level: the Qwen3 embedders carry a question across languages (53% of the cross questions on the page before any reranker) and lose the codes (33%); harrier-oss-v1-0.6b keeps the codes (47% first, 94% on the page) and the sections (97% first on the first set, the best of all), and does not cross languages at all (17% on the page); KURE-v1 is the best embedder alone on both sets (95% and 59% first, 92% of the second set on the page) and with a reranker the best configuration measured: with bge-reranker-v2-m3 82% of the second set first and 98% on the page, 89% of the codes and 81% of the cross questions, at a quarter of a second; with the 4B reranker 94% of the cross questions, at a second. The 4B embedder is the 0.6B's equal on both sets, in eight bits as in four, at four to five times the embedding time, and on this GPU it ran starved of memory; the 4B reranker is two to three points better than the 0.6B reranker on the second set and one question on the first, at four to five times the time of a search. harrier-oss-v1-270m ranks below the words alone on both sets as converted here, so its public score does not carry over to sections of this length, or its conversion loses something; either way it is not a candidate. On a GPU the 0.6B reranker and bge-reranker-v2-m3 cost a quarter of a second a search and the 4B reranker a second; on a CPU the 0.6B reranker costs five seconds a search on the first set and ten on the second, whose sections are longer, and bge-reranker-v2-m3 two and a half and four and a half, all past the default `RERANKER_TIMEOUT_MS`; given five candidates instead of ten, bge-reranker-v2-m3 on the CPU keeps most of the gain, 79% of the second set first with KURE-v1 and 73% with the base embedder, at two to three seconds a search, within the default timeout. Embedding the second set's 508 sections took the 0.6B embedder six minutes on the CPU and eight seconds on the GPU, KURE-v1 three and a half minutes on the CPU.

What follows for a deployment is a recommendation dated 2026-10-23, no more ([ADR-0067](../../../../docs/adr/0067-the-quality-profile-is-the-base-embedder-with-the-4b-reranker.md)): the numbers are from one machine, an eight-core desktop CPU and an 8 GB GPU that the desktop shared, over two invented packs, with KURE-v1 from a community conversion and the harrier models from conversions made here, enough to rank the candidates against each other and not to promise a deployment its numbers, which it measures on its own packs with the same command before it changes a model. With that said: the base profile holds, the 0.6B embedder with its reranker wherever a GPU runs it, since on a pack in several languages or full of codes the reranker is worth twenty points of the first result and on a handbook it costs a quarter of a second and nothing else. On CPUs alone the choice is between the embedder by itself, a search in tens of milliseconds, and bge-reranker-v2-m3 given `RERANKER_CANDIDATES` of five, two to three seconds a search for most of those twenty points, within the default `RERANKER_TIMEOUT_MS`. The quality profile is the base embedder with Qwen3-Reranker-4B, not the 4B embedder: in eight bits on a GPU with 6 GB free, in four bits beside the embedder in 4 GB. KURE-v1 measured best on both sets alone and with either reranker, so it is the embedder to prefer where its terms suit, no instruction and an input of 8192 tokens, on CPUs alone and wherever the packs are Korean above all; harrier-oss-v1-0.6b, converted to GGUF with the current llama.cpp and served as the base embedder is, where the packs are each in one language and full of codes and designations. The 4B embedder and harrier-oss-v1-270m are not recommended for anything measured here.

### How a match was measured

A search says which of its results match the query closely, and says so when none does ([ADR-0138](../../../../docs/adr/0138-a-search-says-which-of-its-results-match-closely-and-says-so-when-none-does.md), [how a result matches](../../../../docs/specs/tools.md#how-a-result-matches)). What it says was measured on 2026-12-01 on the same machine, with two embedders and two rerankers served by llama.cpp on its GPU, by the same command given the questions of the other set as the ones a pack does not answer, from `apps/server`:

```sh
pnpm --filter @skillcdn/server run eval:search fixtures/.repositories/document-pack fixtures/retrieval/questions.json \
  --foreign fixtures/retrieval/multilingual-questions.json \
  --embeddings-url <url> --embeddings-model <model> --near 0.6 --far 0.45 \
  --reranker-url <url> --reranker-model <model> --relevant 0.5 --irrelevant 0.01
```

Each run says, of the pack's own questions and of the foreign ones, on how many first pages of five a result was a close match and on how many the search said that nothing matches closely, and where the tenth, the middle and the ninetieth of a hundred stand among the nearest similarities and the reranker's highest scores. Without the four bounds it says the last alone, which is how the bounds of a model are read: near where the foreign questions end, far under where its own begin. A bound that begins with a minus is written with `=`, as `--irrelevant=-9`.

Where the numbers stood, the nearest similarity of a first page and the highest score of a reranker on it:

| Model | first set, its own questions: tenth, middle | first set, foreign: middle, ninetieth | second set, its own: tenth, middle | second set, foreign: middle, ninetieth |
|---|---|---|---|---|
| Qwen3-Embedding-0.6B (Q8_0), similarity | 0.53, 0.67 | 0.42, 0.50 | 0.47, 0.58 | 0.42, 0.52 |
| KURE-v1 (Q8_0), similarity | 0.58, 0.67 | 0.44, 0.53 | 0.51, 0.60 | 0.48, 0.56 |
| Qwen3-Reranker-0.6B (Q8_0), a probability | 0.88, 1.00 | 0.00, 0.01 | 0.04, 0.99 | 0.01, 0.37 |
| bge-reranker-v2-m3 (Q8_0), a logit through this server | 0.41, 3.40 | -9.28, -6.74 | -5.40, -0.73 | -6.99, -2.22 |

What the search then said, with a section near from 0.60 and a result far under 0.45 for both embedders, relevant from 0.5 and irrelevant under 0.01 for the Qwen3 reranker, and relevant from 0 and irrelevant under -9 for bge-reranker-v2-m3: the share of the questions whose first page held a close match, and the share told that nothing matches closely.

| Configuration | first set, its own: close | told none | first set, foreign: close | told none | second set, its own: close | told none | second set, foreign: close | told none |
|---|---|---|---|---|---|---|---|---|
| words alone | 55% | 0% | 0% | 0% | 7% | 0% | 8% | 0% |
| Qwen3-Embedding-0.6B | 88% | 0% | 1% | 73% | 44% | 3% | 8% | 47% |
| Qwen3-Embedding-0.6B with Qwen3-Reranker-0.6B | 98% | 2% | 2% | 96% | 83% | 6% | 13% | 67% |
| KURE-v1 | 97% | 0% | 0% | 50% | 49% | 1% | 12% | 17% |
| KURE-v1 with bge-reranker-v2-m3 | 98% | 0% | 0% | 75% | 64% | 1% | 12% | 30% |

The reference pack of skills, [`skillcdn/skills`](https://github.com/skillcdn/skills) as it was that day (35 skills, 89 documents, 1,988 sections, written in English with a Korean translation of every skill's title and description), was asked 112 queries of the kind an agent types before a job, in English and in Korean, 60 for a job a skill of the pack does and 52 for a job none does. The queries name the skills of another repository and are not kept here. The share of the first pages that held a skill and were told that no skill among them matches closely, the pages told that nothing matches among them:

| Configuration | English, a skill does the job (22) | English, none does (25) | Korean, a skill does the job (38) | Korean, none does (27) |
|---|---|---|---|---|
| words alone | 0% | 52% | 0% | 0% |
| Qwen3-Embedding-0.6B | 0% | 60% | 5% | 67% |
| Qwen3-Embedding-0.6B with Qwen3-Reranker-0.6B | 0% | 76% | 3% | 78% |
| KURE-v1 | 0% | 56% | 11% | 70% |
| KURE-v1 with bge-reranker-v2-m3 | 0% | 56% | 11% | 63% |

What it says. The search does not say of a fitting question that nothing matches but for a few in a hundred, the most with a reranker's no on the second set, where a reranker also misplaces the most. What it says of the questions a pack does not answer depends on what it has: by words alone nothing of a pack of documents, since a document is never held against its words; with an embedder alone, half to three quarters of the questions of another pack on a handbook and fewer in a pack of many languages; with a reranker, most. In the pack of skills a job no skill does is told so for five to eight in ten, by words alone where the query is in the pack's language and by meaning where it is not, the rest being jobs whose words some passage of a skill happens to hold, and a Korean query that a skill does answer is told so for three to eleven in a hundred: a title of a task with words of its own, or a job said in words the description holds in neither language. A query whose answer is in the pack in other words than its own, and in another language, is where every layer is least sure, and where a reranker earns its seconds.

What follows for a deployment is a recommendation dated 2026-12-01, no more, from one machine, these model files and these packs: the bounds above for the four models measured ([the deployment contract](../../../../deploy/README.md#what-the-numbers-of-a-model-mean)), and for every other model its own, read with the same command on the deployment's own packs before they are set.

### How a query in another language was measured

A query in another language than the pack's finds a skill by its translations as well ([ADR-0146](../../../../docs/adr/0146-a-query-in-another-language-than-the-packs-finds-a-skill-by-its-translations.md)). The reference pack of skills as it was on 2026-12-04 (36 skills, 89 documents) was asked the 60 queries above that a skill of the pack answers, a page of five, with Qwen3-Embedding-0.6B and no reranker. How many had a skill that does the job first, among the first three and on the page:

| Configuration | Korean (38): first | first three | on the page | English (22): first | first three | on the page |
|---|---|---|---|---|---|---|
| words alone, as it was | 9 | 11 | 11 | 21 | 22 | 22 |
| words alone, with the translations | 20 | 35 | 37 | 21 | 22 | 22 |
| words and meaning, as it was | 20 | 34 | 37 | 22 | 22 | 22 |
| words and meaning, with the translations | 31 | 38 | 38 | 22 | 22 | 22 |

The first set and the second answer as they did, since their documents carry no translations: 57 of 60 and 121 of 180 answering documents first by words and meaning, before and after. By words alone, 26 pages of the 38 Korean queries hold a close match where 12 did.

Where the meaning is searched, the translations put skills on the pages of which the search said nothing, neither that they match nor that they do not: found by a translation that holds a quarter to two thirds of the query, and with no section among the forty the index answered. A page says that no skill matches only where every skill of it is loose, so fewer pages said it. A skill of a page that is not among those sections is therefore asked for under its own folder and judged by the meaning as every result is ([ADR-0147](../../../../docs/adr/0147-a-skill-of-a-page-that-the-nearest-sections-leave-out-is-asked-for-under-its-own-folder.md)). The same pack and queries, with near from 0.60 and far under 0.45: the first pages told that no skill matches, either sentence counted, and the skills of the 65 Korean pages of which nothing is said.

| Configuration | Korean, a skill does the job (38): told so | Korean, none does (27): told so | skills nothing is said of | English, none does (25): told so |
|---|---|---|---|---|
| words and meaning, as it was | 2 | 18 | 42 | 16 |
| with the translations | 0 | 13 | 103 | 16 |
| with the translations, a skill asked for under its own folder | 1 | 16 | 77 | 16 |

The pages hold the same results in the same order, and no skill that does the job of a query became loose. The two Korean pages that are not told so again each hold a skill between the two bounds, found by one common word of the query.

Everything here is invented: neither pack describes a real product, company, institute, force, unit or person.
