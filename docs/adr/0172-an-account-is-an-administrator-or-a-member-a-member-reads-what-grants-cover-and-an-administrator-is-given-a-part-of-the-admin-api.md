# ADR-0172: An account is an administrator or a member, a member reads what grants cover, and an administrator is given a part of the admin API

- Status: Accepted; point 9 is amended by ADR-0175, under which an administrator is also given one pack with its versions, a version put back, a withdrawal and the record of publications
- Date: 2026-12-13
- Builds on [ADR-0171](0171-an-installation-keeps-accounts-of-its-own-which-are-made-for-people-and-sign-in-with-an-email-and-a-password.md) (the accounts), [ADR-0088](0088-the-packs-of-a-directory-may-be-read-with-a-token-only-and-a-password-is-used-once.md) (the packs of a directory read with a token only), [ADR-0168](0168-a-deployment-may-have-no-git-host-and-its-front-page-is-its-landing-or-its-browse-page.md) (the listing of the directory), [ADR-0169](0169-the-admin-api-answers-on-a-port-of-its-own-and-the-bundle-publishes-the-server-to-the-network-and-that-port-to-the-host-alone.md) (the operator's door, and the operations kept apart from it) [ADR-0170](0170-what-is-done-through-the-admin-api-and-who-is-refused-at-it-is-kept-in-a-record-no-route-changes.md) (the audit record) and [ADR-0173](0173-a-pack-of-the-directory-is-published-to-the-deployment.md) (packs published to the directory, and tokens that publish); narrows what [ADR-0099](0099-the-pages-take-pages-of-an-installations-own-from-a-configuration-of-the-build.md) rejected.

## Context

An installation that keeps accounts ([ADR-0171](0171-an-installation-keeps-accounts-of-its-own-which-are-made-for-people-and-sign-in-with-an-email-and-a-password.md)) knows who is at its pages, and until now that changed nothing a person could read or do. Where the packs of the directory are read with a token only, the pages showed them to nobody, since a browser presents no token: the people of the installation read its packs through an agent or not at all. And everything that is managed, the accounts themselves included, was the operator's, with one token, on the machine: whoever looks after the people of an installation is rarely the person with a shell on its host.

The operations of the admin API were kept apart from the operator's door so that a part of them could be given to someone else ([ADR-0169](0169-the-admin-api-answers-on-a-port-of-its-own-and-the-bundle-publishes-the-server-to-the-network-and-that-port-to-the-host-alone.md)), and the audit record names who acted ([ADR-0170](0170-what-is-done-through-the-admin-api-and-who-is-refused-at-it-is-kept-in-a-record-no-route-changes.md)).

## Decision

1. **An account has one of two roles**: `admin` or `member`. There is no third, and no role an installation defines.
2. **What a member reads is said by grants.** A grant covers every pack of the directory, the packs of one owner, or one pack, written as an address is (`/local`, `/local/<owner>`, `/local/<owner>/<name>`), and says what it allows there. `read` is the one thing a grant allows today. An account holds a hundred grants at most; a grant it has already is not made twice.
3. **An administrator reads every pack**, whatever its grants. A disabled account reads nothing.
4. **A grant is given and taken by whoever manages the accounts**: `POST <prefix>/accounts/<id>/grants`, `DELETE <prefix>/accounts/<id>/grants/<grant>`, and `grants` in the body that makes an account. The account as it is shown lists them. Each is an event of the audit record, `grant.made` or `grant.removed`.
5. **Where the packs are read with a token only, a session reads what its account may** (`PACKS_ACCESS=token`): the page of a pack, the page of an owner and the browse page, the routes of the REST API that read an address, and the listing of the directory. A request that presents no token is asked whose session it carries; the role and the grants decide as a token does, before anything of the directory is looked at, so that a pack the account may not read and a name that is nothing remain one answer. A token presented wins over a session, as everywhere.
6. **The grants are read on every request.** Nothing is remembered of them: a grant taken away, a role changed and an account disabled hold from the next request on.
7. **An agent still reads with a pack token.** Over MCP a session is never looked at, and an account makes no token: the challenge and the answers of a `local` address over MCP are what they were.
8. **Where everyone reads the packs, grants say nothing** (`PACKS_ACCESS=public`): the packs are read by everyone, signed in or not, and a grant may be given all the same, for the day the setting changes.
9. **An administrator is given a part of the admin API under `/api/v1/manage`**, on the listener everyone reaches, authorized by the session of an enabled administrator and by nothing else. It is what the administration of an installation's people and packs needs:
   - the accounts and their grants: every operation on them;
   - the tokens of the directory's packs: list, make, remove, to read or to publish as the operator makes them; a token an administrator made says so (`madeBy`, the account's id);
   - the featured list: read it (`GET .../repositories?kind=featured`), add to it and remove from it, and none of the other lists;
   - the packs of the directory, listed (`GET .../packs`), and a pack of the directory read now (`POST .../embeddings/index/local/<owner>/<name>`), and no repository of a git host;
   - the audit record, to read.

   What the operator does to a published pack stays the operator's: one pack with its kept versions, a version put back, a withdrawal and the record of publications ([ADR-0173](0173-a-pack-of-the-directory-is-published-to-the-deployment.md)). The packs themselves are also listed for an administrator by the listing everyone has, which names every pack to one.
