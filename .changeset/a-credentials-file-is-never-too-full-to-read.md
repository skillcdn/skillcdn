---
"@skillcdn/cli": patch
---

`skillcdn login` keeps no login that makes the credentials file unreadable. The 101st was written, and every command that looks for a token, `logins` and `logout` among them, then ended with "could not be read as one". There is no such number any more: the file may be up to 1 MiB, and a login that no longer fits is refused with the way to make room. A file that cannot be read is said before a person is asked to approve a connection, not after.
