---
"@skillcdn/core": patch
"@skillcdn/reader": patch
---

`licenseOfPath` answers for every path of a pack: for a file of a skill, the license the index resolved for the skill, of the nearest where skills are nested; for a file outside the skills, the nearest manifest above it that declares one, else the repository's own, as before. It reads a skill from two new optional fields of `LicensedEntry`, `skillDir` and `licenseFact`, and entries without them are read as they were. `skillLicenseOfPath` gives the skill's part alone. The reader decides by the two and serves what it served.
