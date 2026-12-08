# ADR-0161: An answer across the packs is kept no longer than configured, and a repository made private leaves it at once

- Status: Accepted
- Date: 2026-12-08
- Amends point 3 of [ADR-0075](0075-a-search-across-the-packs-has-a-page-per-term-that-search-engines-may-list.md) (what an answer tells a cache in front); qualifies [ADR-0097](0097-a-result-across-the-packs-is-of-a-repository-the-git-host-showed-to-be-public-within-a-day.md) (a result is of a repository the host showed to be public) and builds on [ADR-0038](0038-the-git-hosts-events-end-what-is-remembered.md) (what the host announces ends what is remembered).

## Context

An answer of the search across packs is kept in each `api` process for `SEARCH_CACHE_SECONDS`, and the page of a term and `GET /api/v1/search` told a cache in front of the deployment the same, with `stale-while-revalidate` for as long again: such a cache could keep giving an answer for twice the time configured, and longer where the deployment did not answer its question in the meantime. ADR-0097 says that where the app is installed a repository made private closes at once. It did for its address, and not for the search: the process that received the event kept the answers that showed the repository, and the packs it had read for the next search, until their time was up.

## Decision

1. **A cache in front keeps an answer for the time configured and no longer**: `public, max-age=60, s-maxage=<seconds>`, without `stale-while-revalidate`. Where the deployment keeps nothing, `no-store`, as before.
2. **A repository the git host announces as made private or removed leaves the search of the process that received the event at once.** Once the database records it as public no longer, that process lets go of every answer it kept and of the packs it read for the next search, and an answer under way when the event came is given to whoever waits on it and kept for nobody. The next search reads the packs again.
3. **The other processes keep what they kept for the time configured**, as a cache in front does: the time an operator sets with `SEARCH_CACHE_SECONDS` bounds how long a repository made private can still be in an answer, everywhere. No process tells another; everything else an event ends is in the database already (ADR-0038).

## Consequences

- An operator who wants a repository made private gone from every answer sooner sets a shorter `SEARCH_CACHE_SECONDS`, and pays for it in searches; a single `api` process with no cache in front forgets it at once.
- A burst of such events lets go of the whole cache each time; they are rare, and the cache fills again from the next searches.
- A cache in front asks the deployment again once an answer's time is up, where it used to give the stale answer meanwhile: the first visitor after that waits for the search.
- Rejected: asking, for every answer a process gives from its cache, whether each of its packs is still searched (every process would read the packs searched again within a few seconds of the change, but a cache in front would still keep the answer for the time configured, so the bound would not change); a message from the process that received the event to the others (a channel between processes that a deployment of one does not need, for a bound the time configured already gives); forgetting only the answers that show the repository (an answer under way, and the packs read for the next search, would bring it back).
