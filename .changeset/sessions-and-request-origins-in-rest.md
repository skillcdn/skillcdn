---
"@skillcdn/core": patch
---

`restSessionsSchema` and `restSessionsEndedSchema`, with their types, describe the routes of a signed-in person's sessions (`/api/v1/me/sessions`): the browsers they are signed in on, the one that asks first, and their past sign-ins with how each ended (`SESSION_ENDS`). A session says what its browser stated of itself (the kind of device of `SESSION_DEVICES`, the browser and the system with their versions, the device's model), the git host it signed in through, and where it signed in from and was last seen, each a `restClientPlaceSchema`: the address, and the country, region and city where the deployment is told them. Every fact that is not known is `null`.
