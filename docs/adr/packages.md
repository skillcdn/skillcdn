# Decisions: packages

The packages this repository publishes: which package holds what, their entry points, and how they are versioned and released.
The repository itself, its license and its working agreement are in [repository.md](repository.md).
How these pages are kept is in [README.md](README.md).

## ADR-0045: The reading rules are a package of their own, and `check` is a command built on it

`packages/indexer` holds the reading rules whole, with `INDEX_VERSION` and the limits, and depends on `core` and Node.js alone: no database, git host or environment comes with it.
The types of an index live in `core`, the contract between the indexer that produces one and the database package that stores it; the two never import each other.
`packages/cli` is the `skillcdn` command, thin by design, and `skillcdn check` runs the function the image's `check` role runs.
The same rule places every package: what has one consumer is a module of the server, and moves into a package when a second consumer appears.
Why: an author checks a pack before pushing under exactly the rules a deployment applies, without installing a server, a database driver or an HTTP stack.
Rejected: a package for the parser alone, since what is served is decided by more than the parser; the index types in `db`, since the command would install a database driver.
Spec: [workspaces.md](../architecture/workspaces.md), "Workspaces and boundaries"; [packages/cli/README.md](../../packages/cli/README.md), "Checking a pack".

## ADR-0054: The reads are a package of their own, over an index-store port defined in `core`

`packages/reader` holds every read of a mount as logic over the served entries of one commit, and depends on `core` and Node.js alone.
`core` defines the port it reads through, `IndexStore`; `db` implements it over PostgreSQL and the reader package over an index in memory, so the server and the command answer from the same code.
Why: the command answers the same reads from a directory without a database, and a second implementation of those rules would drift from the first.
Rejected: the reader in `core`, since it pages bytes and makes cursors where `core` is pure; a database engine embedded in the command; a port shaped like the server's SQL queries, many questions answered twice where a few suffice.
Spec: [workspaces.md](../architecture/workspaces.md), "Workspaces and boundaries"; [packages/reader/README.md](../../packages/reader/README.md), "What it exports".

## ADR-0056: The REST API has one published client, and the command reads a deployment through it

`packages/client` is the one client of the REST API, in Node.js and a browser alike: a typed function per route, every answer parsed with the schemas of `core`, a token sent to one origin and no redirect followed.
The web UI reads through it, and the `skillcdn` command reads a pack at a deployment through it, in the words it prints for a directory.
The command resolves the deployment first and then the token kept for it, so a token goes only to the deployment it was made at; how the command comes by one is ADR-0059.
A directory may be bound to a pack by a file that names the address and where it is served, never a secret, so that every agent in a checkout reads the same pack.
Why: the web UI, the command and programs outside this repository each parsed answers, mapped errors and guarded a token with code of their own.
Rejected: the client inside `core`, since it does I/O; the command speaking MCP to a deployment, a second client of a protocol made for models; a token applied to any origin by default.
Spec: [packages/client/README.md](../../packages/client/README.md), "What it exports"; [packages/cli/README.md](../../packages/cli/README.md), "Reading a pack" and "A private pack, and a bound directory".

## ADR-0057: The MCP and REST edges are a package, and the command serves a directory with it

`packages/serve` is the edges as a library: the MCP server of a mount over a reader and the REST routes that read an address, for any app to compose, with what a deployment counts of their use as optional hooks.
The `skillcdn` command serves a directory with the same package: `skillcdn mcp` over standard input and output to the client that started it, `skillcdn serve` over HTTP with the REST routes beside.
What is served from a machine is that machine's own: nothing signs anyone in, and a client is told to keep nothing, since a working tree changes without a commit; which requests the HTTP server answers is ADR-0151.
Why: an agent without a shell, an app that speaks MCP and a program on a closed network need a directory served as a deployment serves a repository, and a second MCP surface would have to be kept in step with the first.
Rejected: HTTP only, since a client that starts MCP servers as processes could not use it without a port.
Spec: [tools.md](../specs/tools.md), "Served from a machine"; [packages/cli/README.md](../../packages/cli/README.md), "Serving a directory"; [packages/serve/README.md](../../packages/serve/README.md), "What it exports".

## ADR-0066: The inference adapters are a package of their own, shared by the server and the command

