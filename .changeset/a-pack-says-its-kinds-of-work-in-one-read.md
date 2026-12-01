---
"@skillcdn/core": patch
"@skillcdn/cli": patch
"@skillcdn/indexer": patch
---

A pack says the kinds of work it has skills for in one read (ADR-0137). `skillcdn skills [<pack>] --kinds` prints a line for every folder that holds skills, the first sentence of its description, and a line for every skill no such folder holds, within 1,500 characters, then how a job of one of the kinds goes on; `--json` prints the kinds as data. It is one answer of the pack and no search, for an agent to read once in a conversation. `readPack` answers it as `{ read: "kinds" }`, and `@skillcdn/core` exports what makes it, `kindsOf`, `renderKinds`, `fitKinds`, `firstSentence` and `KINDS_MAX_LENGTH`, for a program that holds the mount's answer. `skillcdn check` prints the lines with what they come to of the bound.

The first sentence of a description now ends before a letter of a script that has no capitals, and at a full-width mark: a description in Korean or Japanese gives its first sentence where it gave the whole text. The table `skillcdn catalog` writes follows the same rule, so `catalog --check` reports a region with such a row as stale until `--write` makes it again.
