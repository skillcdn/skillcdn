# Decisions: access

Who may read what through a git host: how people sign in and what a session is, how an MCP client, an organization's app or an agent with nobody to sign in gets a credential, what bounds what a request from nobody stores, what the git host's events end, and how distinct clients are counted.
How these pages are kept is in [README.md](README.md).

## ADR-0035: People sign in through the git host's app, and the host answers every question about access

People sign in through the git host's app, and whether a person may see a repository is asked of the host as that person: no user, team or role of our own says otherwise.
The person's token only asks and never leaves the server; what is not public is read through the app's installation, into the index every repository uses.
The host's yes is kept in the database for `PERMISSION_TTL_SECONDS`, and a no is stored nowhere a stranger's question could find it: a repository someone may not see and a name that is no repository take the same steps to the same answer.
Without a fresh answer and without the host a request fails; a session is a row that can be ended; a credential the host refuses signs its person out everywhere; signing in is configured whole or not at all.
Why: a permission model of our own would have to be kept in step with the host's, and an answer that differs in wording or in work tells a stranger that a private repository exists.
Rejected: an OAuth app, whose tokens reach every repository of the person; reading private content with the person's token, since an index tied to one person's access is not shared; signed stateless sessions, which cannot be ended.
Spec: [permissions.md](../specs/permissions.md), "What is served to whom", "The permission check" and "Signing in"; [deploy/README.md](../../deploy/README.md), "Signing in and private repositories".

## ADR-0041, ADR-0043: A sign-in begins in a dialog over the page, and only from the deployment's own pages

Signing in is offered in a dialog over the page a person is on, which is the page they come back to; there is no sign-in page and no path for one.
The way out to the git host is one component, the button that names the host over the sentence that says what continuing agrees to, and the consent page shows the same component in place.
The route that leaves for the host begins a sign-in only for a browser that says it came from the deployment's own pages, or is too old to say; any other request gets the page with the dialog open.
The server asks a page to open the dialog through the `sign_in` parameter, which the page reads once and takes out of its URL; the dialog exists only for someone the browser knows is signed out.
Why: the first sign-in makes the account, so the press is where a person is told what they agree to, and the host sends someone who agreed once straight back, so a link that began a sign-in would sign its visitor in unasked.
Rejected: a sign-in page, which takes a person away from what they were looking at for one press; a dialog the server renders open, since the document is one for everyone and the server does not know who is signed in.
Spec: [permissions.md](../specs/permissions.md), "Signing in".

## ADR-0042: Every sign-in passes the git host's account picker

Every sign-in asks the git host for its account picker: a person sees at the host which account they continue with, and can pick another there, before the browser comes back signed in.
Asking is the adapter's, in whatever way its host has; the login port and the login route have no option for it, so no sign-in skips the picker.
The sign-in dialog offers no way to choose an account, and nothing about a person is kept in their browser for it.
Why: left to itself a host signs in whoever its own session has, shows no page to someone who agreed before, and tells no other site which account that is, so on a browser somebody else left signed in a person learns it only afterwards.
Rejected: remembering in the browser who signed in last, which leaves a name on a shared computer; the picker only on request, since the default stays a sign-in nobody was shown.
Spec: [permissions.md](../specs/permissions.md), "Signing in".

## ADR-0166: A session has no absolute lifetime: its person lists and ends sessions and sees past sign-ins

A session ends when it is not used for `SESSION_TTL_DAYS` and has no other lifetime: what bounds a session in use is its person, who lists every browser they are signed in on and ends any of them.
A session keeps what its browser said of itself unasked and the address it signed in from and was last seen at, each with the place a trusted proxy names; the list states what the browser stated and guesses nothing (read in `core`, ADR-0187).
A session that ended is kept as a past sign-in for `SESSION_HISTORY_DAYS`, with how it ended and without the hash of its token.
Only a session lists or ends sessions: a token that leaked would otherwise say where its person signs in from.
Why: an absolute lifetime signs out on a schedule the person who uses a browser every day, and bounds a session someone else holds only by that schedule; a sign-in nobody recognizes is noticed afterwards or not at all.
Rejected: asking the browser for high-entropy client hints, which identifies it further than a list of one person's sessions needs; a dependency that reads user agents, which guesses; finding the place of an address in the server, a table to keep current that the proxy in front already has.
Spec: [permissions.md](../specs/permissions.md), "Signing in"; [rest.md](../specs/rest.md), "People"; [deploy/README.md](../../deploy/README.md), "Environment contract".

