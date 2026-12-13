# ADR-0181: A token of an account may have no end, and a command is given the name and the lifetime its person chose

- Status: Accepted
- Date: 2026-12-13
- Builds on [ADR-0060](0060-a-repository-token-may-have-no-end.md) (a repository token without an end), [ADR-0059](0059-the-command-connects-with-a-code-a-person-approves.md) and [ADR-0167](0167-a-request-to-connect-lasts-fifteen-minutes-and-says-where-it-came-from.md) (the decision on a code, which names a token and says how long it lasts) and [ADR-0178](0178-an-account-makes-tokens-for-its-agents-within-its-grants-and-a-token-is-never-more-than-its-maker-is-now.md) (a token is never more than its maker is now). Amends point 6 of ADR-0178 and its rejected item on tokens without an end, and point 3 of [ADR-0179](0179-a-command-connects-to-packs-of-the-directory-with-a-code-an-account-approves.md) and its rejected item on a label and a lifetime chosen on the page.

## Context

A token an account of the installation made always ended, in 90 days unless it said, at most in 366, and a command that connected with a code was given one that ended in 90 days, named after the command, with nothing for the person to choose. A person of a git host chooses both on the same page, and may give a repository token no end. An integration that runs for as long as the installation does, such as a console reading an organization's packs, then had its token stop every few months, or needed the operator to make one. The reason ADR-0178 gave for an end, a token forgotten in an agent's settings, weighs less here than for the operator's: an account's token holds only while its maker is enabled and granted what it asks, at every use.

## Decision

1. **A token an account makes may have no end.** `POST /api/v1/me/pack-tokens` takes `expiresInDays` from 1 to 366 or `null` for no end, 90 when left out; the account page offers the lifetimes it did and "Never". Such a token is bounded as every token of an account is: by its maker's grants, role and state at every use, by the fifty an account holds and the thousand of the deployment, and it is ended on the account page or by an administrator.
2. **A command connecting to packs of the directory is given the name and the lifetime its person chose.** The decision on a code for packs of the directory takes what the decision on a repository's code takes: `label`, the command's own name when left out, and `expiresInDays`, from 1 to 366 or `null` for no end, 90 when left out. The page of the code asks for both as it does for a repository, with the same lifetimes and the same default. A label is folded and cut as an account's label is, up to a hundred characters. An answer that is not that is `400 connect.invalid`, and the request stays to be answered. Nothing else of the decision changes: it approves what the command asked or nothing.
3. **The operator's tokens and an administrator's are made the same way.** `POST /admin/v1/pack-tokens`, at the operator's door and at the administrators', makes a token that ends in 90 days when `expiresInDays` is left out and one without an end where it is `null`, as an account's own does; leaving it out made one without an end before. `skillcdn admin tokens new` says the lifetime with `--days`, a number or `never`, 90 days unless said. The pages already sent a lifetime every time, so only a request that said none changes.

## Consequences

- An integration connects once, with a code or with a token made on the account page, and keeps reading while its person may; it stops when the grant is taken, the account disabled or the token ended.
- The two pages of a code ask the same questions, whoever approves.
- Whoever scripted the admin API or the command for tokens without an end now says `null` or `--days never`; one that says nothing makes a token that ends in 90 days, which the release notes say.
- Rejected: **a lifetime for an account's token longer than 366 days instead of none** (a date far ahead is no end in practice, and a reader of the list cannot tell it from one); **no end only through a code, or only on the account page** (a token of an account is one kind of token, however it was made); **a label and a lifetime chosen by the command** (the person who approves decides what is made in their name, as on a repository's page).
