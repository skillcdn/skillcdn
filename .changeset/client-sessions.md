---
"@skillcdn/client": patch
---

`mySessions`, `endSession` and `endOtherSessions` read and end the signed-in person's sessions at `/api/v1/me/sessions`: the browsers they are signed in on, each with what it said it is and where it signed in from and was last seen, and their past sign-ins with how each ended. Ending the session that asks signs that browser out; `endOtherSessions` answers how many sessions ended. `connection` now also answers when a command's request to connect was made, where it came from, which `skillcdn` command sent it, and whether it came from the address the browser is at.
