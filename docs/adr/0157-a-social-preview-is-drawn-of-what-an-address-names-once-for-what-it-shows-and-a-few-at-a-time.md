# ADR-0157: A social preview is drawn of what an address names, once for what it shows, and a few at a time

- Status: Accepted
- Date: 2026-12-08
- Amends [ADR-0032](0032-social-previews-are-drawn-by-the-server-for-each-address.md) (the social preview of an address is drawn by the server); builds on [ADR-0075](0075-a-search-across-the-packs-has-a-page-per-term-that-search-engines-may-list.md) (only so many searches at once, the rest told to come back).

## Context

ADR-0032 draws the card of an address when it is asked for and keeps the last 256 drawn, each under a key made of the request: the language, the address with its path, the commit, the skill asked for and how far the index was. A path below the repository was drawn whether or not the commit has such a folder, since the overview of a folder that holds nothing is an empty overview and not a failure, and a skill named while the index was not ready drew the repository's card under a key of its own. So the cards of one repository were as many as the ways of writing a request for them, each drawn anew. Drawing is the heaviest thing a page does on the server, the PNG was encoded on the process's main thread, and nothing bounded how many were drawn at once.

## Decision

1. **A card is drawn of what the address names.** The repository always has one. A folder of it has one once the index of the commit is ready and lists a skill, a document or a folder under it; before that, and for a folder that holds nothing, the answer is `404`, as for a repository the deployment has not read.
2. **A card is named by what it shows.** The words the build writes for it and the picture it names, with the commit it was drawn from, are its key and its ETag. Requests that would draw the same picture share it, however the address or the query was written.
3. **A process draws only so many cards at once**, `SOCIAL_CARD_CONCURRENCY`, two unless the operator says otherwise. A card that is neither kept nor being drawn is refused past that with `503 social.busy`, `retry-after` and `no-store`, as a search is; a request for a card being drawn waits for it. The PNG is encoded on the canvas library's thread pool, not on the main thread.

What a valid card looks like does not change.

## Consequences

- The cards of a repository are bounded by what its commits hold, the languages of the pages and its skills, not by the requests made for them.
- A link to a folder shared while its commit is first indexed unfurls without the folder's card; the next unfurl after the index is ready has it.
- A burst of different cards is answered in part with `503`; an unfurler that asks again gets the card once a draw is free.
- Rejected: drawing a folder's card before the index can say the folder exists (the names nobody wrote are what had to stop); queueing a card past the bound instead of refusing it (a request would hold its connection for the draws ahead of it, and nothing would bound the queue); a worker thread for the whole draw (the bound and the encoding off the main thread are enough, and no other route needs one).
