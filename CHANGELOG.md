# Changelog

What each release of SkillCDN changed, newest first: the packages on npm and the image, which share one version.
An entry that begins with `Breaking:` takes something away or changes what it means, and one that begins with `Deprecated:` says that a later release will ([what a release keeps](docs/specs/stability.md)).
Each entry names what it is of: a package by its name, and `image` for what an installation runs.
The releases before the first section here are in the changelog of each package.

## 0.8.0

### Breaking

- **core, indexer, reader, client, serve, cli** ([`b5fa652`](https://github.com/skillcdn/skillcdn/commit/b5fa65203585bc474ec379f5c2249258ecbfb191)) · Breaking: the instructions a connection is given changed, for every mount and most for a pack whose folders of skills say what they are for.

  The first line of every mount's instructions now begins with what the pack is, `<name>: <description>`, where it has a description, and then says where it is from, `Skills and documents from ...`; it began with where the pack is from. A host that shows its model only the beginning of the instructions then shows what the pack makes, so a description that names the pack's jobs in its first 200 characters is what such a model goes by.

  A mount in which a folder of skills describes itself (a `SKILLCDN.md` or a README with a description, beside its skills) is now told its kinds of work in the place of a row for each folder. After the first line come the page to start at, a line for each kind with the first sentence of its folder's description, how a job of one of the kinds goes on (`search_repo` kept to the kind's folder, then `load_skill`), the folders that hold documents with their counts, and one line on the four tools. The line that named the mount's manifest is not said in this layout. Where 2,000 characters do not hold it, the kinds say less first, each cut to one length, then the line of the documents is left out, then the last kinds are counted in a line, then the page to start at is left out, and last the first line is cut at its end. The instructions are the same whether `skills/list` names the mount's skills or not, so a model is told the kinds and the way to a skill either way.

  Every other mount keeps its rows. Two more changes hold for all instructions. No line names the prefix of the skills extension any more: no model can use it, and a host that implements the extension has the addresses from it. And a long skill is described as a page of `load_skill` shows it, to be continued as each page says until one says the skill is complete, where the text named a `nextCursor` field that a text result does not have. The description of the `load_skill` tool says it the same way.

  What to do about it: a pack that wants its kinds said gives each folder of skills a description whose first sentence says the jobs its skills do, and `skillcdn check` prints the instructions as a client gets them, with what the bound cost. A program that read the instructions for the `skill://` prefix takes it from `skills/list`, `skills/get` or the REST listing, and one that matched their beginning looks for `Skills and documents from` after the description.

  - `@skillcdn/core`: `renderInstructions` and `fitInstructions` write the instructions so; `InstructionsFit` says which layout it is (`kinds`), and its `rows`, `listed` and `shortened` count the kinds there. `fitKinds` takes the line its lines begin with as a fourth argument.
  - `@skillcdn/serve`: `createMountServer` gives a connection these instructions.
  - `@skillcdn/cli`: `skillcdn mcp` and `skillcdn serve` serve them; `skillcdn skills <pack>` prints them above its listing, with the search of a kind's folder and the load as lines to type; `skillcdn check` says what the bound cost the kinds where those are said.
  - `@skillcdn/indexer`, `@skillcdn/reader` and `@skillcdn/client` carry the pages that say so.

- **core, indexer, reader, client, serve, cli** ([`ae71c97`](https://github.com/skillcdn/skillcdn/commit/ae71c9798681a537b18c081c2e8fcb61d95d8598)) · Breaking: `skills/list` of the MCP skills extension names the skills of a mount only while their names and descriptions come to at most 4,000 characters together. Over that it answers no entry, on every page, and `resources/list` with it. A host that implements the extension gives its model a name and a description for every listed skill in every request, within a budget every skill of the session shares, so a large pack cost every request and took the room of the other skills' descriptions.

  Nothing else of the extension changes. Every skill is answered by its URI as before (`skills/get`, `resources/read`, `resources/directory/read`), the tools find and load it, and `GET /api/v1/listing/<address>` names every skill whatever `skills/list` does. The rule is all or nothing and the bound is no setting: a pack lists the same skills at every deployment and from the command.

  What to do about it: a program that took a pack's skills from `skills/list` reads them from the REST listing, or by their URIs, where it needs them all. To have skills listed by a host, connect the address of a folder whose skills fit (`.../gh/<owner>/<repo>/<folder>`), or shorten the descriptions: what a skill does and when to use it, in the first sentence.

  - `@skillcdn/serve`: `createMountServer` answers `skills/list` and `resources/list` by this rule; the REST routes are as they were.
  - `@skillcdn/cli`: `skillcdn mcp` and `skillcdn serve` serve it; `skillcdn skills` prints every skill, as before.
  - `@skillcdn/core`: the new `fitSkillListing` says whether the skills of a mount are named, with the two numbers it goes by, and `SKILL_LISTING_MAX_LENGTH` is the bound.
  - `@skillcdn/reader`: `Reader.listSkills` takes `bounded`, which answers as `skills/list` does; without it, it answers every skill, as before.
  - `@skillcdn/indexer` and `@skillcdn/client` carry the pages that say so.

### Changes

- **core, indexer, cli** ([`71755a1`](https://github.com/skillcdn/skillcdn/commit/71755a10991f47cb106706fc8e45eabc449cbfd1)) · A document that opens with a list whose items run over several lines is described by its first paragraph, where it was described by the second line of an item. The description of a plain Markdown document is the first paragraph after its title, with lists and quotes skipped on the way; only the line that opens an item was skipped, so the line that carries an item on, indented under its text or not, and the second paragraph of an item were taken for that paragraph. The same holds for a numbered list, for an item under an item, and for the line that carries a quote on without its `>`. A paragraph written right under a list or a quote, with no blank line between them, is part of it, as a Markdown renderer shows it, and is no longer the description.

  - `@skillcdn/core`: `summarizeMarkdown` answers that description.
  - `@skillcdn/indexer`: an index carries it for every document without a front-matter `description`, and for a README that introduces a folder. The version of the reading rules is 24, so a commit indexed before is indexed again when it is next asked for, and is served from the index it has until then.
  - `@skillcdn/cli`: `skillcdn check`, `browse` and `find` over a directory show it at once, since they read the directory each time.

- **core, indexer, reader, client, serve, cli** ([`b3ed083`](https://github.com/skillcdn/skillcdn/commit/b3ed083d41728bfe017be7c13db75590bc881b1d)) · The package carries the pages of the documentation it implements, as Markdown, in `docs/`. An agent that works in a project which installed the package reads the contract of this version where it reads the rest of the package, in `node_modules`, and needs no network for it.

  - `docs/README.md` lists the files, with what each says and how long it is. A long page is a map of its sections, and each section is a file of its own under a directory of the page's name.
  - `@skillcdn/core` carries the SkillCDN Format, addresses, what an agent gets over MCP and the REST API; `@skillcdn/indexer` the format; `@skillcdn/reader` what an agent gets over MCP; `@skillcdn/client` the REST API and addresses; `@skillcdn/serve` what an agent gets over MCP and the REST API; `@skillcdn/cli` the format and addresses.
  - The README names these files first, then the changelog, then the pack of this version for everything they do not hold.

- **core, indexer, inference, reader, client, serve, cli, brand** ([`04d46c5`](https://github.com/skillcdn/skillcdn/commit/04d46c5e61be40eae44690c02bec5d9a6dbe4573)) · The links of the README, the changelog and the pages a package carries into the repository lead to the files of the package's own version, at the tag of its release, and no longer to the main branch. A specification or a decision that moves or changes later does so under no version that is out, and what a link shows is what held when the version was made.

  The links of 0.7.1 and earlier lead to the main branch, where the pages they name have moved since; they are left as they are.

- **core, reader, serve, cli** ([`2a5de73`](https://github.com/skillcdn/skillcdn/commit/2a5de7371c71d311c05d3a8e5eb729cef10b4352)) · A search result no longer names a section that holds nothing but its heading, such as a chapter's heading right above its first part's or `## 1.2.0` of a changelog above `### Patch Changes`: reading it returned the heading line alone. The sections under it are found by its heading, which is in their path, so `skillcdn find` and `search_repo` asked for `1.2.0` name `1.2.0 > Minor Changes` and `1.2.0 > Patch Changes`; where the search by meaning found such a section, the first section under it that holds text is named in its place, and nothing where none stands under it. The outline still lists the section, what a section is does not change, and nothing is indexed or embedded again. A query that matched by the text of sections answers as before.

  - `@skillcdn/core`: `matchSections` and `sectionsMatching` answer no such section, and the new `sectionsNamedFor` gives the sections a result names for sections found by other means than their words.
  - `@skillcdn/reader`, `@skillcdn/serve` and `@skillcdn/cli`: `find` over a directory or a deployment, `search_repo` and the `find` route of the REST API name sections by that rule.

- **core, indexer, reader, client, serve, cli, web** ([`c25db8a`](https://github.com/skillcdn/skillcdn/commit/c25db8a2cdfcb2cf5da42c96be3c81f9448e5da7)) · The tables of the README and of the pages of the documentation a package carries hold what is looked up: a cell that held a paragraph says what the thing is, and the rest stands right under the table, in a list keyed by the row. In the README of `@skillcdn/web`, "Where the design lives" has a section for each part where it had a table. Nothing that was said is gone.

- **core, indexer, reader, client, serve, cli** ([`6dc3a9e`](https://github.com/skillcdn/skillcdn/commit/6dc3a9eb52bfe25844c4e6c362a1e573b22c295b)) · `skillcdn check` says whether `skills/list` of the MCP skills extension names the pack's skills when it is connected at its root, in one line under the count of the skills: `Skills extension: skills/list names the 6 listed skills (2143 of 4000 characters of names and descriptions).`, or that it names none of them, with what their names and descriptions come to, that each is found and loaded through the tools all the same, and that a folder connected by its own address is named when its skills fit. It is information for the author: no diagnostic, no warning, no note, and the exit code is what it was. A pack none of whose skills the extension serves has no such line.

  - `@skillcdn/indexer`: `checkDirectory` prints the line; `reviewDirectory` answers what it did.
  - `@skillcdn/cli`: `skillcdn check` prints it, and the `check` role of the server image with it.
  - `@skillcdn/core`, `@skillcdn/reader`, `@skillcdn/serve` and `@skillcdn/client` carry the pages that say so.

- **core, indexer, reader, client, serve, cli, web** ([`917968c`](https://github.com/skillcdn/skillcdn/commit/917968cef03f8c58ee8b97ba919402049ec2cd82)) · The documentation says behaviour that until now only the decision records held, in the README and in the pages a package carries: among it how a failed indexing is tried again, what names a crawler, where a page of a skill may end, which usage errors the command refuses with `64`, and what an operator has to know of a secret that is changed, of a release built by a later run and of what a deployment keeps. Where a page said otherwise than the code does, it now says what the code does: which requests get a page, who puts a kept version of a pack back, that the server counts a client's registrations itself, that a published pack is received as a finished one, and that a query in another language finds a skill by its translations.

- **core, indexer, inference, reader, client, serve, cli, brand, web** ([`654a593`](https://github.com/skillcdn/skillcdn/commit/654a59315532d32def8dc57bc1d65d0ceb64d714)) · The license is the Apache License 2.0 from this version on, in place of FSL-1.1-ALv2: no use is reserved any more, a competing product or service included. The package says `Apache-2.0` in its `license` field and carries the text of the license as `LICENSE`, with a `NOTICE`, where it carried `LICENSE.md`.

  Versions 0.7.1 and earlier may be used under the Apache License 2.0 as well, so nothing has to be upgraded to have these terms. The [README of the repository](https://github.com/skillcdn/skillcdn#license) says so.

  `@skillcdn/brand` is the exception, as before: the pictures of the brand stay under the SkillCDN Trademark Policy, and the name and the logos are not licensed with the code. Its `LICENSE.md`, its README and the policy it ships name the Apache License 2.0 where they named the license of the code.

- **core, indexer, inference, reader, client, serve, cli** ([`b7cdd60`](https://github.com/skillcdn/skillcdn/commit/b7cdd606fa4d11c64ab57ff4efa465e6b325c79f)) · The README, and the pages of the documentation a package carries, link a decision by the page of its area (`docs/adr/<area>.md`): the decisions of the project are now kept a page an area, each saying what holds today. A link of an earlier version leads to a file of one decision, which is no longer on the main branch; the commit the page names in `docs/adr/README.md` has them.

- **core, reader, serve** ([`4c6a917`](https://github.com/skillcdn/skillcdn/commit/4c6a91792a41d2963fd40b4315f9264d017c2407)) · The page on what an agent gets over MCP, which the package carries, records what one more host was seen to do with a pack: a model that is shown only the beginning of the connection's instructions before it looks for the tools turns to the pack for the jobs the pack's description names there, and for no others. The guide on writing a repository says what follows for a description.

- **indexer, inference, reader, serve** ([`b3ed083`](https://github.com/skillcdn/skillcdn/commit/b3ed083d41728bfe017be7c13db75590bc881b1d)) · The README shows one use that runs, under "Usage": a whole module, on the reference pack where it reads one.

  - `@skillcdn/indexer`: checking a directory as `skillcdn check` does, and the same read as data.
  - `@skillcdn/reader`: reading a directory, searching it and loading a skill page by page.
  - `@skillcdn/serve`: serving a directory over MCP and the REST API.
  - `@skillcdn/inference`: embedding documents and a query through an inference server.

- **serve** ([`1c1932f`](https://github.com/skillcdn/skillcdn/commit/1c1932fa526a6df4b62d8a687fc2384f20996fa3)) · Requires the releases of hono and of its Node.js server adapter that carry security fixes: `hono` 5.0.3 and `@hono/node-server` 2.1.13 at least. Four of the adapter's fixes hold for every listener made with it, so for `listenOn` and `skillcdn serve`: a `Host` header that names more than a host is refused whatever its length, where one could put a path of its own into the URL the app routes on; a request whose path holds a dot segment written as `%2e` is answered `400`, where the segment was resolved and the app was reached under another path than a proxy in front had read; a response header with an invalid value is answered `500` and no longer ends the process; and an error raised while a response is written is logged and no longer sent to the client. The others are in parts neither of the two turns on, the adapter's `websocket` option and `serveStatic`, hono's `validator()` and a route that ends in a parameter with a pattern and a trailing slash: an application that builds an app or a listener of its own on these packages beside this one gets them with the update. The MCP SDK it serves with is 2.6.0.

- **cli** ([`7c6e23c`](https://github.com/skillcdn/skillcdn/commit/7c6e23c0b25f2ff2b683921fcf7b212bd72eb06e)) · The README lists `rows` and `code` in the table of the commands that read a pack: a blank line had cut the two rows off the table, so they were shown as a line of text with its `|` marks.

- **web** ([`9bc5c0d`](https://github.com/skillcdn/skillcdn/commit/9bc5c0d6f9ade27aef607bcecdcbd5c580aa7b10)) · The self-hosting page shows the first row of the admin API's table whole: the request that reads the operator's lists, `GET /admin/v1/repositories[?kind=verified|featured|blocked]`, and what it does. The pipes of its query had cut the row into four cells, so the page showed the request up to the first pipe and nothing of what it does.

- **web** ([`4d39d4f`](https://github.com/skillcdn/skillcdn/commit/4d39d4f639776e22ee5b8d2fd90af1943cf960d6)) · The self-hosting page says what the privacy policy of a public deployment has to say of an agent's call: what a call sends, what the access log and the usage statistics keep of it, and that the query of a call is stored nowhere.

- **web** ([`b3ed083`](https://github.com/skillcdn/skillcdn/commit/b3ed083d41728bfe017be7c13db75590bc881b1d)) · The README tells an agent where the documentation is in the package: under `documentation/`, at the paths the files have in the repository, with `documentation/docs/nav.json` listing them and the page each one is.

- **web** ([`7692eb5`](https://github.com/skillcdn/skillcdn/commit/7692eb5299aa4bf7d13e6c6c2d26633672056d8d)) · Asks for `vite` 8.4.4 at least as its peer, and for `@types/react` 19.3.4 at least where the types are installed: the releases the pages are built and tested with. An installation that holds an older Vite 8 updates it together with the package. Nothing changes in the pages or in how `skillcdn-web build` is used.
