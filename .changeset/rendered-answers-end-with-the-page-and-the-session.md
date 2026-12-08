---
"@skillcdn/web": patch
---

A page no longer shows a private repository from memory after its person signed out. The answers the server renders a page with were kept for the whole life of the tab and used again whenever the same view came back, without asking the server: signing out on the account page, then going back or following a link to the private address, showed its overview, listing, search or skill again. They now serve only the location the page was rendered at, and only while whoever was signed in still is; after that the page asks the server.
