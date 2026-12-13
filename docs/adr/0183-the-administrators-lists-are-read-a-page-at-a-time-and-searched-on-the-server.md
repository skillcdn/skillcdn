# ADR-0183: The administrators' lists are read a page at a time, and searched on the server

- Status: Accepted
- Date: 2026-12-14
- Builds on [ADR-0172](0172-an-account-is-an-administrator-or-a-member-a-member-reads-what-grants-cover-and-an-administrator-is-given-a-part-of-the-admin-api.md) (the administrators' part of the admin API), [ADR-0173](0173-a-pack-of-the-directory-is-published-to-the-deployment.md) (the list of the directory's packs) and [ADR-0175](0175-the-pages-of-an-installations-administrators-manage-its-people-tokens-and-packs-and-nothing-of-the-operators.md) (the administrators' pages). Amends the list of packs of ADR-0173, which took `limit` up to 500 and said `truncated`.

## Context

Three lists of the admin API were answered whole: every account, every token that has not ended, and up to 500 packs of the directory with a flag that more were there. The pages read each once and showed it twenty rows at a time; the overview read all three to count them and to find what needs a look; a person's panel, the dialog that makes a token and the record's filter of who acted offered every pack, account and token. The installation bounds the first two, at a thousand each, but a thousand rows is a lot to read for twenty; the directory bounds nothing, and a pack past the 500th could not be reached from the list at all.

## Decision

1. **Each list is read a page at a time.** `GET .../accounts`, `GET .../pack-tokens` and `GET .../packs`, at `/admin/v1` and under `/api/v1/manage` alike, take `limit`, 1 to 100 and 20 unless said, and `cursor`, and answer `items`, `nextCursor`, which is `null` on the last page, and `total`, how many rows the question holds in all. A cursor is the server's, read only by the list that gave it: any other, a limit out of range or a question too long is `400`, with `account.invalid_query`, `token.invalid_query` or `pack.invalid_query`.
2. **A page follows the last row of the one before, never an offset**, in an order of its own: accounts by email, tokens newest first (when made, then id), packs by owner, then name. A row made or removed between two pages moves no other from one page to the next. No index is added: the email is unique and indexed, and the tokens are read among those that have not ended, a thousand at most.
3. **A list is searched on the server.** `query`, up to 200 characters, keeps the rows whose text holds it, in any case: an account's email or name, a token's label, a pack's `<owner>/<name>`. The accounts are narrowed by `role`, `admin` or `member`, and `disabled`, `true` or `false`, too. `GET .../packs?address=/local/<owner>/<name>` answers that pack alone, or none, so that a pack's own page asks for its own row.
4. **The directory's packs are counted up to 10,000**, by owner, then name: only their names are read for the count, the search and the order, and what is known of a pack (its index, its versions, its record) only for the packs of the page. A pack past the 10,000th is neither listed nor counted. `truncated` is gone from the answer.
5. **The overview reads a summary.** `GET .../summary` answers the counts the overview shows, people by role and state, tokens that may publish or end within seven days, packs by the state of their index, and what needs a look, at most twenty of each kind: the enabled people with a password the server made, by email, the tokens that end within seven days, soonest first, and the packs whose index failed. The counts are read in one statement each, the states of every pack's index in one, so that the overview reads no list.
6. **Who reads an owner's packs is set from a list of the owners.** `GET .../pack-owners` answers the owners of the directory's packs, and those given a setting that have none, by name, a page at a time and searched by name as the packs are, each with its own setting, how many packs it has and how many of those have a setting of their own: what the question before a change says, without the packs.
7. **The command reads a page too.** `skillcdn admin tokens` and `skillcdn admin packs` take `--limit`, up to 100, and `--cursor`, and a page that is not the last ends with how many there are and the line that lists the next, as `skillcdn admin publications` ends.

## Consequences

- A client of these routes reads `nextCursor` and `total`, and asks again for more; `@skillcdn/client`'s `accounts`, `packTokens` and `directoryPacks` take the question as an object.
- `summary` and `pack-owners` are given to administrators with the rest (ADR-0172).
- The record of publications and the audit record were read a page at a time already, by `before`; they stay so.
- Rejected: **an offset** (rows shift between pages as others are made or removed, and the far pages cost the most); **a larger bound for a list answered whole** (the bound moves and the cost stays); **searching a page in the browser** (a filter applied to a page would show a part of the list as if it were all of it, as ADR-0175 said of the record).
