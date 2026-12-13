# ADR-0164: The local server answers at the machine's own name beyond the loopback, and at the names it is given

- Status: Accepted
- Date: 2026-12-13
- Builds on [ADR-0151](0151-the-local-server-answers-only-at-its-own-address-and-to-no-page-of-another-origin.md), all of whose points it keeps: it adds names to those of point 1, and takes the place of the consequence that a server behind a proxy is started with the proxy's name as `--host`.

## Context

`skillcdn serve` answers a request only when the host it is addressed to is `localhost`, an IP address or the `--host` value (ADR-0151), so that a page whose host name is made to resolve to the machine is not answered. A server started for other machines, with `--host 0.0.0.0`, was therefore reached from them by the machine's IP address and not by its name, `http://<machine>:<port>`, which is how people and configurations call a machine on a network of their own. A server behind a proxy that presents another name had to be started with that name as `--host`, which is also where the server listens: one option for two things, and no way to listen on one interface and be called by another name.

## Decision

1. **Where the server listens beyond the loopback, it also answers at this machine's own name**: `os.hostname()` as written, its first label, and that label under `.local`, compared without case. Beyond the loopback is any `--host` but `localhost` and a loopback address (`127.0.0.0/8`, `::1`); a name given as `--host` is taken as beyond it, since what it resolves to is not asked.
2. **On the loopback alone the machine's name is not answered.** Nothing reaches the server by it there, and the names answered stay as few as they were.
3. **`--allow-host <name>`, given once for each, names what else the server is reached by**: a proxy's name, an alias in DNS. A name is labels of letters, digits and hyphens with dots between; anything else is a usage error, a wildcard included. `--host` says where the server listens, and its value stays a name the server answers at, as ADR-0151 decided.
4. **The origin check is as it was.** A request that carries an `Origin` is answered only when that is the origin the request was addressed to, scheme, name and port: a page of the server's own is answered under whichever of its names, and a page under one of them that asks under another is not, as it is another origin to a browser too. No CORS headers are sent.
5. **When it starts, the command says where it is reached beyond `localhost`**: where it listens for other machines, at an IP address of this one and by which names, and that nothing signs anyone in; on the loopback, the names it was given.
6. **In `@skillcdn/serve`, `createLocalApp` takes `names` and `machine` beside `host`**, and `localNames` and `listensBeyondLoopback` answer what it makes of them, for a command that prints it. The package asks the system for no name: the command hands in `os.hostname()`.

## Consequences

- A machine that serves a network of its own is called by its name wherever the network lets a request in. The firewall still decides who reaches the port, and nothing signs anyone in.
- The check of ADR-0151 holds as before against a page elsewhere, which cannot have this machine's own name as its origin. Whoever answers for that name on the machine's own network could serve a page under it; on the loopback, where that would open a server nobody else reaches, the name is not answered.
- A host name that resolves to the loopback, given as `--host`, counts as beyond it.
- A name with letters outside ASCII is compared as DNS spells it (`xn--…`), which is how a browser asks for it: the machine's own name is written so, and `--allow-host` takes it so.
- **Rejected:**
  - answering at any name that resolves to an address of the machine: it asks DNS for every request, and a name a page made resolve here is exactly such a name;
  - the machine's name on the loopback as well: nothing needs it there;
  - several names in `--host`: where a server listens is one thing and what it is called another;
  - a wildcard for `--allow-host`: it turns the check off for every page a browser has open.
