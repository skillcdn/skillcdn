---
"@skillcdn/core": patch
---

The pages of a long context are counted and cut in time that grows with its length. `countContextPages` and `contextPageCuts` read every text again from its start for each page, to know whether a page ends in a code block or a table, so a skill with four MiB of text took four to nine seconds to count, and the reader counts the pages left on every page it serves. A walk through the pages now reads each line once, carrying what the lines before a page leave open from one page to the next, and a line longer than a page is no longer searched back to its start for a space on every page of it. The pages are the same as before.
