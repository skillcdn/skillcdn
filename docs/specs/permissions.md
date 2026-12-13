# Spec: people, private repositories and access

- Status: **Draft.** Signing in, private repositories on the pages, over REST and over MCP, the authorization server, the git host's events that end an answer early, tokens for agents with nobody to sign in, and a command connecting with a code a person approves are implemented.
- Implemented by: `apps/server/src/auth/`, `apps/server/src/mounts/` and `apps/server/src/events/`, the GitHub App, login and webhook adapters in `packages/github`, the queries in `packages/db`, and the page contracts in `packages/core/src/rest/account.ts`. Decisions: [ADR-0035](../adr/0035-people-sign-in-through-the-git-hosts-app.md), [ADR-0036](../adr/0036-the-deployment-is-the-authorization-server-of-its-addresses.md), [ADR-0038](../adr/0038-the-git-hosts-events-end-what-is-remembered.md), [ADR-0040](../adr/0040-a-token-for-an-agent-reads-one-repository-as-its-maker.md), [ADR-0052](../adr/0052-the-rest-api-takes-the-tokens-the-mcp-endpoint-takes.md).

Everything here exists only on a deployment that is configured for signing in ([deploy](../../deploy/README.md#signing-in-and-private-repositories)). Without that configuration there are no people, no private repositories and none of these routes: the deployment serves public repositories to everyone, as before.

## The model

- **The git host owns permissions.** A person is an account of the git host that signed in. There are no users, teams or roles of our own: whether someone can see a repository is asked of the git host, as that person, and only its yes or no is kept, for a short while.
- **Nothing is required for what is public.** A public repository is served to everyone, signed in or not, with or without a token, and what is served does not depend on who asks.
- **What is not public is served to exactly the people the host shows it to**, and only where the git host's app is installed on the repository. To everyone else it does not exist, in the same words and after the same work as a name that really does not.
- **Fail closed.** No answer is no access. When the git host cannot be asked whether a person can see a repository, the request fails; an answer about a person that has run out is never stretched.

Six credentials are involved, and none of them is in two places:

| Credential | Who holds it | What it is used for |
|---|---|---|
| The deployment's own (`GITHUB_TOKEN`, optional, without scopes) | The server | Reading what everyone can read. |
| The app's installation token | The server, in memory | Reading a repository that is not public. Minted from the app's key for the installation that covers the repository, and restricted to reading contents and metadata whatever the installation would allow. |
| The person's token of the git host | The server, encrypted at rest | Asking the host what that person can see, and listing where the app is installed for them. Never reading content, never leaving the server. |
| A session | The person's browser, as a cookie | The pages and the REST API. |
| An access token of this deployment | The person's AI app | One address, over MCP and the REST API. |
| A repository token of this deployment | An agent with nobody to sign in, given it by the person who made it | One repository, over MCP and the REST API, as that person. |

A deployment that serves packs from a directory of its own may hold a seventh, which needs no signing in: a [pack token](#packs-of-the-deployments-own-directory), made by its operator for the agents that read those packs.

## What is served to whom

An address is resolved the same way for the pages, the REST API and MCP. Who the request is for comes from its credential: a session for the pages and the REST API, an access token or a repository token for MCP and for the REST API ([REST](rest.md#authorization)), and nobody without one.

**For nobody in particular**, the name is looked up as everyone sees it, with the deployment's own credential. A public repository is served. Anything else is not found, and that the name is nothing to the public is remembered for as long as facts about names are (`REPO_TTL_SECONDS`), for the next request from nobody: in the process, and in the database, so that every process of the deployment stops asking the host about the name.

**For a person**, in this order:

1. **What is known to be public.** A repository the host was lately seen to show everyone is served to a person as it is to anyone, before the request is even asked whose it is: what is public needs nobody's permission.
2. **What the host last let them read.** While that answer and the facts of the repository are fresh, it is served, and nobody is asked. When the answer has run out, the host is asked as the person again before anything else.
3. **As everyone.** The host is asked what the name is to the public. A public repository is served.
4. **As the person.** The host is asked, with the person's own token, which repository the name means to them. Nothing, and the answer is the same not-found.
5. **Through the installation.** The repository the person can see is read with the app's installation token. No installation on it, or a name that means another repository to the app than to the person, is the same not-found.

**Nothing one caller leaves behind answers another.** A stranger could otherwise tell, from how fast "not found" comes, that somebody uses a name. The memory of names that are nothing to the public is written only by requests from nobody in particular, so the people of a private repository leave no trace in it; that a name was nothing to a person is remembered for that person alone, in the process that learned it; and a yes is stored for the person it was given to. The one thing every caller reads is that a repository is public, which says only what the host tells everyone. So a request from someone who may not see a repository, signed in or not, takes the same steps and meets the same state for a private repository in use as for a name that is nothing, and asks the host as the person before anything is read.

| Repository | Asked by | Answer |
|---|---|---|
| Public | Anyone | Served. |
| Not public | A person the host shows it to, with the app installed on it | Served, with `visibility: "private"`; nothing between the server and them may keep it. |
| Not public | Anyone else, or nobody | `404 mount.repo_not_found` over REST, and over MCP for a client whose token is good; the [challenge](#the-challenge) for an MCP request without a token, and over MCP and REST alike for a token that is no good. |
| Does not exist | Anyone | The same. |

What follows from a repository not being public:

- Responses are `cache-control: private, no-store`; MCP results carry `cacheScope: "private"`. The page of the address is not offered to search engines and has no social preview, and `/social/` and `/icon/` answer `404` for it, as for a name that is nothing.
- It is never on a list the deployment makes for everyone: not among the featured repositories, not on the [page of its account](rest.md#get-apiv1ownersghownerpage), and never named in the usage statistics, which count what happens to it only in the deployment's totals, where no repository is named.
- Its index is the same index: one per `(repository, commit)`, built with the installation token, read only through a mount that was resolved for the person asking. File bodies are stored by their git hash and shared between repositories; a body is only ever read through an index entry of a snapshot the caller was resolved for, and an entry exists only for a hash the host listed in a tree of that repository, so a hash from anywhere else opens nothing.
- The operator's blocked list still wins: a blocked repository does not exist for its own people either.

## The permission check

Whether a person can see a repository is asked of the git host with that person's token and remembered as `(user, repository) → allowed, checked at` in the database, so that every replica shares the answer.

- An answer is believed for `PERMISSION_TTL_SECONDS` (default 60; `0` asks every time). That is the **staleness bound**: someone who loses access at the host keeps it here for at most that long, and someone who gains it waits at most that long. The git host's [events](#events-of-the-git-host) end an answer earlier, where the deployment receives them.
- Every request that reads something not public checks: pages, REST, every MCP call, cached reads included.
- About a person, only a yes is kept in the database. That a name was nothing to everyone and to the person is remembered for that person, in the process, for the same time: anyone who signed in can ask about any name, each question costs requests to the host, and a stored no would be something a stranger's question could find for a repository and not for a name that is nothing.
- The name has to mean the same repository to the person and to the app: a renamed or recycled name is another repository, compared by the host's immutable id.
- When the host cannot be asked and no answer is fresh, the request fails with `503 mount.unavailable` or `mount.rate_limited`. An answer written by a process whose clock runs ahead is not believed longer for that. Once the host says a credential is rate limited, the process asks nothing more with that credential until the time the host named, and answers as rate limited meanwhile (ADR-0156).
- What is public is another matter and an older rule: that a repository is public is believed for `REPO_TTL_SECONDS`, and somewhat longer while the git host cannot be asked, so that an outage of the host does not take public repositories down; neither is longer for having been written by a process whose clock runs ahead, which holds for where a ref points as well. Making a repository private therefore takes effect here within that time, and within the permission time for its own people, or at once where the host's events are received.
- Who administers a repository is the host's to say as well: a person's request to have a repository indexed now ([REST](rest.md#get-apiv1meindexaddress-and-post-apiv1meindexaddress)) is taken only after the host, asked as them, says they administer it, and that answer is kept for nobody.

## Events of the git host

Where the deployment shares a secret with the git host's app (`GITHUB_APP_WEBHOOK_SECRET`), the host tells it what changed, and what is remembered ends before its time is up ([ADR-0038](../adr/0038-the-git-hosts-events-end-what-is-remembered.md)). Without the secret the route below does not exist, and the lifetimes above are the only bound.

`POST /webhooks/gh` takes the app's deliveries: the payload as JSON, or as the `payload` field of a form, signed by the host with HMAC-SHA256 under the shared secret (`x-hub-signature-256`), at most 4 MiB. The signature is verified over the bytes as they arrived, in constant time, before anything is parsed.

| Answer | When |
|---|---|
| `204` | The delivery was applied, or ends nothing here: most events say nothing about refs or about who sees what, and most are about repositories nobody opened here. |
| `401 webhook.unsigned` | The host did not sign it with the shared secret. Nothing of it was read. |
| `400 webhook.malformed` | Signed, and not readable as the event it says it is. |
| `413 request.too_large` | Larger than is read. What it would have ended ends when its time is up. |

**An event ends what is remembered and establishes nothing.** What a delivery says is not written down as true: facts are made due for asking again, answers are forgotten, and the next request asks the host. A delivery that arrives twice, late or out of order costs a question and changes no answer, so the deployment keeps no record of the deliveries it has seen. Only closing is believed at once: a repository said to have gone private or to be deleted is not public from that moment, and a person who took back what they allowed the app is signed out.

| The host says | What ends |
|---|---|
| A branch or a tag was pushed, created or deleted (`push`, `create`, `delete`) | The refs of the repository are due: the next request for a moving address asks where its ref points, and indexes the new commit, which costs what changed. What the host said was no ref or commit of the repository is forgotten, and asked again ([ADR-0155](../adr/0155-a-ref-or-a-commit-that-is-nothing-is-remembered-for-the-time-of-a-ref.md)). The delivery itself indexes nothing; where a worker indexes ahead of requests, it finds the refs due, asks the host and indexes a pack before the next request ([ADR-0085](../adr/0085-the-worker-indexes-a-pack-ahead-of-the-requests-for-it.md)). |
| A repository was renamed, transferred, edited, archived or made public (`repository`, `public`) | Its names and its refs are due, and the answers about who can see it are forgotten. That it opened is not believed: the host is asked. |
| A repository was made private or deleted (`repository`) | The same, and it is served as public no longer, nor kept as a pack until someone who can see it opens it here ([ADR-0154](../adr/0154-a-repository-the-host-stopped-showing-to-everyone-is-withdrawn-and-no-pack.md)). The index of a deleted repository is removed. Without the app, nothing announces it: the next request for its address finds out, and the search across packs asks the host before it shows a result of a repository it was not asked about for a day ([ADR-0097](../adr/0097-a-result-across-the-packs-is-of-a-repository-the-git-host-showed-to-be-public-within-a-day.md)). |
| The app was taken off an account, or off repositories (`installation`, `installation_repositories`) | The answers about those repositories are forgotten, and the index of each that was not public is removed: an owner who takes the app off takes back what it read. What is public was read as anyone reads it, and stays. |
| The app was suspended on an account (`installation`) | The answers about that account's repositories are forgotten. |
| A person revoked the app (`github_app_authorization`) | Their credential, their sessions, the apps they allowed, and the answers about them, as when the host refuses their token. |
| A collaborator, a team or a member changed (`member`, `team`, `team_add`, `membership`, `organization`) | The answers about the repository the event names, or about every repository of the organization. |

- Facts are made due, not deleted: while the host cannot be asked, a public repository is still served from what was known, for as long as it would have been without the event. Answers about people are deleted, and without the host there is no access.
- Everything that ends, ends in the database, so every process of the deployment sees it.
- Which events the host sends is decided where its app is registered ([deploy](../../deploy/README.md#signing-in-and-private-repositories)). Pushes and changes to a repository are told to an app that may read contents and metadata, which is what reading needs; installations and revocations are told to every app. Changes of collaborators, teams and members are told only to an app that may read an organization's members: without that permission the lifetime of an answer is the bound for them.
- The lifetimes remain the bound for whatever the host does not announce: an organization that withdraws a person's single sign-on, and a delivery that never arrived, which the host does not send again by itself.

## Signing in

People sign in through the git host's app ([ADR-0035](../adr/0035-people-sign-in-through-the-git-hosts-app.md)), from a dialog over the page they are on ([ADR-0041](../adr/0041-a-sign-in-begins-on-a-page-of-the-deployments-own.md), [ADR-0043](../adr/0043-a-sign-in-begins-in-a-dialog-over-the-page.md)). These are navigations, not API calls.

| Route | What it does |
|---|---|
| `GET <any page>?sign_in=<open\|denied\|expired\|failed>` | The page, with the sign-in dialog open over it for someone signed out. The dialog holds the way out to the git host: one button that names the host, and under it that continuing agrees to the deployment's terms and its privacy policy, each where the deployment has one. With `expired` or `failed` it also says why the last sign-in did not complete; `denied` was the person's own choice at the host, so the dialog only offers it again. The page takes the parameter out of its URL once it has read it; someone signed in is shown the page alone. |
| `GET /auth/gh/login?return_to=<path>` | Sends the browser to the git host, with PKCE and a state, and remembers both in a sealed cookie for ten minutes, bound over TLS to this very host (`__Host-skillcdn_login`) so that a sign-in someone else began cannot be planted in a browser and finished there. `return_to` is a path of this origin; anything else becomes `/`. The host is asked for its account picker (`prompt=select_account` at GitHub). |
| `GET /auth/gh/callback` | Where the host sends the browser back. Exchanges the code, stores the person's token encrypted, starts a session and goes to `return_to`. A sign-in that did not complete goes back to the page it was for with `sign_in=denied`, `expired` or `failed`, and to the front page once the browser no longer carries which page that was. |
| `POST /auth/logout` | Ends the session of this browser, which is kept as a past sign-in. Must come from the deployment's own pages (`origin` is checked); answers `204`. Apps the person connected keep working until they are removed. |

- **Every way to sign in passes what the sign-in dialog shows.** Signing in is also signing up: the first sign-in makes the account, so the button that leaves for the git host is where a person is told what they agree to. The header, a private repository that was not found and the account pages of someone signed out open the dialog over the page, which is the page to come back to; the consent page shows the same button and sentence in place. The sentence names what the deployment has, its terms, its privacy policy or both, and a deployment with neither says nothing about agreeing.
- **A sign-in begins only from the deployment's own pages.** `GET /auth/gh/login` sends a browser to the git host when the request says it came from this origin (`Sec-Fetch-Site: same-origin`), or says nothing, as browsers too old to say do. Any other request, from a link on another site or an address typed, is redirected to the page `return_to` names with `sign_in=open`, and nothing is begun: the git host sends someone who agreed once straight back, so a link that began a sign-in would sign its visitor in without a question.
- **Which account is shown at the git host, every time** ([ADR-0042](../adr/0042-every-sign-in-passes-the-git-hosts-account-picker.md)). Left to itself a host signs in whoever its own session has, and shows a page only the first time or to someone signed in to several accounts. Every sign-in therefore asks the host for its account picker: the person sees which account they continue with, and can pick another there, before they come back signed in. The sign-in dialog cannot know the account beforehand and offers no way to choose one, and nothing about a person is kept in their browser for it.
- **The session** is a random token in a cookie and its SHA-256 in the database, so the `api` role keeps no session state and any replica answers any request. The cookie is `HttpOnly`, `SameSite=Lax`, for the whole origin, and over TLS `Secure` under the name `__Host-skillcdn_session` (plain `skillcdn_session` on `http`, for development). A session ends `SESSION_TTL_DAYS` (default 30) after it was last used.
- **A session has no absolute lifetime: its person sees it and ends it** ([ADR-0166](../adr/0166-a-person-sees-their-sessions-and-past-sign-ins-and-a-session-has-no-absolute-lifetime.md)). A session that is used goes on, so a browser someone works in every day is not signed out on a schedule, and a session nobody uses ends by itself; what bounds the rest is that the account page lists every browser the person is signed in on, this one first, and ends any of them, or all the others at once ([REST](rest.md#get-apiv1mesessions-delete-apiv1mesessionsid-and-delete-apiv1mesessionsothers)). Only a session reads or ends sessions: a token of any kind reaches none.
- **What a session keeps** is what the list shows: what the browser said of itself when it signed in (its user agent, cut to 512 characters, and the client hints a browser sends unasked, `sec-ch-ua`, `sec-ch-ua-mobile` and `sec-ch-ua-platform`; no others are asked for), which git host it signed in through, and where it signed in from and was last seen: the address, and the country, region and city where a trusted proxy names them (`CLIENT_COUNTRY_HEADER`, `CLIENT_REGION_HEADER`, `CLIENT_CITY_HEADER`). When and where it was last seen is written hourly at most. The list states the kind of device, the browser and its major version, the system, its version and the device's model only where the browser stated them in a form that is not frozen; what is not known is left out, never guessed, and every such fact is the browser's own word, shown to its person alone and deciding nothing.
- **A session that ended is kept as a past sign-in** for `SESSION_HISTORY_DAYS` (default 90; `0` keeps none), with when and how it ended: its person signed out there (`sign_out`), ended it from another session (`ended`), did not use it for `SESSION_TTL_DAYS` (`expired`), or the git host stopped accepting their sign-in, which ends every session they have (`access`). The hash of its token is removed the moment it ends, so nothing a browser presents is that session again.
- **The person's token** is sealed with AES-256-GCM under a key derived from `AUTH_SECRET`, bound to the user it belongs to, and read in one place. Where the host issues expiring tokens it is renewed with its refresh token, once for all requests that find it expired. It is never logged and never part of an answer.
- **Losing the credential signs the person out everywhere.** When the host refuses the token and it cannot be renewed (the person revoked the app, or the refresh token ran out), the stored credential, every grant to an app, every token they made, every [auto-connect](#auto-connect) grant, and every remembered answer of that person are deleted, and every session they have ends, kept as a past sign-in that says so. They sign in again, allow their apps again, and make their tokens and grants again.
- A request that changes something for the person signed in (`POST /auth/logout`, `DELETE /api/v1/me/grants/<id>`, `DELETE /api/v1/me/sessions/<id>`, `POST /api/v1/oauth/decision`, every change of an auto-connect grant) is accepted only with the deployment's own `origin`, on top of the cookie not travelling with other sites' requests.

What a signed-in person has here is in the [REST API](rest.md#people): who they are, the repositories they can reach through the app, and the apps they allowed.

## MCP: authorization is optional

An MCP client needs no token for a public address and never will, and a public address shows no sign that there is anything to sign in to: it never asks for a credential, and nothing about signing in is published for it. To a client it is what it is on a deployment where nobody signs in, however the client decides whether a server wants a sign-in. The deployment is its own OAuth 2.1 authorization server ([ADR-0036](../adr/0036-the-deployment-is-the-authorization-server-of-its-addresses.md)), following the authorization part of the MCP specification: protected resource metadata (RFC 9728), authorization server metadata (RFC 8414), client ID metadata documents, dynamic client registration (RFC 7591), PKCE with `S256`, resource indicators (RFC 8707) and the `iss` response parameter (RFC 9207).

| Request to an address | Answer |
|---|---|
| No `authorization` header, public repository | Served, as always. |
| No `authorization` header, anything else | `401` with [the challenge](#the-challenge) and `auth.required`. |
| A valid token for this address, a repository its person can see | Served. |
| A valid token for this address, anything else that is not public | `404 mount.repo_not_found`. |
| A token that is unknown, expired, revoked, malformed, or issued for another address | At a public address: served, as to anyone, since no credential is needed there. Anywhere else: `401` with the challenge, `error="invalid_token"` and `auth.invalid_token`, so that a client is told when its credential is no good. |
| A valid token whose person the git host no longer vouches for | The same `401`: they sign in again. |

On a deployment without signing in, a request for anything that is not public is `404 mount.repo_not_found`, and an `authorization` header means nothing.

The REST API takes the same tokens with the same answers at the routes that read an address, with one difference: a request without any credential is `404` there, never the challenge ([REST](rest.md#authorization), [ADR-0052](../adr/0052-the-rest-api-takes-the-tokens-the-mcp-endpoint-takes.md)).

### The challenge

```
WWW-Authenticate: Bearer resource_metadata="https://<host>/.well-known/oauth-protected-resource/gh/<owner>/<repo>", scope="read"
```

The same challenge answers a private repository and a name that is nothing, so it says where to ask for access and not whether there is anything to access. A public address never sends one, whatever it is sent. Browser clients can read it: the header is exposed to every origin.

### Discovery

- `GET /.well-known/oauth-protected-resource/<address>` describes an address that asks for a credential as a protected resource: `resource` (the URL as the client spelled it), `authorization_servers` (the issuer), `scopes_supported: ["read"]`, `bearer_methods_supported: ["header"]`. It exists for exactly the addresses that answer nobody in particular with the challenge, a private repository and a name that is nothing alike, and is `404` for an address everyone is served; `503` when the git host cannot say which it is. Nobody keeps the answer (`no-store`), because a repository can stop being public.
- The issuer is `<origin>/oauth`, not the origin. Its metadata is at `GET /.well-known/oauth-authorization-server/oauth`, where RFC 8414 puts it for an issuer with a path, and at `GET /oauth/.well-known/oauth-authorization-server`, where clients that append to the issuer look. There is nothing at `/.well-known/oauth-authorization-server`, `/.well-known/openid-configuration` or `/.well-known/oauth-protected-resource` themselves.
- Why not at the root: some clients decide whether a server wants a sign-in before they connect, by looking for these documents from the server's URL up to the root of its origin, and sign in at once when they find one. A document at the root would make every address of the deployment look like one that wants a sign-in. Kept under the issuer and under the addresses that ask, it is found by a client that was asked, and by no other.
- The server's metadata is the endpoints below, `code` as the only response type, `authorization_code`, `refresh_token` and `urn:ietf:params:oauth:grant-type:jwt-bearer` as the grant types, `urn:ietf:params:oauth:grant-profile:id-jag` as the profile of the last ([auto-connect](#auto-connect)), `read` and `ema_issuer:manage` as the scopes, `S256`, the client authentication methods `none`, `client_secret_post` and `client_secret_basic`, `client_id_metadata_document_supported: true` and `authorization_response_iss_parameter_supported: true`.

Both are public documents, answered to any origin.

### Clients

A client is one of two things, and either way what it says about itself is its own word:

- **A metadata document.** A `client_id` that is an `https` URL with a path, on the default port, without credentials, fragment or dot segments, is fetched: over TLS to public addresses only, directly and never through a proxy the deployment's environment names, without following redirects, at most 64 KiB within five seconds. The document must name that URL as its `client_id`. It is kept for as long as its `cache-control` says, between five minutes and a day, an hour when it does not say; a document that cannot be read leaves the last copy standing. Such a client is a public client.
- **A registration.** `POST /oauth/register` (RFC 7591) accepts `redirect_uris` (1 to 16), `client_name`, `client_uri`, `token_endpoint_auth_method` (`none`, `client_secret_post` or `client_secret_basic`), `grant_types` and `response_types`, and answers `201` with a `client_id` and, for a client that asked for one, a `client_secret` that is shown once. Anyone may register: a registration grants nothing until a person agrees. One that nobody ever allowed anything is removed after a week.

The documents that ChatGPT, Claude, Claude Code, Codex CLI and VS Code publish, as they were on October 4, 2026, are part of the tests: extra fields, grant types this server does not issue and redirect URIs on this computer without a port are all read as their authors mean them.

Clients that nobody has allowed anything yet are bounded in number, registrations and documents together. At the bound a registration answers `503` with `temporarily_unavailable` and `retry-after`, and a document never seen before is not fetched; clients that are already known keep working. One client is taken only so many of them in a time, registrations and documents never seen together, and is answered `429` in the same form past that, before a document is fetched ([limits per client](rest.md#limits-per-client)).

A redirect URI is `https`, or `http` to this computer (`localhost`, `127.0.0.1`, `[::1]`), or a scheme of the client's own; never a fragment, credentials, a scheme that runs in the browser, a scheme the system hands to a browser, which opens the web page the link writes after it, or a scheme a web page can have the browser hand it the links of (any `web+` scheme, and those the HTML standard lets a page register a handler for, such as `mailto:`). A request must name a registered URI exactly; for a client on this computer the port may differ, since such a client learns its port when it starts listening.

### The flow

1. `GET /oauth/authorize` takes `response_type=code`, `client_id`, `redirect_uri` (optional when the client registered exactly one), `state`, `code_challenge` with `code_challenge_method=S256`, and `resource`, which must be the URL of an address of this origin. `scope` is read only for `ema_issuer:manage`, which asks for [express setup](#express-setup); anything else is granted `read`. Whatever is wrong with a request is shown on the consent page (`/oauth/consent?error=<code>`, with the OAuth error code for whoever builds the client) and the browser is sent nowhere else: anyone can register a client, so a request that is merely wrong must not be a link on this origin that leads to its author's URI. A browser goes to a client only with a person's answer.
2. The request is sealed (encrypted and good for ten minutes) and the browser goes to `/oauth/consent?request=...`. Nothing is stored yet, so asking costs the deployment nothing.
3. **The consent page** shows who asks (the name the client gave itself, marked as its own word), the address it wants to read, who its answer goes to, and who is signed in. Who the answer goes to is what actually receives the access: the host of a web address, or for a link of an app's own the scheme, never a host that the link writes after it, with a note when that is an app on the person's computer. Beside the scheme the page shows such a link whole, as text, cut in its middle when it is long: the scheme names the app, but not where the app goes with the rest of the link. Nobody signed in: the page offers to sign in, with the button and the sentence of the [sign-in dialog](#signing-in), and comes back. The person can allow, cancel, or sign out and answer as someone else: the sign-in that follows passes the git host's account picker, as every sign-in does. The button that allows takes a click only once the page has been in front of the person, visible and with the focus, for a moment, and waits again whenever it was out of their sight, so that a page which opened this one under their pointer cannot have the second click of a double-click land on the answer.
4. **Only an address its person can open is allowed.** Up to here a name that is nothing went the way a private repository goes: the same challenge, the same metadata, the same page for whoever is not signed in. Once the person is known, the page asks the question only if they can open the address. If they cannot, it says so in one sentence that covers a repository that does not exist, one the host does not show them, and one the app is not installed on, since it may not tell them apart; it offers where the app is added to repositories and to look again, and the one answer left is to go back to the client. When the git host cannot be asked, nothing is allowed either. The decision is enforced where it is made: approving such a request is `403 oauth.not_visible`, or `503` without an answer from the host. A connection that cannot work so fails where the person can read why, instead of answering not-found to every call after it.
5. Allowing returns the browser to the redirect URI with a `code`, the `state` and `iss`; cancelling, and going back from an address that cannot be opened, return `error=access_denied` in the same words, so that a client does not learn from the refusal whether its person could have said yes. A code is good once, for sixty seconds.
6. `POST /oauth/token` with `grant_type=authorization_code`, the `code`, the `code_verifier`, the client (and its secret when it has one), and optionally `redirect_uri` and `resource`, which must then match. A code is spent by being presented: when the verifier, the client, the redirect URI or the resource then turns out wrong, there is no second try with it.

### Tokens

- An access token allows reading **one address**: the exact canonical address the client named as `resource`, ref and path included. At any other address it is `invalid_token`. The one scope is `read`.
- Tokens are opaque random strings, recognizable by prefix (`scdn_at_` access, `scdn_rt_` refresh, `scdn_c_` code, `scdn_client_` and `scdn_cs_` for a registered client and its secret, `scdn_s_` session, `scdn_repo_` for a [repository token](#tokens-for-agents-with-nobody-to-sign-in), `scdn_setup_` for an [express setup](#express-setup) token), and stored only as SHA-256 hashes.
- An access token lasts `ACCESS_TOKEN_TTL_SECONDS` (default one hour). A refresh token lasts `REFRESH_TOKEN_TTL_DAYS` (default 30) from the last exchange and is rotated: every exchange answers with a new pair. A refresh token presented again within a minute of its first use is answered with another new pair, for a client that did not receive the answer and for clients that share one credential store; presented later, it revokes the whole grant, because by then two holders of one refresh token means one of them should not have it.
- A token says who allowed it, never what they may see: every request checks the person's access with the git host as above. Removing access at the host therefore ends it here within the staleness bound, without anything being revoked.
- `POST /oauth/revoke` (RFC 7009) revokes the grant a token belongs to, for the client it was issued to. The person removes a grant from their account pages, which ends it at once.
- What a person can make is bounded. A grant keeps its eight newest token pairs, so a refresh token presented again and again stops being one; a person keeps a hundred grants, and allowing one more ends the one used longest ago.

## Tokens for agents with nobody to sign in

A scheduled job or a server has no browser and no person to agree to anything. A person gives it a **repository token** instead ([ADR-0040](../adr/0040-a-token-for-an-agent-reads-one-repository-as-its-maker.md)): made on their account pages, shown once, and sent by the agent with every request as `Authorization: Bearer <token>`.

- **Who makes one, and for what.** A signed-in person, for a repository that is not public and that they can open right now. A repository they cannot open and a name that is nothing are the same `404`; a public repository is refused, because it needs no token. No role at the git host is asked for.
- **What it reads.** Every address of that one repository, at any ref and path, over MCP and over the REST API ([REST](rest.md#authorization)). It reads as its maker: each request is resolved and checked with the git host as that person's own would be, so the token opens nothing they cannot open at that moment, and the staleness bound and the host's events apply to it as to everything else. The pages do not take it: a browser is a person's, and signs in.
- **Where it is good.** At addresses that name the repository as the token was made for it, while that name still means the same repository to the host. Anywhere else it is a token that is no good: `401` with `invalid_token`, or the request is served as anyone's where the address is public.
- **How it ends.** At the end of the lifetime chosen when it was made, from a day to a year, when one was chosen: a token may also be made without an end ([ADR-0060](../adr/0060-a-repository-token-may-have-no-end.md)), for a server that is nobody's job to renew; when its maker removes it, at once; and with everything else of theirs when the git host stops vouching for them. Nothing brings an ended token back.
- **What it is.** A random string that begins `scdn_repo_`, stored as its SHA-256, like every other secret handed out here. A person holds at most fifty that have not expired; one more is refused with `409`, and none is ended to make room.

The requests behind the account pages are in the [REST API](rest.md#people): listing, making and removing.

## A command connects with a code

The `skillcdn` command, and any program a person starts, gets such a repository token without anyone seeing it ([ADR-0059](../adr/0059-the-command-connects-with-a-code-a-person-approves.md)): it asks to connect, a person approves on the deployment's own pages, and the token is handed to the command once.

| Route | Who | What it does |
|---|---|---|
| `POST /api/v1/connect` | Anyone | Takes `{ "address": "/gh/<owner>/<repo>", "agent": "<what the command calls itself>" }` and answers `201` with a `code` for the person (`ABCD-EFGH`, from an alphabet without `0`, `O`, `1` and `I`), the `url` of the code's page at this deployment, a `secret` for the command alone, `expiresAt` (ten minutes) and `intervalSeconds`. Nothing is asked about the repository: a request is anyone's. `400 connect.invalid` for anything else, `400 token.not_a_repository` for an address with a ref or a path, `503 connect.busy` with `retry-after` when the deployment holds as many requests as it will. |
| `GET /api/v1/connect/<code>` | The person, signed in | What asks: the `agent`, the `address`, `expiresAt`, whether it is `approved` already, who is signed in, whether they can see the repository (`visible`, `null` when the host could not be asked) and where the app is added to repositories. The code is read however it was typed. `401 auth.required` for nobody; `404 connect.not_found` for a code that is not one, unknown, spent or past its time. |
| `POST /api/v1/connect/<code>/decision` | The person, from the deployment's own pages | `{ "approve": true, "label": "...", "expiresInDays": 1..366 or null }` approves, under the name and for the lifetime given (`null` for a token without an end), else the command's own name and the pages' default; `{ "approve": false }` declines and ends the request. Approving is answered as making a token is: `404 mount.repo_not_found` for a repository the person cannot open and for a name that is nothing alike, `503` when the host cannot be asked, and `400 token.public_repository` for a repository everyone reads, which also ends the request. `404 connect.not_found` once a request is approved, declined or past its time. |
| `POST /api/v1/connect/claim` | The command, with its secret | `{ "secret": "..." }`. Answers `{ "status": "pending", "expiresAt" }` while the person has not answered, and once: `{ "status": "connected", "token": "scdn_repo_...", "item": ... }`, the token and what the person's list says about it. The repository is resolved for the approver once more at the claim: `503` leaves the approval for the next claim when the host cannot be asked, `404 mount.repo_not_found` ends it when they can no longer open it, `409 token.limit` when they hold as many tokens as one may. `404 connect.not_found` for a secret that names no live request: expired, declined, or claimed already. |

- **The token is made at the claim**, as the account page makes one, for the person who approved, and the request goes with it; until then the database holds the hash of the secret, never a token.
- **A code is good for one answer.** Declined, claimed or expired, it is not found, whatever is asked of it, so that a refusal says nothing a stranger could use.
- **The page says what is at stake**: what asks to connect, in its own words, the repository, and that the token reads it as the person; the person compares the code with the one their command showed before approving. The button that approves waits as the one that allows on the consent page does.

## Auto-connect

An organization's members read a repository through an app without each signing in ([ADR-0153](../adr/0153-an-organizations-members-read-a-repository-through-apps-as-the-person-who-allowed-it.md)): the app presents an identity assertion, a JWT that an issuer the organization controls signs for one of its members, and is given an access token that reads the repository as the person who allowed it. This is the MCP extension for enterprise-managed authorization (`io.modelcontextprotocol/enterprise-managed-authorization`), the JWT bearer grant (RFC 7523) with the identity assertion profile (ID-JAG). An administrator's steps are in [the guide](../guide/auto-connect.md).

### Grants

- **Who makes one, and for what.** A signed-in person who administers the repository at the git host, asked of the host as them right now, for a repository that is not public, as for a [repository token](#tokens-for-agents-with-nobody-to-sign-in): one grant per person and repository, by the host's id of the repository under the name it was made for. On the account pages a grant is made off and trusting nobody; [express setup](#express-setup) makes it on and trusting one issuer. A host that does not say who administers a repository makes nobody an administrator: where it does not, nobody makes a grant.
- **What it holds.** Whether it is on; the issuers it trusts, each an `https` URL on the default port without credentials, query or fragment, compared as a whole string, path included, and for an issuer several tenants share, the tenant of it whose assertions it takes (at most 256 characters, without spaces), entered with the issuer and kept until the issuer is removed; and its tenant id, an opaque id its maker copies where the app or the identity provider asks for one, which assertions carry as `aud_tenant`. An issuer is checked when it is added: its documents must be readable and say what the [exchange](#the-exchange) needs. An issuer is trusted at most once per repository, whoever made the grant; another repository's grant may trust the same issuer. A person holds at most twenty grants and a grant trusts at most ten issuers; one more is refused.
- **Who sees it.** Its maker alone, on their account pages.
- **What reads through it.** Whoever an issuer it trusts vouches for, through an app: nobody is looked up, and nothing is kept about them. Every token issued under the grant reads as its maker, asks the git host as them, and opens nothing they cannot open at that moment.
- **How it ends.** Turned off, every token issued under it stands for nothing until it is turned on again; an issuer removed or replaced ends the tokens issued for its assertions; removing the grant ends all of them; and it ends with everything else of its maker's when the git host stops vouching for them. Turning a grant on and adding an issuer ask the host whether its maker administers the repository now; turning it off and removing an issuer or the grant ask nothing. Every exchange asks it too, and a maker who no longer administers the repository is refused new tokens; the tokens issued already read as the maker until they end, and stop within the staleness bound when the maker can no longer open the repository.

### The exchange

`POST /oauth/token` with `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer`, the `assertion`, the client as for any token request (its secret, when it has one, by `client_secret_post` or `client_secret_basic`), and optionally `resource`. Nothing else is read: the `scope` asked for is not, and every token is `read`.

1. **The issuer.** Some grant, on or off, must trust the assertion's `iss` exactly. Nothing else is asked before the signature is verified, so that the work done until then is the same whichever grant the assertion names, or none.
2. **The signature and the claims**, in this order: the keys, from the key set at the `jwks_uri` of `<iss>/.well-known/openid-configuration`, whose `issuer` must be `iss` and of which nothing else is read, and of that key set the first sixteen public keys, an RSA key only with the exponent 65537 (`AQAB`) and a modulus of at most 4096 bits; the signature, ES256 or RS256 and nothing else, by one of those keys and never by a key or key URL the assertion's header names: the one its `kid` names, or without a `kid` one of the keys of its algorithm, of which there may be two at most; `typ` exactly `oauth-id-jag+jwt`; `aud` this deployment's issuer, as a string or as the one element of an array; `client_id` the client that presents it; a `sub`; `exp` not passed, and `iat` and an `nbf` when there is one not in the future, with a minute of skew, and `exp` at most ten minutes ahead; no `cnf`, since no token here is bound to a key.
3. **The grant.** The one whose tenant id the assertion's `aud_tenant` names; without one, the grant of the repository the `resource` names; without that, the one grant that trusts the assertion's `iss`. Whichever it is must trust `iss` exactly; none, or several, is refused as before the signature. A grant that is off counts. Then, of that grant: the issuer's tenant: `tenant` exactly the one the grant trusts the issuer for, when it trusts it for one, and absent when it trusts it for none, unless the issuer is one of the app's issuer URLs, `https://identity.anthropic.com/issuers/<issuer-id>`, each of which is one organization; the grant on; a `jti` not seen before from that issuer, which is remembered until `exp` and the skew; the resource.
4. **The resource.** A `resource` must be an address of this deployment, ignoring one trailing slash, the case of the host and a default port; an address of the grant's repository; and, when the assertion has a `resource` claim, one it names. Without one, the one resource the assertion names is used, and without that the repository's root address.
5. **Its maker.** The repository is resolved as the person who made the grant, as for any request of theirs, and the git host is asked, as them, whether they administer it, one request that says whether they can open it as well. When they do not, cannot open it, or the name the grant was made under now means another repository, the answer is `access_denied`, *The person who allowed auto-connect for this repository no longer administers it at the git host.*, the same for each; `503` with `temporarily_unavailable` when the host cannot be asked.
6. **The answer** is `access_token` (`scdn_at_`), `token_type: "Bearer"`, `expires_in`, `scope: "read"` and the `resource` it is good at, with `Cache-Control: no-store`, and no refresh token: the app presents a new assertion when it ends.

| Refused | `error` |
|---|---|
| No `assertion` | `invalid_request` |
| Anything before the signature is verified: not a JWT, an issuer no grant trusts, keys that cannot be read, an algorithm but ES256 and RS256, no `kid` where more than two keys fit, a signature that does not verify; and after it, no grant or several for the assertion, a tenant id that names no grant trusting its issuer, a `tenant` the grant does not trust its issuer for | `invalid_grant`, always *The assertion is not valid here.* |
| A failed check after that, a grant that is off, an assertion presented again | `invalid_grant`, saying which |
| A resource that is not an address here, not one of the grant's repository, or not one the assertion names | `invalid_target` |
| A maker who no longer administers the repository, or cannot open it | `access_denied` |

The token is an app's token, with the answers of [Tokens](#tokens) over MCP and the REST API, and is on no list of the person's apps. An issuer's documents are fetched as a client's metadata document is ([Clients](#clients)), and only for an issuer a grant trusts or a person adds. An issuer a person adds is read once nothing else would refuse it (trusted already, by their grant or another person's, or a grant at its bound), at most once a minute, and its keys are not kept for the exchange. The keys of a trusted issuer are kept as long as the answers say, between a minute and a day, and five minutes when they do not say; they are fetched again for a key not among them, at most once a minute per issuer, and an issuer whose documents could not be read is not asked again within that minute.

### Express setup

The app sets a grant up from its own pages, with one approval of an administrator here.

1. `GET /oauth/authorize` with `scope=ema_issuer:manage` and the rest as in [the flow](#the-flow). The scope is granted only to the client `https://claude.ai/oauth/mcp-oauth-client-metadata` with the redirect URI `https://claude.ai/api/mcp/auth_callback`, both given and matched in full, and never with another scope beside it; otherwise the consent page shows `invalid_scope` and the browser goes nowhere else. An ordinary request is never granted it, whatever it asks for.
2. **The consent page** names the repository the `resource` is an address of, and says what approval does: members of the organization whose issuer the app sends will read the repository through apps, as the person approving, until they remove it, and the issuers their grant of it trusts now are replaced. Only an administrator of the repository at the git host approves: someone who cannot open it is refused as in [the flow](#the-flow), someone who can and does not administer it with `403 oauth.not_administrator`, and a repository everyone reads with `400 oauth.public_repository`. The answer goes back with `iss`, as every answer does.
3. `POST /oauth/token` with the code answers `access_token` (`scdn_setup_`), `token_type: "Bearer"`, `expires_in: 300`, `scope: "ema_issuer:manage"` and `ema_setup_endpoint`, `<origin>/oauth/trusted-issuer`, without a refresh token. This token is taken nowhere else, and no other token is taken there.
4. `PUT /oauth/trusted-issuer` with that token and `{ "ema_issuer": "<issuer>" }`. The token is spent by being presented: unknown, spent or past its five minutes, it is `401 invalid_token`. Then, in this order: the person must still open the repository (`403 access_denied`; `503 temporarily_unavailable` when the host cannot be asked); it must not be public (`400 invalid_request`); the person must administer it (`403 access_denied`, in the words of the first); the issuer must be `https://identity.anthropic.com/issuers/<issuer-id>` and nothing else (`400 invalid_request`); no other person's grant of the repository may trust it (`409 issuer_in_use`); a person without a grant of the repository must be able to hold one more (`409 invalid_request`); and only then are the issuer's documents read, and must be readable (`400 invalid_request`). The person's grant of the repository, made now or theirs already, then trusts this issuer alone and is on, and the answer is `200` with `{ "aud_tenant": "<tenant id>" }`. A refusal changes nothing, and says `error` and `error_description`.

The requests behind the account pages are in the [REST API](rest.md#people).

## Packs of the deployment's own directory

A pack of the directory a deployment serves at `local` addresses is public to everyone the deployment serves, unless the deployment reads its directory with a token only (`PACKS_ACCESS=token`, [ADR-0088](../adr/0088-the-packs-of-a-directory-may-be-read-with-a-token-only-and-a-password-is-used-once.md)). There is no git host to ask who may see such a pack: the operator says it, with tokens, and the git host people sign in at is never asked about a `local` address, whoever asks. This needs no signing in and exists without it.

- **Every pack of the directory is then one that is not public**, and what follows from that [above](#what-is-served-to-whom) follows: responses are `private, no-store`, no list and no search across packs names it, and the pages show it to nobody, since a browser presents no token.
- **A pack token** is made by the operator through the admin API ([deploy](../../deploy/README.md#the-admin-api)), for one pack or for every pack of the directory, under a label that says whose agent holds it, with an end of up to 366 days or none. It is a random string that begins `scdn_pack_`, shown once and stored as its SHA-256. The operator's list says when each was last used; removing one ends it at once.
- **An agent presents it** as `Authorization: Bearer <token>`, over MCP and over the REST API, the route that sends a pack's originals included.
- **The token decides before anything is looked up**, so that a pack and a name that is nothing are one answer:

| Request to a `local` address | Answer |
|---|---|
| A token made for that pack, or for every pack | Served, with `visibility: "private"`; `404 mount.repo_not_found` when the directory holds no such pack. |
| No `authorization` header | Over MCP, `401` with `WWW-Authenticate: Bearer realm="packs"` and `auth.required`; over REST, `404 mount.repo_not_found`. |
| Anything else: a token that is unknown, ended, removed or another pack's, or another kind of credential | `401` with `error="invalid_token"` and `auth.invalid_token`, over both. |

The challenge names no authorization server: a deployment where nobody signs in has none, and the token is given to the agent by a person. So no `local` address has [protected resource metadata](#discovery), and a route that takes no token, a page, the social preview, the badge or the icon of an address, answers it as a name that is nothing before anything is looked up: nothing of the directory is read for it, nothing is written down, and the git host people sign in at is not asked. The deployment's own worker reads the directory whatever its packs are to everyone, so they are indexed ahead of requests as before.

## Not yet

- **Other git hosts.** Signing in goes through GitHub, the one adapter there is.
- **People, without a git host.** A deployment whose packs are in its own directory knows no people: its packs are read with tokens, by agents. Signing in against an identity provider of the installation is not decided.
- **Asserted client keys.** A client's metadata document may name `private_key_jwt`; such a client is treated as a public client, protected by PKCE alone. ChatGPT's document names it as what it would rather use and `none` as what it also can, and the server's metadata offers `none`.
