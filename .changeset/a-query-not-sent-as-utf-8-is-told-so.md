---
"@skillcdn/serve": patch
---

A REST route refuses a query parameter whose value is not percent-encoded from UTF-8 with `400 request.invalid`, naming the parameter, instead of searching for the escapes as they were sent and answering nothing. A shell of a legacy code page sends a word so, and an agent that reads a pack with `curl` was told only that nothing matched. A percent sign that begins no escape is still read as a character, as before. The new `queryNotUtf8` export gives an app that composes these routes the same check for its own.
