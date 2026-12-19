---
"@skillcdn/web": patch
---

The pages of the documentation are made for a program that reads them as well as for a person.

- A long page the navigation marks `split` is published as a page for each of its sections, at `/docs/<slug>/<section>` with its Markdown at `/docs/<slug>/<section>.md`: the format, the tools, the REST API, permissions, the reference of the `skillcdn` command and the self-hosting guide. The page itself becomes the outline of its sections, and a link to an old `#anchor` of it leads to the page that section is on. The site map, `llms.txt` and the sidebar list the new pages; `llms-full.txt` holds each file whole, as before.
- Every page of the documentation names its Markdown, `<link rel="alternate" type="text/markdown">`, and `routes.json` says which route is the Markdown of which (`markdown` on a page, `canonical` on its Markdown), so that a server of this version answers `GET /docs/<slug>` with the Markdown where `Accept` prefers `text/markdown`, with `Vary: Accept`. A cache in front of the pages has to keep the two apart.
- `llms.txt` says, right after what the site is, the address at which the documentation is a pack an MCP client connects, and the index and the foot of every page of the documentation show it, on a deployment with a git host. `/llms-guides.txt` is the guides alone in one file, listed above `llms-full.txt`.
- A page has exactly one `<title>`: the mark in the header no longer carries one of its own, and the build fails on a page with another count.
- A new page, The console, says what the reference console is and where its pack and its start page are.
