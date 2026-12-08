---
"@skillcdn/web": patch
---

`skillcdn-web build` writes no source maps unless asked. The pages the browser loads were built with their source maps beside them under `/assets`, so a deployment served the sources of its pages, the pages of an installation's own configuration among them, to anyone who asked for the maps. `--source-maps`, or `SKILLCDN_WEB_SOURCE_MAPS=true`, writes them as before; the module the server renders pages with never had them.
