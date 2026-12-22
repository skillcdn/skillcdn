# Decisions: docs-site

How the documentation is published: rendered into the site from the repository's own files, split into sections, offered to programs as Markdown, and carried by the packages at their own version.
How these pages are kept is in [README.md](README.md).

## ADR-0049: The site renders the documentation from the repository's own Markdown when it is built

The build reads the files `docs/nav.json` lists and publishes each as `/docs/<slug>`, with its Markdown beside it; nothing is read when a page is asked for.
It resolves every link, and in a checkout fails on one that leads nowhere.
A page has one address in every language, an English text in a frame of the visitor's language, and its link preview is a card the server draws (ADR-0032).
Why: a topic lives in exactly one Markdown file of the repository, so a deployment serves the documentation of the commit it runs, offline too.
Rejected: a hosted documentation service or a second site generator, which publishes the latest version and not the deployed one; a format beyond Markdown, which the git host stops rendering and the indexer stops reading.
Open: whether the documentation is translated.
Spec: [apps/web/README.md](../../apps/web/README.md), "Where the design lives" and "How it is built"; [docs/README.md](../README.md), "Documentation".

## ADR-0188: A long page is published as a page for each of its sections, and its file stays one

A page the navigation marks `split` is published as several: each second-level section of its file that is long enough is a page of its own, at the id its heading has on the file.
The page keeps an outline the build writes, and a link or an address that names a heading leads to the page the heading is on now.
Why: a program that fetches a long page keeps its first part and drops the rest, while a specification is one contract, changed whole and linked by its headings from the code.
Rejected: splitting the files, since every link to them would be rewritten for the sake of a web page; cutting by length, an address that names no heading and moves when a paragraph is added above it.
Spec: [apps/web/README.md](../../apps/web/README.md), "Where the design lives".

## ADR-0189: A page of the documentation names its Markdown, answers with it where asked, and names the pack

A page says where its Markdown is, in its head and in a header of its answer, and its own address answers with the Markdown where the request's `Accept` prefers it; the build's manifest pairs the two routes, so the server knows no page by name.
A page has one `<title>`.
The site says where the documentation is a pack, at the deployment's own address where it has a git host, and offers the guides alone as one file short enough to be returned whole.
Why: a program handed the address of a page does not know of `llms.txt` and reads the page with its frame, often only its first part.
Rejected: answering Markdown to a client by its name, a list wrong the day after it is written; a redirect to the `.md` address, a second request a client may not follow.
Spec: [apps/web/README.md](../../apps/web/README.md), "Where the design lives" and "How it is built"; [deploy/README.md](../../deploy/README.md), "Behind a reverse proxy".

## ADR-0190: A published package leads to the documentation of its own version

A package's README says near its top, in a block for an agent, where the documentation of its version is: the repository's own pack at the tag of the package's release.
A script writes the version into that address when the packages are versioned, and `pnpm check` fails on a stale one.
Its links into the repository's files, from its README, its changelog and the pages it carries, are written to the default branch and lead to that tag in what is packed.
The web package carries the documentation as the files its pages are built from: their links are packed the same way, and the pages an installation builds from them read a file that is not a page at that tag.
The `skillcdn` command says the same address under its help and beside its version; a package publishes its changelog, its `homepage` is a page of the documentation, and the pack serves every published package's README and changelog.
Why: a package is met where there is no checkout, and the default branch describes what is next, not the version installed.
Rejected: the documentation of every version kept on the site, a second copy of what the tags hold; writing the version by hand, since a forgotten one names the release before; the tag written into the links in the repository, which leads a reader of the default branch to the release before.
Spec: [stack.md](../architecture/stack.md), "Delivery"; [docs.md](../agreement/docs.md), "Documentation: what changes with what"; [packages/cli/README.md](../../packages/cli/README.md), the block "For an AI agent reading this" above its first section; [apps/web/README.md](../../apps/web/README.md), "The documentation".

## ADR-0192: A package carries the pages of the documentation it implements, and its README says which

A library package carries in its `docs/` the pages of the documentation it implements, as the Markdown the site serves, a long page as its map and a file for each section; they are written while it is packed and taken out after.
The README is the list: a page is carried when the README names it as `docs/<slug>.md`, and its block for an agent names those files before the pack of the version.
A library's README also shows one whole use, which `pnpm check` compiles.
Why: an agent that writes against a package reads `node_modules`, often with no network, and otherwise works from the declarations and the built code.
Rejected: the files whole, which an agent reads whole or searches by words it guesses; the pages in `core` alone, since where `core` sits depends on what installed it; a file of instructions for agents in the package, which nothing loads from `node_modules`.
Spec: [docs/agreement/docs.md](../agreement/docs.md), "Documentation: what changes with what"; [apps/web/README.md](../../apps/web/README.md), "Where the design lives".
