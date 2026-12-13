# ADR-0151: The local server answers only at its own address, and to no page of another origin

- Status: Accepted; [ADR-0164](0164-the-local-server-answers-at-the-machines-own-name-beyond-the-loopback-and-at-the-names-it-is-given.md) adds the machine's own name and the names of `--allow-host` to those of point 1, and takes the place of the consequence about a server behind a proxy; [ADR-0177](0177-a-deployment-without-a-git-host-is-read-by-no-page-of-another-origin-and-answers-under-its-own-names.md) amends point 5: a deployment says which origins' pages read it, and one without a git host answers under its own names alone
- Date: 2026-12-08
- Builds on [ADR-0057](0057-a-directory-is-served-by-the-command-over-stdio-and-http.md), whose consequence that the command's HTTP server "is for whoever can reach it" it narrows: a web page the person has open is not among those who reach it.

## Context

`skillcdn serve` serves a directory over HTTP with no sign-in, on the loopback unless told otherwise (ADR-0057). Its address routes sent the deployment's CORS, `*` without credentials, which is right for a deployment, where a person's reads need a token, and wrong for a server that reads a machine's own files to anyone who asks. A page of any origin open in the person's browser could ask the loopback server for what it serves and read the answer, and a page that made a host name of its own resolve to the machine could do the same without CORS at all, as a page of that name.

## Decision

1. **The local app answers a request only when its host is `localhost`, an IP address, or the host it was told it listens on** (`--host`). Any other host is refused with `403` before anything is read. The port is not compared: a proxy or a forwarded port may change it, and a host name of a page's own is what this guards against.
2. **A request that carries an `Origin` header is answered only when it is the server's own origin.** One without the header, which is what a command, an agent and an MCP client send, is answered as before.
3. **The local app's address routes send no CORS headers.** A page of the server's own origin needs none; a page elsewhere is refused by point 2.
4. **Every answer of the address routes says `x-content-type-options: nosniff`,** on a deployment as well: a browser takes a table sent as CSV, whose cells a repository wrote, as CSV and nothing else.
5. **A deployment is unchanged** apart from point 4: its routes keep CORS for any origin without credentials, and its own checks of host and origin.

## Consequences

- What a machine serves is read by the programs on it and by whoever the person lets reach the port, and no longer by a page that happens to be open in a browser.
- A page that read a local server across origins stops working. None of ours did: the console reads packs through its own server.
- A server bound to a name that is not `--host`, behind a proxy that rewrites the host, is refused until it is started with that name as `--host`.
- **Rejected:**
  - a token for the local server: it would be a sign-in on a server whose point is that it has none, and every agent's configuration would have to carry it;
  - comparing the port as well: it breaks forwarded ports and guards against nothing the host check does not;
  - keeping CORS and checking only the host: a page of any origin could still read what the loopback serves.
