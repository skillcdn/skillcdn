# ADR-0192: A published package carries the pages of the documentation it implements

- Status: Accepted
- Date: 2026-12-19
- Adds to [ADR-0190](0190-a-published-package-leads-to-the-documentation-of-its-own-version.md) (a published package leads to the documentation of its own version): the pages a package implements are in the package, and its README names them there first

## Context

ADR-0190 gave every package the address of the documentation of its version, a pack to connect or a command to run, and named the pages it implements by their Markdown on the site. An agent that writes a program against a package is a step away from both. It works in a project that installed the package, and what it reads there is `node_modules`: the README, the declarations and the built code. What a field of an answer means, how a listing is paged or what a client that asks too often is told, it learned from the comments of the declarations, or from the network, where a page of the site describes the default branch and where many sessions cannot go at all.

Tried with three coding agents on tasks written against the packages, once as the packages were and once with the pages inside them: with the pages there, each agent read them where the task turned on a contract; without, they read the declarations and the built code, and one fetched pages of the site. Four of the READMEs said what a package exports and showed no use of it, and the reads over a directory, which take three packages together, were worked out from the sources each time; with a use to copy, each of them needed fewer reads for the same task, two of the three little more than half as many.

## Decision

1. **A package carries, in `docs/`, the pages of the documentation it implements**, as the Markdown the site serves for each ([ADR-0189](0189-a-page-of-the-documentation-names-its-markdown-answers-with-it-where-asked-and-says-where-the-documentation-is-a-pack.md)). `core` carries the format, addresses, the tools and the REST API; `indexer` the format; `reader` the tools; `client` the REST API and addresses; `serve` the tools and the REST API; `cli` the format and addresses. They are written while a package is packed and taken out after (`apps/web/scripts/package-documentation.mjs`, from `prepack` and `postpack`), so the text keeps one source, the repository's own files ([ADR-0049](0049-the-documentation-is-rendered-into-the-pages-from-the-repositorys-own-files.md)).
2. **The README is what says which pages.** A page is carried when the package's README names it as `docs/<slug>.md` in a code span, where the slug is a page of `docs/nav.json`. So a README cannot name a file its package lacks, and no second list is kept. A name that is no page fails the pack, and a test holds that a README names pages exactly where the manifest packs them.
3. **A long page is carried as it is published** ([ADR-0188](0188-a-long-page-of-the-documentation-is-published-as-a-page-for-each-of-its-sections.md)): the page, which is the map of its sections, and a file for each section under a directory of the page's name. A link between two carried files leads to the file; a link to any other page of the documentation leads to its Markdown on the site, and a link to the repository stays one.
4. **`docs/README.md` is where an agent starts**: each file with what it says and how long it is, then where the rest is, the changelog beside the README and the pack of the version (ADR-0190).
5. **The README's block for an agent names the files of the package first**, and the pack of the version for everything they do not hold. The `web` package, which has carried the files of the whole documentation since [ADR-0101](0101-the-web-ui-is-published-as-a-package-that-builds-the-pages-with-an-installations-own.md), says where they are in it.
6. **A library's README shows one use that runs**: under "Usage", a whole module that reads a pack anyone can check out. `pnpm check` compiles every `ts` block of the libraries' READMEs against the packages as built (`scripts/check-readme-examples.mjs`), so an example that names an export or an option that is gone fails there.

## Consequences

- An agent without a network reads the contract of the version in front of it, and one with a network no longer needs it for these pages.
- A package grows by its pages: `core` by about 90 KB packed and 270 KB installed, the others by 25 to 60 KB packed.
- The same page is in several packages, the REST API in three. Each copy is the page of that package's version, and the packages share one version ([ADR-0058](0058-the-published-packages-share-one-version.md)), so the copies of one installation agree.
- A package is packed with the web workspace's tooling and with `@skillcdn/core` built. The release workflow installs the workspace and builds the packages before it packs them, as it did; packing one package alone from a checkout that was never built fails and says why.
- The pages are the ones of the version: a mistake mended later is mended in the next release, as with the pinned address.
- `docs/` of a library package is made, never written: git ignores it, and a file put there by hand is removed by the next pack.
- An example is compiled and not run by the check, since it reads a checkout or a server the check does not have. It is run by whoever changes it.
- `inference` and `brand` carry no page: the page of `inference` would be the self-hosting guide, the longest of the documentation, most of which is not about the package; its README gained the example alone.
- **Rejected:**
  - the files whole, as the repository has them: three of them are past sixty thousand characters, which is why the site publishes them a section at a time; tried beside the split form, an agent read such a file whole or searched it for words it guessed, where the map let it open the section it needed;
  - the pages in `core` alone, with the other packages pointing at its copy: where `core` is beside a package depends on what installed it, so a README cannot name the path;
  - every page in every package: a package would carry the guide to running a deployment to say what its own answers mean;
  - a file of instructions for agents at the root of a package, or a skill inside it: nothing loads either from `node_modules`, and the README, which is read, says in one paragraph what they would;
  - a table of the pages of each package, kept apart from the READMEs: two lists to keep in step, where the sentence that names a file can be the list.
