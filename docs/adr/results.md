# Decisions: results

What an agent gets back from one read, over the MCP tools or printed by the `skillcdn` command: where a page of a skill ends, how much one result may weigh, and what a search and the kinds of work say of what they found.
How these pages are kept is in [README.md](README.md).

## ADR-0108, ADR-0124: Both routes bound a result in bytes, and the command prints a long skill in parts

Every bound on what reaches an agent is counted in bytes and kept in `core`: `MCP_RESULT_MAX_BYTES` for a tool result, `COMMAND_OUTPUT_MAX_BYTES` for one read of the `skillcdn` command.
The command prints a longer skill in parts, each a run of the pages a client reads over MCP, continued by their cursor, and a part says what a page says, in wording made once in `core`.
A program built on the reads adds no sentence of its own and reads where to continue from data; the listing is paged only for a caller that can ask for the next page; `--json` is the API's answer, outside the bound.
Why: hosts and clients cut silently what passes their bound, and count it in bytes, so a bound in characters lets multi-byte text through at several times the size; a part that says less than a page is read less far.
Rejected: a setting for the bound, since a host that needs less also cuts a page of a skill; offsets into the printed text as the cursor, since a part read after a push would continue another version unnoticed; paging the listing for every caller, since one with no command for the next page loses the rest.
Open: whether a smaller page should serve hosts whose bound is under a page; to be decided on runs with them.
Spec: [tools.md](../specs/tools.md), "Results and continuations"; [packages/cli/README.md](../../packages/cli/README.md), "Reading a pack" and "The reads as a library".

## ADR-0113, ADR-0118, ADR-0122, ADR-0123: A page of a skill ends where a reader can stop, on every route alike, and says how many follow

A skill's context is cut into pages in one place in `core`, so every route ends a page at the same point: between two blocks of Markdown where one is within reach, and never inside a line that fits a page.
The reach is counted in bytes, as the page is, and is capped at half of what the page could hold only for the text a page begins with.
A page says how many pages follow, at its head and at its end; the first page names what it shortened, a later page does not repeat the skill's facts, and `skillcdn check` shows an author where a page ends inside something.
Why: a page that ends anywhere leaves half a table, an example or a line that nothing on the next page repairs, and a reach counted in characters lets a page of three-byte text end half full; a reader told only that more follows stops early.
Rejected: a larger page, since it leaves little room under what clients cut, and a cut page loses text silently; `page 3 of 7`, since a page the response budget cuts short renumbers those before it; the runtime's segmenter for where a long line may be cut, since the command and a deployment run different versions of it.
Spec: [tools.md](../specs/tools.md), "Loading a skill" and "Results and continuations"; [skill-repo.md](../specs/skill-repo.md), "Checking a repository before pushing".

## ADR-0136, ADR-0141: A search says of a result only what is needed to choose, in a mount and across the packs alike

A search says of each result only what its reader chooses by, the start of its description and not the whole, the same inside a mount and across the packs; a document's sections stay, and a listing, which has no words to choose by, stays in full.
The tool and the command say the same and the tool takes no argument for more; the command prints everything on request.
A reader that runs a line is told the next step once, and a result across the packs is judged by the rule and the bounds of a search inside a mount (ADR-0138).
Why: a search's reader does one thing with the answer, choose a result or none, and most of what a search knows of a result is not what it chooses by; across the packs the address line already names the pack.
Rejected: the first result in full and the rest shorter, since place is not fit and the rest are read exactly when the first is wrong; fewer results on a page, since a page that ends before the one that fits costs a second search; an argument of the tool for everything, since every connection would carry it in the schema.
Open: whether a skill across the packs should be judged by the language its own folder declares, not its pack's root; left until it is seen to matter.
Spec: [tools.md](../specs/tools.md), "Browse and search", "How a result matches" and "Across every pack of a deployment".

## ADR-0137: One read says the kinds of work a pack has skills for, made from the answer that introduces it

The kinds of work a pack has skills for are one read, made in `core` from the answer that introduces a mount, with no search: a line for each folder of skills, by the first sentence of its description.
Where a first sentence ends is one rule in `core` for every script, which a README's table of skills shares.
The command and the library answer it and `skillcdn check` shows its lines; no MCP tool or REST route does, since the connection's instructions say the kinds themselves (ADR-0112).
Why: before searching, an agent needs to know whether a pack has a skill for a kind of work, and a search cannot say, since it answers with the nearest whether or not it fits.
Rejected: a manifest field for the sentence, one more thing to keep true beside the description.
Open: a pack nested two deep, whose first level describes nothing, has not been seen.
Spec: [tools.md](../specs/tools.md), "Connection and prompt".
