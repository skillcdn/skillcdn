---
"@skillcdn/web": patch
---

A pack of the deployment's directory that is private is marked so ("Private") on its card, its page and in a search, where the person who signed in may read it (ADR-0180); to anyone else it is not there. The browse page and an owner's page show each person what they may read, and where something is private a visitor of an installation with accounts is offered to sign in under the list. Where nothing is left to show, the browse page says that the packs here are private, and the page of a private pack leads its reader to a token for their agent, made on the account page, instead of signing in at a git host. A search counts the packs it searched as packs, no longer as public packs, since one who may read private packs searches those too.
