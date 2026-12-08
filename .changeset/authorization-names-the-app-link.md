---
"@skillcdn/core": patch
---

`restAuthorizationSchema` reads `client.redirectUri`, the whole link of an app's own that a consent request's answer is sent with, as a browser reads it. It is left out for a web address, whose `redirectHost` stays what receives the answer.
