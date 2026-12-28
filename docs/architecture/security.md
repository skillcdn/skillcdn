# Architecture: the security model

> A page of the [architecture](../architecture.md), whose index has the overview and names the other areas.
> It describes the system as it is built and is kept current in the change that makes it otherwise.

## Security model

- **Untrusted input:** repository content, every request, and webhook deliveries until their signature is verified, over the raw body and in constant time.
  A verified delivery still only ends what is remembered and never states a fact, so one that is replayed or arrives late costs a question to the git host and nothing else.
- **No execution.**
  Repository content is parsed as data with size and depth limits, safe YAML, normalized paths, no traversal and no symlink following.
  Local Markdown references are resolved against the indexed tree; linked URLs never cause outbound fetches.
  Markdown is returned as text.
  The command shows a terminal the control characters of what it prints as a placeholder, since the terminal would take them as commands of its own, and a line it prints to run is spelled so that a shell reads no word of it as more than its letters ([ADR-0150](../adr/cli.md), [ADR-0135](../adr/cli.md)).
- **A checkout's binding.**
  `.skillcdn.json` is committed, so a read of the command that names no pack follows what the author of the checkout wrote.
  A directory the file names is read where it is in the directory the file is in, or below it, and outside it only where it is a pack, with its manifest at its root as a regular file; links are resolved before the two are compared ([ADR-0163](../adr/cli.md)).
- **Whose content.**
  An address serves only what is its repository's own: its branches, its tags, and the commits in the history of its default branch.
  A git host answers for more under the same name, such as the commits of forks and the heads of pull requests, which anyone can make ([ADR-0039](../adr/addresses.md)).
- **Fail closed.**
  No permission answer means no access.
  A repo that does not exist and a repo the caller may not see produce the same response after the same work: the git host is asked as the person before anything private is read, and no cache that a repository's own people fill is read for anyone else ([specs/permissions.md](../specs/permissions.md)).
- **Tokens.**
  Git-host user tokens are encrypted at rest, used only to ask what their person can see, and never leave the server.
  Sessions, authorization codes, access and refresh tokens, express setup tokens and client secrets are random strings stored as hashes.
  Our own access tokens are short-lived and good at one address, those issued for an organization's identity assertions included: such a token reads as the person who allowed auto-connect, an administrator of the repository at the git host asked at every exchange, has no refresh token, and ends when they turn it off or lose their access ([ADR-0153](../adr/access.md)).
  An identity assertion is verified by a library against keys found through its issuer's discovery document, never against a key it names, and is taken once; what one verification may cost is bounded by taking sixteen keys of a set, RSA keys of at most 4096 bits with the usual exponent, and two keys to try for an assertion that names none.
  Tokens, assertions and authorization headers are never logged.
