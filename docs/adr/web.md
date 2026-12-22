# Decisions: web

The web UI: how its pages are built, served and found in each language, what an operator and an installation put on them, their pictures and social previews, what they tell analytics, and the front page.
The pages of the documentation are on the page `docs-site`.
How these pages are kept is in [README.md](README.md).

## ADR-0009: The web UI is a build prerendered per language, which the `api` role serves and knows nothing of

The web UI is optional and builds to static files, every static page prerendered once per language, with a manifest of which file answers which URL in which language.
The `api` role serves the build `WEB_ROOT` names by that manifest and knows nothing else of the UI.
Every language has the same paths and a query parameter names the language; the server fills in the public origin at run time.
An address answers people and agents at one URL: a `GET` or `HEAD` gets the page unless its `Accept` names what MCP speaks.
Why: most crawlers run no scripts, so a page that exists only after a script ran is found in no language; one image runs on any domain, so nothing of a deployment is fixed when the pages are built.
Rejected: a path prefix per language, since an address must work as it is in every language.
Spec: [apps/web/README.md](../../apps/web/README.md), "How it is built"; [address.md](../specs/address.md), "In a browser".

## ADR-0013, ADR-0015, ADR-0017, ADR-0021: A URL without a language is answered in the reader's language, and no link carries one

A URL that names a language is that language's page whatever the request asks for, and opening it makes that language the visitor's preference, as the switcher does.
A URL without one is served in the language the request's `Accept-Language` asks for, else the default, as that language's own page; the URL is never changed to say so.
A browser shows it in the visitor's preference, kept in the browser's storage and never in a cookie the server reads, and links inside the app never carry the language.
Why: a link is copied from the address bar and should open in each reader's language, not the sender's; the crawler behind a link preview runs no script, so only the server can answer it in the language it asks for.
Rejected: redirecting to the URL of the visitor's language, since the parameter then follows them and is what they copy; a cookie the server reads, which no shared cache can key a page by.
Spec: [apps/web/README.md](../../apps/web/README.md), "How it is built"; [deploy/README.md](../../deploy/README.md), "Behind a reverse proxy".

## ADR-0011: The page of an address is rendered on the server with what it serves, and may be indexed

The web build brings a render module, which the server calls per request with plain data, the answers the page would have asked the REST API for among them; the page carries those answers, so the browser takes over without asking again.
The module runs in the server process, so `WEB_ROOT` names only a build its operator made or trusts.
Search engines may index the overview of an address without a ref and one skill of it, and nothing else of an address; a page answers with the status the API would.
What the sitemap lists is decided by ADR-0026, and what a crawler's look starts by ADR-0074.
Why: the pages people search for are those of repositories, the crawlers behind answer engines run no scripts, and the server already has everything such a page shows.
Rejected: a second process that renders, one more deployable for a function call.
Spec: [apps/web/README.md](../../apps/web/README.md), "How it is built"; [address.md](../specs/address.md), "In a browser".

## ADR-0037: An account has a page made from what the git host shows everyone, and listing indexes nothing

`/gh/<owner>`, one segment short of an address, is the page of an account to a browser and no address: nothing is mounted there.
It is there for any account of the git host and is one document for everyone: the account's public repositories as the host lists them, led by those this deployment has indexed and found skills in.
Listing indexes nothing, only what the host still shows everyone is shown, and search engines may index the page once it has something public to show.
Why: someone who knows who made a skill wants to see what else that account has, and the host already lists its public repositories to anyone.
Rejected: indexing an account's repositories when its page is opened, since most hold no skills and anyone could spend the host's quota by naming accounts; showing members their private repositories on it, since one document for everyone is what makes the page safe to keep and index.
Spec: [address.md](../specs/address.md), "One segment short: the page of an account".

## ADR-0075: A search across the packs has a page per term, and a deployment chooses what its front page shows

