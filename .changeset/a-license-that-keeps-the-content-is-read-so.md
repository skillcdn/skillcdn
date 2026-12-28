---
"@skillcdn/core": patch
"@skillcdn/indexer": patch
"@skillcdn/cli": patch
---

A license that keeps the content in words of its own is read as restrictive in more cases, and what it covers is described only on an unverified public repository.

- A `license` field that points elsewhere and keeps the content in the same breath: `See EULA - all rights reserved`, `see proprietary terms; do not redistribute`. `classifyLicenseField` skipped every field that begins with `See`, so the next source spoke, often a permissive license of the whole repository. A field that only points at a file (`See LICENSE`, `See LICENSE.txt for the complete terms`) is still skipped.
- A license text that forbids passing the content on without a verb such as `may not`: `You are not permitted to redistribute ...` or `Do not redistribute ...` behind the text of the MIT license. What a permissive license says to whoever does not accept it (`If you do not agree, do not copy ...`) or as a condition of a grant (`provided that you do not distribute ...`) forbids nothing.
- A license text that names a permissive license for a part and says of another that all rights in it are reserved: `The code is under the Apache License, Version 2.0. The skill content is all rights reserved.` was read as Apache-2.0. So are the same words as a notice of the content (`The skill content is (c) 2026 Acme, all rights reserved.`), with what the rights are in (`All rights to the skill content are reserved.`), as a label in bold or with brackets, in a row of a table (`| skills/ | All rights reserved |`) and under a heading.
- A license text that leaves the content out of the license it names: `The skill content is not covered by this license.`
- Words that forbid without a verb: `Not for redistribution`, `Redistribution of the skills prohibited.`
- A license text that gives no permission: `You do not have permission to redistribute the skills.`, `No permission is granted to copy the skills.`
- A license text that says of the content, or of the whole repository, that it is not open source: `The prompts are not open source.`
- A license text that asks for a license to be had first: `Commercial use of the skills requires a paid license.`

What such words are said of decides. Said of a name, a logo or a trademark, or of packages vendored or bundled from others, they keep nothing of the content, and an open license stays open beside `Logos: All rights reserved.`, `The packages under vendor/ do not share this license.`, `The hosted service is not open source.` or `You may not redistribute the Acme logo.` So it does beside the notice of a holder, however the name is written (`Copyright (c) 2026 Acme Inc. and contributors: All rights reserved.`), and beside a condition that open licenses make too (`Please do not redistribute this package without this license file.`).
