# @skillcdn/client

## 0.9.1

### Patch Changes

- Updated dependencies []:
  - @skillcdn/core@0.9.1

## 0.9.0

### Minor Changes

- [`dd94bc8`](https://github.com/skillcdn/skillcdn/commit/dd94bc8b3cdf31befe2591edb950583a0aa462c8) Thanks [@samo-lucid](https://github.com/samo-lucid)! - SkillCDN is in beta. From this release on, moving to a newer release breaks nothing that is covered: the addresses, the names and inputs of the tools, the REST API, the SkillCDN Format, the options and exit codes of `skillcdn`, and the variables, the roles and the way up and back of an installation. What is going to change is announced a release ahead, in an entry that begins with `Deprecated:`, and both ways work until a minor takes the old one away: [what a release keeps](https://skillcdn.ai/docs/stability). What a package exports to a program that imports it may still change in a minor.
  
  **To move an installation:** take a backup, get the files of this release and run `./install.sh` again, as [upgrading](https://skillcdn.ai/docs/upgrading) says. This release reads repositories by newer rules (`INDEX_VERSION` 26): an index is made again when its commit is next asked for, and the one from before answers until then. How much index an installation holds is bounded now, 4 GiB unless `INDEX_CAPACITY_BYTES` says otherwise: ask the database what yours holds before you update, and set the bound first where that is more. One that searches by meaning also bounds how much it embeds of repositories its operator does not list. The entries about both, under Breaking, say how.
  
  **What changed for whom** is below, once for all the packages and the image: `image` marks what an installation runs.

### Patch Changes

- [`d859767`](https://github.com/skillcdn/skillcdn/commit/d859767f9c254f6774dd6ff743fc76898d835bf2) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The client reads an answer up to `maxBodyBytes` and no further. An answer that did not say how long it was, as every chunked one, was read whole into memory and measured afterwards; the bound counts bytes now, as its name says, and no longer characters.
  
  `@skillcdn/core` exports `readUpTo`, which reads a body up to a number of bytes, from the main entry point and from `@skillcdn/core/rest`.
- Updated dependencies [[`342c7d7`](https://github.com/skillcdn/skillcdn/commit/342c7d715ccd33989f024c2cfd9d7c101841d7e9), [`7d3584d`](https://github.com/skillcdn/skillcdn/commit/7d3584d2fbc73c9bf9c1c95a860b4e9d8deda5d6), [`5279354`](https://github.com/skillcdn/skillcdn/commit/5279354674fa36d55ea5e62150e976db77f5200a), [`e23dff7`](https://github.com/skillcdn/skillcdn/commit/e23dff74b6e16004b212cba37ffc5fb29b206a60), [`0cce782`](https://github.com/skillcdn/skillcdn/commit/0cce782b89a11211a50b0d95a6d8d948a6302df3), [`b0732f1`](https://github.com/skillcdn/skillcdn/commit/b0732f1bd7a59850f20d2a64965571c20784228f), [`2eee198`](https://github.com/skillcdn/skillcdn/commit/2eee198b23f65e033ca69f2dbf2e516d267a3f81), [`b7dae87`](https://github.com/skillcdn/skillcdn/commit/b7dae87dcce3ada0d898f57f67083bded169073d), [`86027c8`](https://github.com/skillcdn/skillcdn/commit/86027c8bf0193a488749d4c246a1b775de9d3283), [`dd94bc8`](https://github.com/skillcdn/skillcdn/commit/dd94bc8b3cdf31befe2591edb950583a0aa462c8), [`d859767`](https://github.com/skillcdn/skillcdn/commit/d859767f9c254f6774dd6ff743fc76898d835bf2), [`911ad96`](https://github.com/skillcdn/skillcdn/commit/911ad962ded61d348132aa08ee0e7984f9251662), [`ee8f8e2`](https://github.com/skillcdn/skillcdn/commit/ee8f8e210de0c63061378eae0ddc8aaaf785f50b), [`31c615e`](https://github.com/skillcdn/skillcdn/commit/31c615e8c15ae0902c1fd90bad9ecd5ce1528ac6), [`ae7d7e5`](https://github.com/skillcdn/skillcdn/commit/ae7d7e5401df6dcdb7b416dd3752f194b9659eee), [`342c7d7`](https://github.com/skillcdn/skillcdn/commit/342c7d715ccd33989f024c2cfd9d7c101841d7e9)]:
  - @skillcdn/core@0.9.0

## 0.8.0

### Patch Changes

- [`b5fa652`](https://github.com/skillcdn/skillcdn/commit/b5fa65203585bc474ec379f5c2249258ecbfb191) Thanks [@samo-lucid](https://github.com/samo-lucid)! - Breaking: the instructions a connection is given changed, for every mount and most for a pack whose folders of skills say what they are for.
  
  The first line of every mount's instructions now begins with what the pack is, `<name>: <description>`, where it has a description, and then says where it is from, `Skills and documents from ...`; it began with where the pack is from. A host that shows its model only the beginning of the instructions then shows what the pack makes, so a description that names the pack's jobs in its first 200 characters is what such a model goes by.
  
  A mount in which a folder of skills describes itself (a `SKILLCDN.md` or a README with a description, beside its skills) is now told its kinds of work in the place of a row for each folder. After the first line come the page to start at, a line for each kind with the first sentence of its folder's description, how a job of one of the kinds goes on (`search_repo` kept to the kind's folder, then `load_skill`), the folders that hold documents with their counts, and one line on the four tools. The line that named the mount's manifest is not said in this layout. Where 2,000 characters do not hold it, the kinds say less first, each cut to one length, then the line of the documents is left out, then the last kinds are counted in a line, then the page to start at is left out, and last the first line is cut at its end. The instructions are the same whether `skills/list` names the mount's skills or not, so a model is told the kinds and the way to a skill either way.
  
  Every other mount keeps its rows. Two more changes hold for all instructions. No line names the prefix of the skills extension any more: no model can use it, and a host that implements the extension has the addresses from it. And a long skill is described as a page of `load_skill` shows it, to be continued as each page says until one says the skill is complete, where the text named a `nextCursor` field that a text result does not have. The description of the `load_skill` tool says it the same way.
  
  What to do about it: a pack that wants its kinds said gives each folder of skills a description whose first sentence says the jobs its skills do, and `skillcdn check` prints the instructions as a client gets them, with what the bound cost. A program that read the instructions for the `skill://` prefix takes it from `skills/list`, `skills/get` or the REST listing, and one that matched their beginning looks for `Skills and documents from` after the description.
  
  - `@skillcdn/core`: `renderInstructions` and `fitInstructions` write the instructions so; `InstructionsFit` says which layout it is (`kinds`), and its `rows`, `listed` and `shortened` count the kinds there. `fitKinds` takes the line its lines begin with as a fourth argument.
  - `@skillcdn/serve`: `createMountServer` gives a connection these instructions.
  - `@skillcdn/cli`: `skillcdn mcp` and `skillcdn serve` serve them; `skillcdn skills <pack>` prints them above its listing, with the search of a kind's folder and the load as lines to type; `skillcdn check` says what the bound cost the kinds where those are said.
  - `@skillcdn/indexer`, `@skillcdn/reader` and `@skillcdn/client` carry the pages that say so.

- [`b3ed083`](https://github.com/skillcdn/skillcdn/commit/b3ed083d41728bfe017be7c13db75590bc881b1d) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The package carries the pages of the documentation it implements, as Markdown, in `docs/`. An agent that works in a project which installed the package reads the contract of this version where it reads the rest of the package, in `node_modules`, and needs no network for it.
  
  - `docs/README.md` lists the files, with what each says and how long it is. A long page is a map of its sections, and each section is a file of its own under a directory of the page's name.
  - `@skillcdn/core` carries the SkillCDN Format, addresses, what an agent gets over MCP and the REST API; `@skillcdn/indexer` the format; `@skillcdn/reader` what an agent gets over MCP; `@skillcdn/client` the REST API and addresses; `@skillcdn/serve` what an agent gets over MCP and the REST API; `@skillcdn/cli` the format and addresses.
  - The README names these files first, then the changelog, then the pack of this version for everything they do not hold.

- [`04d46c5`](https://github.com/skillcdn/skillcdn/commit/04d46c5e61be40eae44690c02bec5d9a6dbe4573) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The links of the README, the changelog and the pages a package carries into the repository lead to the files of the package's own version, at the tag of its release, and no longer to the main branch. A specification or a decision that moves or changes later does so under no version that is out, and what a link shows is what held when the version was made.
  
  The links of 0.7.1 and earlier lead to the main branch, where the pages they name have moved since; they are left as they are.

- [`c25db8a`](https://github.com/skillcdn/skillcdn/commit/c25db8a2cdfcb2cf5da42c96be3c81f9448e5da7) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The tables of the README and of the pages of the documentation a package carries hold what is looked up: a cell that held a paragraph says what the thing is, and the rest stands right under the table, in a list keyed by the row. In the README of `@skillcdn/web`, "Where the design lives" has a section for each part where it had a table. Nothing that was said is gone.

- [`6dc3a9e`](https://github.com/skillcdn/skillcdn/commit/6dc3a9eb52bfe25844c4e6c362a1e573b22c295b) Thanks [@samo-lucid](https://github.com/samo-lucid)! - `skillcdn check` says whether `skills/list` of the MCP skills extension names the pack's skills when it is connected at its root, in one line under the count of the skills: `Skills extension: skills/list names the 6 listed skills (2143 of 4000 characters of names and descriptions).`, or that it names none of them, with what their names and descriptions come to, that each is found and loaded through the tools all the same, and that a folder connected by its own address is named when its skills fit. It is information for the author: no diagnostic, no warning, no note, and the exit code is what it was. A pack none of whose skills the extension serves has no such line.
  
  - `@skillcdn/indexer`: `checkDirectory` prints the line; `reviewDirectory` answers what it did.
  - `@skillcdn/cli`: `skillcdn check` prints it, and the `check` role of the server image with it.
  - `@skillcdn/core`, `@skillcdn/reader`, `@skillcdn/serve` and `@skillcdn/client` carry the pages that say so.

- [`ae71c97`](https://github.com/skillcdn/skillcdn/commit/ae71c9798681a537b18c081c2e8fcb61d95d8598) Thanks [@samo-lucid](https://github.com/samo-lucid)! - Breaking: `skills/list` of the MCP skills extension names the skills of a mount only while their names and descriptions come to at most 4,000 characters together. Over that it answers no entry, on every page, and `resources/list` with it. A host that implements the extension gives its model a name and a description for every listed skill in every request, within a budget every skill of the session shares, so a large pack cost every request and took the room of the other skills' descriptions.
  
  Nothing else of the extension changes. Every skill is answered by its URI as before (`skills/get`, `resources/read`, `resources/directory/read`), the tools find and load it, and `GET /api/v1/listing/<address>` names every skill whatever `skills/list` does. The rule is all or nothing and the bound is no setting: a pack lists the same skills at every deployment and from the command.
  
  What to do about it: a program that took a pack's skills from `skills/list` reads them from the REST listing, or by their URIs, where it needs them all. To have skills listed by a host, connect the address of a folder whose skills fit (`.../gh/<owner>/<repo>/<folder>`), or shorten the descriptions: what a skill does and when to use it, in the first sentence.
  
  - `@skillcdn/serve`: `createMountServer` answers `skills/list` and `resources/list` by this rule; the REST routes are as they were.
  - `@skillcdn/cli`: `skillcdn mcp` and `skillcdn serve` serve it; `skillcdn skills` prints every skill, as before.
  - `@skillcdn/core`: the new `fitSkillListing` says whether the skills of a mount are named, with the two numbers it goes by, and `SKILL_LISTING_MAX_LENGTH` is the bound.
  - `@skillcdn/reader`: `Reader.listSkills` takes `bounded`, which answers as `skills/list` does; without it, it answers every skill, as before.
  - `@skillcdn/indexer` and `@skillcdn/client` carry the pages that say so.

- [`917968c`](https://github.com/skillcdn/skillcdn/commit/917968cef03f8c58ee8b97ba919402049ec2cd82) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The documentation says behaviour that until now only the decision records held, in the README and in the pages a package carries: among it how a failed indexing is tried again, what names a crawler, where a page of a skill may end, which usage errors the command refuses with `64`, and what an operator has to know of a secret that is changed, of a release built by a later run and of what a deployment keeps. Where a page said otherwise than the code does, it now says what the code does: which requests get a page, who puts a kept version of a pack back, that the server counts a client's registrations itself, that a published pack is received as a finished one, and that a query in another language finds a skill by its translations.

- [`654a593`](https://github.com/skillcdn/skillcdn/commit/654a59315532d32def8dc57bc1d65d0ceb64d714) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The license is the Apache License 2.0 from this version on, in place of FSL-1.1-ALv2: no use is reserved any more, a competing product or service included. The package says `Apache-2.0` in its `license` field and carries the text of the license as `LICENSE`, with a `NOTICE`, where it carried `LICENSE.md`.
  
  Versions 0.7.1 and earlier may be used under the Apache License 2.0 as well, so nothing has to be upgraded to have these terms. The [README of the repository](https://github.com/skillcdn/skillcdn#license) says so.
  
  `@skillcdn/brand` is the exception, as before: the pictures of the brand stay under the SkillCDN Trademark Policy, and the name and the logos are not licensed with the code. Its `LICENSE.md`, its README and the policy it ships name the Apache License 2.0 where they named the license of the code.

- [`b7cdd60`](https://github.com/skillcdn/skillcdn/commit/b7cdd606fa4d11c64ab57ff4efa465e6b325c79f) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The README, and the pages of the documentation a package carries, link a decision by the page of its area (`docs/adr/<area>.md`): the decisions of the project are now kept a page an area, each saying what holds today. A link of an earlier version leads to a file of one decision, which is no longer on the main branch; the commit the page names in `docs/adr/README.md` has them.
- Updated dependencies [[`b5fa652`](https://github.com/skillcdn/skillcdn/commit/b5fa65203585bc474ec379f5c2249258ecbfb191), [`71755a1`](https://github.com/skillcdn/skillcdn/commit/71755a10991f47cb106706fc8e45eabc449cbfd1), [`b3ed083`](https://github.com/skillcdn/skillcdn/commit/b3ed083d41728bfe017be7c13db75590bc881b1d), [`04d46c5`](https://github.com/skillcdn/skillcdn/commit/04d46c5e61be40eae44690c02bec5d9a6dbe4573), [`2a5de73`](https://github.com/skillcdn/skillcdn/commit/2a5de7371c71d311c05d3a8e5eb729cef10b4352), [`c25db8a`](https://github.com/skillcdn/skillcdn/commit/c25db8a2cdfcb2cf5da42c96be3c81f9448e5da7), [`6dc3a9e`](https://github.com/skillcdn/skillcdn/commit/6dc3a9eb52bfe25844c4e6c362a1e573b22c295b), [`ae71c97`](https://github.com/skillcdn/skillcdn/commit/ae71c9798681a537b18c081c2e8fcb61d95d8598), [`917968c`](https://github.com/skillcdn/skillcdn/commit/917968cef03f8c58ee8b97ba919402049ec2cd82), [`654a593`](https://github.com/skillcdn/skillcdn/commit/654a59315532d32def8dc57bc1d65d0ceb64d714), [`b7cdd60`](https://github.com/skillcdn/skillcdn/commit/b7cdd606fa4d11c64ab57ff4efa465e6b325c79f), [`4c6a917`](https://github.com/skillcdn/skillcdn/commit/4c6a91792a41d2963fd40b4315f9264d017c2407)]:
  - @skillcdn/core@0.8.0

## 0.7.1

### Patch Changes

- [`fa6886a`](https://github.com/skillcdn/skillcdn/commit/fa6886a6c7143eae990729415c549a78e77fcffa) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The package's README says, near its top, where the documentation of its own version is: the documentation pack pinned to the tag of the release, `https://skillcdn.ai/gh/skillcdn/skillcdn@@skillcdn/<name>@<version>:`, which an MCP client connects and `skillcdn find` searches, so that an agent that meets the package on the registry or in `node_modules` reads what describes the version in front of it and not what is next. `CHANGELOG.md` is now among the files the package publishes, and its `homepage` is its page of the documentation.
- Updated dependencies [[`b250fb6`](https://github.com/skillcdn/skillcdn/commit/b250fb694831b56911f72940cb74141caba229c1), [`4f7c286`](https://github.com/skillcdn/skillcdn/commit/4f7c2866d97999996fd8e5815efe52538d284ee5), [`fa6886a`](https://github.com/skillcdn/skillcdn/commit/fa6886a6c7143eae990729415c549a78e77fcffa), [`26deb82`](https://github.com/skillcdn/skillcdn/commit/26deb82dfd6d00ff397f8984ee19718f865bec9c), [`2a20507`](https://github.com/skillcdn/skillcdn/commit/2a205075db099b827738a48f65a5b2ac75231cf8)]:
  - @skillcdn/core@0.7.1

## 0.7.0

### Minor Changes

- [`e47e0b3`](https://github.com/skillcdn/skillcdn/commit/e47e0b35e5e969dca63a0894815240b35b678fc9) Thanks [@samo-lucid](https://github.com/samo-lucid)! - Breaking: `accounts`, `packTokens` and `directoryPacks`, at the admin API and as `client.manage`, take the question as an object, `{ query, limit, cursor }`, accounts with `role` and `disabled` and packs with `address` too, and answer a page with its `nextCursor` and `total` (ADR-0183). `directoryPacks(limit)` is now `directoryPacks({ limit })`.

- [`8878188`](https://github.com/skillcdn/skillcdn/commit/88781884fdcb6094cd6d971a83fdecd8b05f80db) Thanks [@samo-lucid](https://github.com/samo-lucid)! - Breaking: `connection` answers what asks to connect with `may`, `read` or `publish`, and refuses the answer of a deployment before this release, which has none. `connect` takes `may` beside the address, and the packs of a deployment's own directory as the address.
  
  `myPackTokens`, `makeMyPackToken` and `endMyPackToken` list, make and end the tokens an account of the installation makes for its agents, by its session, from the deployment's own pages; a token made is answered with its secret this once. The tokens the operator lists name the account that made each (`maker`), and who published names the account that made the token (`account`).

- [`e7b90cb`](https://github.com/skillcdn/skillcdn/commit/e7b90cb44eee136ba2fe88a26343057e535cf183) Thanks [@samo-lucid](https://github.com/samo-lucid)! - Breaking: `me` answers a user with a `role`, and refuses the answer of a deployment before this release, which has none.
  
  `signInWithPassword` and `setPassword` are the sign-in of an account a deployment keeps itself, sent from its own pages: the first takes an email and a password and answers `signed_in`, or `password_change_required` for an account that still has the password the server made; the second sets a password, the first one with the email and the server's password, which signs the browser in, or another one for whoever is signed in, and answers how many other sessions ended.

### Patch Changes

- [`5dcd6fb`](https://github.com/skillcdn/skillcdn/commit/5dcd6fb41d513cdfe71cf43e8dc9e9ba60a7fd10) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A page of the audit record can be asked for what one actor did: `RestAuditQuery` takes `actor`, `operator`, `nobody` or the id of an account or a token, and `auditEvents` sends it, at the admin API and under `client.manage`.

- [`f30ed7a`](https://github.com/skillcdn/skillcdn/commit/f30ed7a82d8c05a2fbbac5aedde8a2523a4b374d) Thanks [@samo-lucid](https://github.com/samo-lucid)! - `myAutoConnect`, `makeAutoConnect`, `changeAutoConnect`, `removeAutoConnect`, `addAutoConnectIssuer` and `removeAutoConnectIssuer` read and change the signed-in person's auto-connect grants at `/api/v1/me/auto-connect`: which private repositories they let an organization's members read through an app, as them, and which issuers of identity assertions each one trusts, each for one tenant of it or for none.

- [`4d4d3a9`](https://github.com/skillcdn/skillcdn/commit/4d4d3a918525531e48dc0e38dbf7edddd2a6baeb) Thanks [@samo-lucid](https://github.com/samo-lucid)! - `packs(query)` lists the packs of a deployment's own directory that the caller may read, at `GET /api/v1/packs`: a page of repository cards by owner and then by name, with `owner` to list one owner's, `limit`, and `cursor` from the `nextCursor` of the page before. Where the packs are read with a token, the client's token decides what is listed, and without one the list is empty.

- [`cc45a12`](https://github.com/skillcdn/skillcdn/commit/cc45a12b347af9a3b30eabce0bf67c5a90671b30) Thanks [@samo-lucid](https://github.com/samo-lucid)! - `mySessions`, `endSession` and `endOtherSessions` read and end the signed-in person's sessions at `/api/v1/me/sessions`: the browsers they are signed in on, each with what it said it is and where it signed in from and was last seen, and their past sign-ins with how each ended. Ending the session that asks signs that browser out; `endOtherSessions` answers how many sessions ended. `connection` now also answers when a command's request to connect was made, where it came from, which `skillcdn` command sent it, and whether it came from the address the browser is at.

- [`04da991`](https://github.com/skillcdn/skillcdn/commit/04da991358bf748bd7a0cc9be8a84aea0b77a23b) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The client publishes a pack to a deployment's own directory. `publishPack(address, archive)` sends a tar archive to `/api/v1/packs/local/<owner>/<name>`, whole or as a stream of bytes as they come; `pack` reads back the tree in place and the ones kept before it, and `packArchive` fetches the tree in place as a stream; the token is one made to publish at the address. An archive travels under `transferTimeoutMs`, a quarter of an hour unless said, apart from the time of an answer. A publish refused for what it held is an `ApiError` with `failures` and `failuresTotal`. `packTokens`, `makePackToken`, `endPackToken`, `directoryPacks`, `publications` and `indexAddressNow` read and change the operator's lists at the admin API, and `directoryPack`, `restorePack` and `withdrawPack` read one pack with its kept versions, put a version back and withdraw a pack there, all with the operator's token as the bearer: a client for them is made with the address the admin API answers at, which is a port of its own where the deployment gives it one.

- [`874ce16`](https://github.com/skillcdn/skillcdn/commit/874ce1620296029708df9221bae979254143d221) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The client reads and changes the accounts of an installation and reads its audit record: `accounts`, `makeAccount`, `changeAccount`, `resetAccountPassword`, `disableAccount`, `enableAccount`, `addAccountGrant`, `removeAccountGrant` and `auditEvents`, at the admin API with the operator's token like the operator's other functions. `client.manage` holds all of these functions again at `/api/v1/manage` of the deployment's own origin, for an administrator signed in on its pages, and `AdminOperations` is their type.

- [`0b541f7`](https://github.com/skillcdn/skillcdn/commit/0b541f714ef254e02d5f0f7f89748d7be6620788) Thanks [@samo-lucid](https://github.com/samo-lucid)! - `setPackVisibility({ owner, name? }, visibility)` makes the packs of an owner, or one pack, of a deployment's own directory public or private, or with `null` leaves them to the level above (ADR-0180). It is among the operator's operations (`client.admin`) and an administrator's (`client.manage`) alike, and answers with what was set and what holds now.

- [`c06c13b`](https://github.com/skillcdn/skillcdn/commit/c06c13b5fa5939dc9b3734cd5a278e4b862425bb) Thanks [@samo-lucid](https://github.com/samo-lucid)! - `summary()` reads the installation at a glance and `packOwners(query)` a page of the owners of the directory's packs, at the admin API and as `client.manage` (ADR-0183).
- Updated dependencies [[`0b541f7`](https://github.com/skillcdn/skillcdn/commit/0b541f714ef254e02d5f0f7f89748d7be6620788), [`562bdec`](https://github.com/skillcdn/skillcdn/commit/562bdec79e1137225376fe00b4224b5396ee466b), [`c2bfaf2`](https://github.com/skillcdn/skillcdn/commit/c2bfaf2d0c771c8994acefd9675681631fb21584), [`f2740c4`](https://github.com/skillcdn/skillcdn/commit/f2740c4b62613cb3de1c60341475e7217f94b5a8), [`25d002d`](https://github.com/skillcdn/skillcdn/commit/25d002d7577b72907d0a3ada5eb4e48be503f3df), [`b489f1d`](https://github.com/skillcdn/skillcdn/commit/b489f1d8ee5dcbb99087cc1e281da37a1aac9312), [`e47e0b3`](https://github.com/skillcdn/skillcdn/commit/e47e0b35e5e969dca63a0894815240b35b678fc9), [`8878188`](https://github.com/skillcdn/skillcdn/commit/88781884fdcb6094cd6d971a83fdecd8b05f80db), [`e7b90cb`](https://github.com/skillcdn/skillcdn/commit/e7b90cb44eee136ba2fe88a26343057e535cf183), [`a4ebb8d`](https://github.com/skillcdn/skillcdn/commit/a4ebb8df89606d9f679f60844fea6d0e45a91378), [`077b1e3`](https://github.com/skillcdn/skillcdn/commit/077b1e3c36d3c3d69975147d2c3a0ad67a83f929), [`0695f9d`](https://github.com/skillcdn/skillcdn/commit/0695f9dcab213f2f604d75fcea25bdacf31e3f98), [`5dcd6fb`](https://github.com/skillcdn/skillcdn/commit/5dcd6fb41d513cdfe71cf43e8dc9e9ba60a7fd10), [`ba8584e`](https://github.com/skillcdn/skillcdn/commit/ba8584ec2c210b2999d0f6d8b9088b1751cba6b3), [`268bfe2`](https://github.com/skillcdn/skillcdn/commit/268bfe2250d9291696b052db1dd616a55d2292b5), [`695bfd0`](https://github.com/skillcdn/skillcdn/commit/695bfd0a0ae0ff38efa2bfa7a72869ec1a8a7703), [`b974341`](https://github.com/skillcdn/skillcdn/commit/b9743416c5818ff5433fbdf555cd025be4a98649), [`3a0e9a5`](https://github.com/skillcdn/skillcdn/commit/3a0e9a5d2b06435881607e6efc17484345400811), [`d97b6e1`](https://github.com/skillcdn/skillcdn/commit/d97b6e149cbedd866896d0f013792cdfd2b866ea), [`8ab6c18`](https://github.com/skillcdn/skillcdn/commit/8ab6c1869f57b8b330546642bc40d633cf4a0df8), [`dbf0586`](https://github.com/skillcdn/skillcdn/commit/dbf058626c355ce5625d0f8fd0e267dd4040044d), [`5d753cf`](https://github.com/skillcdn/skillcdn/commit/5d753cf0956357a6a704f0a7dfa732f278c720e8), [`e7b5738`](https://github.com/skillcdn/skillcdn/commit/e7b5738c99d443ed99aed9753bf0b53e53048ad5), [`cc45a12`](https://github.com/skillcdn/skillcdn/commit/cc45a12b347af9a3b30eabce0bf67c5a90671b30), [`66d0ad5`](https://github.com/skillcdn/skillcdn/commit/66d0ad5340d29e3d4ce3d2ad281fbbfa5b15652e), [`874ce16`](https://github.com/skillcdn/skillcdn/commit/874ce1620296029708df9221bae979254143d221), [`55f7f5a`](https://github.com/skillcdn/skillcdn/commit/55f7f5a76fdcb2208288e6528e5203ff855f44b4), [`c06c13b`](https://github.com/skillcdn/skillcdn/commit/c06c13b5fa5939dc9b3734cd5a278e4b862425bb), [`d95b192`](https://github.com/skillcdn/skillcdn/commit/d95b192a73efd624c131102094e2c1ace4bda7e6)]:
  - @skillcdn/core@0.7.0

## 0.6.6

### Patch Changes

- Updated dependencies [[`40346b5`](https://github.com/skillcdn/skillcdn/commit/40346b53fbbb95b8463ad0a42af1b0d0dd36fa5c), [`1deb9d2`](https://github.com/skillcdn/skillcdn/commit/1deb9d22ef8752b6e067721a094993f7baef75df)]:
  - @skillcdn/core@0.6.6

## 0.6.5

### Patch Changes

- Updated dependencies [[`c8de508`](https://github.com/skillcdn/skillcdn/commit/c8de5085283d8cdf0b6306984152a6999166ab17), [`48cbee0`](https://github.com/skillcdn/skillcdn/commit/48cbee0bb8f14e6ebcc62ca37f71b831dbcbd63a)]:
  - @skillcdn/core@0.6.5

## 0.6.4

### Patch Changes

- [`784b6fc`](https://github.com/skillcdn/skillcdn/commit/784b6fc43cb185cd4ca0182568ebfe57dead2883) Thanks [@samo-lucid](https://github.com/samo-lucid)! - `@skillcdn/core` has two entry points beside the main one, for a program that starts often and needs only part of it (ADR-0140). `@skillcdn/core/address` exports the address scheme, `parseAddress` and `formatAddress`, the page of an account, repository paths, git refs, skill URIs and `Result`, and loads neither zod nor yaml: about 15 ms where the main entry point takes about 200 to 300. `@skillcdn/core/rest` exports the contracts of the REST API, its routes, the schemas of what it answers and is sent and their types, and loads the mini build of zod alone: about half the time. Their names are the main entry point's, the same values, so a program may import from all three; the main entry point exports what it did.
  
  `@skillcdn/client` imports from them, so importing it takes about 110 ms where it took about 200 to 300. `skillcdn --version` prints the version before the rest of the command is loaded: about 70 ms where it took about half a second.
- Updated dependencies [[`40e2238`](https://github.com/skillcdn/skillcdn/commit/40e22386041fc93dc1b696ebeed3ce71d5f25529), [`bbd8540`](https://github.com/skillcdn/skillcdn/commit/bbd8540c97701e3a009d780afbd5170f007760e9), [`b812c5c`](https://github.com/skillcdn/skillcdn/commit/b812c5c5265dc967cc46b1e2d928fdf07ec4745b), [`0b6cc77`](https://github.com/skillcdn/skillcdn/commit/0b6cc77aa6fbaa14ae31daaaa0ce49846fb97262), [`a3dcdff`](https://github.com/skillcdn/skillcdn/commit/a3dcdffc6b3237032eb4e9d376be101a4049dde5), [`784b6fc`](https://github.com/skillcdn/skillcdn/commit/784b6fc43cb185cd4ca0182568ebfe57dead2883), [`aabd402`](https://github.com/skillcdn/skillcdn/commit/aabd40209517bd29b86743552ed3abf7af66e177)]:
  - @skillcdn/core@0.6.4

## 0.6.3

### Patch Changes

- Updated dependencies [[`ca96360`](https://github.com/skillcdn/skillcdn/commit/ca963600cf2d944758dedcac9daa950282301588), [`a25ff86`](https://github.com/skillcdn/skillcdn/commit/a25ff86ae1f40cca6ef856f54f0c2652434c3921), [`03b8fb8`](https://github.com/skillcdn/skillcdn/commit/03b8fb8ad01d14c3722fcdcff98114b73cb6d9ca), [`1bf5fd3`](https://github.com/skillcdn/skillcdn/commit/1bf5fd3f4bc49cec2bdd1817430d56503d6d2a3c)]:
  - @skillcdn/core@0.6.3

## 0.6.2

### Patch Changes

- Updated dependencies [[`3ed5002`](https://github.com/skillcdn/skillcdn/commit/3ed5002a5cef7b0c77f0ec140f0e76c496a9a1f7), [`a522479`](https://github.com/skillcdn/skillcdn/commit/a5224798ab49897a3bd57efce5df7a665d2bca69)]:
  - @skillcdn/core@0.6.2

## 0.6.1

### Patch Changes

- Updated dependencies [[`08ee032`](https://github.com/skillcdn/skillcdn/commit/08ee032f7475c37c041904c12006990b3f469912), [`c752fe1`](https://github.com/skillcdn/skillcdn/commit/c752fe113d1c46095506fb44b9857bed8d517c5f)]:
  - @skillcdn/core@0.6.1

## 0.6.0

### Patch Changes

- Updated dependencies [[`67e9d7d`](https://github.com/skillcdn/skillcdn/commit/67e9d7dadd0a58d9f28657f5f79ada1cccb3fda8), [`669e216`](https://github.com/skillcdn/skillcdn/commit/669e2167f754a1fa53cdde037e906dba71e10213), [`9cce1dd`](https://github.com/skillcdn/skillcdn/commit/9cce1dd5af2481a23cbe8239f007c8ed63fb2381), [`59a1ecd`](https://github.com/skillcdn/skillcdn/commit/59a1ecd5affa553f5e63ef3ea591d4a734c015a8), [`7e803b6`](https://github.com/skillcdn/skillcdn/commit/7e803b60a76015f93d809bf8a2b5362bae94593d)]:
  - @skillcdn/core@0.6.0

## 0.5.3

### Patch Changes

- Updated dependencies [[`a042163`](https://github.com/skillcdn/skillcdn/commit/a04216367ec8390a6ebbddf3a55b6a7c29b45f09), [`f86a5db`](https://github.com/skillcdn/skillcdn/commit/f86a5db7a720cdb458dd69bf160e414c934c6094), [`616989e`](https://github.com/skillcdn/skillcdn/commit/616989ea3b6793001ad841ee35a0207ad967c434)]:
  - @skillcdn/core@0.5.3

## 0.5.2

### Patch Changes

- Updated dependencies [[`c7b1640`](https://github.com/skillcdn/skillcdn/commit/c7b1640441bfdcacd1ccf795466be3b382353e02), [`f5cf4dd`](https://github.com/skillcdn/skillcdn/commit/f5cf4dde7d45f200b9a531d2313cd4e8ce324145)]:
  - @skillcdn/core@0.5.2

## 0.5.1

### Patch Changes

- Updated dependencies [[`cb9208d`](https://github.com/skillcdn/skillcdn/commit/cb9208de60152cb0ab8f96e5a0a9675a30133ba4), [`b6972a1`](https://github.com/skillcdn/skillcdn/commit/b6972a12b34eb829f0a1a3305fd428a40639c390), [`4416e43`](https://github.com/skillcdn/skillcdn/commit/4416e43a3a184aa5ced2bbe657198faf054dc9ae), [`6b050be`](https://github.com/skillcdn/skillcdn/commit/6b050bef6e52bdb454f949a8eaf31bdd07706536), [`1475fc3`](https://github.com/skillcdn/skillcdn/commit/1475fc3f296daec0b2cae0140fa1b911df1e3f54), [`6010c2f`](https://github.com/skillcdn/skillcdn/commit/6010c2f50a9f2bf53a0b0dc37b4e2dbad1db0a45), [`75bfccf`](https://github.com/skillcdn/skillcdn/commit/75bfccf4c6c2218bac98a561dfb0b825be47e70b)]:
  - @skillcdn/core@0.5.1

## 0.5.0

### Patch Changes

- [`fd7d61d`](https://github.com/skillcdn/skillcdn/commit/fd7d61d6e3e34086106cfc227e843a6bf25087fa) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The tables and the fenced code blocks of a document are had as data (ADR-0080). `skillcdn rows [<pack>] [<path>]` prints the tables of a document, or of every document under a folder, as one CSV or as JSON, every row with the file and the section it stands in, and `skillcdn code` prints the code blocks as written; `--heading` keeps what stands under a heading, `--out` writes a file, `code --grep` filters by a pattern on this machine. The same is `GET /api/v1/rows/<address>` (`format=csv` for one CSV) and `GET /api/v1/code/<address>`, registered by `registerAddressRoutes` and read by the client's `rows` and `code`. The reader gains `rows` and `code`, and a mount may say where its data is had (`dataUrl`); the outline of a document says how many tables, rows and code blocks it holds and where they are had, and a heading how many rows its section holds (`tables`, `codeBlocks`, `data` and `rows` over REST). `core` exports `dataOfMarkdown`, `toCsv`, `rowsBody`, `codeBody`, `rowsCsv`, the schemas and the limits.
- Updated dependencies [[`4cd8d35`](https://github.com/skillcdn/skillcdn/commit/4cd8d35cf19062346274a84f5a40bb56aec9931f), [`67c8df3`](https://github.com/skillcdn/skillcdn/commit/67c8df37c41c15f55bbe3016ebbc9a1c3f96831d), [`9b72da2`](https://github.com/skillcdn/skillcdn/commit/9b72da22ee37ec22bb1133825a4795b112db031b), [`fd7d61d`](https://github.com/skillcdn/skillcdn/commit/fd7d61d6e3e34086106cfc227e843a6bf25087fa), [`85264e1`](https://github.com/skillcdn/skillcdn/commit/85264e13a79dd400aae63be18c231b385f22bb23), [`dc29485`](https://github.com/skillcdn/skillcdn/commit/dc29485912bc71c7685838719782d4528f44b7d8), [`ca30bdf`](https://github.com/skillcdn/skillcdn/commit/ca30bdf165cc03632c619852a53c287c5486f720)]:
  - @skillcdn/core@0.5.0

## 0.4.2

### Patch Changes

- [`8aee133`](https://github.com/skillcdn/skillcdn/commit/8aee13321eb11e4341b11f8542d93e68d911cd70) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The skills extension is data over REST too: `GET /api/v1/listing/<address>?cursor=` answers the skills a mount lists as `skills/list` lists them, each with its `uri`, its `frontmatter` and its served files with `digest` and `size`, and `?uri=` answers what one URI of the listing names, a skill with its assembled `SKILL.md` and the digest of it, a file as text or base64 bytes with its digest, or a directory's entries. What a program that installs skills into an agent's own folder reads, checking each file against its digest, without speaking MCP.
  
  - `@skillcdn/core`: `SkillEntry`, `SkillResource`, `SkillsPage`, `Resource`, `ResourceEntry` and `ListedItem` are the extension's types, moved here from the reader; `restListingSchema`, `restListedSchema`, `restListedItemSchema` and `restListedSkillSchema` are the shapes, `listingBody` and `listedBody` the builders; `REST_ROUTES.listing` and `restPath("listing", address)` name the route.
  - `@skillcdn/reader`: the types above are re-exported from core; `getSkill`, `readResource` and `readDirectory` answer with the `mount` summary they were read from, as `listSkills` does; and the `digest` of a read resource is spelled as the listing spells it, `sha256:` first, where it lacked the prefix.
  - `@skillcdn/serve`: the `listing` route, counted as `rest/listing`, a skill asked for by its URI as a load of the skill and a file as a read of it; a URI that names nothing listed answers `404 listing.not_found`.
  - `@skillcdn/client`: `listing(address, { cursor })` and `listed(address, uri)`.
- Updated dependencies [[`728f791`](https://github.com/skillcdn/skillcdn/commit/728f791d3ec4e1497f0d0d6f2c2b6216ed4cfdcb), [`8aee133`](https://github.com/skillcdn/skillcdn/commit/8aee13321eb11e4341b11f8542d93e68d911cd70), [`284f15d`](https://github.com/skillcdn/skillcdn/commit/284f15d9833dfb7de2e5c5b60150ded713b17285)]:
  - @skillcdn/core@0.4.2

## 0.4.1

### Patch Changes

- Updated dependencies [[`0f51e91`](https://github.com/skillcdn/skillcdn/commit/0f51e912a1e5da13c97464f708f122fac9444254), [`ca556d3`](https://github.com/skillcdn/skillcdn/commit/ca556d371a24d07895b4c2c6b80f652a9632564f), [`14e1d39`](https://github.com/skillcdn/skillcdn/commit/14e1d39b30ebacaa0e16c78b9c3c31e27befd63b), [`ca556d3`](https://github.com/skillcdn/skillcdn/commit/ca556d371a24d07895b4c2c6b80f652a9632564f)]:
  - @skillcdn/core@0.4.1

## 0.4.0

### Patch Changes

- [`cd9e11c`](https://github.com/skillcdn/skillcdn/commit/cd9e11c78a468df5cb546b2936a86fea32e7a204) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A deployment is searched across every public pack it serves. `@skillcdn/core` gains the result of such a search (`HubResult`, `HubItem`), its text for a model (`renderHubResult`, `renderHubInstructions`), the `search_packs` tool contract, the REST body and schema of `GET /api/v1/search` (`hubBody`, `restSearchSchema`, `hubResultOf`) and the manifest's `search.hub` field, which keeps a repository out of that search; `@skillcdn/serve` gains `createHubServer`, the MCP server of a deployment's root with the one tool, over a search a deployment provides; `@skillcdn/client` gains `search(query, limit)`.

- [`4290804`](https://github.com/skillcdn/skillcdn/commit/42908040e0f255c71e5987470f260c746a9ca4a5) Thanks [@samo-lucid](https://github.com/samo-lucid)! - `myIndex(address)` reads whether the person signed in administers the repository at the git host, and `indexNow(address)` asks, as one who does, that the repository be indexed now and its documents embedded first, answering whether it was queued or waits in the queue already.
- Updated dependencies [[`cd9e11c`](https://github.com/skillcdn/skillcdn/commit/cd9e11c78a468df5cb546b2936a86fea32e7a204), [`b6ae700`](https://github.com/skillcdn/skillcdn/commit/b6ae700f79f0aebffff60b31cd2a25841c8c0ec7), [`95c13d0`](https://github.com/skillcdn/skillcdn/commit/95c13d0229f5102de02e201b43a498bb8a4e8f76), [`8d532fe`](https://github.com/skillcdn/skillcdn/commit/8d532fe5e5c6dab381f6985e30bf4f5180c8fd93), [`5f1c0fc`](https://github.com/skillcdn/skillcdn/commit/5f1c0fc271d72807f45944fc45cb32f810e67a9a), [`0e2052c`](https://github.com/skillcdn/skillcdn/commit/0e2052c306625d0ebe75513c5e0ada3b4e23e5b5), [`64a6809`](https://github.com/skillcdn/skillcdn/commit/64a6809986b099cc4b098d5cb4dde1be30a7c711), [`7bd391d`](https://github.com/skillcdn/skillcdn/commit/7bd391d54aa43659ee47c3adba9c18f4819d3886), [`5887911`](https://github.com/skillcdn/skillcdn/commit/58879117dce4539aa4746b4f30f3ad159a0c94bc), [`9654820`](https://github.com/skillcdn/skillcdn/commit/9654820d3998cd6bd13e57f806d3c34100ee8090), [`57f0ad6`](https://github.com/skillcdn/skillcdn/commit/57f0ad6aa0ab3c6f4fd092d6923d7650367a9e6e), [`4290804`](https://github.com/skillcdn/skillcdn/commit/42908040e0f255c71e5987470f260c746a9ca4a5), [`a9da901`](https://github.com/skillcdn/skillcdn/commit/a9da901f2a4a6b0f28a5e590e2214b8d700bb710), [`23c5656`](https://github.com/skillcdn/skillcdn/commit/23c56560c7a474a308929e0dad0975d8798f9481), [`4f63a73`](https://github.com/skillcdn/skillcdn/commit/4f63a73adf5a3afdbbe9ae1dfe7ef6e4b7dd39d3), [`a62f704`](https://github.com/skillcdn/skillcdn/commit/a62f704ae441dfed59e188e584eaee54a1d26c43), [`82a10cc`](https://github.com/skillcdn/skillcdn/commit/82a10ccfb756897a0913bc5c7bc84012171d6689), [`7445571`](https://github.com/skillcdn/skillcdn/commit/74455715429a17389c9c6adfbfc448024bd9468b), [`8dbdc10`](https://github.com/skillcdn/skillcdn/commit/8dbdc10ff3aa3598b244c6c754f2f6f5e0981815), [`966a1b4`](https://github.com/skillcdn/skillcdn/commit/966a1b4222021aa217864bbedbe10fafa7c909be)]:
  - @skillcdn/core@0.4.0

## 0.3.1

### Patch Changes

- [`73c80b1`](https://github.com/skillcdn/skillcdn/commit/73c80b1c83894a33f9f35405a687eeb708f605c2) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A command connects to a deployment with a code a person approves, and receives a repository token it never shows (ADR-0059). `@skillcdn/core` has the contract: the routes under `/api/v1/connect`, the schemas of what is sent and answered (`restConnectRequestSchema`, `restConnectStartedSchema`, `restConnectViewSchema`, `restConnectDecisionSchema`, `restConnectDecidedSchema`, `restConnectClaimSchema`, `restConnectClaimedSchema`), the code's alphabet and `parseConnectCode`, which reads a code back however a person typed it, and `connectPagePath`, the page where it is approved. `@skillcdn/client` has the four calls: `connect` begins and `claimConnection` claims, as nobody; `connection` reads what asks and `decideConnection` answers it, as the person signed in.
  
  The `skillcdn` command connects that way: `skillcdn login --url <origin> gh/<owner>/<repo>` (the address left out in a directory bound to the pack) prints the deployment's page for a code and the code, waits for the approval and keeps the repository token it is handed, never showing it; `--agent` says what it calls itself on that page, else the agent it runs under and the machine. `--token-stdin` stays for a token made by hand, asked for without echo at a terminal and piped in by a job. Tokens are kept per deployment and repository, and a read presents the one kept for the repository it reads, else the one kept for the deployment alone; `logins` names them, and `logout --url <origin> [<address>]` forgets them. `skillcdn use <directory>` binds a checkout to a pack on this machine, read with no deployment and no token, beside `use <address>`, and `use` prints the sentence for the checkout's agreement that tells the agents working there to read the pack. `skillcdn status` says what the directory reads and where, whether a token is kept for it, and the command's version, without reading anything.
- Updated dependencies [[`73c80b1`](https://github.com/skillcdn/skillcdn/commit/73c80b1c83894a33f9f35405a687eeb708f605c2)]:
  - @skillcdn/core@0.3.1

## 0.3.0

### Minor Changes

- [`06142b2`](https://github.com/skillcdn/skillcdn/commit/06142b2ee1a969e855ead68563fa89949b749a16) Thanks [@samo-lucid](https://github.com/samo-lucid)! - `@skillcdn/client` is the REST API of a deployment as typed functions (ADR-0056): `createClient` gives one function per route, every answer parsed with the schemas of `@skillcdn/core`, every failure an `ApiError` with the API's code, a token sent as the bearer to one origin and no redirect followed; `whenIndexed` waits for a commit's index and `skillPages` reads a skill page after page. The `skillcdn` command reads a pack at a deployment through it: `skills`, `browse`, `find`, `skill` and `file` take an address (`gh/<owner>/<repo>[@ref][/path]`, a URL at a deployment, or a `skill://` URI) as well as a directory, at `--url`, `SKILLCDN_URL`, the deployment the directory is bound to, or `https://skillcdn.ai`; `login --url <origin> --token-stdin`, `logout` and `logins` keep a token per deployment that goes nowhere else, `SKILLCDN_URL` with `SKILLCDN_TOKEN` does the same for one run, and `use <address> [--url <origin>]` binds a directory to a pack with `.skillcdn.json`, so that a read there needs no pack argument.

### Patch Changes

- Updated dependencies [[`7dabd75`](https://github.com/skillcdn/skillcdn/commit/7dabd75d1877812c8110700481ab871566df0909), [`5a009f1`](https://github.com/skillcdn/skillcdn/commit/5a009f13e65baaed5c619d4c120d61f51d54bd38), [`475a68f`](https://github.com/skillcdn/skillcdn/commit/475a68f8bc59a73e03f49d11df990c6ec243a779), [`036386e`](https://github.com/skillcdn/skillcdn/commit/036386ed19592aa4f0b76e1289b2ef2293451d83), [`4e6b137`](https://github.com/skillcdn/skillcdn/commit/4e6b137e29c1a1e637f81a0edcd21702bf47e2dd)]:
  - @skillcdn/core@0.3.0
