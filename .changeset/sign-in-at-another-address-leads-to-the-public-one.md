---
"@skillcdn/web": patch
---

Where an installation keeps accounts of its own and its pages are open at another address than the one it signs people in at (its IP address, or another name it answers under), the sign-in dialog and the page of a command's connection code say that the server signs people in at its public address, and link to the same page there, the dialog opening over it, instead of a form the server would refuse with a generic failure. A refusal for the origin (`auth.forbidden_origin`) that the page could not foresee leads to the same.
