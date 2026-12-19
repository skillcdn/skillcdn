# ADR-0189: A page of the documentation names its Markdown, answers with it where asked, and says where the documentation is a pack

- Status: Accepted
- Date: 2026-12-19
- Adds to [ADR-0049](0049-the-documentation-is-rendered-into-the-pages-from-the-repositorys-own-files.md) (the documentation is rendered from the repository's own files), point 3: how a program finds the Markdown, and what holds many pages at once

## Context

Every page of the documentation has had its Markdown beside it, at `/docs/<slug>.md`, and `llms.txt` lists the pages that way (ADR-0049). A program that knows to read `llms.txt` finds them. A program handed the address of a page does not: nothing in the page said the Markdown exists, so it read the page, with its frame, its sidebar and its scripts, and often only the first part of that. A page also held two `<title>` elements, the head's and the one drawn inside the mark of the footer, and a reader that takes the first of the markup has to find the page's own.

The documentation is, besides, a pack: the repository's own manifest serves `docs/` to an agent that connects the repository's address, which searches it by words and by meaning and reads one section at a time. That is the way the long specifications are best read, and nothing on the site said so. And the one file that holds every page, `llms-full.txt`, has grown past what a tool that fetches a page returns, so an agent that asked for it got its beginning.

## Decision

1. **A page says where its Markdown is, in its head and in its answer.** A page of the documentation carries `<link rel="alternate" type="text/markdown" href="…/docs/<slug>.md">`, and the server sends the same as a `Link` header. The Markdown's own answer names the page as its `rel="canonical"`.
2. **A page's address answers with the Markdown where the request prefers it.** `GET /docs/<slug>` with an `Accept` header that names `text/markdown`, and gives HTML no greater weight where it names that too, is answered with what `/docs/<slug>.md` serves. No browser names Markdown, so a browser, a crawler and a request that asks for anything get the page as before.
3. **Both answers say `Vary: Accept`, and neither validates the other.** Each has the validator of its own text, so a cache that asks whether its copy is still good while asking for the other form is given the other form. A cache in front of a deployment that keeps pages must keep them by this header, or not keep the pages of the documentation: `deploy/README.md` says so where it describes a reverse proxy.
4. **The manifest of a build says which route is the Markdown of which.** A route of `routes.json` may name `markdown`, the path of the route that is its text, and a route may name `canonical`, the path of the page it is the text of. The server reads the pair from there and refuses a manifest that names a route it does not have, so the rule belongs to no path the server knows by name, and a build older than this decision is served as before.
5. **A page has one `<title>`.** The mark names the site with an `aria-label`, never with a `<title>` of its own, and the build fails on a page it would write with another count than one.
6. **The site says where the documentation is a pack.** `llms.txt` says, right after what the site is, the address an agent that speaks MCP connects; the index of the documentation and the foot of every page of it show the same address, with one sentence and a link to how an app is connected. The address is the deployment's own, `<origin>/gh/skillcdn/skillcdn`, which every deployment with a git host serves; a deployment without one serves no such address and says nothing of it.
7. **The guides alone are one file, `/llms-guides.txt`**, the pages of the navigation's `guides` section one after another, short enough to be returned whole: a test keeps it under 100,000 bytes. `llms.txt` lists it above `llms-full.txt` and says of each what it is good for: the guides to read whole, every page together being long, with a specification best read a section at a time, from its pages ([ADR-0188](0188-a-long-page-of-the-documentation-is-published-as-a-page-for-each-of-its-sections.md)) or through the pack.

## Consequences

- An agent given the address of a page reaches its Markdown three ways without being told: the element in the head, the header of the answer, and by asking for Markdown at the address it already has.
- The answer of a page of the documentation now depends on `Accept`. Nothing else on the site does: the front page, an address and a file answer as before whatever is asked for.
- A test keeps the count of titles on one page of each kind, and the build keeps it on every page, so a picture that names itself with a `<title>` is caught before it ships.
- The address of the documentation's pack follows the default branch, so it describes what is next and not what a deployment runs; a package says which version its own documentation is at.
- When the guides outgrow the bound the test fails, and the answer is a decision: fewer guides in the file, or shorter ones.
- **Rejected:**
  - answering Markdown to a client by its name: a list of programs that is wrong the day after it is written, where each can say what it wants;
  - a redirect to the `.md` address where Markdown is preferred: a second request for the same text, and a client that does not follow it gets nothing;
  - the public service's address for the pack on every deployment: an installation in a closed network would name an address it cannot reach;
  - leaving `llms-full.txt` as the one file: it is listed still, for a program that can take it, and no longer the first thing offered.
