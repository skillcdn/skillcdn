# Decisions: installation

A deployment that stands on its own: the packs of its own directory, who publishes and who reads them, a deployment without a git host, the accounts an installation keeps, the admin API with its audit record, and what a browser may be used for.
How these pages are kept is in [README.md](README.md).

## ADR-0071: A deployment serves packs from a directory of its own, as a git host behind the same port

A deployment serves `/local/<owner>/<name>` from the directory `PACKS_DIR` names, and reads nothing outside it.
The directory is a git host of its own behind the git-host port, so everything after the port is the same code.
The hash of the tree stands in for the commit and no ref is served; such a pack counts as verified, and its source is its page on the deployment.
Why: an installation whose packs live where no git host can be read from wants what a deployment gives and the command does not: one server for many agents, the search across packs and the pages.
Rejected: a second grammar or server for such packs, since every parser, path and page already treats a `local` address as one.
Spec: [address.md](../specs/address.md), "Served from a machine"; [deploy/README.md](../../deploy/README.md), "Packs from a directory of the deployment".

## ADR-0088, ADR-0180: A pack of the directory is public or private, by its own setting, its owner's or the installation's

A pack of the directory is public or private by its own setting, else its owner's, else the installation's default (`PACKS_ACCESS`); the operator and an administrator set it.
A private pack is read by an administrator, a member a grant covers, a pack token that reaches it and the operator; to anyone else it is a name that is nothing on every surface, decided before anything of the pack is read.
The operator makes pack tokens at the admin API, shown once and kept as a hash.
The settings are read on every request, and where they cannot be read every pack is private; the search across packs answers a request with what it may read, and the deployment's own worker reads every pack.
Why: no git host says who may see such a pack, so the installation does; a token per agent ends without touching the others; one pack has to be closed without closing all.
Rejected: a mark in the pack, since its author is not who decides who reads it here; a third value, hidden but readable by its address, since unknown and forbidden must be one answer.
Spec: [permissions.md](../specs/permissions.md), "Packs of the deployment's own directory".

## ADR-0173: A finished pack is published to the directory as one archive, checked whole and swapped in at once

Where a deployment turns it on (`PACKS_PUBLISH`), a finished pack is published to its `local` address as one tar archive, read by a reader of our own; the server converts nothing.
The whole tree is checked in staging, as `skillcdn check` reads a directory, before anything changes, then swapped in by renames; the trees before are kept to put back, the answer says what changes for agents (ADR-0174), and a record no route changes says who published what.
A pack token reads or publishes within its reach: the routes that publish take one made to publish and never the operator's token, and a version is put back or a pack withdrawn at the admin API, by the operator or an administrator (ADR-0172).
Why: whoever writes the directory decides what every agent reads as instructions, so who may write, what is checked and the way back are the product's to get right.
Rejected: the operator's token at the routes that publish, which would send the whole of the operator's rights to the address visitors reach; an approval before a publish is served, since the token's reach and the restore already bound a publisher; routes that change one file, which leave a pack half changed.
Open: sending only the files the server lacks.
Spec: [rest.md](../specs/rest.md), "Publishing to the directory"; [packages/cli/README.md](../../packages/cli/README.md), "Publishing a pack to a deployment".

## ADR-0198: A pack of the directory has the names its folders have in the directory's own listing

A `local` address names a pack only where the directory's listing spells the owner's folder, and that folder's listing the pack's, letter for letter; any other spelling is a name that is nothing to a read, a publish and what is kept of a pack.
One function decides it for everything that goes from an address to a folder; a publish to names the file system finds and the listing does not spell is refused, and a role that starts removes what is kept of a pack the directory lists no folder of.
Why: settings, grants, tokens and rows know a pack by its letters, and a file system may open one folder by several spellings; a pack has to be one pack to every rule that names it.
Rejected: comparing in lower case ourselves, since a file system that tells case apart holds `Acme` and `acme` as two owners and what else one folds is not ours to know; keeping such a row as withdrawn, which its settings could show again.
Spec: [address.md](../specs/address.md), "Served from a machine"; [rest.md](../specs/rest.md), "Publishing to the directory"; [deploy/README.md](../../deploy/README.md), "Packs from a directory of the deployment".

## ADR-0168: A deployment may have no git host, and its front page is its landing or its browse page

