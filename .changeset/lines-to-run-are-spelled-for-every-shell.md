---
"@skillcdn/cli": patch
---

The lines a read prints to be run are spelled so that bash, zsh and PowerShell all take each word whole ([ADR-0135](https://github.com/skillcdn/skillcdn/blob/main/docs/adr/0135-a-line-printed-to-run-is-spelled-for-bash-zsh-and-powershell-alike-or-not-printed.md)). A word that begins with `@` or `=`, or holds a `~`, a `,` or a `%`, is in single quotes: PowerShell dropped `@docs`, and bash made a home directory of `~/x`. A word with a single quote is in double quotes, where PowerShell did not parse `'it'\''s'`. Where a word has no spelling all three take, a single quote beside a `$` for one, no line is printed: a sentence says what to run, with the cursor. `shellLine(words)` is exported for a program that makes its own lines, and answers nothing for such a word; `shellWord` is deprecated in its favor, keeps its type, and spells a word as the line does.
