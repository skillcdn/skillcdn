---
"@skillcdn/core": patch
---

`hasForbiddenCodePoint` refuses more characters that a reader does not see: the soft hyphen, the combining grapheme joiner, the Hangul fillers (U+115F, U+1160, U+3164, U+FFA0), the Mongolian vowel separator, the interlinear annotation characters (U+FFF9 to U+FFFB) and the tag characters (U+E0000 to U+E007F), which spell ASCII text no reader sees. A variation selector is refused where it follows another one or nothing, as a run of them carries data unseen; one after a character, as in an emoji drawn in colour, is still accepted. A name, a description, a heading or a path that holds one of them is now refused like one with a zero-width space, so a skill whose description carries a soft hyphen or one of the three regional flag emoji, which are spelled with tags, is reported as invalid.
