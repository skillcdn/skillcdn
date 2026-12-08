---
"@skillcdn/core": patch
---

Front-matter that nests mappings and lists more than 16 levels deep is refused, as front-matter over 16,384 characters is: `parseFrontMatter` answers `too_large`, so the skill, the manifest or the document is reported with invalid front-matter. It read any depth the YAML parser could, several hundred levels, and the front-matter a skill is served with is written back indented, two spaces a level, so 1.5 KB of nested lists was served as 570 KB.
