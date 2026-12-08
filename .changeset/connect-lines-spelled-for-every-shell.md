---
"@skillcdn/web": patch
---

The connection guide spells the address in every line it gives to run so that bash, zsh and PowerShell all read it as one word: the message for an agent with a shell (`skillcdn use <pack>`), the add commands of Claude Code, Codex CLI and Gemini CLI, and VS Code's `code --add-mcp`. An address whose ref or path holds `( ) ' ! *`, or a character it percent-encodes, was put into those lines as it is, where a shell read those characters as its own syntax. Such an address is now quoted, and a single quote inside VS Code's JSON is written as `\u0027`. Where no spelling is read the same by all three shells, a single quote beside a `!`, the terminal clients show no command and say so, and the message gives the pack in quotes for the agent to quote itself. A plain address reads as before.
