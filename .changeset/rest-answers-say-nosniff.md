---
"@skillcdn/serve": patch
"@skillcdn/cli": patch
---

Every answer of the REST routes that `registerAddressRoutes` puts on an app carries `x-content-type-options: nosniff`, so that a browser reads it as the type it says and as nothing else: a table sent as CSV by `rows` with `format=csv` is never taken for a script. `skillcdn serve` sends it too. The answers themselves do not change.
