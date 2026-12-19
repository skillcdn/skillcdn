---
"@skillcdn/core": patch
"@skillcdn/web": patch
---

A deployment names the line that installs the `skillcdn` command where its people are, for a network that does not reach the public registry: `CLI_INSTALL` of the server, one line of at most 200 characters. The pages say it wherever they said `npm install -g @skillcdn/cli`, in the connect guide of a pack and on the token pages of an account, and say that line still where none is named. `FEATURE_META_NAMES` gains `cliInstall`, the tag the server writes it into, and the render module takes it as `features.cliInstall`.