`GIT_HOSTS=none` is structural: no connection to a git host is constructed, so an address of one is a name that is nothing everywhere, before anything is looked up; such a deployment needs a directory of packs and has no landing.
The front page of a deployment is its landing or, where it shows no section of one, its browse page.
The browse page lists the packs of the directory the request may read, from a listing that asks the directory and no table, and each owner of them has a page.
One rule says whether someone vouches for what an address names, for its page, its reads and the search across packs.
Why: an installation on a closed network otherwise asks a host that never answers, offers pages that lead outside, and lists its own packs nowhere.
Rejected: failing fast with the git host left configured, since a place added later would ask; listing the packs from the indexed snapshots, since a pack copied in would be missing until indexed.
Spec: [deploy/README.md](../../deploy/README.md), "An installation without a git host"; [rest.md](../specs/rest.md), "`GET /api/v1/packs?owner=&cursor=&limit=`".

## ADR-0177: Without a git host a deployment is read by no page of another origin and answers to its names alone

`CORS_ORIGINS` says which pages of other origins may read a deployment through a browser, and one rule of the server writes every CORS header: unset, any page where there is a git host and none where there is not, never with credentials.
A deployment without a git host, or one told its names (`ALLOWED_HOSTS`), answers only a request addressed to `localhost`, an IP address, the host of `PUBLIC_URL` or a listed name, its probes excepted.
The host is the one the request names, never a forwarding header's, and `@skillcdn/serve` decides what a name is for this server and the command's own.
Why: a browser on the installation's network runs pages from anywhere, and a page whose host name is made to resolve to the installation is of its own origin, where no rule of CORS applies.
Rejected: refusing every request that carries another origin, since an installation may want a client of another origin in a browser; the closed default for every deployment, since a public one is there to be read from pages anywhere.
Spec: [rest.md](../specs/rest.md), "Conventions".

## ADR-0169: The admin API answers on a port of its own, which the bundle publishes to the host alone

`ADMIN_PORT` gives the admin API a listener that answers nothing else, and the listener everyone reaches then holds none of it, so the operator's token is of no use from where visitors are.
What makes the port private is where it is published: the compose bundle publishes the server to the network and the admin port to the host alone.
`/admin/v1` takes the operator's token and nothing else; its operations are registered apart from that door, so that a part of them can be given behind another authorization, and a request without the token is counted for its client address.
Why: the token is the whole of the operator's rights, and whatever forwards `/` to the server forwards the admin API with it.
Rejected: a configurable path in place of a port, since a front forwards `/` whatever the path is called; ending the token after so many failures, since anyone could end it.
Spec: [deploy/README.md](../../deploy/README.md), "Who reaches it" and "The admin API".

## ADR-0170, ADR-0182: What is done through the doors of a deployment is kept in a record no route changes

Every request that changes something through the admin API, at the operator's door or the administrators', leaves one event in a table of the database, and so do a request refused at the operator's door for its token, a sign-in, a token an account makes and a publish; a read leaves none.
One helper writes an event and is told who acted, and the actions are a small vocabulary kept in one place.
An event holds no secret, is written after the fact and outside the transaction of the change, and is kept `AUDIT_RETENTION_DAYS`; its shape is in `@skillcdn/core`, and the record of publications is a pack's history beside it.
Why: a log is kept as long as a log is, outside the deployment, in no shape a route can page or filter.
Rejected: the event in the transaction of the change, since a refused request has none to be in; events for refusals nothing bounds, past the operator's count or at a door that keeps none, since anyone could fill the record.
Spec: [deploy/README.md](../../deploy/README.md), "The audit record".

## ADR-0171: An installation keeps accounts of its own, made for people, who sign in with email and password

`LOCAL_ACCOUNTS` gives an installation accounts of its own, never beside signing in at a git host, to which such an account is nobody.
Nobody registers: whoever manages the accounts makes one for a person, and none is removed, only disabled, so that what it did stays named.
The server makes the first password and every reset, nothing is mailed, and such a password signs nobody in: the account sets its own with it.
A password is hashed with the runtime's scrypt under a key derived from `AUTH_SECRET`; a wrong email and a wrong password are one answer after the same work, counted for the client address and never for the account.
The last enabled administrator stays one, and a sign-in comes from the deployment's own pages alone.
Why: an installation on a network of its own has no git host its people have accounts at, and knows its few people by name.
Rejected: mail for a password, since such a network often sends none; locking an account after wrong passwords, since anyone who knows an email could lock its person out.
Open: signing the accounts in through an identity provider of the installation is not decided.
Spec: [permissions.md](../specs/permissions.md), "Accounts of the installation".

## ADR-0172: An account is an administrator or a member, and an administrator is given a part of the admin API

