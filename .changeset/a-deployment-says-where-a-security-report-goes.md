---
"@skillcdn/server": patch
---

A deployment says where a security report goes. With `SECURITY_CONTACT` set to one or more contacts separated by commas, each `mailto:` and an address (`mailto:security@example.com`) or a link that begins with `https://` (`https://example.com/security`), `GET /.well-known/security.txt` answers the file RFC 9116 describes: a `Contact:` line for each, `Expires:` thirty days after the moment it is asked for, `Canonical:` where `PUBLIC_URL` is an `https` origin, and `Policy:` where `SECURITY_POLICY` names a page. Without `SECURITY_CONTACT` the path answers 404 as before, and an installation has nothing to change. Where a proxy in front routes by path, let `/.well-known/security.txt` reach the server.
