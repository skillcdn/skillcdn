# ADR-0143: After a first host of the skills extension was run, the document stays whole and the listing in path order

- Status: Accepted
- Date: 2026-12-04
- Builds on [ADR-0024](0024-skills-travel-through-the-mcp-skills-extension.md) (the skills extension), [ADR-0025](0025-a-skill-on-the-wire-is-assembled-from-its-sources.md) (the document) and [ADR-0125](0125-the-document-a-skill-is-served-as-stays-whole-and-check-says-when-it-is-more-than-a-tool-result-holds.md), whose point 4 it decides.

## Context

ADR-0125 left one question open until a host that implements the skills extension was run with a long document: whether the document a skill is served as is bounded. One was run on 2026-12-01, and its documentation read again on 2026-12-04 ([what one host does](../specs/tools.md#what-one-host-does-with-it)):

- It gives its model the document whole, after checking its size and digest: 61,510 bytes, the longest of the reference pack, arrived complete. It declines a `SKILL.md` over 1,000,000 bytes and cuts none.
- It lists the first 100 skills a server names, in the listing's order, and none after them.
- It gives its model one list of every skill of the session within a budget of characters; past it the names stay and descriptions are left out, so that a skill may be chosen by its name alone.
- It names a skill `<server>:<skill>`, the server as the person named the connection, which the server does not know.

The run raised what a server could do about each: bound the document, order the listing so that the first hundred are the ones that matter, warn in `check` about a host's limits, and name the host's command in what a client is told on connect.

## Decision

1. **The document is not bounded.** It goes on carrying the rules, the instructions and every included file whole, as ADR-0125 decided for the time being: the host that implements the extension takes it whole, and what was rejected there for a bound still holds. The open question of the format is closed.
2. **The listing stays in path order.** It is the order of the tools, the REST API and the command, and the same for every client. A mount that lists more than a host shows is narrowed by the address of a folder, which mounts that folder's skills alone.
3. **`check` and the connection instructions say nothing of a host.** No host's limit is compared with, as point 3 of ADR-0125 has it, and a client is not told a command that depends on the name a person gave the connection.
4. **The guides say what follows for a person:** that a host may show the first skills of a large pack only and a folder's address shows the rest, that a host names a skill after the connection, and that a skill's name says its job on its own, since its description may not reach the model.

## Consequences

- Nothing a deployment serves changes, and no digest moves.
- A pack of more than a hundred skills reaches such a host whole only folder by folder. Its author sees the count in `check`; nothing warns.
- A host that cuts a long document, should one appear, is a reason to decide point 1 again, on that run.
- Rejected:
  - an order of the listing set in the manifest, or one that takes a skill of each folder in turn: a second order beside the tools' and the REST API's, for one host's limit, which changes with its version;
  - a note of `check` for a mount of more than a hundred skills: a host's bound in the report, against ADR-0125;
  - `/<server>:<skill>` in the connection instructions: the server cannot know the first half.
