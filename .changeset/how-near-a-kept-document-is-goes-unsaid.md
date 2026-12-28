---
"@skillcdn/reader": patch
---

A search inside a mount no longer says how near a document is to the query whose text the mount describes without serving: its `match` carries no `similarity` and no `strength` that rests on the meaning, as it carried no `words`. It is found and ranked as before, and a reranker's score stays, since it is of the title and the summary.
