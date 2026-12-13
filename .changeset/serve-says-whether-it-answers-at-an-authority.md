---
"@skillcdn/serve": patch
---

`answersAt(names, authority)` says whether a server that answers at `names`, as `localNames` writes them, answers a request addressed to an authority, the `host` or `host:port` of its URL or its `Host` header: at `localhost`, at an IP address and at each of the names, and nowhere else. It is the test `createLocalApp` makes of every request, for an app that makes it itself.
