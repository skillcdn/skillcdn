# ADR-0144: A crawler's request to the REST API starts nothing

- Status: Accepted
- Date: 2026-12-04
- Builds on [ADR-0074](0074-a-crawlers-look-at-an-address-starts-nothing.md) (a crawler's look at an address starts nothing), whose points 3 and 4 it changes for the REST API; on [ADR-0086](0086-an-index-is-kept-while-a-ref-points-at-its-commit-or-it-was-read-lately.md) (a look that starts nothing keeps nothing); and on [ADR-0072](0072-the-worker-embeds-the-packs-first-and-the-rest-when-asked.md) (a search queues the embedding of a repository the worker does not embed unasked).

## Context

ADR-0074 stopped the pages from reading a repository for a crawler and left the REST API as it was: the API reads whatever it is asked about, for the people and the agents it is for, and robots.txt keeps crawlers out of it. A crawler that runs a page's script does not ask robots.txt on the script's behalf. The page it was given without the repository asks the REST API as a browser's would, under the crawler's own User-Agent, and the API resolves the address at the git host, indexes the commit, notes the index as read and, on a search, embeds the query and queues the repository's embedding. So a crawler that says what it is still added repositories to a deployment, and kept their indexes from being removed, through the one route the first decision had left open; on a public deployment a considerable share of the requests that read a repository over REST named themselves a crawler.

## Decision

1. **A request to the REST API that names itself a crawler, and presents nothing, starts nothing.** The reading of the User-Agent is the pages' (ADR-0074, point 1), on every route that reads an address. A request that presents a token of the deployment, or carries a session, is a program's or a person's, whatever it calls itself.
2. **It is answered from what the deployment holds.** The index of the commit where it is ready, else the commit before, as ADR-0068 serves it. Neither the request nor the reading starts indexing, the read is not noted on the index (ADR-0086, point 4), and a search is ranked by its words: no query is embedded, no result is reranked and no embedding is queued. The reader asks no model of an index that keeps no vectors, which is how the server hands it such a request's index.
3. **Where the deployment holds nothing to answer from, it says so: `403` with `mount.not_read`.** For a name it has not read, without a word to the git host; for a repository that is not public, which answers like a name never read; and for a commit that has no index and none before it. The message says that the request names itself a crawler and what gets the address read. Not `404`, which would tell a tool that the repository does not exist, and not `indexing`, which would have it wait for an index nobody is building.
4. **The MCP endpoint is unchanged**, and so is everything for a request that does not name itself a crawler.

## Consequences

- A crawler that runs the pages' script adds no repository to a deployment, moves no index on and keeps none from being removed. What is indexed is what people and agents opened, and what the operator lists, as ADR-0074 meant.
- A person whose browser is taken for a crawler no longer has the page of an address the deployment has not read filled in through the REST API, which ADR-0074's point 3 said they would: they see what is held, or the refusal with its reason, in their language. The detector goes by what a client calls itself, so this is a browser or a tool whose name says crawler.
- A tool whose User-Agent says crawler, a product name that ends in "bot" for one, is refused what was never read and told why. It names itself otherwise or presents a token.
- A search an index without vectors answers asks no model in any deployment or command. No store is built that way where a reranker is at hand, apart from this.
- Rejected: leaving the REST API as it was (a script asks no robots.txt, and the cost is the deployment's); answering a name not read with `404` or with `indexing` (point 3); telling a crawler by anything but its own word, a fingerprint, a challenge or a sign-in (the deployment serves anyone without an account, and ADR-0074 chose to take a crawler that passes for a browser for a person).
