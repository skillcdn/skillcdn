# ADR-0176: The command speaks plain HTTP to a deployment on this machine or a private network, and to no other

- Status: Accepted
- Date: 2026-12-13
- Builds on [ADR-0056](0056-the-rest-api-has-a-client-and-the-command-reads-a-deployment-through-it.md), under which a token goes only to the deployment it was made at: the command that came with it took an origin written `http://` for `localhost`, `127.0.0.1` and `[::1]` alone, which this widens. What `skillcdn serve` says for other machines is in [ADR-0164](0164-the-local-server-answers-at-the-machines-own-name-beyond-the-loopback-and-at-the-names-it-is-given.md).

## Context

The command is told a deployment by its origin, with `--url`, in `SKILLCDN_URL`, in `.skillcdn.json` or as the URL of a pack, and sends the token kept for it there. So that a token does not cross the internet unencrypted because an origin was written with the wrong scheme, an origin written `http://` was taken for the loopback alone, and refused as misspelled anywhere else. An installation on a closed network is reached by the machines beside it as `http://<address or name>:<port>`, with no TLS in front of it and often nothing there that issues a certificate, and a directory served for other machines says such an address itself (ADR-0164). The command refused every one of them, so on such a network it read a deployment from the machine the deployment ran on and from no other.

What the rule is for stays: a deployment across the internet is read over `https://`.

## Decision

1. **An origin is spelled `https://<host>[:<port>]` or `http://<host>[:<port>]`**, its host a name, an IPv4 address or an IPv6 address in brackets, as before. `originOf` says that much and asks nothing, so `.skillcdn.json` and the credentials file may name a deployment written `http://`; a login is kept by origin and goes to that origin alone, as it did.
2. **`https://` is spoken to any host; `http://` to this machine and to a private network, and to no other**: to `localhost`; to an address that is loopback (`127.0.0.0/8`, `::1`), private (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local (`169.254.0.0/16`, `fe80::/10`), of the space shared between a provider and its customers, from which overlay networks number theirs (`100.64.0.0/10`), or unique local (`fc00::/7`), an IPv4 address mapped into IPv6 being the IPv4 address; and to a name every address of which is one of these, as the system's resolver gives them.
3. **A name with any other address is refused, and a name that resolves to nothing is a deployment that cannot be reached**, as it is over `https://`: `network`, exit `2`. Nothing is sent before the answer is there.
4. **What is refused is a usage error**, exit `64`: one sentence that names the origin, says why, with the address that is not near where a name was given, and says to name the deployment with `https://`. Where plain HTTP is taken, nothing is said.
5. **The transport of a run asks, once for each origin, before the first request to it.** `runCli` lays it over the `fetch` it is handed, so every command that sends anything to a deployment passes it without calling for it, one added later included. The same answer is asked for where a read resolves its origin, before a token is looked for, and at `login`, before a token is kept: no token is kept for a deployment no read would send it to. A refusal ends the run as the usage error whatever the command made of the request that failed, since the client answers every failure of its transport as the network's.
6. **What the command asks beside a deployment is not held to this**: the embeddings server and the reranker of a directory's search, whose variables are a deployment's and take `http://` as they do there, and the registry it asks for a later version, which is `https://`.

## Consequences

- The command reads an installation on a closed network from every machine of it, by address or by name, and what `skillcdn serve` says for other machines is an address the command on one of them takes, where the machine's name resolves there to private addresses alone.
- A machine that has an address of the internet beside its private ones is not read by its name over plain HTTP, a routable IPv6 address included: the name resolves to both, the refusal names the address, and the deployment is named by its address on the private network instead.
- On a private network what is sent is still unencrypted for whoever reads that network's traffic. A deployment people sign in to belongs behind TLS there too; this decision only stops refusing the one that has none.
- The answer is about what the resolver said when it was asked, and the request resolves the name again. The rule is for an origin written with the wrong scheme, not for a resolver that answers one thing and then another. A deployment that is near cannot send a token on either: the client follows no redirect (ADR-0056).
- Only the ranges of point 2 are near: `0.0.0.0`, `::` and the ranges set aside for documentation and measurement are refused like any other.
- **Rejected:**
  - an option or a variable that takes plain HTTP anywhere: it is set once and stays set, and the mistake the rule is for is then made with it on;
  - taking every `http://` origin and printing a warning: by then the token is sent, and a job's warning is read by nobody;
  - names that count as private by how they are written, a single label, `.local`, `.internal`: a name does not say where it resolves;
  - asking when a directory is bound or the file is read: the file is committed and read on other machines, where a name resolves to something else, and what matters is where a request goes;
  - the check inside `@skillcdn/client`: the client runs in a browser too, which has no resolver to ask and its own rule for a page that mixes schemes;
  - connecting to the very address that was checked: the platform's `fetch` takes none without a library the command would have to add;
  - the embeddings server under the same rule: it would refuse what a deployment's own configuration takes.
