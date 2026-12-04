# @skillcdn/web

## 0.6.6

### Patch Changes

- Updated dependencies [[`40346b5`](https://github.com/skillcdn/skillcdn/commit/40346b53fbbb95b8463ad0a42af1b0d0dd36fa5c), [`1deb9d2`](https://github.com/skillcdn/skillcdn/commit/1deb9d22ef8752b6e067721a094993f7baef75df)]:
  - @skillcdn/core@0.6.6
  - @skillcdn/brand@0.6.6
  - @skillcdn/client@0.6.6

## 0.6.5

### Patch Changes

- [`e9d7172`](https://github.com/skillcdn/skillcdn/commit/e9d7172318edb888f135d4128f373104a3fd59a8) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The front page's first screen comes in once a page load: a front page come back to inside the app, from the start page say, stands where it rests instead of playing its arrival again.
  
  The stars and moons of the front page that still wore the sunset, mint and ocean ramps wear peach, aqua and indigo, as does the line between the planets of the social-preview card, whose two pictures are retaken. The three old ramps (`--agents-sunset-*`, `--agents-mint-*`, `--agents-ocean-*`) are gone from `tokens.css`.
  
  On the start page the large planet beside the question keeps inside the screen with its glow on a screen just wider than 64rem, where its left side used to be cut.
  
  On a phone the header's link to the start page keeps to one line. From 26rem down the language picker shows its globe alone to make the room, and keeps its name for assistive technology.

- [`48cbee0`](https://github.com/skillcdn/skillcdn/commit/48cbee0bb8f14e6ebcc62ca37f71b831dbcbd63a) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A query in another language than the pack's finds a skill by its translations: where a query could not have been written in the searched folder's language, the skills whose `skillcdn.translations` hold more than a quarter of it, in a language the query could have been written in, are a list of their own, fused with the words' results and the meaning's. A Korean query of a pack written in English with Korean translations now finds the skill that does the job, with an embeddings server and without one; a query in the pack's own language is ranked as before, and nothing is indexed again. `@skillcdn/core` exports the rule (`translationSearch`, `saidLexemes`), the description of `search_repo` no longer says that translations are excluded, and the explorer's search box says what it searches now.

- [`bb49ac0`](https://github.com/skillcdn/skillcdn/commit/bb49ac05e00ca9e259af248a0aaaff9b5c416ead) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The pages say why an address is not shown to a browser that names itself a crawler: a server from this release on answers such a request from what it has already read, and with `mount.not_read` where it has read nothing, which the pages now put in words in each language.
- Updated dependencies [[`c8de508`](https://github.com/skillcdn/skillcdn/commit/c8de5085283d8cdf0b6306984152a6999166ab17), [`48cbee0`](https://github.com/skillcdn/skillcdn/commit/48cbee0bb8f14e6ebcc62ca37f71b831dbcbd63a)]:
  - @skillcdn/core@0.6.5
  - @skillcdn/brand@0.6.5
  - @skillcdn/client@0.6.5

## 0.6.4

### Patch Changes

- [`a418589`](https://github.com/skillcdn/skillcdn/commit/a418589aacf7bdf56ad45efe590ee3753145259a) Thanks [@samo-mozzi](https://github.com/samo-mozzi)! - The AI employees on the front page, the start page and the social-preview card are four simpler planets of the reference console's avatar set: wavy bands under a ring in violet, straight bands in peach, craters with a sparkle in aqua, and tilted bands with a moon in indigo, each with one thing beside it at most. Peach, aqua and indigo join the planets' ramps in place of sunset, mint and ocean. The start page's first two drawings are reduced to a few shapes: two messages with a spark, and a card lifted from its column without the hand, their corners rounded less, the messages squared where they are sent from as the page's messages are.

- [`05ddbbb`](https://github.com/skillcdn/skillcdn/commit/05ddbbb992457fae91285b2125baf9bf5143a641) Thanks [@samo-mozzi](https://github.com/samo-mozzi)! - The ringed planet at the top left of the front page stands beside the first line of the title instead of just under the header, so that its orbit keeps clear of the header at the top of the page.

- [`6238cd9`](https://github.com/skillcdn/skillcdn/commit/6238cd91874e8729345baa9c8f86001fea4a459a) Thanks [@samo-mozzi](https://github.com/samo-mozzi)! - The line under the front page's title, and the description the page gives search and link previews, no longer say the AI joins the team with an account of its own: it joins the team, takes the work, reports, and asks only what is yours to decide.

- [`23c0905`](https://github.com/skillcdn/skillcdn/commit/23c0905e9dff138a3fa29210bb05a8e24a142210) Thanks [@samo-mozzi](https://github.com/samo-mozzi)! - The front page's first screen comes in in beats: the planets first, together in the middle of the screen, then parting to either side to their places; where they were, the promise comes out of nothing a line at a time; then the promise and its planets go up to their places as the scene of the AI employees comes up from under the screen, playing as it comes. Under reduced motion the first screen stands as before, and the scene waits for nothing.

- [`54f7d86`](https://github.com/skillcdn/skillcdn/commit/54f7d86efa791f62e3936825dc589c042852f466) Thanks [@samo-mozzi](https://github.com/samo-mozzi)! - Each step on the front page shows the face it has on the start page, a sentence sent in an AI app, a card of the board, the planet hired first and three planets for a team, so that the two pages read as one way through.

- [`ee4f1a3`](https://github.com/skillcdn/skillcdn/commit/ee4f1a3e46050e3024ef57a82680390c72cabdcf) Thanks [@samo-mozzi](https://github.com/samo-mozzi)! - The start page now looks like the front page it is reached from. Its question ends in the accent, as the front page's title does, with two of the scene's planets adrift beside it; the search for other jobs sits under the first step's list instead of between two steps; and the page ends as the front page does, with the brand's symbol over the last line and the ways on, centred. A way to start in the row at the top shows the pointer on it by its face rising and its name lit, with no box behind it.

- [`e32af69`](https://github.com/skillcdn/skillcdn/commit/e32af691397958a3c83348530fc73a3702ee21b1) Thanks [@samo-mozzi](https://github.com/samo-mozzi)! - The front page's steps are named as the start page names them: "Hire your first AI employee" and "Grow into your team's console" in place of "Hire an AI employee" and "Grow into a team", so that following "See what each step takes" lands on the same four names.
- Updated dependencies [[`40e2238`](https://github.com/skillcdn/skillcdn/commit/40e22386041fc93dc1b696ebeed3ce71d5f25529), [`bbd8540`](https://github.com/skillcdn/skillcdn/commit/bbd8540c97701e3a009d780afbd5170f007760e9), [`b812c5c`](https://github.com/skillcdn/skillcdn/commit/b812c5c5265dc967cc46b1e2d928fdf07ec4745b), [`0b6cc77`](https://github.com/skillcdn/skillcdn/commit/0b6cc77aa6fbaa14ae31daaaa0ce49846fb97262), [`a3dcdff`](https://github.com/skillcdn/skillcdn/commit/a3dcdffc6b3237032eb4e9d376be101a4049dde5), [`784b6fc`](https://github.com/skillcdn/skillcdn/commit/784b6fc43cb185cd4ca0182568ebfe57dead2883), [`aabd402`](https://github.com/skillcdn/skillcdn/commit/aabd40209517bd29b86743552ed3abf7af66e177)]:
  - @skillcdn/core@0.6.4
  - @skillcdn/client@0.6.4
  - @skillcdn/brand@0.6.4

## 0.6.3

### Patch Changes

- [`a25ff86`](https://github.com/skillcdn/skillcdn/commit/a25ff86ae1f40cca6ef856f54f0c2652434c3921) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The front page has a section of its own for agent accounts, first after the first screen: a scene in which agents are made, told something in a messenger, work side by side on the console's board, ask a person and report, and do the next job with what they learned. `LANDING_SECTIONS` takes `agents` beside the names it took; a deployment that names its sections shows it once it names it, and one that names none shows it.

- [`67365c3`](https://github.com/skillcdn/skillcdn/commit/67365c3170e914607f37b657112e2757bcf8aba2) Thanks [@samo-mozzi](https://github.com/samo-mozzi)! - The cards at work on the front page's board show the face of the agent working them, its planet on a graphite tile as the console shows an agent account among a task's workers, in place of the letters "AI".

- [`d5d4e5d`](https://github.com/skillcdn/skillcdn/commit/d5d4e5d06dd3d7a936e567f49ba63e56031410a5) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A card at work on the front page's board shows the face of the agent of its trade, the faces the scene of the first screen hires them with, where a face went by the card's number.

- [`7818e48`](https://github.com/skillcdn/skillcdn/commit/7818e4878ca5ff7c571c09f9d0a349be4d4a516a) Thanks [@samo-mozzi](https://github.com/samo-mozzi)! - The front page's first screen now says what the agent scene under it shows: "Hire an AI. It gets smarter as it works." The scene no longer repeats that head of its own, and the mark before the line above the title is gone.

- [`03b8fb8`](https://github.com/skillcdn/skillcdn/commit/03b8fb8ad01d14c3722fcdcff98114b73cb6d9ca) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A new page, `/start`, says how to begin (ADR-0129). The first screen of the front page is the promise and one line of what an AI employee does, with nothing to press and the scene of the AI employees right under it (ADR-0130). The search box now stands in the packs section, which comes before the steps: `LANDING_SECTIONS` lists `packs` before `steps`. The start page shows the ways to start at a glance, from trying a skill to a team's console, then each with what to have ready, what to connect, the one sentence to tell an AI, to copy, and what the AI does then. The header links it first, and the console's bar, the steps and the last call of the front page lead there. An installation that builds the pages gets the page with them, and it shows the ways that need the console only where the installation's front page shows the console or the agents.

- [`775c80b`](https://github.com/skillcdn/skillcdn/commit/775c80b2f44ff87af02ea7bb1e46235481f83e5b) Thanks [@samo-mozzi](https://github.com/samo-mozzi)! - A few of the agents' planets float about the front page, in the room beside the words: each with a light of its own tone, drifting at a pace of its own, two with a moon on an orbit, and a few stars between them. On a phone only those in the corners stay, and under reduced motion they hold still. The planets' shapes are drawn once for the whole page rather than inside the agent scene.

- [`baf08b3`](https://github.com/skillcdn/skillcdn/commit/baf08b33763de53c80b81417434aa0e60f4d7dda) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The planets adrift on the front page no longer keep the main thread at work on a page at rest: their rise and tilt and their moons' turn are animated on elements the browser moves by itself, where they were recalculated on every frame.

- [`ac1a0d3`](https://github.com/skillcdn/skillcdn/commit/ac1a0d36b2a99abc8f0b8fb810f97a4a506c4ed1) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The social-preview images of the pages show the words of the first screen beside the three AI employees of its scene, each with its name, its trade and what it is doing, in place of a result of the showcase.
- Updated dependencies [[`ca96360`](https://github.com/skillcdn/skillcdn/commit/ca963600cf2d944758dedcac9daa950282301588), [`a25ff86`](https://github.com/skillcdn/skillcdn/commit/a25ff86ae1f40cca6ef856f54f0c2652434c3921), [`03b8fb8`](https://github.com/skillcdn/skillcdn/commit/03b8fb8ad01d14c3722fcdcff98114b73cb6d9ca), [`1bf5fd3`](https://github.com/skillcdn/skillcdn/commit/1bf5fd3f4bc49cec2bdd1817430d56503d6d2a3c)]:
  - @skillcdn/core@0.6.3
  - @skillcdn/brand@0.6.3
  - @skillcdn/client@0.6.3

## 0.6.2

### Patch Changes

- Updated dependencies [[`3ed5002`](https://github.com/skillcdn/skillcdn/commit/3ed5002a5cef7b0c77f0ec140f0e76c496a9a1f7), [`a522479`](https://github.com/skillcdn/skillcdn/commit/a5224798ab49897a3bd57efce5df7a665d2bca69)]:
  - @skillcdn/core@0.6.2
  - @skillcdn/brand@0.6.2
  - @skillcdn/client@0.6.2

## 0.6.1

### Patch Changes

- Updated dependencies [[`08ee032`](https://github.com/skillcdn/skillcdn/commit/08ee032f7475c37c041904c12006990b3f469912), [`c752fe1`](https://github.com/skillcdn/skillcdn/commit/c752fe113d1c46095506fb44b9857bed8d517c5f)]:
  - @skillcdn/core@0.6.1
  - @skillcdn/brand@0.6.1
  - @skillcdn/client@0.6.1

## 0.6.0

### Patch Changes

- Updated dependencies [[`67e9d7d`](https://github.com/skillcdn/skillcdn/commit/67e9d7dadd0a58d9f28657f5f79ada1cccb3fda8), [`669e216`](https://github.com/skillcdn/skillcdn/commit/669e2167f754a1fa53cdde037e906dba71e10213), [`9cce1dd`](https://github.com/skillcdn/skillcdn/commit/9cce1dd5af2481a23cbe8239f007c8ed63fb2381), [`59a1ecd`](https://github.com/skillcdn/skillcdn/commit/59a1ecd5affa553f5e63ef3ea591d4a734c015a8), [`7e803b6`](https://github.com/skillcdn/skillcdn/commit/7e803b60a76015f93d809bf8a2b5362bae94593d)]:
  - @skillcdn/core@0.6.0
  - @skillcdn/brand@0.6.0
  - @skillcdn/client@0.6.0

## 0.5.3

### Patch Changes

- [`ba20e73`](https://github.com/skillcdn/skillcdn/commit/ba20e732cb9b208fae65fe519b2d397a4839b496) Thanks [@samo-lucid](https://github.com/samo-lucid)! - `skillcdn use` says whether the `.skillcdn.json` it wrote is committed, before anything commits it: it is, so that every clone reads the same pack, unless the repository is public and the file names a deployment of your own or a private pack, which the organization keeps to itself; such a file goes in `.gitignore`, and each clone runs `skillcdn use` once. The command's help, its README and the guide on using skills say the same.

- [`d108017`](https://github.com/skillcdn/skillcdn/commit/d1080173e8b399f27493226247bb649478b5074b) Thanks [@dependabot[bot]](https://github.com/dependabot%5Bbot%5D)! - Asks for `@vitejs/plugin-react` 6.3.0 at least as its peer: the release the pages are built and tested with. An installation that holds an older 6 updates it together with the package. Nothing changes in the pages or in how `skillcdn-web build` is used.

- [`cf48c31`](https://github.com/skillcdn/skillcdn/commit/cf48c31228ec62e3e82453ec3a0c6790fae9d03e) Thanks [@dependabot[bot]](https://github.com/dependabot%5Bbot%5D)! - Asks for `vite` 8.3.8 at least as its peer: the release the pages are built and tested with. An installation that holds an older Vite 8 updates it together with the package. Nothing changes in the pages or in how `skillcdn-web build` is used.
- Updated dependencies [[`a042163`](https://github.com/skillcdn/skillcdn/commit/a04216367ec8390a6ebbddf3a55b6a7c29b45f09), [`f86a5db`](https://github.com/skillcdn/skillcdn/commit/f86a5db7a720cdb458dd69bf160e414c934c6094), [`616989e`](https://github.com/skillcdn/skillcdn/commit/616989ea3b6793001ad841ee35a0207ad967c434)]:
  - @skillcdn/core@0.5.3
  - @skillcdn/brand@0.5.3
  - @skillcdn/client@0.5.3

## 0.5.2

### Patch Changes

- [`ee03669`](https://github.com/skillcdn/skillcdn/commit/ee03669b162727e7eac7e389cb12a99a12588b7c) Thanks [@samo-lucid](https://github.com/samo-lucid)! - `skillcdn use` prints a sentence for the checkout's agreement that has an agent run `skillcdn status` before its first step, and names `AGENTS.md` first, or `CLAUDE.md` where that is the file the agents read; the connection guide of the pages says the same. A checkout that carries the earlier sentence keeps working: copy the new one into it to have its agents look at what the checkout reads before they begin.
- Updated dependencies [[`c7b1640`](https://github.com/skillcdn/skillcdn/commit/c7b1640441bfdcacd1ccf795466be3b382353e02), [`f5cf4dd`](https://github.com/skillcdn/skillcdn/commit/f5cf4dde7d45f200b9a531d2313cd4e8ce324145)]:
  - @skillcdn/core@0.5.2
  - @skillcdn/brand@0.5.2
  - @skillcdn/client@0.5.2

## 0.5.1

### Patch Changes

- [`ed9b114`](https://github.com/skillcdn/skillcdn/commit/ed9b114346b27a1ff9de5d3780125ef59fba5992) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The web UI of a deployment is a package now (ADR-0101): the pages with the command that builds them, so that an installation adds screens of its own (ADR-0099) from a version rather than a checkout of the repository. `npm install @skillcdn/web vite @vitejs/plugin-react`, a configuration that names the pages (`defineSite` from this package), then `skillcdn-web build --config site.config.tsx --out web` makes the directory the server serves from `WEB_ROOT`; `skillcdn-web dev` serves the pages while they are written, against fixtures or a deployment. The package carries the documentation of its release, which the pages publish under `/docs`, the license, the trademark policy and the notices. Take the version of the image the deployment runs.
- Updated dependencies [[`cb9208d`](https://github.com/skillcdn/skillcdn/commit/cb9208de60152cb0ab8f96e5a0a9675a30133ba4), [`b6972a1`](https://github.com/skillcdn/skillcdn/commit/b6972a12b34eb829f0a1a3305fd428a40639c390), [`4416e43`](https://github.com/skillcdn/skillcdn/commit/4416e43a3a184aa5ced2bbe657198faf054dc9ae), [`6b050be`](https://github.com/skillcdn/skillcdn/commit/6b050bef6e52bdb454f949a8eaf31bdd07706536), [`1475fc3`](https://github.com/skillcdn/skillcdn/commit/1475fc3f296daec0b2cae0140fa1b911df1e3f54), [`6010c2f`](https://github.com/skillcdn/skillcdn/commit/6010c2f50a9f2bf53a0b0dc37b4e2dbad1db0a45), [`75bfccf`](https://github.com/skillcdn/skillcdn/commit/75bfccf4c6c2218bac98a561dfb0b825be47e70b)]:
  - @skillcdn/core@0.5.1
  - @skillcdn/brand@0.5.1
  - @skillcdn/client@0.5.1
