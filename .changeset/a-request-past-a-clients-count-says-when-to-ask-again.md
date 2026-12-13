---
"@skillcdn/core": patch
---

`RequestLimitedError` is what a server raises for a request past what it takes from one client in a time: its code is `request.limited`, `retryAfterSeconds` says when the next is taken, in whole seconds, and its message says the same in one sentence that is safe to show, *Too many requests. Try again in N seconds.* The REST API of a deployment answers it as `429` with `retry-after` ([limits per client](https://github.com/skillcdn/skillcdn/blob/main/docs/specs/rest.md#limits-per-client)).
