# The direction of the pages and their copy

The rules of [`AGENTS.md`](AGENTS.md) for one part of the work: read them before you change the landing page, the start page, a connection illustration or any words a visitor reads.

- **Keep the agreed direction.**
  The landing page leads with one promise and nothing to press ([ADR-0130](../../docs/adr/web.md)): hiring an AI employee, said in a title and one line, with the header's first link the way to the start page ([ADR-0129](../../docs/adr/web.md));
  then the agent accounts at work, real results of the reference pack, the console's board alive on the page, the packs with the search box, the ways to start, the builders with the ark under their promise; the brand's symbol and wordmark (the files of `@skillcdn/brand`:
  the symbol in its own blue, the wordmark white on the dark ground and black on a light one, never another colour), one blue accent for controls, links and states with one warm point colour reserved for badges,
  the hero mark and a builder's own case (`--color-point`, never a control), and panes of glass over the lit room of `tokens.css` (`glass.module.css` is the one pane; compose it, do not redraw it).
  Motion is scroll-driven where the browser can (`animation-timeline: view()`), off under reduced motion, and never on the main thread per frame:
  what plays by itself (the agent accounts' scene, the hand on the console's board, the steps the first time they are on screen) is `Element.animate`, except the first screen's arrival, which is CSS keyframes that run once as the page is shown and end where the page rests (`hero-arrive`,
  `hero-appear`, `hero-sky`, `hero-part`, `hero-rise` in `landing.module.css`), and what loops without an end, which is CSS keyframes that rest off screen (`--moves`); and what follows the pointer (a card of the console's board) is a transform written on the element as the pointer moves.
  The one exception is the cloud of packs: once a visitor has taken hold of a pill it is a simulation that places the pills a frame at a time until every one is still, and never runs before that (`use-cloud-drag.ts`).
  Nothing moves where nobody sees it, and on a phone the promise is there with the first paint: a visitor on a slow phone reads it at once, and the page's speed is judged by it.
  Keep setup details off the front page: what a step takes is the start page's, and how it is done is the packs'.
  Larger changes of direction need a maintainer request.
- **An agent account is an employee in promotion.**
  The landing and the start page say "AI employee", and its like in every language pack, never "agent account", which is the word of the console and the documents; a test holds it.
  The scene and the words around it name no messenger and no other outside service, and show nobody's mark; it is a chat, whatever its window looks like.
- **The way to the builders is one thing wherever it stands.**
  The builders' section is as wide as the page and stands in no pane: their name and that the beta takes members in one line of words, with no badge round it, the promise in two lines, one sentence, one call, and under it the ark, a rocket on its way up from a lit horizon with its crew at the windows.
  Every link to join them is `BuildersLink` under the same words, shown only where the deployment shows the builders, and the start page sets it beside bringing a console up oneself, over its steps, as a choice and never as a step.
  The call says what the visitor does, which is to join: that there is a waitlist is said in the line on the start page, never in a title or on a button.
  A call that leaves for another service's chat says so before it is pressed, by that chat's mark and its colour: the one exception to the one accent, and only while the link leads there (`chatAt`).
  What joining asks for, a ChatGPT Pro or Claude Max subscription or a higher one, is said on the start page and in the questions; the section leaves it to them, and what a builder gets to the text for agents.
  That is asked of a builder alone; skill packs ask for an AI app that connects to an address and nothing more, and no page lets the one read as the other.
  The questions about the builders are asked only where the builders are shown (`landingFaq`).
  The pages take nothing down themselves, and draw nothing that is not there: no screen of a builder's place, no count of builders or of places left, no date, no company's case.
  The ark is a figure of the copy, never a product's name, and neither the words nor the drawing reach for salvation, the chosen, judgement or an ending.
- **Copy promises, it does not explain.**
  Landing copy is short, direct and in marketing register: a hook, then the fact.
  It leaves the how to the sections that show it; the promise is that someone who is not an expert runs a company with the AI they already use, said without saying so.
  Details belong in the FAQ, the connection guide and the docs, not in a hero line.
  The showcase shows real results only, made with the pack it names, never a mock-up.
- **The start page is a map.**
  `/start` says what each way to start takes, gives what to connect and the one sentence to tell an AI, and says in a line what the AI does once told ([ADR-0129](../../docs/adr/web.md)); it explains nothing of how a step is done, which is the pack's to say to the agent that does it.
  Its ways are the front page's steps, in the same order and number and under the same names, with the same faces, which a test holds of the names.
  A sentence on it is said to a pack as that pack stands: before one changes, give it to an agent connected to the pack and read where it leads.
  What it says a step takes, and what the AI does then, is what the reference console's skills ask for and do, so it changes when they do.
- **A deployment chooses its front page.**
  The sections after the first screen are shown when the deployment's features name them (`src/features.ts`, written into the head by the server from `LANDING_SECTIONS`); the search box only where the search is there; and on the start page, the ways that need the console only where the front page shows the console or the agents.
  Render nothing that depends on them from anywhere but `useFeatures()`, so that the server and the browser render the same page.
- **A deployment without a landing speaks plainly.**
  Where no section of the landing is shown (`hasLanding`, [ADR-0168](../../docs/adr/installation.md)), the browse page is the front page and its words (`browse`, `search.plain`) say what is here and how it is used: no promise, no terms to try, no link to the start page or beside it.
  Where the deployment has no git host (`gitHost`), a page offers nothing that needs one: no box that opens a repository.
  The connect guide lists the clients in the one order it has everywhere.
- **Connection illustrations.**
  Client marks and illustrated client windows retain their own brand colors inside the dark, blue-accented site.
  Keep every caption and screen label in the language packs.
  These are illustrative guides, never live connection status; keep their steps aligned with the official references in `connect-guide.md` of this workspace.
- **Copy says what exists.**
  No prices or plans of our own, no comparisons with other products, no promises about features that are not built.
  Naming an MCP client we work with is fine, and so is naming the subscription of one where something here needs it.