## ADR-0036: The deployment is the authorization server of its addresses, and authorization over MCP is optional

The deployment is the OAuth 2.1 authorization server of the addresses it serves: it issues its own opaque tokens for authorization codes with PKCE, and no identity service stands beside the image.
A token is optional: a public address is served without one and shows no sign of signing in, so the issuer is `<origin>/oauth` and only an address that asks has metadata.
An address that asks sends the same challenge for a private repository and for a name that is no repository.
The resource is the address, the URL a client knows: a token is good at exactly the canonical address its person read on the consent page.
A client is a metadata document or an open registration, vouched for by nobody; asking stores nothing, a wrong request is never redirected, and only a person who can open the address is asked.
Refresh tokens rotate; a token says who agreed, never what they may see, and every request asks the git host.
Why: an agent may never hold a token of the git host, and a public address must keep working for a client that knows nothing of authorization, some of which sign in wherever they find metadata before they connect.
Rejected: signed self-contained access tokens, which cannot be taken back; a `404` for an anonymous request to a private repository, from which a client could never begin to ask.
Spec: [permissions.md](../specs/permissions.md), "MCP: authorization is optional".

## ADR-0040, ADR-0060: A repository token reads one repository as its maker, with an end or without one

A person makes a repository token for an agent with nobody to sign in, for a repository that is not public and that they can open; no role at the git host is asked for.
The token reads as its maker: a request that presents it is resolved and checked with the git host as that person's own, so it opens nothing they cannot open at that moment.
It is good for one repository, by the host's immutable id, at every ref and path, over MCP and the REST API (ADR-0052), never on the pages.
A lifetime is optional and no end is never the default; a token without an end is ended by its maker, or with everything else of theirs when the host stops vouching for them.
Why: a token that belonged to the repository would be a permission layer of our own and would read on for somebody who has left; a token that ends on a date stops an agent that nobody is there to renew it for.
Rejected: asking for the administrator's role at the host, a question more and no protection; a token good for one address, like an app's, since an agent configured by hand reads a branch today and a tag tomorrow; a very long lifetime in place of none, a date that is a lie.
Open: a setting for an operator to deny tokens without an end or to cap lifetimes; to be added when one asks.
Spec: [permissions.md](../specs/permissions.md), "Tokens for agents with nobody to sign in"; [rest.md](../specs/rest.md), "People".

## ADR-0059, ADR-0167: A command connects with a code a person approves, on a page that says where the request came from

The `skillcdn` command asks to connect as nobody and gets a code for a person, the deployment's page for the code and a secret of its own; a person approves on that page, signed in, for a private repository they can open.
The repository token is made when the command claims it, as the approver, and handed over once: until then the database holds the hash of the command's secret and never a token.
A request lasts `CONNECT_REQUEST_TTL_MS`, is good for one answer, and keeps where it came from, which the page shows, with a caution when that is another address than the browser's.
The person compares the code and does not type it; the command keeps a token per deployment and repository, and takes one a job already holds through `--token-stdin`.
Why: a pasted token is a secret shown on a screen and carried through a clipboard or a chat; and anyone may ask to connect, so someone sent the link of a request they never made must see that it was made somewhere they are not.
Rejected: a device-code grant at the authorization server, whose token is good at one address where the command reads a repository's tags and folders too; refusing a request from another address, which a command on a remote server always is.
Spec: [permissions.md](../specs/permissions.md), "A command connects with a code"; [packages/cli/README.md](../../packages/cli/README.md), "A private pack, and a bound directory".

## ADR-0202: A bound on what anyone may store is never one caller's to fill for everyone

