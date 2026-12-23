---
"@skillcdn/web": patch
---

A page shows what the person signed in now may read. After signing out, the front page, the page of an owner and the results of a search no longer keep the names, descriptions and sentences of private packs on the screen; after signing in with an email and a password over a page, it shows the packs the person may read without a reload; and when a session ended elsewhere, the first thing the server refuses puts the whole page in the state it is in, the menu in the header included. The answers a page was rendered with are taken out of the document as they are read.

A page the server rendered no longer gives way to "Loading…" for a moment when its script arrives after the answer to who is signed in.
