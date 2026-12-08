---
"@skillcdn/cli": patch
---

Text written to a terminal shows its control characters as U+FFFD, the replacement character, instead of passing them on. What a pack's file or a deployment's message holds is printed as text, and a terminal takes a control character in it as a command of its own. Every C0 control but a tab and a line feed, a carriage return but one that ends a line, DEL and every C1 control is replaced, on standard output and standard error alike. What goes through a pipe or into a file with `--out` is written byte for byte, as before, for the agent or the script that reads it.
