# @skillcdn/client

## 0.7.2

### Patch Changes

- [`b3ed083`](https://github.com/skillcdn/skillcdn/commit/b3ed083d41728bfe017be7c13db75590bc881b1d) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The package carries the pages of the documentation it implements, as Markdown, in `docs/`. An agent that works in a project which installed the package reads the contract of this version where it reads the rest of the package, in `node_modules`, and needs no network for it.
  
  - `docs/README.md` lists the files, with what each says and how long it is. A long page is a map of its sections, and each section is a file of its own under a directory of the page's name.
  - `@skillcdn/core` carries the SkillCDN Format, addresses, what an agent gets over MCP and the REST API; `@skillcdn/indexer` the format; `@skillcdn/reader` what an agent gets over MCP; `@skillcdn/client` the REST API and addresses; `@skillcdn/serve` what an agent gets over MCP and the REST API; `@skillcdn/cli` the format and addresses.
  - The README names these files first, then the changelog, then the pack of this version for everything they do not hold.
- Updated dependencies [[`b3ed083`](https://github.com/skillcdn/skillcdn/commit/b3ed083d41728bfe017be7c13db75590bc881b1d)]:
  - @skillcdn/core@0.7.2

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