- **Limits per client.**
  Each `api` process counts, in memory, what one client makes it work for, and refuses the next with `429` and when to ask again ([ADR-0165](../adr/deploy.md), [REST](../specs/rest.md#limits-per-client)):
  a client registering itself, a command asking to connect, a look at a connect code that names nothing, a question to the git host about a name nothing is known of, the start of an indexing, a search that is run across the packs or asks a model, and a request to the routes that publish a pack.
  A client is the person a session or a token names, and otherwise the address resolved behind the trusted proxies, an IPv6 address as its `/64`; the worker's own work and what the deployment reads for everyone are counted for nobody.
  The refusal comes before the git host is asked and is the same for every name, so it says nothing of whether a private repository exists.
  It is a floor for a deployment with nothing in front and under the limits of one that has:
  reads of what is indexed are not counted, several processes each take the count, and what a request from nobody can add to is bounded besides, by a total that no one caller fills for everyone (clients nobody uses, the oldest giving way to a new one; connection requests waiting, a share of them for one address; [ADR-0202](../adr/access.md)),
  by its time (sessions, codes, tokens, names remembered as nothing, removed by every process on a timer) or by what is remembered in a process (every such map forgets its oldest past a bound).
  `RATE_LIMITS` sets the counts or turns them off.
- **A token in the command's hands** goes to the origin it was kept for and nowhere else, over `https://`, or over plain HTTP where that origin is this machine or on a private network:
  `localhost`, a loopback, private, link-local, shared or unique local address, a name at least one address of which is one, or a host the person's own environment lists (`SKILLCDN_PLAIN_HTTP`), which no checkout can say for them.
  Any other origin written `http://` is refused before anything is sent to it or kept for it, by the transport every request of a run passes, and the client follows no redirect.
  This keeps a token from crossing the internet because an origin was written with the wrong scheme; it does not guard against whoever answers for a name ([ADR-0176](../adr/cli.md), [ADR-0056](../adr/packages.md)).
- **The operator's door.**
  The admin API takes one bearer token, compared in constant time, which is the whole of the operator's rights.
  With `ADMIN_PORT` it answers on a listener of its own, which a deployment publishes where the operator's shell is and nowhere else, and the listener everyone reaches answers `/admin/v1` as any path that is nothing, whatever a request presents ([ADR-0169](../adr/installation.md)).
  The compose bundle runs so: the server published to the network of its host, the admin API to the host's loopback.
  A request without the token is logged, never with what it presented, and counted for its address in the bucket `operator`; past the count the admin API refuses that address, the right token with it, until the time is over, so a token is guessed no faster than the bucket takes.
- **The audit record.**
  Every request to the admin API that changes something leaves one event in the database: who acted, from where, what, on what and how it ended; a request the operator's door refused leaves one while the door counts them.
  An event holds no secret, no route changes or removes one, and it is kept `AUDIT_RETENTION_DAYS` ([ADR-0170](../adr/installation.md), [deploy](../../deploy/README.md#the-audit-record)).
  One helper writes it and is told who acted, so that what people of an installation do later is recorded the same way.
  It is the operator's view of the deployment's doors, not proof against whoever holds the database.
- **Requests that change something for a person** come from the deployment's own pages: the session cookie does not travel with other sites' requests, and the request's origin is checked as well.
- **Accounts of the installation.**
  Where a deployment keeps accounts of its own ([ADR-0171](../adr/installation.md)), nobody registers: an account is made with a password the server makes and shows once, which signs nobody in until the account has set its own.
  A password is kept as scrypt over its HMAC under the deployment's secret, and is in no log line and no audit event.
  An email that is no account is answered as a wrong password is, after the same work; wrong passwords are counted for the client address and never for the account, so that nobody is locked out by someone else's guesses; and every sign-in, counted refusal and change of an account is in the audit record.
  Such an account is nobody to a git host.
- **Packs of the directory that not everyone may read.**
  A pack of the deployment's own directory is public or private, by its own setting, else its owner's, else the installation's default ([ADR-0180](../adr/installation.md)).
  The settings are read once on every request, before anything of the directory is looked at, and where they cannot be read every pack is private.
  A pack has the names its folders have in the directory's own listing, letter for letter, and none that the file system would also open them by ([ADR-0198](../adr/installation.md)): the letters a setting, a token and a grant are made for are the only ones a pack is read, published and written down under.
  A private pack is read by an administrator, a member a grant covers it for and a token that reaches it; to anyone else it is a name that is nothing, on MCP, the REST API, the raw route, the pages and in every list and search, and a search or listing kept for everyone is kept under the settings it was made with, so that a change is seen at the next request.
- **What an account may read and do.**
  An account is an administrator or a member ([ADR-0172](../adr/installation.md)).
  A session reads what its account may of the private packs, an administrator every pack and a member what its grants cover, decided on every request before anything of the directory is looked at; over MCP a session is never looked at.
  An administrator's session reaches a listed part of the admin API under `/api/v1/manage`, through the same handlers the operator reaches: a path that is not on the list is nothing, a request that changes something comes from the deployment's own pages, and what is done is recorded as that account.
  The operator's token opens nothing there, and `/admin/v1` answers to no session.
- **What an account's tokens may do.**
  An account makes pack tokens for its agents within its grants, and a command is handed one for a code the account approves ([ADR-0178](../adr/installation.md), [ADR-0179](../adr/installation.md)).
  Such a token is never more than its maker is now: the statement that finds a token by its hash reads its maker's role, whether it is disabled and its grants with it, and the token holds only while they still cover what is asked, so a grant taken away stops the token at the next request in every process, with nothing cached to forget.
  A maker whose grants cannot be read, or who is no account any more, holds nothing.
  A session makes and ends only its account's tokens, from the deployment's own pages; nothing a session sends publishes by itself, and nothing on the page of a code widens what a command asked.
- **Sessions.**
  A session slides: it ends when it is not used for the configured idle time and has no absolute lifetime.
  What bounds a session in use is its person, who sees every browser they are signed in on, with what each said it is and where it signed in from and was last seen, ends any of them, and sees how their past sign-ins ended ([ADR-0166](../adr/access.md)).
  Only a session lists or ends sessions, so a token that leaked reaches none, and an ended session keeps no hash of its token.
  What a browser says of itself and the place a proxy names are shown to the session's person and decide nothing; a place is read only from a proxy the operator trusts.
- **A request to connect says where it came from.**
  Anyone may ask to connect, so the page a person approves on shows when the request was made, the address and place it came from, the command that sent it by its own word, and whether that address is the one the person's browser is at; a request from elsewhere carries a caution ([ADR-0167](../adr/access.md)).
  The code stays what ties the page to the command: an address is shared by every machine behind it.
- **A server of a machine's own** (`skillcdn serve`) signs no one in, so it answers only at its own address: a request for a host name other than `localhost`, an IP address or the one it listens on, which a page gets by making a name of its own resolve to the machine, and a request a page of another origin sent are refused before anything is read, and its REST routes send no CORS headers.
  A request without an origin, a command's, an agent's or an MCP client's, is answered ([ADR-0151](../adr/cli.md)).
  The names it was given with `--allow-host` are its own as well, and so is the machine's name where the server listens beyond the loopback; on the loopback alone, where nothing reaches it by that name, it is not ([ADR-0164](../adr/cli.md)).
- **A browser beside a deployment.**
  What a deployment with a git host serves to everyone, anyone may read, so a page of any origin reads it through a visitor's browser, without credentials, and it answers under any name.
  A deployment without a git host serves the people of a network of its own, and a browser there runs pages from anywhere:
  it sends no CORS header, so that no page of another origin reads it, and it answers only a request addressed to `localhost`, an IP address, the host of its public URL or a name its operator listed, any other with `421` before anything is read, since a page whose host name is made to resolve to the deployment would otherwise be a page of its own.
  Either deployment can be told its origins and its names (`CORS_ORIGINS`, `ALLOWED_HOSTS`); every CORS header the server sends comes from one rule, and the test of a name is the local server's.
  This signs nobody in: a program that is no browser sends whatever it likes, and what not everyone on the network may read is read with a token ([ADR-0177](../adr/installation.md)).
- **Outbound requests.**
  Host adapters connect only to operator-configured base URLs, never to a URL taken from user input.
  The exceptions are documents at URLs somebody else chose, all fetched the same way, over TLS from public addresses only, connecting to the very address that was checked and never through a proxy the environment names, without redirects, small and briefly:
  the metadata document an OAuth client identifies itself with ([ADR-0036](../adr/access.md)), and the discovery document and key set of an issuer of identity assertions, fetched when a person adds the issuer to their auto-connect grant, once nothing else refuses it and at most once a minute, and for the assertions of an issuer a grant trusts, never for any other;
  only a trusted issuer's keys are kept ([ADR-0153](../adr/access.md)).
- **Provenance.**
  Repos whose owner has verified them, or that the operator lists as ones it vouches for until owners can ([ADR-0019](../adr/serving.md)), are *verified* on their default branch; responses from every other public repository carry a provenance notice that warns about what the content says beyond the user's task.
  The operator's lists live in the database behind a token-protected admin API, and a repository on its blocked list answers like one that does not exist ([ADR-0026](../adr/format.md)).
- **Content policy.**
  The license a skill carries decides whether its content is served or only described with a link to the source ([ADR-0026](../adr/format.md)).
  The classification is pure logic in `core` over the same untrusted input as everything else; a text the reader does not know is restrictive.
  The index stores the resolved fact per skill and per repository, and the reader applies it with the mount's verification.
- **Publishing.**
  Off unless the operator turns it on ([ADR-0173](../adr/installation.md)).
  A pack published to the deployment's own directory is what every agent that reads it takes as instructions, so the right to publish is a credential of its own:
  a pack token made to publish, told from one that reads by its first characters before the database is asked, within a reach of one pack, one owner or the directory, and, when an account made it, only while a grant of that account still publishes there.
  A request without that right gets one and the same `401` whether or not the pack exists, the operator's token with it: that token is taken at the admin API and nowhere else, so it is never sent to the address visitors reach, and an operator who publishes makes a token for it.
  Every request to those routes, the reads with the publishes, is counted for its client address before its credential is looked at and refused past the count whatever it presents, so a token is tried no faster than the bucket `publish` takes.
  Putting a kept version back and withdrawing a pack are operations of the admin API, behind the operator's door or an administrator's session, and events of the audit record.
  An upload is untrusted input like a repository: regular files and directories only, a link or a device refuses the whole archive, paths are held inside the pack, sizes are counted on the unpacked bytes as they arrive, modes and owners are ignored, nothing is executed, and the tree is checked whole in a staging directory before a single rename makes it the pack.
  Each publish answers and records which rule files, skills and scripts it changed, so that a person can look before agents act on them.
- **Operator content.**
  What the front page leads with and what the explorer features are the operator's, written through the admin API and kept in the database with the uploads they use; a fresh deployment shows the reference repository on both until the operator lists something ([ADR-0028](../adr/web.md)).
  The showcase's media comes from the build or from those uploads, which are served by the hash of their bytes, and never from repository content; a repository's own pictures are loaded by the visitor's browser from where they are ([ADR-0030](../adr/web.md), [ADR-0031](../adr/web.md)).
  The terms of service and the privacy policy can be written the same way and are then served at `/terms` and `/privacy`, which every page links to before any configured URL ([ADR-0029](../adr/web.md)); their Markdown goes through the renderer repository content goes through.
- **Supply chain.**
  Lockfile with integrity hashes, a minimum release age for new dependency versions, an allow-list for install scripts, actions pinned by commit, secret scanning, and a provenance attestation on every published npm package ([ADR-0046](../adr/packages.md)) and on the image of each release, which the same workflow builds ([ADR-0087](../adr/deploy.md)).
  What the image is built from and what an installation runs beside it is named by its digest, and the workflow attests the image under its digest with the short-lived identity of its job:
  anyone can check that the workflow built it, the install script names the image it pulled by its digest, so that the installation runs that image until the script is run again, and with `--verify` it installs no image the workflow did not build ([ADR-0162](../adr/deploy.md), [verifying a release](../../deploy/README.md#verifying-a-release)).
