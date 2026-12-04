---
"@skillcdn/core": patch
---

`@skillcdn/core/address` also exports `hasForbiddenCodePoint`, the check of the characters no part of an address may hold (control characters, and those that do not show), so that a program that starts often checks a word without loading the main entry point. It loads what it loaded before.
