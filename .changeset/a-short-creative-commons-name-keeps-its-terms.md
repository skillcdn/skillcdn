---
"@skillcdn/core": patch
---

A license text that names a Creative Commons license by its short name or by the address of its deed keeps the terms those letters say. `classifyLicenseText` read `CC BY-NC 4.0` and `CC BY-NC-ND 4.0` as `CC-BY-4.0`, which is permissive, so a skill under a non-commercial or no-derivatives license was served in full; it now reads them as `CC-BY-NC-4.0` and `CC-BY-NC-ND-4.0`, which are restrictive. A text that gives only the deed's address, `https://creativecommons.org/licenses/by-nc-sa/4.0/`, is now recognized as `CC-BY-NC-SA-4.0` instead of as a text the reader does not know.
