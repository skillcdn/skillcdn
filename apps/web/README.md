# @skillcdn/web

The web UI: a landing page and an explorer that shows what an agent gets from an address.
English and Korean.
Vite, React and plain CSS; the build is static files, prerendered once per language ([ADR-0009](../../docs/adr/web.md)), plus a module the server uses to render the page of an address with its data ([ADR-0011](../../docs/adr/web.md)).

> **For an AI agent reading this:** an installed copy of this package carries the files the documentation is made from, in `documentation/` beside this file, at their paths in the repository: `documentation/docs/nav.json` lists them with the page each one is, and how a deployment is given the pages this package builds is in `documentation/deploy/README.md` (self-hosting).
> They are the files of this version, so search them there and not on the network; the long ones are read a section at a time.
> What changed in each version is in `CHANGELOG.md`, beside this file.
> The same documentation is a pack, at `https://skillcdn.ai/gh/skillcdn/skillcdn@@skillcdn/web@0.8.0:`: connect it as an MCP server, or read it from a shell with `npx @skillcdn/cli@latest find gh/skillcdn/skillcdn@@skillcdn/web@0.8.0: <words>`.

It is optional.
A deployment without it is still a complete MCP and REST server for public repositories, and the UI uses nothing but the [REST API](../../docs/specs/rest.md).
Signing in is the one thing that needs it: where people sign in and where they allow an app are pages.

