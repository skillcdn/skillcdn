# ADR-0167: A request to connect lasts fifteen minutes and says where it came from

- Status: Accepted
- Date: 2026-12-13
- Amends point 1 of [ADR-0059](0059-the-command-connects-with-a-code-a-person-approves.md) (a request lasts ten minutes); builds on [ADR-0166](0166-a-person-sees-their-sessions-and-past-sign-ins-and-a-session-has-no-absolute-lifetime.md) (the address and the place of a client, as a trusted proxy names them).

## Context

`skillcdn login` asks a deployment to connect, as nobody, and prints the deployment's page for a code and the code; an agent that runs the command relays both to its person, who opens the page signed in, compares the code with the one their command showed, and approves. The request lasted ten minutes, which is little for a page that reaches its person through an agent's message.

Anyone may ask to connect, and the page of a request said only what the request said of itself: a name and the repository. The code ties the page to the command of the person who ran one. Someone who was sent the link of a request they never made has no code to compare it with, and nothing on the page told them the request was made somewhere they are not.

## Decision

1. **A request lasts fifteen minutes.** The command goes on claiming past that time, as it did past ten minutes, so it is the deployment that ends a request.
2. **A request keeps where it came from**: the address of the client that asked, the place a trusted proxy names for it, country, region and city as for a session (ADR-0166), and the request's `user-agent`, cut to 200 characters. They are kept with the request and go with it, at the claim, the refusal or its time.
3. **The page's answer says it.** `GET /api/v1/connect/<code>` gains `createdAt`; `from`, the address and the place, each `null` when unknown; `command`, the version and the system of the `skillcdn` command when the request's user agent is that command's, and `null` for anything else that asked; and `sameAddress`: whether the request came from the address the person's browser asks from, `null` when either is unknown.
4. **The page shows when and where a request was made**, with the facts it listed already: when it was made and until when it can be approved, the place and the address it came from, and the command that sent it. Under them, where there is something to approve, one line: that the request came from the same address as this browser, said calmly, or a caution that it came from another address than this browser's and is to be approved only by someone who ran the command themselves on another machine, a remote server or a container. Where either address is unknown the page says neither.
5. **The person compares the code and does not type it**, as before; the lifetimes a token may be given, the one without an end included, and the one chosen beforehand stay as they are.

## Consequences

- Someone sent the link of a request they did not make sees a request from somewhere they are not, with a caution, before the button that approves.
- The same address is no proof: every machine behind one address looks alike, and a command on a remote server always comes from another address than its person's browser, which is why that case is named in the caution and not refused. The code remains what ties a page to a command.
- What a request says of itself, its name and its user agent, is its own word; the address is what the deployment saw. A deployment behind a proxy it does not list in `TRUSTED_PROXIES` sees every request come from the proxy, so every request looks as if it came from the browser's own address: an operator behind a proxy lists it.
- A deployment keeps the address, the place and the user agent of a request for at most its fifteen minutes and the time until the next sweep.
- Rejected: making the person type the code (whoever ran the command would type what they can compare by looking, and the request of a stranger is what the place and the caution are for); refusing a request from another address (a command on a remote server or in a container is the ordinary case of one); a lifetime longer than a quarter of an hour (a code stays good for saying yes for as long, to whoever reads it); finding the place of an address in the server (as ADR-0166).