An account has one of two roles: an administrator reads every pack, and a member, beside what everyone reads, the private packs its grants cover, a grant naming every pack, an owner's packs or one pack.
Role, state and grants are read on every request and never cached; over MCP a session is never looked at.
An administrator is given a part of the admin API under `/api/v1/manage`, by its session and nothing else: the admin API's own handlers behind a list of methods and paths, so that an operation added there is not given by being added.
What an administrator does is recorded as that account, and `/admin/v1` answers to no session.
Why: whoever looks after an installation's people rarely has a shell on its host, and the operator's token is the whole of the operator's rights.
Rejected: groups of accounts, since a grant on an owner covers a team's packs; a session at `/admin/v1`, which would put the operator's API behind a cookie on the listener everyone reaches; a second set of handlers, which would drift from the first.
Spec: [permissions.md](../specs/permissions.md), "What an account reads, and what an administrator does".

## ADR-0178, ADR-0181: An account makes tokens for its agents within its grants, never more than their maker is now

A grant allows reading or publishing, and a signed-in account makes pack tokens whose reach lies inside one of its grants and which may do no more than that grant allows; an administrator makes any.
At every use such a token holds only while its maker is enabled and still may what is asked, which is read with the token and never cached; a token the operator made is held to none of this, and who published is said from the token.
A token may have no end, whoever makes it, and one made with nothing said ends; for a command's code (ADR-0179) the person who approves names the token and chooses its lifetime.
Why: a token someone else made for a member's agent is nobody's in particular and outlives the reason it was made; one bounded by its maker at every use needs no end to stop.
Rejected: copying the maker's grants onto the token, since a grant narrowed later would not narrow it; a far end in place of none, which a reader of the list cannot tell from no end.
Spec: [permissions.md](../specs/permissions.md), "Tokens an account makes".

## ADR-0179: A command connects to packs of the directory with a code an account approves

The `skillcdn` command connects to a pack of the directory, an owner's packs or every pack, to read or to publish, with a code an account approves, as it connects to a repository.
The account approves only what a grant of it covers, and nothing on the page widens what the command asked.
At the claim the account is asked again, and the command is handed a token of that account, bounded as every token an account makes (ADR-0178).
Why: with tokens an account makes within its grants, the code carries over with nothing new to trust, and no token is copied by hand.
Rejected: a name and a lifetime chosen by the command, since the person who approves decides what is made in their name.
Open: an authorization server for `local` addresses, which have none, waits until a client that signs in by itself needs it.
Spec: [permissions.md](../specs/permissions.md), "A command connects to packs of the directory".

## ADR-0175, ADR-0185: An installation's administrators have pages for its people, tokens, packs and record

An installation that keeps accounts has pages for its administrators at `/manage`: an overview, people, tokens, packs and the audit record.
They ask `/api/v1/manage` and nothing else, so the server decides every request and the pages show what it answered; to anyone else the area is the page of a path that is nothing.
An administrator is given what is done to a published pack, a version put back and a withdrawal among it, and both records name the account.
A secret is shown once, and the area tells analytics nothing.
The record is filtered only by what its route offers, and a range of days is the reader's own days, sent as instants.
Why: the people who look after an installation have no shell on its host, and the operations are the same wherever accounts are kept, so the pages are the product's to ship.
Rejected: a page that takes the operator's token, which a browser would then hold; sections of the account pages, where a member would see the menu of what they cannot do.
Spec: [deploy/README.md](../../deploy/README.md), "People of the installation".

## ADR-0183: The administrators' lists are read a page at a time, and searched on the server

The lists of accounts, pack tokens, the directory's packs and their owners are read a page at a time at both doors of the admin API: a page follows the last row of the one before, and says how many rows the question holds.
A list is searched and narrowed on the server, and the overview reads a summary made for it and no list.
Why: a list answered whole reads every row to show a page of them, and a bound on such a list leaves what lies past it out of reach.
Rejected: an offset, since rows shift between pages as others are made or removed; searching a page in the browser, which shows a part of the list as if it were all of it.
Spec: [deploy/README.md](../../deploy/README.md), "The admin API".

## ADR-0191: A deployment names the line that installs the command, where its people do not reach the registry

`CLI_INSTALL` is the line that installs the `skillcdn` command in a deployment: the pages say it wherever they would say the public registry's, and learn it from the head of every page, as they learn the other facts of a deployment.
The line is the operator's and is shown as text; it replaces the registry's line and cannot leave the step out.
Why: a closed network does not reach the public registry, so the first command a page hands an agent fails there, and only whoever runs the deployment knows which line works.
Rejected: serving the command from the deployment as an archive, a bundle to build and keep for every release; a setting that leaves the line out, since every sentence that names it would need a second form in each language.
Spec: [deploy/README.md](../../deploy/README.md), "Environment contract" and "An installation without internet".
