---
"@skillcdn/serve": patch
"@skillcdn/server": patch
---

A `HEAD` request closes what was opened to answer it: `hono` 5.0.5 at least, the release that cancels the body of the `GET` a `HEAD` is answered from, so that a file or an archive that is sent as a stream is not left open. Its Node.js server adapter is 2.2.0, which changes no behavior and asks for Node.js 22.12 or later; the packages here ask for 24. The image is built on a newer build of the same Node.js 24.24.0 and Debian release.
