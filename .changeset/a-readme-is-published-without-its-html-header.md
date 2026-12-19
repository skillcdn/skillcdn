---
"@skillcdn/web": patch
---

A page of the documentation made from a README no longer shows the HTML the README opens with. The mark, the title and the badges a README carries for the git host and the registry were printed as text at the top of the page of the `skillcdn` command, since the pages never render a file's HTML. The page has its own title; the Markdown served for agents, and `llms-full.txt`, get that title in the header's place.