`packages/inference` holds the adapters of the common embeddings and reranking APIs, with what bounds them, and depends on `core` alone: the URL, the model, a key and a `fetch` come from its caller, so it runs in the server, in the command or in someone else's program.
The `Embedder` and `Reranker` ports stay in `core`, and what to do about a failed call stays with whoever queues or answers.
Why: the command searches a directory by meaning and may import only published packages; with one code, a directory and a deployment find the same in the same commit once the same model embedded both.
Rejected: the two calls duplicated in the command; the adapters in `serve` or `client`, since neither is about inference servers and `client` must stay browser-safe.
Spec: [workspaces.md](../architecture/workspaces.md), "Workspaces and boundaries"; [packages/inference/README.md](../../packages/inference/README.md), "What it exports".

## ADR-0140: `@skillcdn/core` has narrow entry points that load only what they need

Beside its main entry point, which exports everything, `@skillcdn/core` has two narrow ones: `@skillcdn/core/address`, the address scheme alone, and `@skillcdn/core/rest`, the contracts of the REST API.
Each is a part of the main one, the same names from the same modules, so a value from either is the same value.
What a narrow entry point may load is fixed and held by tests, and a name joins one only where it loads nothing more (ADR-0142, ADR-0152).
Why: what an import costs is the modules its entry point loads, not what they run, and a command started once per step of an agent pays it on every run.
Rejected: building the schemas on first use, which saves little and turns a value into a function; an entry point for every module, since every move of a file becomes a break; a bundle of the package with its dependencies.
Spec: [packages/core/README.md](../../packages/core/README.md), "Entry points".

## ADR-0187: What a browser says of itself is read in `core`, for every program built on the packages

`browserSaidOf` and `deviceFactsOf`, which keep and read what a browser says of itself, are exported by the main entry point of `@skillcdn/core` alone; the server lists a session with them, under the rules of ADR-0166.
They take whatever answers `get(name)` as headers do, so the package loads no platform library and declares no HTTP type.
The rules are a public surface: a change to what is read changes what another program shows, and the changelog says so.
Nothing read says how a browser is run: one without a window goes by the browser's name.
Why: a program built on the packages that lists sessions of its own would read a browser by rules of its own, which drift from the server's the day either is mended.
Rejected: a package of its own, for one module without a dependency; exporting from `@skillcdn/core/rest` as well, since nothing that starts often reads a request's headers; a mark for a browser run without a window, a judgment the browser's own word cannot carry.
Spec: [packages/core/README.md](../../packages/core/README.md), "What belongs here"; [rest.md](../specs/rest.md), "People".

## ADR-0046, ADR-0102: Packages are published to npm by the release workflow alone, through trusted publishing

The packages under the `@skillcdn` scope are published from this repository by the release workflow alone, through the registry's trusted publishing: a short-lived identity the job proves, no stored token, and provenance on every version.
Versions and changelogs come from changesets: a change to a published package carries one, written for whoever installs it, and the workflow turns the pending ones into a pull request whose merge publishes.
A new package's name is first held by an empty placeholder a maintainer publishes by hand, since the registry registers a publisher only for a package it has.
A package carries its compiled output, a README for whoever installs it, and the repository's license and notice.
Why: a public package registry is a product channel, the same for everyone who installs, so publishing to it ties the repository to no deployment; a version built on one person's machine names no commit and no workflow.
Rejected: a registry token as a repository secret; a real first version published by hand, the one version without provenance; versions derived from commit messages, which say what changed in the repository, not what a package's user needs to know.
Spec: [stack.md](../architecture/stack.md), "Delivery"; [sharing-main.md](../agreement/sharing-main.md), "Releases"; [deploy/README.md](../../deploy/README.md), "Repository settings checklist".

## ADR-0058: The published packages share one version, read as semantic versioning for a major of 0

Every published package carries the same version: they are a fixed group, so a release bumps and publishes all of them, changed or not, and a new package joins at the shared version.
While the major is 0, a patch changes nothing that exists and a minor may change or remove what a package exports, saying so first as `Breaking:` (what every release keeps: ADR-0205); the first major comes when the specifications are declared stable.
The packages are taken together: each depends on the others by a caret on the shared version, so a mix across minors is refused.
Changelogs and tags stay per package, beside the one changelog and release of a version (ADR-0208), and no private workspace but the server keeps a version.
Why: the packages are layers of one thing and are installed several at once; with a version each, which versions go together is written nowhere, and everyone who installs more than one pays for that every time.
Rejected: independent versions, which save only a tarball per unchanged package; a linked group, since unchanged packages keep their number and the numbers scatter again; one package holding everything, since a browser-safe client would carry Node.js code.
Spec: [README.md](../../README.md), "Packages"; [.changeset/README.md](../../.changeset/README.md), "Changesets"; [sharing-main.md](../agreement/sharing-main.md), "Releases".

