---
"@skillcdn/core": patch
---

A `license` field is skipped only when it points at a file. `classifyLicenseField` skipped every field that began with `in` or `per` or ended in `.md` or `.txt`, so `In-house use only`, `Per our agreement, no redistribution` and `Proprietary - terms in TERMS.md` let the next source speak, often a permissive license of the whole repository, and the skill was served in full. Such a field is now restrictive, kept as written; `See LICENSE`, `In LICENSE.md`, `per the LICENSE file` and a path such as `docs/terms.md` are still skipped.
