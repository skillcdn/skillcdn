---
"@skillcdn/cli": patch
---

`shownAtTerminal(text)` is exported by `@skillcdn/cli/line` and by the main entry point: the text as a terminal is to show it, with every character a terminal takes as a command of its own (a C0 control but a tab and a line feed, a carriage return but one before a line feed, DEL, a C1 control) written as U+FFFD, the replacement character, as the command writes there. A program with commands of its own that prints a pack's text writes it through this where its output is a terminal, and as it is through a pipe or into a file. The line entry point still loads nothing but the address scheme of `@skillcdn/core`.