## ADR-0205: From 0.9.0 a release keeps what it covers: a patch changes none of it, a minor only what was announced

SkillCDN is in beta from 0.9.0, with no suffix on the number.
The addresses, the names and inputs of the tools, the REST API, the format, the command's options and exit codes, and an installation's variables, roles and way up and back are covered: a patch changes none of them, and a minor takes away only what a release of the minor before announced as `Deprecated:` while both ways worked.
A mend of a fault through which someone could read or do what was not theirs comes at once, and the exports of the packages stay under ADR-0058.
Why: people who were recruited in public now run agents and installations on it, and what they need first is that taking a release is safe and can be undone.
Rejected: `1.0.0` now, since the specifications still gain parts and a major would follow a major; a `-beta` suffix, since every instruction says `@latest` and the release workflow takes no such number; covering the words given to a model, which are changed by measurement; covering the exports, which would freeze what the packages share among themselves.
Spec: [stability.md](../specs/stability.md).

## ADR-0208: The image is versioned with the packages, and a version has one changelog and one release

`apps/server` carries the shared version and a changelog as a member of the version group that is never published: a change an operator of an installation sees carries a changeset that names it.
When the packages are versioned, the entries of every member are gathered into `CHANGELOG.md` at the root, each once with what it is of and what takes something away first; the documentation publishes that file, and the release workflow makes one release on the git host from the section of the version.
The other private workspaces carry no version, which is what keeps them out of the versioning.
Why: whoever runs the image had no changelog at all, and whoever uses three packages read the same entries three times; a promise to say what is going to change needs one place where it is said.
Rejected: a changelog of the image written by hand, a second way beside changesets that is forgotten; a version for every private workspace, changelogs nobody reads; a release on the git host for each package, nine pages for one version.
Spec: [.changeset/README.md](../../.changeset/README.md); [sharing-main.md](../agreement/sharing-main.md), "Releases".

## ADR-0048: The brand files are a package of their own, under the trademark policy and not the code's license

`packages/brand` (`@skillcdn/brand`) holds every picture of the brand as files, drawn from the path data in `core`: no code and no entry point, each file an export by its path.
The files are under the trademark policy and nothing else; the package carries a license file of its own that says so, and ships the policy beside it.
The web UI serves the files from the package, `brand` depends on nothing, and it is versioned and published with the other packages.
Why: a program outside this repository that may show the marks can neither copy the files into a repository under another license nor reach into this one, and the code's license says nothing true of trademarks.
Rejected: consumers copying the files or the path data, a copy that drifts; loading them at run time from a deployment, a page's own frame depending on the network; the code's license for the files.
Spec: [packages/brand/README.md](../../packages/brand/README.md), "Terms" and "Where they come from"; [TRADEMARKS.md](../../TRADEMARKS.md), "You may, without asking".

## ADR-0101: The web UI is published as a package that builds the pages with an installation's own

`@skillcdn/web` is published from the web workspace as it is, at the shared version: the sources of the pages and the steps of their build, not a build.
One command, `skillcdn-web build`, makes the directory the server serves from a configuration written against the package, and the workspace's own build runs the same command.
The package carries what a build takes from the repository, the documentation of its release and the notices among it.
Such a build keeps the SkillCDN marks where the pages show them and may be served as that deployment's UI; the marks stay KDX Labs', and a build from changed copies of the package's files is a modified build under the trademark policy.
Why: an installation wants a small directory of its own that depends on a version, not a clone and the toolchain of the whole repository to build one workspace of it.
Rejected: publishing a build, which has no place for an installation's pages; a library of components to compose, a rewrite of every page for nothing the configuration does not do.
Open: replacing pieces of the pages, bringing a language, and marks of an installation's own are not built and not decided.
Spec: [apps/web/README.md](../../apps/web/README.md), "Build it with pages of your own"; [deploy/README.md](../../deploy/README.md), "A UI with pages of your own"; [TRADEMARKS.md](../../TRADEMARKS.md), "You may, without asking".
