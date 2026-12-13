# ADR-0177: A deployment without a git host is read by no page of another origin and answers under its own names alone, and any deployment may be told its origins and its names

- Status: Accepted
- Date: 2026-12-13
- Builds on [ADR-0168](0168-a-deployment-may-have-no-git-host-and-its-front-page-is-its-landing-or-its-browse-page.md) (a deployment without a git host), and on [ADR-0151](0151-the-local-server-answers-only-at-its-own-address-and-to-no-page-of-another-origin.md) and [ADR-0164](0164-the-local-server-answers-at-the-machines-own-name-beyond-the-loopback-and-at-the-names-it-is-given.md), whose thinking about a browser beside the command's own server it brings to the deployed one; amends point 4 of [ADR-0012](0012-what-a-client-is-told-and-offered.md) and point 5 of ADR-0151 (a deployment answers a page of any origin), which are now what a deployment with a git host does unless it says otherwise.

## Context

The server answered a page of any origin: the address routes, the REST API and the open endpoints of the authorization server each sent `Access-Control-Allow-Origin: *` without credentials, by a rule of their own, and the server answered under whatever `Host` it was asked. For a deployment that reads public repositories that is right. What a page reads there through a visitor's browser anyone reads anyway, and what is a person's takes a token the page was given on purpose.

A deployment without a git host (ADR-0168) serves the packs of a directory of its own to the people of a network of its own, by default to whoever reaches it, since it is there to be reached from the machines beside it. A browser on that network reaches it too, and a browser runs pages from anywhere. With `*`, a page of any site a person there has open could ask the installation through that browser and read the answer. And a page whose host name is made to resolve to the installation's address has the installation as its own origin, where no rule of CORS applies at all. The command's own server closes both for itself (ADR-0151, ADR-0164); the deployed server closed neither.

## Decision

1. **`CORS_ORIGINS` says which pages of other origins may read a deployment through a browser**: `*`, any, without credentials; `none`; or origins separated by commas, each a scheme of the web, a host and perhaps a port, and a configuration error when anything else. Unset, it follows the one fact: `*` where there is a git host, `none` where there is none.
2. **Every route that says anything of CORS says it through one rule** (`http/browser-guard.ts` of the server). The address routes, everything under `/api/` and the open endpoints of the authorization server name their methods and headers, and the setting decides whether a page is told them. With `*` every answer is what it was. With a list, a page of a listed origin is answered with its own origin, and the answer says `Vary: Origin`; any other page is told nothing of CORS, in an answer that says it varies too. With `none` no CORS header is sent. The preflight of a page that is told nothing is answered `204` without a CORS header, which its browser takes as a no. Credentials are never allowed, as before. The deployment's own pages are of its own origin and need none of this.
3. **Without a git host, a request is answered only when the host it is addressed to is `localhost`, an IP address, the host of `PUBLIC_URL` or a name of `ALLOWED_HOSTS`**: host names separated by commas, without a scheme or a port, compared without case, and a configuration error when anything else, a wildcard included. An IP address resolves to nothing else, and the port is not compared, as on the local server. Any other name is refused with `421` before anything is read: as text, or as the error `request.misdirected` for a request that accepts JSON. The refusal says back the name that was asked for, names the two settings and says nothing else, so that whoever reaches a new installation by a name it was not told learns at once what to add.
4. **A deployment with a git host answers under every name, as before, until it is told names**: with `ALLOWED_HOSTS` set, point 3 holds for it as well.
5. **`/healthz` and `/readyz` are answered under any name.** What probes them asks by address, or by a name of its own.
6. **The host is the one the request names**, in its URL and in its `Host` header. The server takes no host from a forwarding header, its own origin included, and gets no such rule for this: a proxy in front passes on the host it was asked under, or the name it asks under is listed.
7. **What a name is, the two servers decide with one piece of code.** `@skillcdn/serve` exports the test of the local server as `answersAt(names, authority)`, and the deployed server writes its names with `localNames`.
8. **The operator's API sends no CORS header at all**, whichever listener it is on: it is no visitor's door, and these rules are those of the listener that is.
9. **What this does not do.** It signs nobody in, and takes no place of `PACKS_ACCESS=token`: a program on the network that is no browser sends whatever `Host` it likes and no `Origin`, and is answered. It keeps a browser from being the way in for a page from elsewhere. A client of another origin that runs in a browser on the network is let in by listing its origin.

## Consequences

- **Breaking for a deployment set to `GIT_HOSTS=none`**: reached by a name, it answers `421` until `PUBLIC_URL` or `ALLOWED_HOSTS` names it, and a client of another origin that runs in a browser reads it only once `CORS_ORIGINS` lists it. Reached by an IP address, from the command, an agent or an MCP client on a person's machine, nothing changes.
- A deployment with a git host is unchanged, and can be told either: one inside a private network that reads a git host there sets `CORS_ORIGINS=none` and its names.
- Behind a proxy that asks the server under a name of its own, every request is refused until that name is listed or the proxy passes the host on; the refusal names the host the server was asked for, which shows what the proxy sent.
- A proxy or a cache in front that adds CORS headers of its own undoes point 1; the deployment contract says to add none.
- The server states the CORS of `/api/` itself and tells the routes of `@skillcdn/serve` to send none (`cors: false`); another app that composes those routes keeps their default.
- **Rejected:**
  - refusing every request that carries another origin, as the local server does: a client of another origin in a browser is something an installation may want, and one setting then both keeps pages out and lets that client in; without a CORS header the answer is unread either way;
  - the same closed default for every deployment: a public deployment is there to be read from pages anywhere, under whatever names its front gives it;
  - the machine's own name, as the local server answers at: in a container it is the container's, which nobody asks under;
  - a host taken from `X-Forwarded-Host` behind a trusted proxy: a second header to keep a client from setting, for what the `Host` passed on already says;
  - a wildcard in either list: it turns the rule off for every page a browser has open;
  - a page of the web UI for the refusal: under a name that is refused its files are refused too, and a deployment may have no UI;
  - `403`, as the local server answers: `421` says what happened, a request that reached a server which does not answer for that name.
