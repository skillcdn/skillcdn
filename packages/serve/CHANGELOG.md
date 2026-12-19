# @skillcdn/serve

## 0.7.2

### Patch Changes

- [`b3ed083`](https://github.com/skillcdn/skillcdn/commit/b3ed083d41728bfe017be7c13db75590bc881b1d) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The package carries the pages of the documentation it implements, as Markdown, in `docs/`. An agent that works in a project which installed the package reads the contract of this version where it reads the rest of the package, in `node_modules`, and needs no network for it.
  
  - `docs/README.md` lists the files, with what each says and how long it is. A long page is a map of its sections, and each section is a file of its own under a directory of the page's name.
  - `@skillcdn/core` carries the SkillCDN Format, addresses, what an agent gets over MCP and the REST API; `@skillcdn/indexer` the format; `@skillcdn/reader` what an agent gets over MCP; `@skillcdn/client` the REST API and addresses; `@skillcdn/serve` what an agent gets over MCP and the REST API; `@skillcdn/cli` the format and addresses.
  - The README names these files first, then the changelog, then the pack of this version for everything they do not hold.

- [`b3ed083`](https://github.com/skillcdn/skillcdn/commit/b3ed083d41728bfe017be7c13db75590bc881b1d) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The README shows one use that runs, under "Usage": a whole module, on the reference pack where it reads one.
  
  - `@skillcdn/indexer`: checking a directory as `skillcdn check` does, and the same read as data.
  - `@skillcdn/reader`: reading a directory, searching it and loading a skill page by page.
  - `@skillcdn/serve`: serving a directory over MCP and the REST API.
  - `@skillcdn/inference`: embedding documents and a query through an inference server.
- Updated dependencies [[`b3ed083`](https://github.com/skillcdn/skillcdn/commit/b3ed083d41728bfe017be7c13db75590bc881b1d), [`b3ed083`](https://github.com/skillcdn/skillcdn/commit/b3ed083d41728bfe017be7c13db75590bc881b1d)]:
  - @skillcdn/core@0.7.2
  - @skillcdn/reader@0.7.2

## 0.7.1

### Patch Changes

- [`fa6886a`](https://github.com/skillcdn/skillcdn/commit/fa6886a6c7143eae990729415c549a78e77fcffa) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The package's README says, near its top, where the documentation of its own version is: the documentation pack pinned to the tag of the release, `https://skillcdn.ai/gh/skillcdn/skillcdn@@skillcdn/<name>@<version>:`, which an MCP client connects and `skillcdn find` searches, so that an agent that meets the package on the registry or in `node_modules` reads what describes the version in front of it and not what is next. `CHANGELOG.md` is now among the files the package publishes, and its `homepage` is its page of the documentation.
- Updated dependencies [[`b250fb6`](https://github.com/skillcdn/skillcdn/commit/b250fb694831b56911f72940cb74141caba229c1), [`4f7c286`](https://github.com/skillcdn/skillcdn/commit/4f7c2866d97999996fd8e5815efe52538d284ee5), [`fa6886a`](https://github.com/skillcdn/skillcdn/commit/fa6886a6c7143eae990729415c549a78e77fcffa), [`26deb82`](https://github.com/skillcdn/skillcdn/commit/26deb82dfd6d00ff397f8984ee19718f865bec9c), [`2a20507`](https://github.com/skillcdn/skillcdn/commit/2a205075db099b827738a48f65a5b2ac75231cf8)]:
  - @skillcdn/core@0.7.1
  - @skillcdn/reader@0.7.1

## 0.7.0

### Minor Changes

- [`5db89a1`](https://github.com/skillcdn/skillcdn/commit/5db89a193bc150638af18fdc99568368b3ad0519) Thanks [@samo-lucid](https://github.com/samo-lucid)! - Breaking: `skillcdn serve` answers only requests addressed to it by a name of its own, and none sent by a web page of another origin: any other request is refused with `403` at every route, the MCP endpoint and the listing included, and the REST routes no longer send CORS headers. A web page that read a local server from another origin, and a client or a proxy that reaches the server under a host name it does not know, get `403` where they were answered. Commands, agents and MCP clients send no origin and are answered as before. The names of its own are `localhost`, an IP address, the host given with `--host`, each name given with the new `--allow-host <name>` (the name a proxy presents, an alias in DNS; give the option once for each), and, where the server listens beyond the loopback, as with `--host 0.0.0.0`, this machine's own name: as the system says it, its first label, and that label under `.local`, in any case. So other machines reach a server started for them at `http://<machine>:<port>` as well as by its IP address, wherever the network lets them in, and a server on the loopback alone does not answer at the machine's name. When it starts, the command says where it is reached beyond `localhost`, and, where it listens for other machines, that nothing signs anyone in. In `@skillcdn/serve`, `createLocalApp` does the same: it takes the `host` it listens on, the `names` it is reached by and the `machine`'s own name, and the new `localNames` and `listensBeyondLoopback` answer which names those make; `registerAddressRoutes` takes `cors: false` to send no CORS headers, and left out it lets a page of any origin read, as before.

- [`c2cd8e3`](https://github.com/skillcdn/skillcdn/commit/c2cd8e38deb515caad987b58d77e87e5825ab086) Thanks [@samo-lucid](https://github.com/samo-lucid)! - Breaking: the package is built on hono 5, where it was hono 4. `createLocalApp` returns an app of hono 5 and `registerAddressRoutes` takes one, so a program that hands it an app of its own moves to hono 5 with it; hono 5 runs on Node.js 22.12 or later, below what this package already asks for. The MCP SDK it serves with is 2.5.0.

### Patch Changes

- [`b2e3942`](https://github.com/skillcdn/skillcdn/commit/b2e39420b8e653aae719f048e513ae09c36a9c85) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A REST route refuses a query parameter whose value is not percent-encoded from UTF-8 with `400 request.invalid`, naming the parameter, instead of searching for the escapes as they were sent and answering nothing. A shell of a legacy code page sends a word so, and an agent that reads a pack with `curl` was told only that nothing matched. A percent sign that begins no escape is still read as a character, as before. The new `queryNotUtf8` export gives an app that composes these routes the same check for its own.

- [`8bdbbe8`](https://github.com/skillcdn/skillcdn/commit/8bdbbe80f9bc93fe1e94a4ec2fee4c7d984de082) Thanks [@samo-lucid](https://github.com/samo-lucid)! - An address that serves nothing is answered with "Nothing was found at this address." instead of "The repository was not found.", which read wrong for a pack of a directory; the code, `mount.repo_not_found`, is the same.

- [`cb76f85`](https://github.com/skillcdn/skillcdn/commit/cb76f85f3d9ae45135caca307fd4670207246a88) Thanks [@samo-lucid](https://github.com/samo-lucid)! - Every answer of the REST routes that `registerAddressRoutes` puts on an app carries `x-content-type-options: nosniff`, so that a browser reads it as the type it says and as nothing else: a table sent as CSV by `rows` with `format=csv` is never taken for a script. `skillcdn serve` sends it too. The answers themselves do not change.

- [`6df69d4`](https://github.com/skillcdn/skillcdn/commit/6df69d4b15b9e8215159d33b8f82ad5bb79166d9) Thanks [@samo-lucid](https://github.com/samo-lucid)! - `answersAt(names, authority)` says whether a server that answers at `names`, as `localNames` writes them, answers a request addressed to an authority, the `host` or `host:port` of its URL or its `Host` header: at `localhost`, at an IP address and at each of the names, and nowhere else. It is the test `createLocalApp` makes of every request, for an app that makes it itself.

- [`c2bfaf2`](https://github.com/skillcdn/skillcdn/commit/c2bfaf2d0c771c8994acefd9675681631fb21584) Thanks [@samo-lucid](https://github.com/samo-lucid)! - An app that limits what one client may ask raises `RequestLimitedError` of `@skillcdn/core` from its reader or its search, and the edges answer it: the address routes with `429`, `request.limited`, `retry-after` and `cache-control: no-store`; a tool of a mount and `search_packs` with an error result that is the error's sentence; a method of the skills extension with a failure that carries it. `createMountServer` still makes a server for a client refused while the mount is described, as for a mount whose commit is not indexed yet. An app that raises no such error is served as before.
- Updated dependencies [[`0b541f7`](https://github.com/skillcdn/skillcdn/commit/0b541f714ef254e02d5f0f7f89748d7be6620788), [`562bdec`](https://github.com/skillcdn/skillcdn/commit/562bdec79e1137225376fe00b4224b5396ee466b), [`c2bfaf2`](https://github.com/skillcdn/skillcdn/commit/c2bfaf2d0c771c8994acefd9675681631fb21584), [`f2740c4`](https://github.com/skillcdn/skillcdn/commit/f2740c4b62613cb3de1c60341475e7217f94b5a8), [`25d002d`](https://github.com/skillcdn/skillcdn/commit/25d002d7577b72907d0a3ada5eb4e48be503f3df), [`b489f1d`](https://github.com/skillcdn/skillcdn/commit/b489f1d8ee5dcbb99087cc1e281da37a1aac9312), [`e47e0b3`](https://github.com/skillcdn/skillcdn/commit/e47e0b35e5e969dca63a0894815240b35b678fc9), [`8878188`](https://github.com/skillcdn/skillcdn/commit/88781884fdcb6094cd6d971a83fdecd8b05f80db), [`e7b90cb`](https://github.com/skillcdn/skillcdn/commit/e7b90cb44eee136ba2fe88a26343057e535cf183), [`a4ebb8d`](https://github.com/skillcdn/skillcdn/commit/a4ebb8df89606d9f679f60844fea6d0e45a91378), [`077b1e3`](https://github.com/skillcdn/skillcdn/commit/077b1e3c36d3c3d69975147d2c3a0ad67a83f929), [`0695f9d`](https://github.com/skillcdn/skillcdn/commit/0695f9dcab213f2f604d75fcea25bdacf31e3f98), [`5dcd6fb`](https://github.com/skillcdn/skillcdn/commit/5dcd6fb41d513cdfe71cf43e8dc9e9ba60a7fd10), [`ba8584e`](https://github.com/skillcdn/skillcdn/commit/ba8584ec2c210b2999d0f6d8b9088b1751cba6b3), [`268bfe2`](https://github.com/skillcdn/skillcdn/commit/268bfe2250d9291696b052db1dd616a55d2292b5), [`695bfd0`](https://github.com/skillcdn/skillcdn/commit/695bfd0a0ae0ff38efa2bfa7a72869ec1a8a7703), [`b974341`](https://github.com/skillcdn/skillcdn/commit/b9743416c5818ff5433fbdf555cd025be4a98649), [`3a0e9a5`](https://github.com/skillcdn/skillcdn/commit/3a0e9a5d2b06435881607e6efc17484345400811), [`d97b6e1`](https://github.com/skillcdn/skillcdn/commit/d97b6e149cbedd866896d0f013792cdfd2b866ea), [`8ab6c18`](https://github.com/skillcdn/skillcdn/commit/8ab6c1869f57b8b330546642bc40d633cf4a0df8), [`dbf0586`](https://github.com/skillcdn/skillcdn/commit/dbf058626c355ce5625d0f8fd0e267dd4040044d), [`5d753cf`](https://github.com/skillcdn/skillcdn/commit/5d753cf0956357a6a704f0a7dfa732f278c720e8), [`e7b5738`](https://github.com/skillcdn/skillcdn/commit/e7b5738c99d443ed99aed9753bf0b53e53048ad5), [`cc45a12`](https://github.com/skillcdn/skillcdn/commit/cc45a12b347af9a3b30eabce0bf67c5a90671b30), [`66d0ad5`](https://github.com/skillcdn/skillcdn/commit/66d0ad5340d29e3d4ce3d2ad281fbbfa5b15652e), [`874ce16`](https://github.com/skillcdn/skillcdn/commit/874ce1620296029708df9221bae979254143d221), [`55f7f5a`](https://github.com/skillcdn/skillcdn/commit/55f7f5a76fdcb2208288e6528e5203ff855f44b4), [`c06c13b`](https://github.com/skillcdn/skillcdn/commit/c06c13b5fa5939dc9b3734cd5a278e4b862425bb), [`d95b192`](https://github.com/skillcdn/skillcdn/commit/d95b192a73efd624c131102094e2c1ace4bda7e6)]:
  - @skillcdn/core@0.7.0
  - @skillcdn/reader@0.7.0

## 0.6.6

### Patch Changes

- [`bd37a6c`](https://github.com/skillcdn/skillcdn/commit/bd37a6c06ec8487106ff5e3e425b67d546e203b2) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A read that takes a folder takes it as it is written, with its closing slash: `path: "design/"` for `browse_repo` and `search_repo`, `?path=design/` on the REST routes `browse`, `find`, `files`, `rows` and `code`, and `skillcdn browse <pack> design/`, `file`, `rows` and `code` as `find --path` already did. The instructions of a connection, the kinds of work and the first line of a search kept to a folder all write a folder that way, and a read given the folder as it was named answered `Use a repository-root path inside the mounted folder.`, or that the path holds an empty segment. The path is read without the slash and a result names it as before. Nothing else of a path is repaired: `design//` and a leading slash are refused as they were, the path of an address takes no closing slash, and neither does a read of a file alone, `load_skill` and the bytes of a file ([ADR-0148](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0148-a-read-takes-a-folder-as-it-is-written-with-its-closing-slash.md)).
- Updated dependencies [[`bd37a6c`](https://github.com/skillcdn/skillcdn/commit/bd37a6c06ec8487106ff5e3e425b67d546e203b2), [`40346b5`](https://github.com/skillcdn/skillcdn/commit/40346b53fbbb95b8463ad0a42af1b0d0dd36fa5c), [`1deb9d2`](https://github.com/skillcdn/skillcdn/commit/1deb9d22ef8752b6e067721a094993f7baef75df)]:
  - @skillcdn/reader@0.6.6
  - @skillcdn/core@0.6.6

## 0.6.5

### Patch Changes

- Updated dependencies [[`c8de508`](https://github.com/skillcdn/skillcdn/commit/c8de5085283d8cdf0b6306984152a6999166ab17), [`bb49ac0`](https://github.com/skillcdn/skillcdn/commit/bb49ac05e00ca9e259af248a0aaaff9b5c416ead), [`48cbee0`](https://github.com/skillcdn/skillcdn/commit/48cbee0bb8f14e6ebcc62ca37f71b831dbcbd63a)]:
  - @skillcdn/core@0.6.5
  - @skillcdn/reader@0.6.5

## 0.6.4

### Patch Changes

- [`bbd8540`](https://github.com/skillcdn/skillcdn/commit/bbd8540c97701e3a009d780afbd5170f007760e9) Thanks [@kdxlabs-erato](https://github.com/kdxlabs-erato)! - A search narrowed to a folder names the folder in its first sentence: `1 result for "card" under design/ in acme/skills (commit 0123456):`, and `No results for "card" under news/ in ...` where it found nothing, which now says that the folder can be left out, beside the other words to try. `search_repo` with a `path`, `skillcdn find --path` and a listing made with `renderFindResult` for a path all say it; a search of the whole mount reads as before. Until now the sentence named the repository alone, so nothing found in one folder read as nothing found in the pack.

- [`0b6cc77`](https://github.com/skillcdn/skillcdn/commit/0b6cc77aa6fbaa14ae31daaaa0ce49846fb97262) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A search inside a pack says how its results match the query, and says so when none does. It answered with the nearest it had whether or not one fit; now each result of a page carries `match`: `strength`, `close` where a layer of the search vouches for it and `loose` where none does and one has grounds against it, `by`, the layers it rests on (`words`, `meaning`, `reranker`), and the evidence, the share of the query's words it holds, the similarity of its nearest section and the reranker's score. A skill is judged by what it is called and described as, in the original or a translation, and a section of its instructions or of a file the words found vouches for it as well where it holds two thirds of the query; a document is judged by the section that holds the most of the query, and its words never count against it. `search_repo` and `skillcdn find` say it in the text: a close match says so after its name (`; a close match by words and meaning`), the loose ones follow the other results on a line each with what counts against them, and where every result is loose the first sentence is `No close match for "…" in …`, or, where every skill of the page is loose and a document is not, it ends with `; no skill among them matches closely`. Which results a page holds and their order are unchanged, and so are a listing and the search across the packs.
  
  What the numbers of a model mean is said by whoever runs it, with no default: `EMBEDDINGS_NEAR` and `EMBEDDINGS_FAR` for the similarity of the embedding model, `RERANKER_RELEVANT` and `RERANKER_IRRELEVANT` for the reranker's score, read by a deployment and by the command alike, and `scales` of the reader's `meaning`. Unset, a result is judged by its words alone. New in `core`: `matchOf`, `heldShare`, `saidShare`, `writtenIn`, `sectionsMatching`, the types `FindMatch`, `MatchScales`, `MatchEvidence` and `MatchLayer`, and `restFindMatchSchema`.

- [`a3dcdff`](https://github.com/skillcdn/skillcdn/commit/a3dcdffc6b3237032eb4e9d376be101a4049dde5) Thanks [@kdxlabs-erato](https://github.com/kdxlabs-erato)! - A search inside a pack says of each result what choosing needs, and `skillcdn find` says the next step once. A result is its name, its path and the start of its description, at most 160 characters where it was 360, and a skill's matching files are one line, the first three by their paths in its folder and the count of the rest, where each took a line with its whole path and its title. `search_repo` and `skillcdn find` both answer so: five results of the reference pack are 1,804 bytes where they were 2,908, and ten are 4,904 where they were 8,853. `skillcdn find --full` prints everything as before, and so does `full: true` of the `find` read of `readPack` and of `renderFindResult`. Where `find` found a skill, its first page ends its results with `Load the one that fits, or go on without one where none does: skillcdn skill <pack> <its path>`; a program that prints the read through `readPack` says its own line with `loadFound`, by default `<words.load> <its path>`, and needs no sentence of its own above a search. A document's sections, a listing, the search across the packs and the REST API are unchanged.

- [`aabd402`](https://github.com/skillcdn/skillcdn/commit/aabd40209517bd29b86743552ed3abf7af66e177) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The search across every pack says of a result what choosing needs and how it matches, as a search inside a pack does: under the address of its pack, a result is its name, its path and the start of its description, at most 160 characters, and a close match says so after its name; the loose ones follow the others with what counts against them, and the first sentence says `No close match for "…" across 7 packs.` where every result is loose. `search_packs` and `skillcdn search` print it, `skillcdn search --full` prints everything the search keeps of a result, and `renderHubResult` takes `{ full }` for a program. Over REST, `GET /api/v1/search` gives each item `match`, as `find` does.

- [`e090887`](https://github.com/skillcdn/skillcdn/commit/e0908870348f18ecc36b8f2cf9b90c7c708ab388) Thanks [@kdxlabs-erato](https://github.com/kdxlabs-erato)! - Every tool of `createMountServer` and `createHubServer` states all four hints of the protocol in its annotations, and its title there as well. `destructiveHint: false` is new: left out, the protocol takes it for `true`, and the directories from which people add an MCP server to Claude or ChatGPT check each tool for it. `annotations.title` repeats the tool's `title`, for a client of the revision in which a tool had no title of its own. The other three hints are as they were.
- Updated dependencies [[`40e2238`](https://github.com/skillcdn/skillcdn/commit/40e22386041fc93dc1b696ebeed3ce71d5f25529), [`bbd8540`](https://github.com/skillcdn/skillcdn/commit/bbd8540c97701e3a009d780afbd5170f007760e9), [`b812c5c`](https://github.com/skillcdn/skillcdn/commit/b812c5c5265dc967cc46b1e2d928fdf07ec4745b), [`0b6cc77`](https://github.com/skillcdn/skillcdn/commit/0b6cc77aa6fbaa14ae31daaaa0ce49846fb97262), [`a3dcdff`](https://github.com/skillcdn/skillcdn/commit/a3dcdffc6b3237032eb4e9d376be101a4049dde5), [`784b6fc`](https://github.com/skillcdn/skillcdn/commit/784b6fc43cb185cd4ca0182568ebfe57dead2883), [`aabd402`](https://github.com/skillcdn/skillcdn/commit/aabd40209517bd29b86743552ed3abf7af66e177)]:
  - @skillcdn/core@0.6.4
  - @skillcdn/reader@0.6.4

## 0.6.3

### Patch Changes

- Updated dependencies [[`ca96360`](https://github.com/skillcdn/skillcdn/commit/ca963600cf2d944758dedcac9daa950282301588), [`a25ff86`](https://github.com/skillcdn/skillcdn/commit/a25ff86ae1f40cca6ef856f54f0c2652434c3921), [`03b8fb8`](https://github.com/skillcdn/skillcdn/commit/03b8fb8ad01d14c3722fcdcff98114b73cb6d9ca), [`1bf5fd3`](https://github.com/skillcdn/skillcdn/commit/1bf5fd3f4bc49cec2bdd1817430d56503d6d2a3c)]:
  - @skillcdn/core@0.6.3
  - @skillcdn/reader@0.6.3

## 0.6.2

### Patch Changes

- [`6c485d6`](https://github.com/skillcdn/skillcdn/commit/6c485d6eb174c1497935f4237d20bcd5564e437f) Thanks [@kdxlabs-erato](https://github.com/kdxlabs-erato)! - `server/discover`, `tools/list` and `prompts/list` can say how long a client of the current protocol revision (2026-07-28) keeps them ([ADR-0127](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0127-discovery-and-the-lists-say-how-long-a-client-keeps-them-and-whose-they-are.md)). They left with `ttlMs: 0` and `cacheScope: private` whatever the mount was.
  
  - **`createMountServer` takes `surfaceTtlMs`** in its dependencies, in whole milliseconds. `tools/list` and `prompts/list` are kept that long. `server/discover` is kept as long as the mount's ref is trusted (`trustedUntil`), five seconds while the commit is not indexed or another index answers for it, and never longer than `surfaceTtlMs`.
  - **`createHubServer` takes `surfaceTtlMs`** for its `tools/list` and its `server/discover`, with `cacheScope: public`. Where `packs` fails, its discovery says to keep nothing.
  - **`SURFACE_TTL_MS`** is the hour a deployment gives both.
  - `cacheScope` of the three follows the mount's `visibility`, as the results of the skills extension do.
  
  Left out, `surfaceTtlMs` is 0 and the three say to keep nothing, as before: `createLocalApp` and `serveOverStdio` give none. The answers of the earlier protocol revisions do not change.

- [`a522479`](https://github.com/skillcdn/skillcdn/commit/a5224798ab49897a3bd57efce5df7a665d2bca69) Thanks [@samo-lucid](https://github.com/samo-lucid)! - What one read of the command prints for an agent is bounded in bytes, as the hosts that run its commands count, and a part of a skill says what a page over MCP says ([ADR-0124](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0124-what-reaches-an-agent-is-bounded-in-bytes-on-either-route-and-a-part-says-what-a-page-says.md)).
  
  - **Every read of the command keeps within 28,000 bytes** (`COMMAND_OUTPUT_MAX_BYTES` of `@skillcdn/core`), where a skill was bounded at 28,000 characters and the other reads not at all. Text of three bytes a character passed both hosts measured: a skill in Hangul was printed in parts of some 49,000 bytes, which one host saved to a file and the other cut in the middle; it is now printed in parts of at most 17,600. A page of a file is ended after the last line that fits, a page of a folder, an outline or a search holds no more entries than fit, and `skillcdn skills` prints a long listing in pages, each ending with the command that lists the rest (`--cursor`).
  - **A part of a skill says how many pages of the skill follow it**, at its head with the command that prints the next part and again at its end, where it says not to use the skill, plan from it or answer from it yet and to read the next part now; its last line is that command, alone. The last part says `Skill context is complete: this was its last part.` Against a deployment that counts no pages a part says the same without the count.
  - **The command's first part shows a skill's lists as a first page over MCP does**: its files up to 3 KiB of paths, five references resolved, a long description, metadata or warnings shortened, with a line that names what was.
  - **`readPack` answers where a read goes on** (`next`: the `cursor` of the next part or page, with `pagesLeft` for a skill, or the `offset` of a file), so that a program built on it reads no text for it, and prints the sentences of a part in the caller's words, with the line its `nextPart` makes. A listing is printed in pages only for a caller that gives `nextPart`, and whole otherwise, as before. A caller that prints lines of its own beside the text says how many bytes they take (`room`), and the read keeps them free.
  - `@skillcdn/core` adds `COMMAND_OUTPUT_MAX_BYTES`, `fitsCommandOutput`, `utf8Length`, and `skillShown` and `fileShown`, what one answer shows of a page of a skill or of a file, which the MCP replies of `@skillcdn/serve` and the command now share; `ToolWords` takes `loadNext`, the line that reads on. `OUTPUT_CHARS` of `@skillcdn/cli` is deprecated, and is the same number.
  
  The MCP text, the pages, the cursors and the reading rules do not change.

- [`e46a7d0`](https://github.com/skillcdn/skillcdn/commit/e46a7d0ec28288f5bc4897350872a243ec7dc1bf) Thanks [@samo-lucid](https://github.com/samo-lucid)! - Requires the release of its Node.js server adapter that carries two security fixes: `@hono/node-server` 2.1.11 at least. Both are in the handling of an `Upgrade` request that is not for a WebSocket, and affect an application that turns on the adapter's `websocket` option: such a request was left open, and a connection reset at that moment ended the process. `listenOn` and `skillcdn serve` do not turn the option on, so nothing changes in how they answer; an application that builds its own listener on the adapter beside this package, with WebSockets, gets the fixes with the update.
- Updated dependencies [[`3ed5002`](https://github.com/skillcdn/skillcdn/commit/3ed5002a5cef7b0c77f0ec140f0e76c496a9a1f7), [`a522479`](https://github.com/skillcdn/skillcdn/commit/a5224798ab49897a3bd57efce5df7a665d2bca69)]:
  - @skillcdn/core@0.6.2
  - @skillcdn/reader@0.6.2

## 0.6.1

### Patch Changes

- Updated dependencies [[`08ee032`](https://github.com/skillcdn/skillcdn/commit/08ee032f7475c37c041904c12006990b3f469912), [`c752fe1`](https://github.com/skillcdn/skillcdn/commit/c752fe113d1c46095506fb44b9857bed8d517c5f)]:
  - @skillcdn/core@0.6.1
  - @skillcdn/reader@0.6.1

## 0.6.0

### Patch Changes

- [`fbfc31f`](https://github.com/skillcdn/skillcdn/commit/fbfc31f26081d20756d8d75cf11afdfc211c659b) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A page of a skill after the first, and a part `skillcdn skill` reads from `--cursor`, no longer says the `License` line again. 0.5.3 said that a later part leaves the license out, and the line stayed: it is written from the license the reader resolved for the skill, not from the front-matter field that was left out. The first page says it as before, and a skill that is only described says it on every answer, since the license is why nothing else follows.

- [`67e9d7d`](https://github.com/skillcdn/skillcdn/commit/67e9d7dadd0a58d9f28657f5f79ada1cccb3fda8) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A link whose destination is a skill URI names a file of another pack (ADR-0120): `[the base skill](skill://gh/acme/skills/design/card/SKILL.md)`, in a skill, in a manifest's rules or in any served Markdown document. The index keeps the link with the file that holds it and looks into no other repository. The first page of `load_skill` and a page of `read_repo_file` list what they link to in other packs, under `In other packs, not readable here:`, with how each is read at its pack; the REST API answers `packReferences` on a skill and on a file page. A destination under the scheme that is no skill URI, one with a ref or without a path, is the index diagnostic `pack_link_invalid`.
  
  `skillcdn check` lists the files of other packs a directory links to, and `skillcdn check --references [--url <origin>]` reads each once at a deployment: a file its pack does not have fails the check, and one that could not be asked about is `not known`. The reading rules are at version 22.
  
  In `@skillcdn/core`, `inspectMarkdownLinks` answers `packs`, and `PackLink`, `PackReference`, `restPackReferenceSchema` and `MAX_PACK_LINKS` are new; in `@skillcdn/indexer`, `checkDirectory` takes `verifyPackReferences`.

- [`9cce1dd`](https://github.com/skillcdn/skillcdn/commit/9cce1dd5af2481a23cbe8239f007c8ed63fb2381) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A page of a skill, and a part `skillcdn skill` prints, ends between two blocks of Markdown where it can (ADR-0118): outside a table and a fenced code block, and not right after a heading or a line that ends in a colon, when such a place is within 4,096 characters of where the page would end. A rule or a file that begins late on a page with no such place begins the next one. A table longer than that is still cut after a row, and the page that goes on with it says the table's first two lines again above its text; the REST skill route answers them as `tableHead`, beside the text and not in it. Cursors stay good: they are offsets into the same context.
  
  The first page of `load_skill` names what it shortened: an `Abbreviated above:` line says which of the description, the metadata and the warnings were, and the references beyond the five it resolves are named by the files they point to, with the count of any it has no room for. It said only that something was abbreviated.
  
  In `@skillcdn/core`, `contextLinesPage` takes `mayBeEmpty`, `tableHeadAt` is new, and a `SkillResult` may carry `tableHead`, `detailsAbbreviated` and `referencesUnlisted`.
- Updated dependencies [[`67e9d7d`](https://github.com/skillcdn/skillcdn/commit/67e9d7dadd0a58d9f28657f5f79ada1cccb3fda8), [`669e216`](https://github.com/skillcdn/skillcdn/commit/669e2167f754a1fa53cdde037e906dba71e10213), [`9cce1dd`](https://github.com/skillcdn/skillcdn/commit/9cce1dd5af2481a23cbe8239f007c8ed63fb2381), [`59a1ecd`](https://github.com/skillcdn/skillcdn/commit/59a1ecd5affa553f5e63ef3ea591d4a734c015a8), [`7e803b6`](https://github.com/skillcdn/skillcdn/commit/7e803b60a76015f93d809bf8a2b5362bae94593d)]:
  - @skillcdn/core@0.6.0
  - @skillcdn/reader@0.6.0

## 0.5.3

### Patch Changes

- [`7d386cf`](https://github.com/skillcdn/skillcdn/commit/7d386cf10e15d0675a8bb70a1806956eeb8397eb) Thanks [@dependabot[bot]](https://github.com/dependabot%5Bbot%5D)! - Requires the releases of its HTTP framework that carry security fixes: `hono` 4.13.18 and `@hono/node-server` 2.1.8 at least. The fixes are in helpers the package does not use itself: the validator, the body limit, `mount` with a `getPath` of its own, and the static file middleware with `allowPercentInPath`. An application that puts `registerAddressRoutes` on a Hono app of its own and uses one of them gets the fix with the update. `@hono/node-server` 2.1.8 also cancels the body of a response whose client has already disconnected. Nothing changes in how `skillcdn serve` and the library are used.
- Updated dependencies [[`a042163`](https://github.com/skillcdn/skillcdn/commit/a04216367ec8390a6ebbddf3a55b6a7c29b45f09), [`f86a5db`](https://github.com/skillcdn/skillcdn/commit/f86a5db7a720cdb458dd69bf160e414c934c6094), [`616989e`](https://github.com/skillcdn/skillcdn/commit/616989ea3b6793001ad841ee35a0207ad967c434)]:
  - @skillcdn/core@0.5.3
  - @skillcdn/reader@0.5.3

## 0.5.2

### Patch Changes

- Updated dependencies [[`c7b1640`](https://github.com/skillcdn/skillcdn/commit/c7b1640441bfdcacd1ccf795466be3b382353e02), [`f5cf4dd`](https://github.com/skillcdn/skillcdn/commit/f5cf4dde7d45f200b9a531d2313cd4e8ce324145)]:
  - @skillcdn/core@0.5.2
  - @skillcdn/reader@0.5.2

## 0.5.1

### Patch Changes

- [`6010c2f`](https://github.com/skillcdn/skillcdn/commit/6010c2f50a9f2bf53a0b0dc37b4e2dbad1db0a45) Thanks [@samo-lucid](https://github.com/samo-lucid)! - An answer of a search that came without its meaning is for whoever asked, and for no cache (ADR-0096). `answeredInPart` of `@skillcdn/core` says when a ranking is of an answer in part: the words did not answer in time, the meaning did not answer where the search is by meaning as well, or the index is still being embedded; a query of identifiers ranked by its words, and a search where there is no model, are answered in full. The REST routes of `@skillcdn/serve` tell a cache to keep the answer of `find` at a pinned public address for a day only where it is in full, and answer `no-store` otherwise: an answer given while the embedder was away used to be kept for the day.
- Updated dependencies [[`cb9208d`](https://github.com/skillcdn/skillcdn/commit/cb9208de60152cb0ab8f96e5a0a9675a30133ba4), [`b6972a1`](https://github.com/skillcdn/skillcdn/commit/b6972a12b34eb829f0a1a3305fd428a40639c390), [`4416e43`](https://github.com/skillcdn/skillcdn/commit/4416e43a3a184aa5ced2bbe657198faf054dc9ae), [`6b050be`](https://github.com/skillcdn/skillcdn/commit/6b050bef6e52bdb454f949a8eaf31bdd07706536), [`1475fc3`](https://github.com/skillcdn/skillcdn/commit/1475fc3f296daec0b2cae0140fa1b911df1e3f54), [`6010c2f`](https://github.com/skillcdn/skillcdn/commit/6010c2f50a9f2bf53a0b0dc37b4e2dbad1db0a45), [`75bfccf`](https://github.com/skillcdn/skillcdn/commit/75bfccf4c6c2218bac98a561dfb0b825be47e70b)]:
  - @skillcdn/core@0.5.1
  - @skillcdn/reader@0.5.1

## 0.5.0

### Minor Changes

- [`67c8df3`](https://github.com/skillcdn/skillcdn/commit/67c8df37c41c15f55bbe3016ebbc9a1c3f96831d) Thanks [@samo-lucid](https://github.com/samo-lucid)! - Breaking: the fragment of a link names a section, and a file read lists its references by file with what reads each section (ADR-0082, reading rules version 15). `guide.md#4.2.7` names the first heading of `guide.md` whose words, in lower case and joined by hyphens, are the fragment or begin with it where a word ends, with every section under it; the indexer keeps the offset and the length with the reference (`references[].section` of an index entry, of `FileReference` and of the REST `files` answer) and reports a fragment that names nothing as `fragment_not_found`. The text a `read_repo_file` result ends with changes from `- <href> -> <path> (<status>)` to `- <path>: <fragment> (offset N, limit M); ...`, a file once, up to twelve links and the count of the rest (`FileResult.referencesMore`); a skill's references are listed as before. `inspectMarkdownLinks` answers a reference's `fragment` and bounds the references by the files they name (`MAX_MARKDOWN_REFERENCES`, 200) and the links to them (`MAX_MARKDOWN_LINKS`, 2,000) in place of 200 links. `core` exports `sectionOfFragment`, `fragmentResolver`, `headingSlug` and `fragmentOf`.

### Patch Changes

- [`fd7d61d`](https://github.com/skillcdn/skillcdn/commit/fd7d61d6e3e34086106cfc227e843a6bf25087fa) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The tables and the fenced code blocks of a document are had as data (ADR-0080). `skillcdn rows [<pack>] [<path>]` prints the tables of a document, or of every document under a folder, as one CSV or as JSON, every row with the file and the section it stands in, and `skillcdn code` prints the code blocks as written; `--heading` keeps what stands under a heading, `--out` writes a file, `code --grep` filters by a pattern on this machine. The same is `GET /api/v1/rows/<address>` (`format=csv` for one CSV) and `GET /api/v1/code/<address>`, registered by `registerAddressRoutes` and read by the client's `rows` and `code`. The reader gains `rows` and `code`, and a mount may say where its data is had (`dataUrl`); the outline of a document says how many tables, rows and code blocks it holds and where they are had, and a heading how many rows its section holds (`tables`, `codeBlocks`, `data` and `rows` over REST). `core` exports `dataOfMarkdown`, `toCsv`, `rowsBody`, `codeBody`, `rowsCsv`, the schemas and the limits.

- [`2cba1c0`](https://github.com/skillcdn/skillcdn/commit/2cba1c0f62bca1a2fc610223863698e4ff5359fd) Thanks [@samo-lucid](https://github.com/samo-lucid)! - Requires the releases of its HTTP framework that carry security fixes: `hono` 4.13.16 and `@hono/node-server` 2.1.6 at least. A request path with an encoded line terminator no longer passes around middleware written for a wildcard path, and a path with a raw backslash is refused with `400` instead of being read as a slash, which matters to a directory served behind a proxy that routes by path. Nothing changes in how `skillcdn serve` and the library are used.
- Updated dependencies [[`4cd8d35`](https://github.com/skillcdn/skillcdn/commit/4cd8d35cf19062346274a84f5a40bb56aec9931f), [`67c8df3`](https://github.com/skillcdn/skillcdn/commit/67c8df37c41c15f55bbe3016ebbc9a1c3f96831d), [`9b72da2`](https://github.com/skillcdn/skillcdn/commit/9b72da22ee37ec22bb1133825a4795b112db031b), [`fd7d61d`](https://github.com/skillcdn/skillcdn/commit/fd7d61d6e3e34086106cfc227e843a6bf25087fa), [`85264e1`](https://github.com/skillcdn/skillcdn/commit/85264e13a79dd400aae63be18c231b385f22bb23), [`dc29485`](https://github.com/skillcdn/skillcdn/commit/dc29485912bc71c7685838719782d4528f44b7d8), [`ca30bdf`](https://github.com/skillcdn/skillcdn/commit/ca30bdf165cc03632c619852a53c287c5486f720)]:
  - @skillcdn/core@0.5.0
  - @skillcdn/reader@0.5.0

## 0.4.2

### Patch Changes

- [`b3bb896`](https://github.com/skillcdn/skillcdn/commit/b3bb896785a8e3e8298dd025c816303a36d4c552) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A ready answer of the REST routes for a public address pinned to a full commit hash says `cache-control: public, max-age=86400`, so that a cache in front of a deployment keeps it a day, the bound the skills extension gives such an address as `ttlMs`; `restCacheControl` says it for a mount. Everything else stays `no-store`: an error, an answer given while the commit is indexed, a moving ref, and a private repository, whose answers a shared cache must not give without the permission check. `PINNED_TTL_MS` names the day.

- [`728f791`](https://github.com/skillcdn/skillcdn/commit/728f791d3ec4e1497f0d0d6f2c2b6216ed4cfdcb) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A refused read of a file of a pack served from a directory, over MCP, over REST and by the command, no longer tells the reader to fetch it with a GitHub credential: the line that names the credential follows only for a private repository of a git host, which has one to ask. `MountSummary` may name the `host` of its address, which the reader's summaries and `mountSummaryOf` now do, and `accessHint` and `describeSource` read it; a summary without it is read as a git host's.

- [`8aee133`](https://github.com/skillcdn/skillcdn/commit/8aee13321eb11e4341b11f8542d93e68d911cd70) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The skills extension is data over REST too: `GET /api/v1/listing/<address>?cursor=` answers the skills a mount lists as `skills/list` lists them, each with its `uri`, its `frontmatter` and its served files with `digest` and `size`, and `?uri=` answers what one URI of the listing names, a skill with its assembled `SKILL.md` and the digest of it, a file as text or base64 bytes with its digest, or a directory's entries. What a program that installs skills into an agent's own folder reads, checking each file against its digest, without speaking MCP.
  
  - `@skillcdn/core`: `SkillEntry`, `SkillResource`, `SkillsPage`, `Resource`, `ResourceEntry` and `ListedItem` are the extension's types, moved here from the reader; `restListingSchema`, `restListedSchema`, `restListedItemSchema` and `restListedSkillSchema` are the shapes, `listingBody` and `listedBody` the builders; `REST_ROUTES.listing` and `restPath("listing", address)` name the route.
  - `@skillcdn/reader`: the types above are re-exported from core; `getSkill`, `readResource` and `readDirectory` answer with the `mount` summary they were read from, as `listSkills` does; and the `digest` of a read resource is spelled as the listing spells it, `sha256:` first, where it lacked the prefix.
  - `@skillcdn/serve`: the `listing` route, counted as `rest/listing`, a skill asked for by its URI as a load of the skill and a file as a read of it; a URI that names nothing listed answers `404 listing.not_found`.
  - `@skillcdn/client`: `listing(address, { cursor })` and `listed(address, uri)`.
- Updated dependencies [[`b8f2413`](https://github.com/skillcdn/skillcdn/commit/b8f241303a02e856dbfd1baac6aa4190635a5a72), [`728f791`](https://github.com/skillcdn/skillcdn/commit/728f791d3ec4e1497f0d0d6f2c2b6216ed4cfdcb), [`8aee133`](https://github.com/skillcdn/skillcdn/commit/8aee13321eb11e4341b11f8542d93e68d911cd70), [`284f15d`](https://github.com/skillcdn/skillcdn/commit/284f15d9833dfb7de2e5c5b60150ded713b17285)]:
  - @skillcdn/reader@0.4.2
  - @skillcdn/core@0.4.2

## 0.4.1

### Patch Changes

- [`ca556d3`](https://github.com/skillcdn/skillcdn/commit/ca556d371a24d07895b4c2c6b80f652a9632564f) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A pack carries the originals its documents were made from and the pictures they show, and a read of such a file ends in a link that opens (ADR-0076, ADR-0077).
  
  - `@skillcdn/core`: `isBinaryPath` and `isImagePath` know a file by its extension; `parseLfsPointer` reads a Git LFS pointer; `lfsFileUrl` and `localRawFileUrl` name where a host serves a file kept in LFS and where a deployment serves the files of a directory pack, and `rawFileUrl` of a `local` repository is now that route, `/api/v1/raw/<address>?path=`, instead of the page of the file; `inspectMarkdownLinks` lists a document's references, pictures with their alternative text, and links to other files, and `resolveLocalLink` resolves any local destination; `documentSources` and `resolveDocumentSource` read a document's front-matter `source`. A `FileOutline` may carry the document's `images` and `sources`, a `FileResult` its `sources` on the first page, a `BrowseResult` the `manifestPath` of the folder, a directory `BrowseEntry` its `imageCount`, a document `FindItem` `overview: true` when it is the README of its folder, and a `not_text` lookup `lfs` with the size of the file a pointer stands for; the REST schemas take the same fields, all optional. `accessHint` and `describeSource` write the line a refused read ends with, which names the credential a private repository's file needs. `searchFieldsOf` takes the headings of a document, weighed with the words of the path, above the body. The rendered results say all of this: the manifest of a folder, the pictures of a folder, the originals and pictures of a document, a map among search results.
  - `@skillcdn/indexer`: reading rules version 13. The headings of a document weigh above its body; a local link that names no file, a picture without alternative text, a picture or an original that is not there, and a skill's reference to a file that is not text are diagnostics. The bodies the store lacks are fetched in one archive before the rounds, only when the archive is not much larger than what is needed, so that a pack full of originals is read file by file and its originals are never downloaded. `readWorkingTree` reads with the tree only the files the reading rules read as text; every other file is listed with a stand-in hash from its path, size and modification time, with `bytes` left out as for a file over the limits, and read from disk through `read` when its bytes are asked for; `bytesOf` reads either, `openWorkingTreeFile` opens a file of a tree to be streamed as it is, and `readDirectory` answers `readBlob`. `check` says of a directory without a license that a directory is served in full, and what a deployment would do.
  - `@skillcdn/reader`: a file whose name says that it is not text is never fetched to learn that, unless it is small enough to be a Git LFS pointer; a body the store holds and does not read as text is not fetched again; a body fetched and found not to be text is remembered in the process, since its bytes are not kept. A read of a pointer answers where the mount's `lfsUrl`, new on `MountContext` and optional, serves the file. `rawFile` says whether a file of a mount is served, for whoever sends its bytes. Outlines carry a document's pictures and originals on their first page, a file its originals on its first page, a folder its manifest, and a search result marks the README of a folder as its overview.
  - `@skillcdn/serve`: `GET /api/v1/raw/<address>?path=` sends a served file as an attachment from the `rawFile` the app gives the routes, with `rawFileHeaders`, and sends the reader on to the source with a redirect where it has none; over HTTP `createLocalApp` names that route, at the origin asked at, as the source of every file (`mountServedAt`). A refused read of a private repository's file says how to fetch it, and a Git LFS pointer where the host serves the file.
  - `@skillcdn/cli`: a picture or an original of a directory is answered with its `file:` URL by the reading commands and over standard input and output, whatever its size, and from the server's own raw route over HTTP, where `skillcdn serve` sends the file itself; a served directory deleted and made anew in the same place is watched and read again.

- [`0f51e91`](https://github.com/skillcdn/skillcdn/commit/0f51e912a1e5da13c97464f708f122fac9444254) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The REST routes mark every answer `cache-control: no-store` only where the route set no cache header of its own; a deployment's search across packs now says how long a cache may keep its answer, and that header stands.
- Updated dependencies [[`0f51e91`](https://github.com/skillcdn/skillcdn/commit/0f51e912a1e5da13c97464f708f122fac9444254), [`ca556d3`](https://github.com/skillcdn/skillcdn/commit/ca556d371a24d07895b4c2c6b80f652a9632564f), [`14e1d39`](https://github.com/skillcdn/skillcdn/commit/14e1d39b30ebacaa0e16c78b9c3c31e27befd63b), [`ca556d3`](https://github.com/skillcdn/skillcdn/commit/ca556d371a24d07895b4c2c6b80f652a9632564f)]:
  - @skillcdn/core@0.4.1
  - @skillcdn/reader@0.4.1

## 0.4.0

### Patch Changes

- [`cd9e11c`](https://github.com/skillcdn/skillcdn/commit/cd9e11c78a468df5cb546b2936a86fea32e7a204) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A deployment is searched across every public pack it serves. `@skillcdn/core` gains the result of such a search (`HubResult`, `HubItem`), its text for a model (`renderHubResult`, `renderHubInstructions`), the `search_packs` tool contract, the REST body and schema of `GET /api/v1/search` (`hubBody`, `restSearchSchema`, `hubResultOf`) and the manifest's `search.hub` field, which keeps a repository out of that search; `@skillcdn/serve` gains `createHubServer`, the MCP server of a deployment's root with the one tool, over a search a deployment provides; `@skillcdn/client` gains `search(query, limit)`.

- [`5f1c0fc`](https://github.com/skillcdn/skillcdn/commit/5f1c0fc271d72807f45944fc45cb32f810e67a9a) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A mount of a private repository carries no provenance notice (ADR-0061): the notice follows a public repository nobody vouched for, and nothing else. `MountSummary` and the reader's `MountContext` take an optional `visibility`, read as `public` when absent, and the results read from the REST API take it from the repository's `visibility`. A directory served by the command is private and verified, as before, so nothing changes for it.

- [`0e2052c`](https://github.com/skillcdn/skillcdn/commit/0e2052c306625d0ebe75513c5e0ada3b4e23e5b5) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A reader may be handed an index served in place of the one of the mount's own commit, while that one is being built or could not be: the `index` dependency's ready outcome takes a `substitute`, the commit the index was built from and the ref's `newest` commit with why it is not served. Every result then names the commit it was read from, the `Source` line of a tool result carries one clause more (`newest <commit> indexing`, `newest <commit> failed (<code>)`, or `being reindexed` for the same commit under newer reading rules), the connection instructions say so in one sentence, and the `mounts` route answers `newest` beside `commit` (`null` while the two are the same). The page the skills extension lists from such an index is kept as briefly as an empty one, so that the client asks again soon. A caller that hands over no substitute sees nothing new.

- [`95c13d0`](https://github.com/skillcdn/skillcdn/commit/95c13d0229f5102de02e201b43a498bb8a4e8f76) Thanks [@samo-lucid](https://github.com/samo-lucid)! - Over MCP, the outline of a file comes in pages that fill the response budget, up to the 1,000 headings an outline keeps, instead of twenty headings a page: a file of a thousand headings took fifty calls to outline. A limit named by the call still bounds the page, and the REST API pages by its limit as before. The reader's browse takes the most headings of an outline page as headings, beside limit.

- [`a9da901`](https://github.com/skillcdn/skillcdn/commit/a9da901f2a4a6b0f28a5e590e2214b8d700bb710) Thanks [@samo-lucid](https://github.com/samo-lucid)! - Breaking: packs of documents are served through their structure and their words (ADR-0063, phase A).
  
  - A search result names the sections of a document that matched: the heading path, the `offset` and `limit` that read the section with `read_repo_file`, and an excerpt, left out when it only repeats the document's summary. `FindItem` documents carry `sections`; the REST `find` body carries them as `sections` with a nullable `excerpt`.
  - `browse_repo` given a file path answers the file's outline: every heading with its level, text, offset and the length of its section, paged. `BrowseResult` carries `outline` (`FileOutline`) and the REST `browse` body carries `outline`.
  - The word rules read the scripts without word stems (Han, Hangul, Hiragana, Katakana) by pairs of characters, and a pack's `language` chooses the stemmer, English being the only one at present: `searchLexemes`, `queryLexemes` and `searchVectorOf` take a language, and `wordRulesOf` names the rules.
  - The search vector is built by the indexer and stored as it is: `IndexEntry.search` holds it in the text form of a PostgreSQL `tsvector` (`serializeSearchVector`, `parseSearchVector`, `serializeSearchQuery`), and `IndexEntry.searchBody` is gone. `IndexStore.search` takes the lexemes of a query instead of the query. The reading rules are version 11, so a deployment rebuilds the indexes it holds when they are next asked for.
  - New in `@skillcdn/core`: `outlineMarkdown`, `headingPaths`, `matchSections`, and the result types and REST schemas of sections and outlines.
  - The `skillcdn` command outlines a file with `browse <pack> <file>`, prints the sections a search matched, and `check` prints how many sections each document has.
- Updated dependencies [[`cd9e11c`](https://github.com/skillcdn/skillcdn/commit/cd9e11c78a468df5cb546b2936a86fea32e7a204), [`b6ae700`](https://github.com/skillcdn/skillcdn/commit/b6ae700f79f0aebffff60b31cd2a25841c8c0ec7), [`95c13d0`](https://github.com/skillcdn/skillcdn/commit/95c13d0229f5102de02e201b43a498bb8a4e8f76), [`8d532fe`](https://github.com/skillcdn/skillcdn/commit/8d532fe5e5c6dab381f6985e30bf4f5180c8fd93), [`daabd7f`](https://github.com/skillcdn/skillcdn/commit/daabd7fbba1feba480f07f8be7262c1825c64980), [`5f1c0fc`](https://github.com/skillcdn/skillcdn/commit/5f1c0fc271d72807f45944fc45cb32f810e67a9a), [`0e2052c`](https://github.com/skillcdn/skillcdn/commit/0e2052c306625d0ebe75513c5e0ada3b4e23e5b5), [`64a6809`](https://github.com/skillcdn/skillcdn/commit/64a6809986b099cc4b098d5cb4dde1be30a7c711), [`7bd391d`](https://github.com/skillcdn/skillcdn/commit/7bd391d54aa43659ee47c3adba9c18f4819d3886), [`5887911`](https://github.com/skillcdn/skillcdn/commit/58879117dce4539aa4746b4f30f3ad159a0c94bc), [`9654820`](https://github.com/skillcdn/skillcdn/commit/9654820d3998cd6bd13e57f806d3c34100ee8090), [`57f0ad6`](https://github.com/skillcdn/skillcdn/commit/57f0ad6aa0ab3c6f4fd092d6923d7650367a9e6e), [`4290804`](https://github.com/skillcdn/skillcdn/commit/42908040e0f255c71e5987470f260c746a9ca4a5), [`95c13d0`](https://github.com/skillcdn/skillcdn/commit/95c13d0229f5102de02e201b43a498bb8a4e8f76), [`a9da901`](https://github.com/skillcdn/skillcdn/commit/a9da901f2a4a6b0f28a5e590e2214b8d700bb710), [`23c5656`](https://github.com/skillcdn/skillcdn/commit/23c56560c7a474a308929e0dad0975d8798f9481), [`4f63a73`](https://github.com/skillcdn/skillcdn/commit/4f63a73adf5a3afdbbe9ae1dfe7ef6e4b7dd39d3), [`a62f704`](https://github.com/skillcdn/skillcdn/commit/a62f704ae441dfed59e188e584eaee54a1d26c43), [`4f63a73`](https://github.com/skillcdn/skillcdn/commit/4f63a73adf5a3afdbbe9ae1dfe7ef6e4b7dd39d3), [`82a10cc`](https://github.com/skillcdn/skillcdn/commit/82a10ccfb756897a0913bc5c7bc84012171d6689), [`7445571`](https://github.com/skillcdn/skillcdn/commit/74455715429a17389c9c6adfbfc448024bd9468b), [`8dbdc10`](https://github.com/skillcdn/skillcdn/commit/8dbdc10ff3aa3598b244c6c754f2f6f5e0981815), [`966a1b4`](https://github.com/skillcdn/skillcdn/commit/966a1b4222021aa217864bbedbe10fafa7c909be)]:
  - @skillcdn/core@0.4.0
  - @skillcdn/reader@0.4.0

## 0.3.1

### Patch Changes

- Updated dependencies [[`73c80b1`](https://github.com/skillcdn/skillcdn/commit/73c80b1c83894a33f9f35405a687eeb708f605c2)]:
  - @skillcdn/core@0.3.1
  - @skillcdn/reader@0.3.1

## 0.3.0

### Minor Changes

- [`fd0f1ad`](https://github.com/skillcdn/skillcdn/commit/fd0f1adc7fc5490d198ca7e2f5e263434f4d0a8c) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The address routes take the usage hooks the tools take: a read through the REST API is counted as a call of its route (`rest/mounts`, `rest/browse`, `rest/find`, `rest/skills`, `rest/files`), the first page of a skill as a load of the skill, the first page of a file as a read of it, and the client by the product token its user agent begins with (`clientAppOf`; `browser` for a browser), at the address the app resolves for it.

- [`76cc577`](https://github.com/skillcdn/skillcdn/commit/76cc5777c614a2965a10ad8ed598e884636fed4f) Thanks [@samo-lucid](https://github.com/samo-lucid)! - `@skillcdn/serve` is the edges of SkillCDN as a library (ADR-0057): `createMountServer` makes the MCP server of a mount, the four tools, the prompt and the skills extension over a reader, with what a deployment counts as optional hooks; `registerAddressRoutes` puts the five routes of the REST API that read an address on any Hono app; `createLocalApp`, `listenOn` and `serveOverStdio` serve mounts from a machine. The `skillcdn` command serves a directory with it: `skillcdn mcp <directory>` to the agent at the other end of standard input and output, and `skillcdn serve <directory>...` over HTTP on this machine, each directory at its `local/<owner>/<name>` address with the REST routes beside it, read again when its files change.

### Patch Changes

- Updated dependencies [[`7dabd75`](https://github.com/skillcdn/skillcdn/commit/7dabd75d1877812c8110700481ab871566df0909), [`5a009f1`](https://github.com/skillcdn/skillcdn/commit/5a009f13e65baaed5c619d4c120d61f51d54bd38), [`475a68f`](https://github.com/skillcdn/skillcdn/commit/475a68f8bc59a73e03f49d11df990c6ec243a779), [`036386e`](https://github.com/skillcdn/skillcdn/commit/036386ed19592aa4f0b76e1289b2ef2293451d83), [`4e6b137`](https://github.com/skillcdn/skillcdn/commit/4e6b137e29c1a1e637f81a0edcd21702bf47e2dd)]:
  - @skillcdn/reader@0.3.0
  - @skillcdn/core@0.3.0