10. **The operations are the admin API's own**, registered a second time behind another door: one handler answers the operator and the administrator, so the two cannot come to differ. What is given is a list of methods and paths at that door. A path that is not on it is nothing to an administrator, whatever the admin API holds there, so an operation added to the admin API is not given by being added.
11. **The door**: no session is `401 auth.required`; a session of an account that is no enabled administrator is `403 manage.forbidden`, and a line of the log; a request that changes something and does not come from the installation's own pages is `403 auth.forbidden_origin`; a path that is not given is `404`. A bearer token is not looked at, the operator's included: nothing under `/api/v1/manage` answers to it.
12. **What an administrator does is recorded as that account**: the actor of the event is the account, by its id and its email. A request the door refused leaves no event: a refusal there needs no credential to cause, and the record is not for whoever wants to fill it.
13. **`/admin/v1` stays the operator's alone**, and answers to no session. Where it has a port of its own it is not on the listener everyone reaches at all. An administrator never sees the operator's token, and no operation given to one reads or changes a setting of the deployment.
14. **The operator has every operation on accounts and grants** under `/admin/v1`, with or without an administrator. The first administrator is made there, through a request of the operator's own or by the install script (`install.sh --admin <email>`), which prints the password the server made, once.
15. **The search across packs is not changed.** It searches what everyone reads, in an index and a cache that are everyone's: where the packs are read with a token only it names none of them, to an account as to anyone. Making it answer per account is a change of that index and its cache, and is not part of this decision.

## What of ADR-0099 changes

[ADR-0099](0099-the-pages-take-pages-of-an-installations-own-from-a-configuration-of-the-build.md) rejected operator screens in the product, because each installation's are different and the API they read is the contract, and had a page of an installation's own reach the admin API with a token its operator types into it.

- **What stays.** What is the operator's is still no screen of the product: the showcase, the pictures, the deployment's own pages, the takedown, the usage statistics, the state of the embedding, the lists other than the featured one. An installation that wants a screen for them builds a page of its own.
- **What changes.** The accounts, their grants, the tokens of the packs, the featured list and the audit record are the same in every installation that keeps accounts, so they are the product's to offer. Their operations answer to an administrator's session, so a page for them, the product's or an installation's own, asks for no token and holds none.
- **Not built here.** No page of the product administers anything yet, and the header names none: this decision gives the operations, and the pages come after it.

## Consequences

- A member who was given no grant reads nothing where the packs are read with a token only, and the pages say that an administrator decides what they read.
- The pages a person reads there are theirs alone (`private, no-store`), as the page of a private repository is.
- Every request to a pack with a session costs a look at the account and its grants. An installation's people are few, and nothing is cached that would have to be forgotten.
- An administrator can make another administrator, disable any account but the last enabled administrator, and make a pack token that reads every pack. An installation gives the role to people it would give those.
- A token an administrator made holds as the operator's do, until it ends or is removed, whatever becomes of the account that made it; it says who made it, and tying it to its maker is not part of this decision.
- An administrator can read the audit record whole, with the client addresses in it, the operator's actions included.
- A grant names packs by what the directory calls them and is not tied to a folder being there: a pack that is renamed is no longer covered, and a pack later made under a granted name is.
- Rejected: roles an installation defines, and grants with a list of abilities (two roles and one ability are what the reading needs; `publish` is one more ability when packs are published through the server); groups of accounts (a grant on an owner covers the usual case of a team's packs); an administrator at `/admin/v1` with a session (the operator's API would be on the listener everyone reaches, behind a cookie); handing an administrator the operator's token, in a page or a setting (the token is the whole of the operator's rights); a second set of handlers for administrators (two implementations of one operation drift); caching an account's grants (a grant taken away must hold at once); recording every refusal at the administrators' door (anyone signed in could write to the record without bound).
