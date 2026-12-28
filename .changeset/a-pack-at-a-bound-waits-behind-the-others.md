---
"@skillcdn/server": patch
---

A pack held at a bound of the embedding no longer keeps other packs waiting, nor the vectors of a model that was replaced. The hourly sweep takes a thousand packs, and those a bound held were always among them: with a thousand of them held, a pack that could be embedded was not reached any more, which showed after a change of model. The sweep now takes them after every other pack, the one tried longest ago first, so each is still tried again and goes on once its bound has room. After a change of model the vectors of the old one are dropped once nothing is left to embed but what a bound holds; until now one held pack kept them. The line `embeddings swept` says how many of its `pending` are `held`.

The migration adds one empty column and takes no time.