The results of a term are a page of their own, `/search/<term>`, the term written one way as one path segment, rendered on the server with its results.
Search engines may list such a page only when it has enough to show, and the sitemap lists only the terms the operator names.
An answer is kept for a configured time in each process and by a cache in front (ADR-0161); the same question asked at once is answered once, and a process runs only so many searches at once and refuses the rest.
Analytics learn that a search happened, never what was searched for.
A deployment names the sections its landing shows (`LANDING_SECTIONS`), none meaning no landing (ADR-0168); the server writes this and the other facts of a deployment into the head of every page, and the pages render from that alone.
Why: a search engine can send a person to what they want to make, but a page of results is the one page a stranger can make a deployment work for; and a self-hosted front page should mention no program its deployment does not run.
Rejected: results under a query string alone, which search engines do not list; listing every term ever searched, which publishes what visitors typed.
Spec: [deploy/README.md](../../deploy/README.md), "Environment contract".

## ADR-0028: The front page's showcase and the explorer's featured list are operator content

What the front page leads with is a showcase the operator writes through the admin API, entries and the organizations named beside them; the explorer keeps a list of its own, the featured list of ADR-0026.
Their media is uploaded, kept in the database under the hash of its bytes and served immutably under that name.
While a list is empty the build's own stands in, the reference repository on both pages where there is a git host to read it from.
The server renders the front page with the showcase, as it renders the page of an address.
Why: an operator who runs the service for their own repositories says what the front page shows, in their languages and with their media, without a build.
Rejected: seeding the default into the database at migration, since a deployment may have no web build to read it from; media outside the database, a second stateful dependency for a few files.
Spec: [deploy/README.md](../../deploy/README.md), "The admin API".

## ADR-0029: The terms and the privacy policy can be written into the deployment

The operator writes each of the two pages through the admin API as a title and a Markdown body per language, and the deployment serves it on its own origin, in the visitor's language where it was written in it.
A written page comes before a configured URL (`TERMS_URL`, `PRIVACY_URL`) wherever the pages link to the terms or the policy.
The Markdown goes through the renderer repository content goes through, so the operator is trusted for the words and not for markup.
Why: a public deployment must show both, and an operator with nowhere else to host them needs URLs that stay on the deployment's own origin.
Rejected: files mounted into the image, a volume per replica and a restart per change.
Spec: [deploy/README.md](../../deploy/README.md), "The admin API".

## ADR-0030: Pictures in repository Markdown are shown, loaded by the browser from where they are

A picture in repository Markdown is shown: one with an `https` URL from that URL, one that is a path of the repository from the git host's raw copy at the commit the page shows; anything else stands as its text.
The browser loads it lazily and without a referrer, and the deployment fetches, keeps and serves none of them.
Repository content still never becomes HTML, a script, a frame or a link to another scheme.
Why: skills and READMEs come with diagrams and screenshots, and a page that shows their text without them reads as broken.
Rejected: proxying pictures through the deployment, which would make it host content; a placeholder to click before a picture loads, since a reader who opened the page asked for it.
Spec: [apps/web/README.md](../../apps/web/README.md), "Constraints".

## ADR-0031: A repository's picture comes from its manifest or the operator, and its owner's stands by its name

A repository declares the picture that stands for it in its manifest (`image`): a file of the repository or an `https` URL, of any size and shape.
The operator can give any address a picture through the admin API, which stands in front of what the repository declares.
The owner's picture, as the git host serves it, stands beside the repository's name wherever the pages name one.
The browser loads each from where it is, as it loads a picture in Markdown, and nothing stands in for a picture a repository did not declare.
Why: a list of repositories that all look alike is hard to scan, and no standard names a picture for a repository.
Rejected: deriving one from the first image of a README, which badges make unreliable; the git host's social preview, a card of words when generated.
Spec: [skill-repo.md](../specs/skill-repo.md), "The repository manifest: `SKILLCDN.md`".

## ADR-0032, ADR-0157: The server draws the social preview of an address, once for what it shows, a few at a time

The server draws a card for the page of an address and of one of its skills, which the page names as its social preview.
The words and the typeface come from the web build, which has the language packs; drawing is the server's one native dependency, a canvas library shipped as prebuilt binaries.
Of pictures the card shows the owner's alone, which the server fetches from the git host without credentials.
A card is drawn only of what the address names and is kept and named by what it shows, so requests that would draw the same picture share it; a process draws only `SOCIAL_CARD_CONCURRENCY` at once and refuses the rest.
Why: a link that shows what it leads to is opened more, and a crawler runs no script; drawing is the heaviest thing a page asks of the server, and a card per way of writing a request leaves it unbounded.
Rejected: the repository's own picture as the card, any shape and missing for most; a rasterizer in pure JavaScript, since shaping Hangul is the hard part; queueing past the bound, since nothing bounds the queue.
Spec: [rest.md](../specs/rest.md), "`GET /social/<address>?lang=&skill=`".

