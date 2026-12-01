---
"@skillcdn/core": patch
"@skillcdn/client": patch
"@skillcdn/cli": patch
---

`@skillcdn/core` has two entry points beside the main one, for a program that starts often and needs only part of it (ADR-0140). `@skillcdn/core/address` exports the address scheme, `parseAddress` and `formatAddress`, the page of an account, repository paths, git refs, skill URIs and `Result`, and loads neither zod nor yaml: about 15 ms where the main entry point takes about 200 to 300. `@skillcdn/core/rest` exports the contracts of the REST API, its routes, the schemas of what it answers and is sent and their types, and loads the mini build of zod alone: about half the time. Their names are the main entry point's, the same values, so a program may import from all three; the main entry point exports what it did.

`@skillcdn/client` imports from them, so importing it takes about 110 ms where it took about 200 to 300. `skillcdn --version` prints the version before the rest of the command is loaded: about 70 ms where it took about half a second.
