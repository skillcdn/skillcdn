---
"@skillcdn/core": patch
"@skillcdn/indexer": patch
"@skillcdn/cli": patch
---

A license that keeps the content in words of its own is read as restrictive in four more cases, and what it covers is described only on an unverified public repository.

- A `license` field that points elsewhere and keeps the content in the same breath: `See EULA - all rights reserved`, `see proprietary terms; do not redistribute`. `classifyLicenseField` skipped every field that begins with `See`, so the next source spoke, often a permissive license of the whole repository. A field that only points at a file (`See LICENSE`, `See LICENSE.txt for the complete terms`) is still skipped.
- A license text that forbids passing the content on without a verb such as `may not`: `You are not permitted to redistribute ...` or `Do not redistribute ...` behind the text of the MIT license. What a permissive license says to whoever does not accept it (`If you do not agree, do not copy ...`) or as a condition of a grant (`provided that you do not distribute ...`) forbids nothing.
- A license text that names a permissive license for a part and says of another that all rights in it are reserved: `The code is under the Apache License, Version 2.0. The skill content is all rights reserved.` was read as Apache-2.0. The words of a copyright line (`Copyright (c) 2026 Acme. All rights reserved.`) still reserve nothing.

An index is read again under these rules (`INDEX_VERSION` 26) when its commit is next asked for; until then the one that is kept is served.