What a request from nobody stores is bounded by a total, which one caller alone cannot use to turn everyone else away.
The clients nobody uses give way: where `MAX_UNUSED_CLIENTS` are stored, a new one takes the place of the one stored longest ago, and never the place of a client somebody uses.
The requests of commands waiting to connect do not, since a person may be reading the code of any: one client address holds `MAX_WAITING_CONNECT_REQUESTS_PER_ADDRESS` of the `MAX_WAITING_CONNECT_REQUESTS` places, their square root, counted as the limits count an address (ADR-0165).
No such insert waits for another, so a burst may pass a bound for a moment.
Why: a refusal at the bound lets whoever fills the table once keep every new app from signing in for as long as an unused client is kept, while an unused registration that goes costs its client one more; a waiting request is somebody's connection under way; and an insert that waits holds a connection to the database that everyone's reads need.
Rejected: a share of the clients for each address, which has to keep who registered what and still refuses; removing the oldest waiting request, by which a flood puts out the people who wait; counting the clients in each process; a bound that holds exactly, for which every insert waits its turn.
Spec: [permissions.md](../specs/permissions.md), "Clients" and "A command connects with a code".

## ADR-0153: An organization's members read a repository through apps, as the person who allowed it

An administrator of a private repository at the git host makes an auto-connect grant: whoever an issuer the grant trusts vouches for reads the repository through an app, which presents the issuer's identity assertion and is given an access token.
Every such token reads as the grant's maker, and every exchange asks the host, as them, whether they administer the repository now.
Nobody is looked up and nothing is kept about a member; an issuer is an `https` URL compared whole and trusted at most once per repository.
Nothing in an assertion is believed until a library has verified its signature against keys from its issuer's own discovery document; it is taken once, and its token is an app's, for one address, without a refresh token.
Express setup lets the one client the specification names set a grant up, with an administrator's approval.
Why: who may read a repository is the git host's to say, and the host knows the people who signed in here, not an organization's members; anyone can run an issuer, which is why a grant opens nothing its own maker cannot.
Rejected: finding the member among the people here by e-mail address or subject, since no domain is verified here and an issuer can write any address; a configuration of the operator's, who does not know who may read a repository.
Spec: [permissions.md](../specs/permissions.md), "Auto-connect".

## ADR-0038: The git host's events end what is remembered, and establish nothing

Where the deployment shares `GITHUB_APP_WEBHOOK_SECRET` with the git host's app it receives the app's events, and nothing of a delivery is read until its signature is verified over the bytes as they arrived.
An event ends and never establishes: what a delivery says is not written down as true, facts are made due for asking again, answers about people are forgotten, and the next request asks the host.
Closing is the one thing believed at once: a repository said to be private or deleted is no longer served as public, and a person who revoked the app is signed out.
A delivery indexes nothing itself (ADR-0085); taking the app off a repository removes what was indexed of it where it was not public; what ends, ends in the database.
The app asks for no permission beyond reading contents and metadata; whether it is told of membership changes is the operator's choice when the app is registered.
Why: a delivery can come twice, late, out of order or never, so one written down as true could roll a ref back or open what was closed since, while one that only ends costs a question.
Rejected: a table of delivery ids against replays, a guard for something a replay cannot harm.
Spec: [permissions.md](../specs/permissions.md), "Events of the git host"; [deploy/README.md](../../deploy/README.md), "Signing in and private repositories".

## ADR-0010, ADR-0027: Distinct clients are counted by a hash keyed from a configured secret and the day

A distinct client is its network address as resolved behind trusted proxies, written once per public repository and day, and once for the deployment, as a keyed hash and never as the address.
The key of a day is derived from `USAGE_HASH_SECRET` and the day and is stored nowhere, so the database, its backups and an export match no hash to an address.
When the day is over its rows are folded into a count and deleted, and from then on no secret matches anything.
Without a secret each process makes its own at start, and counts hold within a process only.
Counting never blocks a request.
Why: a ranking needs how many different clients used a repository, and an anonymous client has only its address, which is personal data; a key kept in the database beside the hashes lets whoever holds a copy, or a backup taken during the day, match an address.
Rejected: storing addresses, personal data kept for no reason; a random key per day stored in the database, for the reason above; a cardinality sketch, which PostgreSQL does not support as standard, for counts small enough for exact rows.
Spec: [deploy/README.md](../../deploy/README.md), "Environment contract"; [data.md](../architecture/data.md), "Data and storage".