## ADR-0050: The pages tell analytics only what is public, and what agents do is counted in the database

What agents do is counted in the database and read through the admin API, per public repository and for the deployment as a whole in counts that name no repository; none of it is sent to an analytics service.
Where a deployment has analytics, the pages send their own page views and events and the script none of its own: an address only once the server answered that the repository is public, a stand-in for anything that is not, and nothing a visitor typed.
The events are the steps of one funnel, from short lists; consent is asked for analytics alone.
Why: the script's defaults send the URL and title of every page, which here can name a private repository or repeat what a visitor typed; an analytics service would be a third party to every request an agent makes.
Rejected: sending agents' usage through the service's server-side protocol, which needs a stable identifier per client that the counting is designed not to keep.
Spec: [apps/web/README.md](../../apps/web/README.md), "Analytics"; [data.md](../architecture/data.md), "Data and storage".

## ADR-0051: Analytics ask first only where the visitor's region asks, and run elsewhere

The pages ask before analytics run only in the regions a deployment names, by default those whose law wants consent first; elsewhere analytics run at once and the footer offers the choice.
Where a visitor is, a trusted proxy says in a configured header, and a visitor who cannot be placed is asked.
A browser that signals Global Privacy Control is never asked and never loads them; Do Not Track is not read.
Why: asking every visitor applies one region's law to the world, and most never answer a banner, so the operator sees a fraction of the funnel.
Rejected: loading the script everywhere and relying on its cookieless mode where consent is wanted, since data leaves before the visitor said yes; placing the visitor by time zone or language, too often wrong.
Spec: [deploy/README.md](../../deploy/README.md), "Environment contract" and "The analytics property".

## ADR-0099: An installation adds pages of its own through a configuration of the build

A build of the pages takes a configuration that names pages of the installation's own, each at `/pages/<key>`, with a function given what the product's pages are given.
Such a page is drawn in the browser alone: the server answers the frame and never runs the page's function, and the page is never listed for a search engine.
The server does not change, the content security policy is not widened, and what a page is given changes by addition only; the build is the published package of ADR-0101.
Why: every installation needs screens around its packs that are nobody else's, and a closed set of pages makes one more page a fork kept in step with every release.
Rejected: plugins switched on in a running deployment, a product of their own; the operator's screens in the product, since each installation's differ (what every installation with accounts needs alike is the product's, ADR-0175); rendering such a page on the server, in the process that holds the deployment's secrets.
Open: replacing pieces of the product's pages and bringing a language are neither built nor decided.
Spec: [apps/web/README.md](../../apps/web/README.md), "Pages of an installation's own".

## ADR-0129, ADR-0130: The first screen is the promise alone, and a start page says how to begin

The first screen of the landing is the promise and one line with nothing to press, and the scene of the agent accounts follows under it.
A start page, `/start`, gives the ways to start in an order that can be walked, as a map and not a manual: what each way takes and the one sentence to tell an AI, with how a step is done left to the pack.
Every way in leads there, the header's first link before all where there is a landing (ADR-0168); the search box stands with the packs, ahead of the steps.
Why: a promise and a search box on one screen are two stories, and a newcomer needs to see what each step takes before anything is installed.
Rejected: a guide written out on the pages, which goes stale with the pack's next release; a button on the first screen, which says nothing the header does not.
Spec: [apps/web/direction.md](../../apps/web/direction.md), "The direction of the pages and their copy".

## ADR-0128: The front page shows the agent accounts at work as a scene the page draws and plays

What agent accounts do is shown on the front page as a scene, the section `agents`, which the page draws and plays itself from a score with the platform's own animations.
It plays by itself, answers to nothing and stands still under reduced motion.
In promotion an agent account is called an employee, and everything in the scene is invented: no outside service is named and nobody's mark is shown.
Why: what an agent account does is a course of events, which a still picture does not say, and a video is megabytes, one language and one shape.
Rejected: an animation library, for a timeline the platform has.
Spec: [apps/web/README.md](../../apps/web/README.md), "Where the design lives".
