---
"@skillcdn/web": patch
---

The account pages have an Auto-connect section, at `/account/auto-connect`: a person allows a private repository, adds the issuers of identity assertions it trusts, copies its tenant ID, and turns it on or off or removes it, so that an organization's members read the repository through their AI app, as that person, without each of them signing in. The consent page asks the question of express setup when an app asks to set auto-connect up from its own pages, says that the issuers trusted now are replaced, and says when the repository is public; a scope an app may not ask for is shown as a request that cannot be used.
