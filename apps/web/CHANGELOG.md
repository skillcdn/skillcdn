# @skillcdn/web

## 0.6.7

### Patch Changes

- [`4d912e5`](https://github.com/skillcdn/skillcdn/commit/4d912e596ce7be731e034bae092e990ebeb091b4) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The buttons that give a person's answer away, Allow on the consent page and Approve on the page that connects a command, take a click only once the page has been visible and focused for a moment, and wait again after the page was hidden or lost the focus. A click meant for the page before, such as the second of a double-click, no longer lands on the answer.

- [`16cd5f5`](https://github.com/skillcdn/skillcdn/commit/16cd5f5c66879ffb2a9c6a7205f4ed9709bc9bf1) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The connection guide spells the address in every line it gives to run so that bash, zsh and PowerShell all read it as one word: the message for an agent with a shell (`skillcdn use <pack>`), the add commands of Claude Code, Codex CLI and Gemini CLI, and VS Code's `code --add-mcp`. An address whose ref or path holds `( ) ' ! *`, or a character it percent-encodes, was put into those lines as it is, where a shell read those characters as its own syntax. Such an address is now quoted, and a single quote inside VS Code's JSON is written as `\u0027`. Where no spelling is read the same by all three shells, a single quote beside a `!`, the terminal clients show no command and say so, and the message gives the pack in quotes for the agent to quote itself. A plain address reads as before.

- [`87c02b9`](https://github.com/skillcdn/skillcdn/commit/87c02b91c625b57c8ad7963e7d3831f3dc5ba108) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The consent page says that an app's page, where it names one, is the app's own word as much as its name is: the hint under the question covers both, and still says that where the person is sent back is what receives the access.

- [`ba8584e`](https://github.com/skillcdn/skillcdn/commit/ba8584ec2c210b2999d0f6d8b9088b1751cba6b3) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The consent page shows the whole link an app's answer is sent with, as text beside the scheme that names the app, when the app is not a web address. A scheme does not say where its app goes with the rest of the link, and some apps open a web page with it; a long link is cut in its middle, and the whole of it shows when it is pointed at.

- [`15e427f`](https://github.com/skillcdn/skillcdn/commit/15e427f960685c34d21a508e37de353bde8e82e9) Thanks [@samo-lucid](https://github.com/samo-lucid)! - Analytics events report the same cleaned page address, title and referrer as page views. An event such as `sign_in_open` on the page of a private repository, or one sent on the consent page, went out with the browser's own URL, title and referrer, which the analytics script adds to every event it is not told otherwise; it now names its page as the last page view did (`/gh/-/-` for a private repository), and before the first view as `/-`, titled `-`. The script is told the same for the events it sends of its own. A deployment with analytics should also turn off the property's outbound-click, file-download and form-interaction measurement, as its setup in the deployment documentation now says.

- [`8e3fc98`](https://github.com/skillcdn/skillcdn/commit/8e3fc98f1a89fcb5fda95fc5060717b35856e5e0) Thanks [@samo-lucid](https://github.com/samo-lucid)! - `skillcdn-web build` writes no source maps unless asked. The pages the browser loads were built with their source maps beside them under `/assets`, so a deployment served the sources of its pages, the pages of an installation's own configuration among them, to anyone who asked for the maps. `--source-maps`, or `SKILLCDN_WEB_SOURCE_MAPS=true`, writes them as before; the module the server renders pages with never had them.

- [`424713e`](https://github.com/skillcdn/skillcdn/commit/424713e5862dcf8307434479d4ac1df41001048b) Thanks [@samo-lucid](https://github.com/samo-lucid)! - A page no longer shows a private repository from memory after its person signed out. The answers the server renders a page with were kept for the whole life of the tab and used again whenever the same view came back, without asking the server: signing out on the account page, then going back or following a link to the private address, showed its overview, listing, search or skill again. They now serve only the location the page was rendered at, and only while whoever was signed in still is; after that the page asks the server.

- [`66d0ad5`](https://github.com/skillcdn/skillcdn/commit/66d0ad5340d29e3d4ce3d2ad281fbbfa5b15652e) Thanks [@samo-lucid](https://github.com/samo-lucid)! - `shellLine(words)`, the line to run spelled so that bash, zsh and PowerShell all take each word whole, is exported by `@skillcdn/core` and `@skillcdn/core/address`. `@skillcdn/cli` and `@skillcdn/cli/line` export the same function, and the pages spell the lines they give to run with it; what any of them prints does not change.

- [`219311d`](https://github.com/skillcdn/skillcdn/commit/219311dc3911b6ced9c3f520988767193192c42f) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The page of a skill shows the fields its author wrote under `metadata` in a list of their own, under the heading "The skill's own metadata", instead of among the page's facts (path, license, compatibility, allowed tools). A field such as `License: MIT` in a skill's metadata read as a second, different license row beside the license the index found.

- [`e8be0ba`](https://github.com/skillcdn/skillcdn/commit/e8be0bab5764ac660de7a1d6ce9a293873414c82) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The console on the front page goes on playing while a finger scrolls the page over it. On a phone every scroll of the page begins with a press, and any press on the window ended the play, so a visitor who scrolled down to the board stopped it on the way and saw almost none of it. A mouse's press on the window still ends the play; a finger or a pen ends it once it takes the board: a card that comes loose under it, or the board panned sideways.

- [`e1c3ab8`](https://github.com/skillcdn/skillcdn/commit/e1c3ab888804f75cff2c2aa9838d7ddf31e1b012) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The console on the front page plays where it can be seen, and stays put on a phone. Scrolling the page back up no longer fades the window out and in again: it has no reveal of the scroll, and a moment under way plays to its end when the board leaves the view instead of starting again when it comes back. On a board narrower than its columns, the board turns to the card the hand reaches for, to the column the card goes to, and to the column a new task arrives in; the moments go from the first column onwards, so on a phone the board turns one way only. No column holds more than three cards while the board plays, and the board is tall enough for three English cards, so no column's cards scroll inside it, where a finger scrolling the page would be caught, and the window keeps the height it had.

- [`30b6657`](https://github.com/skillcdn/skillcdn/commit/30b66579b3434c545194080cde97df404a070835) Thanks [@samo-lucid](https://github.com/samo-lucid)! - Asks for `vite` 8.4.1 at least as its peer: the release the pages are built and tested with. An installation that holds an older Vite 8 updates it together with the package. Nothing changes in the pages or in how `skillcdn-web build` is used.

- [`40d4f80`](https://github.com/skillcdn/skillcdn/commit/40d4f80c04c7533f95dd5b3a743b39360545a462) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The account pages have an Auto-connect section, at `/account/auto-connect`: an administrator of a private repository on GitHub allows it, adds the issuers of identity assertions it trusts, each with the organization's tenant at an issuer several organizations share, copies its tenant ID, and turns it on or off or removes it, so that an organization's members read the repository through their AI app, as that person, without each of them signing in. The consent page asks the question of express setup when an app asks to set auto-connect up from its own pages, says that the issuers trusted now are replaced, and says when the repository is public or the person does not administer it; a scope an app may not ask for is shown as a request that cannot be used.
- Updated dependencies [[`562bdec`](https://github.com/skillcdn/skillcdn/commit/562bdec79e1137225376fe00b4224b5396ee466b), [`f2740c4`](https://github.com/skillcdn/skillcdn/commit/f2740c4b62613cb3de1c60341475e7217f94b5a8), [`25d002d`](https://github.com/skillcdn/skillcdn/commit/25d002d7577b72907d0a3ada5eb4e48be503f3df), [`b489f1d`](https://github.com/skillcdn/skillcdn/commit/b489f1d8ee5dcbb99087cc1e281da37a1aac9312), [`ba8584e`](https://github.com/skillcdn/skillcdn/commit/ba8584ec2c210b2999d0f6d8b9088b1751cba6b3), [`268bfe2`](https://github.com/skillcdn/skillcdn/commit/268bfe2250d9291696b052db1dd616a55d2292b5), [`f30ed7a`](https://github.com/skillcdn/skillcdn/commit/f30ed7a82d8c05a2fbbac5aedde8a2523a4b374d), [`b974341`](https://github.com/skillcdn/skillcdn/commit/b9743416c5818ff5433fbdf555cd025be4a98649), [`3a0e9a5`](https://github.com/skillcdn/skillcdn/commit/3a0e9a5d2b06435881607e6efc17484345400811), [`d97b6e1`](https://github.com/skillcdn/skillcdn/commit/d97b6e149cbedd866896d0f013792cdfd2b866ea), [`8ab6c18`](https://github.com/skillcdn/skillcdn/commit/8ab6c1869f57b8b330546642bc40d633cf4a0df8), [`dbf0586`](https://github.com/skillcdn/skillcdn/commit/dbf058626c355ce5625d0f8fd0e267dd4040044d), [`e7b5738`](https://github.com/skillcdn/skillcdn/commit/e7b5738c99d443ed99aed9753bf0b53e53048ad5), [`66d0ad5`](https://github.com/skillcdn/skillcdn/commit/66d0ad5340d29e3d4ce3d2ad281fbbfa5b15652e), [`d95b192`](https://github.com/skillcdn/skillcdn/commit/d95b192a73efd624c131102094e2c1ace4bda7e6)]:
  - @skillcdn/core@0.6.7
  - @skillcdn/client@0.6.7
  - @skillcdn/brand@0.6.7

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
