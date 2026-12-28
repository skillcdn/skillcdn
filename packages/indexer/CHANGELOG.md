# @skillcdn/indexer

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

- [`e23dff7`](https://github.com/skillcdn/skillcdn/commit/e23dff74b6e16004b212cba37ffc5fb29b206a60) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A plain Markdown document without a front-matter `description` is described by the paragraph a Markdown renderer shows first, in three cases where it was not:
  
  - Code indented by four columns under its title, with no fence, was taken for that paragraph. It is skipped as fenced code is; a line indented so right under a paragraph is still the paragraph's next line.
  - A code fence, a comment or another HTML block that a list item opened and did not close stayed open after the item, so that the paragraph behind the list was skipped with it and the document had no description. Such a block ends with its item, and so does a fence that opens on the first line of an item, behind its mark.
  - A line that begins with a number other than 1 and a period, right under a paragraph, was taken for the start of a list, which cut the description in front of it: `published in` and then `2019. It has two parts.` on the next line. Under a paragraph a numbered list begins only at 1, and any other number is the paragraph's next line.
  
  `summarizeMarkdown` of `@skillcdn/core` answers that description, an index carries it, and `skillcdn check`, `browse` and `find` over a directory show it at once.

- [`e1ad357`](https://github.com/skillcdn/skillcdn/commit/e1ad35732df6aaf92acb7312684f280913a7a476) Thanks [@samo-lucid](https://github.com/samo-lucid)! - `buildSnapshotIndex` fetches a file from the git host when the blob store, asked for its bytes, no longer has what it said it holds a moment before. Until now the index listed such a file without its text and without a digest.

- [`0cce782`](https://github.com/skillcdn/skillcdn/commit/0cce782b89a11211a50b0d95a6d8d948a6302df3) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A license text that reserves its content is read as restrictive, whatever license it names for a part. `Proprietary. All rights reserved. Third-party parts are under the Apache License, Version 2.0.` was read as Apache-2.0, and an unverified public repository under it was served in full; it is now described only. The same holds for a text that forbids passing its content on or allows personal, internal, evaluation or non-commercial use only, for one that turns into an open license later, and for the older Creative Commons deeds that say `NoDerivs`. A `license` field that says `constructor` is a text the reader does not know.
  
  A permissive text goes by the license it names first: the text of the GPL was called AGPL or LGPL, which it mentions further on, and that of the SIL Open Font License was called MIT. The license of the Python Software Foundation is recognized.

- [`b0732f1`](https://github.com/skillcdn/skillcdn/commit/b0732f1bd7a59850f20d2a64965571c20784228f) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A license that keeps the content in words of its own is read as restrictive in more cases, and what it covers is described only on an unverified public repository.
  
  - A `license` field that points elsewhere and keeps the content in the same breath: `See EULA - all rights reserved`, `see proprietary terms; do not redistribute`. `classifyLicenseField` skipped every field that begins with `See`, so the next source spoke, often a permissive license of the whole repository. A field that only points at a file (`See LICENSE`, `See LICENSE.txt for the complete terms`) is still skipped.
  - A license text that forbids passing the content on without a verb such as `may not`: `You are not permitted to redistribute ...` or `Do not redistribute ...` behind the text of the MIT license. What a permissive license says to whoever does not accept it (`If you do not agree, do not copy ...`) or as a condition of a grant (`provided that you do not distribute ...`) forbids nothing.
  - A license text that names a permissive license for a part and says of another that all rights in it are reserved: `The code is under the Apache License, Version 2.0. The skill content is all rights reserved.` was read as Apache-2.0. So are the same words as a notice of the content (`The skill content is (c) 2026 Acme, all rights reserved.`), with what the rights are in (`All rights to the skill content are reserved.`), as a label in bold or with brackets, in a row of a table (`| skills/ | All rights reserved |`) and under a heading.
  - A license text that leaves the content out of the license it names: `The skill content is not covered by this license.`
  - Words that forbid without a verb: `Not for redistribution`, `Redistribution of the skills prohibited.`
  - A license text that gives no permission: `You do not have permission to redistribute the skills.`, `No permission is granted to copy the skills.`
  - A license text that says of the content, or of the whole repository, that it is not open source: `The prompts are not open source.`
  - A license text that asks for a license to be had first: `Commercial use of the skills requires a paid license.`
  
  What such words are said of decides. Said of a name, a logo or a trademark, or of packages vendored or bundled from others, they keep nothing of the content, and an open license stays open beside `Logos: All rights reserved.`, `The packages under vendor/ do not share this license.`, `The hosted service is not open source.` or `You may not redistribute the Acme logo.` So it does beside the notice of a holder, however the name is written (`Copyright (c) 2026 Acme Inc. and contributors: All rights reserved.`), and beside a condition that open licenses make too (`Please do not redistribute this package without this license file.`).

- [`630d174`](https://github.com/skillcdn/skillcdn/commit/630d1743b085d9c7ee6d16e084dba5b945eadf6a) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The build of an index gives the process back while it reads the license files of skills, assembles the documents the skills are served as and goes through the paths of a tree for every skill, as it does while it reads the documents (`TEXT_PER_TURN`). A pack of five hundred skills with a long license file each held a server that indexes in the process that answers its requests for seconds in one turn of the event loop. The manifests above a skill or a shared page are looked up by their directories and not among all manifests of the pack. The index comes out the same.

- [`86027c8`](https://github.com/skillcdn/skillcdn/commit/86027c8bf0193a488749d4c246a1b775de9d3283) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A pack says where it is listed. `listings` in the `SKILLCDN.md` at the root of a repository names up to 10 `https` URLs of at most 512 characters each, the pack's page in the directory of an app for one. An address is kept as written. One that is not a plain `https` URL in ASCII with a host name, that names an IP address in any spelling, or that carries a user or a password, is dropped with a warning that leaves the others, and the key in the manifest of a folder is ignored. Nothing checks whose page an address is, and nothing a client is told over MCP names it.
  
  `GET /api/v1/mounts/<address>` carries them as `index.manifest.listings` at the mount of a repository's root, and leaves the field out where the manifest names none (`restManifestSchema`, `MountManifest.listings`, `MAX_LISTINGS`, `MAX_LISTING_URL_LENGTH`). `skillcdn check` lists them beside `image` and `start`.

- [`ffb1dc6`](https://github.com/skillcdn/skillcdn/commit/ffb1dc610a341d7055f167f7d6019b949dab8bae) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A skill that includes a shared page under a restrictive license is served under the license of the page. A skill with `license: MIT` in a repository that reserves its rights carried the page, which the repository refuses when it is asked for by itself, to everyone who loaded the skill; in an unverified public repository the skill is now described only, and its warnings and `skillcdn check` name the page. A private or verified pack, and a directory, serve it whole as before.

- [`8ec2a95`](https://github.com/skillcdn/skillcdn/commit/8ec2a9591a099df0e0bf075de55fc37d89978d50) Thanks [@samo-lucid](https://github.com/samo-lucid)! - `skillcdn check` names the folders to connect when a pack has more skills than `skills/list` names at its root. Under the line that says so, it lists the highest folders whose skills fit when the folder is connected by its own address, each with how many skills it holds and what their names and descriptions come to: `Folders whose skills fit: marketing (3 skills, 1203 characters), data/reports (2 skills, 800 characters).` A pack whose skills stand beside one another in one folder is told that no folder of it fits. Until now the report said only that a folder is named when its skills fit, and the commands serve a directory at its root alone, so an author had to connect each folder to a deployment to find out.

- [`ee8f8e2`](https://github.com/skillcdn/skillcdn/commit/ee8f8e210de0c63061378eae0ddc8aaaf785f50b) Thanks [@samo-lucid](https://github.com/samo-lucid)! - Every character Unicode says a reader is shown nothing for is refused in an address, a path, a ref, a name and a description. The Arabic letter mark, the deprecated format characters U+206A to U+206F, two Khmer vowels and the controls of shorthand and of musical notation went through. A Mongolian letter with the selector of its form is accepted as before, and a selector that follows nothing or another one is refused.

- [`ae7d7e5`](https://github.com/skillcdn/skillcdn/commit/ae7d7e5401df6dcdb7b416dd3752f194b9659eee) Thanks [@samo-lucid](https://github.com/samo-lucid)! - Every license of the SPDX License List that the Open Source Initiative approved or the Free Software Foundation calls free is recognized in a `license` field. `Unlicense`, `EUPL-1.2`, `NCSA`, `MPL-1.1` and `Python-2.0` were texts the reader did not know, so a skill under one was described only in an unverified public repository; so were `(MIT OR Apache-2.0)`, `GPL-3.0+` and `Apache-2.0 WITH LLVM-exception`, for the way they are written.
  
  A `license` field is read for more ways of naming one: the names of licenses in words (`Apache License, Version 2.0`, `GNU General Public License v3.0`, `The MIT License (MIT)`), the addresses of their pages (`https://opensource.org/licenses/MIT`), a name beside the license file that holds its text (`MIT, see LICENSE`, `[MIT](LICENSE)`), and plain words around names (`Dual MIT/Apache-2.0`, `Licensed under the MIT License`). All of them were texts the reader did not know. A name beside anything else (`MIT, see EULA`, `MIT (code only)`) still is. A field that only says which license file holds the terms (`Complete terms in LICENSE.txt`) is skipped as `See LICENSE` is, and a license named twice in a field is named once.
  
  More license texts are recognized: those of PostgreSQL and curl, the ISC license in its older words, the Historical Permission Notice, MPL 1.x, CDDL, CPL, EUPL, GFDL, LPPL, NCSA, UPL, Mulan PSL, the Microsoft public licenses, the PHP license, W3C, AFL, OSL, ECL, the first Artistic License, and the Open Data Commons licenses. A text goes by its own name where it was called by that of a license it mentions, as the EUPL was called GPL.

- [`342c7d7`](https://github.com/skillcdn/skillcdn/commit/342c7d715ccd33989f024c2cfd9d7c101841d7e9) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The destinations and the titles of a file's links are read within four times the file's length, so that inspecting the links of a file is work in proportion to the file. A link that closes where it stands is read once, and a file of such links stays far below the bound: its links are found exactly as before. Links that open inside one another have the same characters read again for each of them, and are now inspected up to the bound: the links behind it are not inspected, and `skillcdn check` and the page of the pack tell the file so (`reference_limit`, `links that take more than 4 times its length to read`) with the mend, which is to close each link before the next one opens. A skill whose links were cut so leaves its index partial, as one that names too many files does, and the pictures an outline names for such a file are those in front of the bound.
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

- [`71755a1`](https://github.com/skillcdn/skillcdn/commit/71755a10991f47cb106706fc8e45eabc449cbfd1) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A document that opens with a list whose items run over several lines is described by its first paragraph, where it was described by the second line of an item. The description of a plain Markdown document is the first paragraph after its title, with lists and quotes skipped on the way; only the line that opens an item was skipped, so the line that carries an item on, indented under its text or not, and the second paragraph of an item were taken for that paragraph. The same holds for a numbered list, for an item under an item, and for the line that carries a quote on without its `>`. A paragraph written right under a list or a quote, with no blank line between them, is part of it, as a Markdown renderer shows it, and is no longer the description.
  
  - `@skillcdn/core`: `summarizeMarkdown` answers that description.
  - `@skillcdn/indexer`: an index carries it for every document without a front-matter `description`, and for a README that introduces a folder. The version of the reading rules is 24, so a commit indexed before is indexed again when it is next asked for, and is served from the index it has until then.
  - `@skillcdn/cli`: `skillcdn check`, `browse` and `find` over a directory show it at once, since they read the directory each time.

- [`b3ed083`](https://github.com/skillcdn/skillcdn/commit/b3ed083d41728bfe017be7c13db75590bc881b1d) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The package carries the pages of the documentation it implements, as Markdown, in `docs/`. An agent that works in a project which installed the package reads the contract of this version where it reads the rest of the package, in `node_modules`, and needs no network for it.
  
  - `docs/README.md` lists the files, with what each says and how long it is. A long page is a map of its sections, and each section is a file of its own under a directory of the page's name.
  - `@skillcdn/core` carries the SkillCDN Format, addresses, what an agent gets over MCP and the REST API; `@skillcdn/indexer` the format; `@skillcdn/reader` what an agent gets over MCP; `@skillcdn/client` the REST API and addresses; `@skillcdn/serve` what an agent gets over MCP and the REST API; `@skillcdn/cli` the format and addresses.
  - The README names these files first, then the changelog, then the pack of this version for everything they do not hold.

- [`04d46c5`](https://github.com/skillcdn/skillcdn/commit/04d46c5e61be40eae44690c02bec5d9a6dbe4573) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The links of the README, the changelog and the pages a package carries into the repository lead to the files of the package's own version, at the tag of its release, and no longer to the main branch. A specification or a decision that moves or changes later does so under no version that is out, and what a link shows is what held when the version was made.
  
  The links of 0.7.1 and earlier lead to the main branch, where the pages they name have moved since; they are left as they are.

- [`b3ed083`](https://github.com/skillcdn/skillcdn/commit/b3ed083d41728bfe017be7c13db75590bc881b1d) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The README shows one use that runs, under "Usage": a whole module, on the reference pack where it reads one.
  
  - `@skillcdn/indexer`: checking a directory as `skillcdn check` does, and the same read as data.
  - `@skillcdn/reader`: reading a directory, searching it and loading a skill page by page.
  - `@skillcdn/serve`: serving a directory over MCP and the REST API.
  - `@skillcdn/inference`: embedding documents and a query through an inference server.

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

- [`4f7c286`](https://github.com/skillcdn/skillcdn/commit/4f7c2866d97999996fd8e5815efe52538d284ee5) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A map that links more than 200 documents is read whole, and a pack that has one passes `skillcdn check` and can be published. A document, which is every file that is not a skill's, is now bounded by the number of its links alone: 2,000 links to Markdown files, 2,000 pictures and 2,000 links to other files, whatever number of files they name. A skill's `SKILL.md` and the Markdown files of its folder still name at most 200 files of each kind.
  
  A file that passes a bound is reported as `reference_limit`, as before, and the message now says which bound with its number, that the rest of the links were not inspected, so that a dead link among them is not reported, and how to mend it. A document that passes one no longer makes the index partial, since every file under a document directory is indexed whether a link names it or not: the first line of `check`, the page of a pack and the notice of a tool result say that files are missing only when some are, or when a skill's links to Markdown files were cut.
  
  The reading rules are version 23, so a deployment rebuilds each index as it is next asked for. In `@skillcdn/core`, `inspectMarkdownLinks` takes `{ document: true }` and answers `limits`, the bounds that were passed; `MarkdownLinkOptions` and `MarkdownLinkLimit` are new.

- [`fa6886a`](https://github.com/skillcdn/skillcdn/commit/fa6886a6c7143eae990729415c549a78e77fcffa) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The package's README says, near its top, where the documentation of its own version is: the documentation pack pinned to the tag of the release, `https://skillcdn.ai/gh/skillcdn/skillcdn@@skillcdn/<name>@<version>:`, which an MCP client connects and `skillcdn find` searches, so that an agent that meets the package on the registry or in `node_modules` reads what describes the version in front of it and not what is next. `CHANGELOG.md` is now among the files the package publishes, and its `homepage` is its page of the documentation.

- [`2a20507`](https://github.com/skillcdn/skillcdn/commit/2a205075db099b827738a48f65a5b2ac75231cf8) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The packages call the format by its name. The description of `@skillcdn/core` that a registry shows, its README and the README of `@skillcdn/indexer` say "the SkillCDN Format" where they said "the skill-repo convention", the name the specification had before it was given one; so do the doc comments the declarations carry.
- Updated dependencies [[`b250fb6`](https://github.com/skillcdn/skillcdn/commit/b250fb694831b56911f72940cb74141caba229c1), [`4f7c286`](https://github.com/skillcdn/skillcdn/commit/4f7c2866d97999996fd8e5815efe52538d284ee5), [`fa6886a`](https://github.com/skillcdn/skillcdn/commit/fa6886a6c7143eae990729415c549a78e77fcffa), [`26deb82`](https://github.com/skillcdn/skillcdn/commit/26deb82dfd6d00ff397f8984ee19718f865bec9c), [`2a20507`](https://github.com/skillcdn/skillcdn/commit/2a205075db099b827738a48f65a5b2ac75231cf8)]:
  - @skillcdn/core@0.7.1

## 0.7.0

### Minor Changes

- [`695bfd0`](https://github.com/skillcdn/skillcdn/commit/695bfd0a0ae0ff38efa2bfa7a72869ec1a8a7703) Thanks [@samo-lucid](https://github.com/samo-lucid)! - Breaking: `checkDirectory` returns `1` for a directory that holds no pack, no `SKILLCDN.md` at its root, no skill and no document, and writes `NO_PACK` and `WHAT_MAKES_A_PACK` (both exported) with the line `CheckOptions.packHelp` adds. `DirectoryReview.pack` says whether the directory is a pack, the one judgement a check and a publish share. The report says why each file not served is not, grouped and bounded at twelve paths, and adds the notes `no_headings`, `no_title` and `manifest_only`. `buildSnapshotIndex` takes `unserved`, called with each path it does not serve and an `UnservedReason`; what it indexes is unchanged.

### Patch Changes

- [`0f96987`](https://github.com/skillcdn/skillcdn/commit/0f96987d5d1ae78dd20b24304693affcffb45941) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A pack travels as one archive, and a check gives what it finds as data. `packTar`, `listPackedFiles` and `packFiles` write the files of a directory as a tar archive as they are read, leaving out what a reader of the directory leaves out; `unpackTar` reads one back into a directory, plain or compressed with gzip: ustar, pax extended headers and the GNU long name, regular files and directories only. A link, a device, a FIFO or a sparse file, a path that leaves the pack, two paths that differ only in case, a name not every file system holds, or a size over the limits refuses the whole archive, named entry by entry; `.git` and `node_modules` entries are left out and named. `reviewDirectory` reads a directory as `checkDirectory` does and returns its diagnostics, notes and warnings as data; what `checkDirectory` prints is unchanged.

- [`1373c80`](https://github.com/skillcdn/skillcdn/commit/1373c80e536ff489211a2a92a75f4a11a79c022c) Thanks [@samo-lucid](https://github.com/samo-lucid)! - `skillcdn check` (and `checkDirectory`) names the skills of a directory in what a client is told on connect as a deployment serves the pack of its directory there, `skill://local/<owner>/<name>/<path>`, with the parent folder's name as owner and the folder's own as name, no longer under a git host as `skill://gh/local/<name>/<path>`.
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

- [`b812c5c`](https://github.com/skillcdn/skillcdn/commit/b812c5c5265dc967cc46b1e2d928fdf07ec4745b) Thanks [@kdxlabs-erato](https://github.com/kdxlabs-erato)! - A pack says the kinds of work it has skills for in one read (ADR-0137). `skillcdn skills [<pack>] --kinds` prints a line for every folder that holds skills, the first sentence of its description, and a line for every skill no such folder holds, within 1,500 characters, then how a job of one of the kinds goes on; `--json` prints the kinds as data. It is one answer of the pack and no search, for an agent to read once in a conversation. `readPack` answers it as `{ read: "kinds" }`, and `@skillcdn/core` exports what makes it, `kindsOf`, `renderKinds`, `fitKinds`, `firstSentence` and `KINDS_MAX_LENGTH`, for a program that holds the mount's answer. `skillcdn check` prints the lines with what they come to of the bound.
  
  The first sentence of a description now ends before a letter of a script that has no capitals, and at a full-width mark: a description in Korean or Japanese gives its first sentence where it gave the whole text. The table `skillcdn catalog` writes follows the same rule, so `catalog --check` reports a region with such a row as stale until `--write` makes it again.
- Updated dependencies [[`40e2238`](https://github.com/skillcdn/skillcdn/commit/40e22386041fc93dc1b696ebeed3ce71d5f25529), [`bbd8540`](https://github.com/skillcdn/skillcdn/commit/bbd8540c97701e3a009d780afbd5170f007760e9), [`b812c5c`](https://github.com/skillcdn/skillcdn/commit/b812c5c5265dc967cc46b1e2d928fdf07ec4745b), [`0b6cc77`](https://github.com/skillcdn/skillcdn/commit/0b6cc77aa6fbaa14ae31daaaa0ce49846fb97262), [`a3dcdff`](https://github.com/skillcdn/skillcdn/commit/a3dcdffc6b3237032eb4e9d376be101a4049dde5), [`784b6fc`](https://github.com/skillcdn/skillcdn/commit/784b6fc43cb185cd4ca0182568ebfe57dead2883), [`aabd402`](https://github.com/skillcdn/skillcdn/commit/aabd40209517bd29b86743552ed3abf7af66e177)]:
  - @skillcdn/core@0.6.4

## 0.6.3

### Patch Changes

- Updated dependencies [[`ca96360`](https://github.com/skillcdn/skillcdn/commit/ca963600cf2d944758dedcac9daa950282301588), [`a25ff86`](https://github.com/skillcdn/skillcdn/commit/a25ff86ae1f40cca6ef856f54f0c2652434c3921), [`03b8fb8`](https://github.com/skillcdn/skillcdn/commit/03b8fb8ad01d14c3722fcdcff98114b73cb6d9ca), [`1bf5fd3`](https://github.com/skillcdn/skillcdn/commit/1bf5fd3f4bc49cec2bdd1817430d56503d6d2a3c)]:
  - @skillcdn/core@0.6.3

## 0.6.2

### Patch Changes

- [`96ba77a`](https://github.com/skillcdn/skillcdn/commit/96ba77a4789fc2db3ebf2045bfa2c8733149d23d) Thanks [@kdxlabs-erato](https://github.com/kdxlabs-erato)! - `skillcdn check` says when the document a skill is served as through the MCP skills extension is more than a tool result holds ([ADR-0125](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/skills.md)). A host of the extension is handed that document in one piece, with the rules above the skill and every included file in it, where the tools give the same text in pages, and a client that bounds what its model gets of one read cuts a long one.
  
  - Under a listed skill whose document is over 24,576 bytes, the `extension:` line goes on: `extension: listed, 61390 bytes as served, in one piece: over the 24576 bytes a tool result is kept within`. A shorter document is reported as before.
  - The notes count such skills among the listed (`served_large`). It is a note: the exit code is as before.
  
  The bound is the server's own, `MCP_RESULT_MAX_BYTES` of `@skillcdn/core`, and no client's bound is compared with. What is served does not change.
- Updated dependencies [[`3ed5002`](https://github.com/skillcdn/skillcdn/commit/3ed5002a5cef7b0c77f0ec140f0e76c496a9a1f7), [`a522479`](https://github.com/skillcdn/skillcdn/commit/a5224798ab49897a3bd57efce5df7a665d2bca69)]:
  - @skillcdn/core@0.6.2

## 0.6.1

### Patch Changes

- [`c752fe1`](https://github.com/skillcdn/skillcdn/commit/c752fe113d1c46095506fb44b9857bed8d517c5f) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A page of a skill keeps whole every line that fits a page, counts its reach in bytes, and says how many pages are left; `skillcdn check` says where a page ends inside something ([ADR-0123](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/results.md)).
  
  - **A line is cut only when it is longer than a page.** A page whose bytes ran out more than 2,048 characters into a line ended between two words of it; it now ends before the line. A line longer than a page is cut between two words, and never before a combining mark, a joiner or the vowel or final consonant of a Hangul syllable written in its letters.
  - **The place between two blocks is looked for within 4,096 bytes**, a quarter of a page, where it was 4,096 characters. Text of one byte a character is paged as before. Text of three bytes a character has pages three quarters full at least, where they could be half full, and keeps a table or a code block whole up to some 1,300 characters, where it was some 2,700.
  - **A page of a skill read in more than one says how many pages follow it**, in the line that names the next `load_skill` call and once more as its last lines, and the last page says that the skill is complete. Run with a command-line agent, two models that read a skill of seven pages to its end in none of six runs did in ten of eleven. The REST API answers the count as `pagesLeft`; the command's parts say as before.
  - **`skillcdn check` lists, under each skill, the pages that end inside a table, a code block or a line**, with the file and the line the next page begins at, and notes the ones that end inside a code block or a line as `page_cut`. A note fails nothing.
  - `@skillcdn/core` adds `contextPageCuts`, `CONTEXT_BLOCK_REACH` and the type `ContextCut`; `countContextPages` takes where to count from, and `contextLinesPage` what a page holds (`pageBytes`).
  
  Cursors stay good, and the reading rules do not change.
- Updated dependencies [[`08ee032`](https://github.com/skillcdn/skillcdn/commit/08ee032f7475c37c041904c12006990b3f469912), [`c752fe1`](https://github.com/skillcdn/skillcdn/commit/c752fe113d1c46095506fb44b9857bed8d517c5f)]:
  - @skillcdn/core@0.6.1

## 0.6.0

### Minor Changes

- [`7e803b6`](https://github.com/skillcdn/skillcdn/commit/7e803b60a76015f93d809bf8a2b5362bae94593d) Thanks [@samo-lucid](https://github.com/samo-lucid)! - Breaking: the `SKILL.md` a skill is served as names no commit, so its digest changes when the skill changes and through no other push (ADR-0117). The first line reads `> Assembled by SkillCDN from <paths>.`, and a file left out for its size is named by the address of its git object, with the header to send where the host needs one (`Accept: application/vnd.github.raw+json` at GitHub), instead of its raw address in the commit served. `load_skill` and the REST skill route still name such a file in the commit they read. A host that verified a skill is asked once more, when the commit is reindexed, and then only when the skill changes.
  
  The reading rules are at version 20, so every index is rebuilt; an index of an older version is served as it was digested until then. In `@skillcdn/core`, `provenanceLine` takes the sources first and the commit only for such an older index, `SkillDocumentInput.commit` and `SkillDocumentSources.commit` are optional for the same reason, an `OmittedFile` may carry `accept`, and `blobFileUrl` and `COMMITLESS_DOCUMENT_INDEX_VERSION` are new.

### Patch Changes

- [`67e9d7d`](https://github.com/skillcdn/skillcdn/commit/67e9d7dadd0a58d9f28657f5f79ada1cccb3fda8) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A link whose destination is a skill URI names a file of another pack (ADR-0120): `[the base skill](skill://gh/acme/skills/design/card/SKILL.md)`, in a skill, in a manifest's rules or in any served Markdown document. The index keeps the link with the file that holds it and looks into no other repository. The first page of `load_skill` and a page of `read_repo_file` list what they link to in other packs, under `In other packs, not readable here:`, with how each is read at its pack; the REST API answers `packReferences` on a skill and on a file page. A destination under the scheme that is no skill URI, one with a ref or without a path, is the index diagnostic `pack_link_invalid`.
  
  `skillcdn check` lists the files of other packs a directory links to, and `skillcdn check --references [--url <origin>]` reads each once at a deployment: a file its pack does not have fails the check, and one that could not be asked about is `not known`. The reading rules are at version 22.
  
  In `@skillcdn/core`, `inspectMarkdownLinks` answers `packs`, and `PackLink`, `PackReference`, `restPackReferenceSchema` and `MAX_PACK_LINKS` are new; in `@skillcdn/indexer`, `checkDirectory` takes `verifyPackReferences`.

- [`669e216`](https://github.com/skillcdn/skillcdn/commit/669e2167f754a1fa53cdde037e906dba71e10213) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A `SKILLCDN.md` can name the page an agent reads first (ADR-0119): `start: docs/finding-a-skill.md`, the path of a Markdown document relative to the manifest. A client is told on connect `Start here, before a task: read_repo_file <path>.`, in the place of the line that names the README, by every mount that can read the page. The page is served as a document wherever it stands. A path that names no Markdown document of the repository, or one that is excluded, is the index diagnostic `start_missing`, which `skillcdn check` fails on; `check` prints the field with the manifest.
  
  The REST API answers the page as `start` in the manifest of a mount. The reading rules are at version 21. In `@skillcdn/core`, `RepoManifest`, `MountManifest` and `CatalogManifest` carry `start`.

- [`3f12aca`](https://github.com/skillcdn/skillcdn/commit/3f12acaf65d338fdf50305fb7f7ee744f3578d74) Thanks [@samo-lucid](https://github.com/samo-lucid)! - `skillcdn check` names its own version in the first line of the report, beside the version of the reading rules: `(skillcdn 0.6.0, reading rules version 20)`. When the npm registry has a later release of the command, a line on standard error says so and how to run it. A command that `npx` took from its cache read a pack by older rules and said nothing of it.
  
  The request to the registry is the only one `check` makes. It waits at most a second and a half, changes neither the report nor the exit code, and is left out with `--offline` or `SKILLCDN_OFFLINE=1`. The documented commands are now `npx @skillcdn/cli@latest check`.
  
  In `@skillcdn/indexer`, `checkDirectory` takes `command`, what ran it, for that first line.

- [`59a1ecd`](https://github.com/skillcdn/skillcdn/commit/59a1ecd5affa553f5e63ef3ea591d4a734c015a8) Thanks [@samo-lucid](https://github.com/samo-lucid)! - `skillcdn check` says for each skill how large its context is and in how many pages an agent reads it: `context: 42459 bytes, read in 3 pages (rules 19, instructions 20, included 42420)`. A skill whose instructions and included files are over the 16 KiB the format recommends gets one line more, with what each included file weighs, the largest first, and the report's notes count such skills (`skill_large`). It is a note: the exit code is as before.
  
  The pages are counted by the function the reader cuts them with: `pageOfContext` and `countContextPages` are new in `@skillcdn/core`.
- Updated dependencies [[`67e9d7d`](https://github.com/skillcdn/skillcdn/commit/67e9d7dadd0a58d9f28657f5f79ada1cccb3fda8), [`669e216`](https://github.com/skillcdn/skillcdn/commit/669e2167f754a1fa53cdde037e906dba71e10213), [`9cce1dd`](https://github.com/skillcdn/skillcdn/commit/9cce1dd5af2481a23cbe8239f007c8ed63fb2381), [`59a1ecd`](https://github.com/skillcdn/skillcdn/commit/59a1ecd5affa553f5e63ef3ea591d4a734c015a8), [`7e803b6`](https://github.com/skillcdn/skillcdn/commit/7e803b60a76015f93d809bf8a2b5362bae94593d)]:
  - @skillcdn/core@0.6.0

## 0.5.3

### Patch Changes

- [`a042163`](https://github.com/skillcdn/skillcdn/commit/a04216367ec8390a6ebbddf3a55b6a7c29b45f09) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A search in words finds the page a name joined by capitals heads. `BerthAssigned` was one word, so "berth assigned" found nothing of the page with that title. Where a name names something, in the name and title of an entry, the words of its path and the headings of its body, the words it is joined of are now words beside it (`berth`, `assigned`; `XMLReader` gives `xml` and `reader`, `Base64Encode` gives `base64` and `encode`). The body and a query are read as before: a name asked for matches whole.
  
  The reading rules are at version 19 (`INDEX_VERSION`): a deployment rebuilds the index of each commit when it is next asked for and serves the one it has until then; the vectors of the sections are kept. `searchLexemes` takes a third argument, `names`, and a `SearchField` may say `names: true`.

- [`616989e`](https://github.com/skillcdn/skillcdn/commit/616989ea3b6793001ad841ee35a0207ad967c434) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The instructions of a connection keep a line for every folder while its path fits. Before, the folder lines were written whole until one did not fit in the 2,000 characters, and that folder and every one after it were left out without a word. Now the descriptions are cut to one length for all the folders, then left out, then the names, so that a pack that grows loses words before it loses folders; where the paths and counts alone do not fit, a line says how many folders are not listed. A pack whose lines fit is told as before.
  
  `skillcdn check` says beside the length of the instructions when the folder lines say less or some are left out. `@skillcdn/core` exports `fitInstructions`, which answers the text with what became of the rows, `catalogGroups` and `holdsSomething`; a catalog may carry `groupCount`, and the `mounts` answer of the REST API carries it as `index.groupCount`.
- Updated dependencies [[`a042163`](https://github.com/skillcdn/skillcdn/commit/a04216367ec8390a6ebbddf3a55b6a7c29b45f09), [`f86a5db`](https://github.com/skillcdn/skillcdn/commit/f86a5db7a720cdb458dd69bf160e414c934c6094), [`616989e`](https://github.com/skillcdn/skillcdn/commit/616989ea3b6793001ad841ee35a0207ad967c434)]:
  - @skillcdn/core@0.5.3

## 0.5.2

### Patch Changes

- [`ff6af5e`](https://github.com/skillcdn/skillcdn/commit/ff6af5e8e374ba45c0981d880790c75d9f0661ff) Thanks [@samo-lucid](https://github.com/samo-lucid)! - `buildSnapshotIndex` gives the process back every 64 KiB of text it reads, so that a server indexing a large commit in the process that answers its requests goes on answering them. Once the bodies were in hand, the reading of every document ran as one turn of the event loop: on a repository of 1,679 documents read for search, 4.3 seconds of a 5-second build, and 0.14 seconds now. The index is the same. `pause` in the options replaces the next turn of the event loop with a function of your own.
- Updated dependencies [[`c7b1640`](https://github.com/skillcdn/skillcdn/commit/c7b1640441bfdcacd1ccf795466be3b382353e02), [`f5cf4dd`](https://github.com/skillcdn/skillcdn/commit/f5cf4dde7d45f200b9a531d2313cd4e8ce324145)]:
  - @skillcdn/core@0.5.2

## 0.5.1

### Patch Changes

- [`cb9208d`](https://github.com/skillcdn/skillcdn/commit/cb9208de60152cb0ab8f96e5a0a9675a30133ba4) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A field or an identifier written with underscores is found as written (ADR-0100). `TIDE_RATE_C2` was read as its parts alone, which every row of the table that lists it holds; it is now a word of the search vector as a whole beside them, as a code joined by hyphens and a token joined by dots already are. And the sections of a document are ranked by how rare a word is among the sections of that document, where they were ranked by how rare it is in the pack: the name then finds the section that holds its row, where it found the first section of the table. `matchSections` of `@skillcdn/core` still takes `weights` and no longer reads them. The reading rules have a new version (`INDEX_VERSION` 18): a deployment rebuilds the index of each commit and serves the one it had meanwhile, and `skillcdn` reads a directory under the new rules at once.

- [`b6972a1`](https://github.com/skillcdn/skillcdn/commit/b6972a12b34eb829f0a1a3305fd428a40639c390) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A page a read cuts ends at the end of a line. A file longer than one read carries was cut by the count of its characters, in the middle of a line: a row of a table drawn with characters, cut there, reads as a row whose other cells are empty. A page cut by the default length, or by the size a response may have, now ends after the last line that is whole in it, and `nextOffset` begins the next line; a `limit` that was asked for and fits is given as measured, since that is how a section is read. In `@skillcdn/core`, `pageOfText` takes `{ atLineEnd: true }` for it. `skillcdn check` says of a section longer than one read what to do with a long code block as well, and the format says that what an original sets in a fixed-width font keeps its alignment, every character at its column.
- Updated dependencies [[`cb9208d`](https://github.com/skillcdn/skillcdn/commit/cb9208de60152cb0ab8f96e5a0a9675a30133ba4), [`b6972a1`](https://github.com/skillcdn/skillcdn/commit/b6972a12b34eb829f0a1a3305fd428a40639c390), [`4416e43`](https://github.com/skillcdn/skillcdn/commit/4416e43a3a184aa5ced2bbe657198faf054dc9ae), [`6b050be`](https://github.com/skillcdn/skillcdn/commit/6b050bef6e52bdb454f949a8eaf31bdd07706536), [`1475fc3`](https://github.com/skillcdn/skillcdn/commit/1475fc3f296daec0b2cae0140fa1b911df1e3f54), [`6010c2f`](https://github.com/skillcdn/skillcdn/commit/6010c2f50a9f2bf53a0b0dc37b4e2dbad1db0a45), [`75bfccf`](https://github.com/skillcdn/skillcdn/commit/75bfccf4c6c2218bac98a561dfb0b825be47e70b)]:
  - @skillcdn/core@0.5.1

## 0.5.0

### Minor Changes

- [`4cd8d35`](https://github.com/skillcdn/skillcdn/commit/4cd8d35cf19062346274a84f5a40bb56aec9931f) Thanks [@samo-lucid](https://github.com/samo-lucid)! - Breaking: a document made from the pack's documents says so, and its quotations are checked (ADR-0083, reading rules version 16). A document with `derived` in its front-matter (`kind`, `from`, `by`, `at`) is marked in the index (`frontMatter.derived`) and in a search result (`(made from other documents: quote what it points to)`, `derived: true` over REST); every block quote of it must end with a link to the section quoted, and the indexer holds the quotation against that section word for word, with links, markup and blanks folded on both sides and `…` for words left out. `check` and a deployment report `quote_not_in_source`, `quote_without_link` and `derived_from_missing`. `core` exports `documentDerivation`, `quotationsOf`, `quotationStandsIn` and `foldQuoted`.

- [`67c8df3`](https://github.com/skillcdn/skillcdn/commit/67c8df37c41c15f55bbe3016ebbc9a1c3f96831d) Thanks [@samo-lucid](https://github.com/samo-lucid)! - Breaking: the fragment of a link names a section, and a file read lists its references by file with what reads each section (ADR-0082, reading rules version 15). `guide.md#4.2.7` names the first heading of `guide.md` whose words, in lower case and joined by hyphens, are the fragment or begin with it where a word ends, with every section under it; the indexer keeps the offset and the length with the reference (`references[].section` of an index entry, of `FileReference` and of the REST `files` answer) and reports a fragment that names nothing as `fragment_not_found`. The text a `read_repo_file` result ends with changes from `- <href> -> <path> (<status>)` to `- <path>: <fragment> (offset N, limit M); ...`, a file once, up to twelve links and the count of the rest (`FileResult.referencesMore`); a skill's references are listed as before. `inspectMarkdownLinks` answers a reference's `fragment` and bounds the references by the files they name (`MAX_MARKDOWN_REFERENCES`, 200) and the links to them (`MAX_MARKDOWN_LINKS`, 2,000) in place of 200 links. `core` exports `sectionOfFragment`, `fragmentResolver`, `headingSlug` and `fragmentOf`.

- [`85264e1`](https://github.com/skillcdn/skillcdn/commit/85264e13a79dd400aae63be18c231b385f22bb23) Thanks [@samo-lucid](https://github.com/samo-lucid)! - Breaking: a token joined by slashes or dots is a word of the search vector beside the words it joins (ADR-0078, reading rules version 14). `open/closed/held` is found by `closed` and `ops.intake.queue` by `intake`, as a hyphenated word has always been found by its parts; a part of a dotted token that is digits alone is no word of its own, so a section number or a version (`4.2.6`) stays one word, and a URL and an address stay as they were read. `searchLexemes` and `queryLexemes` answer the parts after the whole, so every position after such a token moves; an index built under an older version is rebuilt when it is next asked for, and served as it is meanwhile.

### Patch Changes

- [`18f1bae`](https://github.com/skillcdn/skillcdn/commit/18f1baeffd01f766da55f37161bbf603ba046a51) Thanks [@samo-lucid](https://github.com/samo-lucid)! - `check` notes a section of a document that is longer than one read carries, 40,000 characters, as `section_large` under a new `Notes` heading of its report: a table of several hundred rows under one heading is the usual one, and is better written in sections of a few dozen rows (ADR-0081). A note fails nothing: the exit code is as it was.
- Updated dependencies [[`4cd8d35`](https://github.com/skillcdn/skillcdn/commit/4cd8d35cf19062346274a84f5a40bb56aec9931f), [`67c8df3`](https://github.com/skillcdn/skillcdn/commit/67c8df37c41c15f55bbe3016ebbc9a1c3f96831d), [`9b72da2`](https://github.com/skillcdn/skillcdn/commit/9b72da22ee37ec22bb1133825a4795b112db031b), [`fd7d61d`](https://github.com/skillcdn/skillcdn/commit/fd7d61d6e3e34086106cfc227e843a6bf25087fa), [`85264e1`](https://github.com/skillcdn/skillcdn/commit/85264e13a79dd400aae63be18c231b385f22bb23), [`dc29485`](https://github.com/skillcdn/skillcdn/commit/dc29485912bc71c7685838719782d4528f44b7d8), [`ca30bdf`](https://github.com/skillcdn/skillcdn/commit/ca30bdf165cc03632c619852a53c287c5486f720)]:
  - @skillcdn/core@0.5.0

## 0.4.2

### Patch Changes

- Updated dependencies [[`728f791`](https://github.com/skillcdn/skillcdn/commit/728f791d3ec4e1497f0d0d6f2c2b6216ed4cfdcb), [`8aee133`](https://github.com/skillcdn/skillcdn/commit/8aee13321eb11e4341b11f8542d93e68d911cd70), [`284f15d`](https://github.com/skillcdn/skillcdn/commit/284f15d9833dfb7de2e5c5b60150ded713b17285)]:
  - @skillcdn/core@0.4.2

## 0.4.1

### Patch Changes

- [`ca556d3`](https://github.com/skillcdn/skillcdn/commit/ca556d371a24d07895b4c2c6b80f652a9632564f) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A pack carries the originals its documents were made from and the pictures they show, and a read of such a file ends in a link that opens (ADR-0076, ADR-0077).
  
  - `@skillcdn/core`: `isBinaryPath` and `isImagePath` know a file by its extension; `parseLfsPointer` reads a Git LFS pointer; `lfsFileUrl` and `localRawFileUrl` name where a host serves a file kept in LFS and where a deployment serves the files of a directory pack, and `rawFileUrl` of a `local` repository is now that route, `/api/v1/raw/<address>?path=`, instead of the page of the file; `inspectMarkdownLinks` lists a document's references, pictures with their alternative text, and links to other files, and `resolveLocalLink` resolves any local destination; `documentSources` and `resolveDocumentSource` read a document's front-matter `source`. A `FileOutline` may carry the document's `images` and `sources`, a `FileResult` its `sources` on the first page, a `BrowseResult` the `manifestPath` of the folder, a directory `BrowseEntry` its `imageCount`, a document `FindItem` `overview: true` when it is the README of its folder, and a `not_text` lookup `lfs` with the size of the file a pointer stands for; the REST schemas take the same fields, all optional. `accessHint` and `describeSource` write the line a refused read ends with, which names the credential a private repository's file needs. `searchFieldsOf` takes the headings of a document, weighed with the words of the path, above the body. The rendered results say all of this: the manifest of a folder, the pictures of a folder, the originals and pictures of a document, a map among search results.
  - `@skillcdn/indexer`: reading rules version 13. The headings of a document weigh above its body; a local link that names no file, a picture without alternative text, a picture or an original that is not there, and a skill's reference to a file that is not text are diagnostics. The bodies the store lacks are fetched in one archive before the rounds, only when the archive is not much larger than what is needed, so that a pack full of originals is read file by file and its originals are never downloaded. `readWorkingTree` reads with the tree only the files the reading rules read as text; every other file is listed with a stand-in hash from its path, size and modification time, with `bytes` left out as for a file over the limits, and read from disk through `read` when its bytes are asked for; `bytesOf` reads either, `openWorkingTreeFile` opens a file of a tree to be streamed as it is, and `readDirectory` answers `readBlob`. `check` says of a directory without a license that a directory is served in full, and what a deployment would do.
  - `@skillcdn/reader`: a file whose name says that it is not text is never fetched to learn that, unless it is small enough to be a Git LFS pointer; a body the store holds and does not read as text is not fetched again; a body fetched and found not to be text is remembered in the process, since its bytes are not kept. A read of a pointer answers where the mount's `lfsUrl`, new on `MountContext` and optional, serves the file. `rawFile` says whether a file of a mount is served, for whoever sends its bytes. Outlines carry a document's pictures and originals on their first page, a file its originals on its first page, a folder its manifest, and a search result marks the README of a folder as its overview.
  - `@skillcdn/serve`: `GET /api/v1/raw/<address>?path=` sends a served file as an attachment from the `rawFile` the app gives the routes, with `rawFileHeaders`, and sends the reader on to the source with a redirect where it has none; over HTTP `createLocalApp` names that route, at the origin asked at, as the source of every file (`mountServedAt`). A refused read of a private repository's file says how to fetch it, and a Git LFS pointer where the host serves the file.
  - `@skillcdn/cli`: a picture or an original of a directory is answered with its `file:` URL by the reading commands and over standard input and output, whatever its size, and from the server's own raw route over HTTP, where `skillcdn serve` sends the file itself; a served directory deleted and made anew in the same place is watched and read again.
- Updated dependencies [[`0f51e91`](https://github.com/skillcdn/skillcdn/commit/0f51e912a1e5da13c97464f708f122fac9444254), [`ca556d3`](https://github.com/skillcdn/skillcdn/commit/ca556d371a24d07895b4c2c6b80f652a9632564f), [`14e1d39`](https://github.com/skillcdn/skillcdn/commit/14e1d39b30ebacaa0e16c78b9c3c31e27befd63b), [`ca556d3`](https://github.com/skillcdn/skillcdn/commit/ca556d371a24d07895b4c2c6b80f652a9632564f)]:
  - @skillcdn/core@0.4.1

## 0.4.0

### Minor Changes

- [`a9da901`](https://github.com/skillcdn/skillcdn/commit/a9da901f2a4a6b0f28a5e590e2214b8d700bb710) Thanks [@samo-lucid](https://github.com/samo-lucid)! - Breaking: packs of documents are served through their structure and their words (ADR-0063, phase A).
  
  - A search result names the sections of a document that matched: the heading path, the `offset` and `limit` that read the section with `read_repo_file`, and an excerpt, left out when it only repeats the document's summary. `FindItem` documents carry `sections`; the REST `find` body carries them as `sections` with a nullable `excerpt`.
  - `browse_repo` given a file path answers the file's outline: every heading with its level, text, offset and the length of its section, paged. `BrowseResult` carries `outline` (`FileOutline`) and the REST `browse` body carries `outline`.
  - The word rules read the scripts without word stems (Han, Hangul, Hiragana, Katakana) by pairs of characters, and a pack's `language` chooses the stemmer, English being the only one at present: `searchLexemes`, `queryLexemes` and `searchVectorOf` take a language, and `wordRulesOf` names the rules.
  - The search vector is built by the indexer and stored as it is: `IndexEntry.search` holds it in the text form of a PostgreSQL `tsvector` (`serializeSearchVector`, `parseSearchVector`, `serializeSearchQuery`), and `IndexEntry.searchBody` is gone. `IndexStore.search` takes the lexemes of a query instead of the query. The reading rules are version 11, so a deployment rebuilds the indexes it holds when they are next asked for.
  - New in `@skillcdn/core`: `outlineMarkdown`, `headingPaths`, `matchSections`, and the result types and REST schemas of sections and outlines.
  - The `skillcdn` command outlines a file with `browse <pack> <file>`, prints the sections a search matched, and `check` prints how many sections each document has.

### Patch Changes

- [`b6ae700`](https://github.com/skillcdn/skillcdn/commit/b6ae700f79f0aebffff60b31cd2a25841c8c0ec7) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A deployment serves packs from a directory of its own at `local` addresses (ADR-0071). In `@skillcdn/core`, the coordinates of the git-host port (`RepoCoordinates.host`) carry any host of an address, `sourceFileUrl` and `rawFileUrl` take one and answer the page of the address at the file for `local`, which the new `localFileUrl` builds, and the REST repository's `avatar` is documented as the empty string for an owner with no picture. `@skillcdn/indexer` exports `readWorkingTree` and `LocalFile`, the files of a directory as tree entries with their bytes, and `BuildIndexOptions.repository.host` takes any host of an address.

- [`57f0ad6`](https://github.com/skillcdn/skillcdn/commit/57f0ad6aa0ab3c6f4fd092d6923d7650367a9e6e) Thanks [@samo-lucid](https://github.com/samo-lucid)! - Each word of a query weighs by its rarity among the entries searched: a code, a number or a name that few documents hold decides the order, a word every document repeats decides next to nothing, and the sections of a document are ranked with the same weights. `rankSearchVector` and `matchSections` take the weights, `queryWeights` makes them from how many entries hold each word, and the `IndexStore` port gains `frequencies(path, lexemes)`, which the memory index answers; a store that does not count leaves it out and ranks as before. A match in a name now counts twice a match in the body, no more (`SEARCH_WEIGHTS` 1.0, 0.85, 0.7, 0.5 for the name, the description, the path and the body). A hyphenated code with a digit part, or across scripts (`OIW-PV-120`, `6635-81-302-5518`, `서돌-4`), is a word of the search vector beside its parts, so that the code finds the one document that holds it; the reading rules are at version 12 for it, and a deployment rebuilds its indexes as they are next asked for.

- [`8dbdc10`](https://github.com/skillcdn/skillcdn/commit/8dbdc10ff3aa3598b244c6c754f2f6f5e0981815) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A repository manifest may keep the documents it governs out of the search by meaning (ADR-0064): `search: { meaning: false }` in `SKILLCDN.md`, read as `RepoManifest.search` and stored by the indexer in the manifest's front matter (`search`) when it says so, which `skillcdn check` reports. The `Entitlements` port gains the `embed` action, with `EmbedLimits` (bytes per repository, bytes per account and day) in its decision, and the `UsageSink` an `embedding` event with the tokens the model read, in `token`s, so that whoever operates a deployment bounds and meters what is embedded. The defaults in this repository allow everything and discard every event, as before.
- Updated dependencies [[`cd9e11c`](https://github.com/skillcdn/skillcdn/commit/cd9e11c78a468df5cb546b2936a86fea32e7a204), [`b6ae700`](https://github.com/skillcdn/skillcdn/commit/b6ae700f79f0aebffff60b31cd2a25841c8c0ec7), [`95c13d0`](https://github.com/skillcdn/skillcdn/commit/95c13d0229f5102de02e201b43a498bb8a4e8f76), [`8d532fe`](https://github.com/skillcdn/skillcdn/commit/8d532fe5e5c6dab381f6985e30bf4f5180c8fd93), [`5f1c0fc`](https://github.com/skillcdn/skillcdn/commit/5f1c0fc271d72807f45944fc45cb32f810e67a9a), [`0e2052c`](https://github.com/skillcdn/skillcdn/commit/0e2052c306625d0ebe75513c5e0ada3b4e23e5b5), [`64a6809`](https://github.com/skillcdn/skillcdn/commit/64a6809986b099cc4b098d5cb4dde1be30a7c711), [`7bd391d`](https://github.com/skillcdn/skillcdn/commit/7bd391d54aa43659ee47c3adba9c18f4819d3886), [`5887911`](https://github.com/skillcdn/skillcdn/commit/58879117dce4539aa4746b4f30f3ad159a0c94bc), [`9654820`](https://github.com/skillcdn/skillcdn/commit/9654820d3998cd6bd13e57f806d3c34100ee8090), [`57f0ad6`](https://github.com/skillcdn/skillcdn/commit/57f0ad6aa0ab3c6f4fd092d6923d7650367a9e6e), [`4290804`](https://github.com/skillcdn/skillcdn/commit/42908040e0f255c71e5987470f260c746a9ca4a5), [`a9da901`](https://github.com/skillcdn/skillcdn/commit/a9da901f2a4a6b0f28a5e590e2214b8d700bb710), [`23c5656`](https://github.com/skillcdn/skillcdn/commit/23c56560c7a474a308929e0dad0975d8798f9481), [`4f63a73`](https://github.com/skillcdn/skillcdn/commit/4f63a73adf5a3afdbbe9ae1dfe7ef6e4b7dd39d3), [`a62f704`](https://github.com/skillcdn/skillcdn/commit/a62f704ae441dfed59e188e584eaee54a1d26c43), [`82a10cc`](https://github.com/skillcdn/skillcdn/commit/82a10ccfb756897a0913bc5c7bc84012171d6689), [`7445571`](https://github.com/skillcdn/skillcdn/commit/74455715429a17389c9c6adfbfc448024bd9468b), [`8dbdc10`](https://github.com/skillcdn/skillcdn/commit/8dbdc10ff3aa3598b244c6c754f2f6f5e0981815), [`966a1b4`](https://github.com/skillcdn/skillcdn/commit/966a1b4222021aa217864bbedbe10fafa7c909be)]:
  - @skillcdn/core@0.4.0

## 0.3.1

### Patch Changes

- Updated dependencies [[`73c80b1`](https://github.com/skillcdn/skillcdn/commit/73c80b1c83894a33f9f35405a687eeb708f605c2)]:
  - @skillcdn/core@0.3.1

## 0.3.0

### Minor Changes

- [`7dabd75`](https://github.com/skillcdn/skillcdn/commit/7dabd75d1877812c8110700481ab871566df0909) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The `skillcdn` command reads a pack as an agent gets it over MCP, from a directory on this machine (ADR-0055): `skillcdn skills <directory>` prints what a client is told on connect and every skill and document, `browse`, `find`, `skill` and `file` print what `browse_repo`, `search_repo`, `load_skill` and `read_repo_file` give a model, rendered by the same functions with the reads named as the commands, or the JSON of the REST API with `--json`. A skill is printed whole. The directory is addressed as `local/<its parent>/<its name>`, or as `--as` says, and is verified. `@skillcdn/indexer` exports `readDirectory`, which reads a directory as the indexer reads a commit and which `check` now reads through; `@skillcdn/reader` exports `createMemoryIndex`, an index kept in memory and searched with the word rules of `@skillcdn/core`; the renderers of `@skillcdn/core` take `ToolWords`, the names of the four reads, with `MCP_TOOL_WORDS` as their default.

### Patch Changes

- Updated dependencies [[`7dabd75`](https://github.com/skillcdn/skillcdn/commit/7dabd75d1877812c8110700481ab871566df0909), [`5a009f1`](https://github.com/skillcdn/skillcdn/commit/5a009f13e65baaed5c619d4c120d61f51d54bd38), [`475a68f`](https://github.com/skillcdn/skillcdn/commit/475a68f8bc59a73e03f49d11df990c6ec243a779), [`036386e`](https://github.com/skillcdn/skillcdn/commit/036386ed19592aa4f0b76e1289b2ef2293451d83), [`4e6b137`](https://github.com/skillcdn/skillcdn/commit/4e6b137e29c1a1e637f81a0edcd21702bf47e2dd)]:
  - @skillcdn/core@0.3.0

## 0.2.2

### Patch Changes

- [`2a62df4`](https://github.com/skillcdn/skillcdn/commit/2a62df4432ea4d57796ec692fc9612f652d67bd7) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The reading rules are at version 10: a README whose HTML block has indented lines is summarized by its first paragraph of prose, not by the markup. A commit indexed under the previous version is rebuilt when it is next asked for.
- Updated dependencies [[`2a62df4`](https://github.com/skillcdn/skillcdn/commit/2a62df4432ea4d57796ec692fc9612f652d67bd7), [`ac3130a`](https://github.com/skillcdn/skillcdn/commit/ac3130a4ebbb0fb5a0f1ff46b12a70413b8eda12)]:
  - @skillcdn/core@0.2.0

## 0.2.1

### Patch Changes

- [`76a9e4e`](https://github.com/skillcdn/skillcdn/commit/76a9e4e01289ce41f214db143b1a3f5512fc6ac9) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The README opens with the SkillCDN symbol, the package's one-line description and its badges: the version on npm, the state of CI, the license.
- Updated dependencies [[`76a9e4e`](https://github.com/skillcdn/skillcdn/commit/76a9e4e01289ce41f214db143b1a3f5512fc6ac9)]:
  - @skillcdn/core@0.1.1

## 0.2.0

### Minor Changes

- [`ad29c0c`](https://github.com/skillcdn/skillcdn/commit/ad29c0c83287a1ab617ba36e873080ffacbb30ce) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The report of `checkDirectory` is headed by the version of the reading rules it applied, so that an author can tell which rules a report came from when a deployment runs others. `skillcdn check` prints it in its first line.
