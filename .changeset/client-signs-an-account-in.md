---
"@skillcdn/client": minor
---

Breaking: `me` answers a user with a `role`, and refuses the answer of a deployment before this release, which has none.

`signInWithPassword` and `setPassword` are the sign-in of an account a deployment keeps itself, sent from its own pages: the first takes an email and a password and answers `signed_in`, or `password_change_required` for an account that still has the password the server made; the second sets a password, the first one with the email and the server's password, which signs the browser in, or another one for whoever is signed in, and answers how many other sessions ended.
