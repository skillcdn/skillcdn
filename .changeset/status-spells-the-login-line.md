---
"@skillcdn/cli": patch
---

`skillcdn status` spells the line it prints to connect, `skillcdn login --url <origin>`, for bash, zsh and PowerShell alike, as every other line the command prints to run: an origin with an IPv6 address, whose brackets a shell reads as a pattern of file names, is now in quotes. And the origin of a deployment, given with `--url`, in `SKILLCDN_URL`, in `.skillcdn.json` or in the credentials file, is taken only where its host is a name of letters, digits, hyphens and dots, an IPv4 address or an IPv6 address in brackets. The URL parser keeps more in a host, such as an underscore, parentheses, `$`, `;`, quotes and backticks, which a host name does not hold; such an origin is refused as any origin that cannot be used is, a `.skillcdn.json` that names one binds nothing, and a credentials file that keeps a login for one is not read until that login is taken out of it.
