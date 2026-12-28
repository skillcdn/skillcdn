---
"@skillcdn/web": patch
---

Where a pack names its page in the directory of an app (`listings` in its manifest), the connection guide on the pack's page leads the steps of that app with a button that opens the page in a new tab, and says under it that the pack names the page as its listing. The guide knows Claude's directory, the addresses under `https://claude.ai/directory/`. An address at another host, or one that only looks like such a page, is shown nowhere, and the page of a ref or of a folder has no such button. Without such an address the guide is as it was.

The button sends the event `connect_start` with `method: listing`.
