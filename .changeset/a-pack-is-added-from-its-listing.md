---
"@skillcdn/web": patch
---

Where a pack names its page in the directory of an app (`listings` in its manifest), the button that adds the pack to that app in one step opens that page in place of the app's own dialog. The page knows Claude's directory, the addresses under `https://claude.ai/directory/`. An address at another host, or one that only looks like such a page, is shown nowhere, and the page of a ref or of a folder keeps the dialog. Nothing else on the page changes.

The button then sends the event `connect_start` with `method: listing`.
