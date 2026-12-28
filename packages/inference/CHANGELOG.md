# @skillcdn/inference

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

- Updated dependencies [[`342c7d7`](https://github.com/skillcdn/skillcdn/commit/342c7d715ccd33989f024c2cfd9d7c101841d7e9), [`7d3584d`](https://github.com/skillcdn/skillcdn/commit/7d3584d2fbc73c9bf9c1c95a860b4e9d8deda5d6), [`5279354`](https://github.com/skillcdn/skillcdn/commit/5279354674fa36d55ea5e62150e976db77f5200a), [`e23dff7`](https://github.com/skillcdn/skillcdn/commit/e23dff74b6e16004b212cba37ffc5fb29b206a60), [`0cce782`](https://github.com/skillcdn/skillcdn/commit/0cce782b89a11211a50b0d95a6d8d948a6302df3), [`b0732f1`](https://github.com/skillcdn/skillcdn/commit/b0732f1bd7a59850f20d2a64965571c20784228f), [`2eee198`](https://github.com/skillcdn/skillcdn/commit/2eee198b23f65e033ca69f2dbf2e516d267a3f81), [`b7dae87`](https://github.com/skillcdn/skillcdn/commit/b7dae87dcce3ada0d898f57f67083bded169073d), [`86027c8`](https://github.com/skillcdn/skillcdn/commit/86027c8bf0193a488749d4c246a1b775de9d3283), [`dd94bc8`](https://github.com/skillcdn/skillcdn/commit/dd94bc8b3cdf31befe2591edb950583a0aa462c8), [`d859767`](https://github.com/skillcdn/skillcdn/commit/d859767f9c254f6774dd6ff743fc76898d835bf2), [`911ad96`](https://github.com/skillcdn/skillcdn/commit/911ad962ded61d348132aa08ee0e7984f9251662), [`ee8f8e2`](https://github.com/skillcdn/skillcdn/commit/ee8f8e210de0c63061378eae0ddc8aaaf785f50b), [`31c615e`](https://github.com/skillcdn/skillcdn/commit/31c615e8c15ae0902c1fd90bad9ecd5ce1528ac6), [`ae7d7e5`](https://github.com/skillcdn/skillcdn/commit/ae7d7e5401df6dcdb7b416dd3752f194b9659eee), [`342c7d7`](https://github.com/skillcdn/skillcdn/commit/342c7d715ccd33989f024c2cfd9d7c101841d7e9)]:
  - @skillcdn/core@0.9.0

## 0.8.0

### Patch Changes

- [`04d46c5`](https://github.com/skillcdn/skillcdn/commit/04d46c5e61be40eae44690c02bec5d9a6dbe4573) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The links of the README, the changelog and the pages a package carries into the repository lead to the files of the package's own version, at the tag of its release, and no longer to the main branch. A specification or a decision that moves or changes later does so under no version that is out, and what a link shows is what held when the version was made.
  
  The links of 0.7.1 and earlier lead to the main branch, where the pages they name have moved since; they are left as they are.

- [`b3ed083`](https://github.com/skillcdn/skillcdn/commit/b3ed083d41728bfe017be7c13db75590bc881b1d) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The README shows one use that runs, under "Usage": a whole module, on the reference pack where it reads one.
  
  - `@skillcdn/indexer`: checking a directory as `skillcdn check` does, and the same read as data.
  - `@skillcdn/reader`: reading a directory, searching it and loading a skill page by page.
  - `@skillcdn/serve`: serving a directory over MCP and the REST API.
  - `@skillcdn/inference`: embedding documents and a query through an inference server.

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

### Patch Changes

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

- [`70b9ee9`](https://github.com/skillcdn/skillcdn/commit/70b9ee912ddb107a46e4b9e6791bc184654eb7fe) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A query is embedded from its first 128 estimated tokens: some hundred words of English, or 160 characters of Korean. A search waits for its query, and a long one could take a server on one CPU past the five seconds a query has, leaving that search to its words. The words of a search still take the whole query.
  
  - `@skillcdn/inference`: `createEmbeddingsApi` takes `maxQueryTokens`, 128 unless you set it, and never more than `maxTextTokens`.
  - `@skillcdn/cli`: the commands that search a directory by meaning read `EMBEDDINGS_QUERY_TOKENS`, with the default a deployment has.

- [`f5cf4dd`](https://github.com/skillcdn/skillcdn/commit/f5cf4dde7d45f200b9a531d2313cd4e8ce324145) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A text is embedded within the tokens it is estimated to be, not only within its characters. The same eight thousand characters are some 1,600 tokens of English and over 7,000 of Hindi or of a list of hashes, and a server embeds a text more slowly the more tokens it has.
  
  - `@skillcdn/core`: `estimatedTokens` and `cutToTokens` estimate the tokens of a text for an embedding model, at or above what one tokenizer counts for every script measured. The `Embedder` port takes `maxTextTokens`.
  - `@skillcdn/inference`: `createEmbeddingsApi` cuts every text to `maxTextTokens` estimated tokens after its characters, 4,096 unless you set it. English and Russian sections of the default eight thousand characters are cut as before. A call whose time ran out is an `InferenceError` with `timedOut` set, and `isInferenceTimeout` tells it apart from a server that could not be reached; its code stays `inference_unreachable`. `cutText` takes the tokens as a third argument.
  - `@skillcdn/cli`: `skillcdn serve`, `mcp` and `embed` read `EMBEDDINGS_TEXT_TOKENS`, with the default a deployment has.
- Updated dependencies [[`c7b1640`](https://github.com/skillcdn/skillcdn/commit/c7b1640441bfdcacd1ccf795466be3b382353e02), [`f5cf4dd`](https://github.com/skillcdn/skillcdn/commit/f5cf4dde7d45f200b9a531d2313cd4e8ce324145)]:
  - @skillcdn/core@0.5.2

## 0.5.1

### Patch Changes

- [`2dcee75`](https://github.com/skillcdn/skillcdn/commit/2dcee7531d0d8015ae57fb26f97947cc8d0b095d) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A call that embeds documents has its whole timeout once its turn comes. The time it waited for a slot used to come out of it, so a short call that waited behind a long one failed as unanswered within what was left, for the other call's length and not its own. It still waits no longer than the timeout for its turn, and fails as busy when the turn does not come. A query is as before: the wait counts, since a search waits for it.

- [`34b09f2`](https://github.com/skillcdn/skillcdn/commit/34b09f2ae9875d035abfc54b9c7c637a5ae7f653) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A call to an inference server may take as long as its timeout says. The platform's `fetch` ends a call whose answer has not begun after five minutes, whatever the call was given, so `EMBEDDINGS_TIMEOUT_MS` above 300000 never applied and a batch of long texts on a machine without a GPU failed at the same place every time it was tried. `@skillcdn/inference` exports `inferenceFetch`, one call over Node's HTTP client answered as `fetch` answers, which waits for as long as the signal of the call lets it and follows no redirect; the `skillcdn` command hands it to the adapters when it embeds a directory.
- Updated dependencies [[`cb9208d`](https://github.com/skillcdn/skillcdn/commit/cb9208de60152cb0ab8f96e5a0a9675a30133ba4), [`b6972a1`](https://github.com/skillcdn/skillcdn/commit/b6972a12b34eb829f0a1a3305fd428a40639c390), [`4416e43`](https://github.com/skillcdn/skillcdn/commit/4416e43a3a184aa5ced2bbe657198faf054dc9ae), [`6b050be`](https://github.com/skillcdn/skillcdn/commit/6b050bef6e52bdb454f949a8eaf31bdd07706536), [`1475fc3`](https://github.com/skillcdn/skillcdn/commit/1475fc3f296daec0b2cae0140fa1b911df1e3f54), [`6010c2f`](https://github.com/skillcdn/skillcdn/commit/6010c2f50a9f2bf53a0b0dc37b4e2dbad1db0a45), [`75bfccf`](https://github.com/skillcdn/skillcdn/commit/75bfccf4c6c2218bac98a561dfb0b825be47e70b)]:
  - @skillcdn/core@0.5.1

## 0.5.0

### Patch Changes

- Updated dependencies [[`4cd8d35`](https://github.com/skillcdn/skillcdn/commit/4cd8d35cf19062346274a84f5a40bb56aec9931f), [`67c8df3`](https://github.com/skillcdn/skillcdn/commit/67c8df37c41c15f55bbe3016ebbc9a1c3f96831d), [`9b72da2`](https://github.com/skillcdn/skillcdn/commit/9b72da22ee37ec22bb1133825a4795b112db031b), [`fd7d61d`](https://github.com/skillcdn/skillcdn/commit/fd7d61d6e3e34086106cfc227e843a6bf25087fa), [`85264e1`](https://github.com/skillcdn/skillcdn/commit/85264e13a79dd400aae63be18c231b385f22bb23), [`dc29485`](https://github.com/skillcdn/skillcdn/commit/dc29485912bc71c7685838719782d4528f44b7d8), [`ca30bdf`](https://github.com/skillcdn/skillcdn/commit/ca30bdf165cc03632c619852a53c287c5486f720)]:
  - @skillcdn/core@0.5.0

## 0.4.2

### Patch Changes

- Updated dependencies [[`728f791`](https://github.com/skillcdn/skillcdn/commit/728f791d3ec4e1497f0d0d6f2c2b6216ed4cfdcb), [`8aee133`](https://github.com/skillcdn/skillcdn/commit/8aee13321eb11e4341b11f8542d93e68d911cd70), [`284f15d`](https://github.com/skillcdn/skillcdn/commit/284f15d9833dfb7de2e5c5b60150ded713b17285)]:
  - @skillcdn/core@0.4.2

## 0.4.1

### Patch Changes

- [`9797873`](https://github.com/skillcdn/skillcdn/commit/979787324d4367f81539f7fc1c070a4f34f3c2ec) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A call that runs out of time fails saying that the inference server did not answer within the call's timeout, and a call that never reached the server says that it could not be reached; both said that the server could not be reached in time, which sent an operator looking for a server that was there and busy. The code of both stays `inference_unreachable`. A timeout while the answer is being read fails the same way, where it was thrown as the body reader gave it.
- Updated dependencies [[`0f51e91`](https://github.com/skillcdn/skillcdn/commit/0f51e912a1e5da13c97464f708f122fac9444254), [`ca556d3`](https://github.com/skillcdn/skillcdn/commit/ca556d371a24d07895b4c2c6b80f652a9632564f), [`14e1d39`](https://github.com/skillcdn/skillcdn/commit/14e1d39b30ebacaa0e16c78b9c3c31e27befd63b), [`ca556d3`](https://github.com/skillcdn/skillcdn/commit/ca556d371a24d07895b4c2c6b80f652a9632564f)]:
  - @skillcdn/core@0.4.1

## 0.4.0

### Patch Changes

- [`812407f`](https://github.com/skillcdn/skillcdn/commit/812407f7cff74f3973bf40ae25ef3310edb2ba0f) Thanks [@samo-lucid](https://github.com/samo-lucid)! - An answer of an embeddings or reranking server that is not what was expected is described in the error that says so: its type, how many items or characters it has and the names of its keys, never a value, and for an answer that is not JSON its content type and length. A server that answers something else now and then is found by what it answered.

- [`e619aff`](https://github.com/skillcdn/skillcdn/commit/e619aff434e378dc0ec4d5f212d891e042981b06) Thanks [@samo-lucid](https://github.com/samo-lucid)! - New package: the adapters of the common embeddings and reranking APIs for the search by meaning (ADR-0064, ADR-0065, ADR-0066), until now inside the server. `createEmbeddingsApi` and `createRerankApi` implement the `Embedder` and `Reranker` ports of `@skillcdn/core` over the two HTTP shapes inference servers share, bounded by a gate and a breaker, with `withQueryCache` remembering recent queries' vectors and `InferenceError` telling a failure worth a retry from one that is not. The `skillcdn` command and a deployment's server embed and rerank with the same code.
- Updated dependencies [[`cd9e11c`](https://github.com/skillcdn/skillcdn/commit/cd9e11c78a468df5cb546b2936a86fea32e7a204), [`b6ae700`](https://github.com/skillcdn/skillcdn/commit/b6ae700f79f0aebffff60b31cd2a25841c8c0ec7), [`95c13d0`](https://github.com/skillcdn/skillcdn/commit/95c13d0229f5102de02e201b43a498bb8a4e8f76), [`8d532fe`](https://github.com/skillcdn/skillcdn/commit/8d532fe5e5c6dab381f6985e30bf4f5180c8fd93), [`5f1c0fc`](https://github.com/skillcdn/skillcdn/commit/5f1c0fc271d72807f45944fc45cb32f810e67a9a), [`0e2052c`](https://github.com/skillcdn/skillcdn/commit/0e2052c306625d0ebe75513c5e0ada3b4e23e5b5), [`64a6809`](https://github.com/skillcdn/skillcdn/commit/64a6809986b099cc4b098d5cb4dde1be30a7c711), [`7bd391d`](https://github.com/skillcdn/skillcdn/commit/7bd391d54aa43659ee47c3adba9c18f4819d3886), [`5887911`](https://github.com/skillcdn/skillcdn/commit/58879117dce4539aa4746b4f30f3ad159a0c94bc), [`9654820`](https://github.com/skillcdn/skillcdn/commit/9654820d3998cd6bd13e57f806d3c34100ee8090), [`57f0ad6`](https://github.com/skillcdn/skillcdn/commit/57f0ad6aa0ab3c6f4fd092d6923d7650367a9e6e), [`4290804`](https://github.com/skillcdn/skillcdn/commit/42908040e0f255c71e5987470f260c746a9ca4a5), [`a9da901`](https://github.com/skillcdn/skillcdn/commit/a9da901f2a4a6b0f28a5e590e2214b8d700bb710), [`23c5656`](https://github.com/skillcdn/skillcdn/commit/23c56560c7a474a308929e0dad0975d8798f9481), [`4f63a73`](https://github.com/skillcdn/skillcdn/commit/4f63a73adf5a3afdbbe9ae1dfe7ef6e4b7dd39d3), [`a62f704`](https://github.com/skillcdn/skillcdn/commit/a62f704ae441dfed59e188e584eaee54a1d26c43), [`82a10cc`](https://github.com/skillcdn/skillcdn/commit/82a10ccfb756897a0913bc5c7bc84012171d6689), [`7445571`](https://github.com/skillcdn/skillcdn/commit/74455715429a17389c9c6adfbfc448024bd9468b), [`8dbdc10`](https://github.com/skillcdn/skillcdn/commit/8dbdc10ff3aa3598b244c6c754f2f6f5e0981815), [`966a1b4`](https://github.com/skillcdn/skillcdn/commit/966a1b4222021aa217864bbedbe10fafa7c909be)]:
  - @skillcdn/core@0.4.0
