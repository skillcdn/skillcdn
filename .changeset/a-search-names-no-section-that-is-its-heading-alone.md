---
"@skillcdn/core": patch
"@skillcdn/reader": patch
"@skillcdn/serve": patch
"@skillcdn/cli": patch
---

A search result no longer names a section that holds nothing but its heading, such as a chapter's heading right above its first part's or `## 1.2.0` of a changelog above `### Patch Changes`: reading it returned the heading line alone. The sections under it are found by its heading, which is in their path, so `skillcdn find` and `search_repo` asked for `1.2.0` name `1.2.0 > Minor Changes` and `1.2.0 > Patch Changes`; where the search by meaning found such a section, the first section under it that holds text is named in its place, and nothing where none stands under it. The outline still lists the section, what a section is does not change, and nothing is indexed or embedded again. A query that matched by the text of sections answers as before.

- `@skillcdn/core`: `matchSections` and `sectionsMatching` answer no such section, and the new `sectionsNamedFor` gives the sections a result names for sections found by other means than their words.
- `@skillcdn/reader`, `@skillcdn/serve` and `@skillcdn/cli`: `find` over a directory or a deployment, `search_repo` and the `find` route of the REST API name sections by that rule.