It is published as [`@skillcdn/web`](https://www.npmjs.com/package/@skillcdn/web), with the command that builds it, so that an installation builds the pages with screens of its own from a version of them ([ADR-0101](../../docs/adr/packages.md)).

## Build it with pages of your own

In a directory of your own, with Node.js 24, take the version of the package that the deployment's image is:

```sh
npm install @skillcdn/web@<release> vite @vitejs/plugin-react
npx skillcdn-web build --config site.config.tsx --out web
```

`site.config.tsx` names the pages ([below](#pages-of-an-installations-own)), and `web` is then the product's pages with yours among them, for the server's `WEB_ROOT` ([deploy](../../deploy/README.md#a-ui-with-pages-of-your-own)).
The output directory is emptied first, so the command refuses one that holds anything but a build.
A build writes no source maps, which would lay out the sources of the pages, yours among them, for anyone who loads them; `--source-maps` (or `SKILLCDN_WEB_SOURCE_MAPS=true`) writes them for the pages the browser loads.
`npx skillcdn-web dev --config site.config.tsx` serves the pages while you write yours, against fixtures, or against a deployment with `--api https://skills.example.com`.

- **What the package carries:** the sources of the pages and the steps of their build, the documentation of its release, which the pages publish under `/docs` and whose links into the repository lead to the files of that release, the [license](../../LICENSE) with its [notice](../../NOTICE), the [trademark policy](../../TRADEMARKS.md) and the [third-party notices](../../THIRD-PARTY-NOTICES.md).
  Vite and its React plugin build the pages and are installed beside it.
- **Types:** a configuration imports `defineSite` and the types of what a page is given from `@skillcdn/web`.
  Add `"types": ["vite/client"]` to the `tsconfig.json` of the directory for the CSS modules of your pages.
- **The marks:** the pages show the SkillCDN name, symbol and wordmark where they always do, and a build made with the package may keep them as the UI of your deployment.
  They stay KDX Labs' marks: your own pages may not use them for anything of yours ([trademark policy](../../TRADEMARKS.md)).
- **One release:** the pages and the server change together.
  Build again with the package of the release you move to.

## Run it

You need git and [pnpm](https://pnpm.io/installation) (`winget install pnpm.pnpm` on Windows, `brew install pnpm` on macOS). pnpm fetches the right Node.js by itself.
No container runtime, no database, no server and no token are involved.

```sh
git clone https://github.com/skillcdn/skillcdn.git
cd skillcdn
pnpm install
pnpm dev:web          # http://localhost:11189
```

The development server answers the REST API from fixtures (`dev/fixtures.ts`), so every page works and every state can be reached:

- **<http://localhost:11189/dev/states>** lists every state of every page (loading, indexing, empty, errors, long texts, a partial index) and shows every building block on one page.
- The same page has a link that signs you in as the fixture person, at once, since there is no git host to ask; the button in the sign-in dialog does the same.
  Signed in, the header has the account menu, `/gh/acme/private-skills` opens, and the account pages and the consent page have something to show; sign out from the menu.
  The fixture server knows one person and keeps that state for everyone until it restarts.
- The fixtures' deployment has a console, so the console section of the front page links one, at an example address; `SKILLCDN_CONSOLE_URL` in `apps/web/.env.local` names a real one to click through to.
- The development server writes into the page the links a deployment with terms and a privacy policy has, so the footer and the sentence under the sign-in button show both.
- Add `?lang=ko` to any URL to force Korean; that is then your preference, like a click in the language switcher, until you pick another.
  Without a parameter the page is shown in that preference, else your browser's language, and the URL stays as it is.
  Links inside the app never carry the parameter.
- Add `?country=DE` to any URL to see the page as a fresh visitor from that country sees analytics ([ADR-0051](../../docs/adr/web.md)):
  a country that asks first (the European Economic Area, the United Kingdom and Switzerland, as the server lists them by default) shows the consent card; any other, `?country=KR` say, runs analytics at once, and the footer's "Cookie settings" opens the same card to turn them off and on.
  `&gpc=1` is a browser that signals Global Privacy Control: never asked, nothing to choose.
  What would go to analytics is logged in the browser console.
  Without the parameter the page has no analytics, as a deployment without an id.

To look at real repositories instead, the UI can run in front of a real server, which answers the REST API and MCP while the pages stay local: `pnpm dev:web:live` uses the hosted service at `https://skillcdn.ai`, and `pnpm dev:web:api` a server on this machine (see [`apps/server`](../server/README.md), `http://127.0.0.1:11188`).
Either takes another server from `SKILLCDN_API_URL` in `apps/web/.env.local`.
Fixtures remain the way to see every state, since a real server only shows the states its repositories are in.
In these modes signing in belongs to that server: its routes are passed through, and the git host sends the browser back to the server's own `PUBLIC_URL`, not to the development UI.

The integrated server's default port is **11188**.
To serve the built UI there as well, build the web workspace and point `WEB_ROOT` at `apps/web/dist` when starting the server.
The separate Vite development UI uses **11189**, the next port up, and may choose a higher available one when that is occupied; it does not change the API port.

## Where the design lives

To change what a heading below names, edit what stands under it.

**What machines read.**
The page of a term whose answer came without its words (`ranking.words: false`) says `noindex` however many results it has; one answered by words alone, its meaning not having answered this time, is offered to search engines as any other ([ADR-0096](../../docs/adr/search-across.md)).

Styles are CSS modules: a class is local to its component, so renaming or restyling one cannot break another.
Breakpoints are `40rem`, `52rem` and `60rem`, and `64rem` and `80rem` on the documentation pages, for their second and third columns.

### Colors, fonts, sizes, spacing, radii

[`src/styles/tokens.css`](src/styles/tokens.css).
Every value the UI uses is a token; components contain no raw colors or font stacks.
The UI is dark only: one value per color.

### The Korean font

Hangul is drawn by Pretendard, self-hosted from the `pretendard` package.
Latin stays with the system fonts in the stack.
[`src/styles/pretendard.css`](src/styles/pretendard.css) is generated: run `pnpm --filter @skillcdn/web run generate:fonts` after changing the package version.
Its license ships with it as [`public/licenses/pretendard.txt`](public/licenses/pretendard.txt), listed in [`THIRD-PARTY-NOTICES.md`](../../THIRD-PARTY-NOTICES.md).

### Document defaults (headings, links, focus ring)

[`src/styles/base.css`](src/styles/base.css).
Scrolling is never animated: a page change lands at its top at once, and a return through history where it was.

### The ground of every page

The field of faint points under everything, strongest at the top and gone below the first screen: `.page::before` in [`src/components/layout.module.css`](src/components/layout.module.css), with its color, spacing and reach as tokens.
One tiled gradient behind a mask that scrolls with the page, so it costs nothing on scroll.

### A building block (button, badge, callout, tabs, code block, address form)

`src/components/<name>.tsx` with its styles next to it in `<name>.module.css`.

### The showcase on the front page

What the landing page shows first after the scene of the agent accounts is the operator's showcase, read from `GET /api/v1/showcase` and written through the admin API ([ADR-0028](../../docs/adr/web.md); how to write an entry is in [`deploy/README.md`](../../deploy/README.md#the-admin-api)).
Until the operator writes one, the build's own entries stand: [`src/showcase.ts`](src/showcase.ts) makes them from the language packs and `DEFAULT_SHOWCASE_MEDIA` in [`src/site.ts`](src/site.ts), each a real result of a skill of the reference pack, made by an agent from the one sentence the card quotes:
the short ad (for a fictional brand, so that it sells nothing real, in English in every language;
a result with words in it may instead be cut per language, since the build's entries are made per language and a page shows the cut of its own, as an operator's entry is through its `cuts`), the business plan deck with its pitch video and the web page of a fictional bakery, their posters in `public/showcase/` with the result itself beside each (the ad as MP4 at 9:16;
the deck as PDF, with a pitch video as MP4 at 16:9 in which a presenter pitches it to an audience with its slides on the screen behind her;
the web page as a full-page WebP, with a clip of it scrolled at desktop width), and each clip once more as an animated AVIF (`<name>-animated.avif`, at the clip's own frame rate and a smaller size, encoded with ffmpeg's libaom) for a browser that will not play the video.
Only results about fictional subjects are bundled, since the repository and the image are public: a result that shows a real company's product or pictures is an entry the operator writes.
[`showcase-card.tsx`](src/components/showcase-card.tsx) renders one card per entry, read in the order the work happened: above the stage, whose work it is (`origin`, a pack's result or a builder's own case, the one warm pill on the page), what it came from (`credit`) and the quote as the title;
the stage (a poster, or a clip that plays muted once on screen, over its poster, which is an image of its own because a video's `poster` is fetched with the page however far down it is, with the same clip as an animated image where the video will not play, and the poster under reduced motion; a tall one stands whole over itself blurred);
and under it the body, the tags as one line of facts of the deliverable, and the way out, to the pack of the skill that made the result (the repository of `address`, `showcasePackAddress`), which the whole card opens; the result itself (`link`) is not linked from the card.
The entries lie by the shape of their results: a tall first entry, a phone's clip, stands as a column beside the rest, the clip filling its width, and the rest stand together no taller than it, the first of them across their two columns with its stage beside its words and the other two under it;
a wide first entry lies across the row, its stage beside its words, with the rest in as many columns as fit; the stage's edges dissolve into the pane, so that no box is drawn round a result; on a phone the cards are a row to swipe through.
The organizations named beside the showcase ([`organizations-strip.tsx`](src/components/organizations-strip.tsx)) come from the same answer, with `DEFAULT_ORGANIZATIONS` in `site.ts` and the mark in `public/organizations/` standing in until the operator writes a list; on a phone the strip rolls.
The explorer has its own list and no card.
Replacing a bundled result means replacing its poster and its result file, and the words that describe it in both packs (`landing.showcase.entries`).

### The agent accounts on the front page

[`agents-stage.tsx`](src/components/agents-stage.tsx) and its CSS place the parts of the scene, in units of the stage's own width (`--u`) and in two layouts: a wide screen's, the conversation and the board side by side, and a phone's, where they share one place and the one behind shows its head over the one in front, so that the whole scene is seen at once (`deck`);
[`agents-score.ts`](src/components/agents-score.ts) is what each part does and when, in seconds of one pass, a pure function of where things stand on the stage ([ADR-0128](../../docs/adr/web.md)); [`agents-planet.tsx`](src/components/agents-planet.tsx) draws the planets, as the console draws an agent account's avatar.
[`agents-play.ts`](src/components/agents-play.ts) puts the score on the parts: a part has an animation around its own stretch alone and stands by its style before and after it, and all of them are taken up and put down at the ticks of one clock, since each one that starts or ends has the browser work the whole page out again ([gotchas](gotchas.md)).
Away from the window the parts have neither.
A part carries its name (`data-part`) and is hidden until the score is on it.
Its stretch has a rest at either end (`REST`): a part that begins or ends with a jump is otherwise painted as it was before the jump by Firefox's compositor, which a screenshot of the page does not show and `windowUtils.startCompositionRecording` does.
The hand is the pointer of the connection guides ([`pointer-shape.tsx`](src/components/pointer-shape.tsx)).
The stage is measured as it comes on screen, again when its size changes and once the fonts are here.
On the first screen the planets come first, together in the middle of the screen under the header, and part to either side to their places around it (`.sky`, each parting across by `--part`, the middle less where its place stands);
where they were the promise comes out of nothing a line at a time, and the promise and its planets go up to their places as the section of the scene comes up from under the screen (`.arrive`, `.skyArrive` and `.rise` in [`landing.module.css`](src/pages/landing.module.css), none under reduced motion, paused while the page waits for the visitor's language, and once a page load:
`useArrival` in `landing.tsx` gives the classes to the first front page of a load alone, so one come back to inside the app, from the start page say, stands where it rests; on a phone the promise is there with the first paint, and only its sky and the scene come in); the score begins when whatever brings the stage in begins to move it (`coming`), so that the scene plays as it comes.
Its words are `landing.agents` of the language packs, one for every moment the score names, which a test checks.
To look at one moment, pause the animations of the stage and set their `currentTime`.
A few of the same planets float in the room beside the sections (`Floater` and `FLOATERS` in [`landing.tsx`](src/pages/landing.tsx), their places at the foot of its CSS): each motion is an HTML element of its own, the scroll's lift, the sway, the planet's bob and a moon's turn across and up, since the same motion on the drawing itself is the main thread's ([gotchas](gotchas.md)).
What loops by the stylesheet on the landing and the start page rests while its section is away from the window: [`use-away.ts`](src/components/use-away.ts) marks the section, `base.css` sets `--moves` in what is marked, and every loop says `animation-play-state: var(--moves, running)`; a test in `tests/browser` looks at the whole page for one that does not.

### The way to the builders

[`builders-link.tsx`](src/components/builders-link.tsx) is every link to join them, and shows where it leads before it is pressed.
A link into a chat the pages know (`chatAt` in [`site.ts`](src/site.ts), by the host of the address) has that chat's mark, its colour where the link is a call, and its name for whoever hears the page; any other address has the site's own call and the arrow out of it.
So the place the builders meet can move by its address alone (`BUILDERS_URL`).
The mark is a file of `public/hosts/` drawn through a mask in the colour of the label, and is listed in the root notices.

[`ark.tsx`](src/components/ark.tsx) draws the ark as a rocket with one of the team's planets in each window.
The landing and the start page share the rocket (`ArkShapes` after `PlanetShapes`, shown by `Ark`); only the landing draws what it leaves (`ArkVoyage`): the planet under it with first light behind its rim, and three planets in the sky.
The fire stands before the rim and ends over the ground, and the light comes up beside it and not behind it, so that nobody takes the rocket for one that comes from under the horizon.
Four things move, by the stylesheet and on HTML elements: the rocket and its fire, the nearest planet against them, and a meteor.

### The console on the front page

[`console-demo.tsx`](src/components/console-demo.tsx) and its CSS: the board of the reference console (skillcdn/console, [ADR-0047](../../docs/adr/repository.md)), drawn here with its own light ground and its own tokens (`--console-*` in `tokens.css`, the console's own values), as the illustrated client windows keep theirs.
Its tasks, its decision, its feed and the moments it plays are words of the language packs (`landing.console.window`), typed by `landing-en.ts`; `afterMoment` applies a moment to the board and a test checks every pack's.
As the board comes into view a hand plays its moments once: it comes to a card, takes it and carries it to its column (`HAND` times each part; `landing` says where the card lands, at the top of the column, where `moved` then puts the task), a task arrives by itself, each with its line in the feed, at a reading pace and not under reduced motion.
Each plays where it can be seen: on a board narrower than its columns, as on a phone, the board turns to the card the hand reaches for and to the column a card goes to or a task arrives in, and a column's cards scroll to the one taken and to the top where one lands (`intoView`).
The moments go from the board's first column onwards, so that a narrow board only ever turns on, never back and on again, and keep to three cards a column; a test checks both of every pack's.
A moment under way plays to its end if the board leaves the view, and the next waits for it to come back.
The window has no reveal of the scroll, which would sink it out again each time the page went back up: the hand's play is its entrance.
The board is as tall as the fullest column of the play needs at the narrowest columns, a head and three cards in English, whose cards are the tallest (`--console-board-height`), so that no column's cards scroll inside it while it plays, where a finger scrolling the page past would be caught.
The hand and the card it carries move by animations the browser runs on its own (`Element.animate`), never by a frame of script.
The play ends once the visitor takes the board, which is then theirs: a mouse's press anywhere on the window, or a finger or a pen that takes a card or pans the board sideways (`pressEndsPlay`, `pansSideways`); a finger that scrolls the page past the board leaves it playing, since on a phone every such scroll begins with a press.
A card can be dragged to another column with the pointer, the way the console's cards are (a mouse past a few pixels, a finger that rests), the card in hand following the pointer by a transform set on the element, since the pages carry no inline styles.
A card at work shows the face of the agent of its trade (`WORKERS`), the faces the scene of the first screen hires them with.
It talks to no console.
The window is hidden from assistive technology; one paragraph says what it shows.
The page remounts it per language, since the board's words become its state.

### Who is signed in

[`src/auth/session.tsx`](src/auth/session.tsx): one context for the whole app, asked from `GET /api/v1/me` once the page is up.
It is asked again when the browser brings a page back as it was left (its back-forward cache), and when the server refuses something to somebody signed in: they may have signed in or out elsewhere since.
Nothing asks by a clock, and a refusal costs the server little ([`doubt.ts`](src/auth/doubt.ts)): one question for as many refusals as come together, and once a person is confirmed none for a minute, except after `401`, which nobody signed in is answered.
An answer that says what was known renders nothing again, and a server that cannot confirm the person leaves the page as it is, so that a page asks a server in trouble for nothing twice.
Its states are `unknown` (what the server renders, and the browser until it has asked), `disabled` (nobody can sign in here: nothing about signing in is shown), `anonymous`, which says how one signs in here (at the git host, or with an email and a password where the installation keeps accounts of its own), and `user`.
Anything that depends on a person reads `useSession()`; the server never renders for a person, so every page is one document for everyone.
What a page holds was answered for one person, so the page that is open starts afresh whenever the person signed in is another one, or nobody any more (`turn`, the key of the page in `src/app.tsx`): no page watches for it.
Whether signing in exists arrives as a meta tag the server writes.
[`user-menu.tsx`](src/components/user-menu.tsx) is the header's end of it: the button that opens the sign-in dialog, or the person's picture, or the first letter of an account with none, with their pages behind it.

### Signing in

[`src/components/sign-in-dialog.tsx`](src/components/sign-in-dialog.tsx) ([ADR-0043](../../docs/adr/access.md)): a dialog over whatever page a person is on, held once around all pages by `SignInDialogProvider`.
Whatever offers signing in opens it with `useSignInDialog()`; the server asks a page to open it with `?sign_in=`, which also says why a sign-in did not complete (shown unless the person cancelled it themselves), and the provider takes the parameter out of the URL once it has read it.
It is rendered only for someone the browser knows is signed out, so the server renders none.
The page it lies over is the page to come back to.
The way out to the git host is one component, [`components/sign-in.tsx`](src/components/sign-in.tsx): the button with the host's mark, and under it the sentence that says what continuing agrees to.
Which account a person continues with is not in the dialog, which cannot know it: the git host shows it on its own account picker, on every sign-in ([ADR-0042](../../docs/adr/access.md)).
The sentence is a line of the language packs with `{terms}` and `{privacy}` where the links stand, and names what the deployment has: [`src/legal-links.tsx`](src/legal-links.tsx) reads the links the server wrote into the head, once for the page, for this and for the footer.
The consent page shows the same component in place.
Where the installation keeps accounts of its own ([ADR-0171](../../docs/adr/installation.md)), the dialog holds [`components/local-sign-in.tsx`](src/components/local-sign-in.tsx) in place of the way out:
a form with an email and a password that a password manager fills (labelled fields, `username` and `current-password`), each refusal in one sentence (a wrong email or password alike, too many tries with when to try again, a disabled account), and a sentence that an administrator makes accounts and resets passwords.
An account that still has the password the server made chooses its own in the same dialog (two `new-password` fields), and is signed in by that.
The mark is `public/hosts/github.svg`, as its source ships it and drawn in the label's colour through a mask; it is listed in the root notices.

### The account pages

[`src/pages/account.tsx`](src/pages/account.tsx): a menu down the side and one section beside it, at `/account` and `/account/<section>`.
The sections are a registry, so that what a signed-in person gets can grow: a new one is an entry in `ACCOUNT_SECTIONS` in [`src/router.ts`](src/router.ts), its words in the language packs (`account.sections` and its own keys), and its component in `SECTION_PAGES`; the menu, the path, the sign-in dialog for someone signed out and the head come with that.
An account of the installation has the overview, where it sees its email, name and role and changes its password, its sessions, and, where the installation holds packs of its own, its tokens for agents:
the grants it makes them within, what to tell an agent so that it connects the command with a code, in the console's shape, with the two commands for whoever runs them by hand, the form that makes one to read or, within a grant that publishes, to publish,
the one moment its secret is on the page with the sentence for an agent that adds an MCP server itself and the line that keeps it, and the list, each token with what it may do, reading or publishing, and a button that disconnects it ([ADR-0178](../../docs/adr/installation.md)); the other sections are not found for it.
Today: the overview, the private repositories the person can reach through the GitHub app (and how to add more), the apps they allowed, their sessions (the browsers they are signed in on, each with what it said it is, where it signed in from and was last seen and a button that signs it out, and under them their past sign-ins with how each ended;
a fact the server does not know is left out, never guessed; [ADR-0166](../../docs/adr/access.md)), the tokens they made for agents that cannot sign in, with the form that makes one and the one moment its secret is on the page, and auto-connect:
the private repositories they let an organization's members read through an app as them, each with its tenant ID and the issuers it trusts, turned on or off ([ADR-0153](../../docs/adr/access.md)).
Every moment on them is said as the administrators' pages say it, through [`src/components/when.tsx`](src/components/when.tsx).
Each of their lists, which the server bounds, shows its first ten rows and a button for ten more that says how many are left ([`src/components/first-shown.tsx`](src/components/first-shown.tsx)).

### The browse page and the deployment's own packs

[`src/pages/explore.tsx`](src/pages/explore.tsx), at `/explore` beside a landing and at `/` where the deployment shows none ([ADR-0168](../../docs/adr/installation.md)):
the search box, the featured packs, then the packs of the deployment's own directory under their owners ([`own-packs.tsx`](src/pages/own-packs.tsx), from `GET /api/v1/packs`, a page at a time, a featured pack never twice, and the failure said where the list could not be had), and the box that opens a repository where there is a git host.
Without a landing its words are the plain ones (`browse` in the language packs) and the header and the footer lead to nothing beside a landing.
`/local/<owner>` is the page of an owner of such packs, in the same file; the server answers it `404` where the request may read none.

### The administrators' pages

[`src/pages/manage/`](src/pages/manage/), at `/manage` (the overview: the server's summary of counts and what needs a look, and the latest of the record), `/manage/people`, `/manage/tokens`, `/manage/packs` (and one pack at `/manage/packs/<owner>/<name>`) and `/manage/record` ([ADR-0175](../../docs/adr/installation.md)):
where an administrator of an installation that keeps accounts of its own manages its people, the tokens of its packs, its published packs and reads its audit record, in the frame and the hand of the account pages:
every list is rows of an icon, a title, lines of facts and the one action at the end (`Row` of `shared.tsx`, on the account pages' row classes), the record and the publications under a heading for each day, the record's filters a range of those days, sent as the moments they begin and end in the reader's time zone ([ADR-0185](../../docs/adr/installation.md), `dayStart` of `when.tsx`),
they and the lists of people, tokens and packs twenty at a time through the server's cursor, the server searching and narrowing them ([ADR-0183](../../docs/adr/installation.md), `usePagedList` of `shared.tsx`), what needs a look, at most twenty of each kind in the summary, ten at first ([`first-shown.tsx`](src/components/first-shown.tsx)),
each with a button that says how many are left, a list to choose from (the packs to give, who acted in the record) the server's first page with a box that asks it as one types once there are more, a pack's page its own pack alone, and what makes or changes something opens in a dialog over the list (`Dialog` and `Confirm`), a person in a panel of their own.
A moment is said by [`src/components/when.tsx`](src/components/when.tsx) as today, yesterday, a day of this year or a full date, in a `<time>` with the whole moment on hover; the words for today and yesterday, alone and within a sentence, are in the main language packs, since the account pages say their moments through it too.
They ask `/api/v1/manage` alone (`manageApi` of [`src/api/client.ts`](src/api/client.ts)), and the server decides: an answer that says the area is not the person's turns it into the page of nothing, and a refusal is said in the server's sentence, in ours for the codes the area's words name.
[`src/pages/manage-gate.tsx`](src/pages/manage-gate.tsx) is the way in, in the main bundle: to anyone but an administrator of the installation, and where it keeps no accounts, it is the page of a path that is nothing, with that page's head;
for an administrator it loads the area, its code and its words (`i18n/messages/manage-en.ts` and `manage-ko.ts`, which only the area imports), as a part of the bundle of its own.
The header's menu has the entry for an administrator alone.
A one-time password and a token are shown once, in a box with a copy button,
a token with the sentence for an agent that adds an MCP server itself ([`add-server-message.tsx`](src/components/add-server-message.tsx), whose words are `connect.addServer` of the main packs, since the account page says it too) above the lines its agent is given, in the answer that made them and in the state of that box alone, gone once it is closed;
what readers notice and what cannot be taken back is asked first in a dialog that says what follows, Escape closing it and the focus going back to what opened it.
Who reads a pack of the directory ([ADR-0180](../../docs/adr/installation.md), [`visibility.tsx`](src/pages/manage/visibility.tsx)) is a badge on its row, `Private` with a lock in the colour that reads first, beside where it comes from (the pack's own setting, its owner's or the server's default);
an owner's setting is a row under the list of packs, changed in a dialog; a pack's own is a section of its page; each change is asked first, in the danger tone where packs become public, and read back from the server.
Where an answer leaves the fields out, nothing of it is drawn.
The area tells analytics nothing.

### The page of an account

[`src/pages/owner.tsx`](src/pages/owner.tsx), at `/gh/<owner>` ([ADR-0037](../../docs/adr/web.md)): who the account is, the cards of its indexed repositories with skills (the explorer's card, [`repository-card.tsx`](src/components/repository-card.tsx)), then its other public repositories as the host lists them, a page at a time.
The server renders it with its first page, and its head offers it to search engines once the account has something public; the links of the host's list say `nofollow`, since following one indexes a repository.
Typing an account's name alone into the address field leads here.

### The consent page

[`src/pages/consent.tsx`](src/pages/consent.tsx), at `/oauth/consent`: where a person is asked whether an app may read an address as them ([permissions](../../docs/specs/permissions.md#the-flow)).
It shows the app's name as the app's own word and who the answer goes to as the fact (a host, or the scheme of an app's own link), and offers to sign in first, with the button and the sentence of the sign-in dialog; a request too long to carry through the sign-in waits in the tab's session storage.
Someone who says the account on the page is not theirs is signed out, and signs in again past the git host's account picker, as everyone does.
The question is put only to someone who can open the address: otherwise the page says that the address cannot be opened, in one sentence for a repository that is not theirs, one without the git host's app and a name that is nothing, offers to look again, and leaves the way back to the app as the only answer.
When the app asks to set auto-connect up from its own pages (express setup), the same page asks that question instead and says that the issuers the person's auto-connect trusts are replaced; a public repository, and a person who does not administer the repository, are refused there.
A request the authorization endpoint would not put before a person arrives here as `?error=`, with the protocol's code for whoever builds the app: the browser is never sent to an app because its request was wrong.

### The connect page

[`src/pages/connect.tsx`](src/pages/connect.tsx), at `/connect` and `/connect/<code>`: where a person approves a command that asked to connect ([permissions](../../docs/specs/permissions.md#a-command-connects-with-a-code)).
Without a code it asks for one; with one it shows what asks, in the command's own words, the repository it will read as the person, and the code to compare with what the command showed, when the request was made and until when it can be approved,
where it came from and which command sent it, with a calm line when that is the address of this browser and a caution when it is another ([ADR-0167](../../docs/adr/access.md)), and takes the name and the lifetime of the token as the token form does.
It offers to sign in first, like the consent page, and puts the question only to someone who can open the repository.
For the packs of an installation's own directory it signs the account in with its email and password on the page, shows the packs and whether the command will read or publish there, takes the name and the lifetime of the token as for a repository ([ADR-0181](../../docs/adr/installation.md)), and puts the question only where the account's grants cover the request;
elsewhere it says that an administrator decides ([ADR-0179](../../docs/adr/installation.md)).
The command is handed its token afterwards, by itself: nothing on the page is copied anywhere.
The tokens section of the account pages says what to tell an agent so that it connects this way, and the connection guide says it under the terminal clients.

### The documentation

[`src/pages/docs.tsx`](src/pages/docs.tsx), at `/docs`, `/docs/<slug>` and, for a section of a long page, `/docs/<slug>/<section>` ([ADR-0049](../../docs/adr/docs-site.md)): the repository's own Markdown, read when the pages are built by [`dev/docs.ts`](dev/docs.ts) from the files [`docs/nav.json`](../../docs/nav.json) lists, in its sections and order.
The plugin resolves every link (a published file becomes its page, fragment kept and checked against the target's headings; anything else of the repository becomes its address at the git host),
gives the pages a catalog (`virtual:skillcdn-docs-catalog`, small, imported by the router and the head),
the content (`virtual:skillcdn-docs-content`, loaded with the page alone)
and the Markdown served for agents (`virtual:skillcdn-docs-sources`, read by the render module alone),
and fails the build on a link that leads nowhere, naming the file and the line.
At the git host, the pages of a checkout lead to the default branch, and the pages the published package builds from the copy it carries lead to the tag of its release (`documentationRef`; [ADR-0190](../../docs/adr/docs-site.md)).
A link a file is written with whole, as a package's README is, leads to that tag too in the copy: [`scripts/pack-files.mjs`](scripts/pack-files.mjs) writes it so while the package is packed.
A page the navigation marks `"split": true` is published as several ([ADR-0188](../../docs/adr/docs-site.md)): each second-level section of its file of `MIN_PART_LENGTH` characters or more is a page of its own, at the id its heading has on the file, and the page keeps what comes before the sections, an outline of them the build writes, and the sections that are shorter;
a link with a fragment, from another file or within the file, is resolved to where its heading is now, and the page carries where each heading went (`anchors`), which it follows for an address that still names one on the page.
What describes a page, in its head, on its card and in `llms.txt`, is the navigation's `description`, else what its text opens with (`descriptionOf`): in plain text, without an aside that only links elsewhere, and cut after a whole sentence or a whole word;
a section that opens with a list is described by its items (`leadOf`), one that opens with a table or a code block by the paragraph after it, and one that opens with a heading by the headings under it.
The list beside the text shows the sections of the page the reader is in.
The index and the foot of every page say where the documentation is a pack, at the deployment's own address (`DOCS_PACK_ADDRESS` in `src/site.ts`), where the deployment has a git host ([ADR-0189](../../docs/adr/docs-site.md)).
The text of a page is English; the frame around it (the list of pages beside it, or behind a bar under the header on a narrow screen, which also says where the reader is;
the outline on the other side where the screen is wide enough, with the heading the reader is at marked; the links to edit the page and to its Markdown; the pages before and after) is in the visitor's language, and marks the text as English where they differ.
The frame is wider than a page of the site (`--width-docs` in `tokens.css`), and `Layout` gives the header and the footer the same width there (`wide`).
The page's `h1` is the title (the navigation's, else the file's first heading), so the Markdown is rendered without it, and without the HTML a README opens with for the git host and the registry (its mark, title and badges), in whose place the Markdown served for agents gets the title, under the page (`own` on the Markdown component:
links followed as written, headings with the ids the git host gives them).
To change what is said, edit the file in `docs/`; to publish a file, list it in `nav.json`; to publish a long one as a page for each section, mark it `split` there; to name a section of the navigation, add its label to `docs.sections` in both packs, which a test checks.
The pages a library package carries in its `docs/` ([ADR-0192](../../docs/adr/docs-site.md)) are this Markdown too: [`dev/package-docs.ts`](dev/package-docs.ts) picks the pages the package's README names and turns the links between them into links between files, and [`scripts/package-documentation.mjs`](scripts/package-documentation.mjs) writes them while such a package is packed.

### A page

`src/pages/`: `landing` (the first screen, the promise and one line with nothing to press, [ADR-0130](../../docs/adr/web.md), then the sections of the front page in the order [ADR-0129](../../docs/adr/web.md) lists them, each shown only when the deployment's features name it:
[`src/features.ts`](src/features.ts) reads the head the server wrote, `renderLandingPage` takes the same from the server, and the prerendered page has everything),
`start` (where a newcomer starts, at `/start`: the ways to start in the order `START_STEPS` of [`src/router.ts`](src/router.ts) names them, first at a glance, a row of their faces, each a link to its step (what the reader does, drawn as small as a planet from what the front page shows:
a sentence sent in an AI app and answered with a skill, which the scene's spark marks, and a card of the console's board; then planets of the scene for the AI employees; the front page's steps show the same faces, `STEP_FACES` of [`start-faces.tsx`](src/components/start-faces.tsx)), then one by one on a line from face to face:
what comes of it, what to have ready as a list that stays in view beside the moves, and the moves, what to connect, the one sentence to tell an AI drawn as a message one sends, each with its copy button, and in a line what the AI does then; at the end, where to turn when a step stops;
its words are `start` of the language packs, in [`start-en.ts`](src/i18n/messages/start-en.ts) and `start-ko.ts`; a link names a step by its fragment, `startHref("board")`, and the page brings it into view; the ways that need the console are shown where the deployment's front page shows the console or the agents;
where it shows the builders, the two ways to a console stand over the steps, side by side, joining the builders under the front page's call and ark and the step that brings a console up, a choice and not a step of their own; the calls of both pages are drawn by [`call.module.css`](src/components/call.module.css)),
`search` (the page of a term: the results, each with the pack it is in and what that pack is, the ways into the result, into the pack and to a search within the pack alone, and beside them the address field and terms to try; without a term, the page of the box alone),
`explore` (the search box, then the featured repositories in columns of unequal height, twelve to a page, then the address form;
a card carries the repository's own picture when it has one, cropped to two to one, its owner's picture beside the name, both from the git host or the operator's uploads, [ADR-0031](../../docs/adr/web.md), and what the repository is, a pack of skills, a pack of documents or a repository read without a manifest, as the search results say it),
`legal` (a page of the deployment's own at `/terms` or `/privacy`, rendered from the Markdown the operator wrote through the admin API, in the visitor's language when it has one; [ADR-0029](../../docs/adr/web.md)),
`mount*` (the page of an address: its picture over the header when it has one and its owner's picture above the name, then the name and description, how to connect an agent, then what it serves;
a folder, a skill, a file or a search of it shows the content alone, since the guide is for the address as a whole, and carries the address to connect with under the name instead, with the way back to the guide),
`simple` (not found, bad address).

### The steps to connect each client

[`src/components/connect-guide.tsx`](src/components/connect-guide.tsx) assembles the app picker, address, walkthrough and first message, and for a private repository the note that the app signs in, with what each app does for that.
[`connect-clients.ts`](src/components/connect-clients.ts) holds client metadata, setup commands and the sign-in commands of the terminal clients.
It also holds the directories the guide knows (`CLIENT_DIRECTORIES`), a host and the beginning of a path for each: where a pack names its page in one ([format](../../docs/specs/skill-repo.md#where-a-pack-is-listed), [ADR-0209](../../docs/adr/format.md)), the one-step button of that client's tab opens it in place of the client's own dialog (`clientListing`, and `listingOf` for which page has it).
A directory is one line there, taken from the client's own documentation or from a listing seen there, and never a guess; an address under no line is shown nowhere.
Words live in `src/i18n/messages/connect-en.ts` and `connect-ko.ts`, imported by the main packs.
The behavior and official setup references are in [the connection guide](connect-guide.md).

### Connection animations and client icons

[`connect-walkthrough.tsx`](src/components/connect-walkthrough.tsx) selects a desktop step and displays all steps vertically on mobile; [`connect-animation.tsx`](src/components/connect-animation.tsx) synchronizes repeating clicks, toggles and typing in [`connect-preview.tsx`](src/components/connect-preview.tsx).
[`connect-preview-copy.tsx`](src/components/connect-preview-copy.tsx) keeps illustrated commands, configuration, names and addresses selectable and copyable.
Mobile scrolls the app picker horizontally.
These are local DOM illustrations with translated text.
Icons ship under `public/clients/`, with their licenses in `public/licenses/` and the root notices.

### How rendered Markdown from repositories looks

[`src/components/markdown.module.css`](src/components/markdown.module.css).
A document's headings are moved under the heading of the page that shows it (its highest one lands one level below that heading) and keep the size of the level they were written at, so the page is one outline and the document looks like itself.

### Words

[`src/i18n/messages/en.ts`](src/i18n/messages/en.ts) and [`ko.ts`](src/i18n/messages/ko.ts).
English is the source; the Korean pack must have the same shape, and a test checks it.

### Repository text in the visitor's language

[`src/i18n/repository-text.ts`](src/i18n/repository-text.ts): a skill's title and description, and a repository's name and description, from the `translations` their author wrote ([convention](../../docs/specs/skill-repo.md)), in the visitor's language when there is one and as written otherwise.
Skill identity is its repository-root `SKILL.md` path.

### The brand

The path data lives in `@skillcdn/core` (`BRAND_SYMBOL_PATH`, `BRAND_WORDMARK_PATH`), and [`src/components/brand.tsx`](src/components/brand.tsx) draws it: `BrandSymbol` is the symbol alone, in its own blue wherever it stands;
`BrandLogo` is the lockup, the wordmark in the colour of its place, which on these pages and on the social cards is the brand's own white (`--color-wordmark`, `#ffffff`, the white of the brand files) and not the text white.
The pictures of the brand are the files of [`@skillcdn/brand`](../../packages/brand/README.md) ([ADR-0048](../../docs/adr/packages.md)), and the pages serve them at the addresses they always had: the icons `index.html` and `manifest.webmanifest` name at the root (`/favicon.svg`, `/favicon.ico`, `/apple-touch-icon.png`, `/icon-192.png`, `/icon-512.png`;
the three a platform shows in its own chrome stand on the pages' own ground, the `background_color` of the manifest) and the rest under `/brand/` (`/brand/logo-black.png` is the one structured data names).
[`dev/brand-files.ts`](dev/brand-files.ts) is the Vite plugin that answers them in development and copies them into the build, and [`dev/brand-files.test.ts`](dev/brand-files.test.ts) checks that every icon the page and the manifest link to is served, and that the tiles stand on the ground the manifest declares.

### The language list

[`language-switcher.tsx`](src/components/language-switcher.tsx): a native disclosure with real language links, saved preference, outside-click dismissal, and Escape returning focus.
On a narrow phone (26rem and under) the globe stands alone, a square to press, so that the header's link to the start page keeps to one line; the control keeps its name (`aria-label` on the summary).

### Social-preview images

`public/og/og-<language>.png`, 1200 x 630.
Replace the files, or restyle `src/pages/og-card.tsx` and take new screenshots of `/dev/og?lang=en` and `/dev/og?lang=ko` in a 1200 x 630 window (a headless browser with `--screenshot` and `--window-size=1200,630` does; force the language, since the page otherwise follows the browser's).
The card shows the words of the first screen beside the three AI employees of its scene, each with its face, its name, its trade and what it is doing (`TEAM` in `og-card.tsx`, the words from `landing.agents.scene`).
Retake them whenever the hero copy changes, or the names, trades or faces of the scene's agents.
The page of an address and a page of the documentation name a card the server draws instead (`/social/...`); `socialCard` in [`src/social.ts`](src/social.ts) and `docsSocialCard` in [`src/entry-server.tsx`](src/entry-server.tsx) write their words.

### What machines read

[`src/seo/head.ts`](src/seo/head.ts): title, description, canonical and alternate URLs, the social-preview tags and the structured data (the site as one organization with its search as a search action, the application, the first clip of the showcase where there is one, and the questions;
the page of a term as a page of results; a page of the documentation as an article with its breadcrumbs, and with where its Markdown is, as `<link rel="alternate" type="text/markdown">`).
A page has one `<title>`, the head's: the mark names the site with a label, and the build fails on a page with another count.
The page of a term is offered to search engines once it has `SEARCH_INDEX_MIN_RESULTS` results, none of them in a private pack, and says `noindex` otherwise.
`renderLlmsTxt` in [`src/entry-server.tsx`](src/entry-server.tsx) writes `llms.txt` from the same words, with where the documentation is a pack right after what the site is and the documentation listed as Markdown, the sections of a split page under it;
`renderLlmsGuidesTxt` writes the guides alone into `llms-guides.txt`, which a test keeps under 100,000 bytes, and `renderLlmsFullTxt` writes every page into `llms-full.txt`, a split one whole ([ADR-0189](../../docs/adr/docs-site.md)).
The words themselves live in `meta` in the language packs; `meta.landing.about` is the one plain sentence that says what SkillCDN is.


## Repository explorer

The overview uses `browse` to show one folder at a time, in three groups: the folders in it (each with the name its manifest gives it, its description, and what it holds), the skills (title and description in the visitor's language where the overview lists a translation, the license as the index resolved it, and whether the skill is only described), and the documents.
A folder name is shown once: as the title when the folder has no other name, in the code face beside the name when it has.
`?path=marketing` selects a folder within the existing connection; breadcrumbs and scoped search never change the connected address.
Every returned path is relative to the repository root, including when the address mounts a subdirectory.
A skill opens with `?skill=marketing/skills/campaign/SKILL.md`; names are display text, not identifiers.
The header of the page names the branch or ref the address follows, the commit, the path and the license, linked to the license file at the host when that is where the index found it, and marks a verified repository with a check in the accent.

When a folder has a README overview, its short introduction and a link to the original appear in the explorer, with or without a manifest.
The link opens the existing file view; the page does not preload the full README or choose a translated source from the UI language.
Overview-only files do not inflate search results or document counts.

Browse and search have continuation pages, including repositories with more skills than fit in the initial overview.
The skill view renders each inherited manifest in order, appends context pages until complete, and shows required file contents.
Supporting files remain accessible through folder browsing.
Markdown resolves a leading slash from the repository root, rejects traversal outside it, and respects unavailable references reported by the REST API.
The underlying tool contract is `browse_repo`, `search_repo`, `load_skill` and `read_repo_file` ([tools](../../docs/specs/tools.md)); the routes of the [REST API](../../docs/specs/rest.md) answer the same reads as JSON.

`dev/fixtures.ts` includes nested team groups, duplicate skill names and a folder with 230 skills.
The development states page links to scoped searches and pagination.
Server rendering receives `browse` or `find` alongside `mount` and seeds the same keys the browser requests in `src/api/keys.ts`.

## How it is built

`pnpm --filter @skillcdn/web run build` runs `skillcdn-web build` (`bin/skillcdn-web.mjs`), the command an installation runs, which does three things: the client bundle, with `licenses/npm.txt`, the notices of the npm packages it bundled (`dev/licenses.ts`);
a self-contained bundle of `src/entry-server.tsx` that renders pages to HTML (`dist/render/entry-server.js`); and `scripts/prerender.mjs`, which writes into `dist/`:

- every static page once per language (`index.html`, `index.ko.html`, `explore/index.html`, ...), with its title, description, canonical and `hreflang` links, social-preview tags and structured data already in the HTML, because most crawlers do not run scripts;
- the documentation ([ADR-0049](../../docs/adr/docs-site.md)): `docs/index.html` and `docs/<slug>/index.html` per language, and `docs/<slug>/<section>/index.html` for each section of a page that is split ([ADR-0188](../../docs/adr/docs-site.md)), each listed in the sitemap in English alone (`alternates` in the manifest);
  the Markdown of each page as `docs/<slug>.md` with its links made absolute, the two naming each other in the manifest (`markdown` on the page's route, `canonical` on the Markdown's, [ADR-0189](../../docs/adr/docs-site.md)); `llms-guides.txt` with the guides, and `llms-full.txt` with every page in it;
- a shell for pages that depend on data, for a host that cannot render them;
- `template.html`, the document that pages are rendered into, kept for the server;
- `llms.txt` per language;
- `routes.json`, which tells whatever serves `dist/` which file answers which URL in which language, and names the render module;
- `fonts/`, two unmodified faces of the pages' typeface, copied from the `pretendard` package, which the server sets the social previews of addresses in ([ADR-0032](../../docs/adr/web.md)).

The explorer view of an address is rendered by the server per request: it calls `renderAddressPage` from the render module with the language, the origin, the URL, what the deployment has (`features`:
the sections of the landing, whether the search is there, whether there is a git host and how the packs of the deployment's own directory are read, which the server also writes into the head of every page for the browser to read,
[ADR-0075](../../docs/adr/web.md)) and the answers the page would ask the REST API for, and the page carries those answers in a JSON element (`#skillcdn-data`) so that the browser hydrates instead of loading them again (`src/api/initial-data.ts`, `src/api/use-resource.ts`).
Those answers are the page's at the location it was rendered at and for whoever was signed in then, a private repository's among them: once the page moves to another location, or somebody else is signed in, or nobody any more, nothing is taken from them, and a page that asks again asks the server.
The browser takes the element out of the document as it reads it.
The page of a search term goes through `renderSearchPage` with the results the same way, and `renderSitePage` renders a page of the build per request where the deployment's features differ from what the build prerendered.
The head of that page (`src/seo/head.ts`) says whether it may be indexed: the overview of an address without a ref and one skill are; a ref, a file, a search or an index that is not ready are not.
The front page is rendered the same way, through `renderLandingPage` with the operator's showcase, empty or not; `renderLlmsTxt` takes the showcase too.
Where the deployment shows no landing, the front page is the browse page:
`renderLandingPage` then renders it with the lists it shows (`featured` and `packs`, the first page of `GET /api/v1/packs`, which `renderAddressPage` takes for `/explore` and for the page of an owner of such packs as well), `renderLlmsTxt` says what the deployment is in place of what the landing promises, and `siteSocialCard` gives the words of the card the server draws for `/`.
Without a render module the prerendered page answers, and the browser asks `GET /api/v1/showcase` after it has mounted.
A page of the deployment's own is rendered through `renderLegalPage` with its document, or with the absence of one, which the page shows as not found.
The page of an account goes through `renderAddressPage` as well, with the first page of `GET /api/v1/owners/...`, and may be indexed once the account has something public to show; the pages of whoever is signed in and the consent page are rendered without data, as their frame.
The page of an address names a card the server draws as its social preview (`/social/<address>?lang=..`, and `&skill=` for one skill); `socialCard` in [`src/social.ts`](src/social.ts) writes the card's words from the packs, and the server draws them ([ADR-0032](../../docs/adr/web.md)).

Languages share their paths; `?lang=ko` forces Korean on that page.
A URL without a parameter is served in the language the request's `Accept-Language` asks for, else English, so a link preview is in the language of the app that fetches it ([ADR-0021](../../docs/adr/web.md)); the page served is that language's own, canonical URL included.
In a browser such a URL is shown in the visitor's language, without the URL changing: when the visitor's choice differs from what the server sent, `public/boot.js` hides the page and the app renders it in that language ([ADR-0013](../../docs/adr/web.md)); otherwise the app hydrates what it got, which the root records with `data-lang`.
Links inside the app carry no language, whatever page they are on ([ADR-0015](../../docs/adr/web.md)), and a language the URL forces becomes the visitor's preference ([ADR-0017](../../docs/adr/web.md)).
Pages carry a placeholder instead of the public origin, which the server fills in, so one build works on any domain.
For a plain static host, build with `SKILLCDN_PUBLIC_URL=https://your.host` and the origin is written into the files; such a host serves the default language only.

## Pages of an installation's own

An installation adds screens of its own to the pages without changing this workspace ([ADR-0099](../../docs/adr/web.md)): what its operator looks at, how its people have a pack made.
A build is given a configuration, a file anywhere on the machine that exports `site`, which names the pages:

```tsx
import { defineSite } from "@skillcdn/web";
import { StatusPage } from "./status-page.js";

export const site = defineSite({
  pages: [
    {
      key: "status", // the address: /pages/status
      label: { en: "Status", ko: "상태" }, // one word, or a word by language
      menu: true, // named in the header's menu
      render: (context) => <StatusPage {...context} />,
    },
  ],
});
```

The published package builds it with `skillcdn-web build --config <file>` ([above](#build-it-with-pages-of-your-own)); a checkout of this repository at the release builds the same into `dist/`:

```
pnpm turbo run build --filter=@skillcdn/web^...
SKILLCDN_WEB_CONFIG=/srv/acme-ui/site.config.tsx pnpm --filter @skillcdn/web run build
```

[`examples/site`](examples/site/site.config.tsx) is a configuration with one page, which the tests render.

- **What a page is given** (`SitePageContext` in [`src/site-pages.ts`](src/site-pages.ts)): `client`, the REST API of the deployment as `@skillcdn/client` types it; `language` and `words`, the tag of the language shown and the product's words in it;
  `origin`; `search`, the query of the page's address, where a page keeps what it shows; and `navigation`, `go` and `replace`, which move to another page without loading a document.
  A page brings its own words, by language.
- **Where a page lives:** `/pages/<key>`, the same in every language; `sitePageHref(key)` names it.
  A key is lowercase letters, digits and hyphens, and a build fails on one that is not, or on a key twice.
- **A page is drawn in the browser alone.**
  The server answers its address with the frame, and `render` is called once the frame is up: never where pages are rendered to HTML, so a page may use `window` and storage as it likes, and is never a page for a search engine.
  A page that is to be found is a page of the product, added as the others are.
- **What a page may reach** is what the content security policy of the pages lets every page reach: scripts, styles and connections of the deployment's own origin.
  The admin API is there for a page that is given the operator's token; another service is reached where the installation's reverse proxy puts it under the same origin.
- **How it looks** is the tokens' to say (`var(--color-...)`, `var(--space-...)` of `src/styles/tokens.css`), in a CSS module beside the page, without inline styles.
- **What it imports:** `react`, `@skillcdn/client` and `@skillcdn/core` are resolved from the package wherever the file stands, so the installation's directory needs nothing else for them; `@skillcdn/web` is `src/site-pages.ts`, with its declarations in the package.
  What a page imports beyond them is the installation's own dependency, and the build lists it with the others in `licenses/npm.txt`.
  The development server takes the same configuration (`--config`, or `SKILLCDN_WEB_CONFIG` in `.env.local` or the environment of `pnpm --filter @skillcdn/web run dev`).
- **In a checkout, run the build of this workspace itself** (`pnpm --filter @skillcdn/web run build`), as above, once what it depends on is built: the task runner keeps the output of a build by what is in the repository, and a configuration is not.

## Adding a language

A pack in `src/i18n/messages/`, an entry in `src/i18n/languages.ts` and in `src/i18n/index.ts`, the code in the list in `public/boot.js`, and `public/og/og-<language>.png`.
Tests fail until they all agree.

## Constraints

- **REST only.**
  The UI may import types, schemas and the address parser from `@skillcdn/core`, the REST API from `@skillcdn/client` and the files it serves from `@skillcdn/brand`, and nothing else from the workspace.
  Signing in and out are navigations to the server (`/auth/...`), never a request the UI makes with a credential of its own: the browser holds a session cookie scripts cannot read, and nothing else.
  The render module is the one thing the server calls, and it takes plain data.
- **Repository content is untrusted.**
  Markdown is rendered as React elements, never as HTML.
  Raw HTML stays text, and links go to `http(s)`, `mailto` or another file of the same mount.
  Pictures are shown ([ADR-0030](../../docs/adr/web.md)): from their own `https` URL, or for a path of the repository from the host's raw copy at the commit the page shows, loaded lazily and without a referrer; anything else stands as its text.
  The picture that stands for a repository and its owner's picture arrive from the REST API as URLs and are shown the same way (`Picture` and `Avatar` in `components/ui.tsx`): decorative, without a referrer, and gone as a whole when the host does not serve them ([ADR-0031](../../docs/adr/web.md)).
- **No inline scripts or styles**, so the pages work under a strict content security policy.
  The one exception is not in this workspace: the server may add an operator's tags to the head of every page (search-console verification, analytics, the deployment's own legal links; see `deploy/README.md`), and widens the policy for exactly those.
  Analytics ask first only where the visitor's region asks ([ADR-0051](../../docs/adr/web.md)): the server's bootstrap leaves `window.skillcdnAnalytics` on the page and says whether this visitor is asked;
  where they are, the consent card (`components/consent-banner.tsx`) asks once and hands the answer back, and nothing loads before that; elsewhere analytics run at once and the footer offers to turn them off; a browser that signals Global Privacy Control never loads them.
  What the pages then send is below, under [Analytics](#analytics).
- **No secrets in the client.**
  Everything in a browser bundle is public.
- **What is one person's is not rendered for search engines or kept.**
  The page of a private repository, the account pages, the administrators' pages and the consent page say `noindex`; the page of a private repository names no social preview; and when a person signs out, the page on screen starts afresh and asks for everything as anyone would.
- **No business model in the UI**: no plans, prices or checkout (root `AGENTS.md`, rule 6).

## Analytics

What the pages send when a deployment has analytics and they may run ([ADR-0050](../../docs/adr/web.md)).
Everything goes through `src/analytics.ts`, the one module that talks to the script, and nothing leaves the page that is not public.

- **Whether they run** is decided per visitor ([ADR-0051](../../docs/adr/web.md)): the server writes into each page, before the bootstrap, whether this visitor is asked first.
  In the regions the deployment asks (`ANALYTICS_CONSENT_REGIONS`, by default the European Economic Area, the United Kingdom and Switzerland), and whenever the visitor could not be placed, the card asks and nothing is loaded until they agree;
  elsewhere analytics run at once, and the footer's "Cookie settings" opens the same card (`components/consent-banner.tsx`) to turn them off, or on again; keeping or allowing them is the button, turning them off the quieter choice beside it.
  The words say cookies, not analytics, as a visitor expects them said.
  A browser that signals Global Privacy Control is never asked and never loads them.
  The answer is kept in `localStorage` (`skillcdn-consent`) for the next visit.
  The script's consent mode carries the same regions as its defaults, so a visitor the service itself places in one of them has analytics storage denied whatever the page was told.

- **Page views** are sent by the app, not by the script: `page_title` is the kind of page, and `page_location` a path that names only what is public.
  The page of a public repository is its address (`/gh/owner/repo[@ref][/path]`), with `view` (`overview`, `folder`, `search`, `skill`, `file`), `visibility`, and `skill` for a skill that loaded; a repository that is not public, or is nothing, is `/gh/-/-` with `visibility` or `outcome`;
  an account is its path, or `/gh/-`; the consent page is sent without its query; a bad address and a missing page are `/bad-address` and `/not-found`; the administrators' pages send nothing, no view and no event ([ADR-0175](../../docs/adr/installation.md)).
  Every view carries `site_language`.
  `page_referrer` is the page before, as it was sent, or the outside site the visitor came from; never a page of this origin, which is `/-`.
- **Every event names its page as the last view did**: the same `page_location`, `page_title` and `page_referrer`, and the script is told them too (`set`), for what it sends of its own, since it would otherwise send the document's URL, title and referrer with every event.
  Before the first view the page is `/-`, titled `-`, which the server's bootstrap tells the script before it loads.
- **Events**, each with parameters from a short list: `address_submit` (`kind`: `repository`, `owner`, `invalid`); `cta_click` (`id`: `console_start`, `steps_start` and `start`, the ways to the start page from the console's bar, the steps and the last call; `featured_all`, `console_pack`, `console_open` where the deployment names a console;
  `organizations_join`, `builders_join`, `cta_join`, `start_join` and `start_board_join`, the ways to join the builders from the strip of organizations, the builders' section, the last call, the two ways over the start page's steps and the line beside its second step (`BuildersPlace` of [`builders-link.tsx`](src/components/builders-link.tsx)));
  `start_copy` (`step`: `skills`, `board`, `employee`, `team`; `what`: `address`, `command`, `sentence`; `client` for a command), what was copied on the start page; `search_submit` (`from`: `landing`, `start`, `explore`, `results`, each also as `<from>_chip` for a term offered under the box; `empty`), never with the term; `search_result_click` (`kind`: `skill`, `document`, `section`, `pack`;
  `pack`: what the pack is); `showcase_click` (`target`: `pack`); `connect_client` (`client`); `connect_start` (`client`, `method`: `install`, `open`, `listing`, `copy_address`, `copy_config`, `copy_command`, `copy_shell`); `message_copy` (`client`); `sign_in_open` (`from`:
  `header`, `private`, `account`, `browse`); `sign_in_start` (`from`: `dialog`, `consent`, `connect`); `login` (`method`: `gh`, sent by the page the tab comes back to signed in); `app_consent` (`approved`); `command_connect` (`approved`); `token_create`; `index_now` (`queued`).
  `client` is one of the connection guide's clients (`components/connect-clients.ts`).
- The funnel's key events are `connect_start`, `login`, `token_create` and `app_consent`.
  The property is set up to match, once: key events, a custom dimension per parameter, and its own measurement of page changes and of site search turned off, since the pages count their pages themselves and never send a search term ([`deploy/README.md`](../../deploy/README.md#the-analytics-property)).

## Rules

The rules for changing this workspace are in [`AGENTS.md`](AGENTS.md), those of the pages' direction and copy in [`direction.md`](direction.md), and the gotchas learned in it in [`gotchas.md`](gotchas.md).
