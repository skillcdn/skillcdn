---
"@skillcdn/client": patch
"@skillcdn/core": patch
---

The client reads an answer up to `maxBodyBytes` and no further. An answer that did not say how long it was, as every chunked one, was read whole into memory and measured afterwards; the bound counts bytes now, as its name says, and no longer characters.

`@skillcdn/core` exports `readUpTo`, which reads a body up to a number of bytes, from the main entry point and from `@skillcdn/core/rest`.
