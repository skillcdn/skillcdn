---
"@skillcdn/core": patch
---

Texts cut at their length limits keep whole characters. A heading in a document's outline, a section's excerpt, a document's title, description and sources, a `license` field that names no known license, a value of the front-matter `derived` and the text of a badge were cut between the two halves of an emoji or another character outside the Basic Multilingual Plane when the limit fell inside it. The half left at the end made the text malformed: PostgreSQL refuses to store it as JSON, and a reader shows a replacement character. Each of them is now a unit shorter where the limit would part a character.
