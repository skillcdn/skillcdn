---
"@skillcdn/web": minor
---

Breaking: `LANDING_SECTIONS=none` now means no landing. The front page of such a deployment was the first screen of the landing and is now the browse page, in plain words: a title, one sentence, a search box without suggested terms, the featured packs and the packs of the deployment's own directory. `/start` and `/explore` lead to `/` there, and the header leads to the search and the documentation only. To keep a landing, name a section, `packs` for one.

The browse page lists the packs of the deployment's own directory (`PACKS_DIR`) under the name of each owner, a page at a time, beside a landing too, and `/local/<owner>` is the page of an owner. A deployment without a git host (`GIT_HOSTS=none`) has no landing and offers nothing that needs a host: no box that opens a repository by its address, and a connect guide that leads with the apps that run on the person's own machine. A repository card says how many documents its pack holds. The render module takes the two lists the browse page shows (`featured` and `packs` in the data of `renderAddressPage`), the features `gitHost` and `packs`, and gains `siteSocialCard`, the card of a front page that is not the landing.
