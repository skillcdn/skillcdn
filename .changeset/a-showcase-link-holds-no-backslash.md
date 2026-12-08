---
"@skillcdn/core": patch
---

A showcase link that is a path with a backslash is refused, as a path that begins with `//` already was: a browser reads a backslash in a path as a slash, so `/\example.com` led to another host.
